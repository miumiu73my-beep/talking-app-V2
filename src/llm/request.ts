import type { LlmMessage } from '../core/domain/conversation.ts';

export type PromptParts = {
  fixed: readonly LlmMessage[];
  confirmed: readonly LlmMessage[];
  variable: readonly LlmMessage[];
  input: LlmMessage;
};

/** The caller supplies confirmed sent text and owns all content/length policies. */
export function assembleRequest(parts: PromptParts): LlmMessage[] {
  return [...parts.fixed, ...parts.confirmed, ...parts.variable, parts.input]
    .map(({ role, content }) => ({ role, content }));
}
