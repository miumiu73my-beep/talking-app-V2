import { LaylaSDK } from '@layla-network/sdk';
import type { Connection, LlmPort, StreamEvent, StreamResult } from '../application/ports/llm.ts';
import type { LlmMessage } from '../core/domain/conversation.ts';

export function hasLaylaBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.ReactNativeWebView?.postMessage === 'function';
}

export class LaylaLlm implements LlmPort {
  private readonly sdk: LaylaSDK;
  private readonly bridge: () => boolean;

  constructor(sdk = new LaylaSDK(), bridge = hasLaylaBridge) {
    this.sdk = sdk;
    this.bridge = bridge;
  }

  connection(): Connection { return this.bridge() ? 'layla-bridge' : 'unavailable'; }

  async laylaVersion() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try { return (await this.sdk.contextual.getExecutionContext({ signal: controller.signal })).app_version; }
    finally { clearTimeout(timer); }
  }

  async stream(messages: readonly LlmMessage[], receive: (event: StreamEvent) => void, signal: AbortSignal): Promise<StreamResult> {
    if (!this.bridge()) throw new Error('Layla bridge is unavailable');
    const stream = this.sdk.chat.completions.stream({
      model: 'layla', messages: messages.map(message => ({ role: message.role, content: message.content })), signal,
    });
    // Consume the SDK queue instead of letting chunks accumulate behind event listeners.
    let observed = false;
    for await (const chunk of stream) {
      if (signal.aborted) break;
      const delta = chunk.choices[0]?.delta;
      if (!observed && (delta?.content || delta?.reasoning || delta?.tool_calls?.length)) {
        observed = true;
        receive({ type: 'inference' });
      }
      if (delta?.content) receive({ type: 'content', delta: delta.content });
    }
    const final = await stream.finalChatCompletion();
    const choice = final.choices[0];
    return { content: choice?.message.content ?? '', terminal: signal.aborted || !choice ? 'unknown' : 'confirmed',
      ...(choice && !signal.aborted ? { sdkFinish: choice.finish_reason } : {}),
      incomplete: choice?.finish_reason !== 'stop' };
  }
}
