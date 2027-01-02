import type { LlmMessage } from '../core/domain/conversation.ts';
import type { FixedSections } from './roleplay-prompt.ts';
import type { PromptParts } from './request.ts';

export const defaultContext = 8192;

export function contextSize(value: number) {
  if (!Number.isSafeInteger(value) || value < 256 || value > 2_097_152) {
    throw new Error('Layla本体のコンテキスト長を256以上の整数で入力してください。');
  }
  return value;
}

const encoder = new TextEncoder();
const estimate = (text: string) => Math.ceil(encoder.encode(text).length / 3);
export const messageCost = (rows: readonly LlmMessage[]) => rows.reduce((sum, row) => sum + estimate(row.content) + 8, 0);

export function contextBudget(fixed: FixedSections, parts: PromptParts, limit: number, reserve = 768) {
  const sections = {
    固定指示: estimate(fixed.rules), 世界と物語: estimate(fixed.world), 人物設定: estimate(fixed.cast),
    作者開始情報: estimate(fixed.opening), ...(fixed.memory && {固定メモ:estimate('\n\n'+fixed.memory)}),
    ...(fixed.excerpt && {会話の抜粋:estimate('\n\n'+fixed.excerpt)}),
    会話と先行入力: messageCost(parts.confirmed),
    可変指示: messageCost(parts.variable), 最新入力: messageCost([parts.input]),
  };
  const fixedTokens = messageCost(parts.fixed);
  const input = fixedTokens + sections.会話と先行入力 + sections.可変指示 + sections.最新入力 + 16;
  const reason = fixedTokens + reserve + 16 > limit ? 'fixed' : input + reserve > limit ? 'history' : null;
  return { limit, reserve, input, sections, reason };
}

export function budgetMessage(reason: ReturnType<typeof contextBudget>['reason']) {
  if (reason === 'fixed') return '固定設定と応答の余裕が文脈予算を超えています。Laylaの設定または新しいルームの固定設定を確認してください。';
  if (reason === 'history') return '履歴をすべて除いても固定設定・今回の入力と指示・応答予約が文脈予算を超えています。入力の長さと文脈長を確認してください。';
  return '';
}

export type HistoryMode = 'minimal' | 'batch';
export const batchStart = 0.7;
export const batchTarget = 0.5;

// History already excludes private thoughts and expired directions. The rest of
// confirmed contains other inputs from THIS request and must never be evicted.
export function selectHistory(fixed: FixedSections, parts: PromptParts, ends: readonly number[], limit: number, reserve: number,
  mode: HistoryMode = 'minimal', excerptMax = 0, fixedOmission?: number) {
  const full = contextBudget(fixed,parts,limit,reserve);
  const fixedCost = messageCost(parts.fixed);
  const count = ends[ends.length - 1] ?? 0;
  const costs = ends.map((end,i)=>messageCost(parts.confirmed.slice(ends[i-1] ?? 0,end)));
  const prior = costs.reduce((total,value)=>total+value,0);
  const current = full.input - fixedCost - prior - 16;
  const base = fixedCost + 16 + reserve;
  let remaining = 0, omitted = 0;
  // Replay confirmed turns only. A transient large request must not move the batch boundary.
  // Integer percentages avoid rounding down exact boundaries such as 0.7 * 90.
  const startLimit = Math.floor(limit * Math.round(batchStart * 100) / 100);
  const targetLimit = Math.floor(limit * Math.round(batchTarget * 100) / 100);
  const events = [];
  // Room for the excerpt inside the same target, once anything has been dropped. At most a quarter
  // of what cleanup leaves for conversation, so large settings never squeeze out recent turns.
  const quarter = Math.floor((targetLimit - base) / 4);
  const hold = quarter < 150 ? 0 : Math.min(excerptMax, quarter);
  for (const [latest,cost] of costs.entries()) {
    remaining += cost;
    if (fixedOmission !== undefined) { if (latest < fixedOmission) { remaining -= cost; omitted++; } continue; }
    if (mode === 'minimal' || base + (omitted ? hold : 0) + remaining <= startLimit) continue;
    const before = base + (omitted ? hold : 0) + remaining;
    const start = omitted;
    // The newest confirmed turn survives ordinary cleanup, even above the target.
    while (omitted < latest && base + hold + remaining > targetLimit) {
      remaining -= costs[omitted++]!;
    }
    if (omitted > start) events.push({turn:latest+1, before, after:base+hold+remaining, removed:omitted-start});
  }
  const batchOmitted = omitted;
  while (fixedOmission === undefined && omitted < costs.length && fixedCost + current + 16 + remaining + reserve + (batchOmitted ? hold : 0) > limit) {
    remaining -= costs[omitted++]!;
  }
  const omittedMessages = ends[omitted-1] ?? 0;
  const budget = omitted ? contextBudget(fixed,{...parts,confirmed:parts.confirmed.slice(omittedMessages)},limit,reserve) : full;
  const usage = { limit,reserve,before:full.input,after:budget.input,fixed:fixedCost,history:remaining,current,
    turns:ends.length,omitted,sentMessages:count-omittedMessages,omittedMessages };
  return { ...budget, usage, batchOmitted, extraOmitted:omitted-batchOmitted, events, excerptRoom:batchOmitted ? hold : 0 };
}
