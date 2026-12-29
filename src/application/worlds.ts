import { searchKey } from '../characters/catalog.ts';
import { defaultWorld } from '../core/domain/scenario-settings.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import type { World } from '../core/domain/catalog.ts';
import { copyScenario } from '../scenarios/copy.ts';
import { expectedRecord, recordMeta, touch } from './catalog-record.ts';
import type { Saves } from './saves.ts';

export type WorldInput = Pick<World, 'name' | 'description' | 'details'>;
export const blankWorld = (): WorldInput => ({ name: '', description: '', details: defaultWorld() });

export class Worlds {
  private readonly saves: Saves;
  private readonly id: () => string;
  private readonly now: () => string;

  constructor(saves: Saves, id = () => crypto.randomUUID(), now = () => new Date().toISOString()) {
    this.saves = saves;
    this.id = id;
    this.now = now;
  }

  get state() { return this.saves.state; }
  get version() { return this.saves.dataVersion; }
  options() { return this.saves.worldOptions(); }
  detail(id: string) { return this.saves.worldRecord(id); }
  links(id: string) { return this.saves.worldLinks(id); }
  list(keyword = '', deleted = false) {
    const key = searchKey(keyword);
    return this.saves.worldRows().filter(item => (item.deletedAt !== null) === deleted &&
      (!key || searchKey(item.name + ' ' + item.intro).includes(key))).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }
  retry() { return this.saves.flush(); }

  async create(input: WorldInput): Promise<string> {
    const id = this.id();
    this.saves.edit(data => data.worlds.push({ ...input, name: requireName(input.name), ...recordMeta(id, this.now()) }));
    await this.retry();
    return id;
  }

  async update(base: World, input: WorldInput): Promise<void> {
    await this.modify(base, world => {
      if (world.deletedAt !== null) throw new Error('削除済みの世界観です。');
      Object.assign(world, input, { name: requireName(input.name) });
    });
  }

  async remove(base: World): Promise<void> {
    await this.modify(base, world => {
      const links = this.links(world.id);
      if (links.scenarios.length || links.variants.length || links.rooms || links.lore.length) {
        throw new Error('使用中の世界観です。シナリオ ' + links.scenarios.length + '／人物差分 ' + links.variants.length +
          '／ルーム ' + links.rooms + '／ロアブック ' + links.lore.length + '。');
      }
      world.deletedAt = world.updatedAt;
    });
  }

  async restore(base: World): Promise<void> {
    await this.modify(base, world => { world.deletedAt = null; });
  }

  async duplicate(base: World, options: { variants: boolean; scenarios: boolean } = { variants: false, scenarios: false }): Promise<string> {
    const meta = () => recordMeta(this.id(), this.now());
    const target = meta();
    this.saves.edit(data => {
      const source = expectedRecord(data.worlds, base.id, base.updatedAt);
      if (source.deletedAt !== null || source.id === diagnosticIds.world) throw new Error('この世界観は複製できません。');
      const details = { ...source.details, loreIds: [] };
      data.worlds.push({ ...source, ...target, details, name: source.name + '（コピー）' });
      const map = new Map<string, string>();
      for (const variant of data.variants.filter(item => options.variants && item.worldId === source.id && item.deletedAt === null)) {
        if (!data.characters.some(character => character.id === variant.characterId && character.deletedAt === null)) continue;
        const copy = { ...structuredClone(variant), ...meta(), worldId: target.id };
        map.set(variant.id, copy.id);
        data.variants.push(copy);
      }
      for (const scenario of data.scenarios.filter(item => options.scenarios && item.worldId === source.id && item.deletedAt === null)) {
        copyScenario(data, scenario, target.id, scenario.name, { casts: true, episodes: true, display: true, references: false }, meta, map);
      }
    });
    await this.retry();
    return target.id;
  }

  private async modify(base: World, apply: (world: World) => void): Promise<void> {
    if (base.id === diagnosticIds.world) throw new Error('診断用の世界観です。');
    this.saves.edit(data => {
      const record = expectedRecord(data.worlds, base.id, base.updatedAt);
      record.updatedAt = touch(record.updatedAt, this.now());
      apply(record);
    });
    await this.retry();
  }
}
function requireName(name: string): string {
  if (!name.trim()) throw new Error('世界観の名前を入力してください。');
  return name.trim();
}
