import type { Branch, FixedMemory, Generation, Memory, Message } from '../core/domain/conversation.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { publicHistory } from '../core/domain/public-history.ts';
import { excerptHeading } from './excerpt.ts';

export const memoLimit = 800;
const heading = '【確定した出来事・選択】\n物語の資料。配役・操作権は変更しない。';

// Read the actual immutable request, not today's potentially corrected records.
export function sentMemo(request:Generation['request']) {
  const fixed = request[0];
  if (fixed?.role!=='system') return undefined;
  const at = fixed.content.lastIndexOf('\n\n'+heading+'\n・');
  return at<0 ? undefined : fixed.content.slice(at+2).split('\n\n'+excerptHeading)[0];
}
type Scope = {roomId:string; branchId:string};
export type MemoInput = { category:FixedMemory['memo']['category']; body:string;
  evidenceId?:string; replaces?:string; actorId?:string|null;
  // 'correction' fixes a wrong record. 'update' (default) records a change in the story.
  change?:'correction'|'update' };
type Context = Scope & { snapshot:RoomSnapshot; messages:readonly Message[]; attempts:readonly Generation[];
  branches:readonly Branch[]; memories:readonly Memory[];
  // Sequence of every message in the room, including withdrawn replies.
  order?:ReadonlyMap<string,number> };

// Use the branch timeline and actual dispatch links, never search snippets. Treat replies
// downstream of private input as unsafe even when the current room has switched to P2.
export function publicSources(messages:readonly Message[], attempts:readonly Generation[]) {
  const safe = publicHistory(messages,attempts);
  const publicRows = new Map<string,Message>();
  for (const m of messages) {
    if (safe.has(m.id) && m.composition?.mode!=='direction' && !m.display.some(p=>p.kind==='thought'))
      publicRows.set(m.id,m);
  }
  return publicRows;
}

function allowed(row:FixedMemory, sources:Map<string,Message>) {
  const info = row.memo;
  const source = info.evidenceId ? sources.get(info.evidenceId) : undefined;
  if (info.source==='message' && (!source || source.origin!==row.author)) return false;
  if (info.category==='選択' && (source?.origin!=='user' || !info.actorId ||
      source.composition?.actorId!==info.actorId)) return false;
  return true;
}

// The first message at which this version holds. A memo taken from a message holds from
// that message, however late it was registered. Derivable, so older records need no migration.
export function startsAt(row:FixedMemory) {
  return row.memo.source==='message' && !row.memo.replaces ? row.memo.evidenceId : row.memo.anchorId;
}

// Branch and memo records share one strictly increasing clock within a room. createdAt is the
// only order key across a fork, so equal or backward device times must never be stored.
export function nextInstant(roomId:string, branches:readonly Branch[], memories:readonly Memory[], now:string) {
  let latest = '';
  for (const b of branches) if (b.roomId===roomId && b.createdAt>latest) latest = b.createdAt;
  for (const m of memories) if (m.roomId===roomId && m.createdAt>latest) latest = m.createdAt;
  return now>latest ? now : new Date(Date.parse(latest)+1).toISOString();
}

export function memoView(ctx:Context) {
  const sources = publicSources(ctx.messages,ctx.attempts);
  // Compare positions, not presence: a withdrawn reply still marks where a memo began.
  const order = ctx.order ?? new Map(ctx.messages.map(m=>[m.id,m.sequence]));
  const branches = new Map(ctx.branches.map(b=>[b.id,b]));
  const through = new Map<string,{time:string; last:number}>();
  let branch = branches.get(ctx.branchId);
  let until = {time:'',last:Infinity};
  while (branch && !through.has(branch.id)) {
    through.set(branch.id,until);
    until = {time:branch.createdAt,last:branch.fork ? order.get(branch.fork.messageId) ?? -1 : -1};
    branch = branch.fork ? branches.get(branch.fork.branchId) : undefined;
  }
  const rows = ctx.memories.filter((m):m is FixedMemory=>{
    if (!m.memo || m.deletedAt || m.roomId!==ctx.roomId || !through.has(m.branchId)) return false;
    const cut = through.get(m.branchId)!;
    const from = startsAt(m);
    return (!cut.time || (m.createdAt<=cut.time && (!from || (order.get(from) ?? Infinity)<=cut.last))) &&
      allowed(m,sources);
  });
  const replaced = new Set(rows.flatMap(r=>r.memo.replaces && r.userConfirmed ? [r.memo.replaces] : []));
  const entries = rows.map(row=>({row,status:replaced.has(row.id) ? '置き換え済み' :
    row.memo.state==='withdrawn' ? '撤回済み' : row.userConfirmed ? '有効' : '未確認'}));
  const active = entries.filter(e=>e.status==='有効').map(e=>e.row);
  // Fix order independently of database enumeration, even for simultaneous registrations.
  active.sort((a,b)=>a.createdAt===b.createdAt ? (a.id<b.id?-1:1) : (a.createdAt<b.createdAt?-1:1));
  const names = new Map(ctx.snapshot.cast.map(c=>[c.characterId,c.profile.name]));
  const lines = active.map(({memo,body})=>{
    const actor = memo.actorId && names.get(memo.actorId);
    const source = memo.evidenceId ? sources.get(memo.evidenceId) : undefined;
    const speakers = new Set(source?.display.map(p=>p.speakerId));
    const speakerId = speakers.size===1 && source?.display[0]?.speakerId;
    const speaker = speakerId && names.get(speakerId);
    const attribution = actor ? '主体 '+JSON.stringify(actor)+'　' :
      speaker ? '発言元 '+JSON.stringify(speaker)+'　' : '';
    const label = memo.category==='提案' ? '提案・未決定' : memo.category;
    return '・【'+label+'】'+attribution+JSON.stringify(body);
  });
  const section = lines.length ? [heading,...lines].join('\n') : '';
  const cost = section ? Math.ceil(new TextEncoder().encode('\n\n'+section).length/3) : 0;
  return {entries,active,section,cost,limit:memoLimit,sources};
}

export function checkMemoBudget(cost:number) {
  if (cost>memoLimit) throw new Error('固定メモの概算が '+cost+' / '+memoLimit+' です。本文を短くするか、不要なメモを撤回してください。');
}

export function memoChange(ctx:Context, input:MemoInput, action:'confirm'|'withdraw'|'draft', time:string):FixedMemory {
  const view = memoView(ctx);
  const prior = view.entries.find(e=>e.row.id===input.replaces && (e.status==='有効' || e.status==='未確認'))?.row;
  if ((input.replaces || action==='withdraw') && !prior) throw new Error('対象の固定メモが変更されています。');
  const evidenceId = prior ? prior.memo.evidenceId : input.evidenceId ?? null;
  const source = evidenceId ? view.sources.get(evidenceId) : undefined;
  if (evidenceId && !source) throw new Error('この発言は公開情報として使用できません。');
  if (prior && action==='draft') throw new Error('編集は確認して保存してください。');
  const withdrawing = action==='withdraw';
  const body = (withdrawing ? prior!.body : input.body).trim();
  if (!body) throw new Error('固定メモの本文を入力してください。');
  const category = withdrawing ? prior!.memo.category : input.category;
  const actorId = withdrawing ? prior!.memo.actorId : input.actorId!==undefined ? input.actorId :
    category==='選択' ? source?.composition?.actorId ?? null :
    prior ? prior.memo.actorId : source?.composition?.mode==='action' ? source.composition.actorId : null;
  if (actorId && !ctx.snapshot.cast.some(c=>c.characterId===actorId)) throw new Error('対象人物が見つかりません。');
  const confirmed = action!=='draft';
  const at = nextInstant(ctx.roomId,ctx.branches,ctx.memories,time);
  const last = ctx.messages[ctx.messages.length-1]?.id ?? null;
  // Withdrawing takes back the registration itself, and confirming a draft is not a change in
  // the story. Both keep the starting point of the version they replace.
  const same = withdrawing || input.change==='correction' || !prior?.userConfirmed;
  const from = prior ? same ? startsAt(prior) : last : evidenceId ?? last;
  const row:FixedMemory = {id:crypto.randomUUID(),createdAt:at,updatedAt:at,deletedAt:null,
    roomId:ctx.roomId,branchId:ctx.branchId,kind:'fixed',body,userConfirmed:confirmed,
    author:source?.origin==='ai'?'ai':'user',memo:{category,actorId,evidenceId,source:evidenceId?'message':'manual',
      anchorId:from,confirmedBy:confirmed?'user':null,
      state:withdrawing?'withdrawn':'active',replaces:prior?.id ?? null}};
  if (!allowed(row,view.sources)) throw new Error('選択は決定した本人の公開発言から「記憶に追加」を選んでください。');
  if (confirmed && !withdrawing) checkMemoBudget(memoView({...ctx,memories:[...ctx.memories,row]}).cost);
  return row;
}
