import { sha256 } from '../core/domain/backup.ts';
import { appearance, blankProfile, detailFields, inheritProfile } from '../core/domain/profile.ts';
import type { Profile, ProfileOverrides } from '../core/domain/profile.ts';
import { array, boolean, isRecord, nullable, object, oneOf, string, text } from '../core/domain/schema.ts';
import { formatProfile } from '../core/domain/profile-preview.ts';
import { cleanTags } from './catalog.ts';

const format = 'talking-novel-v2-characters';
export const characterTransferLimit = 2 * 1024 * 1024;
const envelope = object({ format: oneOf(format), version: oneOf(1), checksum: text, payload: text });
const tagsRule = array(text);
const colorRule = (value: unknown): value is string => typeof value === 'string' &&
  appearance({ iconId: null, imageIds: [], bubbleColor: value });
const colorOverride = (value: unknown): value is string | null => value === null || value === '' || colorRule(value);
const profileKeys = ['name', ...detailFields.map(([key]) => key)] as const;

export type PortableVariant = { worldKey: string; worldName: string; overrides: ProfileOverrides; bubbleColor: string | null };
export type PortableCharacter = { profile: Profile; tags: string[]; favorite: boolean; bubbleColor: string | null;
  variants: PortableVariant[]; importSource: string };

export function checkTransferSize(raw: string): void {
  if (raw.length > characterTransferLimit || new TextEncoder().encode(raw).length > characterTransferLimit) {
    throw new Error('キャラクター設定のファイルは2 MiBまでです。');
  }
}

export async function portableJson(characters: readonly PortableCharacter[]): Promise<string> {
  if (!characters.length || characters.length > 200) throw new Error('書き出すキャラクターを1〜200件選択してください。');
  const payload = JSON.stringify({ characters });
  const file = JSON.stringify({ format, version: 1, payload, checksum: await sha256(payload) });
  checkTransferSize(file);
  return file;
}

export function portableText(characters: readonly PortableCharacter[], markdown: boolean): string {
  if (!characters.length) throw new Error('書き出すキャラクターを選択してください。');
  const blocks = characters.flatMap(character => [formatProfile(character.profile),
    ...character.variants.map(variant => JSON.stringify({ AU: variant.worldName, 差分: variant.overrides }, null, 2)),
    ...(character.importSource ? [character.importSource] : [])]);
  const body = blocks.join('\n\n');
  if (!markdown) { checkTransferSize(body); return body; }
  let fenceLength = 3;
  for (const match of body.matchAll(/^[ \t]{0,3}(~+)/gm)) fenceLength = Math.max(fenceLength, (match[1]?.length ?? 0) + 1);
  const fence = '~'.repeat(fenceLength);
  const result = '# キャラクター設定\n\n' + fence + 'text\n' + body + '\n' + fence + '\n';
  checkTransferSize(result);
  return result;
}

export async function readCharacters(raw: string, sourceFormat: 'json' | 'text', name: string): Promise<PortableCharacter[]> {
  checkTransferSize(raw);
  if (sourceFormat === 'text') {
    if (!raw.trim()) throw new Error('人物設定を入力してください。');
    return [{ profile: { ...blankProfile(name.trim() || '取り込んだキャラクター'), notes: raw },
      tags: [], favorite: false, bubbleColor: null, variants: [], importSource: '' }];
  }
  const decoded: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (isRecord(decoded) && decoded.format === 'talking-novel-v2-character-draft') {
    return [entry(({ ...decoded, variants: [], bubbleColor: null }), ['format'])];
  }
  if (!envelope(decoded) || await sha256(decoded.payload) !== decoded.checksum) {
    throw new Error('キャラクターJSONの形式またはチェックサムが不正です。');
  }
  const payload: unknown = JSON.parse(decoded.payload);
  if (!isRecord(payload) || !Array.isArray(payload.characters) ||
      payload.characters.length < 1 || payload.characters.length > 200) throw new Error('キャラクター一覧が不正です。');
  const result = payload.characters.map(value => entry(value));
  const names = new Map<string, string>();
  for (const item of result) {
    for (const variant of item.variants) {
      const seen = names.get(variant.worldKey);
      if (seen && seen !== variant.worldName) throw new Error('同じAUキーに異なる名称があります。');
      names.set(variant.worldKey, variant.worldName);
    }
  }
  const rootUnknown = unknownFields(payload, ['characters']);
  if (result[0] && Object.keys(rootUnknown).length) {
    result[0].importSource += '\n' + JSON.stringify({ root: rootUnknown });
  }
  return result;
}

function entry(value: unknown, ignored: string[] = []): PortableCharacter {
  if (!isRecord(value) || !isRecord(value.profile) || !text(value.profile.name) ||
      !Array.isArray(value.variants) || value.variants.length > 30 || !tagsRule(value.tags) ||
      !boolean(value.favorite) || !nullable(colorRule)(value.bubbleColor) ||
      (value.importSource !== undefined && !string(value.importSource))) throw new Error('人物設定の項目が不正です。');
  const profile = blankProfile(value.profile.name.trim());
  for (const [key] of detailFields) {
    if (value.profile[key] === undefined) continue;
    if (!string(value.profile[key])) throw new Error('人物設定の本文が不正です。');
    profile[key] = value.profile[key];
  }
  const variantUnknown: unknown[] = [];
  const variants = value.variants.map((raw, index): PortableVariant => {
    if (!isRecord(raw) || !text(raw.worldKey) || !text(raw.worldName) || !isRecord(raw.overrides) ||
        !colorOverride(raw.bubbleColor)) throw new Error('AU差分が不正です。');
    const overrides = inheritProfile();
    for (const key of profileKeys) {
      const field = raw.overrides[key];
      if (field === undefined) continue;
      if (!nullable(key === 'name' ? text : string)(field)) throw new Error('AU差分の上書き項目が不正です。');
      overrides[key] = field;
    }
    const unknown = unknownFields(raw, ['worldKey', 'worldName', 'overrides', 'bubbleColor']);
    const unknownOverrides = unknownFields(raw.overrides, profileKeys);
    if (Object.keys(unknown).length || Object.keys(unknownOverrides).length) {
      variantUnknown.push({ index, ...unknown, overrides: unknownOverrides });
    }
    return { worldKey: raw.worldKey, worldName: raw.worldName, overrides, bubbleColor: raw.bubbleColor };
  });
  const unknown = unknownFields(value, ['profile', 'tags', 'favorite', 'bubbleColor', 'variants', 'importSource', ...ignored]);
  const unknownProfile = unknownFields(value.profile, profileKeys);
  const source = [value.importSource ?? ''];
  if (Object.keys(unknown).length || Object.keys(unknownProfile).length || variantUnknown.length) {
    source.push(JSON.stringify({ record: unknown, profile: unknownProfile, variants: variantUnknown }));
  }
  return { profile, tags: cleanTags(value.tags), favorite: value.favorite, bubbleColor: value.bubbleColor,
    variants, importSource: source.filter(Boolean).join('\n') };
}

function unknownFields(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}
