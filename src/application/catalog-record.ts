import { editTime } from '../characters/catalog.ts';

export function recordMeta(id: string, time: string) {
  return { id, createdAt: time, updatedAt: time, deletedAt: null };
}

export function expectedRecord<T extends { id: string; updatedAt: string }>(
  records: T[], id: string, expected: string,
): T {
  const record = records.find(item => item.id === id);
  if (!record || record.updatedAt !== expected) throw new Error('設定が変更されています。最新の内容を開き直してください。');
  return record;
}

export const touch = editTime;
