import { visibleToModel } from './thought-policy.ts';
import { aiCanControl } from './cast-rules.ts';
import { index } from './schema.ts';
import type { Generation, Message } from './conversation.ts';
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
  const replyCounts = new Map<string, number>();
  for (const message of data.messages) {
    check(scope(message) && message.display.length > 0, 'Invalid message scope or content');
    const sequence = message.branchId + ':' + message.sequence;
    check(!sequences.has(sequence), 'Duplicate message sequence');
    sequences.add(sequence);
    const fork = branches.get(message.branchId)?.fork;
    if (fork) check(message.sequence > (messages.get(fork.messageId)?.sequence ?? -1), 'Message precedes branch fork');
    const generated = message.generationId === null ? undefined : generations.get(message.generationId);
    if (message.generationId !== null) {
      replyCounts.set(message.generationId, (replyCounts.get(message.generationId) ?? 0) + 1);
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
      const characterMode = mode !== 'direction' && (mode !== 'free' || actorId !== null);
      const part = message.display[0];
      check(message.origin === 'user' && message.generationId === null && message.display.length === 1 &&
        (characterMode ? actorId !== null && controls.get(message.roomId)?.get(actorId) === 'user-only' : actorId === null) &&
        part?.kind === (characterMode ? mode === 'free' ? 'dialogue' : mode : 'narration') && part?.speakerId === actorId, 'Invalid user composition');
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
  const accepted = new Set<string>();
  for (const generation of data.generations) {
    check(scope(generation), 'Invalid generation scope');
    const { turn } = generation;
    if (!turn) continue;
    const { target, sequence } = validateTurnLinks(generation, messages, check);
    const reply = turn.acceptedId === null ? undefined : messages.get(turn.acceptedId);
    const replies = replyCounts.get(generation.id) ?? 0;
    if (turn.resolution === 'accepted') {
      check(turn.dispatch === 'responded' && generation.state === 'completed' && generation.nativeEnd === 'confirmed' &&
        reply?.generationId === generation.id && reply.origin === 'ai' && reply.sequence > sequence &&
        reply.sent?.role === 'assistant' && replies === 1 && (reply.deletedAt !== null || !accepted.has(target)), 'Invalid or duplicate accepted generation');
      if (turn.acceptedChars !== undefined) {
        check(reply?.sent && turn.acceptedChars === Array.from(reply.sent.content).length, 'Invalid accepted reply length');
      }
      if (reply?.deletedAt === null) accepted.add(target);
    } else check(turn.acceptedId === null && replies === 0, 'Unaccepted generation cannot have a confirmed reply');
  }
  const memories = index(data.memories);
  for (const memory of data.memories) {
    const info = memory.memo;
    if (info) {
      const previous = info.replaces && memories.get(info.replaces);
      const evidence = info.evidenceId && messages.get(info.evidenceId);
      check(scope(memory) && memory.userConfirmed === (info.confirmedBy === 'user') &&
        (!info.actorId || controls.get(memory.roomId)?.has(info.actorId)) &&
        (!info.anchorId || messages.get(info.anchorId)?.roomId === memory.roomId) &&
        (info.source === 'manual' ? !info.evidenceId && memory.author === 'user' :
          evidence && evidence.roomId === memory.roomId && evidence.origin === memory.author) &&
        (!info.replaces || (previous && previous.memo && previous.roomId === memory.roomId &&
          previous.memo.evidenceId === info.evidenceId && previous.author === memory.author)) &&
        (info.state !== 'withdrawn' || (info.replaces && memory.userConfirmed)), 'Invalid fixed memory');
      continue;
    }
    check(scope(memory) && (!memory.userConfirmed || memory.author === 'user'), 'Invalid memory scope or confirmation');
  }
  rejectCycles(data.memories, row=>row.memo?.replaces ?? undefined, check);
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

export function validateTurnLinks(generation: Generation, messages: ReadonlyMap<string, Message>,
  check: (condition: unknown, detail: string) => void) {
  const { turn } = generation;
  if (!turn) return { target: '', sequence: -1 };
  const last = turn.inputs[turn.inputs.length - 1];
  check(last, 'Missing current input in generation request');
  const basis = new Set(turn.basis);
  check(turn.basis[turn.basis.length - 1] === last?.messageId && basis.size === turn.basis.length &&
    turn.basis.every(id => messages.get(id)?.roomId === generation.roomId), 'Invalid stored generation context');
  let sequence = -1;
  if (turn.historyIds) {
    const ids = new Set(turn.historyIds);
    check(ids.size===turn.historyIds.length && turn.historyIds.every((id,i)=>
      basis.has(id) && generation.request[i+1]?.role===(messages.get(id)?.sent?.role ?? 'user')) &&
      turn.inputs.every(link=>!ids.has(link.messageId) && (link.requestIndex===null ||
        link.requestIndex>turn.historyIds!.length)), 'Invalid dispatched history');
  }
  let requestIndex = -1;
  for (const input of turn.inputs) {
    const message = messages.get(input.messageId);
    check(message?.roomId === generation.roomId && message.branchId === generation.branchId &&
      message.origin === 'user' && message.sent === null && message.sequence > sequence &&
      basis.has(input.messageId) && (input.requestIndex === null ? !visibleToModel(message, 'P2') :
        input.requestIndex > requestIndex && generation.request[input.requestIndex]?.role === 'user'),
      'Invalid generation input link');
    sequence = message?.sequence ?? sequence;
    if (input.requestIndex !== null) requestIndex = input.requestIndex;
  }
  check(requestIndex >= 0 && requestIndex === generation.request.length - 1, 'Missing current input in generation request');
  check(turn.dispatch !== 'prepared' || (generation.nativeEnd === 'not-started' && turn.resolution !== 'accepted'),
    'Prepared generation could not have reached native inference');
  check(turn.dispatch !== 'responded' || ['confirmed', 'host-restarted'].includes(generation.nativeEnd),
    'Invalid generation response status');
  return { target: last?.messageId ?? '', sequence };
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
