import { exportRoomText } from '../core/domain/transcript.ts';
import { importLegacy, previewLegacy } from './legacy-import.ts';
import { Recovery } from './recovery.ts';
import type { Saves } from './saves.ts';
import type { TextFile } from './ports/text-export.ts';

type Preview =
  | { type: 'restore'; text: string; revision: number }
  | { type: 'legacy'; text: string; fingerprint: string }
  | { type: 'revision'; restoreRevision: number; expectedRevision: number };

export class DataTransfer {
  private readonly saves: Saves;
  private readonly recovery: Recovery;
  private pending: Preview | undefined;

  constructor(saves: Saves) {
    this.saves = saves;
    this.recovery = new Recovery(saves);
  }

  options() {
    return {
      available: this.saves.state !== 'unloaded',
      rooms: this.saves.roomOptions(),
      checkpoints: this.saves.checkpointOptions(),
    };
  }

  async backup(): Promise<TextFile> {
    return { name: 'talking-novel-v2-backup.json', mime: 'application/json',
      content: await this.recovery.exportTextBackup(this.now()) };
  }

  transcript(roomId: string, markdown: boolean): TextFile {
    return { name: 'talking-novel-v2-transcript.' + (markdown ? 'md' : 'txt'), mime: 'text/plain',
      content: exportRoomText(this.saves.snapshot(), roomId, markdown ? 'markdown' : 'txt') };
  }

  async checkpoint(): Promise<void> {
    const now = this.now();
    await this.recovery.checkpoint(crypto.randomUUID(), now, '手動 ' + now);
  }

  async preview(text: string, legacy: boolean) {
    this.pending = undefined;
    if (legacy) {
      const result = await previewLegacy(this.saves, text, this.now());
      if (!result.duplicate) this.pending = { type: 'legacy', text, fingerprint: result.fingerprint };
      return { ready: !result.duplicate, message: [
        result.duplicate ? 'このデータは移行済みです。' : '既存データに追加します。',
        'ルーム ' + result.rooms + '件、会話 ' + result.messages + '件、候補 ' + result.candidates + '件。',
        ...result.warnings,
      ].join('\n') };
    }
    const result = await this.recovery.preview(text);
    if (result.images === 0) this.pending = { type: 'restore', text, revision: result.expectedRevision };
    return { ready: result.images === 0, message: [
      result.images ? '画像付き復元はこの端末から実行できません。' : '現在のデータを復元ポイントに保存してから置き換えます。',
      'ルーム ' + result.rooms + '件、会話 ' + result.messages + '件、候補 ' + result.candidates + '件。',
      '未送信入力 ' + result.drafts + '件、作成時刻 ' + result.createdAt + '、除外画像 ' + result.omittedAssets + '件。',
    ].join('\n') };
  }

  async previewCheckpoint(id: string) {
    this.pending = undefined;
    const point = this.saves.checkpointOptions().find(item => item.id === id);
    if (!point) throw new Error('復元ポイントが見つかりません');
    const preview = await this.recovery.previewRevision(point.revision);
    this.pending = { type: 'revision', restoreRevision: point.revision, expectedRevision: preview.expectedRevision };
    return '世代 ' + point.revision + '。ルーム ' + preview.rooms + '件、候補 ' + preview.candidates + '件。';
  }

  cancel(): void { this.pending = undefined; }

  async apply(): Promise<void> {
    const candidate = this.pending;
    this.cancel();
    if (!candidate) throw new Error('プレビューを作り直してください');
    const time = this.now();
    if (candidate.type === 'legacy') await importLegacy(this.saves, candidate.text, time, candidate.fingerprint);
    else if (candidate.type === 'restore') {
      await this.recovery.restorePortable(candidate.text, candidate.revision, crypto.randomUUID(), time);
    } else {
      await this.recovery.restoreRevision(candidate.restoreRevision, candidate.expectedRevision, crypto.randomUUID(), time);
    }
  }

  private now(): string { return new Date().toISOString(); }
}
