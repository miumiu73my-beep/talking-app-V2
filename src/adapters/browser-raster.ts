import type { RasterProcessor } from '../application/ports/images.ts';
import { assertDimensions } from '../core/domain/raster.ts';

export const resizeRaster: RasterProcessor = async (bytes, header, edge) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: header.mime }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('画像をデコードできません。'));
      image.src = url;
    });
    const { naturalWidth: width, naturalHeight: height } = image;
    assertDimensions(width, height);
    const scale = Math.min(1, edge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('画像を縮小できません。');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('画像を変換できません。')),
      header.mime === 'image/jpeg' ? 'image/jpeg' : 'image/webp', 0.87));
    canvas.width = canvas.height = 1;
    return new Uint8Array(await result.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
};
