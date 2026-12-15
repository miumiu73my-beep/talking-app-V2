import { editTime } from '../characters/catalog.ts';
import { imageDigest, imageLimits, rasterInfo } from '../core/domain/raster.ts';
import type { ImageKind } from '../core/domain/raster.ts';
import type { Asset, Character } from '../core/domain/catalog.ts';
import type { ImageBytes, ImageFiles, RasterProcessor } from './ports/images.ts';
import { requireCharacter } from './characters.ts';
import type { Saves } from './saves.ts';

export class CharacterImages {
  private readonly saves: Saves;
  private readonly files: ImageFiles;
  private readonly resize: RasterProcessor;

  constructor(saves: Saves, files: ImageFiles, resize: RasterProcessor) {
    this.saves = saves;
    this.files = files;
    this.resize = resize;
  }

  async add(base: Character, source: ImageBytes, kind: ImageKind): Promise<void> {
    if (kind === 'gallery' && base.appearance.imageIds.length >= imageLimits.galleryCount) {
      throw new Error('立ち絵・参考画像は8枚までです。');
    }
    if (this.saves.readCharacter(base.id)?.updatedAt !== base.updatedAt || base.deletedAt !== null) {
      throw new Error('キャラクターの最新設定を開き直してください。');
    }
    const asset = await this.prepare(source, kind);
    const { id, createdAt: time } = asset;
    this.saves.edit(data => {
      const character = requireCharacter(data.characters, base.id, base.updatedAt);
      if (!data.assets.some(item => item.id === id)) data.assets.push(asset);
      character.updatedAt = editTime(character.updatedAt, time);
      if (kind === 'icon') character.appearance.iconId = id;
      else if (!character.appearance.imageIds.includes(id)) character.appearance.imageIds.push(id);
    });
    await this.saves.flush();
  }

  /** Only publish this asset in the same edit as its character reference. */
  async prepare(source: ImageBytes, kind: ImageKind): Promise<Asset> {
    const edge = kind === 'icon' ? imageLimits.iconEdge : imageLimits.galleryEdge;
    const bytes = await this.resize(source, rasterInfo(source), edge);
    const info = rasterInfo(bytes);
    if (Math.max(info.width, info.height) > edge || bytes.length > imageLimits.outputBytes) {
      throw new Error('縮小済み画像がサイズ上限を超えています。');
    }
    const hash = await imageDigest(bytes);
    const id = 'char-art-' + hash;
    const extension = info.mime === 'image/jpeg' ? 'jpg' : info.mime.slice(6);
    const existing = this.saves.readAsset(id);
    // Two WebViews may stage the same bytes concurrently. Each stages to a private immutable name.
    const fileName = existing?.fileName ?? id + '-' + crypto.randomUUID() + '.' + extension;
    if (existing && (existing.bytes !== bytes.length || existing.mime !== info.mime)) {
      throw new Error('同じ画像IDの保存情報が一致しません。');
    }
    if (!existing) await this.files.write(fileName, bytes);
    const saved = await this.files.read(fileName);
    if (!saved || saved.length !== bytes.length || await imageDigest(saved) !== hash) {
      throw new Error('画像の読み戻しを確認できませんでした。');
    }
    const time = new Date().toISOString();
    const asset: Asset = { id, fileName, bytes: bytes.length, mime: info.mime, roomId: null,
      createdAt: time, updatedAt: time, deletedAt: null };
    return existing ?? asset;
  }

  async display(id: string): Promise<{ bytes: ImageBytes; mime: string } | null> {
    const asset = this.saves.readAsset(id);
    if (!asset) return null;
    const bytes = await this.files.read(asset.fileName);
    if (!bytes || bytes.length !== asset.bytes) return null;
    const info = rasterInfo(bytes);
    if (info.mime !== asset.mime) return null;
    if (id.startsWith('char-art-') && id !== 'char-art-' + await imageDigest(bytes)) return null;
    return { bytes, mime: info.mime };
  }

  async update(base: Character, apply: (appearance: Character['appearance']) => void): Promise<void> {
    this.saves.edit(data => {
      const character = requireCharacter(data.characters, base.id, base.updatedAt);
      if (character.deletedAt !== null) throw new Error('削除済みのキャラクターです。');
      apply(character.appearance);
      character.updatedAt = editTime(character.updatedAt, new Date().toISOString());
    });
    await this.saves.flush();
  }
}
