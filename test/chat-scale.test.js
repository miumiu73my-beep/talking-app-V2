import test from 'node:test';
import assert from 'node:assert/strict';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { meta, story } from './domain-fixture.js';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';

test('recent and older pages stay bounded across rooms with up to 5,200 long messages', async () => {
  const data = story();
  const character = data.characters[0];
  data.assets.push({ ...meta('icon'), mime: 'image/png', bytes: 100, roomId: null, fileName: 'synthetic.png' });
  for (let i = 0; i < 10; i++) {
    data.characters.push({ ...character, id: 'actor-' + i, appearance: { ...character.appearance, iconId: 'icon' } });
    data.casts.push({ ...data.casts[0], id: 'role-' + i, characterId: 'actor-' + i, variantId: null, order: i + 1, control: 'ai-sub' });
  }
  for (const room of data.rooms) room.snapshot = createRoomSnapshot(data, 'story', null);
  const base = data.messages[0];
  const long = '海辺の設定🌊\n'.repeat(300);
  data.messages = Array.from({ length: 5200 }, (_, sequence) => ({
    ...base, id: 'message-' + sequence, sequence,
    display: [{ kind: 'dialogue', speakerId: 'actor-' + sequence % 10, text: sequence % 200 === 0 ? long : '波音' }],
  }));
  let writes = 0;
  const storage = new MemoryStorage();
  const commit = storage.commit.bind(storage);
  storage.commit = async (...args) => { writes++; return commit(...args); };
  const saves = new Saves(storage);
  await saves.open();
  const chat = new Chat(saves);
  const snapshot = saves.snapshot.bind(saves);
  for (const size of [100, 1000, 5200]) {
    saves.edit(draft => Object.assign(draft, { ...data, messages: data.messages.slice(0, size) }));
    await saves.flush();
    const startWrites = writes;
    saves.snapshot = () => { throw new Error('History read should never copy the dataset'); };
    for (let i = 0; i < 15; i++) {
      const { scope } = chat.open('room');
      const newest = chat.page(scope);
      assert.equal(newest.count, size);
      assert.equal(newest.rows.length, 40);
      const previous = chat.page(scope, { before: newest.before });
      assert.equal(previous.rows.at(-1).sequence, size - 41);
      assert.equal(chat.page(scope, { after: previous.after }).rows[0].sequence, size - 40);
      assert.equal(chat.page(chat.open('other-room').scope).count, 0);
    }
    assert.equal(chat.focus(chat.open('room').scope, 0).rows[0].display[0].text, long);
    assert.equal(writes, startWrites);
    saves.snapshot = snapshot;
  }
});
