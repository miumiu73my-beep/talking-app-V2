import type { DraftComposer, InputMode } from '../core/domain/conversation.ts';
import type { ConversationScope, HistoryPage } from '../chat/history.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Message } from '../core/domain/conversation.ts';
import type { Saves } from './saves.ts';

export type { ConversationScope, HistoryPage };
export type Speaker = RoomSnapshot['cast'][number];
export type ConfirmInput = ConversationScope & { id: string; text: string; mode?: InputMode; actorId?: string | null };

export class Chat {
  private readonly saves: Saves;
  private readonly pending = new Map<string, { input: ConfirmInput; epoch: number }>();
  private confirming: { input: ConfirmInput; result: Promise<void> } | undefined;

  constructor(saves: Saves) { this.saves = saves; }
  get restoreVersion() { return this.saves.restoreVersion; }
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
    return this.excludePending(scope, this.saves.chatHistory(scope, options));
  }
  search(scope: ConversationScope, keyword: string, speaker: string | null) {
    const hidden = this.hidden(scope);
    return this.saves.chatSearch(scope, keyword, speaker).filter(item => !hidden.has(item.id));
  }
  focus(scope: ConversationScope, sequence: number) { return this.excludePending(scope, this.saves.chatFocus(scope, sequence)); }
  private excludePending(scope: ConversationScope, page: HistoryPage): HistoryPage {
    const hidden = this.hidden(scope);
    if (!hidden.size) return page;
    return { ...page, count: Math.max(0, page.count - hidden.size), rows: page.rows.filter(item => !hidden.has(item.id)) };
  }
  private hidden(scope: ConversationScope) {
    const hidden = this.saves.uncommittedReplies(scope);
    const pending = this.pendingInput(scope)?.id;
    if (pending) hidden.add(pending);
    return hidden;
  }

  get memoSaveFailed() { return this.saves.state === 'failed'; }
  memos(scope:ConversationScope) { return this.saves.memoList(scope); }
  memoSource(scope:ConversationScope,id:string) { return this.saves.memoSource(scope,id); }
  changeMemo(...args:Parameters<Saves['changeMemo']>) { return this.saves.changeMemo(...args); }

  inputRecord(message: Message) { return this.saves.chatInputRecord(message); }
  origin(message: Message) { return this.saves.chatOrigin(message); }
  transcript(scope: ConversationScope, format: 'txt' | 'markdown') {
    return { name: 'talking-novel-v2-conversation.' + (format === 'txt' ? 'txt' : 'md'), mime: 'text/plain' as const,
      content: this.saves.chatTranscript(scope, format, this.hidden(scope)) };
  }
  sent(scope: ConversationScope) { return this.saves.chatSent(scope); }
  position(scope: ConversationScope, id: string) { return this.saves.chatPosition(scope, id); }
  stageDraft(scope: ConversationScope, input: string, composer: DraftComposer) { this.saves.stageChatDraft(scope, input, composer); }
  pendingInput(scope: ConversationScope): ConfirmInput | undefined {
    const key = scope.roomId + ':' + scope.branchId;
    const plan = this.pending.get(key);
    if (!plan) return undefined;
    if (plan.epoch !== this.restoreVersion || this.saves.chatInputSaved(scope, plan.input.id)) {
      this.pending.delete(key);
      return undefined;
    }
    return { ...plan.input };
  }
  draft(scope: ConversationScope) { return this.saves.chatDraft(scope); }
  withdrawal(scope:ConversationScope,id:string) {
    const info = this.saves.withdrawal(scope,id);
    return info && {shared:info.shared,count:info.count};
  }
  withdrawReply(scope:ConversationScope,id:string) { return this.saves.withdrawReply(scope,id); }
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
    const key = input.roomId + ':' + input.branchId;
    const unresolved = this.pendingInput(input);
    if (unresolved && unresolved.id !== input.id) return Promise.reject(new Error('保留中の入力を先に再試行してください。'));
    const request = { ...input };
    try {
      this.saves.stageChatInput(request, request.id, request.text, request.mode ?? 'free', request.actorId ?? null);
    } catch (error) {
      return Promise.reject(error);
    }
    if (!this.saves.chatInputSaved(request, request.id)) {
      this.pending.set(key, { input: request, epoch: this.restoreVersion });
    }
    const result = this.retry().then(() => { this.pending.delete(key); }).finally(() => { this.confirming = undefined; });
    this.confirming = { input: request, result };
    return result;
  }
}
