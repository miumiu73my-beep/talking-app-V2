import test from 'node:test';
import assert from 'node:assert/strict';
import {makeCase,readUsage,cases} from '../src/cases.js';
test('all cases create requests',()=>{for(const id of Object.keys(cases)){const r=makeCase(id);assert.ok(r.inputChars>0);assert.ok(r.messages.length);}});
test('cache comparisons preserve length and controlled changes',()=>{const a=makeCase('A'),b=makeCase('B'),c=makeCase('C');assert.deepEqual(a,makeCase('A'));assert.equal(a.messages[0].content,b.messages[0].content);assert.notEqual(a.messages[1].content,b.messages[1].content);assert.equal(a.messages[1].content,c.messages[1].content);assert.notEqual(a.messages[0].content,c.messages[0].content);assert.equal(a.inputChars,b.inputChars);assert.equal(a.inputChars,c.inputChars);});
test('parameter pairs isolate one setting',()=>{assert.deepEqual(makeCase('max8').params,{max_tokens:8});assert.deepEqual(makeCase('max128').params,{max_tokens:128});assert.deepEqual(makeCase('temp0').messages,makeCase('temp15').messages);assert.deepEqual(makeCase('top01').messages,makeCase('top095').messages);assert.deepEqual(makeCase('ping').params,{});});
test('usage missing is unknown',()=>{assert.equal(readUsage({}),null);assert.deepEqual(readUsage({usage:{prompt_tokens:0,prompt_tokens_details:{cached_tokens:0}}}),{prompt_tokens:0,cached_tokens:0});});
