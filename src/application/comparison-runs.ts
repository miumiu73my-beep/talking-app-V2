import { excerptStages, excerptRoom, excerptInputs, isExcerpt, memoRoom, comparisonCases, isMemoComparison } from './memo-fixture.ts';
import { isSettingsStage, settingsInputs, settingsRoom } from './settings-fixture.ts';
import { harborFixture, trialRecord, resolvedCount } from './harbor-fixture.ts';
import { historyRoom, longFixture, seedCount } from './daily-fixture.ts';
import { defaultContext } from '../llm/context-budget.ts';
import { adjustedReview } from './comparison-adjustment.ts';
import { generalSteps, conversation, followingLines, isFinalTrial, r11Trial } from './comparison-final.ts';
import { isModelTrial, modelCheck } from './comparison-model.ts';
import type { ModelEvent, ModelReview } from './comparison-model.ts';
import { isThoughtTrial, thoughtScenarios } from './comparison-thought.ts';
import { reevaluateHarbor, suiteReview, unquotedLines } from './comparison-reevaluation.ts';
import { evaluate, evaluateStop, humanRule } from './comparison-evaluation.ts';
import type { Human } from './comparison-evaluation.ts';
import { emptyLegacyHost, extraDefaults, ratingRule } from './comparison-record.ts';
import type { Host, Rating } from './comparison-record.ts';
import { buildReport, checkRating } from './comparison-report.ts';
import { sameSamplerStudy, oldBatch, v3Batch, v4Batch, batchRule, isSuite, isFiveTrial, isPromptTrial, isRevision, isStopTrial, makeBatch, validatePlans } from './comparison-plan.ts';
import type { Batch, Mode, Attempt, TrialFormat } from './comparison-plan.ts';
import { encode, encodeJournal, JournalReplay } from '../core/domain/changes.ts';
import { inputModes } from '../core/domain/conversation.ts';
import { dataset } from '../core/domain/dataset.ts';
import { array, id, integer, object, oneOf, text } from '../core/domain/schema.ts';
import type { Rule, Shape } from '../core/domain/schema.ts';
import { decodeDataset } from '../core/domain/validate.ts';
import { comparisonInput } from '../diagnostics/comparison-schema.ts';
import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import { isSamplerTrial, samplerTrialHost, focusInputs, isSampler, samplerHost } from './comparison-sampler.ts';
import { recordMeta, touch } from './catalog-record.ts';
import { comparisonRoom } from './comparison-room.ts';
import type { ComparisonHead, ComparisonPort } from './ports/comparisons.ts';
import { StorageConflict } from './ports/storage.ts';
import { Saves } from './saves.ts';

declare const __BUILD_SHA__: string | null;
const progress = object({ inputId: id, repetition: integer, state: oneOf('ready', 'paused', 'completed') });
const fields = { roomId: id, branchId: id, scenarioId: id, scenarioVersion: integer,
  inputs: array(comparisonInput), criteria: array(text), progress, data: dataset };
const classic = object(fields);
const automated = object({ ...fields, normal: trialRecord });
const run: Rule<Shape<typeof classic> & { normal?: Shape<typeof trialRecord> }> =
  (value): value is Shape<typeof run> => classic(value) || automated(value);
const legacy = object({ version: oneOf(1), runs: array(run) });
const previous = object({ version: oneOf(2), runs: array(run), batches: array(oldBatch) });
const v3 = object({ version: oneOf(3), runs: array(run), batches: array(v3Batch), ratings: array(ratingRule) });
const v4 = object({ version: oneOf(4), runs: array(run), batches: array(v4Batch), ratings: array(ratingRule) });
const archive = object({ version: oneOf(5), runs: array(run), batches: array(batchRule), ratings: array(ratingRule) });
type Run = Shape<typeof run>;
export type HarborRun = Run & { normal: Shape<typeof trialRecord> };
type Progress = Shape<typeof progress>;

// Synthetic assistant lines have no generation. Prove their origin against the
// shipped fixture (never against a user-supplied flag or the stored text alone).
function publicFixture(item:Run) {
  const stage = item.normal?.integration?.stage;
  const base = isExcerpt(stage) ? excerptRoom() : stage==='memory' || isMemoComparison(stage) ? memoRoom(0) :
    stage==='history' || stage==='batch' ? historyRoom() : undefined;
  const fixture = !item.normal && comparisonScenarios(item.scenarioVersion===2 ? 2 : 1).find(s=>s.id===item.scenarioId);
  const expected = base?.data.messages ?? (fixture ? comparisonRoom(fixture,'natural').data.messages : []);
  const rows = new Map<string,{content:string; trialId?:string}>();
  expected.forEach((row,i)=>{
    const actual = item.data.messages[i];
    if (row.origin==='ai' && row.sent && actual?.origin==='ai' && !actual.generationId &&
        row.sent.content===actual.sent?.content) rows.set(actual.id,{content:row.sent.content});
  });
  // A-2-6/C20 retain unadopted replies inside the isolated comparison only.
  // Link them back to their measured request for the same privacy check.
  if (!item.normal) item.data.messages.forEach((m,i)=>{
    if (m.origin!=='ai' || m.generationId || !m.sent || rows.has(m.id)) return;
    const user = item.data.messages[i-1];
    const matches = item.data.generations.filter(g=>g.turn?.inputs.some(l=>l.messageId===user?.id) &&
      g.stop?.kept===m.sent?.content);
    if (matches.length===1) rows.set(m.id,{content:m.sent.content,trialId:matches[0]!.id});
  });
  return rows;
}

function memoCases(compare:boolean) {
  return compare ? comparisonCases : longFixture.inputs.map((_,i)=>({stage:'memory' as const,question:i+1}));
}

function decode(payload: string) {
  const parsed: unknown = JSON.parse(payload);
  const earlier = legacy(parsed) ? { version: 2, runs: parsed.runs, batches: [] } : parsed;
  const measured = previous(earlier) ? { version: 3, runs: earlier.runs, ratings: [], batches: earlier.batches.map(plan => ({
    ...plan, settings: { ...plan.settings, commit: null },
    host: emptyLegacyHost(),
    results: plan.results.map(result => ({ ...result, metrics: null, saves: [] })),
  })) } : earlier;
  const fourth = v3(measured) ? { ...measured, version: 4, batches: measured.batches.map(plan => ({
    ...plan, host: { ...extraDefaults, ...plan.host },
    settings: { ...plan.settings, promptVersion: null, inputVersion: null, stopVersion: null },
    results: plan.results.map(result => ({ ...result, evaluation: null, human: null, first: null })),
  })) } : measured;
  const value = v4(fourth) ? { ...fourth, version: 5, batches: fourth.batches.map(plan => ({
    ...plan, host: { ...plan.host, nThreads: null },
  })) } : fourth;
  if (!archive(value)) throw new Error('Invalid comparison archive');
  const continuous = new Set(value.batches.filter(b => b.mode === 'C20').map(b => b.steps[0]?.roomId));
  const rooms = new Set<string>();
  for (const item of value.runs) {
    const data = decodeDataset(item.data);
    const room = data.rooms[0];
    const stage = item.normal?.integration?.stage;
    const long = isExcerpt(stage) || stage === 'history' || stage === 'batch' || stage === 'memory' || isMemoComparison(stage);
    const expected = isExcerpt(stage) ? excerptInputs : stage==='memory' || isMemoComparison(stage) ? longFixture.inputs.filter(i=>i.id===item.inputs[0]?.id) :
      isSettingsStage(stage) ? settingsInputs[stage] : long ? longFixture.inputs : harborFixture.inputs;
    const user = room?.snapshot.cast.find(member => member.control === 'user-only');
    if (rooms.has(item.roomId) || data.rooms.length !== 1 || room?.id !== item.roomId || room.activeBranchId !== item.branchId ||
        !user || item.scenarioVersion < 1 || !item.criteria.length || item.progress.repetition < 1 ||
        (item.normal ? item.scenarioId !== (isSettingsStage(stage) ? room.snapshot.scenario.id : 'harbor') || room.defaultThought !== 'P2' ||
          (stage && (item.normal.context !== defaultContext || room.snapshot.scenario.roleplay.preset !== 'standard' ||
          (long && data.messages.length < seedCount))) ||
          item.inputs.length !== expected.length || item.inputs.some((input,i) =>
            input.body !== expected[i]?.body || input.mode !== expected[i]?.mode) :
          continuous.has(item.roomId) ? item.inputs.length !== conversation.inputs.length :
          item.inputs.length !== inputModes.length || new Set(item.inputs.map(row => row.mode)).size !== inputModes.length) ||
        !item.inputs.some(row => row.id === item.progress.inputId) ||
        new Set(item.inputs.map(row => row.id)).size !== item.inputs.length ||
        item.inputs.some(row => row.actorId !== (row.mode === 'direction' ? null : user.characterId))) {
      throw new Error('Invalid comparison run');
    }
    rooms.add(item.roomId);
  }
  for (const row of value.runs) {
    const meta = row.normal?.integration;
    if (!meta) continue;
    const pair = value.runs.filter(r=>r.normal?.integration?.group === meta.group);
    if (isExcerpt(meta.stage)) {
      if (pair.length!==2 || !excerptStages.every((stage,i)=>pair.some(r=>
        r.normal?.integration?.stage===stage && r.normal.windowStats && (i!==0 || r.roomId===meta.group))))
        throw new Error('Invalid F-3 pair');
      continue;
    }
    if (isMemoComparison(meta.stage)) {
      if (pair.length!==comparisonCases.length || !comparisonCases.every((c,i)=>pair.some(r=>
        r.normal?.integration?.stage===c.stage && r.normal.windowStats && r.inputs[0]?.id===longFixture.inputs[c.question-1]!.id &&
        (i!==0 || r.roomId===meta.group)))) throw new Error('Invalid F-2 comparison');
      continue;
    }
    if (meta.stage==='memory') {
      if (pair.length!==3 || !longFixture.inputs.every((input,i)=>pair.some(r=>
        r.normal?.integration?.stage==='memory' && r.normal.windowStats && r.inputs[0]?.id===input.id &&
        (i!==0 || r.roomId===meta.group)))) throw new Error('Invalid F-2 trial');
      continue;
    }
    if (meta.stage === 'batch') {
      if (pair.length !== 1 || row.roomId !== meta.group || !row.normal?.windowStats)
        throw new Error('Invalid F-1 trial');
      continue;
    }
    if (row.normal?.windowStats) throw new Error('Unexpected F-1 measurements');
    const [first,second] = isSettingsStage(meta.stage) ? ['minimal','standard'] : ['conversation','history'];
    if (pair.length !== 2 || !pair.some(r=>r.roomId === meta.group && r.normal?.integration?.stage === first) ||
        !pair.some(r=>r.normal?.integration?.stage === second)) throw new Error('Invalid trial room pair');
  }
  validatePlans(value.batches, value.runs);
  return value;
}

// Only the fixed history has sent records. The measured input and candidate
// are never adopted into the starting context of the following trial.
function clearAttempt(item: Run) {
  item.data.messages = item.data.messages.filter(message => message.sent !== null);
  item.data.generations = [];
  item.data.drafts = [];
}

type StepAction = (saves: Saves, scope: { roomId: string; branchId: string },
  input: Run['inputs'][number], messageId: string, priorReplies: string[]) => Promise<Attempt | null>;

export class ComparisonRuns {
  private ratings: Rating[] = [];
  private batches: Batch[] = [];
  private readonly port: ComparisonPort;
  private readonly normal: Saves;
  private runs: Run[] | undefined;
  private revision = 0;
  private pending: ComparisonHead | undefined;
  private busy = false;

  constructor(port: ComparisonPort, normal: Saves) {
    this.port = port;
    this.normal = normal;
    normal.attachComparisonGuard(() => this.blocked);
  }

  get loaded() { return !!this.runs; }
  get needsRetry() { return !!this.pending && !this.busy; }

  get blocked() {
    return !this.runs || !!this.pending ||
      this.runs.some(item => item.data.generations.some(row => row.nativeEnd === 'unknown'));
  }

  async open() {
    if (this.busy || this.runs) throw new Error('Comparison storage already open');
    this.busy = true;
    try {
      const head = await this.port.read();
      const saved = head ? decode(head.payload) : { runs: [], batches: [], ratings: [] };
      this.runs = saved.runs;
      this.batches = saved.batches;
      this.ratings = saved.ratings;
      this.revision = head?.revision ?? 0;
    } finally { this.busy = false; }
  }

  private current() {
    if (!this.runs) throw new Error('Comparison storage unavailable');
    return this.runs;
  }

  list() {
    return this.current().map(({ roomId, branchId, scenarioId, scenarioVersion, progress }) =>
      ({ roomId, branchId, scenarioId, scenarioVersion, progress: { ...progress } }));
  }

  read(roomId: string) {
    const item = this.current().find(row => row.roomId === roomId);
    if (!item) throw new Error('Unknown comparison room');
    return structuredClone(item);
  }

  // Reserve the same exclusion lock as normal generation before the first await.
  private async exclusive<T>(action: () => Promise<T>, recovery = false) {
    if (this.busy || !this.runs || (!recovery && (this.normal.nativeEndUnknown || this.normal.state === 'failed'))) {
      throw new Error('Comparison storage busy or inference unconfirmed');
    }
    const release = this.normal.beginGeneration();
    this.busy = true;
    try { return await action(); }
    finally { this.busy = false; release(); }
  }

  private async save(runs: Run[], operationId: string = crypto.randomUUID(), batches = this.batches, ratings = this.ratings) {
    if (this.pending) throw new Error('Retry comparison save first');
    const payload = encode({ version: 5, runs, batches, ratings });
    const validated = decode(payload);
    this.pending = { revision: this.revision + 1, operationId, payload };
    await this.commitPending(validated);
  }

  private async commitPending(validated: Shape<typeof archive>) {
    const head = this.pending;
    if (!head) return;
    try {
      await this.port.replace(head.revision - 1, head.operationId, head.payload);
    } catch (error) {
      // A competing writer won. Never retry this edit against a newer revision.
      if (error instanceof StorageConflict) {
        this.pending = undefined;
        this.runs = undefined;
      }
      throw error;
    }
    this.runs = validated.runs;
    this.batches = validated.batches;
    this.ratings = validated.ratings;
    this.revision = head.revision;
    this.pending = undefined;
  }

  retry() {
    return this.exclusive(async () => {
      if (this.pending) await this.commitPending(decode(this.pending.payload));
    }, true);
  }

  harborHistory() {
    if (!this.loaded) return [];
    return this.current().filter((r): r is HarborRun => !!r.normal && !r.normal.integration).map(r => ({
      id: r.roomId, date: r.data.rooms[0]!.createdAt, count: resolvedCount(r.data),
    })).reverse();
  }

  harbor(id: string): HarborRun {
    const row = this.read(id);
    if (!row.normal) throw new Error('通常チャット総合試験が見つかりません。');
    return { ...row, normal: row.normal };
  }

  dailyHistory(settings = false) {
    if (!this.loaded) return [];
    const rows = this.current();
    return rows.filter(r=>r.normal?.integration?.stage === (settings ? 'minimal':'conversation')).map(r=>({
      id:r.roomId, date:r.data.rooms[0]!.createdAt,
      count:rows.filter(s=>s.normal?.integration?.group === r.roomId).reduce((sum,s)=>sum+resolvedCount(s.data),0),
    })).reverse();
  }

  dailyPair(id:string,settings = false): [HarborRun,HarborRun] {
    const first = this.harbor(id);
    const next = this.current().find(r=>r.normal?.integration?.group === id && r.normal.integration.stage === (settings ? 'standard':'history'));
    if (!next || first.normal.integration?.stage !== (settings ? 'minimal':'conversation')) throw new Error('総合試験の記録がありません。');
    return [first,this.harbor(next.roomId)];
  }

  memoHistory(compare=false,excerpt=false) {
    if (!this.loaded) return [];
    const rows = this.current();
    return rows.filter(r=>r.normal?.integration?.stage===(excerpt?'excerptOff':compare?'memoryA':'memory') && r.normal.integration.group===r.roomId)
      .map(r=>({id:r.roomId,date:r.data.rooms[0]!.createdAt,
        count:rows.filter(s=>s.normal?.integration?.group===r.roomId).reduce((n,s)=>n+resolvedCount(s.data),0)})).reverse();
  }

  excerptPair(id:string) {
    return excerptStages.map(stage=>{
      const row = this.current().find(r=>r.normal?.integration?.stage===stage && r.normal.integration.group===id);
      if (!row) throw new Error('抜粋試験が見つかりません。');
      return this.harbor(row.roomId);
    });
  }

  memoRooms(id:string,compare=false) {
    return memoCases(compare).map(({stage,question})=>{
      const row = this.current().find(r=>r.normal?.integration?.stage===stage &&
        r.normal.integration.group===id && r.inputs[0]?.id===longFixture.inputs[question-1]!.id);
      if (!row) throw new Error('固定メモ試験が見つかりません。');
      return this.harbor(row.roomId);
    });
  }

  createMemoTrial(compare=false,excerpt=false) {
    return this.exclusive(async()=>{
      const cases=excerpt ? excerptStages.map(stage=>({stage,question:0})) : memoCases(compare);
      const rooms = cases.map(c=>excerpt ? excerptRoom() : memoRoom(c.question-1));
      const group = rooms[0]!.roomId;
      const entries = rooms.map((room,i):HarborRun=>({...room,
        progress:{inputId:room.inputs[0]!.id,repetition:1,state:'ready'},
        normal:{context:defaultContext,reason:'',timings:[],reviewed:[],fallback:[],windowStats:[],
          integration:{group,stage:cases[i]!.stage,baseline:null,
            commit:typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null,original:[]}}}));
      await this.save([...this.current(),...entries]);
      return group;
    });
  }

  batchHistory() {
    if (!this.loaded) return [];
    return this.current().filter(r=>r.normal?.integration?.stage === 'batch').map(r=>({
      id:r.roomId, date:r.data.rooms[0]!.createdAt, count:resolvedCount(r.data),
    })).reverse();
  }

  createBatchTrial() {
    return this.exclusive(async () => {
      const room = historyRoom();
      room.data.rooms[0]!.defaultThought = 'P2';
      const prior = this.current().filter(r=>r.normal?.integration?.stage==='history' &&
        r.data.generations.some(g=>g.nativeEnd!=='not-started')).reverse();
      const baseline = (prior.find(r=>resolvedCount(r.data)===r.inputs.length) ?? prior[0])?.normal?.integration?.group ?? null;
      const entry: HarborRun = { ...room, progress:{inputId:room.inputs[0]!.id,repetition:1,state:'ready'},
        normal:{context:defaultContext,reason:'',timings:[],reviewed:[],fallback:[],windowStats:[],
          integration:{group:room.roomId,stage:'batch',baseline,
            commit:typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null,original:[]}} };
      await this.save([...this.current(),entry]);
      return room.roomId;
    });
  }

  createDaily(settings = false) {
    return this.exclusive(async () => {
      const first = settings ? await settingsRoom('minimal') : comparisonRoom(harborFixture,'natural');
      const second = settings ? await settingsRoom('standard') : historyRoom();
      const baseline = settings ? null : this.harborHistory().find(row=>row.count===10)?.id ?? null;
      const rooms = [first,second].map((room,index): HarborRun => {
        if (!settings) room.data.rooms[0]!.defaultThought = 'P2';
        return { ...room, progress:{inputId:room.inputs[0]!.id,repetition:1,state:'ready'},
          normal:{context:defaultContext,reason:'',timings:[],reviewed:[],fallback:[],
            integration:{group:first.roomId,stage:settings ? (index ? 'standard':'minimal') : (index ? 'history':'conversation'),baseline,
              commit:typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null,original:[]}} };
      });
      await this.save([...this.current(),...rooms]);
      return first.roomId;
    });
  }

  createHarbor() {
    return this.exclusive(async () => {
      const room = comparisonRoom(harborFixture, 'natural');
      room.data.rooms[0]!.defaultThought = 'P2';
      const entry: HarborRun = { ...room,
        normal: { context: this.normal.generationOptions()?.context ?? defaultContext, reason: '', timings: [], reviewed: [], fallback: [] },
        progress: { inputId: room.inputs[0]!.id, repetition: 1, state: 'ready' } };
      await this.save([...this.current(), entry]);
      return room.roomId;
    });
  }

  playHarbor(id: string, work: (saves: Saves, room: HarborRun) => Promise<void>) {
    return this.exclusive(async () => {
      const room = this.harbor(id);
      await this.useRoom(id, async saves => {
        await work(saves, room);
      }, undefined, room);
      // Accepted messages and timing are already durable in the same commit.
      if (this.harbor(id).normal.reason !== room.normal.reason) {
        await this.save(this.current().map(r => r.roomId === id ? room : r));
      }
    });
  }

  create(scenarioId: string) {
    return this.exclusive(async () => {
      const fixture = comparisonScenarios().find(row => row.id === scenarioId);
      if (!fixture) throw new Error('Unknown comparison scenario');
      const room = comparisonRoom(fixture);
      const first = room.inputs[0];
      if (!first) throw new Error('Missing comparison input');
      const progress: Progress = { inputId: first.id, repetition: 1, state: 'ready' };
      await this.save([...this.current(), { ...room, progress }]);
      return room.roomId;
    });
  }

  checkpoint(roomId: string, position: Progress) {
    return this.exclusive(async () => {
      this.standalone(roomId);
      const item = this.read(roomId);
      item.progress = { ...position };
      await this.save(this.current().map(row => row.roomId === roomId ? item : row));
    });
  }

  remove(roomId: string) {
    return this.exclusive(async () => {
      this.standalone(roomId);
      const next = this.current().filter(row => row.roomId !== roomId);
      if (next.length === this.current().length) throw new Error('Unknown comparison room');
      await this.save(next);
    });
  }

  reset() { return this.exclusive(() => this.save([], undefined, [], [])); }

  trials() { return this.loaded ? structuredClone(this.batches) : []; }

  report() {
    return buildReport(this.trials(), this.current(), structuredClone(this.ratings));
  }

  recordModel(id: string, kind: ModelEvent['kind'], check: ModelEvent['check'] = null) {
    return this.exclusive(async () => {
      const plan = this.plan(id);
      if (!isModelTrial(plan.mode) || (kind === 'confirmed' && (!modelCheck(check) || check.file !== plan.host.model)))
        throw new Error('モデルの照合内容を確認してください。');
      const entry = { kind, check, at: new Date().toISOString(), after: plan.results.length };
      await this.savePlan({ ...plan, modelLog: [...(plan.modelLog ?? []), entry] });
    });
  }

  review(id: string, step: number, human: Human, repeated?: boolean | null, model?: ModelReview, humanLines?: number | null) {
    return this.exclusive(async () => {
      const plan = this.plan(id);
      const target = plan.results[step];
      const stopped = target?.dynamic?.final && target.stop?.requestedAt;
      if (!humanRule(human) || (target?.outcome !== 'completed' && !stopped)) throw new Error('評価対象が不正です。');
      const results = plan.results.map((row, i) => i === step ? { ...row, human,
        ...(row.dynamic ? { dynamic: { ...row.dynamic, ...(repeated === undefined ? {} : { repeated }),
          ...(row.dynamic.final && humanLines !== undefined ? { final: { ...row.dynamic.final, humanLines } } : {}),
          ...(row.dynamic.observation && model ? { observation: { ...row.dynamic.observation, review: model } } : {}) } } : {}) } : row);
      await this.savePlan({ ...plan, results });
    });
  }

  // Add a second verdict to the saved A-5-1 evidence. Never synthesize a new
  // candidate, dispatch inference or revise a historical stop or rating.
  replayFinal() {
    return this.exclusive(async () => {
      const batches = this.trials();
      let count = 0;
      for (const plan of batches) {
        if (!isFinalTrial(plan.mode) || plan.mode === 'F10') continue;
        for (const [i, row] of plan.results.entries()) {
          const target = row.dynamic?.final;
          if (!target || target.adjustment || !row.raw || !row.stop || row.outcome !== 'completed' || !row.reevaluation) continue;
          const prior = plan.mode === 'C20' ? conversation.inputs.slice(0, i) : [];
          const { scene, input } = plan.mode === 'C20' ? { scene: conversation, input: conversation.inputs[i]! }
            : generalSteps.find(s => s.input.id === plan.steps[i]!.inputId)!;
          target.adjustment = adjustedReview(scene, input, row.raw, plan.settings.format, row.stop.kept, prior);
          count++;
        }
      }
      if (count) await this.save(this.current(), undefined, batches);
      return count;
    });
  }

  reevaluate(id: string) {
    return this.exclusive(async () => {
      const plan = this.plan(id);
      if (!isFiveTrial(plan.mode) || plan.state !== 'completed') throw new Error('完了済みの5入力試験を指定してください。');
      const scene = comparisonScenarios(2).find(s => s.id === 'harbor')!;
      const results = plan.results.map((row, i) => {
        if (row.reevaluation || !row.evaluation || !row.stop || row.outcome !== 'completed') return row;
        const input = scene.inputs.find(x => x.id === plan.steps[i]?.inputId)!;
        return { ...row, reevaluation: reevaluateHarbor(scene, input, row.raw, row.stop) };
      });
      if (results.some((row, i) => row !== plan.results[i])) await this.savePlan({ ...plan, results });
    });
  }

  rate(rating: Rating) {
    return this.exclusive(async () => {
      if (!ratingRule(rating)) throw new Error('評価形式が不正です。');
      checkRating(this.report(), rating);
      await this.save(this.current(), undefined, this.batches, [...this.ratings, rating]);
    });
  }

  private plan(id: string) {
    const plan = this.batches.find(row => row.id === id);
    if (!plan) throw new Error('試験が見つかりません。');
    return plan;
  }

  prepare(mode: Mode, scenarioId: string, inputId: string, host?: Host, harborVersion: 1 | 2 = 2, format: TrialFormat = 'number') {
    return this.exclusive(async () => {
      if (isFiveTrial(mode)) format = 'natural';
      if (mode === 'contrast' || isFiveTrial(mode)) {
        scenarioId = 'harbor';
        inputId = 'harbor-dialogue';
        harborVersion = 2;
        host ??= samplerHost('B');
      }
      if (isSamplerTrial(mode) || isSuite(mode) || isThoughtTrial(mode)) {
        harborVersion = 2;
        format = mode === 'suiteA' || r11Trial(mode) ? 'number' : 'natural';
        host ??= isSamplerTrial(mode) ? samplerTrialHost(mode) : samplerHost('B');
      }
      const all = isSamplerTrial(mode) || isThoughtTrial(mode) || isSuite(mode) || mode === 'standard' || mode === 'detailed';
      const focus = isSampler(mode);
      const rooms = (mode === 'C20' ? [conversation] : isThoughtTrial(mode) ? thoughtScenarios() : comparisonScenarios(focus ? 2 : harborVersion))
        .filter(row => focus ? focusInputs.some(f => f.scenario === row.id) : all || row.id === scenarioId);
      const prepared = rooms.map(fixture => {
        const item = comparisonRoom(fixture, format);
        const first = isThoughtTrial(mode) ? item.inputs.find(i => i.mode === 'thought')!.id : focus ? focusInputs.find(f => f.scenario === fixture.id)!.input : all ? item.inputs[0]!.id : inputId;
        const progress: Progress = { inputId: first, repetition: 1, state: 'ready' };
        return { ...item, progress };
      });
      const plan = makeBatch(mode, prepared, inputId, host ?? (focus ? samplerHost(mode) : undefined), format);
      await this.save([...this.current(), ...prepared], undefined, [...this.batches, plan]);
      return plan.id;
    });
  }

  private savePlan(plan: Batch, runs = this.current()) {
    return this.save(runs, undefined, this.batches.map(row => row.id === plan.id ? plan : row));
  }

  end(id: string) {
    return this.exclusive(async () => {
      const plan = this.plan(id);
      if (plan.state !== 'completed') await this.savePlan({ ...plan, state: 'ended' });
    });
  }

  execute(id: string, action: StepAction, interrupted: () => boolean, changed: () => void) {
    return this.exclusive(async () => {
      const initial = this.plan(id);
      if (initial.state === 'completed' || initial.state === 'ended') throw new Error('終了済みです。');
      // A saved response may still be waiting for its progress write after a crash.
      // Finalize that step first so a later condition cannot take its sequence number.
      if (isSamplerTrial(initial.mode) || isSuite(initial.mode) || isThoughtTrial(initial.mode)) {
        for (const other of this.batches) {
          const sameGroup = isSamplerTrial(initial.mode) ? sameSamplerStudy(initial, other) : isSuite(initial.mode) ? isSuite(other.mode) : isThoughtTrial(other.mode);
          if (other.id === id || !sameGroup || other.state !== 'paused' || other.settings.commit !== initial.settings.commit) continue;
          const next = other.steps[other.results.length];
          if (next && this.read(next.roomId).data.generations.some(g =>
            g.turn?.dispatch !== 'prepared' && !other.results.some(r => r.generationId === g.id))) {
            throw new Error('試験履歴から進捗未確定の比較を先に再開してください。');
          }
        }
      }
      // Persist a resumable state before dispatch. Running is deliberately volatile.
      if (initial.state === 'ready') await this.savePlan({ ...initial, state: 'paused' });
      const fixtures = isThoughtTrial(initial.mode) ? thoughtScenarios() : [...comparisonScenarios(), ...comparisonScenarios(2)];
      let lastRoom: string | undefined;
      while (!interrupted() && !this.blocked) {
        const plan = this.plan(id);
        const index = plan.results.length;
        const step = plan.steps[index];
        if (!step) break;
        const room = this.read(step.roomId);
        const input = room.inputs.find(row => row.id === step.inputId);
        if (!input) throw new Error('固定入力が見つかりません。');
        const writes: number[] = [];
        const privacy = isThoughtTrial(plan.mode);
        const followup = privacy && input.mode === 'dialogue';
        const previous = plan.results[index - 1];
        const skipped = followup && (previous?.outcome !== 'completed' || !previous.stop?.kept.trim());
        // Check the outgoing history against the committed results, independently of the live room.
        const continuous = plan.mode === 'C20';
        const priorReplies = continuous ? plan.results.flatMap(r =>
          r.outcome === 'completed' && r.stop?.kept.trim() ? [r.stop.kept] : []) : [];
        const attempt: Attempt | null = skipped
          ? { outcome: 'failed', generationId: null, raw: '', issues: ['missingReply'], metrics: null, saves: [] }
          : await this.useRoom(room.roomId, (saves, scope) =>
            action(saves, scope, input, plan.id + '-' + index, priorReplies), writes);
        if (!attempt) break;
        const { audit, reasoningDelta, finalAudit, ...result } = attempt;
        const item = this.read(room.roomId);
        // Keep the durable gate even when a stopped/error result has been counted.
        if ((continuous || (privacy && !followup)) && result.outcome === 'completed' && result.stop?.kept.trim()) {
          // Synthetic context only. Even malformed replies are studied without adopting them
          // as user-approved chat messages or bypassing the ordinary candidate gate.
          const content = result.stop.kept;
          item.data.messages.push({ ...recordMeta(crypto.randomUUID(), new Date().toISOString()),
            roomId: item.roomId, branchId: item.branchId, sequence: item.data.messages.length,
            origin: 'ai', state: 'confirmed', generationId: null, editedFromId: null,
            display: [{ kind: 'narration', speakerId: null, text: content }], sent: { role: 'assistant', content } });
        } else if (!continuous && !item.data.generations.some(row => row.nativeEnd === 'unknown')) clearAttempt(item);
        const fixture = fixtures.find(f => f.id === room.scenarioId && f.version === room.scenarioVersion);
        const noPrefix = result.stop?.decision === 'user-line' && !result.stop.kept && result.stop.sdkEndAt;
        const evaluation = fixture && (result.outcome === 'completed' || noPrefix)
          ? evaluate(fixture, input, result.raw, plan.settings.format, isFiveTrial(plan.mode)) : null;
        if (evaluation && result.stop && fixture) {
          if (isStopTrial(plan.mode) || isPromptTrial(plan.mode)) evaluation.version = 'A-2-3.1';
          evaluateStop(evaluation, fixture, input, result.raw, result.stop);
        }
        const first = result.metrics ? lastRoom !== room.roomId : null;
        if (result.metrics) lastRoom = room.roomId;
        const issues = evaluation ? result.issues.filter(k => k !== 'suspect') : result.issues;
        if (evaluation?.flags.suspect) issues.push('suspect');
        const adjustment = plan.mode === 'F10' && fixture && evaluation
          ? adjustedReview(fixture, input, result.raw, plan.settings.format, result.stop?.kept ?? result.raw) : undefined;
        const sampler = isSamplerTrial(plan.mode);
        const suite = (sampler || isSuite(plan.mode)) && fixture ? {
          ...(sampler ? { dynamic: {
            order: 1 + this.batches.reduce((n, p) => n + (sameSamplerStudy(plan, p) ? p.results.length : 0), 0),
            unquotedLines: adjustment?.raw.unquoted ?? (r11Trial(plan.mode) ? [] : unquotedLines(fixture, result.raw)), repeated: null,
            ...(isFinalTrial(plan.mode) ? { final: { ...(adjustment ? { adjustment } : {}), audit: finalAudit ?? null, humanLines: null,
              followingLines: result.stop?.kept ? followingLines(fixture, result.stop.kept, r11Trial(plan.mode)) : null } } : {}),
            ...(isModelTrial(plan.mode) ? { observation: { reasoningDelta: reasoningDelta ?? null, review: null } } : {}),
          } } : { suite: {
            order: 1 + this.batches.reduce((n, p) => n + (isSuite(p.mode) ? p.results.length : 0), 0),
            unquotedLines: plan.settings.format === 'natural' ? unquotedLines(fixture, result.raw) : [],
          } }),
          ...(evaluation ? { reevaluation: adjustment?.evaluation ?? suiteReview(fixture, input, result.raw, plan.settings.format,
            result.stop?.kept ?? result.raw) } : {}),
        } : {};
        const evidence = privacy && fixture ? {
          privacy: { order: 1 + this.batches.reduce((n, p) => n + (isThoughtTrial(p.mode) ? p.results.length : 0), 0),
            unquotedLines: unquotedLines(fixture, result.raw), audit: audit ?? null, skipped },
          ...(evaluation && result.stop ? { reevaluation: suiteReview(fixture, input, result.raw, plan.settings.format,
            result.stop.kept) } : {}),
        } : {};
        const revision = isPromptTrial(plan.mode) && fixture && result.stop && evaluation
          ? { reevaluation: reevaluateHarbor(fixture, input, result.raw, result.stop, isRevision(plan.mode)) } : {};
        const results = [...plan.results, { ...result, issues, saves: writes, human: null, evaluation, first, ...revision, ...suite, ...evidence }];
        const state = results.length === plan.steps.length ? 'completed' : 'paused';
        item.progress = { inputId: step.inputId, repetition: step.repetition, state };
        await this.savePlan({ ...plan, results, state }, this.current().map(row => row.roomId === item.roomId ? item : row));
        changed();
        // Do not keep submitting requests after a failed model load or inference.
        if (isModelTrial(plan.mode) && result.outcome !== 'completed') break;
      }
    });
  }

  private standalone(roomId: string) {
    if (this.current().some(r => r.roomId === roomId && r.normal) || this.batches.some(plan => plan.steps.some(step => step.roomId === roomId))) {
      throw new Error('試験中の設定は変更できません。');
    }
  }

  // The existing Saves/Chat/Generate path sees exactly one isolated dataset.
  // Commit every step, including the unknown-native-end marker, before returning.
  withRoom<T>(roomId: string, use: (saves: Saves, scope: { roomId: string; branchId: string }) => Promise<T>) {
    return this.exclusive(() => {
      this.standalone(roomId);
      return this.useRoom(roomId, use);
    });
  }

  private async useRoom<T>(roomId: string,
    use: (saves: Saves, scope: { roomId: string; branchId: string }) => Promise<T>, writes?: number[], harbor?: HarborRun) {
    const item = harbor ?? this.read(roomId);
    let live = true;
    const saves = new Saves({
      load: async () => ({ revision: this.revision, data: item.data }),
      commit: async batch => {
        if (!live || batch.expectedRevision !== this.revision) throw new StorageConflict();
        const started = performance.now();
        const replay = new JournalReplay(item.data);
        replay.apply(JSON.parse(encodeJournal(batch.changes)));
        const next = replay.read();
        if (harbor) {
          const count = resolvedCount(next);
          const complete = count === harbor.inputs.length;
          harbor.progress = { inputId: harbor.inputs[complete ? count - 1 : count]!.id,
            repetition: 1, state: complete ? 'completed' : 'paused' };
        }
        await this.save(this.current().map(row => row.roomId === roomId ? { ...item, data: next } : row), batch.operationId);
        writes?.push(performance.now() - started);
        item.data = next;
        return this.revision;
      },
    }, undefined, publicFixture(item));
    saves.attachComparisonGuard(() => !live || !!this.pending);
    await saves.open();
    try {
      const result = await use(saves, { roomId, branchId: item.branchId });
      await saves.flush();
      return result;
    } finally { live = false; }
  }

  // Only the existing explicit host restart confirmation may clear this gate.
  confirmHostRestart() {
    return this.exclusive(async () => {
      if (this.pending) throw new Error('Retry comparison save first');
      const next = structuredClone(this.current());
      let changed = false;
      for (const item of next) {
        for (const row of item.data.generations) {
          if (row.nativeEnd !== 'unknown') continue;
          row.nativeEnd = 'host-restarted';
          if (row.state === 'pending' || row.state === 'streaming') row.state = 'interrupted';
          row.updatedAt = touch(row.updatedAt, new Date().toISOString());
          changed = true;
          if (this.batches.some(plan => plan.mode !== 'C20' && plan.results.some(result => result.generationId === row.id))) clearAttempt(item);
        }
      }
      if (changed) await this.save(next);
    }, true);
  }
}
