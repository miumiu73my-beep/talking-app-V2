import { laylaImageFiles } from './layla-image-files.ts';
import { LaylaLlm } from './layla-llm.ts';
import { LaylaSDK } from '@layla-network/sdk';
import { SQLiteComparisons } from './sqlite-comparisons.ts';
import { SQLiteStorage, laylaSql } from './sqlite-storage.ts';
import { laylaTextExport } from './layla-text-export.ts';

export function openLaylaSession() {
  const sdk = new LaylaSDK();
  const sql = laylaSql(sdk.db);
  return { llm: new LaylaLlm(sdk), storage: new SQLiteStorage(sql), comparisons: new SQLiteComparisons(sql),
    exportText: laylaTextExport(sdk.utils), images: laylaImageFiles(sdk.utils) };
}
