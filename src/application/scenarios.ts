import { cleanTags, searchKey } from '../characters/catalog.ts';
import type { Scenario } from '../core/domain/catalog.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { scenarioDefaults } from '../core/domain/scenario-settings.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import { copyScenario } from '../scenarios/copy.ts';
import type { CopyChoices } from '../scenarios/copy.ts';
import { startIssues } from '../scenarios/readiness.ts';
import { expectedRecord, recordMeta, touch } from './catalog-record.ts';
import type { Saves } from './saves.ts';

export type ScenarioInput = Omit<Scenario, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'defaultEpisodeId' | 'importSource'>;
export type ScenarioRow = ReturnType<Saves['scenarioRows']>[number];
export type ScenarioQuery = { query?: string; worldId?: string; tag?: string; favorite?: boolean; deleted?: boolean; recent?: boolean };
export const blankScenario = (): ScenarioInput => ({ ...scenarioDefaults(), worldId: '', name: '', premise: '', goal: '', rules: '' });

export class Scenarios {
  private readonly saves: Saves;
  private readonly id: () => string;
  private readonly now: () => string;
  private cached = -1;
  private rows: { row: ScenarioRow; text: string; tags: string[] }[] = [];

  constructor(saves: Saves, id = () => crypto.randomUUID(), now = () => new Date().toISOString()) {
    this.saves = saves;
    this.id = id;
    this.now = now;
  }
  get state() { return this.saves.state; }
  get version() { return this.saves.dataVersion; }
  worlds() { return this.saves.worldOptions(); }
  world(id: string) { return this.saves.worldRecord(id); }
  images() { return this.saves.imageOptions(); }
  detail(id: string) { return this.saves.scenarioRecord(id); }
  relatedLore(worldId: string) { return this.saves.worldLinks(worldId).lore; }
  retry() { return this.saves.flush(); }
  readiness(id: string, episodeId: string | null) { return startIssues(this.saves.scenarioContext(id), id, episodeId); }

  list(query: ScenarioQuery = {}): ScenarioRow[] {
    if (this.cached !== this.version) {
      this.rows = this.saves.scenarioRows().map(row => ({ row, text: searchKey([row.name, row.world, row.intro, ...row.tags].join(' ')),
        tags: row.tags.map(searchKey) }));
      this.cached = this.version;
    }
    const phrase = searchKey(query.query ?? '');
    const tag = searchKey(query.tag ?? '');
    return this.rows.filter(item => (item.row.deletedAt !== null) === !!query.deleted &&
      (!query.worldId || query.worldId === item.row.worldId) && (!query.favorite || item.row.favorite) &&
      (!phrase || item.text.includes(phrase)) && (!tag || item.tags.includes(tag)))
      .map(({ row }) => ({ ...row, tags: [...row.tags], icons: [...row.icons] }))
      .sort((a, b) => (query.recent ? b.updatedAt.localeCompare(a.updatedAt) : a.name.localeCompare(b.name, 'ja')) || a.id.localeCompare(b.id));
  }

  async create(input: ScenarioInput): Promise<string> {
    const meta = recordMeta(this.id(), this.now());
    this.saves.edit(data => {
      requireWorld(data, input.worldId);
      data.scenarios.push({ ...scenarioDefaults(), ...sanitize(input), ...meta });
    });
    await this.retry();
    return meta.id;
  }

  update(base: Scenario, input: ScenarioInput): Promise<void> {
    return this.change(base, (record, data) => {
      if (record.deletedAt) throw new Error('削除済みのシナリオです。');
      if (record.worldId !== input.worldId) throw new Error('世界観は変更できません。別のシナリオを作成してください。');
      requireWorld(data, record.worldId);
      const fields = sanitize(input);
      // Only editable fields can be replaced by the editor.
      const { name, premise, goal, rules, story, roleplay, starting, display, listing, loreIds } = fields;
      Object.assign(record, { name, premise, goal, rules, story, roleplay, starting, display, listing, loreIds });
    });
  }
  favorite(base: Scenario): Promise<void> {
    return this.change(base, record => { if (!record.deletedAt) record.listing.favorite = !record.listing.favorite; });
  }
  remove(base: Scenario): Promise<void> {
    return this.change(base, record => { record.deletedAt = record.updatedAt; });
  }
  restore(base: Scenario): Promise<void> {
    return this.change(base, (record, data) => { requireWorld(data, record.worldId); record.deletedAt = null; });
  }

  async duplicate(base: Scenario, choices: CopyChoices): Promise<string> {
    let id = '';
    this.saves.edit(data => {
      const record = this.require(data, base);
      if (record.deletedAt) throw new Error('削除済みのシナリオです。');
      requireWorld(data, record.worldId);
      id = copyScenario(data, record, record.worldId, record.name + '（コピー）', choices,
        () => recordMeta(this.id(), this.now()));
    });
    await this.retry();
    return id;
  }

  private require(data: Dataset, base: Scenario): Scenario {
    if (base.id === diagnosticIds.scenario) throw new Error('診断用のシナリオです。');
    return expectedRecord(data.scenarios, base.id, base.updatedAt);
  }

  private async change(base: Scenario, working: (record: Scenario, data: Dataset) => void): Promise<void> {
    this.saves.edit(data => {
      const record = this.require(data, base);
      record.updatedAt = touch(record.updatedAt, this.now());
      working(record, data);
    });
    await this.retry();
  }
}

function sanitize(input: ScenarioInput): ScenarioInput {
  const name = input.name.trim();
  if (!name) throw new Error('シナリオ名を入力してください。');
  return { ...input, name, listing: { ...input.listing, tags: cleanTags(input.listing.tags) } };
}
function requireWorld(data: Dataset, id: string) {
  if (!data.worlds.some(world => world.id === id && world.deletedAt === null && world.id !== diagnosticIds.world)) {
    throw new Error('利用できる世界観を選んでください。');
  }
}
