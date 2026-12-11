import { searchKey } from '../characters/catalog.ts';
import { validateCastSelection } from '../core/domain/cast-rules.ts';
import type { Character, Scenario } from '../core/domain/catalog.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import { joinScenarioContexts, exportScenarioFile, readScenarioFile } from '../scenarios/portable.ts';
import type { PortableChoices, PortableScenario } from '../scenarios/portable.ts';
import type { Characters } from './characters.ts';
import type { Scenarios } from './scenarios.ts';
import type { Saves } from './saves.ts';
import { recordMeta, touch } from './catalog-record.ts';
import { Recovery } from './recovery.ts';

export { scenarioFileLimit } from '../scenarios/portable.ts';

export type CharacterLink = { sourceId: string; kind: 'new' } | { sourceId: string; kind: 'reuse' | 'update'; targetId: string };
type Plan = { portable: PortableScenario; version: number };

export class ScenarioTransfer {
  private readonly saves: Saves;
  private readonly scenarios: Scenarios;
  private readonly characters: Characters;
  private plan: Plan | undefined;

  constructor(saves: Saves, scenarios: Scenarios, characters: Characters) {
    this.saves = saves;
    this.scenarios = scenarios;
    this.characters = characters;
  }

  get available() { return this.saves.state !== 'unloaded'; }
  options() { return this.scenarios.list().map(({ id, name }) => ({ id, name })); }
  people() { return this.characters.list().map(({ id, name }) => ({ id, name })); }
  cancel() { this.plan = undefined; }

  async export(ids: string[], mode: 'json' | 'txt' | 'md', flags: PortableChoices) {
    const selected = [...new Set(ids)];
    if (!selected.length || selected.length > 100) throw new Error('1〜100件のシナリオを選択してください。');
    const data = joinScenarioContexts(selected.map(id => this.saves.scenarioContext(id)), flags);
    return { name: 'talking-novel-v2-scenarios.' + mode,
      mime: mode === 'json' ? 'application/json' as const : 'text/plain' as const,
      content: await exportScenarioFile(data, mode) };
  }

  async preview(raw: string, mode: 'json' | 'text', title: string, world: string) {
    this.cancel();
    const version = this.saves.dataVersion;
    const portable = await readScenarioFile(raw, mode, title, world);
    this.plan = { portable, version };
    const scenarios = this.options();
    const people = this.people();
    return {
      profiles: portable.flags.profiles,
      scenarios: portable.data.scenarios.map(item => ({ name: item.name, duplicate: scenarios.some(value =>
        searchKey(value.name) === searchKey(item.name)) })),
      people: portable.data.characters.map(item => ({ id: item.id, name: item.profile.name,
        matches: people.filter(value => searchKey(value.name) === searchKey(item.profile.name)).length })),
      episodes: portable.data.episodes.length, assignments: portable.data.casts.length,
    };
  }

  async apply(links: CharacterLink[], overwriteId?: string) {
    const plan = this.plan;
    if (!plan || plan.version !== this.saves.dataVersion) throw new Error('データが変わりました。プレビューを作り直してください。');
    if (overwriteId && plan.portable.data.scenarios.length !== 1) throw new Error('上書きは単体ファイルで選択してください。');
    const target = overwriteId ? this.scenarios.detail(overwriteId) : undefined;
    if (overwriteId && (!target || target.deletedAt)) throw new Error('有効なシナリオを選択してください。');
    const assigned = new Map(links.map(item => [item.sourceId, item]));
    const people = plan.portable.data.characters;
    if (assigned.size !== links.length || links.length !== people.length || people.some(item => !assigned.has(item.id))) {
      throw new Error('すべての人物について取り込み先を選択してください。');
    }
    const targets = new Set<string>();
    for (const link of links) {
      if (link.kind !== 'reuse' && !plan.portable.flags.profiles) throw new Error('人物本文のないファイルは既存キャラクターを選択してください。');
      if (link.kind === 'new') continue;
      if (targets.has(link.targetId)) throw new Error('異なる人物を同じキャラクターに割り当てられません。');
      targets.add(link.targetId);
      const local = this.characters.detail(link.targetId);
      if (!local || local.deletedAt) throw new Error('有効なキャラクターを選んでください。');
    }
    const time = new Date().toISOString();
    const protect = !!target || links.some(link => link.kind === 'update');
    if (protect) {
      await new Recovery(this.saves).checkpoint(crypto.randomUUID(), time, 'シナリオ取り込み上書き前');
      if (this.saves.dataVersion !== plan.version + 1) throw new Error('データが変わりました。プレビューを作り直してください。');
    }
    this.saves.edit(data => applyPackage(data, plan.portable, assigned, target, time));
    this.cancel();
    await this.saves.flush();
    return { scenarios: plan.portable.data.scenarios.length, people: people.length, updated: !!target };
  }
}

function applyPackage(data: Dataset, portable: PortableScenario, assigned: ReadonlyMap<string, CharacterLink>,
  replace: Scenario | undefined, time: string) {
  const source = portable.data;
  const metadata = () => recordMeta(crypto.randomUUID(), time);
  const personIds = new Map<string, string>();
  const worldIds = new Map<string, string>();
  const variants = new Map<string, string>();
  for (const initial of source.characters) {
    const link = assigned.get(initial.id);
    if (!link) throw new Error('人物参照が不足しています。');
    if (link.kind === 'new') {
      const record = { ...structuredClone(initial), ...metadata() };
      data.characters.push(record);
      personIds.set(initial.id, record.id);
      continue;
    }
    const record = data.characters.find(item => item.id === link.targetId && !item.deletedAt);
    if (!record) throw new Error('人物設定が変更されています。');
    if (link.kind === 'update') updateCharacter(record, initial, time);
    personIds.set(initial.id, record.id);
  }
  const replacement = replace && data.scenarios.find(item => item.id === replace.id && item.updatedAt === replace.updatedAt && !item.deletedAt);
  if (replace && !replacement) throw new Error('シナリオが変更されています。');
  for (const initial of source.worlds) {
    if (replacement && source.scenarios[0]?.worldId === initial.id) worldIds.set(initial.id, replacement.worldId);
    else {
      const record = { ...structuredClone(initial), ...metadata() };
      data.worlds.push(record);
      worldIds.set(initial.id, record.id);
    }
  }
  for (const initial of source.variants) {
    const record = { ...structuredClone(initial), ...metadata(),
      worldId: mapped(worldIds, initial.worldId), characterId: mapped(personIds, initial.characterId) };
    data.variants.push(record);
    variants.set(initial.id, record.id);
  }
  for (const initial of source.scenarios) {
    const worldId = mapped(worldIds, initial.worldId);
    if (!data.worlds.some(world => world.id === worldId && !world.deletedAt && world.id !== diagnosticIds.world)) {
      throw new Error('取り込み先の世界観を利用できません。');
    }
    const scenario = replacement ? { ...structuredClone(initial), id: replacement.id, worldId,
      createdAt: replacement.createdAt, updatedAt: touch(replacement.updatedAt, time), deletedAt: null,
      display: { ...initial.display, backgroundId: replacement.display.backgroundId },
      listing: { ...initial.listing, coverId: replacement.listing.coverId }, loreIds: replacement.loreIds,
      defaultEpisodeId: portable.flags.episodes ? null : replacement.defaultEpisodeId,
      importSource: [initial.importSource, JSON.stringify({ importedWorld: source.worlds.find(world => world.id === initial.worldId) })]
        .filter(Boolean).join('\n'),
    } : { ...structuredClone(initial), ...metadata(), worldId, defaultEpisodeId: null };
    if (replacement) {
      if (portable.flags.casts) retire(data.casts, scenario.id, time);
      if (portable.flags.episodes) retire(data.episodes, scenario.id, time);
      Object.assign(replacement, scenario);
    } else data.scenarios.push(scenario);
    for (const episode of source.episodes.filter(item => item.scenarioId === initial.id)) {
      const value = { ...structuredClone(episode), ...metadata(), scenarioId: scenario.id };
      for (const segment of value.details.segments) {
        if (segment.speakerId !== null) segment.speakerId = mapped(personIds, segment.speakerId);
      }
      data.episodes.push(value);
      if (episode.id === initial.defaultEpisodeId) (replacement ?? scenario).defaultEpisodeId = value.id;
    }
    for (const cast of source.casts.filter(item => item.scenarioId === initial.id)) {
      const assignment = { ...structuredClone(cast), ...metadata(), scenarioId: scenario.id,
        characterId: mapped(personIds, cast.characterId), variantId: cast.variantId === null ? null : mapped(variants, cast.variantId) };
      validateCastSelection(data, worldId, assignment);
      data.casts.push(assignment);
    }
  }
}

function mapped(map: ReadonlyMap<string, string>, source: string): string {
  const id = map.get(source);
  if (!id) throw new Error('設定の参照先がありません。');
  return id;
}
function retire(records: { scenarioId: string; updatedAt: string; deletedAt: string | null }[], id: string, time: string) {
  for (const record of records) if (record.scenarioId === id && record.deletedAt === null) {
    record.updatedAt = touch(record.updatedAt, time);
    record.deletedAt = record.updatedAt;
  }
}
function updateCharacter(target: Character, source: Character, time: string) {
  target.profile = { ...source.profile };
  target.tags = [...source.tags];
  target.updatedAt = touch(target.updatedAt, time);
}
