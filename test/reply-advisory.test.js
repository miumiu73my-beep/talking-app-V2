import test from 'node:test';
import assert from 'node:assert/strict';
import { addressees, replyAdvisory } from '../src/llm/reply-advisory.ts';
import { archivedReview } from '../src/application/memo-report.ts';
import { longFixture } from '../src/application/daily-fixture.ts';

test('F-2 archived originals remain separate from advisory findings',()=>{
  const rows=archivedReview();
  assert.ok(rows.every(r=>r.original.questions===0 && r.original.requiredSpeaker===null && !r.original.warning));
  const [a,b,c]=rows.map(r=>r.advisory);
  assert.deepEqual(rows.map(r=>r.advisory.inputPronouns),[['私'],['私'],['私']]);
  assert.deepEqual([a.match,b.match,c.match],[true,false,true]);
  assert.deepEqual([a.proposalQuestions,b.proposalQuestions,c.proposalQuestions],[1,0,1]);
  assert.equal(b.address,'single');
  assert.deepEqual(b.expected,['海斗']);
  assert.ok(c.speakers[1].mismatch && c.enumerationHint && c.departureProposed && c.waitRequested);
  assert.ok(!c.controlViolation);
});
test('vocatives, exclusions and protected dialogue are separately identified',()=>{
  const s=structuredClone(longFixture.snapshot);
  const input=body=>({...longFixture.inputs[0],body});
  const address=body=>addressees(s,input(body))?.kind;
  assert.equal(address('海斗さんだけ、教えて。'),'exclusive');
  assert.equal(address('凪さんだけが答えて。'),'exclusive');
  assert.equal(address('凪さん、海斗さん、教えて。'),'multiple');
  for(const text of ['「凪さん、教えて」だって。','海斗さんのこと、教えて。','海斗さんが、言ったの？','皆さん、教えて。','海斗さん、未知さん、教えて。'])
    assert.equal(address(text),undefined,text);
  const a=replyAdvisory(s,input('凪さん、確認を。'),'凪「『僕は出発しましょうか。』と言ったよ。」');
  assert.ok(!a.speakers[0].mismatch && !a.departureProposed);
  assert.ok(replyAdvisory(s,input('凪さん、確認を。'),'藍「私が行きます。」').controlViolation);
  s.cast[1].profile.name='凪';
  assert.equal(address('凪さん、教えて。'),undefined);
  assert.equal(address('二人とも、教えて。'),undefined);
});
