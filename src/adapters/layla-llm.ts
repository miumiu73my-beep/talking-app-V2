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
    // SDK 7.8.1 abort() closes the consumer immediately and swallows late chunks.
    // Send its cancel command to the same live job without closing the SDK queue.
    // The Mini-App serializes generations. Only retain the routing id, never the event.
    let id: string | null = null;
    function observe(event: MessageEvent) {
      if (typeof event.data !== 'string') return;
      try {
        const wire = JSON.parse(event.data);
        if (wire?.event === 'on_message') id = typeof wire.id === 'string' ? wire.id : null;
        if (wire?.event === 'on_error' && id && wire.id === id) receive({ type: 'sdk-error' });
      } catch { /* Not a Layla event. */ }
    }
    function requestStop() {
      if (stream.isClosed() || signal.aborted || !id || !hasLaylaBridge()) return false;
      window.ReactNativeWebView!.postMessage(JSON.stringify({ ...stream.cancelMessage(), id }));
      return true;
    }
    let observed = false;
    let reasoningDelta = false;
    if (typeof window !== 'undefined') window.addEventListener('message', observe, true);
    try {
      for await (const chunk of stream) {
        if (signal.aborted) break;
        const delta = chunk.choices[0]?.delta;
        if (delta?.reasoning) reasoningDelta = true;
        if (!observed && (delta?.content || delta?.reasoning || delta?.tool_calls?.length)) {
          observed = true;
          receive({ type: 'inference' });
        }
        if (delta?.content) receive({ type: 'content', delta: delta.content, requestStop });
      }
    } finally {
      if (typeof window !== 'undefined') window.removeEventListener('message', observe, true);
    }
    const final = await stream.finalChatCompletion();
    const choice = final.choices[0];
    return { reasoningDelta, content: choice?.message.content ?? '', terminal: signal.aborted || !choice ? 'unknown' : 'confirmed',
      ...(choice && !signal.aborted ? { sdkFinish: choice.finish_reason } : {}),
      incomplete: choice?.finish_reason !== 'stop' };
  }
}
