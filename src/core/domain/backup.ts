import type { Dataset } from './dataset.ts';
import { omitImages } from './profile.ts';
import { upgradeDataset } from './upgrade.ts';
import { decodeDataset } from './validate.ts';
import { encode } from './changes.ts';
import { instant, integer, object, oneOf, string, text } from './schema.ts';
import type { Asset } from './catalog.ts';

const envelope = object({ format: oneOf('talking-novel-v2-backup'), version: oneOf(1), checksum: text, payload: text });
const body = object({
  mode: oneOf('text', 'full'), createdAt: instant, dataset: objectUnknown,
  omittedAssets: integer, images: objectUnknown,
});
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

function objectUnknown(value: unknown): value is unknown { return value !== undefined; }

export type Backup = {
  mode: 'text' | 'full'; createdAt: string; dataset: Dataset; omittedAssets: number;
  images: { assetId: string; base64: string }[];
};

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function exportBackup(
  dataset: Dataset, createdAt: string, images?: ReadonlyMap<string, string>,
): Promise<string> {
  const copy = structuredClone(dataset);
  const omittedAssets = images ? 0 : copy.assets.length;
  if (!images) {
    copy.assets = [];
    for (const character of copy.characters) character.appearance = omitImages(character.appearance);
    for (const variant of copy.variants) {
      variant.appearance = { ...omitImages(variant.appearance), iconId: variant.appearance.iconId === null ? null : '' };
    }
    for (const scenario of copy.scenarios) {
      scenario.listing.coverId = null;
      scenario.display.backgroundId = null;
    }
    for (const episode of copy.episodes) episode.details.backgroundId = null;
    for (const room of copy.rooms) {
      room.snapshot.scenario.coverId = null;
      room.snapshot.scenario.display.backgroundId = null;
      if (room.snapshot.episode) room.snapshot.episode.details.backgroundId = null;
      for (const member of room.snapshot.cast) member.appearance = omitImages(member.appearance);
    }
  }
  copy.checkpoints = [];
  const payload = encode({
    mode: images ? 'full' : 'text', createdAt, dataset: copy, omittedAssets,
    images: images ? [...images].map(([assetId, base64]) => ({ assetId, base64 })) : [],
  });
  const result = encode({ format: 'talking-novel-v2-backup', version: 1, payload, checksum: await sha256(payload) });
  await decodeBackup(result);
  return result;
}

export async function decodeBackup(json: string): Promise<Backup> {
  if (json.length > MAX_JSON_BYTES || new TextEncoder().encode(json).length > MAX_JSON_BYTES) throw new Error('Backup exceeds supported size');
  const file: unknown = JSON.parse(json);
  if (!envelope(file) || await sha256(file.payload) !== file.checksum) throw new Error('Invalid backup format or checksum');
  const payload: unknown = JSON.parse(file.payload);
  if (!body(payload)) throw new Error('Invalid backup payload');
  const dataset = decodeDataset(upgradeDataset(payload.dataset));
  const images = payload.images;
  if (dataset.checkpoints.length > 0 || !Array.isArray(images)) throw new Error('Invalid portable backup');
  if (payload.mode === 'text' && (dataset.assets.length > 0 || images.length > 0)) throw new Error('Unexpected image in text backup');
  if (payload.mode === 'full' && (dataset.assets.length !== images.length || payload.omittedAssets !== 0)) {
    throw new Error('Incomplete image backup');
  }
  const entries = [];
  const assets = new Map(dataset.assets.map(asset => [asset.id, asset]));
  const image = object({ assetId: text, base64: string });
  for (const entry of images as unknown[]) {
    if (!image(entry)) throw new Error('Invalid image entry');
    const asset = assets.get(entry.assetId);
    if (!asset) throw new Error('Unknown or duplicate backup image');
    validateImage(entry.base64, asset);
    assets.delete(asset.id);
    entries.push(entry);
  }
  return { mode: payload.mode, createdAt: payload.createdAt, dataset, omittedAssets: payload.omittedAssets, images: entries };
}

function validateImage(base64: string, asset: Asset): void {
  if (base64.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3)) throw new Error('Image exceeds supported size');
  const bytes = atob(base64);
  if (btoa(bytes) !== base64 || bytes.length !== asset.bytes || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('Invalid image content or size');
  }
  const signatures = {
    'image/png': bytes.startsWith('\x89PNG\r\n\x1a\n') && asset.fileName.endsWith('.png'),
    'image/jpeg': bytes.startsWith('\xff\xd8\xff') && /\.jpe?g$/.test(asset.fileName),
    'image/webp': bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP' && asset.fileName.endsWith('.webp'),
    'image/gif': /^(GIF87a|GIF89a)/.test(bytes) && asset.fileName.endsWith('.gif'),
  };
  if (!signatures[asset.mime]) throw new Error('Image signature does not match metadata');
}
