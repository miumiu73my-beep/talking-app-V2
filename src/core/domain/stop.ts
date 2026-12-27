import { instant, integer, nullable, object, oneOf, string } from './schema.ts';
import type { Shape } from './schema.ts';

export const currentStop = 'A-2-3.1';
export const previousChatStop = 'A-5-3.1';
export const chatStop = 'D-2.1';
export const focusStop = 'A-5-2.1';
export const stopRule = object({
  version: oneOf('R11', currentStop, focusStop, previousChatStop, chatStop),
  reason: oneOf('sdk', 'wait', 'user-line', 'length', 'manual', 'timeout', 'error'),
  decision: nullable(oneOf('wait', 'user-line', 'length')),
  decidedAt: nullable(instant), requestedAt: nullable(instant), abortAt: nullable(instant),
  sdkEndAt: nullable(instant), sdkErrorAt: nullable(instant), sdkFinish: nullable(oneOf('stop', 'tool_calls')),
  // A terminal event is observable. The SDK does not report whether cancel caused it.
  response: oneOf('end', 'error', 'unconfirmed', 'not-requested'),
  receivedChars: integer, keptChars: integer, kept: string, omitted: string, afterRequest: string,
});
export type StopRecord = Shape<typeof stopRule>;
export type StopVersion = StopRecord['version'];

export function matchesStop(raw: string, stop: StopRecord) {
  return raw === stop.kept + stop.omitted && raw.endsWith(stop.afterRequest) &&
    stop.receivedChars === Array.from(raw).length && stop.keptChars === Array.from(stop.kept).length &&
    (stop.decision === null) === (stop.decidedAt === null) &&
    (stop.requestedAt ? stop.decision !== null && stop.response === (stop.sdkEndAt ? 'end' : stop.sdkErrorAt ? 'error' : 'unconfirmed')
      : !stop.afterRequest && stop.response === 'not-requested') &&
    (stop.decision !== null || !stop.omitted) && (stop.version !== 'R11' || stop.decision === null);
}

export const endLabels = { sdk: 'SDK正常終了', wait: '返答待ち', 'user-line': 'ユーザー専用台詞', length: '文末・返信量',
  manual: '手動中断', timeout: '時間切れ', error: '生成失敗' };
export function stopText(s: StopRecord) {
  return [endLabels[s.reason], s.decision && s.decision !== s.reason && '検出 ' + endLabels[s.decision], '受信 ' + s.receivedChars + '字・採用候補 ' + s.keptChars + '字',
    s.requestedAt ? '停止要求 ' + s.requestedAt : s.omitted ? '候補のみ制御（停止要求なし）' : '自動停止要求なし',
    s.abortAt && '中断要求 ' + s.abortAt, s.sdkErrorAt && 'SDKエラー ' + s.sdkErrorAt, 'SDK終了 ' + (s.sdkEndAt ?? '未確認'),
    s.requestedAt && '要求後の受信 ' + Array.from(s.afterRequest).length + '字'].filter(Boolean).join(' ／ ');
}
