import type { LaylaSDK } from '@layla-network/sdk';
import type { ImageFiles } from '../application/ports/images.ts';
import { isAssetFileName } from '../core/domain/catalog.ts';
import { imageLimits } from '../core/domain/raster.ts';

export function laylaImageFiles(utils: LaylaSDK['utils']): ImageFiles {
  async function call<T>(name: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!isAssetFileName(name)) throw new Error('画像ファイル名が無効です。');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try { return await run(controller.signal); }
    finally { clearTimeout(timer); }
  }
  return {
    write: (name, bytes) => call(name, async signal => {
      const result = await utils.saveFile(name, bytes, false, { signal });
      if (result.success !== true || result.filename !== name ||
          (result.size !== undefined && result.size !== bytes.length)) throw new Error('画像の書込を確認できませんでした。');
    }),
    read: name => call(name, async signal => {
      const result = await utils.readFile(name, { signal });
      if (result.filename !== name) throw new Error('画像の応答が一致しません。');
      if (result.content_base64 === null) return null;
      if (result.content_base64.length > Math.ceil(imageLimits.inputBytes / 3) * 4 + 100) {
        throw new Error('画像の読込サイズが上限を超えています。');
      }
      const payload = result.content_base64.replace(/^data:[^,]*;base64,/i, '');
      return Uint8Array.from(atob(payload), char => char.charCodeAt(0));
    }),
  };
}
