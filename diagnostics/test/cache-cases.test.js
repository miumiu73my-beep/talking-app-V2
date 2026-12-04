import test from 'node:test';
import assert from 'node:assert/strict';
import {variants,pair,stats,prefixChars,order,median,summarize} from '../src/cache-cases.js';
test('repeat identical and append preserves whole message prefix',()=>{
 const r=pair('repeat',12,'test');assert.deepEqual(r.baseline,r.changed);
 const a=pair('append',12,'test');assert.deepEqual(a.changed.slice(0,a.baseline.length),a.baseline);assert.equal(a.changed.at(-2).content,'青');
});
test('lore position changes just one field, equal chars, late shares longer prefix',()=>{
 const t=pair('loreTail',12,'test'),h=pair('loreHead',12,'test');assert.deepEqual(t.baseline.slice(0,-1),t.changed.slice(0,-1));assert.deepEqual(h.baseline.slice(1),h.changed.slice(1));assert.equal(stats(t.baseline).inputChars,stats(t.changed).inputChars);assert.equal(stats(h.baseline).inputChars,stats(h.changed).inputChars);assert.equal(stats(t.baseline).inputChars,stats(h.baseline).inputChars);assert.ok(prefixChars(t.baseline,t.changed)>prefixChars(h.baseline,h.changed));
});
test('trim removes oldest pair and adds next pair; summary changes only system',()=>{
 const a=pair('trim',12,'test');assert.deepEqual(a.changed.slice(1,-2),a.baseline.slice(3));assert.equal(a.changed.length,a.baseline.length);
 const s=pair('summary',12,'test');assert.deepEqual(s.baseline.slice(1),s.changed.slice(1));assert.equal(stats(s.baseline).inputChars,stats(s.changed).inputChars);
});
test('each round covers all variants, different early tag separates pairs',()=>{
 for(let i=0;i<5;i++)assert.equal(new Set(order(i)).size,variants.length);
 assert.notDeepEqual(order(0),order(1));assert.notDeepEqual(pair('repeat',12,'one').baseline,pair('repeat',12,'two').baseline);
});
test('median and valid pair filtering',()=>{
 assert.equal(median([4,2,1,3]),2.5);assert.equal(median([]),null);
 const x=(ttftMs,output='青',result='completed')=>({ttftMs,output,result});
 const rows=summarize([{variant:'repeat',baseline:x(1000),changed:x(100)},{variant:'repeat',baseline:x(2000),changed:x(400)},{variant:'repeat',baseline:x(2000,'赤'),changed:x(100)}]);
 assert.equal(rows[0].n,2);assert.equal(rows[0].baselineMs,1500);assert.equal(rows[0].changedMs,250);assert.equal(rows[0].reductionPct,85);assert.equal(rows[1].n,0);
});
