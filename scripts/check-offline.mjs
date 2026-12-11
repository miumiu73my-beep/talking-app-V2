import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const profile = await mkdtemp(join(tmpdir(), 'tnv2-chromium-'));
const browser = spawn(process.env.TNV2_CHROMIUM || 'chromium', [
  '--headless=new', '--disable-background-networking', '--disable-gpu', '--no-first-run',
  '--remote-debugging-port=0', '--user-data-dir=' + profile,
  ...(process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : []), 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });
const exited = new Promise(resolve => {
  browser.once('error', resolve);
  browser.once('exit', resolve);
});
let ws;
try {
  let port;
  for (let i = 0; i < 50 && !port && browser.exitCode === null; i++) {
    try { [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n'); }
    catch { await delay(100); }
  }
  assert.match(port ?? '', /^\d+$/, 'Chromium did not expose its DevTools port');
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = targets.find(item => item.type === 'page');
  assert.ok(page);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  const socket = ws;
  const pending = new Map();
  const network = [];
  const errors = [];
  let sequence = 0;
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id) pending.get(data.id)?.(data);
    if (data.method === 'Network.requestWillBeSent' && /^(?:https?|wss?):/i.test(data.params.request.url)) {
      network.push(data.params.request.url);
    }
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Chromium command timed out: ' + method));
      }, 5_000);
      pending.set(id, response => {
        pending.delete(id);
        clearTimeout(timer);
        if (response.error) reject(new Error(response.error.message));
        else resolve(response.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  await call('Network.enable');
  await call('Runtime.enable');
  await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call('Page.setDownloadBehavior', { behavior: 'deny' });
  const html = await readFile(resolve('dist/index.html'), 'utf8');
  for (const [width, height] of [[390, 844], [834, 1194]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    const nav = await call('Page.navigate', { url: 'about:blank' });
    await call('Page.setDocumentContent', { frameId: nav.frameId, html });
    let ready = false;
    for (let i = 0; i < 40 && !ready; i++) {
      await delay(50);
      const result = await call('Runtime.evaluate', { expression: 'document.body?.innerText.includes("Layla未接続")' });
      ready = result.result.value === true;
    }
    if (!ready) {
      const pageState = await call('Runtime.evaluate', { expression: 'document.body?.innerText.slice(0, 200)' });
      assert.fail(JSON.stringify({ nav, errors, state: pageState.result.value }));
    }
    const verified = await call('Runtime.evaluate', { expression: `(() => {
      const byText = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
      if (byText('診断生成')?.disabled !== true) return false;
      if (document.documentElement.scrollWidth > innerWidth) return false;
      byText('JSON出力').click();
      const payload = JSON.parse(document.querySelector('textarea').value);
      return payload.schema === 'talking-novel-v2-diagnostics' && payload.rows.length === 0;
    })()` });
    assert.equal(verified.result.value, true);
  }
  assert.deepEqual(errors, [], 'uncaught page errors');
  assert.deepEqual(network, [], 'page attempted an external request');
  console.log('Offline standalone HTML startup, disconnected state, diagnostics JSON, mobile/tablet widths and no page network requests verified.');
} finally {
  ws?.close();
  browser.kill();
  await exited;
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
