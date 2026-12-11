import type { LaylaSDK } from '@layla-network/sdk';
import { StorageConflict } from '../application/ports/storage.ts';
import type { SaveBatch, SavedDataset, StoragePort } from '../application/ports/storage.ts';
import { encodeJournal, JournalReplay } from '../core/domain/changes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';
import { integer, object, text } from '../core/domain/schema.ts';

export type SqlExecutor = (query: string, params?: unknown[]) => Promise<readonly unknown[]>;
const revisionRow = object({ revision: integer });
const journalRow = object({ revision: integer, payload: text });
const PAGE_SIZE = 64;

export function laylaSql(db: LaylaSDK['db']): SqlExecutor {
  return async (query, params = []) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const result = await db.executeSql(query, params, { signal: controller.signal });
      if (!Array.isArray(result.rows)) throw new Error('Invalid SQLite response');
      return result.rows;
    } finally {
      clearTimeout(timer);
    }
  };
}

export class SQLiteStorage implements StoragePort {
  private setup: Promise<void> | undefined;
  private readonly sql: SqlExecutor;

  constructor(sql: SqlExecutor) { this.sql = sql; }

  private initialize(): Promise<void> {
    this.setup ??= this.migrate().catch((error: unknown) => {
      this.setup = undefined;
      throw error;
    });
    return this.setup;
  }

  private async migrate(): Promise<void> {
    const [version] = await this.sql('PRAGMA user_version');
    const versionRow = object({ user_version: integer });
    if (!versionRow(version) || version.user_version > 1) throw new Error('Unsupported SQLite schema');
    if (version.user_version === 1) return;
    await this.sql(`CREATE TABLE IF NOT EXISTS tnv2_journal (
      revision INTEGER PRIMARY KEY, operation_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL
    )`);
    await this.sql('PRAGMA user_version = 1');
  }

  async load(requested?: number): Promise<SavedDataset> {
    await this.initialize();
    const [head] = await this.sql('SELECT COALESCE(MAX(revision), 0) AS revision FROM tnv2_journal');
    if (!revisionRow(head)) throw new Error('Missing storage head');
    const revision = requested ?? head.revision;
    if (!integer(revision) || revision > head.revision) throw new Error('Revision unavailable');
    const replay = new JournalReplay(emptyDataset());
    let cursor = 0;
    while (cursor < revision) {
      const rows = await this.sql(
        'SELECT revision, payload FROM tnv2_journal WHERE revision > ? AND revision <= ? ORDER BY revision LIMIT ?',
        [cursor, revision, PAGE_SIZE]);
      if (rows.length === 0) throw new Error('Incomplete storage journal');
      for (const row of rows) {
        if (!journalRow(row) || row.revision !== cursor + 1 || row.revision > revision) {
          throw new Error('Invalid storage revision sequence');
        }
        replay.apply(JSON.parse(row.payload) as unknown);
        cursor = row.revision;
      }
    }
    return { revision, data: replay.read() };
  }

  async commit(batch: SaveBatch): Promise<number> {
    await this.initialize();
    const revision = batch.expectedRevision + 1;
    const payload = encodeJournal(batch.changes);
    await this.sql(`INSERT OR IGNORE INTO tnv2_journal (revision, operation_id, payload)
      SELECT ?, ?, ? WHERE (SELECT COALESCE(MAX(revision), 0) FROM tnv2_journal) = ?`,
    [revision, batch.operationId, payload, batch.expectedRevision]);
    const [row] = await this.sql(
      'SELECT revision, payload FROM tnv2_journal WHERE operation_id = ?', [batch.operationId]);
    if (!journalRow(row) || row.revision !== revision || row.payload !== payload) throw new StorageConflict();
    return revision;
  }
}
