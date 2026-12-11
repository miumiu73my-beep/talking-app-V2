import { integer, isRecord } from './schema.ts';

const schema = 'layla-talking-story-backup';
const maxSize = 50_000_000;
type Row = Record<string, unknown>;
export type LegacyStory = { original: Row; active: Row; archives: Row[] };

function row(value: unknown): Row {
  if (!isRecord(value)) throw new Error('旧版JSONの構造が不正です');
  return value;
}

export function readLegacy(json: string): LegacyStory {
  if (json.length > maxSize || new TextEncoder().encode(json).length > maxSize) throw new Error('旧版JSONは50MBまでです');
  const original = row(JSON.parse(json.replace(/^\uFEFF/, '')));
  if (original.schema !== schema || (original.version !== 1 && original.version !== 2)) {
    throw new Error('対応するVer.1バックアップ形式ではありません');
  }
  const active = original.version === 1 ? original : row(original.payload);
  const sourceArchives = active.branches === undefined ? [] : active.branches;
  if (!Array.isArray(sourceArchives) || sourceArchives.length > 30) throw new Error('旧版の分岐一覧が不正です');
  const archives = sourceArchives.map(row);
  if (original.version === 1) return { original, active, archives };

  const body = expandBodies(original, [active.body, ...archives.map(branch => branch.body)]);
  return { original, active: { ...active, body: body[0] },
    archives: archives.map((branch, index) => ({ ...branch, body: body[index + 1] })) };
}

function expandBodies(root: Row, references: unknown[]): string[] {
  let total = 0;
  const combine = (prefix: unknown, suffix: unknown, base: string): string => {
    if (!integer(prefix) || prefix > base.length || typeof suffix !== 'string') throw new Error('旧版本文の参照位置が不正です');
    total += prefix + suffix.length;
    if (total > maxSize) throw new Error('展開した旧版本文が上限を超えました');
    return base.slice(0, prefix) + suffix;
  };

  if (root.kind === 'shared-prefix' && typeof root.baseBody === 'string') {
    const base = root.baseBody;
    return references.map(entry => {
      const { prefix, suffix } = row(entry);
      return combine(prefix, suffix, base);
    });
  }

  if (root.kind !== 'branch-prefix' || !Array.isArray(root.entries) || root.entries.length !== references.length) {
    throw new Error('未対応の旧版圧縮形式です');
  }
  const bodies: string[] = [];
  for (const entry of root.entries) {
    const { base, prefix, suffix } = row(entry);
    if (base === null && prefix === 0) {
      bodies.push(combine(prefix, suffix, ''));
      continue;
    }
    if (!integer(base) || base >= bodies.length) throw new Error('旧版圧縮本文の親参照が不正です');
    bodies.push(combine(prefix, suffix, bodies[base] ?? ''));
  }
  const used = new Set<number>();
  return references.map(reference => {
    if (!integer(reference) || reference >= bodies.length || used.has(reference)) throw new Error('旧版圧縮本文の参照が不正です');
    used.add(reference);
    return bodies[reference] ?? '';
  });
}

export function canonicalLegacy(value: unknown, depth = 0): string {
  if (depth > 64) throw new Error('旧版JSONが深くネストされています');
  if (Array.isArray(value)) return '[' + value.map(item => canonicalLegacy(item, depth + 1)).join(',') + ']';
  if (isRecord(value)) return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonicalLegacy(value[key], depth + 1)).join(',') + '}';
  return JSON.stringify(value);
}
