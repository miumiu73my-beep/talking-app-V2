export const imageLimits = { inputBytes: 12 * 1024 * 1024, pixels: 12_500_000, dimension: 8192,
  iconEdge: 384, galleryEdge: 1536, galleryCount: 8, outputBytes: 5 * 1024 * 1024 };
export type RasterMime = 'image/png' | 'image/jpeg' | 'image/webp';
export type Raster = { mime: RasterMime; width: number; height: number };
export type ImageKind = 'icon' | 'gallery';

export function rasterInfo(bytes: Uint8Array): Raster {
  if (bytes.length < 24 || bytes.length > imageLimits.inputBytes) throw new Error('画像は12 MiB以下にしてください。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const marker = (offset: number, label: string) =>
    [...label].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  let dimensions: Raster | undefined;
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 && marker(12, 'IHDR')) {
    dimensions = { mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  } else if (view.getUint16(0) === 0xffd8) {
    dimensions = jpegDimensions(view);
  } else if (marker(0, 'RIFF') && marker(8, 'WEBP') && view.getUint32(4, true) + 8 === bytes.length) {
    const u24 = (at: number) => view.getUint16(at, true) + view.getUint8(at + 2) * 65536;
    if (marker(12, 'VP8X') && bytes.length >= 30 && !(view.getUint8(20) & 2)) {
      dimensions = { mime: 'image/webp', width: u24(24) + 1, height: u24(27) + 1 };
    } else if (marker(12, 'VP8L') && bytes.length >= 25 && view.getUint8(20) === 47) {
      const packed = view.getUint32(21, true);
      dimensions = { mime: 'image/webp', width: (packed & 16383) + 1, height: ((packed >>> 14) & 16383) + 1 };
    } else if (marker(12, 'VP8 ') && bytes.length >= 30 && view.getUint8(23) === 0x9d &&
        view.getUint8(24) === 1 && view.getUint8(25) === 0x2a) {
      dimensions = { mime: 'image/webp', width: view.getUint16(26, true) & 16383, height: view.getUint16(28, true) & 16383 };
    }
  }
  if (!dimensions) throw new Error('PNG、JPEGまたは静止WebPを選択してください。');
  assertDimensions(dimensions.width, dimensions.height);
  return dimensions;
}

export function assertDimensions(width: number, height: number): void {
  if (!width || !height || width > imageLimits.dimension || height > imageLimits.dimension ||
      width * height > imageLimits.pixels) throw new Error('画像のピクセル数が上限を超えています。');
}

function jpegDimensions(view: DataView): Raster | undefined {
  let at = 2;
  while (at + 4 <= view.byteLength && view.getUint8(at) === 0xff) {
    while (at < view.byteLength && view.getUint8(at) === 0xff) at++;
    if (at + 3 > view.byteLength) break;
    const marker = view.getUint8(at++);
    if (marker === 0xda || marker === 0xd9) break;
    const length = view.getUint16(at);
    if (length < 2 || at + length > view.byteLength) break;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
      return { mime: 'image/jpeg', height: view.getUint16(at + 3), width: view.getUint16(at + 5) };
    }
    at += length;
  }
  return undefined;
}

export async function imageDigest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function bubbleColor(id: string): string {
  const palette = ['#6647a2', '#206c69', '#a44060', '#315f9f', '#7d5724', '#8e466f'];
  let code = 0;
  for (const char of id) code = (code * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return palette[code % palette.length] ?? '#6647a2';
}

export function bubbleInk(hex: string): string {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map(value =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
}
