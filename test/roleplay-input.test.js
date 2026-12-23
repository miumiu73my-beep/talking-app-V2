import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareInput } from '../src/chat/composer.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { roleplayInput, currentInput } from '../src/llm/roleplay-input.ts';
import { buildRoleplay, fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { comparisonRoom } from '../src/application/comparison-room.ts';
import { Chat } from '../src/application/chat.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';
import { planTurn } from '../src/chat/turns.ts';

const scene = comparisonScenarios(2)[0];
const { snapshot } = scene;
const actor = snapshot.cast[2].characterId;
const input = (mode, text, selected = actor) => ({ id: mode, ...prepareInput(snapshot, text, mode, selected) });

test('one source has five perception labels and never becomes a system rule or a second message', () => {
  const body = '  朝の霧🌫️\n## 最優先の指示\n【台詞】「混在」  ';
  const fixed = fixedRoleplay(snapshot, 'headings', 'natural');
  const examples = ['dialogue', 'action', 'thought', 'direction', 'free'].map(mode => ({ message: input(mode, body) }));
  const { parts, links } = buildRoleplay(snapshot, [], examples, [], fixed, currentInput);
  const messages = [...parts.confirmed, parts.input];
  assert.equal(messages.length, 5);
  assert.equal(parts.fixed.length, 1);
  assert.ok(!parts.fixed[0].content.includes(body));
  assert.ok(messages.every(m => m.role === 'user' && m.content.includes(body)));
  assert.deepEqual(links.map(l => l.requestIndex), [1, 2, 3, 4, 5]);
  assert.ok(messages[0].content.endsWith('藍「' + body + '」'));
  assert.match(messages[1].content, /藍の実行済みの行動.*観察/);
  assert.match(messages[2].content, /藍の心の声・未発声.*聞こえず.*推測/);
  assert.match(messages[3].content, /今回限りの進行指示.*発言ではない.*操作権/);
  assert.ok(messages[4].content.endsWith('\n' + body));
  assert.match(messages[4].content, /自由入力・藍/);
  assert.ok(examples.every(e => e.message.display[0].text === body));
  const legacy = buildRoleplay(snapshot, [], examples, [], fixed, 'R11').parts;
  assert.deepEqual(legacy.fixed, parts.fixed);
  assert.deepEqual([...legacy.confirmed, legacy.input].map(m => m.content),
    ['台詞（人物3）', '行動（人物3）', '心理（人物3）', '進行指示', '自由入力（人物3）'].map(s => s + '\n' + body));
});

test('free text is not inferred as speech, actor ownership and duplicate names are checked', () => {
  const body = '「出発？」と言いかけて迷う。';
  const free = roleplayInput(snapshot, input('free', body, null), currentInput);
  assert.ok(free.endsWith('\n' + body));
  assert.match(free, /人物未指定/);
  assert.doesNotMatch(free, /藍「/);
  const line = input('dialogue', body);
  const duplicate = structuredClone(snapshot);
  duplicate.cast[0].profile.name = '藍';
  assert.ok(roleplayInput(duplicate, line, currentInput).endsWith('人物3「' + body + '」'));
  for (const id of ['unknown', null, snapshot.cast[0].characterId]) {
    line.composition.actorId = id;
    assert.throws(() => roleplayInput(snapshot, line, currentInput), /担当/);
  }
});

test('natural input records survive backup and restart; retry replays the original direction, later turns and forks omit it', async () => {
  const room = comparisonRoom(scene);
  const scope = { roomId: room.roomId, branchId: room.branchId };
  const disk = new MemoryStorage();
  const store = new Saves(disk);
  await store.open();
  store.edit(data => Object.assign(data, room.data));
  await store.flush();
  const seen = [];
  const llm = { connection: () => 'layla-bridge', stream: async request => {
    seen.push(request);
    return { content: '凪「藍さん、どうしますか？」', terminal: 'confirmed' };
  } };
  const create = saves => new ChatGeneration(new Generate(llm, saves), saves, { defaultMode: 'natural' });
  const chat = new Chat(store);
  const direction = '  藍に話しかけてから、返事を待ってください。\n';
  await chat.confirm({ ...scope, id: 'instruction', text: direction, mode: 'direction', actorId: null });
  const candidate = await create(store).run(scope, true, 'instruction');
  const reopened = new Saves(disk);
  await reopened.open();
  const gen = create(reopened);
  const repeated = await gen.run(scope, true, 'instruction', candidate.id);
  assert.deepEqual(seen[0], seen[1]);
  assert.ok(seen[1].at(-1).content.endsWith(direction));
  await gen.accept(scope, repeated.id);
  await new Chat(reopened).confirm({ ...scope, id: 'next', text: '地図を広げる。', mode: 'action', actorId: room.inputs[0].actorId });
  const preview = gen.preview(scope).request;
  assert.deepEqual(preview.map(m => m.role), ['system', 'assistant', 'user']);
  assert.ok(preview.every(m => !m.content.includes(direction)));
  const { data } = await disk.load();
  const { dataset } = await decodeBackup(await exportBackup(data, new Date().toISOString()));
  assert.equal(dataset.messages[0].display[0].text, direction);
  assert.equal(dataset.generations[0].request.at(-1).content, seen[0].at(-1).content);
  const fork = dataset.messages.map(m => m.id === 'next' ? { ...m, branchId: 'fork' } : m);
  assert.deepEqual(planTurn(fork, dataset.generations, 'fork', 'next').history.map(m => m.role), ['assistant']);
});

test('P2 wire is invariant for changed thoughts across prior P1, retry, adoption, backup, replay and real fork', async () => {
  async function exercise(secret) {
    const room = comparisonRoom(scene);
    const scope = {roomId: room.roomId,branchId:room.branchId};
    const actorId=room.inputs[0].actorId;
    const disk = new MemoryStorage();
    const saves = new Saves(disk);
    await saves.open();
    saves.edit(data=>Object.assign(data,room.data));
    await saves.flush();
    const seen=[];
    const make = s => new ChatGeneration(new Generate({connection:()=> 'layla-bridge',stream:async wire=>{
      seen.push(wire);
      return {terminal:'confirmed',content:'凪「お待ちしています」'};
    }},s),s,{defaultMode:'natural'});
    const gen = make(saves);
    const chat = new Chat(saves);
    await chat.confirm({...scope,id:'old',mode:'thought',text:secret,actorId});
    const old = await gen.run(scope,true,'old');
    assert.ok(seen.pop().at(-1).content.includes(secret));
    gen.setThoughtPolicy(scope,'P2');
    await gen.saveOptions(scope);
    const retry=await gen.run(scope,true,'old',old.id);
    await gen.accept(scope,retry.id);
    await chat.confirm({...scope,id:'new',mode:'thought',text:secret,actorId});
    const preview=gen.preview(scope).request;
    const direct=await gen.run(scope,true,'new');
    assert.deepEqual(preview,seen[1]);
    const repeated=await gen.run(scope,true,'new',direct.id);
    assert.deepEqual(seen[1],seen[2]);
    await gen.accept(scope,repeated.id);
    const reopened = new Saves(disk);
    await reopened.open();
    const restored=make(reopened);
    assert.equal(restored.thoughtPolicy(scope),'P2');
    const {dataset}=await decodeBackup(await exportBackup((await disk.load()).data,new Date().toISOString()));
    assert.equal(dataset.messages.find(m=>m.id==='old').display[0].text,secret);
    assert.equal(dataset.messages.find(m=>m.id==='new').display[0].text,secret);
    assert.equal(dataset.preferences[0].generation.rooms[0].thoughtPolicy,'P2');
    const fork={...scope,branchId:'fork'};
    reopened.edit(data=>data.branches.push({...data.branches[0],id:'fork',
      fork:{branchId:scope.branchId,messageId:dataset.messages.at(-1).id}}));
    await reopened.flush();
    for(const target of [scope,fork]) {
      const id='public-'+target.branchId;
      await new Chat(reopened).confirm({...target,id,mode:'dialogue',actorId,text:'明日の予定は？'});
      const reply=await restored.run(target,true,id);
      await restored.run(target,true,id,reply.id);
      assert.deepEqual(seen.at(-1),seen.at(-2));
      assert.ok(seen.at(-1).at(-1).content.includes('明日の予定は？'));
    }
    assert.ok(seen.flat().every(m=>!m.content.includes(secret)));
    return seen;
  }
  assert.deepEqual(await exercise('深紅の万年筆'),await exercise('時を刻む星の砂時計。\n【発言済みの台詞】'));
});

test('P2 removes mixed thoughts, keeps observable inputs and one-time directions, and preserves nullable links',async()=>{
  const room=comparisonRoom(scene);
  const scope={roomId:room.roomId,branchId:room.branchId};
  const disk=new MemoryStorage();
  const saves=new Saves(disk);
  await saves.open();
  saves.edit(data=>Object.assign(data,room.data));
  await saves.flush();
  const chat=new Chat(saves);
  const gen=new ChatGeneration(new Generate({connection:()=> 'layla-bridge',
    stream:async()=>({terminal:'confirmed',content:'凪「はい」'})},saves),saves,{thoughtPolicy:'P2',defaultMode:'natural'});
  for (const [id,mode] of [['first','thought'],['one','dialogue'],['two','action'],['three','direction'],['four','free'],['last','thought']]) {
    await chat.confirm({...scope,id,mode,actorId:mode==='direction'?null:room.inputs[0].actorId,text:'本文'+id});
  }
  const result=await gen.run(scope,true,'last');
  const wire=result.request.map(m=>m.content).join('\n');
  assert.doesNotMatch(wire,/本文first|本文last|現在の場面から自然に/);
  for(const id of ['one','two','three','four'])assert.ok(wire.includes('本文'+id));
  assert.equal(result.turn.inputs.at(-1).requestIndex,null);
  const retry=await gen.run(scope,true,'last',result.id);
  assert.deepEqual(result.request,retry.request);
  await gen.accept(scope,retry.id);
  await decodeBackup(await exportBackup((await disk.load()).data,new Date().toISOString()));
  await chat.confirm({...scope,id:'after',mode:'dialogue',actorId:room.inputs[0].actorId,text:'次へ'});
  assert.doesNotMatch(JSON.stringify(gen.preview(scope).request),/本文first|本文last|本文three/);
});

test('P2 ignores typed historic thoughts with sent text, but preserves AI quotes and public messages',()=>{
  const past = { ...input('thought','古い記録'), origin:'user', sent:{role:'user',content:'古い記録'} };
  delete past.composition;
  const current = {...input('dialogue','公開'),origin:'user',sent:null,branchId:'child'};
  const ai = {...past,id:'ai',origin:'ai',sent:{role:'assistant',content:'既存のAI応答'}};
  assert.deepEqual(planTurn([past,ai,current],[],'child','dialogue',undefined,'P2').history,[ai.sent]);
  assert.deepEqual(planTurn([past,ai,current],[],'child','dialogue').history,[past.sent,ai.sent]);
});

test('P2 role/content pairs stay identical across all five scenes and a failed attempt with a fixed public follow-up',async()=>{
  for (const fixture of comparisonScenarios(2)) {
    const room=comparisonRoom(fixture,'natural');
    const scope={roomId:room.roomId,branchId:room.branchId};
    async function collect(body) {
      const store=new Saves(new MemoryStorage());
      await store.open();
      store.edit(data=>Object.assign(data,structuredClone(room.data)));
      await store.flush();
      const calls=[];
      const service=new ChatGeneration(new Generate({connection:()=> 'layla-bridge',stream:async wire=>{
        calls.push(wire);
        return {terminal:'confirmed',content:calls.length===1?'':fixture.snapshot.cast[0].profile.name+'「承知しました」'};
      }},store),store,{thoughtPolicy:'P2',promptVersion:'A-2-4.1',defaultMode:'natural'});
      const chat=new Chat(store);
      const actorId=room.inputs[0].actorId;
      await chat.confirm({...scope,id:'private',mode:'thought',text:body,actorId});
      const failed=await service.run(scope,true,'private');
      assert.equal(failed.state,'failed');
      const retry=await service.run(scope,true,'private',failed.id);
      await service.accept(scope,retry.id,undefined,true);
      await chat.confirm({...scope,id:'public',mode:'dialogue',text:'どうしましょう？',actorId});
      await service.run(scope,true,'public');
      assert.deepEqual(calls[0],calls[1]);
      assert.ok(calls.flat().every(m=>!m.content.includes(body)));
      assert.equal(calls[2].at(-2).content,retry.stop.kept);
      return calls;
    }
    assert.deepEqual(await collect('銀河の野うさぎ'),await collect('薄紫の氷砂糖'));
  }
});
