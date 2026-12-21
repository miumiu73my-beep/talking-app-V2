import { emptyHost, ratingRule } from './comparison-record.ts';
import type { Host, Rating } from './comparison-record.ts';
import { buildReport, checkRating } from './comparison-report.ts';
import { oldBatch, batchRule, makeBatch, validatePlans } from './comparison-plan.ts';
import type { Batch, Mode, TrialResult } from './comparison-plan.ts';
import { encode, encodeJournal, JournalReplay } from '../core/domain/changes.ts';
import { inputModes } from '../core/domain/conversation.ts';
import { dataset } from '../core/domain/dataset.ts';
import { array, id, integer, object, oneOf, text } from '../core/domain/schema.ts';
import type { Shape } from '../core/domain/schema.ts';
import { decodeDataset } from '../core/domain/validate.ts';
import { comparisonInput } from '../diagnostics/comparison-schema.ts';
import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import { touch } from './catalog-record.ts';
import { comparisonRoom } from './comparison-room.ts';
import type { ComparisonHead, ComparisonPort } from './ports/comparisons.ts';
import { StorageConflict } from './ports/storage.ts';
import { Saves } from './saves.ts';

const progress = object({ inputId: id, repetition: integer, state: oneOf('ready', 'paused', 'completed') });
const run = object({ roomId: id, branchId: id, scenarioId: id, scenarioVersion: integer,
  inputs: array(comparisonInput), criteria: array(text), progress, data: dataset });
const legacy = object({ version: oneOf(1), runs: array(run) });
const previous = object({ version: oneOf(2), runs: array(run), batches: array(oldBatch) });
const archive = object({ version: oneOf(3), runs: array(run), batches: array(batchRule), ratings: array(ratingRule) });
type Run = Shape<typeof run>;
type Progress = Shape<typeof progress>;

function decode(payload: string) {
  const parsed: unknown = JSON.parse(payload);
  const value = legacy(parsed) ? { version: 3, runs: parsed.runs, batches: [], ratings: [] } :
    previous(parsed) ? { version: 3, runs: parsed.runs, ratings: [], batches: parsed.batches.map(plan => ({
      ...plan, settings: { ...plan.settings, commit: null }, host: emptyHost(),
      results: plan.results.map(result => ({ ...result, metrics: null, saves: [] })),
    })) } : parsed;
  if (!archive(value)) throw new Error('Invalid comparison archive');
  const rooms = new Set<string>();
  for (const item of value.runs) {
    const data = decodeDataset(item.data);
    const room = data.rooms[0];
    const user = room?.snapshot.cast.find(member => member.control === 'user-only');
    if (rooms.has(item.roomId) || data.rooms.length !== 1 || room?.id !== item.roomId || room.activeBranchId !== item.branchId ||
        !user || item.scenarioVersion < 1 || !item.criteria.length || item.progress.repetition < 1 ||
        item.inputs.length !== inputModes.length || new Set(item.inputs.map(row => row.mode)).size !== inputModes.length ||
        !item.inputs.some(row => row.id === item.progress.inputId) ||
        new Set(item.inputs.map(row => row.id)).size !== item.inputs.length ||
        item.inputs.some(row => row.actorId !== (row.mode === 'direction' ? null : user.characterId))) {
      throw new Error('Invalid comparison run');
    }
    rooms.add(item.roomId);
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
  input: Run['inputs'][number], messageId: string) => Promise<TrialResult | null>;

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
    const payload = encode({ version: 3, runs, batches, ratings });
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

  prepare(mode: Mode, scenarioId: string, inputId: string, host?: Host) {
    return this.exclusive(async () => {
      const all = mode === 'standard' || mode === 'detailed';
      const rooms = comparisonScenarios().filter(row => all || row.id === scenarioId).map(fixture => {
        const item = comparisonRoom(fixture);
        const progress: Progress = { inputId: all ? item.inputs[0]!.id : inputId, repetition: 1, state: 'ready' };
        return { ...item, progress };
      });
      const plan = makeBatch(mode, rooms, inputId, host);
      await this.save([...this.current(), ...rooms], undefined, [...this.batches, plan]);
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
      // Persist a resumable state before dispatch. Running is deliberately volatile.
      if (initial.state === 'ready') await this.savePlan({ ...initial, state: 'paused' });
      while (!interrupted() && !this.blocked) {
        const plan = this.plan(id);
        const index = plan.results.length;
        const step = plan.steps[index];
        if (!step) break;
        const room = this.read(step.roomId);
        const input = room.inputs.find(row => row.id === step.inputId);
        if (!input) throw new Error('固定入力が見つかりません。');
        const writes: number[] = [];
        const result = await this.useRoom(room.roomId, (saves, scope) =>
          action(saves, scope, input, plan.id + '-' + index), writes);
        if (!result) break;
        const item = this.read(room.roomId);
        // Keep the durable gate even when a stopped/error result has been counted.
        if (!item.data.generations.some(row => row.nativeEnd === 'unknown')) clearAttempt(item);
        const results = [...plan.results, { ...result, saves: writes }];
        const state = results.length === plan.steps.length ? 'completed' : 'paused';
        item.progress = { inputId: step.inputId, repetition: step.repetition, state };
        await this.savePlan({ ...plan, results, state }, this.current().map(row => row.roomId === item.roomId ? item : row));
        changed();
      }
    });
  }

  private standalone(roomId: string) {
    if (this.batches.some(plan => plan.steps.some(step => step.roomId === roomId))) {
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
    use: (saves: Saves, scope: { roomId: string; branchId: string }) => Promise<T>, writes?: number[]) {
    const item = this.read(roomId);
    let live = true;
    const saves = new Saves({
      load: async () => ({ revision: this.revision, data: item.data }),
      commit: async batch => {
        if (!live || batch.expectedRevision !== this.revision) throw new StorageConflict();
        const started = performance.now();
        const replay = new JournalReplay(item.data);
        replay.apply(JSON.parse(encodeJournal(batch.changes)));
        const next = replay.read();
        await this.save(this.current().map(row => row.roomId === roomId ? { ...item, data: next } : row), batch.operationId);
        writes?.push(performance.now() - started);
        item.data = next;
        return this.revision;
      },
    });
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
          if (this.batches.some(plan => plan.results.some(result => result.generationId === row.id))) clearAttempt(item);
        }
      }
      if (changed) await this.save(next);
    }, true);
  }
}
