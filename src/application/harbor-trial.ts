import { ChatGeneration, normalOptions } from './chat-generation.ts';
import { Chat } from './chat.ts';
import { Generate } from './generate.ts';
import type { ComparisonRuns, HarborRun } from './comparison-runs.ts';
import type { LlmPort } from './ports/llm.ts';
import type { Saves } from './saves.ts';
import { checkCandidate } from '../llm/chat-candidate.ts';

export function progressOf(room: HarborRun) {
  const done = room.data.messages.filter(m => m.origin === 'ai').length;
  const input = room.inputs[done];
  const message = room.data.messages.filter(m => m.origin === 'user')[done];
  const last = message && room.data.generations.filter(g =>
    g.turn?.inputs.some(link => link.messageId === message.id)).pop();
  return { done, input, message, last };
}

export function assessment(room: HarborRun, index: number, id: string) {
  const g = room.data.generations.find(row => row.id === id)!;
  const visible = room.inputs.slice(0,index + 1).filter(i => i.mode !== 'direction' && i.mode !== 'thought').map(i => i.body);
  return checkCandidate(room.data.rooms[0]!.snapshot, g.audit?.restored ?? g.stop?.kept ?? g.raw,
    g.state === 'completed' && g.nativeEnd === 'confirmed', visible, 3);
}

export const reasons = {
  control: '操作権違反', suspect: '代筆疑い', language: '言語混入', pace: '反復・進行の警告',
  kind: '種類不一致', format: '形式不正', speaker: '話者不明', incomplete: '応答未完了',
};

export class HarborTrial {
  private readonly runs: ComparisonRuns;
  private readonly llm: LlmPort;
  private pausing = false;
  private active = false;
  get running() { return this.active; }
  constructor(runs: ComparisonRuns, llm: LlmPort) { this.runs = runs; this.llm = llm; }
  pause() { this.pausing = true; }

  async play(id: string | undefined, update: (id: string) => void, decision?: { id: string; action: 'review' | 'retry' }) {
    if (this.active || this.llm.connection() !== 'layla-bridge') throw new Error('実行中またはLayla未接続です。');
    this.active = true;
    this.pausing = false;
    try {
      const key = id ?? await this.runs.createHarbor();
      update(key);
      await this.runs.playHarbor(key, async (saves, room) => {
        room.normal.reason = '';
        try {
          await this.execute(saves, room, update, decision);
        } catch (error) {
          if (saves.state !== 'saved') throw error;
          room.normal.reason = error instanceof Error ? error.message : '試験を中断しました。';
        }
      });
    } finally { this.active = false; }
  }

  private async execute(saves: Saves, room: HarborRun, update: (id: string) => void,
    decision?: { id: string; action: 'review' | 'retry' }) {
    const scope = { roomId: room.roomId, branchId: room.branchId };
    const chat = new Chat(saves);
    const engine = new Generate(this.llm, saves, { report: ({ generation, timing }) => {
      const { sentAt, firstTextAt, endedAt } = timing;
      const elapsed = (end: number | null) => sentAt === null || end === null ? null : Math.max(0, Math.round(end - sentAt));
      room.normal.timings.push({ id: generation.id, ttftMs: elapsed(firstTextAt), totalMs: elapsed(endedAt) });
    } });
    const gen = new ChatGeneration(engine, saves, normalOptions);
    if (gen.thoughtPolicy(scope) !== 'P2') throw new Error('心の声の送信条件が一致しません。');
    gen.setContextLength(room.normal.context);
    while (true) {
      const { done, input, message, last } = progressOf(room);
      if (!input) return;
      if (this.pausing) { room.normal.reason = '手動中断（保存済み）'; return; }
      const automatic = done >= 5;
      gen.setAutoAccept(scope, automatic);
      const target = message?.id ?? crypto.randomUUID();
      if (!message) await chat.confirm({ ...scope, id: target, text: input.body, mode: input.mode, actorId: input.actorId });
      if (decision && decision.id !== last?.id) throw new Error('確認対象が変わりました。');
      const retry = decision?.action === 'retry';
      // A crash can leave a saved input, a prepared request, or a completed but unresolved candidate.
      const existing = last && !retry && last.state !== 'pending';
      const candidate = existing ? last : await gen.run(scope, true, target, retry ? last?.id : undefined);
      if (candidate.state !== 'completed' || candidate.nativeEnd !== 'confirmed') {
        room.normal.reason = '応答未完了　' + (candidate.error ?? candidate.state);
        return;
      }
      const check = gen.review(scope, candidate.id);
      const reviewed = decision?.action === 'review' && existing && check.warning && !check.blocked;
      if (check.blocked || (check.warning && !reviewed)) {
        room.normal.reason = (check.blocked ? '採用不可' : '確認待ち') + '　' +
          (check.issues.map(i => reasons[i.kind]).join('、') || '候補本文なし');
        return;
      }
      if (reviewed) {
        room.normal.reviewed.push(candidate.id);
        await gen.accept(scope, candidate.id, undefined, true);
      } else if (!automatic) await gen.accept(scope, candidate.id);
      else if (existing) await gen.tryAutoAccept(scope, candidate.id);
      if (progressOf(room).done !== done + 1) throw new Error('採用文の保存を確認できません。');
      decision = undefined;
      update(room.roomId);
    }
  }
}
