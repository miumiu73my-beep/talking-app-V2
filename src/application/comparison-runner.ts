import { Chat } from './chat.ts';
import { ChatGeneration } from './chat-generation.ts';
import { Generate } from './generate.ts';
import { conditions } from './comparison-plan.ts';
import type { TrialResult } from './comparison-plan.ts';
import type { LlmPort } from './ports/llm.ts';
import type { ComparisonRuns } from './comparison-runs.ts';
import type { Generation } from '../core/domain/conversation.ts';
export { counts, modes } from './comparison-plan.ts';
export type { Mode, Batch, TrialResult } from './comparison-plan.ts';

function result(chat: ChatGeneration, scope: { roomId: string; branchId: string }, candidate: Generation): TrialResult {
  const review = chat.review(scope, candidate.id);
  const outcome = candidate.error === 'timeout' ? 'timeout' :
    candidate.state === 'pending' || candidate.state === 'streaming' ? 'interrupted' : candidate.state;
  return { generationId: candidate.id, raw: candidate.raw, outcome,
    issues: [...new Set(review.issues.map(issue => issue.kind))] };
}

export class ComparisonRunner {
  private readonly runs: ComparisonRuns;
  private readonly llm: LlmPort;
  private active: Generate | undefined;
  private halt = false;
  private executing = false;

  constructor(runs: ComparisonRuns, llm: LlmPort) {
    this.runs = runs;
    this.llm = llm;
  }

  get running() { return this.executing; }
  pause() { this.halt = true; }
  stop() { this.pause(); this.active?.stop(); }

  async play(id: string, confirmed: boolean, changed: () => void = () => {}) {
    if (this.executing) throw new Error('すでに実行中です。');
    if (!confirmed || this.llm.connection() !== 'layla-bridge') throw new Error('ローカル推論の確認が必要です。');
    const batch = this.runs.trials().find(row => row.id === id);
    if (!batch || JSON.stringify(batch.settings) !== JSON.stringify(conditions)) {
      throw new Error('保存された試験条件が現在の版と異なります。新しい試験を作成してください。');
    }
    this.halt = false;
    this.executing = true;
    try {
      await this.runs.execute(id, async (saves, scope, input, messageId) => {
        const engine = new Generate(this.llm, saves);
        const chat = new ChatGeneration(engine, saves);
        const { settings } = batch;
        if (chat.mode(scope) !== settings.format || chat.quality(scope).preset !== settings.preset ||
            chat.contextLength !== settings.context) throw new Error('試験条件が変わったため停止しました。');

        // A crash can leave a saved response without a committed progress update.
        // Never re-dispatch a request that may already have reached the host.
        const { attempts } = saves.roleplayContext(scope);
        const previous = attempts[attempts.length - 1];
        if (previous && !(previous.state === 'pending' && previous.turn?.dispatch === 'prepared')) {
          return result(chat, scope, previous);
        }
        if (this.llm.connection() !== 'layla-bridge') throw new Error('Laylaに再接続してください。');
        if (!saves.chatInputSaved(scope, messageId)) {
          await new Chat(saves).confirm({ ...scope, id: messageId, actorId: input.actorId, mode: input.mode, text: input.body });
        }
        if (this.halt) return null;
        if (chat.prepare(scope).budget.reason) {
          return { generationId: null, outcome: 'budget', issues: [], raw: '' };
        }
        this.active = engine;
        const candidate = await chat.run(scope, confirmed, messageId);
        this.active = undefined;
        return result(chat, scope, candidate);
      }, () => this.halt, changed);
    } finally {
      this.active = undefined;
      this.executing = false;
    }
  }
}
