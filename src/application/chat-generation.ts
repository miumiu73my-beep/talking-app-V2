import { planTurn } from '../chat/turns.ts';
import { buildRoleplay } from '../llm/roleplay-prompt.ts';
import { assembleRequest } from '../llm/request.ts';
import type { ConversationScope } from './chat.ts';
import type { Generate } from './generate.ts';
import type { Saves } from './saves.ts';

export class ChatGeneration {
  private readonly engine: Generate;
  private readonly saves: Saves;
  constructor(engine: Generate, saves: Saves) { this.engine = engine; this.saves = saves; }
  get mock() { return this.engine.connection === 'mock'; }
  get version() { return this.saves.dataVersion; }
  get running() { return this.engine.running; }
  get blocked() { return this.saves.nativeEndUnknown; }
  get state() { return this.saves.state; }
  subscribe(listener: () => void) { return this.engine.subscribe(listener); }

  live(scope: ConversationScope) { return this.engine.live(scope.roomId, scope.branchId); }
  stop(scope: ConversationScope) { if (this.live(scope)) this.engine.stop(); }

  prepare(scope: ConversationScope, retryId?: string) {
    const room = this.saves.roomRecord(scope.roomId);
    if (!room) throw new Error('ルームが見つかりません。');
    const { messages, attempts } = this.saves.roleplayContext(scope);
    const tail = messages[messages.length - 1];
    const plan = planTurn(messages, attempts, scope.branchId, tail?.id ?? '', retryId);
    return { ...buildRoleplay(room.snapshot, plan.history, plan.inputs), targetId: plan.targetId };
  }

  preview(scope: ConversationScope) {
    const plan = this.prepare(scope);
    return { request: assembleRequest(plan.parts), count: plan.links.length };
  }

  async runMock(scope: ConversationScope, timeout = 15_000) {
    if (!this.mock) throw new Error('ロールプレイ生成は未接続です。');
    return this.engine.start({ ...scope, id: crypto.randomUUID(), timeoutMs: timeout, localConfirmed: false,
      prompt: { fixed: [], confirmed: [], variable: [], input: { role: 'user', content: '開発用の合成ストリーミング試験' } } });
  }
}
