import type { LaylaSDK } from '@layla-network/sdk';
import type { TextExport } from '../application/ports/text-export.ts';

export function laylaTextExport(utils: LaylaSDK['utils']): TextExport {
  return async file => {
    const bytes = new TextEncoder().encode(file.content);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const result = await utils.saveFile(file.name, bytes, true, { signal: controller.signal });
      if (result.success !== true || result.filename !== file.name) throw new Error('Laylaがファイル書込の成功を返しませんでした');
    } finally {
      clearTimeout(timer);
    }
  };
}
