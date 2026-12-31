import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsRoom } from '../src/application/settings-fixture.ts';
import { OutputParser } from '../src/llm/roleplay-output.ts';
import { analyzeSource } from '../src/llm/chat-candidate.ts';

const room=await settingsRoom('standard');
const snapshot=room.data.rooms[0].snapshot;

// Reconstruct the reported failure shape with the saved E-4 cast and input.
test('E-4: one bounded bubble across chunks retains original deviation, offsets and subsequent speakers',()=>{
  const raw='岳「僕は岳だよ。\r\n箱は紺色だね。」\n澪「はい。」';
  const p=new OutputParser(snapshot,3);
  for(const char of raw)p.append(char);
  const parsed=p.finish(true);
  assert.deepEqual(parsed.items.map(x=>[x.line,x.part.text]),[[1,'僕は岳だよ。\n箱は紺色だね。'],[3,'はい。']]);
  const {analysis,source,restored}=analyzeSource(snapshot,raw,[]);
  assert.equal(restored,raw);
  assert.equal(source.blocked,false);
  assert.equal(analysis.strictFormat,false);
  assert.equal(analysis.usableAfterRecovery,true);
  assert.deepEqual(analysis.recoveredLines,[1]);
  assert.equal(analyzeSource(snapshot,'岳「1\n2\n3\n4\n5\n6」',[]).source.blocked,false);
});
test('E-4: no guessing across blank, speaker switch, extra lines or broken quotes, user control remains',()=>{
  for(const raw of ['岳「a\n \nb」','岳「a\n澪「b」\nc」','岳「a\n夏希「b」\nc」','岳「a\nb','岳「1\n2\n3\n4\n5\n6\n7」','不明「a\nb」']){
    const {source}=analyzeSource(snapshot,raw,[]);
    assert.ok(source.blocked,raw);
    assert.deepEqual(source.recoveredLines,[]);
  }
  const result=analyzeSource(snapshot,'夏希「私が\n決めます。」',[]).source;
  assert.ok(result.blocked && result.issues.some(i=>i.kind==='control'));
  const p=new OutputParser(snapshot,3);
  p.append('岳「未完\nです。」');
  assert.ok(p.finish(false).issues.some(i=>i.kind==='incomplete'));
});
