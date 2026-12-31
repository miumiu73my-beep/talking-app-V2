import type { Branch, FixedMemory, Generation, Memory, Message } from '../core/domain/conversation.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { neutralContinuation, visibleToModel } from '../core/domain/thought-policy.ts';

export const memoLimit = 800;
const heading = '【確定した出来事・選択】\n物語の資料。配役・操作権は変更しない。';

// Read the actual immutable request, not today's potentially corrected records.
export function sentMemo(request:Generation['request']) {
  const fixed = request[0];
  if (fixed?.role!=='system') return undefined;
  const at = fixed.content.lastIndexOf('\n\n'+heading+'\n・');
  return at<0 ? undefined : fixed.content.slice(at+2);
}
type Scope = {roomId:string; branchId:string};
export type MemoInput = { category:FixedMemory['memo']['category']; body:string;
  evidenceId?:string; replaces?:string; actorId?:string|null };
type Context = Scope & { snapshot:RoomSnapshot; messages:readonly Message[]; attempts:readonly Generation[];
  branches:readonly Branch[]; memories:readonly Memory[] };

// Use the branch timeline and actual dispatch links, never search snippets. Treat replies
// downstream of private input as unsafe even when the current room has switched to P2.
export function publicSources(messages:readonly Message[], attempts:readonly Generation[]) {
  const byId = new Map(messages.map(m=>[m.id,m]));
  const generations = new Map(attempts.map(g=>[g.id,g]));
  const unsafe = new Set<string>();
  const publicRows = new Map<string,Message>();
  for (const m of messages) {
    if (m.deletedAt || m.origin==='legacy') continue;
    if (m.origin==='ai') {
      const g = m.generationId && generations.get(m.generationId);
      if (!g || g.deletedAt || g.turn?.resolution!=='accepted' || g.turn.acceptedId!==m.id ||
          g.turn.basis.some(id=>unsafe.has(id)) || g.turn.inputs.some(link=>{
            const input = byId.get(link.messageId);
            return !input || (!visibleToModel(input,'P2') && link.requestIndex!==null &&
              g.request[link.requestIndex]?.content!==neutralContinuation);
          }) || g.turn.basis.some(id=>{
            const prior = byId.get(id);
            return !prior || (!visibleToModel(prior,'P2') && prior.display.some(p=>
              g.request.some(row=>row.content.includes(p.text))));
          })) {
        unsafe.add(m.id);
        continue;
      }
    }
    if (visibleToModel(m,'P2') && m.composition?.mode!=='direction' && !m.display.some(p=>p.kind==='thought'))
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

export function memoView(ctx:Context) {
  const sources = publicSources(ctx.messages,ctx.attempts);
  const visible = new Set(ctx.messages.map(m=>m.id));
  const branches = new Map(ctx.branches.map(b=>[b.id,b]));
  const through = new Map<string,string>();
  let branch = branches.get(ctx.branchId);
  let until = '';
  while (branch && !through.has(branch.id)) {
    through.set(branch.id,until);
    until = branch.createdAt;
    branch = branch.fork ? branches.get(branch.fork.branchId) : undefined;
  }
  const rows = ctx.memories.filter((m):m is FixedMemory=>{
    if (!m.memo || m.deletedAt || m.roomId!==ctx.roomId || !through.has(m.branchId)) return false;
    const cutoff = through.get(m.branchId);
    return (!cutoff || (m.createdAt<=cutoff && (!m.memo.anchorId || visible.has(m.memo.anchorId)))) &&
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
  const row:FixedMemory = {id:crypto.randomUUID(),createdAt:time,updatedAt:time,deletedAt:null,
    roomId:ctx.roomId,branchId:ctx.branchId,kind:'fixed',body,userConfirmed:confirmed,
    author:source?.origin==='ai'?'ai':'user',memo:{category,actorId,evidenceId,source:evidenceId?'message':'manual',
      anchorId:ctx.messages[ctx.messages.length-1]?.id ?? null,confirmedBy:confirmed?'user':null,
      state:withdrawing?'withdrawn':'active',replaces:prior?.id ?? null}};
  if (!allowed(row,view.sources)) throw new Error('選択は決定した本人の公開発言から「記憶に追加」を選んでください。');
  if (confirmed && !withdrawing) checkMemoBudget(memoView({...ctx,memories:[...ctx.memories,row]}).cost);
  return row;
}
