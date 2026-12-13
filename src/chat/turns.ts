import type { Generation, LlmMessage, Message } from '../core/domain/conversation.ts';

type Input = { message: Message; prior?: LlmMessage | undefined };
export type TurnPlan = { history: LlmMessage[]; inputs: Input[]; targetId: string };

export function planTurn(messages: readonly Message[], attempts: readonly Generation[], branchId: string, targetId: string,
  retryId?: string): TurnPlan {
  const target = messages[messages.length - 1];
  if (!target || target.id !== targetId || target.branchId !== branchId || target.origin !== 'user' || target.sent !== null) {
    throw new Error('現在の分岐の末尾にある保存済み入力を選んでください。');
  }
  const attempted = new Map<string, LlmMessage>();
  let previous: Generation | undefined;
  let targetAttempt: Generation | undefined;
  for (const candidate of attempts) {
    const turn = candidate.turn;
    if (!turn) continue;
    if (candidate.id === retryId) previous = candidate;
    if (turn.inputs[turn.inputs.length - 1]?.messageId === targetId) {
      if (turn.resolution === 'accepted') throw new Error('この応答は採用済みです。');
      targetAttempt = candidate;
    }
    if (turn.dispatch === 'prepared') continue;
    for (const link of turn.inputs) {
      const wire = candidate.request[link.requestIndex];
      if (wire && !attempted.has(link.messageId)) attempted.set(link.messageId, wire);
    }
  }
  if (retryId !== undefined) {
    if (!previous?.turn || previous.id !== targetAttempt?.id || previous.branchId !== branchId ||
        previous.turn.resolution === 'accepted' || ['pending', 'streaming'].includes(previous.state)) {
      throw new Error('再試行できる候補がありません。');
    }
  } else if (targetAttempt && !(targetAttempt.turn?.dispatch === 'prepared' && targetAttempt.state === 'pending')) {
    throw new Error('この入力は生成要求に登録済みです。候補の再試行を選んでください。');
  }
  const replay = new Map(previous?.turn?.inputs.map(link => [link.messageId,
    previous?.turn?.dispatch === 'prepared' ? undefined : previous?.request[link.requestIndex]]));
  const history: LlmMessage[] = [];
  const inputs: Input[] = [];
  for (const message of messages) {
    const sent = attempted.get(message.id);
    if (replay.has(message.id) || message.id === targetId) {
      inputs.push({ message, prior: replay.get(message.id) ?? sent });
    } else if (message.sent || sent) {
      const wire = message.sent ?? sent;
      if (wire) history.push({ ...wire });
    } else if (message.origin === 'user' && message.branchId === branchId) inputs.push({ message });
  }
  return { history, inputs, targetId };
}
