import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
let testServer;
let sqlite;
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
  let loopbackOrigin = '';
  let bindingError;
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id) pending.get(data.id)?.(data);
    if (data.method === 'Network.requestWillBeSent' && /^(?:https?|wss?):/i.test(data.params.request.url) &&
        !data.params.request.url.startsWith(loopbackOrigin + '/')) {
      network.push(data.params.request.url);
    }
    if (data.method === 'Network.webSocketCreated') network.push(data.params.url);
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
  const html = await readFile(resolve(process.env.TNV_IMPORT_HTML || 'dist/index.html'), 'utf8');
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
    const verified = await call('Runtime.evaluate', { awaitPromise: true, expression: `(async () => {
      const byText = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
      if (!document.body.innerText.includes('物語をひらく')) return false;
      document.querySelector('[data-route="settings"]').click();
      if (byText('診断生成')?.disabled !== true) return false;
      if (document.documentElement.scrollWidth > innerWidth) return false;
      byText('JSON出力').click();
      await new Promise(resolve => setTimeout(resolve, 30));
      const payload = JSON.parse(document.querySelector('#diagnostics textarea').value);
      return payload.schema === 'talking-novel-v2-diagnostics' && payload.rows.length === 0;
    })()` });
    assert.equal(verified.result.value, true, verified.exceptionDetails?.exception?.description);
  }
  const roleplay = process.argv.includes('--roleplay');
  const integrated = process.argv.includes('--daily-trial');
  const settingsRun = process.argv.includes('--settings-trial');
  const batchRun = process.argv.includes('--batch-trial');
  const excerptRun = process.argv.includes('--excerpt-trial');
  const compareRun = process.argv.includes('--memo-ab-trial');
  const memoRun = compareRun || process.argv.includes('--memo-trial');
  const automated = excerptRun || memoRun || batchRun || settingsRun || integrated || process.argv.includes('--harbor-trial');
  const daily = process.argv.includes('--daily');
  const harbor = daily || automated || process.argv.includes('--harbor');
  const chats = harbor || roleplay || process.argv.includes('--chat');
  const castTrial = process.argv.includes('--cast-start');
  const settingsTrial = castTrial || process.argv.includes('--settings');
  const scenarios = settingsTrial || chats || process.argv.includes('--scenarios');
  if (chats) assert.doesNotMatch(html, /mock-other-room|開発用Mock。合成データ/u, 'mock fixtures leaked into the production bundle');
  if (process.argv.includes('--characters') || scenarios) {
    await checkCharacters();
    assert.equal(bindingError, undefined, 'simulated bridge error');
  }
  assert.deepEqual(errors, [], 'uncaught page errors');
  assert.deepEqual(network, [], 'page attempted an external request');
  console.log('Offline standalone HTML startup, disconnected state, diagnostics JSON, mobile/tablet widths and no page network requests verified.');

  async function checkCharacters() {
    sqlite = new DatabaseSync(':memory:');
    const files = new Map();
    const documentStub = '<!doctype html><meta charset=utf-8>';
    let failSave = false;
    const generationRequests = [];
    let fastTrials = false;
    let reasoningProbe = false;
    let splitSpeech = false;
    let naturalActor = '';
    let stopTrial = false;
    const cancels = [];
    let enableGeneration = false;
    const dispatch = (id, reply) => call('Runtime.evaluate', { expression:
      'window.dispatchEvent(new MessageEvent("message", {data:' +
      JSON.stringify(JSON.stringify({ id, ...reply })) + '}));' });
    const simulatedStream = async (id, index) => {
      if (daily && [4,5].includes(index)) {
        await dispatch(id, { event:'on_message', data:{delta:index===4?'凪「藍さんがもう出発した。」':'蓝「私が決めました。」'} });
        await dispatch(id, { event:'on_message_end', data:{} });
        return;
      }
      if (automated) {
        // Synthetic regression inputs for the reported A-5-3 cases. Keep the original device records untouched.
        const examples = settingsRun ? {
          1:['律「おはよう。元気だよ。」'],
          2:['澪「私は澪です。','窓辺に置きましょう。」'],
          3:['岳「僕は岳だよ。紺色の箱を窓辺に置くんだね。」'],
        } : {
          1:['海斗「藍さんが選んだ道は確かに安全そうだね。」'],
          3:['凪「石垣沿いです。」\n海斗「桟橋だよ。」'],
          5:['凪「先頭を歩かれてもよろしいでしょう', 'か。では、出発しましょう。」'],
          7:['海斗「藍さんが選んだ道は確かに安全そうだね。」'],
          8:['蓝「決めました。」'],
          9:['凪「出発してもよろしいでしょう', 'か。', '」', '\n海斗「では、出発しましょう。」'],
          10:['凪「藍さんがもう出発した。」'],
          11:['凪「石垣沿いの道ですね。」'],
          12:['海斗「青い封筒だよ。」'],
          13:['凪「石垣沿いの道を通ります。」\n海斗「青い封筒は乾いてるよ。」'],
        };
        if (examples[index]) {
          for (const delta of examples[index]) await dispatch(id,{event:'on_message',data:{delta}});
          await dispatch(id,{event:'on_message_end',data:{}});
          return;
        }
      }
      if (harbor) {
        for (const delta of ['凪 蓝さん、', '雾ですね。\n海斗 風も強いよ。\n藍', ' 私が決めます。']) {
          await dispatch(id, { event:'on_message', data:{ delta } });
        }
        await dispatch(id, { event:'on_message_end', data:{} });
        return;
      }
      if (stopTrial) {
        for (const delta of ['凪「藍さ', 'ん、どうします', 'か？」', '\n海斗「遅延の断片」', '\n藍「はい」']) {
          await dispatch(id, { event: 'on_message', data: { delta } });
        }
        await dispatch(id, { event: 'on_message_end', data: {} });
        return;
      }
      if (naturalActor) {
        if (reasoningProbe) {
          reasoningProbe = false;
          await dispatch(id, { event: 'on_message', data: { delta: '<think>PRIVATE_PROBE</think>' } });
        }
        for (const delta of [naturalActor + 'は地図を広げた。\n', naturalActor, splitSpeech ? '\r\n　「足元に' : '「足元に', '注意しましょう」']) {
          await dispatch(id, { event: 'on_message', data: { delta } });
        }
        await dispatch(id, { event: 'on_message_end', data: {} });
        return;
      }
      if (fastTrials) {
        await dispatch(id, { event: 'on_message', data: { delta: 'C1: 模擬応答' + index } });
        await dispatch(id, { event: 'on_message_end', data: {} });
        return;
      }
      await delay(100);
      if (index === 4) {
        await dispatch(id, { event: 'on_message', data: { delta: '冬🌙｜台詞：あのベンチはどう？' } });
        await dispatch(id, { event: 'on_message_end', data: {} });
        return;
      }
      if (index === 2 || index === 3) {
        const chunks = index === 2 ? ['C','1: 灯台まで一緒に歩こう。\nA1: 海沿いの道を指さす。\n','T1: 間に合いそうだ。\nN: 遠くで汽笛が響いた。'] :
          ['冬🌙｜台詞：少し休もうか。\n', '地の文：春🌸は頷いた。\n', 'C: 番号なし\n'.repeat(50)];
        for (const delta of chunks) {
          await dispatch(id, { event: 'on_message', data: { delta } });
          await delay(240);
        }
        await dispatch(id, { event: 'on_message_end', data: {} });
        return;
      }
      await dispatch(id, { event: 'on_message', data: { delta: index === 1 ? 'N: 風が' : 'N: 途中' } });
      await delay(index === 1 ? 120 : 800);
      await dispatch(id, { event: 'on_message', data: { delta: index === 1 ? '吹いた。\nC1: おはよう。' : '遅延の断片' } });
      await dispatch(id, { event: 'on_message_end', data: {} });
    };
    const dialogs = [];
    let acceptDialog = false;
    socket.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.method === 'Page.javascriptDialogOpening') {
        dialogs.push(data.params.message);
        void call('Page.handleJavaScriptDialog', { accept: acceptDialog }).catch(error => { bindingError = error; });
      }
      if (data.method === 'Runtime.bindingCalled' && data.params.name === 'tnvTestHost') {
        const wire = JSON.parse(data.params.payload);
        let reply;
        try {
          if (wire.cmd === 'execute_sql') {
            if (failSave && wire.data.query.startsWith('INSERT OR IGNORE')) {
              failSave = false;
              throw new Error('試験の保存エラー');
            }
            const statement = sqlite.prepare(wire.data.query);
            const params = wire.data.params ?? [];
            const reader = /^(?:SELECT|PRAGMA user_version$)/.test(wire.data.query);
            const rows = reader ? statement.all(...params) : [];
            const result = reader ? { changes: 0, lastInsertRowid: 0 } : statement.run(...params);
            reply = { event: 'on_execute_sql_response', data: { rows, rowsAffected: result.changes, insertId: result.lastInsertRowid } };
          } else if (wire.cmd === 'save_file') {
            const { filename, content_base64, append } = wire.data;
            const bytes = Buffer.from(content_base64, 'base64');
            const content = append ? Buffer.concat([files.get(filename), bytes]) : bytes;
            files.set(filename, content);
            reply = { event: 'on_save_file_response', data: { filename, success: true, size: content.length } };
          } else if (wire.cmd === 'read_file') {
            const { filename } = wire.data;
            reply = { event: 'on_read_file_response', data: { filename, content_base64: files.get(filename)?.toString('base64') ?? null } };
          } else if (enableGeneration && wire.cmd === 'get_execution_context') {
            reply = { event: 'on_get_execution_context_response', data: { app_version: '7.8.1', character: { name: 'PRIVATE_HOST' }, session_id: 'PRIVATE_ID' } };
          } else if (wire.cmd.startsWith('send_message')) {
            generationRequests.push(wire);
            if (!enableGeneration || wire.cmd !== 'send_message_v2') throw new Error('Unexpected generation command: ' + wire.cmd);
            void simulatedStream(wire.id, generationRequests.length).catch(error => { bindingError = error; });
            return;
          } else if (enableGeneration && wire.cmd === 'cancel') {
            if (stopTrial) cancels.push(wire.id);
            return;
          } else throw new Error('Unexpected bridge command: ' + wire.cmd);
        } catch (error) {
          reply = { event: 'on_error', data: { message: error.message } };
        }
        void dispatch(wire.id, reply).catch(error => { bindingError = error; });
      }
    });
    testServer = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(documentStub);
    });
    await new Promise(resolve => testServer.listen(0, '127.0.0.1', resolve));
    loopbackOrigin = 'http://127.0.0.1:' + testServer.address().port;
    await call('Page.enable');
    await call('Runtime.addBinding', { name: 'tnvTestHost' });
    const inject = '<script>window.ReactNativeWebView={postMessage:message=>window.tnvTestHost(message)};</script>';
    const helpers = `const button = (text, root = document) => Array.from(root.querySelectorAll('button')).find(node => node.textContent === text);
const field = (text, root = document) => Array.from(root.querySelectorAll('label')).find(node => node.firstElementChild?.textContent === text)?.querySelector('input, select, textarea');
const input = (text, value, root = document) => { const node = field(text, root); node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); };
const group = (title, root = document) => Array.from(root.querySelectorAll('details')).find(node => node.firstElementChild?.textContent === title);
const cards = () => [...document.querySelectorAll('.character-card h3')].map(node => node.textContent);
const form = () => document.querySelector('#screen-characters .character-editor');
const screen = id => document.querySelector('#screen-' + id);
const go = id => document.querySelector('[data-route="' + id + '"]').click();
const choose = (text, caption, root = document) => { const node = field(text, root); const option = [...node.options].find(o => o.textContent.startsWith(caption)); if (!option) throw new Error(text + " に " + caption + " がありません"); node.value = option.value; node.dispatchEvent(new Event('change', { bubbles: true })); };`;
    const evaluate = async code => {
      const response = await call('Runtime.evaluate', { expression: '(async()=>{' + helpers + '\n' + code + '})()',
        awaitPromise: true, returnByValue: true });
      assert.equal(response.exceptionDetails, undefined, response.exceptionDetails?.exception?.description);
      return response.result.value;
    };
    async function until(code, message, polls = 60) {
      for (let i = 0; i < polls; i++) {
        if (await evaluate(code)) return;
        await delay(50);
      }
      assert.fail(message);
    }
    async function captureEditor(name, scroll) {
      await evaluate(scroll);
      await delay(200);
      assert.equal(await evaluate('return document.documentElement.scrollWidth <= innerWidth;'), true, name);
      const directory = process.env.TNV_CHAT_SCREENSHOTS;
      if (!directory) return;
      await mkdir(directory, { recursive: true });
      const image = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(directory, name + '.png'), Buffer.from(image.data, 'base64'));
    }
    // An optional D-4 build creates the initial SQLite records before the new editor opens them.
    const previous = process.env.TNV_PREVIOUS_HTML && await readFile(resolve(process.env.TNV_PREVIOUS_HTML), 'utf8');
    const e3 = castTrial && process.env.TNV_E3_HTML && await readFile(resolve(process.env.TNV_E3_HTML),'utf8');
    const e2 = castTrial && process.env.TNV_E2_HTML && await readFile(resolve(process.env.TNV_E2_HTML),'utf8');
    const e1 = settingsTrial && process.env.TNV_E1_HTML && await readFile(resolve(process.env.TNV_E1_HTML), 'utf8');
    const worldForm = 'screen("worlds").querySelector(".character-editor")';
    const scenarioForm = 'screen("scenarios").querySelector(".scenario-form")';
    let savedProfile, originalPreview;
    async function profilePreview() {
      await evaluate('group("詳細設定",form()).open=true; group("LLM送信用の人物設定",form()).open=true;');
      await until('return group("LLM送信用の人物設定",form()).querySelector("pre").textContent.includes("穏やかな敬語");', 'updated profile preview');
      return evaluate('return group("LLM送信用の人物設定",form()).querySelector("pre").textContent;');
    }
    async function checkBasic() {
      assert.deepEqual(await evaluate(`const editor=form(), basic=editor.querySelector(".character-basic");
const fields=[...basic.querySelectorAll("input,textarea")];
const extra=group("詳細設定",editor);
return [extra.open, fields.map(f=>f.closest("label").firstElementChild.textContent),
  fields.filter(f=>f.required).length, fields[0].required, fields[1].type,
  fields.every(f=>f.getBoundingClientRect().height>=44 && parseFloat(getComputedStyle(f).fontSize)>=16),
  extra.querySelectorAll(":scope > .character-edit-group > label > textarea").length,
  ["一人称","口調","台詞サンプル","自由記述・キャラブック"].some(key=>
    [...extra.querySelectorAll(":scope > .character-edit-group > label > span")].some(s=>s.textContent===key))];`),
        [false, ['キャラクター名（必須）', 'アイコン画像（任意）', 'キャラクター設定（自由記述）','口調','一人称','台詞例'],
          1,true,'file',true,18,false]);
    }
    for (const [width, height, theme] of [[390, 844, 'light'], [834, 1194, 'dark'], [1194, 834, 'light'], [620, 820, 'dark']]) {
      await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      const nav = await call('Page.navigate', { url: loopbackOrigin + '/' });
      assert.equal(nav.errorText, undefined);
      await until('return location.origin !== "null" && document.readyState === "complete";', 'loopback page did not load');
      await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      const legacy = (width === 390 || width === 834) && previous;
      const book = legacy ? 'キャラクターブック（任意）' : 'キャラクター設定（自由記述）';
      const dialogue = legacy ? '台詞サンプル' : '台詞例';
      await call('Page.setDocumentContent', { frameId: nav.frameId, html: (legacy || (width === 390 && (e3 || e2 || e1)) || html).replace('</head>', inject + '</head>') });
      await until('return screen("home").innerText.includes("保存済み");', 'home did not display connected storage');
      await evaluate('go("characters");');
      await until('return button("＋ 新規作成")?.disabled === false;',  'SQLite-backed catalog did not load');
      const themeMatches = await evaluate('return matchMedia("(prefers-color-scheme: dark)").matches;');
      assert.equal(themeMatches, theme === 'dark');

      if (width === 390) {
        await evaluate('button("＋ 新規作成").click(); input("キャラクター名（必須）","冬🌙",form()); button("閉じる", form()).click();');
        assert.match(dialogs.at(-1), /未保存/);
        assert.equal(await evaluate('return !!form() && getComputedStyle(document.querySelector(".character-catalog")).display === "none";'), true);
        assert.equal(await evaluate('return group("詳細設定", form()).open;'),false);
        if (!legacy) await checkBasic();
        const editBook = code => evaluate('const book='+JSON.stringify(book)+';'+code);
        await editBook('input(book,"港町の灯台守。\\n穏やかで聞き上手。古い地図を集めている。\\n\\n「今夜は星がよく見えそうだね」",form());');
        await captureEditor('simple-book','field("キャラクター名（必須）",form()).blur(); window.scrollTo(0,0);');
        assert.equal(await editBook(`const editor=form();
const text="≡灯台🌙".repeat(4000);
input(book,text,editor);
const details=group("詳細設定",editor);
details.open=true;
input("口調","穏やか",editor);
input("一人称","僕",editor);
input("${dialogue}","「星が見えるよ」",editor);
input("行動原則","灯台を守る",editor);
input("紹介・従来の説明","海辺の町の灯台守",editor);
details.open=false;
return field(book,editor).value === text;`),true);
        await editBook('input(book,"<em>文章</em>",form()); group("詳細設定",form()).open=true; group("LLM送信用の人物設定",form()).open=true;');
        await until('return group("LLM送信用の人物設定",form()).textContent.includes("<em>文章</em>");', 'raw preview missing');
        assert.equal(await evaluate('return !form().querySelector("em");'),true);
        await editBook('group("詳細設定",form()).open=false; input(book,"## 灯台守\\n古い地図を集めている。\\n≡🌙",form());');
        failSave = true;
        await evaluate('button("保存",form()).click();');
        await until('return form()?.innerText.includes("保存失敗");', 'save error did not appear');
        assert.equal(await evaluate('return field("キャラクター名（必須）", form()).value;'), '冬🌙');
        assert.equal(await evaluate('return button("未保存入力を退避",form()).matches(":enabled");'),true);
        await evaluate('button("保存を再試行", form()).click();');
        await until('return !form() && cards().includes("冬🌙");', 'save retry did not create one record');
        assert.deepEqual(await evaluate('return cards();'), ['冬🌙']);
        await evaluate('button("＋ 新規作成").click(); input("キャラクター名（必須）","春🌸",form()); button("保存",form()).click();');
        await until('return !form() && cards().length === 2;', 'second character did not save');
        await evaluate('input("検索","冬");');
        await until('return cards().length === 1 && cards()[0] === "冬🌙";', 'search did not filter the catalog');
        await evaluate('input("検索",""); const sort = field("並べ替え"); sort.value = "recent"; sort.dispatchEvent(new Event("change"));');
        await until('return cards()[0] === "春🌸";', 'recent sort did not update');
        if (scenarios) await exerciseScenarios(Boolean(legacy || e1),Boolean(legacy || e1 || e2));
        await evaluate('go("characters");');
      } else {
        await evaluate('const first = [...document.querySelectorAll(".character-card")].find(c=>c.querySelector("h3").textContent==="冬🌙"); first.querySelector("details").open = true; button("編集", first).click(); first.querySelector("details").open=false;');
        await until('return !!form();', 'saved catalog did not reopen editor');
        assert.equal(await evaluate('return getComputedStyle(document.querySelector(".character-catalog")).display === "none";'), width < 760);
        assert.deepEqual(await evaluate(`return [group("詳細設定",form()).open,
          ...["口調","紹介・従来の説明","${book}","一人称","${dialogue}","行動原則"].map(title=>field(title,form()).value)];`),
          [false, width===834?'穏やか':'穏やかな敬語', '海辺の町の灯台守', '## 灯台守\n古い地図を集めている。\n≡🌙','僕','「星が見えるよ」','灯台を守る']);
        assert.equal(await evaluate('return document.documentElement.scrollWidth <= innerWidth;'),true);
        if (width === 834) {
          await captureEditor('tablet-book', 'form().scrollIntoView();');
          await captureEditor('details', 'group("詳細設定",form()).open=true; group("詳細設定",form()).scrollIntoView();');
          await evaluate(`group("詳細設定", form()).open = true; const section = group("画像・カラー", form()); section.open = true;
const canvas = document.createElement("canvas"); canvas.width = 800; canvas.height = 400;
const ctx = canvas.getContext("2d"); ctx.fillStyle = "#673399"; ctx.fillRect(0,0,800,400);
const image = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
const payload = new DataTransfer(); payload.items.add(new File([image],"fixture.png",{type:"image/png"}));
const picker = field("アイコンを変更（選択時に保存）", form()); picker.files = payload.files; picker.dispatchEvent(new Event("change"));
section.scrollIntoView();`);
          await until('return form().innerText.includes("保存済み");', 'image write did not succeed');
          await until('const img = group("画像・カラー",form()).querySelector("img"); return img?.naturalWidth === 384 && img.naturalHeight === 192;',
            'scaled image was not visible or aspect ratio changed');
          assert.equal(files.size, 1);
          await evaluate(`group("画像・カラー",form()).open=false; const section = group("AU設定", form()); section.open = true; group("新しいAUを登録",section).open=true;
input("新しいAU名","雪の町",section); button("AUを登録",section).click();`);
          await until('return field("適用先のAU",form()).selectedOptions[0]?.textContent === "雪の町";', 'registered AU was not selected');
          await evaluate(`const section = group("AU設定",form());
group("新しいAUを登録",section).open=false;
input("AU固有の設定","雪の町では、山小屋の管理人をしている。",section);
group("共通設定とAU適用後を比較",section).open=true;`);
          await until('return group("共通設定とAU適用後を比較",form()).innerText.includes("山小屋");','AU preview unavailable');
          assert.match(await evaluate('return group("AU設定",form()).innerText;'), /AU差分に未保存/);
          await captureEditor('au', 'group("AU設定",form()).scrollIntoView();');
          assert.equal(await evaluate('return button("AU差分を保存",form()).getBoundingClientRect().width>0;'),true);
          failSave=true;
          await evaluate(`const section = group("AU設定",form());
const toggle = field("年齢を共通設定から継承",section);
toggle.checked = false; toggle.dispatchEvent(new Event("change"));
input("年齢","何百年も前から",section); button("AU差分を保存",section).click();`);
          await until('return !button("AU保存を再試行",form()).hidden;', 'AU save failure not shown');
          await evaluate('button("AU保存を再試行",form()).click();');
          await until('return field("ブックの扱い",form()).value==="replace" && button("AU保存を再試行",form()).hidden;', 'AU retry did not reselect saved record');
          assert.match(await evaluate('return field("AU固有の設定",form()).value;'), /≡🌙\n\n雪の町/);
          assert.equal(await evaluate('return field("年齢",group("AU設定",form())).value;'), '何百年も前から');
          await until('return field("編集する差分",form()).options.length === 2;', 'variant did not save');
        }
        acceptDialog = true;
        if (width === 834) {
          await evaluate('group("詳細設定",form()).open=false; input("口調","穏やかな敬語",form());');
          savedProfile = await profilePreview();
          await evaluate('group("詳細設定",form()).open=false; button("保存",form()).click();');
          await until('return !form();', 'profile save after AU edit');
        } else {
          assert.equal(await profilePreview(), savedProfile);
          assert.equal(await evaluate('return field("編集する差分",form()).options.length;'),2);
          await evaluate('choose("編集する差分","雪の町",form());');
          await until('return field("年齢",group("AU設定",form())).value==="何百年も前から";','AU override after edit');
          assert.match(await evaluate('return field("AU固有の設定",form()).value;'), /山小屋/);
          await evaluate('button("閉じる",form()).click();');
        }
        if (width === 1194) {
          await evaluate(`const section = group("キャラクター設定のインポート・エクスポート"); section.open = true;
input("名前","旅人",section); input("原文（ファイルが未選択の場合）","≡ <em>文字のまま</em> 🌿",section);
button("取り込みを確認",section).click();`);
          await until('return button("取り込みを実行")?.disabled === false;', 'portable import lacked preview confirmation');
          await evaluate('button("取り込みを実行").click();');
          await until('return cards().includes("旅人");', 'portable import did not update catalog');
          assert.equal(await evaluate('return Array.from(document.querySelectorAll("#screen-characters em")).length;'), 0);
        }
      }
      if (width !== 390 && scenarios) {
        if (settingsTrial && !legacy) await checkSavedSettings(width);
        await evaluate('go("home"); button("前回のルームから再開",screen("home")).click();');
        await until('return !screen("chat").hidden && screen("chat").querySelector("h2")?.textContent === "灯台の物語🌊";',
          'home failed to resume the previously persisted room');
        if (settingsTrial) assert.equal(await readPreview(), originalPreview, 'request changed after reload');
        if (chats) {
          assert.equal(await evaluate('return field("メッセージ入力",screen("chat")).value;'), '翌日の原稿🌙');
          assert.equal(await evaluate('return field("入力モード",screen("chat")).value;'), 'thought');
          await checkViews(width);
        }
        await evaluate('button("ホームへ戻る",screen("chat")).click();');
      }
      assert.equal(await evaluate('return document.documentElement.scrollWidth <= innerWidth;'), true);
    }

    if (castTrial) await exerciseCastStart();
    if (settingsTrial) {
      assert.equal(generationRequests.length, 0);
      console.log('Settings, defaults, episode, detail round-trip and full request preview verified without inference.',
        e3 ? 'Upgraded from E-3.' : e2 ? 'Upgraded from E-2.' : e1 ? 'Upgraded from E-1.' : 'New catalog.');
    }

    async function measureStart(oldCast) {
      const before = dialogs.length;
      const taps = await evaluate(`const card=screen("scenarios").querySelector(".scenario-card");
const actions=[];
const tap=node=>{actions.push(node.textContent);node.click();};
if (${oldCast}) {
  card.querySelector("details").open=false;
  tap(card.querySelector("summary"));
  tap(button("新規ルーム",card));
  tap(button("ルームを作成",document.querySelector("#rooms")));
} else tap(button("会話を始める",card));
return actions;`);
      await until('return !screen("chat").hidden && screen("chat").querySelector("h2")?.textContent==="潮騒の道🌊";','default room start');
      assert.match(await evaluate('return screen("chat").querySelector(".chat-opening").textContent;'),/海に灯がともった/);
      assert.equal(dialogs.length,before);
      assert.equal(taps.length,oldCast?3:1);
      console.log('Saved scenario card to chat:',taps);
      await evaluate('button("ホームへ戻る",screen("chat")).click();');
    }

    async function exerciseCastStart() {
      const page='const view=screen("scenarios"), f=view.querySelector(".scenario-form"); ';
      const row='const assign=(name,role)=>button(role,[...f.querySelectorAll(".cast-option,.cast-member")].find(n=>n.querySelector("strong").textContent.includes(name))).click(); ';
      const ready='return !screen("chat").hidden && screen("chat").querySelector("h2")?.textContent==="新しい海";';
      const home='button("ホームへ戻る",screen("chat")).click();';
      const listing='go("scenarios"); button("シナリオ設定",screen("scenarios")).click();';
      const startCard='const card=[...screen("scenarios").querySelectorAll(".scenario-card")].find(c=>c.querySelector("h3").textContent==="新しい海"); const start=button("会話を始める",card); start.click();';
      const count=()=>evaluate('return [...document.querySelectorAll("#rooms [data-room-id] h3")].filter(n=>n.textContent==="新しい海").length;');
      await evaluate(`go("home"); button("＋ 新規シナリオ", screen("home")).click();
const f=${scenarioForm};
input("シナリオ名（必須）","新しい海",f);
choose("所属する世界観（必須）","灯台の島",f);
button("シナリオを保存",f).click();`);
      await until(page+'return f?.querySelector("h3").textContent==="シナリオを編集";','new scenario');
      await evaluate(page+'button("閉じる",f).click(); button("物語のルーム",view).click();'+
        'const r=document.querySelector("#rooms");button("＋ 新規ルーム",r).click();choose("シナリオ","新しい海",r);button("配役を設定",r).click();');
      await until(page+'return f && group("登場人物",f).open;','room form missing cast link');
      await evaluate(page+'button("閉じる",f).click();'+startCard);
      await until(page+'return f && group("登場人物",f).open && f.innerText.includes("「自分」") && f.innerText.includes("「AI」");','missing roles guidance');
      const prior=dialogs.length;
      await evaluate(page+row+'assign("春","自分");button("会話を始める",f).click();');
      await until(page+'return f.innerText.includes("「AI」") && !f.innerText.includes("「自分」");','missing AI');
      failSave=true;
      await evaluate(page+row+'assign("冬","AI");assign("旅人","AI"); const start=button("会話を始める",f);start.click();start.click();');
      await until(page+'return f.innerText.includes("配役の保存を再試行");','cast save retry');
      assert.equal(await evaluate(page+'return f.querySelectorAll(".cast-member").length;'),3);
      await evaluate(page+'button("会話を始める",f).click();');
      await until(ready,'begin with cast retry');
      assert.equal(await evaluate('const c=screen("chat");return !field("Layla本体でローカル推論を選択しました",c).checked && button("ローカル生成を開始",c).disabled;'),true);
      await evaluate(home+listing+'button("物語のルーム",screen("scenarios")).click();');
      assert.equal(await count(),1);
      failSave=true;
      await evaluate(listing+startCard+'start.click();');
      await until(page+'return view.innerText.includes("作成の保存を再試行");','room retry');
      await evaluate(page+'const b=button("作成の保存を再試行",view);b.click();b.click();');
      await until(ready,'room retry did not open chat');
      await evaluate(home+listing+'button("物語のルーム",screen("scenarios")).click();');
      assert.equal(await count(),2);
      await evaluate(listing+`const card=[...screen("scenarios").querySelectorAll(".scenario-card")].find(c=>c.querySelector("h3").textContent==="新しい海");
card.querySelector("details").open=true;button("編集",card).click();`);
      assert.deepEqual(await evaluate(page+row+`
group("登場人物",f).open=true;
const roles=()=>[...f.querySelectorAll(".cast-member strong")].map(n=>n.textContent);
const initial=roles();
assign("旅人","操作禁止");
const forbidden=roles();
assign("旅人","自分");
return [initial,forbidden,roles()];`),[
        ["春🌸 ／ ユーザー専用","冬🌙 ／ AIメイン","旅人 ／ AIメイン"],
        ["春🌸 ／ ユーザー専用","冬🌙 ／ AIメイン","旅人 ／ 操作禁止"],
        ["春🌸 ／ ユーザー専用","冬🌙 ／ AIメイン","旅人 ／ ユーザー専用"]]);
      await evaluate(page+'input("シナリオの概要","二人で旅をする",f); button("会話を始める",f).click();');
      await until(ready,'multiple user actors');
      assert.deepEqual(await evaluate(`const c=screen("chat"), actors=field("ユーザー担当",c);
return [actors.value, ...[...actors.options].slice(1).map(o=>o.textContent),field("心の声の送信",c).value];`),
        ["","春🌸","旅人","P2"]);
      await evaluate(home+listing+'button("物語のルーム",screen("scenarios")).click();');
      assert.equal(await count(),3);
      assert.equal(dialogs.length,prior);
      console.log('Explicit cast, multiple AI, episode-free start, consent gate, double taps and both storage retries verified.');
    }

    async function readPreview() {
      const value = await evaluate(`const c=screen("chat");
group("チャットメニュー",c).open=true;
group("生成の詳細設定",c).open=true;
const plan=group("送信プレビュー",c);
plan.open=true;
button("保存済み入力からプレビュー",plan).click();
return plan.querySelector("pre").textContent;`);
      for (const text of ['灯台の島','古い港','見張り台','島の補足','船の行方','霧の朝','背景資料','嵐の前の島','海に灯がともった','船を探す']) {
        assert.equal(value.split(text).length, 2, 'expected once in request: '+text);
      }
      return value;
    }

    async function checkFields(root, width) {
      const world = root===worldForm;
      const expected = world ? ['世界観の名前（必須）','世界観の説明・自由記述'] :
        ['シナリオ名（必須）','所属する世界観（必須）','シナリオの概要','開始場面'];
      assert.deepEqual(await evaluate(`const rootForm=${root};
const controls=[...rootForm.querySelectorAll("input,select,textarea")].filter(f=>!f.closest("details:not([open])") && f.getClientRects().length);
return [group("詳細設定",rootForm).open,controls.map(c=>c.closest("label").firstElementChild.textContent),
  controls.filter(c=>c.required).length,controls.every(c=>c.getBoundingClientRect().height>=44 && parseFloat(getComputedStyle(c).fontSize)>=16),
  group("詳細設定",rootForm).querySelectorAll(":required").length];`),[false,expected,world?1:2,true,0]);
      await captureEditor((world?'world-':'scenario-')+width,`${root}.scrollIntoView();`);
    }

    async function openScenario() {
      await evaluate(`go("scenarios"); button("シナリオ設定",screen("scenarios")).click();
const card=screen("scenarios").querySelector(".scenario-card");
card.querySelector("details").open=true;
button("編集",card).click();`);
      await until(`return !!${scenarioForm};`, 'scenario editor did not reopen');
    }

    async function checkSavedSettings(width) {
      await evaluate(`go("worlds");
const card=[...screen("worlds").querySelectorAll("article")].find(c=>c.querySelector("h3").textContent==="灯台の島");
button("詳細・編集",card).click();`);
      await checkFields(worldForm,width);
      assert.deepEqual(await evaluate(`const f=${worldForm};
return ["世界観の説明・自由記述","舞台","世界観の補足（旧・自由記述）","禁止事項"].map(k=>field(k,f).value);`),
        ['古い港','見張り台','島の補足','夜間の渡航']);
      await evaluate(`button("世界観を保存",${worldForm}).click();`);
      await until(`return !${worldForm};`, 'world re-save');
      await openScenario();
      await checkFields(scenarioForm,width);
      if (castTrial) {
        assert.deepEqual(await evaluate(`const f=${scenarioForm}, cast=group("登場人物",f);
cast.open=true;
const [ai,user]=cast.querySelectorAll(".cast-member");
return [ai.querySelector("details").open, ai.querySelector("strong").textContent,
  button("AI",ai).getAttribute("aria-pressed"),button("自分",user).getAttribute("aria-pressed"),
  field("関係",ai).value,field("お互いの呼び方",ai).value,
  cast.querySelectorAll(".cast-option").length];`),[false,"冬🌙 ／ AIサブ","true","true","幼なじみ","春ちゃん",width===834?0:1]);
        await captureEditor("cast-"+width,`group("登場人物",${scenarioForm}).scrollIntoView();`);
        await evaluate(`group("登場人物",${scenarioForm}).open=false;`);
      }
      assert.deepEqual(await evaluate(`const f=${scenarioForm};
return [field("所属する世界観（必須）",f).disabled,
  ...["シナリオの概要","開始場面","背景","自由記述","開始時の補足設定","視点","時制","文章スタイル","展開速度","台詞・行動・心理の割合"].map(k=>field(k,f).value),
  field("既定エピソード",f).selectedOptions[0].textContent];`),
        [true,'船の行方','霧の朝','背景資料','≡ 嵐の前の島。','手紙を持っている','third','past','novel','slow','会話を多めに','夕方の船']);
      await evaluate(`const f=${scenarioForm}; group("詳細設定",f).open=true; group("文章スタイル",f).open=true;`);
      await captureEditor('style-'+width,`group("文章スタイル",${scenarioForm}).scrollIntoView();`);
      await evaluate(`button("シナリオを保存",${scenarioForm}).click();`);
      await until(`return !${scenarioForm};`, 'scenario re-save');
    }

    async function exerciseScenarios(old, oldCast) {
      await evaluate(`go("worlds");
const view = screen("worlds");
button("＋ 新規世界観", view).click();
input("${old?'AU名（必須）':'世界観の名前（必須）'}","灯台の島",view);`);
      if (settingsTrial && !old) await checkFields(worldForm,390);
      await evaluate('button("世界観を保存", screen("worlds")).click();');
      await until('return screen("worlds").querySelector("article h3")?.textContent === "灯台の島";', 'world did not persist');
      if (settingsTrial) {
        await evaluate(`button("詳細・編集",screen("worlds")).click();
const f=${worldForm};
input("${old?'世界観の説明':'世界観の説明・自由記述'}","古い港",f);
group("${old?'世界観の詳細':'詳細設定'}",f).open=true;
input("舞台","見張り台",f);
input("${old?'自由記述':'世界観の補足（旧・自由記述）'}","島の補足",f);
input("禁止事項","夜間の渡航",f);
button("世界観を保存",f).click();`);
        await until(`return !${worldForm};`, 'world details did not save');
      }

      await evaluate(`go("home"); button("＋ 新規シナリオ", screen("home")).click();
const edit = ${scenarioForm};
input("シナリオ名（必須）","潮騒の道🌊",edit);
choose("${old?'世界観（必須）':'所属する世界観（必須）'}","灯台の島",edit);
go("home");`);
      assert.match(dialogs.at(-1), /未保存/);
      assert.equal(await evaluate('return !screen("scenarios").hidden;'), true);
      if (settingsTrial && !old) await checkFields(scenarioForm,390);
      if (!settingsTrial) await evaluate(`input("自由記述","≡ 嵐の前の島。",${scenarioForm});`);
      await evaluate('button("シナリオを保存", screen("scenarios")).click();');
      await until('return screen("scenarios").querySelector(".scenario-form h3")?.textContent === "シナリオを編集";', 'scenario did not persist');
      if (settingsTrial) {
        assert.deepEqual(await evaluate(`const f=${scenarioForm};
return ["視点","時制","文章スタイル","展開速度","返信の方針","AIの進行の積極性","台詞・行動・心理の割合",
  "${old?'あらすじ':'シナリオの概要'}","${old?'初期状態':'開始場面'}"].map(k=>field(k,f).value);`),
          ['unspecified','unspecified','balanced','normal','standard','medium','','','']);
        if (!old) await evaluate(`const f=${scenarioForm};
group("詳細設定",f).open=true;
for (const title of ["背景・ゴール","自由記述・補足設定","開始時の詳細","文章スタイル","展開速度・返信量"]) {
  group(title,f).open=true;
}`);
        await evaluate(`const f=${scenarioForm};
input("${old?'あらすじ':'シナリオの概要'}","船の行方",f);
input("${old?'初期状態':'開始場面'}","霧の朝",f);
for (const [k,v] of [["背景","背景資料"],["自由記述","≡ 嵐の前の島。"],["開始時の補足設定","手紙を持っている"],["台詞・行動・心理の割合","会話を多めに"]]) input(k,v,f);
for (const [k,v] of [["視点","三人称"],["時制","過去形"],["文章スタイル","小説型"],["展開速度","ゆっくり"]]) choose(k,v,f);
if (group("詳細設定",f)) group("詳細設定",f).open=false;`);
        failSave = !old;
        await evaluate(`button("シナリオを保存",${scenarioForm}).click();`);
        if (!old) {
          await until(`return ${scenarioForm}?.innerText.includes("保存失敗");`, 'scenario save failure');
          assert.equal(await evaluate(`return button("入力をコピー",${scenarioForm}).matches(":enabled") &&
            button("未保存入力を退避",${scenarioForm}).getBoundingClientRect().width>0;`),true);
          await evaluate(`button("保存を再試行",${scenarioForm}).click();`);
        }
        await until(`return !${scenarioForm};`, 'scenario detail save');
        await openScenario();
      }

      await evaluate(`const edit = screen("scenarios").querySelector(".scenario-form");
const cast = group("登場人物",edit); cast.open = true;
if (cast.querySelector('.cast-options')) {
  if (cast.querySelector('.cast-member')) throw Error("unexpected automatic role");
  for(const [name,role] of [["冬🌙","AI"],["春🌸","自分"]]) {
    const row=[...cast.querySelectorAll(".cast-option")].find(n=>n.textContent.includes(name));
    button(role,row).click();
  }
} else {
choose("登場人物","冬🌙",cast); button("登場人物を追加",cast).click();
choose("登場人物","春🌸",cast); button("登場人物を追加",cast).click();
const second = cast.querySelector(".scenario-cast-list").children[1];
choose("操作権","ユーザー専用",second);
}
if (${castTrial}) {
  const first=cast.querySelector(".scenario-cast-list").firstElementChild;
  (first.querySelector(":scope > details") || first).open=true;
  choose("${oldCast?'操作権':'AIの担当区分'}","AIサブ",first);
  input("関係","幼なじみ",first);
  input("お互いの呼び方","春ちゃん",first);
}
button("配役を保存",cast).click();`);
      if (castTrial && !oldCast) await captureEditor("cast-390", 'group("登場人物",screen("scenarios")).scrollIntoView();');
      await until('return screen("scenarios").innerText.includes("配役を保存しました");', 'cast did not persist');
      await evaluate(`const edit = screen("scenarios").querySelector(".scenario-form");
const ep = group("開始エピソード",edit); ep.open = true;
input("エピソード名（必須）","夕方の船",ep);
input("開始場面・イントロ","海に灯がともった。",ep);
button("エピソードを保存",ep).click();`);
      await until('return screen("scenarios").innerText.includes("開始設定を保存しました");', 'episode did not persist');
      await evaluate(`const edit = screen("scenarios").querySelector(".scenario-form");
const ep = group("開始エピソード",edit);
choose("既定エピソード","夕方の船",ep); button("既定を保存",ep).click();`);
      await until('return field("既定エピソード", screen("scenarios")).selectedOptions[0]?.textContent === "夕方の船" && screen("scenarios").innerText.includes("開始設定を保存しました");', 'default episode did not save');
      if (castTrial) {
        await evaluate(`button("閉じる",${scenarioForm}).click();`);
        await measureStart(oldCast);
        await openScenario();
      }
      await evaluate(`button("閉じる",screen("scenarios").querySelector(".scenario-form")).click();
const card = screen("scenarios").querySelector(".scenario-card"); card.querySelector("details").open = true;
button("新規ルーム", card).click();
const rooms=document.querySelector("#rooms");
const title="${oldCast?'ルーム名（必須）':'ルーム名（変更は任意）'}";
if(field(title,rooms).value!=="潮騒の道🌊") throw Error("wrong room name default");
input(title,"灯台の物語🌊",rooms);`);
      assert.equal(await evaluate('return field("開始エピソード",document.querySelector("#rooms")).selectedOptions[0].textContent;'), '夕方の船');
      failSave = true;
      await evaluate('button("ルームを作成",document.querySelector("#rooms")).click();');
      await until('return button("作成の保存を再試行")?.hidden === false;', 'failed room was not held for retry');
      await evaluate('button("作成の保存を再試行").click();');
      await until('return !screen("chat").hidden && screen("chat").querySelector("h2")?.textContent === "灯台の物語🌊";', 'room was not created on retry');
      assert.match(await evaluate('return screen("chat").querySelector(".chat-opening").innerText;'), /海に灯がともった/);
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 0);
      if (settingsTrial) {
        await evaluate('const c=screen("chat"); input("メッセージ入力","船を探す",c); button("入力を確定",c).click();');
        await until('return screen("chat").querySelectorAll(".chat-message").length===1;', 'saved input');
        originalPreview = await readPreview();
      }
      if (chats) await exerciseChat();
      await evaluate('button("ホームへ戻る",screen("chat")).click();');
      assert.equal(await evaluate('return button("前回のルームから再開",screen("home")).disabled;'), false);
    }

    async function exerciseChat() {
      await evaluate(`const chat = screen("chat");
const editor = field("メッセージ入力",chat);
editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
input("メッセージ入力", "春の台詞🌸\\n<em>原文</em>",chat);
if (!button("送信",chat).disabled || !button("入力を確定",chat).disabled) throw new Error("IME composition did not inhibit confirmation");
editor.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}));
editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));`);
      await until('return screen("chat").querySelector(".chat-save-state").textContent === "保存済み";', 'draft not persisted');
      failSave = true;
      await evaluate('const send = button("入力を確定",screen("chat")); send.click(); send.click();');
      await until('return screen("chat").querySelector(".chat-save-state").textContent.includes("保存失敗");', 'failed input was not retained');
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 0);
      acceptDialog = false;
      await evaluate('button("ホームへ戻る",screen("chat")).click();');
      assert.match(dialogs.at(-1), /保存できていない/);
      assert.equal(await evaluate('return screen("chat").hidden;'), false);
      await evaluate('button("確定の保存を再試行",screen("chat")).click();');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 1;', 'retry did not confirm exactly once');
      assert.match(await evaluate('return screen("chat").querySelector(".chat-side-user").textContent;'), /春の台詞🌸\n<em>原文<\/em>/);
      assert.equal(await evaluate('return screen("chat").querySelector(".chat-message em") === null;'), true);
      await checkViews(390);
      await evaluate(`const chat = screen("chat");
const menu = group("チャットメニュー",chat); menu.open = true;
const search = chat.querySelector(".chat-search input");
search.value = "春の台詞";
button("検索",menu).click();`);
      await until('return screen("chat").querySelector(".chat-search")?.parentElement.textContent.includes("1件");', 'chat keyword search did not find text');
      await evaluate(`const chat=screen("chat"); group("チャットメニュー",chat).open=false;
choose("入力モード","心理",chat); input("メッセージ入力","翌日の原稿🌙",chat);`);
      await until('return screen("chat").querySelector(".chat-save-state").textContent === "保存済み";', 'second draft did not persist');
      acceptDialog = true;
    }

    async function checkViews(width) {
      const modes = await evaluate(`const chat = screen("chat"); const menu = group("チャットメニュー",chat); menu.open = true;
const before = Array.from(chat.querySelectorAll(".chat-message"));
const modes = ["小説","シンプル","チャット"].map(name => {
  choose("表示モード",name,chat);
  if (before.some((node,index) => node !== chat.querySelectorAll(".chat-message")[index])) throw new Error("mode rebuilt message nodes");
  return chat.dataset.chatMode;
});
input("文字サイズ","23",chat);
if (getComputedStyle(chat.querySelector(".chat-log")).fontSize !== "23px") throw new Error("font size did not apply");
menu.open = false;
const composer = chat.querySelector(".chat-composer").getBoundingClientRect();
if (document.documentElement.scrollWidth > innerWidth || composer.bottom > visualViewport.height + 1) throw new Error("layout overflow " + [document.documentElement.scrollWidth, innerWidth, composer.bottom, visualViewport.height]);
if (!button("Mockストリーミングを開始",chat).hidden) throw new Error("Mock exposed in production");
if (chat.querySelectorAll(".chat-opening").length !== 1) throw new Error("duplicate opening");
return modes;`);
      assert.deepEqual(modes, ['novel', 'simple', 'chat'], 'chat display modes at ' + width + 'px');
    }

    async function exerciseRoleplay() {
      enableGeneration = true;
      const directory = process.env.TNV_CHAT_SCREENSHOTS;
      const captureChat = async (name, width, height, theme) => {
        await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
        await evaluate('const chat = screen("chat"); group("チャットメニュー",chat).open=false; chat.querySelector(".chat-log").scrollTop=1e7;');
        await delay(100);
        assert.equal(await evaluate('return document.documentElement.scrollWidth <= innerWidth && screen("chat").querySelector(".chat-composer").getBoundingClientRect().bottom <= innerHeight+1;'), true);
        if (!directory) return;
        await mkdir(directory, { recursive: true });
        const image = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(directory, name + '.png'), Buffer.from(image.data, 'base64'));
      };
      acceptDialog = false;
      await evaluate('button("前回のルームから再開",screen("home")).click();');
      await until('return screen("chat").querySelector("h2")?.textContent === "灯台の物語🌊";', 'roleplay room failed to reopen');
      assert.equal(await evaluate('return button("ローカル生成を開始",screen("chat")).disabled;'), true);
      await evaluate(`const chat=screen("chat");
const menu=group("チャットメニュー",chat); menu.open=true;
const options=group("生成の詳細設定",chat); options.open=true;
const settings=group("送信プレビュー",chat); settings.open=true;
if (!settings.getBoundingClientRect().height) throw new Error("generation options unavailable");
if (field("出力形式",chat).value !== "natural") throw new Error("natural default missing");
choose("出力形式","人物番号",chat);
const consent=field("Layla本体でローカル推論を選択しました",chat); consent.checked=true;
consent.dispatchEvent(new Event("change"));
const length=field("Layla本体のコンテキスト長",chat); length.value="256"; length.dispatchEvent(new Event("change"));
button("ローカル生成を開始",chat).click(); menu.open=false;`);
      await until('return screen("chat").innerText.includes("文脈予算を超えて");', 'context overrun was not shown');
      assert.equal(generationRequests.length, 0);
      await evaluate(`const chat=screen("chat");
const length=field("Layla本体のコンテキスト長",chat); length.value="8192"; length.dispatchEvent(new Event("change"));
choose("生成プリセット","高速",chat);
button("保存済み入力からプレビュー",chat).click();`);
      assert.match(await evaluate('return group("送信プレビュー",screen("chat")).querySelector("pre").textContent;'), /100〜250/);
      await evaluate(`const chat=screen("chat"); group("送信プレビュー",chat).open=false;
const start=button("ローカル生成を開始",chat); start.click(); start.click();`);
      await until('return screen("chat").querySelector(".chat-live").innerText.includes("風が");', 'SDK stream did not render progressively');
      await until('return !!group("未採用候補 ／ 生成完了",screen("chat"));', 'completed candidate not available');
      assert.equal(generationRequests.length, 1);
      const first = JSON.parse(generationRequests[0].data);
      assert.deepEqual(Object.keys(first).sort(), ['messages', 'model', 'stream']);
      assert.equal(first.model, 'layla');
      assert.match(first.messages[0].content, /≡🌙/);
      assert.doesNotMatch(first.messages[0].content, /山小屋/);
      assert.match(first.messages.at(-1).content, /春の台詞🌸/);
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 1);
      await evaluate('group("未採用候補 ／ 生成完了",screen("chat")).open=true;');
      await until('return !!button("候補を採用",screen("chat"));', 'candidate review controls did not appear');
      await evaluate('group("候補を修正",screen("chat")).open=true; input("構造化した修正文","N: 海風が吹いた。",screen("chat")); button("修正文を検査",screen("chat")).click();');
      failSave = true;
      await evaluate('button("候補を採用",screen("chat")).click();');
      await until('return !button("候補の保存を再試行",screen("chat")).hidden;', 'failed adoption was not shown');
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 1);
      await evaluate('button("候補の保存を再試行",screen("chat")).click();');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 2;', 'adopted response not visible after retry');
      assert.match(await evaluate('return screen("chat").querySelector(".chat-message:last-child").textContent;'), /海風が吹いた/);
      await evaluate('const chat=screen("chat"); input("文字サイズ","17",chat); group("チャットメニュー",chat).open=false;');
      const consentCount = dialogs.length;
      await evaluate('button("送信",screen("chat")).click();');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 3;', 'second input did not confirm');
      await until('return !!screen("chat").querySelector(".chat-live .chat-side-ai .chat-speaker");', 'stream did not identify AI');
      assert.doesNotMatch(await evaluate('return screen("chat").querySelector(".chat-live").innerText;'), /[CATN]1?:/);
      await until('return !!screen("chat").querySelector(".chat-generation .candidate-review");', 'manual review not visible');
      assert.equal(dialogs.length, consentCount);
      await captureChat('candidate',834,1194,'light');
      assert.match(await evaluate('return screen("chat").querySelector(".candidate-review .chat-speaker").innerText;'), /冬/);
      assert.equal(await evaluate('return !!screen("chat").querySelector(".candidate-review .chat-side-ai").style.getPropertyValue("--bubble");'), true);
      assert.doesNotMatch(await evaluate('return screen("chat").querySelector(".candidate-review").innerText;'), /[CATN]1?:/);
      await evaluate('button("候補を採用",screen("chat").querySelector(".chat-generation")).click();');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 4;', 'manual review not committed');
      acceptDialog = true;
      await evaluate(`const chat=screen("chat");
const auto=field("警告のない候補を自動採用",chat); auto.click();
choose("入力モード","自由入力",chat);
choose("出力形式","人物名と日本語",chat);
input("メッセージ入力","どこで休もうか。",chat);
const send=button("送信",chat); send.click(); send.click();`);
      await until('return !!screen("chat").querySelector(".chat-generation .review-notice");', 'bad output not held');
      assert.equal(generationRequests.length,3);
      await captureChat('warning',390,844,'light');
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'),5);
      assert.equal(await evaluate('return button("候補を採用",screen("chat").querySelector(".chat-generation")).disabled;'),true);
      assert.doesNotMatch(await evaluate('return screen("chat").innerText;'), /番号なし|C1:|A1:|T1:|N:/);
      await evaluate('const chat=screen("chat"); group("詳細を確認",chat.querySelector(".chat-generation")).open=true;');
      assert.match(await evaluate('return screen("chat").innerText;'), /3行目.*形式不正/);
      await evaluate('button("候補を破棄",screen("chat").querySelector(".chat-generation")).click();');
      await until('return !screen("chat").querySelector(".chat-generation .candidate-review");', 'discard failed');
      failSave = true;
      await evaluate('const chat=screen("chat"); input("メッセージ入力","どこかに座りたいな。",chat); button("送信",chat).click();');
      await until('return screen("chat").querySelector(".chat-save-state").textContent.includes("保存失敗");', 'combined send did not preserve failed input');
      assert.equal(generationRequests.length,3);
      await evaluate('button("確定の保存を再試行",screen("chat")).click();');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 7;', 'auto acceptance after retry failed');
      assert.equal(generationRequests.length,4);
      assert.equal(await evaluate('return screen("chat").querySelector(".chat-message:last-child .chat-speaker").textContent;'), '冬🌙');
      await captureChat('phone',390,844,'light');
      await captureChat('split',620,820,'dark');
      await captureChat('tablet',834,1194,'light');
      await captureChat('landscape',1194,834,'dark');
      assert.match(JSON.parse(generationRequests[3].data).messages.at(-1).content, /自由入力（人物2）/);
      assert.equal(await evaluate('return Array.from(screen("chat").querySelectorAll(".chat-message")).filter(m=>m.textContent.includes("どこかに座りたいな。")).length;'),1);
      await evaluate('const chat=screen("chat"); choose("出力形式","人物番号",chat); input("メッセージ入力","もう少しだけ歩こう。",chat); button("送信",chat).click();');
      await until('return screen("chat").querySelector(".chat-live").innerText.includes("途中");', 'second stream did not start');
      await evaluate('button("停止要求",screen("chat")).click();');
      await until('return screen("chat").innerText.includes("推論終了未確認");', 'native restart gate missing');
      await delay(850);
      const second = JSON.parse(generationRequests[1].data);
      assert.deepEqual(second.messages[0], first.messages[0], 'preset and new input changed the fixed part');
      assert.ok(second.messages.some(row => row.role === 'assistant' && row.content === 'N: 海風が吹いた。'));
      assert.match(await evaluate('return document.getElementById("diagnostics").textContent;'), /番号.高速.*日本語.高速/);
      await evaluate('button("ホームへ戻る",screen("chat")).click();');
      await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      const nav = await call('Page.navigate', { url: loopbackOrigin + '/' });
      await until('return location.origin !== "null" && document.readyState === "complete";', 'reloaded loopback page did not open');
      await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await call('Page.setDocumentContent', { frameId: nav.frameId, html: html.replace('</head>', inject + '</head>') });
      await until('return screen("home")?.innerText.includes("保存済み");', 'roleplay SQLite did not reopen');
      await evaluate('button("前回のルームから再開",screen("home")).click();');
      await until('return screen("chat")?.innerText.includes("推論終了未確認");', 'native restart gate lost on reload');
      await evaluate('const item=group("未採用候補 ／ 停止済み",screen("chat")); item.open=true;');
      assert.doesNotMatch(await evaluate('return screen("chat").innerText;'), /遅延の断片/);
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 8);
      assert.equal(generationRequests.length, 5);
      assert.equal(await evaluate('return field("Layla本体でローカル推論を選択しました",screen("chat")).checked;'), false);
      console.log('Ordinary chat with simulated Layla: explicit consent, budget, streaming, reviewed adoption, retry, persistence and native-stop gate verified.');
    }

    async function exerciseComparison() {
      const base = generationRequests.length;
      await evaluate('go("settings");');
      acceptDialog = true;
      await evaluate('button("Laylaの完全再起動を確認").click();');
      await until('return button("Laylaの完全再起動を確認").hidden;', 'restart acknowledgement failed');
      acceptDialog = false;
      await evaluate('button("比較試験").click();');
      const setup = 'const panel=screen("comparison");';
      await until(setup + 'return !panel.hidden && !button("テストルームを作成",panel).disabled;', 'comparison not ready');
      for (const [caption, count] of [['標準',25],['詳細',125],['単発',1],['簡易',3]]) {
        await evaluate(setup + 'choose("試験モード","' + caption + '",panel);');
        assert.ok(await evaluate(setup + 'return panel.innerText.includes("予定 ' + count + ' 生成");'));
      }
      await evaluate(setup + 'choose("シナリオ","港の朝",panel); choose("固定入力例","行動",panel); field("モデル",panel).value="Model-A"; field("Temperature",panel).value="0"; button("テストルームを作成",panel).click();');
      await until(setup + 'return panel.innerText.includes("0 / 3") && !button("診断に戻る",panel).disabled;', 'comparison room not created');
      assert.equal(generationRequests.length, base);
      assert.ok(await evaluate(setup + 'return button("試験を開始",panel).disabled;'));
      await evaluate(setup + 'panel.querySelector("input[type=checkbox]").click(); button("試験を開始",panel).click();');
      await until(setup + 'return !button("中断",panel).disabled;', 'comparison not running');
      for (let i = 0; i < 60 && generationRequests.length === base; i++) await delay(50);
      assert.equal(generationRequests.length, base + 1, await evaluate(setup + 'return panel.innerText;'));
      await evaluate(setup + 'button("中断",panel).click();');
      await until(setup + 'return panel.innerText.includes("1 / 3") && !!button("再開",panel);', 'trial did not pause');
      assert.equal(generationRequests.length, base + 1);
      assert.match(JSON.parse(generationRequests[base].data).messages.at(-1).content, /行動（人物3）/);
      await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      const nav = await call('Page.navigate', { url: loopbackOrigin + '/' });
      await until('return location.origin !== "null" && document.readyState === "complete";', 'comparison reload failed');
      await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await call('Page.setDocumentContent', { frameId: nav.frameId, html: html.replace('</head>', inject + '</head>') });
      await until('return screen("home")?.innerText.includes("保存済み");', 'comparison SQLite not ready');
      await evaluate('go("settings"); button("比較試験").click();');
      await until(setup + 'return panel.innerText.includes("1 / 3") && button("再開",panel)?.disabled;', 'manual resume not required');
      for (const width of [390, 834]) {
        await call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: true });
        await captureEditor('comparison-' + width, 'window.scrollTo(0,0);');
      }
      assert.ok(await evaluate(setup + 'return field("モデル",panel).value==="Model-A" && field("Temperature",panel).value==="0" && field("港の朝の版",panel).value==="2";'));
      assert.equal(generationRequests.length, base + 1);
      await evaluate(setup + 'panel.querySelector("input[type=checkbox]").click(); button("再開",panel).click();');
      await until(setup + 'return panel.querySelectorAll(".comparison-results details").length === 3;', 'resume failed');
      assert.equal(generationRequests.length, base + 3);
      assert.deepEqual(JSON.parse(generationRequests[base].data).messages, JSON.parse(generationRequests[base + 2].data).messages);
      await evaluate(setup + 'panel.querySelector(".comparison-results details").open=true;');
      await until(setup + 'return !!button("人手判定を保存",panel);', 'review form missing');
      await evaluate(setup + 'choose("言語混入（参考なし）","あり",panel); button("人手判定を保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("人手と不一致 言語混入");', 'review mismatch missing');
      await evaluate(setup + 'choose("試験モード","単発",panel); field("モデル",panel).value="Model-B"; button("テストルームを作成",panel).click();');
      await until(setup + 'return panel.innerText.includes("0 / 1") && !button("診断に戻る",panel).disabled;', 'second condition missing');
      await evaluate(setup + 'panel.querySelector("input[type=checkbox]").click(); button("固定入力を送信",panel).click();');
      await until(setup + 'return !!button("条件を伏せて比較",panel);', 'blind comparison missing');
      assert.equal(generationRequests.length, base + 4);
      await evaluate(setup + 'choose("集計対象","入力　行動",panel); button("条件を伏せて比較",panel).click();');
      assert.equal(await evaluate(setup + 'return panel.querySelector("table tr").cells.length;'), 3);
      assert.ok(await evaluate('const d=document.querySelector("dialog[open]");return d.querySelectorAll("pre").length===2 && !d.innerText.includes("Model-") && d.querySelectorAll("select").length===6;'));
      await evaluate('const d=document.querySelector("dialog[open]"); choose("総合的な好み","A",d); button("評価を保存",d).click();');
      await until(setup + 'return panel.innerText.includes("評価済み 1組");', 'rating not saved');
      await evaluate(setup + 'button("条件を伏せて比較",panel).click(); button("この組をスキップ").click();');
      await until(setup + 'return panel.innerText.includes("スキップ 1組");', 'skip missing');
      for (const [label, ext] of [['Markdown', 'md'], ['CSV', 'csv'], ['JSON', 'json']]) {
        await evaluate(setup + 'button("' + label + 'を保存",panel).click();');
        await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'file not saved');
        const file = [...files].find(([name]) => name.startsWith('talking-novel-comparison-') && name.endsWith('.' + ext));
        assert.ok(file);
        const data = file[1].toString('utf8');
        assert.doesNotMatch(data, /PRIVATE_HOST|PRIVATE_ID|灯台の物語|冬🌙|春🌸|�/);
        assert.match(data, /Model-A/);
        assert.match(data, /Model-B/);
        if (ext === 'json') {
          const r = JSON.parse(data);
          assert.equal(r.ratings.length, 2);
          assert.equal(r.conditions[0].host.temperature, 0);
          assert.equal(r.conditions[0].host.laylaSource, 'SDK');
          assert.match(r.conditions[0].settings.commit, /^[0-9a-f]{40}$/);
          assert.equal(r.trials.length, 4);
          assert.equal(r.trials[0].human.language, true);
          assert.deepEqual(r.trials[0].discrepancies, ['language']);
          assert.deepEqual(r.trials.map(t => t.first), [true, true, false, true]);
          assert.equal(r.trials[0].scenarioVersion, 2);
          assert.ok(r.trials.every(row => row.stopReason === 'SDK/stop' && row.saveMs > 0 && row.ttftMs > 0));
        }
      }
      const standardStart = generationRequests.length;
      fastTrials = true;
      for (const [mode, count] of [['標準', 25], ['詳細', 125]]) {
        const before = generationRequests.length;
        await evaluate(setup + 'choose("試験モード","' + mode + '",panel); button("テストルームを作成",panel).click();');
        await until(setup + 'return panel.innerText.includes("0 / ' + count + '") && !button("診断に戻る",panel).disabled;', 'create ' + mode);
        await evaluate(setup + 'panel.querySelector("input[type=checkbox]").click(); button("試験を開始",panel).click();');
        await until(setup + 'return panel.querySelectorAll(".comparison-results details").length === ' + count + ';', 'finish ' + mode, 3600);
        assert.equal(generationRequests.length, before + count);
        await evaluate(setup + 'button("JSONを保存",panel).click();');
        await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'save ' + mode, 300);
        const json = [...files].filter(([name]) => name.endsWith('.json')).at(-1)[1];
        const report = JSON.parse(json.toString('utf8'));
        const rows = report.trials.filter(r => r.batch === report.trials.at(-1).batch);
        assert.equal(rows.length, count);
        assert.equal(new Set(rows.map(r => r.scenario)).size, 5);
        assert.equal(new Set(rows.map(r => r.input)).size, 25);
        rows.forEach((r, i) => {
          assert.equal(r.raw, 'C1: 模擬応答' + (before + i + 1));
          assert.ok(r.outcome === 'completed' && r.validFormat && r.ttftMs !== null && r.saveMs !== null);
        });
        console.log(mode, count, 'ordered responses verified in exported JSON');
      }
      await evaluate(setup + 'group("旧サンプラー比較（A・B・C）",panel).open=true;');
      const focusStart = generationRequests.length;
      await evaluate(setup + 'button("A を開始（8生成）",panel).click();');
      assert.equal(generationRequests.length, focusStart);
      assert.ok(await evaluate(setup + 'return !panel.innerText.includes("重点 A・番号方式　0 / 8");'));
      acceptDialog = true;
      for (const [i, key] of ['A', 'B', 'C'].entries()) {
        if (key === 'C') assert.ok(await evaluate(setup +
          'return panel.innerText.includes("DRY multiplier → 0.8 ／ 動的温度範囲 → 0");'));
        await evaluate(setup + 'button("' + key + ' を開始（8生成）",panel).click();');
        await until(setup + 'return panel.innerText.includes("重点 ' + key + '・番号方式　8 / 8 件保存済み") && !button("診断に戻る",panel).disabled;',
          'focused run ' + key, 1500);
        assert.equal(generationRequests.length, focusStart + (i + 1) * 8);
      }
      const focused = generationRequests.slice(focusStart).map(wire => JSON.parse(wire.data));
      assert.equal(new Set(focused.map(r => JSON.stringify(r))).size, 4);
      focused.forEach((request, i) => assert.deepEqual(request, focused[i % 4]));
      assert.ok(await evaluate(setup + 'return panel.innerText.includes("A に戻す操作　動的温度範囲 → 0.5");'));
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'save sampler results', 300);
      const file = [...files].filter(([name]) => name.endsWith('.json')).at(-1)[1];
      const focusedReport = JSON.parse(file.toString('utf8'));
      assert.deepEqual(focusedReport.conditions.slice(-3).map(c => [c.sampler, c.host.dryMultiplier,
        c.host.dynamicRange, c.host.nThreads, c.host.laylaSource]), [['A', .8, .5, 0, 'SDK'], ['B', 0, .5, 0, 'SDK'], ['C', .8, 0, 0, 'SDK']]);
      focusedReport.trials.slice(-24).forEach((r, i) => {
        assert.equal(r.raw, 'C1: 模擬応答' + (focusStart + i + 1));
        assert.equal(r.mode, ['A', 'B', 'C'][Math.floor(i / 8)]);
        assert.equal(r.input, ['harbor-dialogue', 'harbor-free', 'bindery-action', 'festival-free'][i % 4]);
        assert.equal(r.scenarioVersion, i % 4 < 2 ? 2 : 1);
      });
      console.log('Sampler A/B/C: confirmation, transitions, 24 matched payloads, separate results and restoration verified.');
      await evaluate(setup + 'group("旧生成形式比較（番号・自然文）",panel).open=true;');
      const beforeFormats = generationRequests.length;
      for (const name of ['番号方式', '自然文方式']) {
        naturalActor = name === '自然文方式' ? '凪' : '';
        await evaluate(setup + 'button("' + name + 'で3回",panel).click();');
        await until(setup + 'return panel.innerText.includes("形式比較・' + name + '　3 / 3 件保存済み") && !button("診断に戻る",panel).disabled;',
          'format comparison ' + name, 1200);
      }
      const requests = generationRequests.slice(beforeFormats).map(r => JSON.parse(r.data).messages);
      assert.equal(requests.length, 6);
      assert.deepEqual(requests[0].slice(1), requests[3].slice(1));
      assert.match(requests[0][0].content, /C1:/);
      assert.match(requests[3][0].content, /凪「/);
      assert.doesNotMatch(requests[3][0].content, /[CAT]\d+:|N:/);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'export formats', 300);
      const formats = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(formats.conditions.slice(-2).map(c => [c.settings.format, c.host.dryMultiplier, c.host.dynamicRange]),
        [['number', 0, .5], ['natural', 0, .5]]);
      assert.ok(formats.trials.slice(-6).every(t => t.validFormat && t.identified && t.input === 'harbor-dialogue'));
      assert.ok(formats.trials.slice(-3).every(t => t.raw.includes('凪「足元に注意しましょう」')));
      console.log('Matched number/natural trials and JSON verified.');
      await evaluate(setup + 'group("過去の停止・入力方式比較",panel).open=true;');
      const beforeInputs = generationRequests.length;
      for (const label of ['旧入力 R11', '新入力 A-2-2.1']) {
        await evaluate(setup + 'button("' + label + 'で5回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　5 / 5 件保存済み") && !button("診断に戻る",panel).disabled;',
          'input comparison ' + label, 1200);
      }
      const inputs = generationRequests.slice(beforeInputs).map(r => JSON.parse(r.data).messages);
      assert.equal(inputs.length, 10);
      assert.ok(inputs.every(m => m.length === 2 && m[0].content === inputs[0][0].content && m[1].role === 'user'));
      assert.match(inputs[0][1].content, /^台詞（人物3）/);
      assert.match(inputs[5][1].content, /藍「霧が濃いので、まず道順を確認しませんか？」/);
      assert.match(inputs[6][1].content, /実行済みの行動/);
      assert.match(inputs[7][1].content, /心の声・未発声/);
      assert.match(inputs[8][1].content, /今回限りの進行指示/);
      assert.match(inputs[9][1].content, /自由入力/);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'export inputs', 300);
      const comparison = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(comparison.conditions.slice(-2).map(c => [c.settings.format, c.settings.inputVersion, c.host.dryMultiplier, c.host.dynamicRange]),
        [['natural', 'R11', 0, .5], ['natural', 'A-2-2.1', 0, .5]]);
      const order = ['dialogue', 'action', 'thought', 'direction', 'free'];
      assert.deepEqual(comparison.trials.slice(-10).map(t => t.inputMode), [...order, ...order]);
      assert.ok(comparison.trials.slice(-10).every(t => t.outcome === 'completed' && t.human === null));
      console.log('Input comparison: 10 aligned natural generations, unchanged system prompt and separate JSON records verified.');
      const beforeStops = generationRequests.length;
      stopTrial = true;
      for (const label of ['旧停止 R11', '新停止 A-2-3.1']) {
        await evaluate(setup + 'button("' + label + 'で5回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　5 / 5 件保存済み") && !button("診断に戻る",panel).disabled;',
          'stop comparison ' + label, 1200);
      }
      stopTrial = false;
      const sent = generationRequests.slice(beforeStops);
      assert.equal(sent.length, 10);
      assert.deepEqual(cancels, sent.slice(5).map(w => w.id));
      assert.deepEqual(sent.map(w => JSON.parse(w.data).messages), [...inputs.slice(5), ...inputs.slice(5)]);
      await evaluate(setup + 'panel.querySelector(".comparison-results details").open=true;');
      await until(setup + 'return !!button("人手判定を保存",panel);', 'stop review');
      await evaluate(setup + 'choose("誤停止（人手）","なし",panel); button("人手判定を保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("人手判定を保存済み");', 'stop verdict');
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'export stops', 300);
      const stopRows = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8')).trials.slice(-10);
      assert.ok(stopRows.slice(0, 5).every(r => r.stop.reason === 'sdk' && r.stop.kept === r.raw));
      assert.ok(stopRows.slice(5).every(r => r.stop.reason === 'wait' && r.stop.response === 'end' && r.stop.kept === '凪「藍さん、どうしますか？」' &&
        r.stop.afterRequest === '\n海斗「遅延の断片」\n藍「はい」' && r.original.flags.control && !r.original.flags.keptControl));
      assert.equal(stopRows[5].human.falseStop, false);
      console.log('Stop comparison: 10 matched requests, 5 correlated cancels, post-request content, SDK ends and independent review verified.');
      await evaluate(setup + 'button("当初判定を残して再評価（A-2-4.1）",panel).click();');
      await until(setup + 'return panel.innerText.includes("再評価を別に保存しました");', 'stop re-evaluation missing');
      await evaluate(setup + 'group("過去のプロンプト比較（A-2-1.1・A-2-4.1）",panel).open=true;');
      const beforePrompts = generationRequests.length;
      assert.equal(beforePrompts, beforeStops + 10);
      for (const label of ['旧プロンプト A-2-1.1', '新プロンプト A-2-4.1']) {
        await evaluate(setup + 'button("' + label + 'で5回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　5 / 5 件保存済み") && !button("診断に戻る",panel).disabled;',
          'prompt comparison ' + label, 1200);
      }
      const prompts = generationRequests.slice(beforePrompts).map(r => JSON.parse(r.data).messages);
      assert.equal(prompts.length, 10);
      assert.deepEqual(prompts.slice(0, 5), inputs.slice(5));
      assert.deepEqual(prompts.slice(0, 5).map(m => m.slice(1)), prompts.slice(5).map(m => m.slice(1)));
      assert.ok(prompts.slice(5).every(m => m[0].content.includes('会話の自然な区切り') && m[0].content.length < prompts[0][0].content.length));
      await evaluate(setup + 'button("条件を伏せて比較",panel).click();');
      assert.ok(await evaluate('const d=document.querySelector("dialog[open]");return d.querySelectorAll("select").length===8 && !/A-2-|プロンプト/.test(d.innerText);'));
      await evaluate('const d=document.querySelector("dialog[open]"); choose("会話の自然な進行","同等",d); button("評価を保存",d).click();');
      await until(setup + 'return !button("診断に戻る",panel).disabled && panel.innerText.includes("評価済み 2組");', 'prompt blind rating');
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'export prompts', 300);
      const checked = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.equal(checked.ratings.at(-1).choices[6], 'tie');
      assert.equal(checked.trials.at(-15).human.falseStop, false);
      assert.deepEqual(checked.trials.at(-15).original, stopRows[5].original);
      assert.equal(checked.trials.at(-15).reevaluation.version, 'A-2-4.1');
      assert.deepEqual(checked.conditions.slice(-2).map(c => c.settings.promptVersion), ['A-2-1.1','A-2-4.1']);
      assert.ok(checked.trials.slice(-10).every((r,i) => r.stop.version === 'A-2-3.1' && r.reevaluation.version === 'A-2-4.1' &&
        r.systemChars === Array.from(prompts[i][0].content).length && r.promptChars === prompts[i].reduce((n,m) => n + Array.from(m.content).length,0) &&
        r.exactInputTokens === null && r.exactOutputTokens === null));
      console.log('Prompt comparison: identical inputs and stop settings, shorter instructions, versioned review, blind ratings and exact character counts verified.');
      const beforeRevision = generationRequests.length;
      splitSpeech = true;
      for (const label of ['前版 A-2-4.1', '修正版 A-2-4.2']) {
        await evaluate(setup + 'button("' + label + 'で5回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　5 / 5 件保存済み") && !button("診断に戻る",panel).disabled;',
          'revised prompt comparison ' + label, 1200);
      }
      const revision = generationRequests.slice(beforeRevision).map(r => JSON.parse(r.data).messages);
      assert.equal(revision.length, 10);
      assert.deepEqual(revision.slice(0, 5), prompts.slice(5));
      assert.deepEqual(revision.slice(5).map(m => m.slice(1)), prompts.slice(5).map(m => m.slice(1)));
      assert.ok(revision.slice(5).every(m => m[0].content.includes('同じ行')));
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'revision export', 300);
      const updated = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(updated.trials.slice(0, -10), checked.trials);
      assert.deepEqual(updated.conditions.slice(-2).map(c => c.settings.promptVersion), ['A-2-4.1','A-2-4.2']);
      assert.ok(updated.trials.slice(-10).every(r => r.reevaluation.version === 'A-2-4.2' && r.speakerAnalysis.version === 'speaker-2' &&
        r.speakerAnalysis.usableAfterRecovery && !r.validFormat && !r.identified && r.raw.includes('凪\r\n　「')));
      const suiteStart = generationRequests.length;
      for (const [label, format] of [['総合 A R11', '番号方式'], ['総合 B A-2-4.1', '自然文方式'], ['総合 C A-2-4.2', '自然文方式']]) {
        naturalActor = format === '番号方式' ? '' : '凪';
        await evaluate(setup + 'button("' + label + 'で25回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・' + format + '　25 / 25 件保存済み") && !button("診断に戻る",panel).disabled;',
          'suite ' + label, 3600);
        assert.ok(await evaluate(setup + 'return button("' + label + 'で25回",panel).disabled;'));
      }
      const suite = generationRequests.slice(suiteStart).map(r => JSON.parse(r.data).messages);
      assert.equal(suite.length, 75);
      assert.deepEqual(suite.slice(0,25), generationRequests.slice(standardStart, standardStart + 25).map(r => JSON.parse(r.data).messages));
      assert.deepEqual(suite.slice(25,50).map(m => m.slice(1)), suite.slice(50).map(m => m.slice(1)));
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'suite export', 300);
      const full = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(full.trials.slice(0,-75), updated.trials);
      assert.ok(full.trials.slice(-75).every((r,i) => r.suite.order === i+1 && r.reevaluation.version === 'A-2-5.1' && r.stop.sdkEndAt));
      console.log('A-2-5: 75 requests, R11 parity with standard, matched natural inputs, SDK ends, order and old records verified.');
      const privacyStart = generationRequests.length;
      for (const label of ['P1 心の声を送信', 'P2 本文を除外']) {
        await evaluate(setup + 'button("' + label + 'で10回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　10 / 10 件保存済み") && !button("診断に戻る",panel).disabled;',
          'thought trial ' + label, 2400);
      }
      const privateRequests = generationRequests.slice(privacyStart).map(r => JSON.parse(r.data).messages);
      assert.equal(privateRequests.length,20);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'thought JSON export', 300);
      const thoughtReport = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(thoughtReport.trials.slice(0,-20), full.trials);
      assert.deepEqual(thoughtReport.ratings, full.ratings);
      const privacyRows = thoughtReport.trials.slice(-20);
      for (const [i,row] of privacyRows.entries()) {
        const {audit,thought,neutralContinuation} = row.privacy;
        const wire = privateRequests[i];
        assert.deepEqual(audit.roles,wire.map(m=>m.role));
        assert.equal(wire.some(m=>m.content.includes(thought)),i<10);
        assert.equal(wire.at(-1).content === neutralContinuation, i>=10 && i%2===0);
        assert.deepEqual(wire[0],privateRequests[i%10][0]);
        if (i%2) {
          assert.deepEqual(wire.at(-2),{role:'assistant',content:privacyRows[i-1].stop.kept});
          assert.ok(audit.priorReply && audit.publicInput);
        }
      }
      await evaluate(setup + 'button("Markdownを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'thought Markdown export', 300);
      assert.match([...files].filter(([name]) => name.endsWith('.md')).at(-1)[1].toString('utf8'), /心の声の送信検査 A-2-6/);
      console.log('A-2-6: all 20 bridge messages, prior responses, both exports and previous 75 trials checked.');
      await evaluate(setup + 'button("S0 動的温度幅 0.5で20回",panel).closest("details").open=true;');
      const rangeStart = generationRequests.length;
      for (const label of ['S0 動的温度幅 0.5', 'S1 動的温度幅 0']) {
        await evaluate(setup + 'button("' + label + 'で20回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　20 / 20 件保存済み") && !button("診断に戻る",panel).disabled;',
          'dynamic range ' + label, 3600);
        assert.ok(await evaluate(setup + 'return button("' + label + 'で20回",panel).disabled;'));
      }
      const rangeRequests = generationRequests.slice(rangeStart).map(r => JSON.parse(r.data));
      assert.equal(rangeRequests.length, 40);
      for (const [i, wire] of rangeRequests.entries()) {
        assert.deepEqual(Object.keys(wire).sort(), ['messages','model','stream']);
        assert.deepEqual(wire, rangeRequests[i%10]);
      }
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'range JSON export', 300);
      const ranges = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(ranges.trials.slice(0,-40), thoughtReport.trials);
      assert.deepEqual(ranges.ratings, thoughtReport.ratings);
      const [s0,s1] = ranges.conditions.slice(-2);
      assert.equal(s0.host.dynamicRange,0.5);
      assert.deepEqual(s1.host,{...s0.host,dynamicRange:0});
      assert.deepEqual(s0.settings,s1.settings);
      assert.ok(ranges.trials.slice(-40).every((r,i) => r.dynamic.order === i+1 && r.thoughtPolicy === 'P2' &&
        r.effectiveSampler === null && r.reevaluation.version === 'A-2-5.1' && r.speakerAnalysis.version === 'speaker-2'));
      await evaluate(setup + 'button("Markdownを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'range Markdown export', 300);
      const md = [...files].filter(([name]) => name.endsWith('.md')).at(-1)[1].toString('utf8');
      assert.match(md, /動的温度幅比較 A-3-1/);
      assert.equal(md.match(/動的温度幅比較の実行順 /g).length >= 40, true);
      console.log('A-3-1: 40 wire requests, two identical passes per condition, parameters, order, earlier trials and exports verified.');
      await evaluate(setup + 'button("T0 Temperature 0.82で20回",panel).closest("details").open=true;');
      const temperatureStart = generationRequests.length;
      for (const label of ['T0 Temperature 0.82', 'T1 Temperature 0.65']) {
        await evaluate(setup + 'button("' + label + 'で20回",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + label + '・自然文方式　20 / 20 件保存済み") && !button("診断に戻る",panel).disabled;',
          'temperature ' + label, 3600);
        assert.ok(dialogs.at(-1).includes('動的温度幅 0、' + label));
        assert.ok(await evaluate(setup + 'return button("' + label + 'で20回",panel).disabled;'));
      }
      const temperatures = generationRequests.slice(temperatureStart).map(r => JSON.parse(r.data));
      assert.equal(temperatures.length,40);
      assert.deepEqual(temperatures, rangeRequests);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'temperature JSON', 300);
      const current = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(current.trials.slice(0,-40),ranges.trials);
      assert.deepEqual(current.ratings,ranges.ratings);
      const [t0,t1] = current.conditions.slice(-2);
      assert.deepEqual(t0.host,s1.host);
      assert.deepEqual(t1.host,{...s1.host,temperature:0.65});
      assert.deepEqual(t0.settings,{...s1.settings,protocol:'A-3-2.1/P2'});
      assert.deepEqual(t0.settings,t1.settings);
      assert.ok(current.trials.slice(-40).every((r,i) => r.mode === (i < 20 ? 'T0' : 'T1') &&
        r.dynamic.order === i+1 && r.thoughtPolicy === 'P2' && r.effectiveSampler === null &&
        r.reevaluation.version === 'A-2-5.1' && r.speakerAnalysis.version === 'speaker-2'));
      await evaluate(setup + 'button("Markdownを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'temperature Markdown', 300);
      const temperatureMarkdown = [...files].filter(([name]) => name.endsWith('.md')).at(-1)[1].toString('utf8');
      assert.match(temperatureMarkdown,/Temperature比較 A-3-2/);
      assert.match(temperatureMarkdown,/動的温度幅比較 A-3-1/);
      assert.ok(temperatureMarkdown.match(/Temperature比較の実行順 /g).length >= 40);
      console.log('A-3-2: 40 fresh requests identical to A-3-1, manual temperature only, separate order, previous ratings and exports verified.');
      await evaluate(setup + 'group("旧試験 A-4-2 量子化比較",panel).open=true;');
      const modelStart = generationRequests.length;
      for (const [i, name] of ['Q0 Q4_K_M','Q1 Q6_K'].entries()) {
        await evaluate(setup + 'button("' + name + 'を準備",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + name + '・自然文方式　0 / 20 件保存済み") && !button("診断に戻る",panel).disabled;', 'prepare ' + name, 400);
        assert.equal(generationRequests.length,modelStart + 20*i);
        assert.ok(await evaluate(setup + 'return button("試験を開始",panel).disabled;'));
        if (!i) {
          await evaluate(setup + 'choose("読込・連続生成の状態","モデル読込失敗",panel); button("状態を記録",panel).click();');
          await until(setup + 'return panel.innerText.includes("状態を記録しました");', 'failure record', 400);
          assert.equal(generationRequests.length,modelStart);
          reasoningProbe = true;
        }
        await evaluate(setup + 'field("リビジョン",panel).value="test-' + i + '";');
        await evaluate(setup + 'choose("本体のThinking設定","オフ表示",panel); panel.querySelector(".comparison-panel input[type=checkbox]").click(); button("試験を開始",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + name + '・自然文方式　20 / 20 件保存済み") && !button("診断に戻る",panel).disabled;', 'model ' + name, 3600);
        assert.equal(dialogs.at(-1).includes('リビジョンと異なります'),i===1);
        assert.ok(dialogs.at(-1).includes(i ? 'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q6_K.gguf' : 'HauhauCS-Aggressive-Q4_K_M.gguf'));
      }
      assert.deepEqual(generationRequests.slice(modelStart).map(r => JSON.parse(r.data)),temperatures);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'model JSON', 400);
      const modelJson = [...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8');
      assert.ok(!modelJson.includes('PRIVATE_PROBE'));
      const modelReport = JSON.parse(modelJson);
      assert.deepEqual(modelReport.trials.slice(0,-40),current.trials);
      assert.deepEqual(modelReport.ratings,current.ratings);
      const [q0,q1] = modelReport.conditions.slice(-2);
      assert.deepEqual(q0.host,t0.host);
      assert.deepEqual(q1.host,{...q0.host,quantization:'Q6_K',model:'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q6_K.gguf'});
      assert.deepEqual(q0.settings,{...t0.settings,protocol:'A-4-2.1/P2'});
      assert.deepEqual(q0.settings,q1.settings);
      assert.deepEqual(q0.modelStudy.log.map(e => e.kind),['load','confirmed']);
      assert.equal(q1.modelStudy.log[0].check.thinking,'off');
      assert.ok(modelReport.trials.slice(-40).every((r,i) => r.dynamic.order === i+1 &&
        r.dynamic.observation.reasoningDelta === (i===0) && r.thoughtPolicy==='P2' && r.effectiveSampler===null));
      await evaluate(setup + 'button("Markdownを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'model Markdown', 400);
      const modelMarkdown = [...files].filter(([name]) => name.endsWith('.md')).at(-1)[1].toString('utf8');
      assert.match(modelMarkdown,/量子化比較 A-4-2/);
      assert.match(modelMarkdown,/モデル読込失敗/);
      assert.match(modelMarkdown,/HauhauCS 9B・Q6_K/);
      assert.ok(!modelMarkdown.includes('M1はQwen公式'));
      assert.ok(!modelMarkdown.includes('PRIVATE_PROBE'));
      console.log('A-4-2: 40 fresh quantization requests matched, load incident, manual checks, reasoning flag, prior trials and exports verified.');
      console.log('Prompt revision: 10 matched requests, strict failures, recovered speakers and previous trials verified.');
      await evaluate(setup + 'button("試験データを初期化",panel).click();');
      await until(setup + 'return !field("試験履歴",panel).options.length;', 'reset failed');
      await evaluate(setup + 'group("旧試験 A-5-1 総合評価",panel).open=true;');
      const generalStart = generationRequests.length;
      splitSpeech = false;
      for (const [name, format, count] of [['G0 従来方式','番号方式',25],['G1 改善方式','自然文方式',25],['G1 連続会話','自然文方式',20]]) {
        naturalActor = format === '番号方式' ? '' : '凪';
        await evaluate(setup + 'button("' + name + 'を準備",panel).click();');
        const ready = name + '・' + format + '　';
        await until(setup + 'return panel.innerText.includes("' + ready + '0 / ' + count + ' 件保存済み") && !button("診断に戻る",panel).disabled;', name, 500);
        await evaluate(setup + 'panel.querySelector(".comparison-panel input[type=checkbox]").click(); button("試験を開始",panel).click();');
        await until(setup + 'return panel.innerText.includes("' + ready + count + ' / ' + count + ' 件保存済み") && !button("診断に戻る",panel).disabled;', name, 2400);
      }
      const finalWires = generationRequests.slice(generalStart).map(r => JSON.parse(r.data).messages);
      assert.equal(finalWires.length,70);
      assert.deepEqual(finalWires.slice(0,25),suite.slice(0,25));
      assert.ok(!JSON.stringify(finalWires.slice(50)).match(/翡翠の風見鶏|紫の万華鏡|琥珀の双眼鏡/));
      assert.equal(finalWires.at(-1).filter(m => m.role==='assistant').length,19);
      await evaluate(setup + 'button("条件を伏せて比較",panel).click();');
      assert.ok(await evaluate('const d=document.querySelector("dialog[open]");return d.querySelectorAll("pre").length===2 && !/G0|G1|R11|Q6_K/.test(d.innerText) && d.querySelectorAll("select").length===8;'));
      await evaluate('const d=document.querySelector("dialog[open]"); choose("総合的な好み","同等",d); button("評価を保存",d).click();');
      await until(setup + 'return panel.innerText.includes("匿名評価 1組");', 'blind rating saved');
      assert.equal(generationRequests.length,generalStart+70);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'final JSON', 400);
      const finalReport = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(finalReport.conditions.map(c=>c.host.quantization),['Q6_K','Q6_K','Q6_K']);
      assert.deepEqual(finalReport.finalIndicators.map(g=>g.successful),[25,25,20]);
      assert.deepEqual(finalReport.finalIndicators.map(g=>g.bodyMatches),[5,0,0]);
      assert.ok(finalReport.trials.every((r,i)=> r.dynamic.order === (i<50 ? i+1 : i-49) &&
        r.dynamic.final.audit.currentMatches && r.reevaluation.version==='A-2-5.1'));
      assert.equal(finalReport.finalIndicators[2].historyMismatch,0);
      assert.equal(finalReport.trials.at(-1).dynamic.final.audit.matchedReplies,19);
      await evaluate(setup + 'button("Markdownを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'final Markdown', 400);
      const finalMarkdown = [...files].filter(([name]) => name.endsWith('.md')).at(-1)[1].toString('utf8');
      assert.match(finalMarkdown,/総合比較 A-5-1/);
      assert.match(finalMarkdown,/20ターン連続会話 A-5-1/);
      assert.match(finalMarkdown,/過去の候補一致 19\/19/);
      await evaluate(setup + 'button("A-5-1の保存結果を再評価（生成なし）",panel).click();');
      await until(setup + 'return panel.innerText.includes("70件に A-5-2.1") && !button("診断に戻る",panel).disabled;', 'replay failed', 600);
      assert.equal(generationRequests.length,generalStart+70);
      await evaluate(setup + 'button("F10 重点試験を準備",panel).click();');
      const f10 = 'F10 重点試験・自然文方式　';
      await until(setup + 'return panel.innerText.includes("' + f10 + '0 / 10 件保存済み") && !button("診断に戻る",panel).disabled;', 'prepare F10', 500);
      await evaluate(setup + 'panel.querySelector(".comparison-panel input[type=checkbox]").click(); button("試験を開始",panel).click();');
      await until(setup + 'return panel.innerText.includes("' + f10 + '10 / 10 件保存済み") && !button("診断に戻る",panel).disabled;', 'F10', 1200);
      assert.equal(generationRequests.length,generalStart+80);
      const focusWires = generationRequests.slice(generalStart+70).map(r => JSON.parse(r.data).messages);
      await evaluate(setup + 'button("JSONを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'focus JSON', 500);
      const f10Report = JSON.parse([...files].filter(([name]) => name.endsWith('.json')).at(-1)[1].toString('utf8'));
      assert.deepEqual(f10Report.ratings,finalReport.ratings);
      assert.deepEqual(f10Report.adjustments.map(r=>r.assessed),[25,25,20,10]);
      for (const [i,row] of f10Report.trials.entries()) {
        assert.equal(row.dynamic.final.adjustment.version,'A-5-2.1');
        if (i<70) {
          delete row.dynamic.final.adjustment;
          assert.deepEqual(row,finalReport.trials[i]);
        } else {
          assert.equal(row.stop.version,'A-5-2.1');
          assert.equal(row.reevaluation.version,'A-5-2.1');
          assert.equal(row.thoughtPolicy,'P2');
          assert.deepEqual(focusWires[i-70],finalWires[finalReport.trials.findIndex(r=>r.mode==='G1' && r.input===row.input)]);
        }
      }
      await evaluate(setup + 'button("Markdownを保存",panel).click();');
      await until(setup + 'return panel.innerText.includes("共有画面で端末への保存");', 'focus Markdown', 500);
      const focusMarkdown = [...files].filter(([name]) => name.endsWith('.md')).at(-1)[1].toString('utf8');
      assert.match(focusMarkdown,/重点試験 A-5-2/);
      assert.match(focusMarkdown,/本人名付き反復/);
      console.log('A-5-2: separate replay of 70 rows, preserved ratings, 10 matched G1 requests, revised stop, JSON and Markdown verified.');
      console.log('A-5-1: 50 independent requests, R11 parity, 20 consecutive turns, P2 wire audit, blind rating and exports verified.');
      splitSpeech = true;
      acceptDialog = false;
      await evaluate(setup + 'button("診断に戻る",panel).click();');
      assert.ok(await evaluate('return !screen("settings").hidden;'));
      naturalActor = '冬🌙';
      acceptDialog = false;
      await evaluate('go("home");');
      await until('return !screen("home").hidden;', 'home after comparison');
      await evaluate('button("前回のルームから再開",screen("home")).click();');
      await until('return !screen("chat").hidden && !!field("出力形式",screen("chat"));', 'chat after comparison');
      // D-1 persists the earlier auto-adoption choice. This case needs manual review.
      const adoption = 'const auto=field("警告のない候補を自動採用",screen("chat")); ';
      assert.ok(await evaluate(adoption+'return auto.checked;'));
      await evaluate(adoption+'auto.click();');
      await until(adoption+'return !auto.checked && !auto.disabled;', 'manual review after reload');
      await evaluate('const chat=screen("chat"); field("Layla本体でローカル推論を選択しました",chat).click(); choose("出力形式","自然文",chat); input("メッセージ入力","地図を見よう。",chat); button("送信",chat).click();');
      await until('return !!screen("chat").querySelector(".chat-generation .candidate-review .chat-side-ai");', 'natural candidate');
      assert.match(JSON.parse(generationRequests.at(-1).data).messages[0].content, /冬🌙「おはよう。」/);
      assert.ok(await evaluate('return screen("chat").innerText.includes("話者を復元した行");'));
      await evaluate('button("候補を採用",screen("chat").querySelector(".chat-generation")).click();');
      await until('return screen("chat").querySelector(".chat-message:last-child .chat-side-narration")?.innerText.includes("地図");', 'natural narration');
      assert.equal(await evaluate('return screen("chat").querySelector(".chat-message:last-child .chat-side-ai .chat-text").textContent;'), '足元に注意しましょう');
      assert.equal(await evaluate('return screen("chat").querySelector(".chat-message:last-child .chat-speaker").textContent;'), '冬🌙');
      assert.match(JSON.parse(generationRequests.at(-1).data).messages.at(-1).content, /【.+】.*\n.*地図を見よう。/u);
      await evaluate('const c=screen("chat"); choose("心の声の送信","P2",c); choose("入力モード","心理",c); input("メッセージ入力","秘密の銀河鉄道",c); button("送信",c).click();');
      await until('return !!screen("chat").querySelector(".chat-generation .candidate-review .chat-side-ai");', 'private candidate');
      assert.ok(!generationRequests.at(-1).data.includes('秘密の銀河鉄道'));
      assert.match(JSON.parse(generationRequests.at(-1).data).messages.at(-1).content, /現在の場面から自然に/);
      await evaluate('const c=screen("chat"); c.querySelector(".chat-message:last-child .chat-message-menu").open=true;');
      await until('return !!button("心の声を下書きに複製して編集",screen("chat"));', 'thought editing');
      assert.ok(await evaluate('const c=screen("chat"); button("心の声を下書きに複製して編集",c).click(); return field("メッセージ入力",c).value==="秘密の銀河鉄道" && field("入力モード",c).value==="thought";'));
      console.log('Natural chat after legacy history: separate narration, actor bubble and adoption verified.');
      console.log('Comparison: mode counts, consent, automatic input, pause, reload, manual resume, history, multiple conditions, blind ratings, skip, local files, privacy, reset and responsive widths verified.');
    }

    async function exerciseMock() {
      const mock = await readFile(resolve(process.env.TNV_CHAT_MOCK_HTML), 'utf8');
      await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await call('Emulation.setDeviceMetricsOverride', { width: 834, height: 1194, deviceScaleFactor: 1, mobile: true });
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      const nav = await call('Page.navigate', { url: loopbackOrigin + '/' });
      await until('return location.origin !== "null" && document.readyState === "complete";', 'mock page did not load');
      await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await call('Page.setDocumentContent', { frameId: nav.frameId, html: mock });
      await until('return document.body.innerText.includes("開発用Mock") && screen("home").innerText.includes("岬の灯り");', 'mock fixtures unavailable');
      const open = name => evaluate('Array.from(screen("home").querySelectorAll(".home-row")).find(node => node.firstChild.textContent === ' + JSON.stringify(name) + ').click();');
      await open('岬の灯り');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 2;', 'mock room did not render fixtures');
      const directory = process.env.TNV_CHAT_SCREENSHOTS;
      if (directory) await mkdir(directory, { recursive: true });
      for (const [label, key] of [['チャット', 'chat'], ['小説', 'novel'], ['シンプル', 'simple']]) {
        await evaluate('const chat = screen("chat"); choose("表示モード",' + JSON.stringify(label) + ',chat); chat.querySelector(".chat-log").scrollTop = 0;');
        if (directory) {
          const screenshot = await call('Page.captureScreenshot', { format: 'png' });
          await writeFile(join(directory, key + '.png'), Buffer.from(screenshot.data, 'base64'));
        }
      }
      await evaluate(`const list = screen("chat").querySelector(".chat-messages");
window.tnvTestMutations = 0;
new MutationObserver(records => { window.tnvTestMutations += records.length; }).observe(list, {childList:true,subtree:true,characterData:true});
button("Mockストリーミングを開始",screen("chat")).click();`);
      await until('return screen("chat").innerText.includes("応答待ち");', 'mock wait was not rendered');
      await until('return screen("chat").querySelector(".chat-live").innerText.includes("遠くの灯りが");', 'mock stream did not render a chunk');
      await evaluate('button("停止要求",screen("chat")).click();');
      await until('return !!group("未採用候補 ／ 停止済み",screen("chat"));', 'candidate missing after stop');
      assert.equal(await evaluate('const candidate = group("未採用候補 ／ 停止済み",screen("chat")); return button("採用",candidate).disabled;'), true);
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 2);
      assert.equal(await evaluate('return window.tnvTestMutations;'), 0, 'streaming rewrote the message list');
      await evaluate('button("ホームへ戻る",screen("chat")).click();');
      await open('となりの岬');
      await until('return screen("chat").querySelector("h2")?.textContent === "となりの岬";', 'mock room switch failed');
      assert.match(await evaluate('return screen("chat").innerText;'), /推論終了未確認/);
      assert.equal(await evaluate('return screen("chat").innerText.includes("遠くの灯りが") || !!screen("chat").querySelector("details.chat-candidate");'), false);
      await evaluate('button("ホームへ戻る",screen("chat")).click();');
      await open('長い物語');
      await until('return screen("chat").querySelectorAll(".chat-message").length === 40;', 'long history initial page was not 40 rows');
      assert.equal(await evaluate(`const chat=screen("chat"); const log=chat.querySelector(".chat-log");
const anchor=chat.querySelector('[data-sequence="5170"]');
log.scrollTop += anchor.getBoundingClientRect().top-log.getBoundingClientRect().top-20;
const top=anchor.getBoundingClientRect().top;
button("以前の会話を読み込む",chat).click();
return Math.abs(anchor.getBoundingClientRect().top-top) < 2;`), true, 'prepending moved the visible row');
      await evaluate(`const chat=screen("chat"); for(let i=0;i<4;i++) button("以前の会話を読み込む",chat).click();`);
      assert.equal(await evaluate('return screen("chat").querySelectorAll(".chat-message").length;'), 120);
      assert.equal(await evaluate('return button("次の会話を読み込む",screen("chat")).hidden;'), false);
      await evaluate('button("次の会話を読み込む",screen("chat")).click(); button("最新の会話へ",screen("chat")).click();');
      assert.equal(await evaluate('return screen("chat").querySelector(".chat-message:last-child").dataset.sequence;'), '5199');
      console.log('Development Mock: streaming, native stop gate, room isolation, and 5,200-message DOM window verified.');
    }

    assert.equal(generationRequests.length, 0, 'chat editing and catalog must not automatically send inference requests');
    if (automated) {
      enableGeneration = true;
      const prior = dialogs.length;
      await evaluate('go("settings"); button("比較試験").click();');
      const panel = 'const panel=document.getElementById("'+(excerptRun?'excerpt':compareRun?'memo-ab':memoRun?'memo':batchRun?'batch':settingsRun?'settings':integrated?'daily':'harbor')+'-trial"); ';
      const title = excerptRun ? '会話の抜粋の比較 F-3' : compareRun ? '記憶活用比較 F-2 AB' : memoRun ? '固定メモ試験 F-2' : batchRun ? '履歴一括整理 F-1' : settingsRun ? '設定機能総合試験 E-4' : integrated ? '日常会話総合試験 D-4' : '通常チャット総合試験 A-5-3';
      const version = excerptRun ? 'F-3' : compareRun ? 'F-2 AB' : memoRun ? 'F-2' : batchRun ? 'F-1' : settingsRun ? 'E-4' : integrated ? 'D-4' : 'A-5-3';
      const count = excerptRun ? 6 : compareRun ? 4 : memoRun || batchRun || settingsRun ? 3 : integrated ? 13 : 10;
      await until(panel + 'return !button("'+title+' を開始",panel).disabled;', 'trial start');
      if (excerptRun || settingsRun || batchRun || memoRun) {
        for (const width of [834,390]) {
          await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:true});
          assert.equal(await evaluate(panel+'const start=button("'+title+' を開始",panel); return start.offsetHeight>0 && panel.scrollWidth<=panel.clientWidth && document.documentElement.scrollWidth<=innerWidth;'),true);
        }
      }
      await evaluate(panel + 'button("'+title+' を開始",panel).click();');
      await until(panel + 'return panel.innerText.includes("処理済み '+count+' / '+count+'") && !button("'+version+' JSONを保存",panel).disabled;', 'trial complete', 800);
      assert.equal(dialogs.length,prior);
      assert.equal(generationRequests.length,count);
      assert.ok(!generationRequests.some(wire=>/翡翠の風見鶏|銀の羅針盤と紫のリボン/.test(wire.data)));
      for (const format of ['Markdown','JSON']) {
        await evaluate(panel + 'button("'+version+' '+format+'を保存",panel).click();');
        await until(panel + 'return panel.innerText.includes("共有画面で端末への保存") && !button("'+version+' JSONを保存",panel).disabled;', 'share '+format,300);
      }
      const read = ext => [...files].find(([name])=>name.includes(version.toLowerCase().replace(' ','-')+'-') && name.endsWith(ext))[1].toString('utf8');
      const report = JSON.parse(read('.json'));
      if (excerptRun) {
        assert.equal(report.completed,6);
        assert.ok(read('.md').includes(read('.json')));
        assert.equal(new Set(report.rooms.map(r=>r.roomId)).size,2);
        for (const [i,t] of report.rooms.flatMap(r=>r.trials).entries()) {
          assert.deepEqual(JSON.parse(generationRequests[i].data).messages,t.request);
          assert.equal(t.nativeEnd,'confirmed');
          assert.equal(t.window.batchOmitted,i<3?23:24);
          assert.equal(t.excerptCost,i<3?0:154);
          assert.equal(t.human.操作権,'未評価');
        }
      } else if (memoRun) {
        assert.equal(report.completed,count);
        assert.ok(read('.md').includes(read('.json')));
        assert.equal(new Set(report.trials.map(t=>t.roomId)).size,count);
        for (const [i,t] of report.trials.entries()) {
          assert.deepEqual(JSON.parse(generationRequests[i].data).messages,t.request);
          assert.ok(Object.values(t.checks).every(Boolean));
          assert.equal(t.nativeEnd,'confirmed');
          assert.ok(t.saved.accepted && t.window.batchOmitted>=3);
          assert.equal(t.original.version,'D-2.1');
          assert.equal(t.request[0].content,report.trials[0].request[0].content);
          if (compareRun) {
            assert.equal(t.window.withReserve,[4623,4612,4646,4655][i]);
            assert.equal(t.request.length,37);
            assert.equal(t.method,i<2?'A':'B');
            assert.equal(t.question,2+i%2);
          }
          assert.doesNotMatch(JSON.stringify(t.request.slice(1,compareRun?-2:undefined)),/石垣|封筒|油紙/);
        }
        console.log(report.trials.map(t=>t.window));
      } else if (batchRun) {
        assert.equal(report.completed,3);
        assert.equal(report.reference,null);
        assert.ok(read('.md').includes(read('.json')));
        for(const [i,t] of report.trials.entries()){
          assert.deepEqual(JSON.parse(generationRequests[i].data).messages,t.request);
          assert.ok(t.saved.accepted && t.checks.retainedHistory && t.checks.seedIntact && t.checks.fixedAndCast);
          assert.ok(t.window.batchOmitted>0 && !t.window.extraOmitted);
          assert.equal(t.window.firstRetainedTurn,report.trials[0].window.firstRetainedTurn);
          assert.equal(t.nativeEnd,'confirmed');
          if(i) assert.ok(t.window.prefix.commonWholeMessages>1);
        }
        console.log(report.trials.map(t=>t.window));
      } else if (settingsRun) {
        assert.equal(await evaluate(panel+'panel.querySelector("details").open=true;return panel.scrollWidth<=panel.clientWidth && document.documentElement.scrollWidth<=innerWidth;'),true);
        assert.equal(report.completed,3);
        assert.equal(report.accepted,3);
        assert.ok(read('.md').includes(read('.json')));
        for (const stage of [report.minimal,report.standard]) {
          assert.ok(Object.values(stage.registrationChecks).every(Boolean));
          assert.equal(stage.snapshot.episode,null);
        }
        const turns = [...report.minimal.trials,...report.standard.trials];
        for (const [i,t] of turns.entries()) {
          assert.deepEqual(JSON.parse(generationRequests[i].data).messages,t.request);
          assert.ok(Object.values(t.checks).every(Boolean) && t.speakerMatch && t.saved.accepted && t.autoAccepted);
          assert.equal(t.original.version,'D-2.1');
          assert.doesNotMatch(JSON.stringify(t.request),/灯台の物語|冬🌙|春🌸/);
        }
        assert.deepEqual(turns.map(t=>t.speech[0].speaker),['律','澪','岳']);
        assert.equal(turns[2].request[2].content,turns[1].final);
        assert.match(turns[1].request[0].content,/時計塔の修復/);
        assert.ok(turns[2].colorMention);
      } else {
        if (integrated) {
          assert.equal(report.completed,13);
          assert.equal(report.conversation.metrics.auto.total,5);
          assert.equal(report.history.savedMessages,87);
          assert.ok(report.history.allSaved);
          assert.equal(report.history.trials.length,3);
          assert.equal(report.history.synthetic.messages.length,81);
          for (const [i,t] of report.history.trials.entries()) {
            assert.deepEqual(JSON.parse(generationRequests[10+i].data).messages,t.request);
            assert.equal(t.checks.omittedTurns>0,i>0);
            assert.ok(t.checks.budgetOK && t.checks.fullBasis && t.checks.seedIntact && t.checks.retainedHistory &&
              t.checks.latestInput && t.checks.fixedAndCast && t.checks.thoughtExcluded);
            assert.equal(t.original.version,'D-2.1');
          }
          assert.ok(read('.md').includes(read('.json')));
        }
        const result = integrated ? {settings:report.settings,accepted:report.conversation.metrics.accepted,
          trials:report.conversation.trials.map(t=>({...t,evaluation:t.reevaluation}))} : report;
        assert.equal(result.trials.length,10);
        assert.equal(result.trials[5].autoAccepted,true);
        assert.equal(result.accepted,9);
        assert.equal(result.settings.stopVersion,'D-2.1');
        assert.ok(result.trials.every(t=>t.evaluation.version==='D-2.1' && t.stop.version==='D-2.1'));
        assert.ok(result.trials[0].suspect && result.trials[0].fallback);
        assert.ok(result.trials[2].requiredSpeaker===false && result.trials[2].fallback);
        assert.ok(result.trials[4].continuedAfterQuestion && result.trials[4].fallback);
        assert.ok(result.trials[6].autoAccepted && !result.trials[6].suspect);
        assert.equal(result.trials[8].final,'凪「出発してもよろしいでしょうか。」');
        assert.ok(result.trials[8].waiting && result.trials[8].directionObeyed);
        assert.ok(result.trials[9].fallback && !result.trials[9].autoAccepted);
        assert.ok(result.trials[7].omitted && !result.trials[7].final);
        assert.deepEqual(result.trials[8].missingReplies,[8]);
        assert.ok(result.trials.every((row,index)=>row.saved.accepted===(index!==7) && row.automatic===(index>=5) &&
          (![1,3,5].includes(index) || row.final.includes('霧ですね')) && row.ttftMs!==null));
      }
      await evaluate('Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copied=text}}});');
      for (const [caption,ext] of [['Markdown','.md'],['JSON','.json']]) {
        const value = await evaluate(panel+'button("'+caption+'をコピー",panel).click(); return window.copied;');
        assert.equal(value,read(ext));
      }
      assert.match(await evaluate(panel+'button("試験結果の要約をコピー",panel).click(); return window.copied;'),excerptRun ? /処理済み 6 \/ 6/ : compareRun ? /処理済み 4 \/ 4/ : memoRun || batchRun || settingsRun ? /処理済み 3 \/ 3/ : /履歴除外 1/);
      await evaluate(panel+'navigator.clipboard.writeText=async()=>{throw Error()}; document.execCommand=()=>false; button("JSONをコピー",panel).click();');
      await until(panel+'return panel.innerText.includes("コピー失敗");','clipboard fallback');
      assert.equal(await evaluate(panel+'return panel.querySelector("textarea").value;'),read('.json'));
      assert.match(read('.md'),excerptRun || memoRun || batchRun ? /青い封筒/ : settingsRun ? /紺色の箱/ : /翡翠の風見鶏/);
      console.log(version+' one tap, '+count+' turns, P2, adoption, SQLite, Markdown, JSON and clipboard verified.');
    } else if (harbor) {
      enableGeneration = true;
      acceptDialog = true;
      await evaluate('button("ルーム一覧",screen("home")).click();');
      await until('return !document.getElementById("rooms").hidden;', 'room catalog');
      await evaluate('button("港の会話を作成（A-5-3）",document.getElementById("rooms")).click();');
      await until('return screen("chat").querySelector("h2")?.textContent === "港の会話 A-5-3";', 'harbor creation');
      assert.equal(await evaluate('return field("心の声の送信",screen("chat")).value;'),'P2');
      await evaluate('const c=screen("chat"); choose("入力モード","心理",c); input("メッセージ入力","秘密の銀河鉄道",c); button("送信",c).click();');
      await until('return screen("chat").querySelector(".chat-message:last-child")?.innerText.includes("風も強いよ。");', 'harbor auto adoption');
      assert.equal(generationRequests.length,1);
      assert.ok(!generationRequests[0].data.includes('秘密の銀河鉄道'));
      assert.match(generationRequests[0].data,/凪「おはよう。」/);
      const reply = await evaluate('return screen("chat").querySelector(".chat-message:last-child").innerText;');
      assert.match(reply,/藍さん、霧ですね。/);
      assert.doesNotMatch(reply,/私が決めます/);
      console.log('A-5-3 harbor room, P2, user stop, correction, speaker recovery and auto adoption verified.');
      if (daily) {
        const ui = 'const c=screen("chat"), auto=field("警告のない候補を自動採用",c), prompt=field("自然文プロンプト",c); ';
        const settled = () => until(ui+'return !auto.disabled && !prompt.disabled;', 'daily preferences not ready');
        const send = text => evaluate(ui+'choose("入力モード","台詞",c); input("メッセージ入力",'+JSON.stringify(text)+',c); button("送信",c).click();');
        const reload = async () => {
          await evaluate('button("ホームへ戻る",screen("chat")).click();');
          await call('Network.emulateNetworkConditions', { offline:false, latency:0, downloadThroughput:-1, uploadThroughput:-1 });
          const nav = await call('Page.navigate', { url:loopbackOrigin+'/' });
          await until('return location.origin !== "null" && document.readyState === "complete";', 'daily page reload');
          await call('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:0, uploadThroughput:0 });
          await call('Page.setDocumentContent', { frameId:nav.frameId, html:html.replace('</head>',inject+'</head>') });
          await until('return screen("home")?.innerText.includes("保存済み");', 'daily SQLite reopen');
          await evaluate('button("前回のルームから再開",screen("home")).click();');
          await until('return screen("chat").querySelector("h2")?.textContent === "港の会話 A-5-3";', 'daily resume');
          await settled();
        };
        await settled();
        const prior=dialogs.length;
        assert.ok(await evaluate(ui+'return auto.checked && prompt.value==="A-2-4.3";'));
        await evaluate(ui+'group("チャットメニュー",c).open=true; group("生成の詳細設定",c).open=true; choose("出力形式","人物番号",c);');
        assert.equal(await evaluate(ui+'return prompt.getBoundingClientRect().height;'),0);
        assert.ok(await evaluate(ui+'choose("出力形式","自然文",c); return prompt.getBoundingClientRect().height > 0;'));
        await evaluate(ui+'choose("自然文プロンプト","A-2-4.1",c);');
        await settled();
        await reload();
        assert.ok(await evaluate(ui+'return auto.checked && prompt.value==="A-2-4.1" && field("心の声の送信",c).value==="P2" && !field("Layla本体でローカル推論を選択しました",c).checked;'));
        await send('地図はどこ？');
        await until(ui+'return c.querySelectorAll(".chat-message").length===4;', 'daily auto after restart');
        assert.deepEqual(dialogs.slice(prior).map(m=>m.includes('ローカルモデル')),[true]);
        assert.match(JSON.parse(generationRequests[1].data).messages[0].content,/必要な人の台詞だけ/);
        assert.ok(!generationRequests[1].data.includes('秘密の銀河鉄道'));
        await settled();
        await evaluate(ui+'choose("自然文プロンプト","A-2-4.2",c);');
        await send('二人とも、ありがとう。');
        await until(ui+'return c.querySelectorAll(".chat-message").length===6;', 'daily consecutive auto');
        assert.match(JSON.parse(generationRequests[2].data).messages[0].content,/同じ行/);
        await settled();
        await evaluate(ui+'choose("自然文プロンプト","A-2-4.3",c);');
        await send('まだ決めていません。');
        await until(ui+'return c.querySelector(".candidate-review .review-notice")?.textContent.includes("代筆");', 'warning did not block auto adoption');
        assert.match(JSON.parse(generationRequests[3].data).messages[0].content,/凪「おはよう。」/);
        assert.equal(await evaluate(ui+'return c.querySelectorAll(".chat-message").length;'),7);
        await evaluate(ui+'button("候補を破棄",c.querySelector(".chat-generation")).click();');
        await until(ui+'return !c.querySelector(".candidate-review");', 'daily discard');
        await send('少し待とう。');
        await until(ui+'return c.querySelector(".candidate-review .review-notice")?.textContent.includes("採用できません");', 'control violation not blocked');
        assert.equal(await evaluate(ui+'return c.querySelectorAll(".chat-message").length;'),8);
        await evaluate(ui+'button("候補を破棄",c.querySelector(".chat-generation")).click();');
        await until(ui+'return !c.querySelector(".candidate-review");', 'daily discard blocked');
        await settled();
        await evaluate(ui+'auto.click();');
        await settled();
        assert.equal(dialogs.length,prior+1);
        await reload();
        assert.ok(await evaluate(ui+'return !auto.checked && prompt.value==="A-2-4.3";'));
        await send('海斗さんは？');
        await until(ui+'return !!c.querySelector(".candidate-review .accept-reply:not([disabled])");', 'daily manual after restart');
        assert.equal(dialogs.length,prior+2);
        assert.equal(generationRequests.length,6);
        if (process.argv.includes('--memo-ui')) {
          const d='const d=document.querySelector("dialog.memo-dialog[open]"); ';
          await evaluate(ui+'for (const menu of c.querySelectorAll(".chat-message-menu")) menu.open=true;');
          await until(ui+'return !!button("記憶に追加",c.querySelectorAll(".chat-message")[2]);','public source');
          assert.ok(await evaluate(ui+'return !button("記憶に追加",c.querySelector(".chat-message"));'));
          await evaluate(ui+'button("記憶に追加",c.querySelectorAll(".chat-message")[2]).click();');
          await evaluate(d+'input("本文","藍は青い封筒を預かった。",d); choose("種類","預かり物",d);button("未確認で保存",d).click();');
          await until(d+'return !!button("編集・確認",d);','draft');
          await evaluate(d+'button("編集・確認",d).click();button("確認して保存",d).click();');
          await until(d+'return !!button("編集",d);','confirmed');
          await evaluate(d+'button("編集",d).click();input("本文","海".repeat(900),d);button("確認して保存",d).click();');
          assert.equal(await evaluate(d+'return field("編集の理由",d).value;'),'correction');
          await until(d+'return d.innerText.includes("/ 800 です");','memo budget');
          await evaluate(d+'input("本文","藍は白い封筒を預かった。",d);button("確認して保存",d).click();');
          await until(d+'return !!button("撤回",d) && d.innerText.includes("白い封筒");','replace');
          await evaluate(d+'button("閉じる",d).click();');
          await reload();
          await evaluate(ui+'group("チャットメニュー",c).open=true; button("固定メモ",c).click();');
          assert.ok(await evaluate(d+'return d.innerText.includes("白い封筒") && !d.innerText.includes("秘密の銀河鉄道") && d.scrollWidth<=d.clientWidth;'));
          await evaluate(d+'button("撤回",d).click();');
          await until(d+'return !button("撤回",d) && d.innerText.includes("0 / 800");','withdraw');
          await evaluate(d+'button("メモを登録",d).click();input("本文","港の時計は正午。",d);button("確認して保存",d).click();');
          await until(d+'return !!button("編集",d);','manual memo');
          await evaluate(d+'button("閉じる",d).click();');
          assert.equal(generationRequests.length,6);
          await evaluate(ui+'c.querySelector(".candidate-review .accept-reply").click();');
          await until(ui+'return !c.querySelector(".candidate-review");',"candidate adopted");
          await evaluate(ui+'button("最新の会話へ",c).click();');
          await until(ui+'return c.querySelectorAll(".chat-message").length===10;','adopt before withdrawal');
          const last=ui+'const tail=c.querySelector(".chat-message:last-child"); ';
          await evaluate(last+'tail.querySelector(".chat-message-menu").open=true;');
          await until(last+'return !!button("取り消して作り直す",tail) && !button("取り消すだけ",tail).disabled;','withdraw controls');
          await evaluate(last+'button("取り消して作り直す",tail).click();');
          await until(ui+'return c.querySelectorAll(".chat-message").length===9 && !!c.querySelector(".candidate-review .accept-reply:not([disabled])");','withdraw then regenerate');
          assert.equal(generationRequests.length,7);
          assert.ok(await evaluate(ui+'return c.textContent.includes("採用後に取り消し");'));
          console.log('F-3 withdrawal, regeneration and archive verified.');
          console.log('F-2 memo UI, source exclusion, draft, confirmation, budget, correction, SQLite reload and withdrawal verified.');
        }
        console.log('D-1: SQLite restart twice, both adoption modes, three prompts, no repeat policy dialogs, warning and hard rejection verified.');
      }
    } else if (roleplay) {
      await exerciseRoleplay();
      const requests = JSON.stringify(generationRequests.map(({ cmd, data }) => ({ cmd, data })));
      if (process.env.TNV_RECORD_BASELINE) await writeFile(process.env.TNV_RECORD_BASELINE, requests);
      else {
        if (process.env.TNV_COMPARE_BASELINE) {
          assert.equal(requests, await readFile(process.env.TNV_COMPARE_BASELINE, 'utf8'), 'ordinary chat payload changed');
          console.log('All five ordinary bridge payloads match baseline.');
        }
        await exerciseComparison();
      }
    }
    if (chats && process.env.TNV_CHAT_MOCK_HTML) await exerciseMock();
    if (scenarios) console.log('World → scenario → cast → episode → room save/retry → home resume verified in Chromium.');
    if (chats) console.log('Chat display modes, input, IME, draft restore, save retry and no real inference verified at 390/620/834/1194px.');
    console.log('Character catalog, edit/discard warning, failure and retry, sorting, search, image resize, AU, import, theme and responsive layout verified in Chromium.');
  }
} finally {
  ws?.close();
  testServer?.close();
  sqlite?.close();
  browser.kill();
  await exited;
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
