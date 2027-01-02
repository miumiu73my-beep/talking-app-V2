import type { Generation, LlmMessage, Message } from '../core/domain/conversation.ts';

import { neutralContinuation, visibleToModel } from '../core/domain/thought-policy.ts';
import type { ThoughtPolicy } from '../core/domain/thought-policy.ts';

type Input = { message: Message; omit?: boolean; prior?: LlmMessage | undefined };
export type TurnPlan = { historyIds:string[]; privacyExcluded:number; historyEnds: number[]; history: LlmMessage[]; inputs: Input[]; targetId: string };

import { publicHistory, sentInputRecords } from '../core/domain/public-history.ts';
export { sentInputRecords };

export function sameTurnBasis(messages: readonly Message[], ids: readonly string[]) {
  return messages.length === ids.length && messages.every((message, index) => message.id === ids[index]);
}

export function planTurn(messages: readonly Message[], attempts: readonly Generation[], branchId: string, targetId: string,
  retryId?: string, policy: ThoughtPolicy = 'P1', fixture?:ReadonlyMap<string,{content:string; trialId?:string}>): TurnPlan {
  const target = messages[messages.length - 1];
  if (!target || target.id !== targetId || target.branchId !== branchId || target.origin !== 'user' || target.sent !== null) {
    throw new Error('現在の分岐の末尾にある保存済み入力を選んでください。');
  }
  const attempted = sentInputRecords(attempts);
  const groups = new Map<string,string>();
  let previous: Generation | undefined;
  let targetAttempt: Generation | undefined;
  let withdrawn: Generation | undefined;
  for (const candidate of attempts) {
    const turn = candidate.turn;
    if (!turn) continue;
    // A rejected attempt still delimits a user turn. Retries share the target.
    const end = turn.inputs[turn.inputs.length - 1]?.messageId;
    if (end && !candidate.deletedAt && turn.dispatch !== 'prepared') {
      for (const link of turn.inputs) groups.set(link.messageId,end);
      if (turn.acceptedId) groups.set(turn.acceptedId,end);
    }
    if (candidate.id === retryId) previous = candidate;
    if (turn.inputs[turn.inputs.length - 1]?.messageId === targetId) {
      // A withdrawn reply leaves the timeline. Its immutable generation no longer blocks the input.
      if (turn.resolution === 'accepted' && messages.some(m => m.id === turn.acceptedId)) throw new Error('この応答は採用済みです。');
      if (turn.resolution === 'accepted' && candidate.branchId===branchId) withdrawn = candidate;
      targetAttempt = turn.resolution === 'accepted' ? undefined : candidate;
    }
  }
  if (retryId !== undefined) {
    if (!previous?.turn || previous.id !== targetAttempt?.id || previous.branchId !== branchId ||
        previous.turn.resolution === 'accepted' || !sameTurnBasis(messages, previous.turn.basis) || ['pending', 'streaming'].includes(previous.state)) {
      throw new Error('再試行できる候補がありません。');
    }
  } else if (targetAttempt && !(targetAttempt.turn?.dispatch === 'prepared' && targetAttempt.state === 'pending')) {
    throw new Error('この入力は生成要求に登録済みです。候補の再試行を選んでください。');
  }
  previous ??= withdrawn;
  const replay = new Map(previous?.turn?.inputs.map(link => [link.messageId,
    link.requestIndex === null || previous?.turn?.dispatch === 'prepared' ? undefined : previous?.request[link.requestIndex]]));
  const allowed = policy==='P2' ? publicHistory(messages,attempts,fixture) : undefined;
  const historyIds:string[] = [];
  let privacyExcluded = 0;
  const history: LlmMessage[] = [];
  const historyEnds: number[] = [];
  let group: string | undefined;
  const inputs: Input[] = [];
  for (const message of messages) {
    const sent = attempted.get(message.id);
    if (replay.has(message.id) || message.id === targetId) {
      inputs.push({ message, prior: replay.get(message.id) ?? sent ?? undefined });
    } else if (message.sent || attempted.has(message.id)) {
      const wire = message.sent ?? sent;
      // A dispatched direction belongs to its original turn only. Retries
      // above still replay its exact wire record, including on a mixed turn.
      if (wire && allowed && !allowed.has(message.id)) { privacyExcluded++; continue; }
      if (wire && visibleToModel(message, policy) && message.composition?.mode !== 'direction') {
        const next = groups.get(message.id);
        if (history.length && (history[history.length - 1]?.role === 'assistant' || (group && group !== next))) {
          historyEnds.push(history.length);
        }
        historyIds.push(message.id);
        history.push({ ...wire });
        group = next;
      }
    } else if (message.origin === 'user' && message.branchId === branchId) inputs.push({ message });
  }
  // Override cached wire text before serialization. A P1 retry may contain the full thought.
  if (policy === 'P2') {
    const onlyThoughts = inputs.every(row => !visibleToModel(row.message, policy));
    for (const row of inputs) {
      if (visibleToModel(row.message, policy)) continue;
      row.omit = !onlyThoughts || row.message.id !== targetId;
      row.prior = row.omit ? undefined : { role: 'user', content: neutralContinuation };
    }
  }
  if (history.length) historyEnds.push(history.length);
  return { historyIds, privacyExcluded, history, historyEnds, inputs, targetId };
}
