import { array, id, nullable, object, oneOf, string, text } from './schema.ts';
import type { Rule, Shape } from './schema.ts';

export const detailGroups = [
  ['基本情報', [['aliases', '別名・愛称'], ['gender', '性別'], ['age', '年齢'], ['birthday', '誕生日'], ['height', '身長']]],
  ['外見', [['looks', '外見・身体的特徴']]],
  ['性格・口調', [['personality', '性格'], ['firstPerson', '一人称'], ['secondPerson', '二人称'],
    ['voice', '口調'], ['likes', '好きなもの'], ['dislikes', '苦手なもの'], ['habits', '習慣・癖']]],
  ['背景・能力', [['abilities', '能力・得意分野'], ['weaknesses', '弱点'], ['occupation', '職業・所属'], ['background', '背景・過去']]],
  ['行動原則・固定設定', [['principles', '行動原則'], ['invariants', '固定設定']]],
  ['台詞・描写サンプル', [['dialogueSamples', '台詞サンプル'], ['actionSamples', '行動・描写サンプル']]],
  ['自由記述', [['description', '紹介・従来の説明'], ['notes', '自由記述・キャラブック']]],
] as const;
export const detailFields = detailGroups.flatMap(([, fields]) => [...fields]);
type Detail = typeof detailFields[number][0];
const detailRules = Object.fromEntries(detailFields.map(([key]) => [key, string])) as Record<Detail, Rule<string>>;
const overrideRules = Object.fromEntries(detailFields.map(([key]) => [key, nullable(string)])) as Record<Detail, Rule<string | null>>;

export const legacyProfile = object({ name: text, description: string, voice: string });
export const legacyOverrides = object({ name: nullable(text), description: nullable(string), voice: nullable(string) });
export const profile = object({ name: text, ...detailRules });
export const profileOverrides = object({ name: nullable(text), ...overrideRules });
const color: Rule<string> = (value): value is string => string(value) && /^#[0-9a-fA-F]{6}$/.test(value);
export const appearance = object({ iconId: nullable(id), imageIds: array(id), bubbleColor: nullable(color) });
export const appearanceOverrides = object({
  iconId: nullable((value): value is string => id(value) || oneOf('')(value)),
  imageIds: nullable(array(id)),
  bubbleColor: nullable((value): value is string => color(value) || oneOf('')(value)),
});

export type Profile = Shape<typeof profile>;
export type ProfileOverrides = Shape<typeof profileOverrides>;
export type Appearance = Shape<typeof appearance>;
export type AppearanceOverrides = Shape<typeof appearanceOverrides>;

export function blankProfile(name = ''): Profile {
  const details = Object.fromEntries(detailFields.map(([key]) => [key, ''])) as Record<Detail, string>;
  return { name, ...details };
}

export function inheritProfile(): ProfileOverrides {
  const details = Object.fromEntries(detailFields.map(([key]) => [key, null])) as Record<Detail, null>;
  return { name: null, ...details };
}

export function blankAppearance(): Appearance { return { iconId: null, imageIds: [], bubbleColor: null }; }
export function inheritAppearance(): AppearanceOverrides { return { iconId: null, imageIds: null, bubbleColor: null }; }

export function applyProfile(base: Profile, overrides: ProfileOverrides): Profile {
  const result = { ...base, name: overrides.name ?? base.name };
  for (const [key] of detailFields) result[key] = overrides[key] ?? base[key];
  return result;
}

export function applyAppearance(base: Appearance, overrides: AppearanceOverrides): Appearance {
  return { iconId: (overrides.iconId ?? base.iconId) || null,
    imageIds: [...(overrides.imageIds ?? base.imageIds)], bubbleColor: (overrides.bubbleColor ?? base.bubbleColor) || null };
}

export function omitImages<T extends Appearance | AppearanceOverrides>(display: T): T {
  return { ...display, iconId: null, imageIds: display.imageIds === null ? null : [] };
}

// Version 6 stores one resolved override. Appending is an explicit, one-time copy.
export function variantBook(common: string, entry: string, mode: 'append' | 'replace' | 'inherit'): string | null {
  if (mode === 'inherit') return null;
  if (mode === 'replace') return entry;
  if (!entry) return null;
  return common ? common + '\n\n' + entry : entry;
}
