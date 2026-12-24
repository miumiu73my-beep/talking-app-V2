import type { LlmMessage } from '../../core/domain/conversation.ts';

export type Connection = 'unavailable' | 'layla-bridge' | 'mock';
export type StreamEvent = { type: 'sdk-error' } | { type: 'inference' } | { type: 'content'; delta: string; requestStop?: () => boolean };
export type StreamResult = {
  content: string;
  terminal: 'confirmed' | 'unknown';
  reasoningDelta?: boolean;
  sdkFinish?: 'stop' | 'tool_calls';
  incomplete?: boolean;
  exactTokens?: { input: number; output: number };
};

export interface LlmPort {
  laylaVersion?(): Promise<string>;
  connection(): Connection;
  stream(
    messages: readonly LlmMessage[], receive: (event: StreamEvent) => void, signal: AbortSignal,
  ): Promise<StreamResult>;
}
