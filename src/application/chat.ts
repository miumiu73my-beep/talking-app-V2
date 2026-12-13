import { prepareInput } from '../chat/composer.ts';
import type { InputMode } from '../core/domain/conversation.ts';
import type { ConversationScope, HistoryPage } from '../chat/history.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Message } from '../core/domain/conversation.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import { recordMeta } from './catalog-record.ts';
import type { Saves } from './saves.ts';

export type { ConversationScope, HistoryPage };
export type Speaker = RoomSnapshot['cast'][number];
export type ConfirmInput = ConversationScope & { id: string; text: string; mode?: InputMode; actorId?: string | null };

export class Chat {
  private readonly saves: Saves;
  private confirming: { input: ConfirmInput; result: Promise<void> } | undefined;

  constructor(saves: Saves) { this.saves = saves; }
  get version() { return this.saves.dataVersion; }
  get state() { return this.saves.state; }
  retry() { return this.saves.flush(); }

  open(roomId: string, branchId?: string) {
    const room = this.saves.roomRecord(roomId);
    if (!room || room.deletedAt !== null) throw new Error('このルームは開けません。アーカイブ済みの場合は先に復元してください。');
    const scope = { roomId, branchId: branchId ?? room.activeBranchId };
    const branch = this.saves.chatBranch(scope);
    if (!branch) throw new Error('ルームの分岐が見つかりません。');
    return { scope, room, branch, userActors: room.snapshot.cast.filter(member => member.control === 'user-only') };
  }
  page(scope: ConversationScope, options?: Parameters<Saves['chatHistory']>[1]): HistoryPage {
    return this.saves.chatHistory(scope, options);
  }
  search(scope: ConversationScope, keyword: string, speaker: string | null) { return this.saves.chatSearch(scope, keyword, speaker); }
  focus(scope: ConversationScope, sequence: number) { return this.saves.chatFocus(scope, sequence); }
  origin(message: Message) { return this.saves.chatOrigin(message); }
  transcript(scope: ConversationScope, format: 'txt' | 'markdown') {
    return { name: 'talking-novel-v2-conversation.' + (format === 'txt' ? 'txt' : 'md'), mime: 'text/plain' as const,
      content: this.saves.chatTranscript(scope, format) };
  }
  sent(scope: ConversationScope) { return this.saves.chatSent(scope); }
  draft(scope: ConversationScope) { return this.saves.chatDraft(scope); }
  candidates(scope: ConversationScope) { return this.saves.chatCandidates(scope); }

  confirm(input: ConfirmInput): Promise<void> {
    if (this.confirming) {
      const prior = this.confirming.input;
      if (prior.id === input.id && prior.roomId === input.roomId && prior.branchId === input.branchId && prior.text === input.text &&
          prior.mode === input.mode && prior.actorId === input.actorId) {
        return this.confirming.result;
      }
      return Promise.reject(new Error('別の入力を保存中です。'));
    }
    const result = this.append({ ...input }).finally(() => { this.confirming = undefined; });
    this.confirming = { input: { ...input }, result };
    return result;
  }

  private async append(input: ConfirmInput): Promise<void> {
    if (!input.text.trim()) throw new Error('内容を入力してください。');
    const opened = this.open(input.roomId, input.branchId);
    const scope = opened.scope;
    if (scope.roomId === diagnosticIds.room) throw new Error('診断用ルームです。');
    const sequence = this.saves.chatNextSequence(scope);
    const prepared = prepareInput(opened.room.snapshot, input.text, input.mode ?? 'free', input.actorId ?? null);
    const expected = prepared.display[0];
    this.saves.edit(data => {
      const prior = data.messages.find(message => message.id === input.id);
      if (prior) {
        if (prior.roomId !== scope.roomId || prior.branchId !== scope.branchId || prior.deletedAt || prior.origin !== 'user' ||
            prior.display.length !== 1 || prior.display[0]?.kind !== expected?.kind || prior.display[0]?.text !== expected?.text ||
            prior.composition?.mode !== prepared.composition.mode || prior.composition.actorId !== prepared.composition.actorId) {
          throw new Error('入力の確定IDが既に使用されています。');
        }
        return;
      }
      const time = new Date().toISOString();
      const message: Message = { ...recordMeta(input.id, time), ...scope, sequence, state: 'confirmed', origin: 'user',
        ...prepared, sent: null, generationId: null, editedFromId: null };
      data.messages.push(message);
    });
    await this.retry();
  }
}
