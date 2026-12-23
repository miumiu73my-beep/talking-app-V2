import assert from 'node:assert/strict';
import test from 'node:test';

// Probe the bundled SDK against synthetic hosts only. No model is invoked.
// Import a fresh instance per host because the SDK caches its version probe.
for (const version of ['7.4.9', '7.5.0', '7.8.1']) {
  test('SDK 7.8.1 chat parameter transport on simulated Layla ' + version, { timeout: 5000 }, async t => {
    const host = new EventTarget();
    const sent = [];
    host.ReactNativeWebView = { postMessage(data) {
      const { id, cmd, data: body } = JSON.parse(data);
      const respond = (event, payload) => queueMicrotask(() => host.dispatchEvent(new MessageEvent('message',
        { data: JSON.stringify({ id, event, data: payload }) })));
      if (cmd === 'get_execution_context') {
        respond('on_get_execution_context_response', { app_version: version });
      } else {
        sent.push({cmd, body});
        respond('on_message', { delta: '模擬応答' });
        respond('on_message_end', {});
      }
    } };
    globalThis.window = host;
    t.after(() => { delete globalThis.window; });
    const { LaylaSDK } = await import(import.meta.resolve('@layla-network/sdk') + '?host=' + version);
    const messages = [{role:'user',content:'公開入力'}];
    const request = {model:'layla',messages,temperature:0.82,top_p:1,seed:123,max_tokens:64};
    const sdk = new LaylaSDK();
    await sdk.chat.completions.create({...request,signal:new AbortController().signal});
    assert.equal(sent.length,1);
    if (version === '7.4.9') {
      assert.deepEqual(sent[0],{cmd:'send_message',body:messages});
    } else {
      assert.equal(sent[0].cmd,'send_message_v2');
      assert.deepEqual(JSON.parse(sent[0].body),{...request,stream:true});
    }
  });
}
