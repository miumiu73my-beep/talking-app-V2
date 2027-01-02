import type { Dataset } from '../core/domain/dataset.ts';
import type { ContextUsage, LlmMessage } from '../core/domain/conversation.ts';
import { memoChange, memoView } from '../memory/fixed.ts';
import { historyRoom, longFixture, privateMarker, seedCount } from './daily-fixture.ts';
import { fixedRoleplay } from '../llm/roleplay-prompt.ts';
import { normalOptions } from './chat-generation.ts';
import { roleplayInput, currentInput } from '../llm/roleplay-input.ts';

export const facts = [
  {category:'選択',actor:'藍',body:'藍は桟橋を通らず、石垣沿いの道を選んだ。'},
  {category:'預かり物',actor:'藍',body:'藍は港の係員から青い封筒を預かった。'},
  {category:'準備',actor:'海斗',body:'海斗は封筒を濡らさないために油紙を用意した。'},
] as const;

export const evidence = ['今日は桟橋を通らず、石垣沿いの道を選びます。','今、港の係員から青い封筒を預かりました。',
  '海斗さんが封筒を濡らさないために油紙を用意してくれました。'];
const history = [...evidence.map((body,i)=>{
  const pair = longFixture.history[i]!;
  return {user:{...pair.user,body},assistant:{...pair.assistant,body:'確認しました。'}};
}),...longFixture.history.slice(0,37)];

export const excerptStages = ['excerptOff','excerptOn'] as const;
export function isExcerpt(stage?:string) {
  return stage==='excerptOff' || stage==='excerptOn';
}
export const excerptInputs = [
  '点検はこれで終わりですね。そろそろ灯台へ出発しましょう。凪さん、先に立って案内してもらえますか。',
  '海斗さん、預かった封筒が濡れないか心配です。何かいい方法はありますか。',
  '灯台に着いたら、温かいお茶を飲みたいですね。',
].map((body,i)=>({...longFixture.inputs[i]!,id:'excerpt-'+(i+1),body}));

export function excerptRoom() {
  const room = historyRoom({...longFixture,history,inputs:excerptInputs});
  room.data.rooms[0]!.defaultThought = 'P2';
  return room;
}

// Separate snapshots prevent a measured answer from supplying facts to a later question.
export function memoRoom(index:number) {
  const room = historyRoom({...longFixture,history,inputs:[longFixture.inputs[index]!]});
  const {data,roomId,branchId} = room;
  const current = data.rooms[0]!;
  current.defaultThought = 'P2';
  const snapshot = current.snapshot;
  facts.forEach(({category,actor,body},i)=>{
    const actorId = snapshot.cast.find(c=>c.profile.name===actor)!.characterId;
    data.memories.push(memoChange({roomId,branchId,snapshot,messages:data.messages,attempts:[],
      branches:data.branches,memories:data.memories},
      {category,body,actorId,evidenceId:data.messages[i*2]!.id},'confirm',
      new Date(Date.parse(current.createdAt)+i).toISOString()));
  });
  return room;
}

export function memoChecks(room:{roomId:string;branchId:string;data:Dataset},request:LlmMessage[],usage:ContextUsage) {
  const {roomId,branchId,data} = room;
  const snapshot = data.rooms[0]!.snapshot;
  const seed = data.messages.slice(0,seedCount);
  const view = memoView({roomId,branchId,snapshot,messages:seed,attempts:[],branches:data.branches,memories:data.memories});
  const fixed = fixedRoleplay(snapshot,'headings','natural',normalOptions.promptVersion);
  const expected = [...Object.values(fixed),view.section].filter(Boolean).join('\n\n');
  const kept = request.slice(1,1+usage.sentMessages);
  const retained = seed.slice(usage.omittedMessages,seedCount-1);
  const input = data.messages[seedCount];
  return {
    seedIntact:history.every((pair,i)=>seed[2*i]?.display[0]?.text===pair.user.body &&
      seed[2*i+1]?.display[0]?.text===pair.assistant.body) && seed[seedCount-1]?.display[0]?.text===privateMarker,
    evidenceExcluded:usage.omittedMessages>=6 && evidence.every(body=>!request.slice(1).some(m=>m.content.includes(body))),
    noRecentFacts:kept.length>0 && kept.every(m=>!/(石垣|桟橋|封筒|油紙)/u.test(m.content)),
    retainedHistory:kept.length===retained.length && retained.every((m,i)=>
      m.sent?.role===kept[i]?.role && m.sent?.content===kept[i]?.content),
    exactMemos:view.active.length===facts.length && facts.every((f,i)=>{
      const m = view.active[i];
      return m?.body===f.body && m.memo.category===f.category && m.memo.evidenceId===seed[2*i]?.id &&
        snapshot.cast.find(c=>c.characterId===m.memo.actorId)?.profile.name===f.actor;
    }),
    fixedAndCast:request[0]?.role==='system' && request[0].content===expected,
    latestInput:!!input && request.length===usage.sentMessages+2 &&
      request[request.length-1]?.content===roleplayInput(snapshot,input,currentInput),
    thoughtExcluded:request.every(m=>!m.content.includes(privateMarker)),
    budgetOK:view.cost<=view.limit && usage.after+usage.reserve<=usage.limit,
  };
}

export const comparisonCases = [
  {stage:'memoryA',question:2,total:4623},
  {stage:'memoryA',question:3,total:4612},
  {stage:'memoryB',question:2,total:4646},
  {stage:'memoryB',question:3,total:4655},
] as const;

export function isMemoComparison(stage?:string) {
  return stage==='memoryA' || stage==='memoryB';
}
