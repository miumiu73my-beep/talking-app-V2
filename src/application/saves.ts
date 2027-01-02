import { checkMemoBudget, memoChange, memoView, sentMemo } from '../memory/fixed.ts';
import { excerptSection } from '../memory/excerpt.ts';
import type { MemoInput } from '../memory/fixed.ts';
import { validateTurnLinks } from '../core/domain/validate-conversation.ts';
import { sameTurnBasis, sentInputRecords } from '../chat/turns.ts';
import { previousChatStop } from '../core/domain/stop.ts';
import { checkCandidate } from '../llm/chat-candidate.ts';
import { prepareInput } from '../chat/composer.ts';
import { draft as draftRule, generation as generationRule, message as messageRule } from '../core/domain/conversation.ts';
import type { DraftComposer, Generation, InputMode, Message } from '../core/domain/conversation.ts';
import { recordMeta, touch } from './catalog-record.ts';
import { HistoryIndex } from '../chat/history.ts';
import type { ConversationScope } from '../chat/history.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import type { SavedDataset, SaveBatch, StoragePort } from './ports/storage.ts';
import { changesBetween, collectionNames, encode } from '../core/domain/changes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';
import type { Asset, Character } from '../core/domain/catalog.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { index } from '../core/domain/schema.ts';
import { decodeDataset } from '../core/domain/validate.ts';

export type SaveState = 'unloaded' | 'saved' | 'dirty' | 'saving' | 'failed';
type Pending = { snapshot: Dataset; batch: SaveBatch };

export class Saves {
  private durable: SavedDataset = { revision: 0, data: emptyDataset() };
  private current: Dataset = this.durable.data;
  private replacing = false;
  private revisionInMemory = 0;
  private historyCache: { messages: Dataset['messages']; branches: Dataset['branches']; index: HistoryIndex } | undefined;
  private restoreCount = 0;
  private generating = false;
  private needsReopen = false;
  private pending: Pending | undefined;
  private active: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private status: SaveState = 'unloaded';
  private readonly port: StoragePort;
  readonly publicFixture:ReadonlyMap<string,{content:string; trialId?:string}> | undefined;
  private readonly operationId: () => string;

  constructor(port: StoragePort, operationId = () => crypto.randomUUID(), publicFixture?:ReadonlyMap<string,{content:string; trialId?:string}>) {
    this.port = port;
    this.publicFixture = publicFixture;
    this.operationId = operationId;
  }
  get state(): SaveState { return this.status; }
  get restoreVersion(): number { return this.restoreCount; }
  get revision(): number { return this.durable.revision; }
  snapshot(): Dataset { return structuredClone(this.current); }

  private comparisonBlocked?: () => boolean;

  attachComparisonGuard(blocked: () => boolean) {
    if (this.comparisonBlocked) throw new Error('Comparison guard already registered');
    this.comparisonBlocked = blocked;
  }

  get nativeEndUnknown(): boolean {
    return !!this.comparisonBlocked?.() || this.current.generations.some(generation => generation.nativeEnd === 'unknown');
  }

  priorRequest(roomId: string, branchId: string): Dataset['generations'][number]['request'] | undefined {
    for (let i = this.current.generations.length - 1; i >= 0; i--) {
      const candidate = this.current.generations[i];
      if (candidate?.roomId === roomId && candidate.branchId === branchId && candidate.state === 'completed' &&
          candidate.nativeEnd === 'confirmed') return structuredClone(candidate.request);
    }
    return undefined;
  }

  generationOptions() {
    return structuredClone(this.current.preferences.find(row => !row.deletedAt)?.generation);
  }

  roomOptions() {
    return this.current.rooms.filter(room => room.deletedAt === null).map(({ id, name }) => ({ id, name }));
  }

  roomRecord(id: string) {
    const value = this.current.rooms.find(item => item.id === id && id !== diagnosticIds.room);
    return value ? structuredClone(value) : undefined;
  }

  storyRoomRows() {
    return this.current.rooms.filter(item => item.id !== diagnosticIds.room).map(item => ({
      id: item.id, name: item.name, lastUsedAt: item.lastUsedAt, deletedAt: item.deletedAt, favorite: item.favorite,
      scenarioId: item.snapshot.scenario.id, scenario: item.snapshot.scenario.name, world: item.snapshot.world.name,
      episode: item.snapshot.episode?.name ?? null, coverId: item.snapshot.scenario.coverId,
    }));
  }

  roomDestructionBlocked(id: string): boolean {
    return this.generating || this.current.generations.some(item => item.roomId === id && item.nativeEnd === 'unknown');
  }

  chatBranch(scope: ConversationScope) {
    const branch = this.current.branches.find(item => item.id === scope.branchId && item.roomId === scope.roomId && item.deletedAt === null);
    return branch ? structuredClone(branch) : undefined;
  }

  chatDraft(scope: ConversationScope) {
    const draft = this.current.drafts.find(item => item.roomId === scope.roomId && item.branchId === scope.branchId && item.deletedAt === null);
    return draft ? structuredClone(draft) : undefined;
  }

  private memoContext(scope:ConversationScope) {
    const room = this.requireChatTarget(scope);
    return {roomId:scope.roomId,branchId:scope.branchId,snapshot:room.snapshot,
      messages:this.history().confirmed(scope), attempts:this.current.generations,
      branches:this.current.branches,memories:this.current.memories,
      order:new Map(this.current.messages.map(m=>[m.id,m.sequence]))};
  }

  memoSection(scope:ConversationScope) {
    if (!this.current.memories.some(m=>m.roomId===scope.roomId && m.memo && m.userConfirmed)) return '';
    const view = memoView(this.memoContext(scope));
    checkMemoBudget(view.cost);
    return view.section;
  }

  // turns: message ids dropped by cleanup, grouped by confirmed turn. Lines already represented
  // by a memo (current, corrected or withdrawn) are left to the memo.
  excerpt(scope:ConversationScope, turns:readonly (readonly string[])[], limit:number) {
    const ctx = this.memoContext(scope);
    const {sources,entries} = memoView(ctx);
    const covered = new Set(entries.map(e=>e.row.memo.evidenceId));
    return excerptSection(ctx.snapshot,turns.map(ids=>ids.flatMap(id=>{
      const row = covered.has(id) ? undefined : sources.get(id);
      return row ? [row] : [];
    })),limit);
  }

  memoList(scope:ConversationScope) {
    const {entries,cost,limit,sources} = memoView(this.memoContext(scope));
    return structuredClone({cost,limit,entries:entries.map(entry=>{
      const id = entry.row.memo.evidenceId;
      return {...entry,sequence:id ? sources.get(id)?.sequence : undefined};
    })});
  }

  memoSource(scope:ConversationScope,id:string) {
    return structuredClone(memoView(this.memoContext(scope)).sources.get(id));
  }

  async changeMemo(scope:ConversationScope,input:MemoInput,action:'confirm'|'withdraw'|'draft') {
    if (this.generating || this.status==='failed') throw new Error('生成と保存が完了してから操作してください。');
    const row = memoChange(this.memoContext(scope),input,action,new Date().toISOString());
    this.edit(draft=>draft.memories.push(row));
    await this.flush();
    return row.id;
  }

  roleplayContext(scope: ConversationScope) {
    this.requireChatTarget(scope);
    if (this.current.messages !== this.durable.data.messages || this.status !== 'saved') {
      throw new Error('保存を完了してから生成してください。');
    }
    return { messages: this.history().confirmed(scope), attempts: this.current.generations.filter(item =>
      item.roomId === scope.roomId && item.deletedAt === null && item.turn !== undefined) };
  }

  roleplayCandidate(scope: ConversationScope, id: string) {
    const item = this.current.generations.find(row => row.id === id && row.turn && row.roomId === scope.roomId &&
      row.branchId === scope.branchId && row.deletedAt === null);
    if (!item?.turn) throw new Error('対象の生成候補がありません。');
    const ids = new Set(item.turn.inputs.map(input => input.messageId));
    const byId = new Map(this.current.messages.map(m=>[m.id,m]));
    const publicInputs = item.turn.basis.map(key=>byId.get(key)).filter((m): m is Message =>
      m?.origin === 'user' && m.composition?.mode !== 'thought');
    const visible = publicInputs.filter(m=>m.composition?.mode !== 'direction');
    const publicText = (row: Message) => row.display.filter(p => p.kind !== 'thought').map(p => p.text);
    const current = visible.filter(m => ids.has(m.id) && m.composition?.mode !== 'action').flatMap(publicText);
    const active = publicInputs.filter(m=>ids.has(m.id));
    const context = {
      legacy:item.stop?.version === previousChatStop,
      evidence:visible.flatMap(m=>publicText(m).map(body=>({ actorId:m.composition?.actorId ?? null, body }))),
      input:active.flatMap(publicText).join('\n'),
      wait:active.some(m=>m.composition?.mode === 'direction' && publicText(m).some(t=>/(?:返事|返答|判断|選択|合図|反応)を待/u.test(t))),
    };
    return { item, userText: visible.flatMap(publicText), current, context };
  }

  uncommittedReplies(scope: ConversationScope): Set<string> {
    if (this.current.messages === this.durable.data.messages || this.current.generations === this.durable.data.generations) return new Set();
    const saved = new Set(this.durable.data.messages.map(row => row.id));
    return new Set(this.current.generations.filter(row => row.roomId === scope.roomId && row.turn?.acceptedId &&
      !saved.has(row.turn.acceptedId) && this.history().position(scope, row.turn.acceptedId) !== undefined).flatMap(row => row.turn?.acceptedId ? [row.turn.acceptedId] : []));
  }

  generationContextMatches(scope: ConversationScope, basis: readonly string[]) {
    return sameTurnBasis(this.history().confirmed(scope), basis);
  }

  stageGeneration(record: Generation) {
    if (!this.generating || this.status === 'unloaded' || this.replacing || this.needsReopen) throw new Error('Generation is not reserved');
    const branch = this.current.branches.find(row => row.id === record.branchId && row.roomId === record.roomId && !row.deletedAt);
    if (!branch || !this.current.rooms.some(row => row.id === record.roomId && !row.deletedAt)) throw new Error('Generation target is unavailable');
    const position = this.current.generations.findIndex(row => row.id === record.id);
    const prior = this.current.generations[position];
    if (!generationRule(prior ? { ...record, request: [] } : record) || record.updatedAt < record.createdAt || record.deletedAt !== null) {
      throw new Error('Invalid generation record');
    }
    if (prior) {
      validateGenerationChange(prior, record);
      if (record.state === 'pending' || record.turn?.resolution !== prior.turn?.resolution ||
          (!['streaming','pending'].includes(prior.state))) throw new Error('Invalid generation transition');
    } else if (this.hasRecordId(record.id) || (record.turn && record.turn.resolution !== 'open')) {
      throw new Error('Invalid generation ID or initial state');
    }
    if (record.turn) {
      const linked = new Set(record.turn.basis);
      const messages = index(this.current.messages.filter(message => linked.has(message.id)));
      validateTurnLinks(record, messages, (condition, detail) => { if (!condition) throw new Error(detail); });
      if (record.turn.acceptedId !== null) throw new Error('Candidate adoption requires confirmation');
    }
    const entry = prior ? { ...record, request: prior.request,
      ...(record.turn && prior.turn ? { turn: { ...record.turn, inputs: prior.turn.inputs, basis: prior.turn.basis } } : {}) } : structuredClone(record);
    const generations = [...this.current.generations];
    if (position < 0) generations.push(entry);
    else generations[position] = entry;
    this.stageChat({ ...this.current, generations });
  }

  async resolveRoleplay(scope: ConversationScope, id: string, reply?: { revised?: string | undefined; confirmedWarning: boolean }) {
    const { item, userText, context: review } = this.roleplayCandidate(scope, id);
    const turn = item.turn;
    if (!turn || this.status !== 'saved' || this.generating || turn.resolution !== 'open' ||
        ['pending', 'streaming'].includes(item.state)) throw new Error('この候補は現在処理できません。');
    let answer: Message | undefined;
    const time = touch(item.updatedAt, new Date().toISOString());
    if (reply) {
      const context = this.roleplayContext(scope);
      const targetId = turn.inputs[turn.inputs.length - 1]?.messageId;
      if (item.state !== 'completed' || turn.dispatch !== 'responded' || item.nativeEnd !== 'confirmed' ||
          !sameTurnBasis(context.messages, turn.basis) ||
          context.attempts.some(other => other.id !== id && other.turn?.resolution === 'accepted' &&
            other.turn.inputs[other.turn.inputs.length - 1]?.messageId === targetId &&
            context.messages.some(m => m.id === other.turn?.acceptedId))) {
        throw new Error('会話の内容または末尾が変更されたか、候補を採用できない状態です。');
      }
      const room = this.requireChatTarget(scope);
      const original = checkCandidate(room.snapshot, item.audit?.restored ?? item.stop?.kept ?? item.raw, true, userText, turn.format, review);
      if (original.issues.some(issue => issue.kind === 'control')) {
        throw new Error('明確な操作権違反がある候補は採用できません。再試行または破棄してください。');
      }
      const content = reply.revised ?? item.audit?.restored ?? item.stop?.kept ?? item.raw;
      const assessment = reply.revised === undefined ? original : checkCandidate(room.snapshot, content, true, userText, turn.format, review);
      if (assessment.blocked || (assessment.warning && !reply.confirmedWarning)) {
        throw new Error('出力形式、操作権、警告の有無を確認してください。');
      }
      answer = { ...recordMeta(crypto.randomUUID(), time), roomId: scope.roomId, branchId: scope.branchId,
        sequence: this.history().nextSequence(scope), state: 'confirmed', origin: 'ai', generationId: id, editedFromId: null,
        display: assessment.items.map(item => item.part), sent: { role: 'assistant', content } };
    }
    const record = { ...item, updatedAt: time, turn: { ...turn,
      ...(item.stop && answer?.sent ? { acceptedChars: Array.from(answer.sent.content).length } : {}),
      resolution: answer ? 'accepted' as const : 'discarded' as const, acceptedId: answer?.id ?? null } };
    if (answer && (!messageRule(answer) || this.hasRecordId(answer.id))) throw new Error('確定する応答の形式が不正です。');
    const generations = this.current.generations.map(row => row.id === id ? record : row);
    const messages = answer ? [...this.current.messages, answer] : this.current.messages;
    this.stageChat({ ...this.current, generations, messages });
    await this.flush();
  }

  withdrawal(scope:ConversationScope,id:string) {
    const rows = this.history().confirmed(scope);
    const last = rows[rows.length-1];
    if (!last || last.id!==id || last.origin!=='ai' || last.branchId!==scope.branchId ||
        !this.current.generations.some(g=>g.id===last.generationId && g.turn?.resolution==='accepted' && g.turn.acceptedId===id))
      return null;
    // Include archived children too. A descendant can only inherit this reply via a direct child.
    const shared = this.current.branches.some(b=>b.fork?.branchId===scope.branchId &&
      (this.current.messages.find(m=>m.id===b.fork!.messageId)?.sequence ?? Infinity)>=last.sequence);
    const count = memoView(this.memoContext(scope)).active.filter(m=>m.memo.evidenceId===id).length;
    return {last,shared,count};
  }

  /** Take back only the newest adopted reply. The original text, request and verdict stay on record. */
  async withdrawReply(scope: ConversationScope, id: string) {
    if (this.status !== 'saved' || this.generating || this.nativeEndUnknown || this.replacing || this.needsReopen)
      throw new Error('生成・試験・保存が完了してから操作してください。');
    const info = this.withdrawal(scope,id);
    if (!info) throw new Error('取り消せるのは直前の応答だけです。');
    if (info.shared) throw new Error('子分岐が引き継いだ応答は取り消せません。');
    const {last} = info;
    const time = touch(last.updatedAt, new Date().toISOString());
    this.stageChat({ ...this.current, messages: this.current.messages.map(m => m.id === id ? { ...m, deletedAt: time, updatedAt: time } : m) });
    await this.flush();
  }

  chatCandidates(scope: ConversationScope) {
    return this.current.generations.filter(item => item.roomId === scope.roomId && item.branchId === scope.branchId &&
      !item.deletedAt && (item.state !== 'pending' || !!item.turn) && (item.state !== 'streaming' || item.raw.length > 0))
      .slice(-20).reverse().map(({ id, state, nativeEnd, raw, error, createdAt, audit, stop, turn, request }) =>
        ({ id, state, nativeEnd, raw, error, createdAt, withdrawn:!!turn?.acceptedId && this.current.messages.some(m=>m.id===turn.acceptedId && !!m.deletedAt), memo:turn && turn.dispatch!=='prepared' ? sentMemo(request) : undefined,
          audit: audit && structuredClone(audit), stop: stop && { ...stop }, turn: turn && { dispatch: turn.dispatch, resolution: turn.resolution, usage: turn.usage && { ...turn.usage }, acceptedChars: turn.acceptedChars } }));
  }

  private history() {
    const { messages, branches } = this.current;
    if (this.historyCache?.messages !== messages || this.historyCache.branches !== branches) {
      this.historyCache = { messages, branches, index: new HistoryIndex(branches, messages) };
    }
    return this.historyCache.index;
  }

  chatHistory(scope: ConversationScope, options?: Parameters<HistoryIndex['page']>[1]) {
    return this.history().page(scope, options);
  }

  chatSearch(scope: ConversationScope, keyword: string, speaker: string | null) { return this.history().search(scope, keyword, speaker); }
  chatFocus(scope: ConversationScope, sequence: number) { return this.history().focus(scope, sequence); }
  chatTranscript(scope: ConversationScope, format: 'txt' | 'markdown', hidden?: ReadonlySet<string>) {
    const room = this.current.rooms.find(item => item.id === scope.roomId && !item.deletedAt && item.id !== diagnosticIds.room);
    if (!room) throw new Error('保存済みルームが見つかりません。');
    return this.history().transcript(scope, room, format, hidden);
  }
  chatOrigin(message: Message) {
    const record = this.current.messages.find(item => item.id === message.id && item.roomId === message.roomId && item.branchId === message.branchId);
    const generation = this.current.generations.find(item => item.id === record?.generationId &&
      item.roomId === record.roomId && item.branchId === record.branchId);
    return generation ? { state: generation.state, raw: generation.raw, createdAt: generation.createdAt } : undefined;
  }

  chatPosition(scope: ConversationScope, id: string) { return this.history().position(scope, id); }

  /** Replace just the active draft while reusing the durable history and catalog. */
  stageChatDraft(scope: ConversationScope, input: string, composer: DraftComposer): void {
    const room = this.requireChatTarget(scope);
    this.validateDraftActor(room, composer.actorId);
    if (composer.position && this.chatPosition(scope, composer.position.messageId) === undefined) throw new Error('表示位置がこの分岐にありません。');
    const drafts = this.updateChatDraft(scope, input, composer, new Date().toISOString());
    if (drafts !== this.current.drafts) this.stageChat({ ...this.current, drafts });
  }

  /** The two records below are committed together through the existing Saves journal. */
  stageChatInput(scope: ConversationScope, id: string, content: string, mode: InputMode, actorId: string | null): void {
    const room = this.requireChatTarget(scope);
    const prepared = prepareInput(room.snapshot, content, mode, actorId);
    this.validateDraftActor(room, actorId);
    const prior = this.current.messages.find(message => message.id === id);
    if (prior) {
      const saved = prior.display[0];
      const next = prepared.display[0];
      if (prior.roomId !== scope.roomId || prior.branchId !== scope.branchId || prior.deletedAt !== null || prior.origin !== 'user' ||
          prior.sent !== null || prior.display.length !== 1 || saved?.kind !== next?.kind || saved?.text !== next?.text ||
          saved?.speakerId !== next?.speakerId || prior.composition?.mode !== prepared.composition.mode ||
          prior.composition.actorId !== prepared.composition.actorId) {
        throw new Error('入力の確定IDが既に使用されています。');
      }
      return;
    }
    if (this.hasRecordId(id)) throw new Error('入力の確定IDが既に使用されています。');
    const time = new Date().toISOString();
    const item: Message = { ...recordMeta(id, time), roomId: scope.roomId, branchId: scope.branchId,
      sequence: this.history().nextSequence(scope), state: 'confirmed', origin: 'user', ...prepared,
      sent: null, generationId: null, editedFromId: null };
    if (!messageRule(item)) throw new Error('入力の形式が不正です。');
    const drafts = this.updateChatDraft(scope, '', { mode, actorId, position: null }, time, id);
    this.stageChat({ ...this.current, drafts, messages: [...this.current.messages, item] });
  }

  chatInputSaved(scope: ConversationScope, id: string) {
    return this.durable.data.messages.some(item => item.id === id && item.roomId === scope.roomId && item.branchId === scope.branchId);
  }

  private requireChatTarget(scope: ConversationScope) {
    if (this.status === 'unloaded' || this.replacing || this.needsReopen) throw new Error('現在はチャットを編集できません。');
    const room = this.current.rooms.find(item => item.id === scope.roomId && !item.deletedAt && item.id !== diagnosticIds.room);
    if (!room || !this.chatBranch(scope)) throw new Error('ルームまたは分岐を開けません。');
    return room;
  }

  private validateDraftActor(room: Dataset['rooms'][number], id: string | null) {
    if (id !== null && !room.snapshot.cast.some(member => member.characterId === id && member.control === 'user-only')) {
      throw new Error('下書きの担当が無効です。');
    }
  }

  private updateChatDraft(scope: ConversationScope, input: string, composer: DraftComposer, time: string, messageId?: string) {
    const drafts = this.current.drafts;
    const index = drafts.findIndex(item => item.roomId === scope.roomId && item.branchId === scope.branchId && item.deletedAt === null);
    const prior = drafts[index];
    if (prior?.input === input && encode(prior.composer) === encode(composer)) return drafts;
    const metadata = prior ? { id: prior.id, createdAt: prior.createdAt, updatedAt: touch(prior.updatedAt, time), deletedAt: null }
      : recordMeta(crypto.randomUUID(), time);
    if (!prior && (metadata.id === messageId || this.hasRecordId(metadata.id))) throw new Error('下書きIDが重複しています。');
    const record = { ...metadata, roomId: scope.roomId, branchId: scope.branchId, input, composer: structuredClone(composer) };
    if (!draftRule(record)) throw new Error('下書きの形式が不正です。');
    const next = [...drafts];
    if (index < 0) next.push(record);
    else next[index] = record;
    return next;
  }

  private hasRecordId(id: string) {
    return collectionNames.some(key => this.current[key].some(record => record.id === id));
  }

  private stageChat(data: Dataset) {
    this.current = data;
    this.revisionInMemory++;
    if (!this.active && this.status !== 'failed') this.status = 'dirty';
  }

  chatSent(scope: ConversationScope) {
    const linked = sentInputRecords(this.durable.data.generations.filter(row => row.roomId === scope.roomId));
    const hidden = this.uncommittedReplies(scope);
    return this.history().confirmed(scope).flatMap(message => {
      const wire = message.sent ?? linked.get(message.id);
      return wire && !hidden.has(message.id) ? [{ ...wire }] : [];
    });
  }

  chatInputRecord(message: Message) {
    if (message.sent) return { status: 'recorded' as const, wire: { ...message.sent } };
    let first;
    for (const candidate of this.durable.data.generations) {
      if (candidate.roomId !== message.roomId || candidate.branchId !== message.branchId || candidate.deletedAt || !candidate.turn) continue;
      const input = candidate.turn.inputs.find(link => link.messageId === message.id);
      const wire = input && input.requestIndex !== null && candidate.request[input.requestIndex];
      if (!wire || candidate.turn.dispatch === 'prepared' || candidate.nativeEnd === 'not-started') continue;
      first ??= { ...wire };
      if (candidate.turn.dispatch === 'responded') return { status: 'responded' as const, wire: first };
    }
    return first ? { status: 'attempted' as const, wire: first } : undefined;
  }

  checkpointOptions() {
    return this.current.checkpoints.filter(point => point.deletedAt === null)
      .map(({ id, label, revision }) => ({ id, label, revision }));
  }

  get dataVersion(): number { return this.revisionInMemory; }

  readCharacter(id: string): Character | undefined {
    const value = this.current.characters.find(character => character.id === id);
    return value ? structuredClone(value) : undefined;
  }

  characterRows() {
    const counts = new Map<string, number>();
    for (const variant of this.current.variants) {
      if (variant.deletedAt === null) counts.set(variant.characterId, (counts.get(variant.characterId) ?? 0) + 1);
    }
    return this.current.characters.map(({ id, profile, tags, favorite, appearance, updatedAt, deletedAt }) => ({
      id, name: profile.name, aliases: profile.aliases, intro: Array.from(profile.description.slice(0, 480)).slice(0, 120).join(''),
      iconId: appearance.iconId, tags: [...tags], favorite, updatedAt, deletedAt, variants: counts.get(id) ?? 0,
    }));
  }

  variantsFor(characterId: string): Dataset['variants'] {
    return structuredClone(this.current.variants.filter(variant => variant.characterId === characterId));
  }

  worldOptions() {
    return this.current.worlds.filter(world => world.deletedAt === null && world.id !== diagnosticIds.world).map(({ id, name }) => ({ id, name }));
  }

  worldRecord(id: string) {
    const value = this.current.worlds.find(world => world.id === id && id !== diagnosticIds.world);
    return value ? structuredClone(value) : undefined;
  }

  worldRows() {
    const variants = new Map<string, number>();
    const scenarios = new Map<string, number>();
    for (const item of this.current.variants) if (item.deletedAt === null) variants.set(item.worldId, (variants.get(item.worldId) ?? 0) + 1);
    for (const item of this.current.scenarios) if (item.deletedAt === null) scenarios.set(item.worldId, (scenarios.get(item.worldId) ?? 0) + 1);
    return this.current.worlds.filter(item => item.id !== diagnosticIds.world).map(item => ({
      id: item.id, name: item.name, intro: (item.details.intro || item.description).slice(0, 180), deletedAt: item.deletedAt,
      updatedAt: item.updatedAt, scenarios: scenarios.get(item.id) ?? 0, variants: variants.get(item.id) ?? 0,
    }));
  }

  worldLinks(id: string) {
    const characters = index(this.current.characters);
    return {
      scenarios: this.current.scenarios.filter(item => item.worldId === id && item.deletedAt === null)
        .map(({ id, name }) => ({ id, name })),
      variants: this.current.variants.filter(item => item.worldId === id && item.deletedAt === null)
        .map(item => ({ id: item.id, name: characters.get(item.characterId)?.profile.name ?? item.characterId })),
      rooms: this.current.rooms.filter(item => item.snapshot.world.id === id && item.deletedAt === null).length,
      lore: this.current.loreBooks.filter(item => item.worldId === id && item.deletedAt === null).map(({ id, name }) => ({ id, name })),
    };
  }

  scenarioRecord(id: string) {
    const value = this.current.scenarios.find(scenario => scenario.id === id && id !== diagnosticIds.scenario);
    return value ? structuredClone(value) : undefined;
  }

  scenarioRows() {
    const worlds = index(this.current.worlds);
    const episodes = new Map<string, number>();
    const rooms = new Map<string, number>();
    const images = new Map<string, string[]>();
    const characters = index(this.current.characters);
    const variants = index(this.current.variants);
    for (const member of this.current.casts) {
      if (member.deletedAt !== null) continue;
      const base = characters.get(member.characterId);
      const variant = member.variantId === null ? undefined : variants.get(member.variantId);
      const image = variant?.appearance.iconId ?? base?.appearance.iconId;
      if (!image) continue;
      const values = images.get(member.scenarioId) ?? [];
      if (values.length < 4) values.push(image);
      images.set(member.scenarioId, values);
    }
    for (const item of this.current.episodes) if (item.deletedAt === null) episodes.set(item.scenarioId, (episodes.get(item.scenarioId) ?? 0) + 1);
    for (const item of this.current.rooms) {
      if (item.deletedAt !== null || item.id === diagnosticIds.room) continue;
      const id = item.snapshot.scenario.id;
      rooms.set(id, (rooms.get(id) ?? 0) + 1);
    }
    return this.current.scenarios.filter(item => item.id !== diagnosticIds.scenario).map(item => ({
      id: item.id, name: item.name, worldId: item.worldId, world: worlds.get(item.worldId)?.name ?? item.worldId,
      intro: (item.listing.intro || item.premise).slice(0, 260), tags: [...item.listing.tags], coverId: item.listing.coverId,
      favorite: item.listing.favorite, updatedAt: item.updatedAt, deletedAt: item.deletedAt,
      episodes: episodes.get(item.id) ?? 0, rooms: rooms.get(item.id) ?? 0, icons: images.get(item.id) ?? [],
    }));
  }

  scenarioContext(id: string): Dataset {
    const scenario = this.current.scenarios.find(item => item.id === id && id !== diagnosticIds.scenario);
    if (!scenario) return emptyDataset();
    const casts = this.current.casts.filter(item => item.scenarioId === id);
    const episodes = this.current.episodes.filter(item => item.scenarioId === id);
    const characterIds = new Set(casts.map(item => item.characterId));
    for (const episode of episodes) for (const segment of episode.details.segments) {
      if (segment.speakerId) characterIds.add(segment.speakerId);
    }
    return structuredClone({
      ...emptyDataset(), scenarios: [scenario], worlds: this.current.worlds.filter(item => item.id === scenario.worldId),
      casts, characters: this.current.characters.filter(item => characterIds.has(item.id)),
      variants: this.current.variants.filter(item => item.worldId === scenario.worldId && characterIds.has(item.characterId)),
      episodes,
    });
  }

  imageOptions() {
    return this.current.assets.filter(item => item.roomId === null && item.deletedAt === null)
      .map(({ id, mime }) => ({ id, mime }));
  }

  readAsset(id: string): Asset | undefined {
    const asset = this.current.assets.find(item => item.id === id && item.roomId === null && item.deletedAt === null);
    return asset ? { ...asset } : undefined;
  }

  async open(): Promise<void> {
    if (this.status !== 'unloaded' || this.active) throw new Error('Storage already opened or opening');
    this.active = this.port.load().then(saved => {
      this.durable = saved;
      this.current = saved.data;
      this.revisionInMemory++;
      this.status = 'saved';
    });
    try { await this.active; } finally { this.active = undefined; }
  }

  edit(apply: (draft: Dataset) => void, actor: 'user' | 'ai' = 'user'): void {
    if (this.status === 'unloaded' || this.replacing || this.needsReopen) throw new Error('Storage is not open for edits');
    const draft = this.snapshot();
    apply(draft);
    decodeDataset(draft);
    this.validateEdit(draft, actor);
    this.current = structuredClone(draft);
    this.revisionInMemory++;
    if (!this.active) this.status = 'dirty';
  }

  beginGeneration(): () => void {
    if (this.generating || this.replacing || this.needsReopen || this.status === 'unloaded') {
      throw new Error('Storage is busy or unavailable for generation');
    }
    this.generating = true;
    return () => { this.generating = false; };
  }

  async readRevision(revision: number): Promise<Dataset> {
    return (await this.port.load(revision)).data;
  }

  async restore(replacement: Dataset, expectedRevision: number, checkpointId: string, time: string): Promise<void> {
    const validated = decodeDataset(structuredClone(replacement));
    if (this.status === 'unloaded' || this.replacing || this.generating || this.needsReopen || this.revision !== expectedRevision) throw new Error('Restore preview is stale');
    if (this.nativeEndUnknown) throw new Error('Confirm host restart before restoring data');
    this.replacing = true;
    try {
      await this.flushPending();
      this.status = 'saving';
      const checkpoint = {
        id: checkpointId, reason: 'before-restore' as const, label: '復元前', revision: this.revision,
        createdAt: time, updatedAt: time, deletedAt: null,
      };
      const protectedData = decodeDataset({
        ...this.current, checkpoints: [...this.current.checkpoints, checkpoint],
      });
      const finalData = decodeDataset({ ...validated, checkpoints: protectedData.checkpoints });
      const protection = await this.port.commit({
        expectedRevision: this.revision, operationId: this.operationId(),
        changes: changesBetween(this.durable.data, protectedData),
      });
      this.durable = { revision: protection, data: protectedData };
      this.current = protectedData;
      const revision = await this.port.commit({
        expectedRevision: protection, operationId: this.operationId(),
        changes: changesBetween(protectedData, finalData),
      });
      this.durable = { revision, data: finalData };
      this.current = finalData;
      this.revisionInMemory++;
      this.restoreCount++;
      this.status = 'saved';
    } catch (error) {
      this.status = 'failed';
      // A transport error may follow a successful atomic commit. Reconcile only if readable.
      if (!this.pending) {
        try {
          const head = await this.port.load();
          if (head.revision > this.revision) {
            // Keep the known-safe state available. A fresh session can inspect the durable head.
            throw new Error('Storage revision advanced during restore');
          }
        } catch {
          this.needsReopen = true;
          throw new Error('Restore outcome could not be verified. Reopen storage after exporting the current snapshot.');
        }
      }
      throw error;
    } finally {
      this.replacing = false;
    }
  }

  private validateEdit(draft: Dataset, actor: 'user' | 'ai'): void {
    const rooms = index(draft.rooms);
    for (const room of this.current.rooms) {
      const next = rooms.get(room.id);
      if (!next || encode(next.snapshot) !== encode(room.snapshot)) throw new Error('Room snapshot is immutable');
    }
    const messages = index(draft.messages);
    const existingMessages = index(this.current.messages);
    for (const message of this.current.messages) {
      const next = messages.get(message.id);
      if (!next || encode({ ...next, deletedAt: message.deletedAt, updatedAt: message.updatedAt }) !== encode(message)) {
        throw new Error('Confirmed history is immutable');
      }
    }
    const generations = index(draft.generations);
    for (const prior of this.current.generations) {
      if (!prior.turn) continue;
      validateGenerationChange(prior, generations.get(prior.id));
    }
    const recorded = index(draft.memories);
    for (const old of this.current.memories) {
      if (old.memo && encode(old)!==encode(recorded.get(old.id))) throw new Error('Fixed memory history is protected');
    }
    if (actor === 'ai') {
      if (draft.messages.some(item => !existingMessages.has(item.id) || item.deletedAt !== existingMessages.get(item.id)?.deletedAt)) {
        throw new Error('Only the user can confirm or delete history');
      }
      const memories = index(draft.memories);
      for (const memory of this.current.memories.filter(item => item.userConfirmed)) {
        if (encode(memories.get(memory.id)) !== encode(memory)) {
          throw new Error('User-confirmed memory is protected');
        }
      }
      const previous = new Map(this.current.memories.map(item => [item.id, item]));
      if (draft.memories.some(item => item.userConfirmed && !previous.get(item.id)?.userConfirmed)) {
        throw new Error('Only the user can confirm memory');
      }
    }
  }

  autosave(delayMs = 300): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch(() => { /* state remains failed and the data can be retried */ });
    }, delayMs);
  }

  flush(): Promise<void> {
    if (this.replacing || this.needsReopen) return Promise.reject(new Error('Storage is not open for saves'));
    return this.flushPending();
  }

  private flushPending(): Promise<void> {
    if (this.status === 'unloaded') return Promise.reject(new Error('Storage has not been loaded'));
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.active) return this.active;
    this.status = 'saving';
    this.active = this.drain().then(() => { this.status = 'saved'; }, (error: unknown) => {
      this.status = 'failed';
      throw error;
    }).finally(() => { this.active = undefined; });
    return this.active;
  }

  private async drain(): Promise<void> {
    while (true) {
      if (!this.pending) {
        const snapshot = this.current;
        const changes = changesBetween(this.durable.data, snapshot);
        if (changes.length === 0) return;
        this.pending = { snapshot, batch: { expectedRevision: this.revision, operationId: this.operationId(), changes } };
      }
      const { snapshot, batch } = this.pending;
      const revision = await this.port.commit(batch);
      this.durable = { revision, data: snapshot };
      this.pending = undefined;
    }
  }
}

function validateGenerationChange(prior: Generation, next: Generation | undefined): void {
  const sameRequest = next?.request === prior.request || (next?.request.length === prior.request.length &&
    prior.request.every((message, index) => message.role === next.request[index]?.role && message.content === next.request[index]?.content));
  if (!next || next.roomId !== prior.roomId || next.branchId !== prior.branchId || next.createdAt !== prior.createdAt || !sameRequest) {
    throw new Error('Generation request and result are immutable');
  }
  if (!prior.turn) return;
  const dispatchOrder = ['prepared', 'attempted', 'responded'];
  if (!next.turn || encode(next.turn.inputs) !== encode(prior.turn.inputs) || encode(next.turn.basis) !== encode(prior.turn.basis) ||
      encode(next.turn.historyIds ?? null) !== encode(prior.turn.historyIds ?? null) || next.turn.format !== prior.turn.format ||
      dispatchOrder.indexOf(next.turn.dispatch) < dispatchOrder.indexOf(prior.turn.dispatch) ||
      (prior.turn.resolution !== 'open' && encode(next.turn) !== encode(prior.turn)) ||
      (!['pending', 'streaming'].includes(prior.state) && (next.state !== prior.state || next.raw !== prior.raw || encode(next.audit ?? null) !== encode(prior.audit ?? null) || encode(next.stop ?? null) !== encode(prior.stop ?? null)))) {
    throw new Error('Generation request and result are immutable');
  }
}
