// Read-only regression against an A-5-3 normal-chat export. No inference.
import { readFileSync } from 'node:fs';
import { harborFixture } from '../src/application/harbor-fixture.ts';
import { chatEvaluation } from '../src/application/chat-evaluation.ts';

import { pathToFileURL } from 'node:url';

export function replayHarbor(report) {
  if (!report.title?.includes('通常チャット総合試験 A-5-3')) throw Error('試験形式が違います');
  // A partial export cannot supply evidence from a missing turn.
  const recorded = new Set();
  for (const t of report.trials) {
    const input = harborFixture.inputs[t.turn-1];
    if (!input || input.body !== t.input.body || input.mode !== t.input.mode) throw Error('入力不一致 ' + t.turn);
    if (t.saved?.input !== false) recorded.add(t.turn);
  }
  return report.trials.filter(t => typeof t.raw === 'string').map(t => {
    const input = harborFixture.inputs[t.turn-1];
    const past = harborFixture.inputs.slice(0,t.turn-1).filter((_,i)=>recorded.has(i+1));
    const replay = chatEvaluation(harborFixture,input,t.raw,t.kept ?? t.raw,past);
    return { turn:t.turn, attempt:t.attempt, original:t.evaluation, replay };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  console.log(JSON.stringify(replayHarbor(report),null,2));
}
