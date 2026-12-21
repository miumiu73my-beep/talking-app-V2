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
const archive = object({ version: oneOf(1), runs: array(run) });
type Run = Shape<typeof run>;
type Progress = Shape<typeof progress>;

function decode(payload: string) {
  const value: unknown = JSON.parse(payload);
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
  return value.runs;
}

export class ComparisonRuns {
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
      this.runs = head ? decode(head.payload) : [];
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

  private async save(runs: Run[], operationId: string = crypto.randomUUID()) {
    if (this.pending) throw new Error('Retry comparison save first');
    const payload = encode({ version: 1, runs });
    const validated = decode(payload);
    this.pending = { revision: this.revision + 1, operationId, payload };
    await this.commitPending(validated);
  }

  private async commitPending(validated: Run[]) {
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
    this.runs = validated;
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
      const item = this.read(roomId);
      item.progress = { ...position };
      await this.save(this.current().map(row => row.roomId === roomId ? item : row));
    });
  }

  remove(roomId: string) {
    return this.exclusive(async () => {
      const next = this.current().filter(row => row.roomId !== roomId);
      if (next.length === this.current().length) throw new Error('Unknown comparison room');
      await this.save(next);
    });
  }

  reset() { return this.exclusive(() => this.save([])); }

  // The existing Saves/Chat/Generate path sees exactly one isolated dataset.
  // Commit every step, including the unknown-native-end marker, before returning.
  withRoom<T>(roomId: string, use: (saves: Saves, scope: { roomId: string; branchId: string }) => Promise<T>) {
    return this.exclusive(async () => {
      const item = this.read(roomId);
      let live = true;
      const saves = new Saves({
        load: async () => ({ revision: this.revision, data: item.data }),
        commit: async batch => {
          if (!live || batch.expectedRevision !== this.revision) throw new StorageConflict();
          const replay = new JournalReplay(item.data);
          replay.apply(JSON.parse(encodeJournal(batch.changes)));
          const next = replay.read();
          await this.save(this.current().map(row => row.roomId === roomId ? { ...item, data: next } : row), batch.operationId);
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
    });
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
        }
      }
      if (changed) await this.save(next);
    }, true);
  }
}
