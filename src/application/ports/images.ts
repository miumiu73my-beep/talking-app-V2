import type { Raster } from '../../core/domain/raster.ts';

export type ImageBytes = Uint8Array<ArrayBuffer>;
export interface ImageFiles {
  write(name: string, bytes: ImageBytes): Promise<void>;
  read(name: string): Promise<ImageBytes | null>;
}
export type RasterProcessor = (bytes: ImageBytes, source: Raster, maxEdge: number) => Promise<ImageBytes>;
