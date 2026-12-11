import { sha256 } from '../core/domain/backup.ts';
import { decodeDataset } from '../core/domain/validate.ts';
import { collections, emptyDataset } from '../core/domain/dataset.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { blankAppearance, blankProfile, omitImages } from '../core/domain/profile.ts';
import { scenarioDefaults, defaultWorld } from '../core/domain/scenario-settings.ts';
import { boolean, isRecord, object, oneOf, text } from '../core/domain/schema.ts';
import { scenarioSettingText } from '../core/domain/scenario-preview.ts';

export const scenarioFileLimit = 4 * 1024 * 1024;
const format = 'talking-novel-v2-scenarios';
const envelope = object({ format: oneOf(format), version: oneOf(1), checksum: text, payload: text });
const choices = object({ casts: boolean, episodes: boolean, profiles: boolean, variants: boolean });
export type PortableChoices = { casts: boolean; episodes: boolean; profiles: boolean; variants: boolean };
const bundle = object({ flags: choices, worlds: collections.worlds, scenarios: collections.scenarios,
  casts: collections.casts, episodes: collections.episodes, characters: collections.characters, variants: collections.variants });

export type PortableScenario = { data: Dataset; flags: PortableChoices };

export function joinScenarioContexts(contexts: Dataset[], flags: PortableChoices): PortableScenario {
  const data = emptyDataset();
  const add = <T extends { id: string }>(target: T[], source: T[]) => {
    const ids = new Set(target.map(item => item.id));
    for (const item of source.filter(item => !ids.has(item.id))) { target.push(item); ids.add(item.id); }
  };
  for (const source of contexts) {
    const scenario = source.scenarios[0];
    const world = source.worlds[0];
    if (!scenario || scenario.deletedAt || !world || world.deletedAt) throw new Error('書き出し対象のシナリオ・世界観が見つかりません。');
    const cast = flags.casts ? source.casts.filter(item => !item.deletedAt) : [];
    const episodes = flags.episodes ? source.episodes.filter(item => !item.deletedAt) : [];
    const referenced = new Set(cast.map(item => item.characterId));
    const variantIds = new Set(cast.flatMap(item => item.variantId ? [item.variantId] : []));
    for (const episode of episodes) for (const part of episode.details.segments) if (part.speakerId) referenced.add(part.speakerId);
    add(data.worlds, [{ ...world, details: { ...world.details, loreIds: [] } }]);
    add(data.scenarios, [{ ...scenario, loreIds: [], listing: { ...scenario.listing, coverId: null },
      display: { ...scenario.display, backgroundId: null }, defaultEpisodeId: flags.episodes ? scenario.defaultEpisodeId : null }]);
    add(data.casts, cast.map(item => ({ ...item, variantId: flags.variants && flags.profiles ? item.variantId : null })));
    add(data.episodes, episodes.map(item => ({ ...item, details: { ...item.details, backgroundId: null } })));
    if (flags.variants && flags.profiles) add(data.variants, source.variants.filter(item => !item.deletedAt && variantIds.has(item.id))
      .map(item => ({ ...item, appearance: omitImages(item.appearance) })));
    const members = source.characters.filter(item => referenced.has(item.id) && !item.deletedAt);
    add(data.characters, members.map(member => {
      if (flags.profiles) return { ...member, appearance: omitImages(member.appearance) };
      const { importSource: _, ...rest } = member;
      return { ...rest, profile: blankProfile(member.profile.name), tags: [], favorite: false, appearance: blankAppearance() };
    }));
  }
  try { decodeDataset(data); } catch { throw new Error('削除済みの人物・AU差分を含むため書き出せません。配役を見直してください。'); }
  return { data, flags };
}

export async function exportScenarioFile(portable: PortableScenario, mode: 'json' | 'txt' | 'md'): Promise<string> {
  const { data, flags } = portable;
  if (!(data.scenarios.length > 0 && data.scenarios.length <= 100)) throw new Error('1〜100件のシナリオを選択してください。');
  if (mode === 'json') {
    const payload = JSON.stringify({ flags, worlds: data.worlds, scenarios: data.scenarios, casts: data.casts,
      episodes: data.episodes, characters: data.characters, variants: data.variants });
    const result = JSON.stringify({ format, version: 1, payload, checksum: await sha256(payload) });
    checkSize(result);
    return result;
  }
  const textBody = data.scenarios.map(scenario => {
    const fixed = scenarioSettingText(data.worlds.find(world => world.id === scenario.worldId), scenario);
    const cast = data.casts.filter(item => item.scenarioId === scenario.id).map(item => ({
      name: data.characters.find(member => member.id === item.characterId)?.profile.name, control: item.control, notes: item.notes,
    }));
    const episodes = data.episodes.filter(item => item.scenarioId === scenario.id).map(({ name, opening, details }) => ({ name, opening, details }));
    const members = flags.profiles ? data.characters.filter(member => data.casts.some(item =>
      item.scenarioId === scenario.id && item.characterId === member.id)).map(({ profile }) => profile) : [];
    const variantIds = new Set(data.casts.filter(item => item.scenarioId === scenario.id)
      .flatMap(item => item.variantId ? [item.variantId] : []));
    const variants = data.variants.filter(item => variantIds.has(item.id)).map(({ characterId, overrides }) => ({
      name: data.characters.find(member => member.id === characterId)?.profile.name, overrides,
    }));
    return fixed + '\n' + JSON.stringify({ cast, episodes, members, variants, source: scenario.importSource }, null, 2);
  }).join('\n\n');
  if (mode === 'txt') { checkSize(textBody); return textBody; }
  let fence = 3;
  for (const part of textBody.matchAll(/^ {0,3}(~+)/gm)) fence = Math.max(fence, (part[1]?.length ?? 0) + 1);
  const mark = '~'.repeat(fence);
  const output = '# シナリオ設定\n\n' + mark + 'text\n' + textBody + '\n' + mark + '\n';
  checkSize(output);
  return output;
}

export async function readScenarioFile(raw: string, mode: 'json' | 'text', title: string, worldName: string): Promise<PortableScenario> {
  checkSize(raw);
  if (mode === 'text') return textScenario(raw, title, worldName);
  const decoded: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (isRecord(decoded) && decoded.format === 'talking-novel-v2-scenario-draft' && isRecord(decoded.input)) {
    const data = emptyDataset();
    const portable = textScenario('', title || String(decoded.input.name ?? ''), worldName, true);
    const base = portable.data.scenarios[0];
    if (!base) throw new Error('退避原稿が不正です。');
    // Copy recognized fields into the portable record and validate the complete shape below.
    const input = decoded.input;
    for (const key of ['name', 'premise', 'goal', 'rules', 'story', 'roleplay', 'starting'] as const) {
      if (Object.prototype.hasOwnProperty.call(input, key)) Object.assign(base, { [key]: input[key] });
    }
    if (isRecord(input.listing)) {
      const { intro, tags, genre, favorite } = input.listing;
      Object.assign(base, { listing: { intro, tags, genre, favorite, coverId: null } });
    }
    if (isRecord(input.display)) {
      const { chatStyle, characters, infobox } = input.display;
      Object.assign(base, { display: { chatStyle, characters, infobox, backgroundId: null } });
    }
    base.importSource = raw;
    return { flags: portable.flags, data: decodeDataset({ ...data, worlds: portable.data.worlds, scenarios: [base] }) };
  }
  if (!envelope(decoded) || await sha256(decoded.payload) !== decoded.checksum) throw new Error('形式またはチェックサムが不正です。');
  const payload: unknown = JSON.parse(decoded.payload);
  if (!bundle(payload) || payload.scenarios.length < 1 || payload.scenarios.length > 100 ||
      payload.worlds.length > 100 || payload.characters.length > 500 ||
      payload.casts.length > 1000 || payload.episodes.length > 1000 || payload.variants.length > 1000) {
    throw new Error('シナリオ設定の項目または件数が不正です。');
  }
  const { flags, ...records } = payload;
  if ((!flags.casts && records.casts.length) || (!flags.episodes && records.episodes.length) ||
      ((!flags.profiles || !flags.variants) && records.variants.length) ||
      Object.values(records).some(items => items.some(item => item.deletedAt !== null))) {
    throw new Error('持ち運び用データに対象外の設定があります。');
  }
  return { flags, data: decodeDataset({ ...emptyDataset(), ...records }) };
}

function checkSize(raw: string) {
  if (raw.length > scenarioFileLimit || new TextEncoder().encode(raw).length > scenarioFileLimit) throw new Error('シナリオ設定のファイルは4 MiBまでです。');
}

function textScenario(raw: string, title: string, worldName: string, draft = false): PortableScenario {
  if ((!draft && !raw.trim()) || !title.trim() || !worldName.trim()) throw new Error('原文・シナリオ名・世界観名を入力してください。');
  const time = new Date().toISOString();
  const meta = { createdAt: time, updatedAt: time, deletedAt: null };
  const data = emptyDataset();
  data.worlds.push({ ...meta, id: 'portable-world', name: worldName.trim(), description: '', details: defaultWorld() });
  data.scenarios.push({ ...meta, ...scenarioDefaults(), id: 'portable-scenario', worldId: 'portable-world', name: title.trim(),
    premise: '', goal: '', rules: '' });
  const scenario = data.scenarios[0];
  if (scenario) scenario.story.notes = raw;
  return { flags: { casts: false, episodes: false, profiles: false, variants: false }, data };
}
