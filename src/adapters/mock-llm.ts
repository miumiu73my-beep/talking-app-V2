import type { LlmMessage } from '../core/domain/conversation.ts';
import type { LlmPort, StreamEvent, StreamResult } from '../application/ports/llm.ts';

export class MockLlm implements LlmPort {
  private readonly respond: LlmPort['stream'];
  constructor(respond: LlmPort['stream']) { this.respond = respond; }
  connection(): 'mock' { return 'mock'; }
  stream(messages: readonly LlmMessage[], receive: (event: StreamEvent) => void, signal: AbortSignal): Promise<StreamResult> {
    return this.respond(messages, receive, signal);
  }
}
