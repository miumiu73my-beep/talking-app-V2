import { formatBranchTranscript } from '../core/domain/transcript.ts';
import type { ChatRoom } from '../core/domain/conversation.ts';
import type { Branch, LlmMessage, Message } from '../core/domain/conversation.ts';

export type ConversationScope = { roomId: string; branchId: string };
export type HistoryPage = { rows: Message[]; count: number; before: number | null; after: number | null };
export const historyPageSize = 40;

export class HistoryIndex {
  private readonly branches = new Map<string, Branch>();
  private readonly byId = new Map<string, Message>();
  private readonly byBranch = new Map<string, Message[]>();
  private last: { roomId: string; branchId: string; rows: Message[] } | undefined;

  constructor(branches: readonly Branch[], messages: readonly Message[]) {
    for (const branch of branches) this.branches.set(branch.id, branch);
    for (const message of messages) {
      this.byId.set(message.id, message);
      const group = this.byBranch.get(message.branchId);
      if (group) group.push(message);
      else this.byBranch.set(message.branchId, [message]);
    }
    for (const group of this.byBranch.values()) group.sort((a, b) => a.sequence - b.sequence);
  }

  page(scope: ConversationScope, options: { before?: number; after?: number; limit?: number } = {}): HistoryPage {
    const rows = this.timeline(scope);
    const limit = options.limit ?? historyPageSize;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid history page size');
    if (options.before !== undefined && options.after !== undefined) throw new Error('Choose one history cursor');
    const max = options.before === undefined ? rows.length : boundary(rows, options.before, false);
    const min = options.after === undefined ? Math.max(0, max - limit) : boundary(rows, options.after, true);
    const end = options.after === undefined ? max : Math.min(rows.length, min + limit);
    return { rows: structuredClone(rows.slice(min, end)), count: rows.length,
      before: min > 0 ? rows[min]?.sequence ?? null : null, after: end < rows.length ? rows[end - 1]?.sequence ?? null : null };
  }

  confirmed(scope: ConversationScope): readonly Message[] { return this.timeline(scope); }

  sent(scope: ConversationScope): LlmMessage[] {
    return this.timeline(scope).flatMap(message => message.sent === null ? [] : [{ ...message.sent }]);
  }

  search(scope: ConversationScope, keyword: string, speakerId: string | null) {
    const query = keyword.normalize('NFKC').toLocaleLowerCase('ja').trim();
    if (!query && !speakerId) return [];
    return this.timeline(scope).flatMap(message => {
      const segment = message.display.find(part => (!speakerId || part.speakerId === speakerId) &&
        (!query || part.text.normalize('NFKC').toLocaleLowerCase('ja').includes(query)));
      if (!segment) return [];
      const from = query ? Math.max(0, segment.text.normalize('NFKC').toLocaleLowerCase('ja').indexOf(query) - 25) : 0;
      return [{ id: message.id, sequence: message.sequence, preview: segment.text.slice(from, from + 100) }];
    });
  }

  transcript(scope: ConversationScope, room: ChatRoom, format: 'txt' | 'markdown', hidden?: ReadonlySet<string>) {
    return formatBranchTranscript(room, this.requireBranch(scope.branchId, scope.roomId).name, this.timeline(scope).filter(item => !hidden?.has(item.id)), format);
  }

  focus(scope: ConversationScope, sequence: number): HistoryPage {
    const rows = this.timeline(scope);
    const position = boundary(rows, sequence, false);
    const min = Math.max(0, position - Math.floor(historyPageSize / 2));
    const end = Math.min(rows.length, min + historyPageSize);
    return { rows: structuredClone(rows.slice(min, end)), count: rows.length,
      before: min > 0 ? rows[min]?.sequence ?? null : null, after: end < rows.length ? rows[end - 1]?.sequence ?? null : null };
  }

  position(scope: ConversationScope, id: string): number | undefined {
    const record = this.byId.get(id);
    if (!record || record.roomId !== scope.roomId || record.deletedAt !== null) return undefined;
    const rows = this.timeline(scope);
    return rows[boundary(rows, record.sequence, false)]?.id === id ? record.sequence : undefined;
  }

  nextSequence(scope: ConversationScope): number {
    const branch = this.requireBranch(scope.branchId, scope.roomId);
    const own = this.byBranch.get(branch.id) ?? [];
    const last = own[own.length - 1]?.sequence;
    const anchor = branch.fork === null ? undefined : this.byId.get(branch.fork.messageId)?.sequence;
    return (last ?? anchor ?? -1) + 1;
  }

  private timeline(scope: ConversationScope): Message[] {
    if (this.last?.roomId === scope.roomId && this.last.branchId === scope.branchId) return this.last.rows;
    const parts: Message[][] = [];
    const visited = new Set<string>();
    let current = this.requireBranch(scope.branchId, scope.roomId);
    if (current.deletedAt !== null) throw new Error('Archived branch');
    let through = Infinity;
    while (true) {
      if (visited.has(current.id)) throw new Error('Cyclic branch history');
      visited.add(current.id);
      const group = this.byBranch.get(current.id) ?? [];
      parts.push(group.slice(0, boundary(group, through, true)).filter(message => message.deletedAt === null && message.roomId === scope.roomId));
      if (current.fork === null) break;
      const anchor = this.byId.get(current.fork.messageId);
      if (!anchor || anchor.roomId !== scope.roomId || anchor.branchId !== current.fork.branchId) {
        throw new Error('Invalid history fork');
      }
      through = anchor.sequence;
      current = this.requireBranch(current.fork.branchId, scope.roomId);
    }
    const rows = parts.reverse().flat();
    this.last = { ...scope, rows };
    return rows;
  }

  private requireBranch(id: string, roomId: string): Branch {
    const branch = this.branches.get(id);
    if (!branch || branch.roomId !== roomId) throw new Error('Branch does not belong to the room');
    return branch;
  }
}

function boundary(rows: readonly Message[], sequence: number, inclusive: boolean): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = rows[mid]?.sequence ?? Infinity;
    if (value < sequence || (inclusive && value === sequence)) low = mid + 1;
    else high = mid;
  }
  return low;
}
