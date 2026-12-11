import type { StoragePort } from './ports/storage.ts';
import type { SaveMetric } from '../diagnostics/metrics.ts';

export function measureStorage(
  storage: StoragePort, record: (entry: SaveMetric) => void, clock = () => performance.now(),
): StoragePort {
  async function measure<T>(operation: SaveMetric['operation'], run: () => Promise<T>): Promise<T> {
    const start = clock();
    let success = false;
    try {
      const result = await run();
      success = true;
      return result;
    } finally {
      try { record({ kind: 'storage', operation, ms: clock() - start, success }); }
      catch { /* Measurement must not change storage results. */ }
    }
  }
  return {
    load: revision => measure('load', () => storage.load(revision)),
    commit: batch => measure('commit', () => storage.commit(batch)),
  };
}
