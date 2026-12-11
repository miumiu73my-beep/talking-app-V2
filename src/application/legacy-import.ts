import { convertLegacy } from '../core/domain/legacy-conversion.ts';
import { collectionNames } from '../core/domain/changes.ts';
import type { Saves } from './saves.ts';

export async function previewLegacy(saves: Saves, json: string, time: string) {
  const { data, record } = await convertLegacy(json, time);
  return {
    fingerprint: record.fingerprint, duplicate: saves.snapshot().legacyImports.some(item => item.fingerprint === record.fingerprint),
    rooms: record.branches.length, messages: data.messages.length, candidates: data.generations.length,
    warnings: record.warnings,
  };
}

export async function importLegacy(saves: Saves, json: string, time: string, expectedFingerprint: string): Promise<void> {
  const { data, record } = await convertLegacy(json, time);
  if (record.fingerprint !== expectedFingerprint) throw new Error('移行のプレビューが一致しません');
  saves.edit(current => {
    if (current.legacyImports.some(item => item.fingerprint === record.fingerprint)) throw new Error('同じ旧版データが移行済みです');
    for (const key of collectionNames) {
      Object.assign(current, { [key]: [...current[key], ...data[key]] });
    }
  });
  await saves.flush();
}
