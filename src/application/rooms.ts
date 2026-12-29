import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import { defaultListing } from '../core/domain/scenario-settings.ts';
import { createRoomSnapshot } from '../core/domain/snapshot.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import { snapshotDifferences } from '../scenarios/snapshot-difference.ts';
import { startIssues } from '../scenarios/readiness.ts';
import { expectedRecord, recordMeta, touch } from './catalog-record.ts';
import type { Saves } from './saves.ts';

export type RoomRequest = { id: string; scenarioId: string; episodeId: string | null; name: string };
export type RoomRow = ReturnType<Saves['storyRoomRows']>[number];
type MetadataEdit = { kind: 'rename'; name: string } | { kind: 'open' | 'favorite' | 'remove' | 'restore' };

export class Rooms {
  private readonly saves: Saves;
  private cached = -1;
  private rows: RoomRow[] = [];
  private readonly creating = new Map<string, { request: RoomRequest; result: Promise<string> }>();

  constructor(saves: Saves) { this.saves = saves; }
  get state() { return this.saves.state; }
  get version() { return this.saves.dataVersion; }
  retry() { return this.saves.flush(); }
  episodes(scenarioId: string) {
    return this.saves.scenarioContext(scenarioId).episodes.filter(item => !item.deletedAt)
      .sort((a, b) => a.order - b.order).map(({ id, name }) => ({ id, name }));
  }
  scenario(id: string) { return this.saves.scenarioRecord(id); }
  readiness(id: string, episodeId: string | null) {
    return startIssues(this.saves.scenarioContext(id), id, episodeId);
  }

  list(deleted = false): RoomRow[] {
    if (this.cached !== this.version) {
      this.rows = this.saves.storyRoomRows().sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt) || a.id.localeCompare(b.id));
      this.cached = this.version;
    }
    return this.rows.filter(item => (item.deletedAt !== null) === deleted).map(item => ({ ...item }));
  }
  detail(id: string) {
    const room = this.saves.roomRecord(id);
    if (!room) return undefined;
    let changes: string[];
    try {
      const latest = createRoomSnapshot(this.saves.scenarioContext(room.snapshot.scenario.id),
        room.snapshot.scenario.id, room.snapshot.episode?.id ?? null);
      changes = snapshotDifferences(room.snapshot, latest);
    } catch {
      changes = ['現在の設定から同じ開始条件を再現できません。保存当時の設定を使用します。'];
    }
    return { room, changes };
  }

  async harbor(id: string) {
    const { world, scenario: { coverId, ...scenario }, cast } = comparisonScenarios(2).find(s => s.id === 'harbor')!.snapshot;
    const time = new Date().toISOString();
    const meta = () => recordMeta(crypto.randomUUID(), time);
    const worldId = crypto.randomUUID(), scenarioId = crypto.randomUUID();
    this.saves.edit(data => {
      data.worlds.push({ ...world, ...recordMeta(worldId, time) });
      data.scenarios.push({ ...scenario, ...recordMeta(scenarioId, time), worldId,
        listing: { ...defaultListing(), coverId }, defaultEpisodeId: null, importSource: '' });
      cast.forEach(({ profile, appearance, notes, control }, order) => {
        const character = meta();
        data.characters.push({ ...character, profile, appearance, tags: [], favorite: false });
        data.casts.push({ ...meta(), scenarioId, characterId: character.id, control, order, notes, variantId: null });
      });
      const snapshot = createRoomSnapshot(data, scenarioId, null);
      const branch = meta();
      data.rooms.push({ ...recordMeta(id, time), snapshot, defaultThought: 'P2', activeBranchId: branch.id,
        name: '港の会話 A-5-3', favorite: false, lastUsedAt: time });
      data.branches.push({ ...branch, roomId: id, name: '本編', fork: null });
    });
    await this.retry();
  }

  defaultRequest(scenarioId: string): RoomRequest {
    const scenario = this.scenario(scenarioId);
    if (!scenario || scenario.deletedAt) throw new Error('開始できるシナリオがありません。');
    return { id: crypto.randomUUID(), scenarioId, name:scenario.name, episodeId:scenario.defaultEpisodeId };
  }

  create(request: RoomRequest): Promise<string> {
    const active = this.creating.get(request.id);
    if (active) {
      const prior = active.request;
      return prior.scenarioId === request.scenarioId && prior.episodeId === request.episodeId && prior.name.trim() === request.name.trim()
        ? active.result : Promise.reject(new Error('同じ作成IDを異なるルームに使用できません。'));
    }
    const result = this.createOnce({ ...request }).finally(() => this.creating.delete(request.id));
    this.creating.set(request.id, { request: { ...request }, result });
    return result;
  }

  private async createOnce(request: RoomRequest): Promise<string> {
    if (request.id === diagnosticIds.room) throw new Error('診断用の予約IDです。');
    const name = requireName(request.name);
    const prior = this.saves.roomRecord(request.id);
    if (!prior) {
      this.saves.edit(data => {
        const issues = startIssues(data, request.scenarioId, request.episodeId);
        if (issues.length) throw new Error(issues.join(' '));
        const snapshot = createRoomSnapshot(data, request.scenarioId, request.episodeId);
        const time = new Date().toISOString();
        const branch = recordMeta(crypto.randomUUID(), time);
        data.rooms.push({ ...recordMeta(request.id, time), snapshot, defaultThought: 'P2', activeBranchId: branch.id, name, favorite: false, lastUsedAt: time });
        data.branches.push({ ...branch, roomId: request.id, name: '本編', fork: null });
      });
    } else if (prior.deletedAt || prior.name !== name || prior.snapshot.scenario.id !== request.scenarioId ||
        (prior.snapshot.episode?.id ?? null) !== request.episodeId) {
      throw new Error('このルーム作成要求は既に使用されています。');
    }
    await this.retry();
    return request.id;
  }

  async change(id: string, expected: string, operation: MetadataEdit): Promise<void> {
    if (id === diagnosticIds.room) throw new Error('診断用ルームは物語一覧から操作できません。');
    this.saves.edit(data => {
      const room = expectedRecord(data.rooms, id, expected);
      if (operation.kind === 'remove' && this.saves.roomDestructionBlocked(id)) {
        throw new Error('推論の終了を確認してからルームをアーカイブしてください。');
      }
      if (room.deletedAt && operation.kind !== 'restore') throw new Error('アーカイブ済みです。復元してから開いてください。');
      const timestamp = touch(room.updatedAt, new Date().toISOString());
      room.updatedAt = timestamp;
      switch (operation.kind) {
        case 'rename': room.name = requireName(operation.name); break;
        case 'open': room.lastUsedAt = timestamp; break;
        case 'favorite': room.favorite = !room.favorite; break;
        case 'remove': room.deletedAt = timestamp; break;
        case 'restore': room.deletedAt = null; break;
      }
    });
    await this.retry();
  }
}
function requireName(name: string): string {
  if (!name.trim()) throw new Error('ルーム名を入力してください。');
  return name.trim();
}
