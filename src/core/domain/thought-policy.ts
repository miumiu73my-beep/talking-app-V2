import type { Message } from './conversation.ts';

export type ThoughtPolicy = 'P1' | 'P2';
export const neutralContinuation = '【今回限りの進行指示】現在の場面から自然に会話を続けてください。';

// Apply before flattening a message into model context, including any future
// summary or memory sources. Never infer privacy from the words in free text.
export function visibleToModel(message: Message, policy: ThoughtPolicy) {
  if (policy !== 'P2' || message.origin !== 'user') return true;
  // Older user messages can carry a typed segment without composer metadata.
  if (message.composition) return message.composition.mode !== 'thought';
  return !message.display.some(part => part.kind === 'thought');
}
