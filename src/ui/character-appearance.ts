import type { CharacterImages } from '../application/character-images.ts';
import type { Characters } from '../application/characters.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Character } from '../core/domain/catalog.ts';
import { bubbleColor, bubbleInk, imageLimits } from '../core/domain/raster.ts';
import type { ImageKind } from '../core/domain/raster.ts';
import { action, element, label } from './character-dom.ts';
import { thumbnailView } from './character-thumbnails.ts';

export function renderAppearance(base: Character, service: Characters, session: DiagnosticSession, images: CharacterImages,
  updated: (latest: Character) => void) {
  let source = base;
  let busy = false;
  let dirty = false;
  const panel = element('div');
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const color = element('input');
  color.type = 'color';
  const gallery = element('div', undefined, 'character-gallery');
  const previews = element('div', undefined, 'bubble-previews');
  const thumbnails = thumbnailView(id => session.background(() => images.display(id)));
  const icon = element('input');
  const reference = element('input');
  for (const input of [icon, reference]) {
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
  }
  const refresh = () => {
    if (!dirty) color.value = source.appearance.bubbleColor ?? bubbleColor(source.id);
    thumbnails.reset();
    const entries = [[source.appearance.iconId, 'アイコン'] as const,
      ...source.appearance.imageIds.map((id, index) => [id, '参考画像 ' + (index + 1)] as const)];
    gallery.replaceChildren(...entries.map(([id, name]) => {
      const item = element('div');
      const preview = element('div', id ? '読込待ち・欠損時はこのまま表示' : '画像未登録', 'character-gallery-image');
      if (id) thumbnails.watch(preview, id);
      item.append(element('strong', name), preview);
      if (id) item.append(action('解除', () => void run(() => images.update(source, appearance => {
        if (name === 'アイコン') appearance.iconId = null;
        else appearance.imageIds = appearance.imageIds.filter(image => image !== id);
      }))));
      return item;
    }));
    renderBubbles();
  };
  const renderBubbles = () => {
    previews.replaceChildren(...['light', 'dark'].map(theme => {
      const preview = element('div', undefined, 'bubble-preview bubble-' + theme);
      const speech = element('p', '「この道を行こう」', 'bubble-ai');
      speech.style.backgroundColor = color.value;
      speech.style.color = bubbleInk(color.value);
      preview.append(element('strong', theme === 'light' ? 'ライト' : 'ダーク'), speech,
        element('p', 'キャラクターは小道を指した。', 'bubble-action'),
        element('p', '「先に見てみるね」', 'bubble-user'),
        element('p', '木々の間を風が渡った。', 'bubble-narrator'));
      return preview;
    }));
  };
  async function run(work: () => Promise<void>, commitsColor = false) {
    if (busy) return;
    busy = true;
    status.textContent = '保存中…';
    const before = service.dataVersion;
    try {
      await session.exclusive(work);
      if (commitsColor) dirty = false;
      status.textContent = '保存済み';
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '画像を保存できませんでした。';
    } finally {
      busy = false;
      const latest = service.detail(base.id);
      if (latest && service.dataVersion !== before) { source = latest; updated(latest); }
      refresh();
    }
  }
  const upload = (input: HTMLInputElement, kind: ImageKind) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > imageLimits.inputBytes || file.size === 0) {
      status.textContent = '12 MiB以下の画像を選択してください。';
      return;
    }
    void run(async () => { await images.add(source, new Uint8Array(await file.arrayBuffer()), kind); });
  };
  icon.onchange = () => upload(icon, 'icon');
  reference.onchange = () => upload(reference, 'gallery');
  color.oninput = () => { dirty = true; renderBubbles(); };
  panel.append(
    label('立ち絵・参考画像を追加', reference), gallery,
    label('吹き出しカラー', color),
    action('色を保存', () => void run(() => images.update(source, appearance => { appearance.bubbleColor = color.value; }), true)),
    action('自動配色に戻す', () => void run(() => images.update(source, appearance => { appearance.bubbleColor = null; }), true)),
    action('編集中の色を取り消す', () => { dirty = false; refresh(); }), previews);
  refresh();
  const quick = element('div');
  quick.append(label('アイコンを変更（選択時に保存）', icon), status);
  return { quick, title: '画像・カラー', element: panel, unsaved: () => busy || dirty, dispose: () => thumbnails.reset() };
}
