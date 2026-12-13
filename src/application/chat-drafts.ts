import type { DraftComposer } from '../core/domain/conversation.ts';
import type { Chat, ConversationScope } from './chat.ts';

export type DraftValue = DraftComposer & { input: string };
type Status = 'saved' | 'dirty' | 'saving' | 'failed';
type Pending = { scope: ConversationScope; value: DraftValue; serial: number; staged: number; epoch: number;
  status: Status; timer?: ReturnType<typeof setTimeout>; saving?: Promise<void> };

export class ChatDrafts {
  private readonly chat: Chat;
  private readonly entries = new Map<string, Pending>();
  private readonly listeners = new Set<() => void>();
  private readonly debounce: number;
  constructor(chat: Chat, debounce = 600) { this.chat = chat; this.debounce = debounce; }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  value(scope: ConversationScope, fallback: DraftValue): DraftValue {
    const entry = this.get(scope);
    if (entry) return structuredClone(entry.value);
    const stored = this.chat.draft(scope);
    if (!stored) return structuredClone(fallback);
    return { ...(stored.composer ?? fallback), input: stored.input };
  }

  state(scope: ConversationScope): Status { return this.get(scope)?.status ?? 'saved'; }

  update(scope: ConversationScope, value: DraftValue): void {
    const key = scopeKey(scope);
    const entry = this.get(scope) ?? { scope: { ...scope }, value, serial: 0, staged: 0, epoch: this.chat.restoreVersion, status: 'saved' };
    entry.serial++;
    entry.value = structuredClone(value);
    entry.status = 'dirty';
    this.entries.set(key, entry);
    this.schedule(entry);
    this.publish();
  }

  pause(scope: ConversationScope): void { clearTimeout(this.get(scope)?.timer); }
  async settle(scope: ConversationScope): Promise<void> {
    await this.get(scope)?.saving?.catch(() => { /* Existing failures can be retried with the input commit. */ });
  }
  resume(scope: ConversationScope): void {
    const entry = this.get(scope);
    if (entry?.status === 'dirty') this.schedule(entry);
  }

  async save(scope: ConversationScope): Promise<void> {
    const entry = this.get(scope);
    if (!entry || this.chat.pendingInput(scope)) return;
    clearTimeout(entry.timer);
    if (entry.saving) return entry.saving;
    const serial = entry.serial;
    entry.status = 'saving';
    this.publish();
    const persist = async () => {
      try {
        if (entry.staged !== serial) {
          const { input, mode, actorId, position } = entry.value;
          this.chat.stageDraft(scope, input, { mode, actorId, position });
          entry.staged = serial;
        }
        await this.chat.retry();
        if (entry.serial === serial && this.entries.get(scopeKey(scope)) === entry) this.entries.delete(scopeKey(scope));
        else { entry.status = 'dirty'; this.schedule(entry); }
      } catch (error) {
        entry.status = 'failed';
        throw error;
      }
    };
    entry.saving = persist().finally(() => { delete entry.saving; this.publish(); });
    return entry.saving;
  }

  completed(scope: ConversationScope): void {
    clearTimeout(this.get(scope)?.timer);
    this.entries.delete(scopeKey(scope));
    this.publish();
  }

  private get(scope: ConversationScope) {
    const key = scopeKey(scope);
    const entry = this.entries.get(key);
    if (!entry || entry.epoch === this.chat.restoreVersion) return entry;
    clearTimeout(entry.timer);
    this.entries.delete(key);
    return undefined;
  }

  private schedule(entry: Pending) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (this.get(entry.scope) !== entry || this.chat.pendingInput(entry.scope)) return;
      void this.save(entry.scope).catch(() => { /* Held in memory for explicit retry and rescue. */ });
    }, this.debounce);
  }

  private publish() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* View state cannot interrupt persistence. */ }
    }
  }
}

const scopeKey = (scope: ConversationScope) => scope.roomId + ':' + scope.branchId;
