import { aiCanControl } from './cast-rules.ts';
import { index } from './schema.ts';
import type { Dataset } from './dataset.ts';

export function validateConversation(data: Dataset, check: (valid: unknown, detail: string) => void): void {
  const rooms = index(data.rooms);
  const branches = index(data.branches);
  const messages = index(data.messages);
  const generations = index(data.generations);
  const controls = new Map(data.rooms.map(room =>
    [room.id, new Map(room.snapshot.cast.map(member => [member.characterId, member.control]))]));
  const assigned = new Set<string>();

  for (const room of data.rooms) {
    const active = branches.get(room.activeBranchId);
    check(active?.roomId === room.id && (room.deletedAt !== null || active.deletedAt === null), 'Invalid active branch');
  }
  for (const branch of data.branches) {
    check(rooms.has(branch.roomId), 'Unknown branch room');
    if (branch.fork === null) {
      check(!assigned.has(branch.roomId), 'Multiple root branches');
      assigned.add(branch.roomId);
      continue;
    }
    const anchor = messages.get(branch.fork.messageId);
    check(anchor?.roomId === branch.roomId && anchor.branchId === branch.fork.branchId, 'Invalid branch fork');
  }
  rejectCycles(data.branches, item => item.fork?.branchId, check);
  const scope = (record: { roomId: string; branchId: string }) => branches.get(record.branchId)?.roomId === record.roomId;
  const sequences = new Set<string>();
  for (const message of data.messages) {
    check(scope(message) && message.display.length > 0, 'Invalid message scope or content');
    const sequence = message.branchId + ':' + message.sequence;
    check(!sequences.has(sequence), 'Duplicate message sequence');
    sequences.add(sequence);
    const fork = branches.get(message.branchId)?.fork;
    if (fork) check(message.sequence > (messages.get(fork.messageId)?.sequence ?? -1), 'Message precedes branch fork');
    const generated = message.generationId === null ? undefined : generations.get(message.generationId);
    if (message.generationId !== null) {
      check(generated?.roomId === message.roomId && generated.branchId === message.branchId &&
        !['pending', 'streaming'].includes(generated.state), 'Invalid message generation reference');
    }
    if (message.editedFromId !== null) {
      const previous = messages.get(message.editedFromId);
      check(previous?.branchId === message.branchId && previous.sequence < message.sequence, 'Invalid message edit source');
    }
    check(message.sent === null || (message.sent.role !== 'system' &&
      (message.origin === 'legacy' || message.sent.role === (message.origin === 'ai' ? 'assistant' : 'user'))),
    'Invalid outbound role for message origin');
    if (message.composition) {
      const { mode, actorId } = message.composition;
      const characterMode = mode !== 'free' && mode !== 'direction';
      const part = message.display[0];
      check(message.origin === 'user' && message.generationId === null && message.display.length === 1 &&
        (characterMode ? actorId !== null && controls.get(message.roomId)?.get(actorId) === 'user-only' : actorId === null) &&
        part?.kind === (characterMode ? mode : 'narration') && part?.speakerId === actorId, 'Invalid user composition');
    }
    for (const segment of message.display) {
      if (segment.kind === 'narration') {
        check(segment.speakerId === null, 'Narration has no speaker');
        continue;
      }
      const role = segment.speakerId === null ? undefined : controls.get(message.roomId)?.get(segment.speakerId);
      check(role && role !== 'forbidden', 'Unknown or forbidden speaker');
      if (message.origin === 'ai' || generated) check(aiCanControl(role), 'AI cannot control a user-only character');
    }
  }
  for (const generation of data.generations) check(scope(generation), 'Invalid generation scope');
  for (const memory of data.memories) {
    check(scope(memory) && (!memory.userConfirmed || memory.author === 'user'), 'Invalid memory scope or confirmation');
  }
  const draftBranches = new Set<string>();
  for (const draft of data.drafts) {
    check(scope(draft) && (draft.deletedAt !== null || !draftBranches.has(draft.branchId)), 'Invalid draft scope or duplicate draft');
    if (draft.composer) {
      const { actorId, position } = draft.composer;
      check(actorId === null || controls.get(draft.roomId)?.get(actorId) === 'user-only', 'Invalid draft actor');
      check(position === null || messages.get(position.messageId)?.roomId === draft.roomId, 'Invalid draft reading position');
    }
    if (draft.deletedAt === null) draftBranches.add(draft.branchId);
  }
}

function rejectCycles<T extends { id: string }>(
  records: T[], parent: (record: T) => string | undefined, check: (valid: unknown, detail: string) => void,
): void {
  const parents = new Map(records.map(record => [record.id, parent(record)]));
  const visited = new Set<string>();
  for (const first of parents.keys()) {
    const path = new Set<string>();
    let current: string | undefined = first;
    while (current !== undefined && !visited.has(current)) {
      if (path.has(current)) {
        check(false, 'Cyclic branch references');
        break;
      }
      path.add(current);
      current = parents.get(current);
    }
    for (const id of path) visited.add(id);
  }
}
