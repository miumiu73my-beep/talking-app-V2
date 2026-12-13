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
const messages = (rows: readonly LlmMessage[]) => rows.reduce((sum, row) => sum + estimate(row.content) + 8, 0);

export function contextBudget(fixed: FixedSections, parts: PromptParts, limit: number, reserve = 768) {
  const sections = {
    固定指示: estimate(fixed.rules), 世界と物語: estimate(fixed.world), 人物設定: estimate(fixed.cast),
    作者開始情報: estimate(fixed.opening), 会話と先行入力: messages(parts.confirmed),
    可変指示: messages(parts.variable), 最新入力: messages([parts.input]),
  };
  const fixedTokens = messages(parts.fixed);
  const input = fixedTokens + sections.会話と先行入力 + sections.可変指示 + sections.最新入力 + 16;
  const reason = fixedTokens + reserve + 16 > limit ? 'fixed' : input + reserve > limit ? 'history' : null;
  return { limit, reserve, input, sections, reason };
}

export function budgetMessage(reason: ReturnType<typeof contextBudget>['reason']) {
  if (reason === 'fixed') return '固定設定と応答の余裕が文脈予算を超えています。Laylaの設定または新しいルームの固定設定を確認してください。';
  if (reason === 'history') return '文脈予算を超えています。Laylaの設定を確認し、収まらない場合は履歴を保持したまま新しいルームで続けてください。';
  return '';
}
