import test from 'node:test';
import assert from 'node:assert/strict';
import { excerptSection,excerptHeading } from '../src/memory/excerpt.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
const snapshot=comparisonScenarios(2).find(s=>s.id==='harbor').snapshot;
const id=name=>snapshot.cast.find(c=>c.profile.name===name).characterId;
const row=(kind,name,text,mode)=>({display:[{kind,speakerId:name?id(name):null,text}],composition:mode?{mode,actorId:name?id(name):null}:null});
const lines=(rows,limit)=>{const s=excerptSection(snapshot,rows.map(r=>[r]),limit);return s?s.replace(excerptHeading+'\n','').split('\n'):[];};
test('誰の行動か分からない文、指すものがない文は残さない',()=>{
  assert.deepEqual(lines([row('narration',null,'静かに頷き、青い封筒を受け取った。')]),[]);
  assert.deepEqual(lines([row('narration',null,'海斗が青い封筒を受け取った。')]),['・海斗が青い封筒を受け取った。']);
  assert.deepEqual(lines([row('dialogue','海斗','それを預かりました。')]),[]);
  assert.deepEqual(lines([row('dialogue','海斗','油紙が棚にありました。これを貸します。')]),['・海斗「油紙が棚にありました。これを貸します。」']);
});
test('原文、話者、引用の境界を保つ。心の声と自由入力のかっこ内は残さない',()=>{
  const text='「必ず戻る。待っていて。」と書いた手紙を預かりました。';
  assert.deepEqual(lines([row('dialogue','藍',text,'dialogue')]),['・藍「'+text+'」']);
  assert.deepEqual(lines([row('thought','藍','銀の羅針盤を必ず隠すと約束した。','thought')]),[]);
  assert.deepEqual(lines([row('dialogue','藍','石垣沿いの道に決めました。（銀の羅針盤は秘密）','free')]),['・藍（自由入力）石垣沿いの道に決めました。']);
  assert.deepEqual(lines([row('action','藍','青い封筒を鞄にしまった。','action')]),['・藍（行動）青い封筒を鞄にしまった。']);
});
test('上限を守り、同じ内容は新しい方だけ、あいさつと質問で枠を埋めない',()=>{
  assert.deepEqual(lines([row('dialogue','凪','おはようございます。'),row('dialogue','凪','今日は晴れますか。')]),[]);
  const same=[row('dialogue','藍','石垣沿いの道に決めました。'),row('dialogue','藍','石垣沿いの道に決めました。')];
  assert.equal(lines(same).length,1);
  const many=Array.from({length:60},(_,i)=>row('dialogue','藍','第'+(i+1)+'倉庫の鍵を預かりました。'));
  const s=excerptSection(snapshot,many.map(r=>[r]),450);
  assert.ok(Math.ceil(new TextEncoder().encode('\n\n'+s).length/3)<=450);
});
test('入れ子の自由入力と閉じ忘れを除外し、引用内の改行を保持する',()=>{
  for(const aside of ['（合図（白）秘密の箱を預かります。）','(合図(白)秘密の箱を預かります。)','（閉じ忘れ。秘密の箱を預かります。'])
    assert.deepEqual(lines([row('dialogue','藍','明日、灯台で会う約束です。'+aside,'free')]),['・藍（自由入力）明日、灯台で会う約束です。']);
  const text='『明日。\n「秘密を守って。」と約束した。』と書いた手紙を預かります。';
  assert.equal(lines([row('dialogue','藍',text)]).join('\n'),'・藍「'+text+'」');
});
