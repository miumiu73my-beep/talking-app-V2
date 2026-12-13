import { Rooms } from '../src/application/rooms.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openLaylaSession } from '../src/adapters/layla-services.ts';
import { DataTransfer } from '../src/application/data-transfer.ts';
import { DiagnosticSession } from '../src/application/diagnostic-session.ts';
import { Generate } from '../src/application/generate.ts';
import { createMetrics } from '../src/application/diagnostic-metrics.ts';
import { measureStorage } from '../src/application/measured-storage.ts';
import { Saves } from '../src/application/saves.ts';

const bridgeWindow = new EventTarget();

function simulatedHost(t) {
  const db = new DatabaseSync(':memory:');
  const commands = [];
  const host = bridgeWindow;
  const files = [];
  const dispatch = (id, event, data) => host.dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({ id, event, data }),
  }));
  host.ReactNativeWebView = {
    postMessage(raw) {
      const command = JSON.parse(raw);
      commands.push(command);
      const { id, cmd, data } = command;
      queueMicrotask(() => {
        if (cmd === 'execute_sql') {
          const statement = db.prepare(data.query);
          const reading = /^SELECT|^PRAGMA user_version$/.test(data.query);
          const rows = reading ? statement.all(...data.params) : [];
          const result = reading ? { changes: 0, lastInsertRowid: 0 } : statement.run(...data.params);
          dispatch(id, 'on_execute_sql_response', { rows, rowsAffected: result.changes, insertId: result.lastInsertRowid });
        } else if (cmd === 'get_execution_context') {
          dispatch(id, 'on_get_execution_context_response', { app_version: '7.8.1' });
        } else if (cmd === 'send_message_v2') {
          dispatch(id, 'on_message', { delta: '<think>推論本文</think>' });
          dispatch(id, 'on_message', { delta: '桜🌸' });
          dispatch(id, 'on_message_end', {});
        } else if (cmd === 'save_file') {
          files.push(data);
          dispatch(id, 'on_save_file_response', { success: true, filename: data.filename });
        } else {
          dispatch(id, 'on_error', { message: 'Unexpected command' });
        }
      });
    },
  };
  globalThis.window = host;
  t.after(() => {
    delete globalThis.window;
    db.close();
  });
  return { commands, files };
}

test('real SDK with simulated bridge: local SQLite → legacy preview → stream → backup → restore → reload', { timeout: 8000 }, async t => {
  const host = simulatedHost(t);
  const services = openLaylaSession();
  const { log, report } = createMetrics();
  const saves = new Saves(measureStorage(services.storage, entry => log.record(entry)));
  const session = new DiagnosticSession(saves, new Generate(services.llm, saves, { report }), log, services.exportText);
  const transfer = new DataTransfer(saves);
  await session.open();
  assert.equal(session.state().connection, 'layla-bridge');
  await assert.rejects(session.run('flower', false), /確認/);
  const original = JSON.stringify({
    schema: 'layla-talking-story-backup', version: 1, title: '雨🌦', body: '移行する文章🏠',
    pendingCandidate: { text: '候補🌕', user: '流れ' }, turns: [], prefs: { temperature: 1.3 },
  });
  assert.equal((await transfer.preview(original, true)).ready, true);
  await transfer.apply();
  const rooms = new Rooms(saves);
  assert.equal(rooms.list()[0].name, '雨🌦');
  const firstBackup = await transfer.backup();
  assert.equal(await session.run('flower', true), 'completed');
  assert.equal(rooms.list().length, 1);
  const sent = JSON.parse(host.commands.find(command => command.cmd === 'send_message_v2').data);
  assert.deepEqual(Object.keys(sent).sort(), ['messages', 'model', 'stream']);
  assert.equal(sent.messages[1].content, '桜の風景を日本語で一文だけ描写してください。🌸');
  assert.equal(saves.snapshot().generations.at(-1).raw, '桜🌸');
  assert.equal(saves.snapshot().messages.length, 1);
  const metrics = JSON.parse(session.file('json').content);
  assert.equal(metrics.summary.completed, 1);
  assert.equal(metrics.rows.find(row => row.kind === 'generation').exactInputTokens, null);
  assert.doesNotMatch(session.file('txt').content, /移行する文章|桜🌸|推論本文/);
  await session.share(session.file('txt'));
  assert.equal(host.files.length, 1);
  assert.match(Buffer.from(host.files[0].content_base64, 'base64').toString('utf8'), /取得/);
  assert.equal((await transfer.preview(firstBackup.content, false)).ready, true);
  await transfer.apply();
  const reloaded = new Saves(services.storage);
  await reloaded.open();
  assert.equal(reloaded.snapshot().generations.length, 1);
  assert.equal(reloaded.snapshot().generations[0].raw, '候補🌕');
  assert.equal(reloaded.snapshot().legacyImports[0].raw, original);
  assert.equal(reloaded.snapshot().checkpoints[0].reason, 'before-restore');
  const former = await services.storage.load(reloaded.snapshot().checkpoints[0].revision);
  assert.equal(former.data.generations.at(-1).raw, '桜🌸');
});

test('ordinary chat checks local consent and context, then sends only durable inputs through the Layla bridge', { timeout: 8000 }, async t => {
  const { Chat } = await import('../src/application/chat.ts');
  const { ChatGeneration } = await import('../src/application/chat-generation.ts');
  const { story } = await import('./domain-fixture.js');
  const host = simulatedHost(t);
  const services = openLaylaSession();
  const saves = new Saves(services.storage);
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const scope = { roomId: 'room', branchId: 'root' };
  const chat = new Chat(saves);
  const engine = new Generate(services.llm, saves);
  const roleplay = new ChatGeneration(engine, saves);
  await chat.confirm({ ...scope, id: 'unsent', text: '会話🌸' });
  await assert.rejects(roleplay.run(scope, false, 'unsent'), /確認/);
  roleplay.setContextLength(256);
  await assert.rejects(roleplay.run(scope, true, 'unsent'), /文脈予算/);
  roleplay.setContextLength(8192);
  const offer = roleplay.preview(scope);
  const running = roleplay.run(scope, true, 'unsent');
  await assert.rejects(roleplay.run(scope, true, 'unsent'), /生成中/);
  await assert.rejects(new DiagnosticSession(saves, engine, createMetrics().log).run('flower', true), /生成中/);
  assert.equal(saves.roomOptions().length, 2);
  const candidate = await running;
  assert.equal(candidate.turn.dispatch, 'responded');
  const sends = host.commands.filter(command => command.cmd === 'send_message_v2');
  assert.equal(sends.length, 1);
  const sent = JSON.parse(sends[0].data);
  assert.deepEqual(sent.messages, offer.request);
  assert.equal(sent.messages.at(-1).content, '自由入力\n会話🌸');
  assert.deepEqual(Object.keys(sent).sort(), ['messages', 'model', 'stream']);
  const durable = (await services.storage.load()).data;
  assert.equal(durable.messages.at(-1).sent, null);
  assert.equal(durable.generations[0].raw, '桜🌸');
});
