import { laylaImageFiles } from './layla-image-files.ts';
import { LaylaLlm } from './layla-llm.ts';
import { LaylaSDK } from '@layla-network/sdk';
import { SQLiteStorage, laylaSql } from './sqlite-storage.ts';
import { laylaTextExport } from './layla-text-export.ts';

export function openLaylaSession() {
  const sdk = new LaylaSDK();
  return { llm: new LaylaLlm(sdk), storage: new SQLiteStorage(laylaSql(sdk.db)), exportText: laylaTextExport(sdk.utils), images: laylaImageFiles(sdk.utils) };
}
