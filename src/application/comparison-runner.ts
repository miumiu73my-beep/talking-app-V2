import { inspectFinal, matchesPrivateMarker, isFinalTrial, r11Trial } from './comparison-final.ts';
import { isModelTrial } from './comparison-model.ts';
import type { ModelCheck } from './comparison-model.ts';
import { isSamplerTrial } from './comparison-sampler.ts';
import { inspectThoughtRequest, isThoughtTrial } from './comparison-thought.ts';
import { measure, version } from './comparison-record.ts';
import type { Host } from './comparison-record.ts';
import { Chat } from './chat.ts';
import { ChatGeneration } from './chat-generation.ts';
import { Generate } from './generate.ts';
import { trialSettings } from './comparison-plan.ts';
import type { Attempt, TrialResult } from './comparison-plan.ts';
import type { LlmPort } from './ports/llm.ts';
import type { ComparisonRuns } from './comparison-runs.ts';
import type { Generation } from '../core/domain/conversation.ts';
export { counts, modes, formats, isFiveTrial, isInputTrial, inputTrials, stopTrials, promptTrials, revisionTrials } from './comparison-plan.ts';
export type { FiveTrial, PromptTrial, StopTrial, InputTrial, Mode, TrialFormat, Batch, TrialResult } from './comparison-plan.ts';

function result(chat: ChatGeneration, scope: { roomId: string; branchId: string }, candidate: Generation, metrics: TrialResult['metrics'] = null): Attempt {
  const review = chat.review(scope, candidate.id, candidate.raw);
  const outcome = candidate.error === 'timeout' ? 'timeout' :
    candidate.state === 'pending' || candidate.state === 'streaming' ? 'interrupted' : candidate.state;
  return { ...(candidate.speakerAnalysis ? { speakerAnalysis: candidate.speakerAnalysis } : {}),
    ...(candidate.stop ? { stop: candidate.stop } : {}), metrics, saves: [], generationId: candidate.id, raw: candidate.raw, outcome,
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

  async register(manual: Host): Promise<Host> {
    const host: Host = { ...manual, laylaSource: manual.layla ? '手動' : null };
    try {
      const value = await this.llm.laylaVersion?.();
      if (version(value)) return { ...host, layla: value, laylaSource: 'SDK' };
    } catch { /* The version is optional on older hosts. */ }
    return host;
  }

  get running() { return this.executing; }
  pause() { this.halt = true; }
  stop() { this.pause(); this.active?.stop(); }

  async play(id: string, confirmed: boolean, changed: () => void = () => {}, check?: ModelCheck) {
    if (this.executing) throw new Error('すでに実行中です。');
    if (!confirmed || this.llm.connection() !== 'layla-bridge') throw new Error('ローカル推論の確認が必要です。');
    const batch = this.runs.trials().find(row => row.id === id);
    const format = batch?.settings.format;
    const expected = batch && (format === 'natural' || format === 'number') ? trialSettings(format, batch.mode) : null;
    if (!batch || !expected || JSON.stringify(batch.settings) !== JSON.stringify(expected)) {
      throw new Error('保存された試験条件が現在の版と異なります。新しい試験を作成してください。');
    }
    this.halt = false;
    this.executing = true;
    try {
      if (batch.host.laylaSource === 'SDK') {
        const current = await this.register(batch.host);
        if (current.laylaSource !== 'SDK' || current.layla !== batch.host.layla) {
          throw new Error('保存したLayla版との一致を確認できません。接続と試験条件を確認してください。');
        }
      }
      if (isModelTrial(batch.mode)) {
        if (!check || check.file !== batch.host.model) throw new Error('Layla本体で指定モデルを照合してください。');
        await this.runs.recordModel(id, 'confirmed', check);
      }
      await this.runs.execute(id, async (saves, scope, input, messageId, priorReplies) => {
        const { attempts } = saves.roleplayContext(scope);
        let metrics: TrialResult['metrics'] = null;
        let trace: TrialResult['stop'];
        let audit: Attempt['audit'];
        let reasoningDelta: boolean | null = null;
        let finalAudit: Attempt['finalAudit'];
        const mode = batch.mode;
        const port: LlmPort = isThoughtTrial(batch.mode) ? {
          connection: () => this.llm.connection(),
          stream: (messages, receive, signal) => {
            const previous = input.mode === 'dialogue' ? attempts.find(a => a.state === 'completed')?.stop?.kept ?? null : null;
            audit = inspectThoughtRequest(input.id, messages, previous);
            return this.llm.stream(messages, receive, signal);
          },
        } : isModelTrial(batch.mode) ? {
          connection: () => this.llm.connection(),
          stream: async (messages, receive, signal) => {
            if (isFinalTrial(mode)) finalAudit = inspectFinal(mode, input.id, messages, priorReplies);
            const response = await this.llm.stream(messages, receive, signal);
            reasoningDelta = response.reasoningDelta ?? null;
            return response;
          },
        } : this.llm;
        const engine = new Generate(port, saves, { traceR11: batch.mode === 'suiteA' || r11Trial(mode),
          report: event => { metrics = measure(event); trace = event.r11Trace; } });
        const chat = new ChatGeneration(engine, saves, {
          historyMode: 'minimal',
          ...(expected.promptVersion === 'R11' ? {} : { promptVersion: expected.promptVersion }),
          thoughtPolicy: (isSamplerTrial(mode) && !r11Trial(mode)) || mode === 'P2' ? 'P2' : 'P1',
          inputVersion: expected.inputVersion, stopVersion: expected.stopVersion,
        });
        const { settings } = batch;
        chat.setMode(scope, expected.format);
        if (chat.mode(scope) !== settings.format || chat.quality(scope).preset !== settings.preset ||
            chat.contextLength !== settings.context) throw new Error('試験条件が変わったため停止しました。');

        // A crash can leave a saved response without a committed progress update.
        // Never re-dispatch a request that may already have reached the host.
        const previous = [...attempts].reverse().find(row => row.turn?.inputs.some(link => link.messageId === messageId));
        if (previous && !(previous.state === 'pending' && previous.turn?.dispatch === 'prepared')) {
          return result(chat, scope, previous);
        }
        if (this.llm.connection() !== 'layla-bridge') throw new Error('Laylaに再接続してください。');
        if (!saves.chatInputSaved(scope, messageId)) {
          await new Chat(saves).confirm({ ...scope, id: messageId, actorId: input.actorId, mode: input.mode, text: input.body });
        }
        if (this.halt) return null;
        if (chat.prepare(scope).budget.reason) {
          return { metrics: null, saves: [], generationId: null, outcome: 'budget', issues: [], raw: '' };
        }
        this.active = engine;
        const candidate = await chat.run(scope, confirmed, messageId);
        this.active = undefined;
        if (mode === 'C20' && finalAudit && candidate.raw) {
          finalAudit.outputMarker = matchesPrivateMarker(input.id, candidate.raw);
        }
        return { ...result(chat, scope, candidate, metrics), reasoningDelta, ...(finalAudit ? { finalAudit } : {}), ...(trace ? { stop: trace } : {}), ...(audit ? { audit } : {}) };
      }, () => this.halt, changed);
    } finally {
      this.active = undefined;
      this.executing = false;
    }
  }
}
