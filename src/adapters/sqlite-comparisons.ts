import type { ComparisonPort } from '../application/ports/comparisons.ts';
import { StorageConflict } from '../application/ports/storage.ts';
import { id, integer, object, text } from '../core/domain/schema.ts';
import type { SqlExecutor } from './sqlite-storage.ts';

const head = object({ revision: integer, operationId: id, payload: text });

export class SQLiteComparisons implements ComparisonPort {
  private readonly sql: SqlExecutor;
  private ready = false;
  constructor(sql: SqlExecutor) { this.sql = sql; }

  private async initialize() {
    if (this.ready) return;
    await this.sql(`CREATE TABLE IF NOT EXISTS tnv2_comparisons (
      slot INTEGER PRIMARY KEY CHECK (slot = 1), revision INTEGER NOT NULL,
      operation_id TEXT NOT NULL, payload TEXT NOT NULL
    )`);
    this.ready = true;
  }

  async read() {
    await this.initialize();
    const rows = await this.sql('SELECT revision, operation_id AS operationId, payload FROM tnv2_comparisons');
    if (!rows.length) return null;
    const row = rows[0];
    if (rows.length !== 1 || !head(row) || row.revision < 1) throw new Error('Invalid comparison storage');
    return row;
  }

  async replace(expectedRevision: number, operationId: string, payload: string) {
    await this.initialize();
    // Never drop the revision on reset. A delayed writer must not resurrect an old run.
    const revision = expectedRevision + 1;
    if (expectedRevision === 0) {
      await this.sql('INSERT OR IGNORE INTO tnv2_comparisons (slot, revision, operation_id, payload) VALUES (1, 1, ?, ?)',
        [operationId, payload]);
    } else {
      await this.sql('UPDATE tnv2_comparisons SET revision = ?, operation_id = ?, payload = ? WHERE slot = 1 AND revision = ?',
        [revision, operationId, payload, expectedRevision]);
    }
    const saved = await this.read();
    if (saved?.revision !== revision || saved.operationId !== operationId || saved.payload !== payload) throw new StorageConflict();
  }
}
