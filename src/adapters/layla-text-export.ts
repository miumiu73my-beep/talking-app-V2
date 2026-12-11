import type { LaylaSDK } from '@layla-network/sdk';
import type { TextExport } from '../application/ports/text-export.ts';

export function laylaTextExport(utils: LaylaSDK['utils']): TextExport {
  return async file => {
    const bytes = new TextEncoder().encode(file.content);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      await utils.saveFile(file.name, btoa(binary), true, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}
