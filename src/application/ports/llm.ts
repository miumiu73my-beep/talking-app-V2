import type { LlmMessage } from '../../core/domain/conversation.ts';

export type Connection = 'unavailable' | 'layla-bridge' | 'mock';
export type StreamEvent = { type: 'inference' } | { type: 'content'; delta: string };
export type StreamResult = {
  content: string;
  terminal: 'confirmed' | 'unknown';
  incomplete?: boolean;
  exactTokens?: { input: number; output: number };
};

export interface LlmPort {
  connection(): Connection;
  stream(
    messages: readonly LlmMessage[], receive: (event: StreamEvent) => void, signal: AbortSignal,
  ): Promise<StreamResult>;
}
