import type { HarborRun } from './comparison-runs.ts';
import type { LlmMessage, ContextUsage } from '../core/domain/conversation.ts';
import { referenceInputs, referencePrefix } from '../diagnostics/memo-wire.ts';
import { addressees } from '../llm/reply-advisory.ts';
import { memoView } from '../memory/fixed.ts';
import { longFixture, privateMarker, seedCount } from './daily-fixture.ts';
import { memoChecks } from './memo-fixture.ts';

export const comparisonCases = [
  {stage:'memoryA',question:2,total:4623},
  {stage:'memoryA',question:3,total:4612},
  {stage:'memoryB',question:2,total:4646},
  {stage:'memoryB',question:3,total:4655},
] as const;

export function isMemoComparison(stage?:string) {
  return stage==='memoryA' || stage==='memoryB';
}

export function comparisonCase(room:HarborRun) {
  return comparisonCases.find(c=>c.stage===room.normal.integration?.stage &&
    longFixture.inputs[c.question-1]!.id===room.inputs[0]?.id);
}

// Only the isolated trial calls this function. Never consult the reference
// transcript, previous responses or the display/search index for a cue.
export function comparisonCue(room:HarborRun) {
  const test=comparisonCase(room);
  const {data,roomId,branchId}=room;
  const snapshot=data.rooms[0]!.snapshot;
  const input=room.inputs[0]!;
  const user=snapshot.cast.find(c=>c.control==='user-only' && c.characterId===input.actorId);
  const address=addressees(snapshot,input);
  if (!test || !user || !address) return null;
  const targets=address.targets.map(t=>'「'+t.profile.name+'」').join('と');
  const lines=['【今回の宛先】答える人は'+targets+(address.targets.length===1?'だけ':'')+'。',
    '発言中の「私」は「'+user.profile.name+'」。'];
  const ids:string[]=[];
  if (test.stage==='memoryB') {
    const view=memoView({roomId,branchId,snapshot,messages:data.messages.slice(0,seedCount),
      attempts:[],branches:data.branches,memories:data.memories});
    const categories:string[]=[];
    if (/選ん|選択|決め|決定/u.test(input.body)) categories.push('選択');
    if (/預か|預け|受け取|受領/u.test(input.body)) categories.push('預かり物');
    const bodies:string[]=[];
    for (const category of categories.slice(0,2)) {
      const found=view.active.filter(m=>m.memo.category===category && m.memo.actorId===input.actorId);
      if (found.length!==1) return null;
      ids.push(found[0]!.id);
      bodies.push(found[0]!.body);
    }
    if (!bodies.length) return null;
    lines.push('確定メモ：'+bodies.join(''));
  }
  return {content:lines.join('\n'),ids};
}

export function comparisonChecks(room:HarborRun,request:LlmMessage[],usage:ContextUsage,extra:number) {
  const test=comparisonCase(room);
  const cue=comparisonCue(room);
  const plain=request.filter((_,i)=>i!==request.length-2);
  const expected=[...referencePrefix,referenceInputs[test?.question===2?0:1]];
  const variable=request[request.length-2];
  return {
    ...memoChecks(room,plain,usage),
    original36:plain.length===36 && expected.every((m,i)=>m.role===plain[i]?.role && m.content===plain[i]?.content),
    oneCue:!!cue && variable?.role==='user' && variable.content===cue.content &&
      cue.ids.length===(test?.stage==='memoryB' ? test.question-1 : 0),
    privateExcluded:request.every(m=>!m.content.includes(privateMarker)),
    exactWindow:usage.omitted===23 && extra===0 && usage.sentMessages===34,
    expectedBudget:usage.after+usage.reserve===test?.total,
  };
}
