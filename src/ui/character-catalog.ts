import type { CharacterTransfer } from '../application/character-transfer.ts';
import { renderCharacterTransfer } from './character-transfer-view.ts';
import { renderCastPreview } from './cast-chooser.ts';
import type { CharacterImages } from '../application/character-images.ts';
import { renderAppearance } from './character-appearance.ts';
import { thumbnailView } from './character-thumbnails.ts';
import type { CharacterRow, Characters } from '../application/characters.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { renderCard } from './character-card.ts';
import { action, element, label } from './character-dom.ts';
import type { Variants } from '../application/variants.ts';
import { renderVariants } from './variant-editor.ts';
import { renderCharacterEditor } from './character-editor.ts';

export function renderCharacterCatalog(service: Characters, session: DiagnosticSession, variants: Variants, images: CharacterImages, transfer: CharacterTransfer) {
  const section = element('section', undefined, 'character-workspace');
  section.id = 'characters';
  const header = element('div', undefined, 'character-heading');
  const title = element('div');
  title.append(element('h2', 'キャラクター'), element('p', '人物設定と世界観ごとのAUを管理します。', 'character-muted'));
  const create = action('＋ 新規作成', () => edit(), 'character-primary');
  header.append(title, create);

  const layout = element('div', undefined, 'character-layout');
  const catalog = element('div', undefined, 'character-catalog');
  const filters = element('div', undefined, 'character-filters');
  const search = element('input');
  search.type = 'search';
  search.placeholder = '名前・タグ・紹介';
  const tags = element('select');
  const sort = element('select');
  sort.add(new Option('名前順', 'name'));
  sort.add(new Option('更新日時順', 'recent'));
  const favorites = element('input');
  favorites.type = 'checkbox';
  const deleted = element('input');
  deleted.type = 'checkbox';
  const list = element('div', undefined, 'character-grid');
  const thumbnails = thumbnailView(id => session.background(() => images.display(id)));
  const cards = new Map<string, { key: string; node: HTMLElement; visual: HTMLElement | undefined }>();
  let tagOptions = '';
  let running = false;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let opener: HTMLElement | null = null;
  const empty = element('p', undefined, 'character-empty');
  const toggle = action('リスト表示', () => {
    const isList = list.classList.toggle('character-list');
    toggle.textContent = isList ? 'カード表示' : 'リスト表示';
    toggle.setAttribute('aria-pressed', String(isList));
  });
  toggle.setAttribute('aria-pressed', 'false');
  const editor = element('aside');
  editor.hidden = true;
  let currentEditor: ReturnType<typeof renderCharacterEditor> | undefined;
  const storage = element('p', undefined, 'character-muted');
  const report = element('p', undefined, 'character-status');
  report.setAttribute('role', 'status');
  const retry = action('保存を再試行', () => void run(() => service.retry()));
  filters.append(label('検索', search), label('タグ', tags), label('並べ替え', sort),
    label('お気に入り', favorites), label('削除済み', deleted), toggle);
  catalog.append(filters, storage, report, retry, list);
  layout.append(catalog, editor);
  section.append(header, layout, renderCharacterTransfer(transfer, session));

  function redraw() {
    if (section.hidden) return;
    const state = service.state;
    const available = state !== 'unloaded';
    storage.textContent = running ? '処理中…' : available ? ({
      saved: '保存済み', saving: '保存中', dirty: '未保存の変更があります', failed: '保存失敗。変更はこの画面に保持されています。',
    })[state] : '保存先に接続できません。LaylaでSQLiteを読み込むと編集できます。';
    create.disabled = !available || state === 'saving' || running;
    create.title = !available ? 'Laylaの保存先への接続が必要です。' : running ? '別の処理を実行中です。' : '';
    filters.hidden = !available;
    retry.hidden = state !== 'failed';
    const availableTags = [...new Set(service.list({ deleted: deleted.checked }).flatMap(row => row.tags))].sort();
    const key = JSON.stringify(availableTags);
    if (key !== tagOptions) {
      const selected = tags.value;
      tags.replaceChildren(new Option('すべて', ''), ...availableTags.map(tag => new Option(tag, tag)));
      tags.value = availableTags.includes(selected) ? selected : '';
      tagOptions = key;
    }
    const rows = service.list({ query: search.value, tag: tags.value, sort: sort.value === 'recent' ? 'recent' : 'name',
      favorites: favorites.checked, deleted: deleted.checked });
    const visible = new Set(rows.map(row => row.id));
    for (const [id, card] of cards) {
      if (visible.has(id)) continue;
      if (card.visual) thumbnails.forget(card.visual);
      card.node.remove();
      cards.delete(id);
    }
    empty.textContent = deleted.checked ? '削除済みのキャラクターはありません。' :
      search.value || tags.value || favorites.checked ? '条件に合うキャラクターがありません。' : '「新規作成」から最初のキャラクターを登録できます。';
    if (rows.length || !available) empty.remove();
    else if (!empty.isConnected) list.append(empty);
    rows.forEach((row, index) => {
      const stamp = JSON.stringify(row);
      let card = cards.get(row.id);
      if (card?.key !== stamp) {
        if (card?.visual) thumbnails.forget(card.visual);
        card?.node.remove();
        let visual: HTMLElement | undefined;
        const node = renderCard(row, kind => handle(row, kind),
          () => void run(() => service.favorite(row.id, row.updatedAt, !row.favorite)), (target, id) => {
            visual = target;
            thumbnails.watch(target, id);
          });
        card = { key: stamp, node, visual };
        cards.set(row.id, card);
      }
      const before = list.children.item(index);
      if (before !== card.node) list.insertBefore(card.node, before);
    });
  }

  async function run(work: () => Promise<unknown>): Promise<void> {
    if (running) return;
    running = true;
    report.textContent = '';
    redraw();
    try { await session.exclusive(async () => { await work(); }); }
    catch (error) { report.textContent = error instanceof Error ? error.message : '操作に失敗しました。'; }
    finally { running = false; redraw(); }
  }

  function handle(row: CharacterRow, kind: 'edit' | 'duplicate' | 'delete' | 'restore'): void {
    if (kind === 'edit') { edit(row.id); return; }
    if (kind === 'delete' && !window.confirm('「' + row.name + '」を削除済みに移しますか？')) return;
    void run(() => service[kind](row.id, row.updatedAt));
  }

  function close() {
    currentEditor = undefined;
    editor.replaceChildren();
    editor.hidden = true;
    layout.classList.remove('editing-character');
    redraw();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else create.focus({ preventScroll: true });
    opener = null;
  }

  function edit(id?: string) {
    if (currentEditor && !currentEditor.requestClose()) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const base = id ? service.detail(id) : undefined;
    if (id && !base) return;
    let baseline = base;
    const extras = base ? [renderVariants(variants, session, base.id), renderAppearance(base, service, session, images, latest => {
      if (baseline && JSON.stringify([baseline.profile, baseline.tags, baseline.favorite, baseline.deletedAt]) ===
          JSON.stringify([latest.profile, latest.tags, latest.favorite, latest.deletedAt])) baseline = latest;
    }), renderCastPreview(base.id, base.profile.name)] : [];
    let versionBeforeSave = service.dataVersion;
    const form = renderCharacterEditor(base, {
      async save(input, icon) {
        versionBeforeSave = service.dataVersion;
        await session.exclusive(async () => {
          if (baseline) await service.update(baseline.id, baseline.updatedAt, input);
          else await service.create(input, icon
            ? async () => images.prepare(new Uint8Array(await icon.arrayBuffer()), 'icon')
            : undefined);
        });
      },
      hasPending: () => service.state === 'failed' && service.dataVersion !== versionBeforeSave,
      archive: content => session.exclusive(() => session.share({
        name: 'talking-novel-v2-character-draft.json', mime: 'application/json', content,
      })),
      retry: () => session.exclusive(() => service.retry()), close,
    }, extras);
    currentEditor = form;
    editor.replaceChildren(form.element);
    editor.hidden = false;
    layout.classList.add('editing-character');
    form.element.querySelector('input')?.focus({ preventScroll: true });
    if (matchMedia('(max-width: 759px)').matches) editor.scrollIntoView({ block: 'start' });
  }

  search.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(redraw, 100); };
  for (const filter of [tags, sort, favorites, deleted]) filter.onchange = redraw;
  session.onChange(redraw);
  redraw();
  return { panel: section, open: edit, refresh: redraw, close,
    canLeave: () => !running && (currentEditor?.requestClose() ?? true) };
}
