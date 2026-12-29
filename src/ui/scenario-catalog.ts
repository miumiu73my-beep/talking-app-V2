import type { Scenarios, ScenarioRow } from '../application/scenarios.ts';
import type { CharacterImages } from '../application/character-images.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Scenario } from '../core/domain/catalog.ts';
import { action, element, label } from './character-dom.ts';
import { monogram } from './character-card.ts';
import { thumbnailView } from './character-thumbnails.ts';
import { renderScenarioEditor } from './scenario-editor.ts';
import type { ScenarioSection } from './scenario-editor.ts';

type Options = {
  sections?: (base: Scenario, rebase: () => void) => ScenarioSection[];
  start?: (id: string, target: HTMLElement) => void;
  transfer?: HTMLElement;
};

export function renderScenarios(service: Scenarios, session: DiagnosticSession, images: CharacterImages, options: Options = {}) {
  const panel = element('section', undefined, 'character-workspace');
  panel.id = 'scenarios';
  const heading = element('div', undefined, 'character-heading');
  const create = action('＋ 新規シナリオ', () => open(), 'character-primary');
  heading.append(element('h2', 'シナリオ'), create);
  const layout = element('div', undefined, 'character-layout');
  const catalog = element('div', undefined, 'character-catalog');
  const filters = element('div', undefined, 'character-filters');
  const search = element('input');
  search.type = 'search';
  const au = element('select');
  const tag = element('select');
  const sort = element('select');
  sort.add(new Option('名前順', 'name'));
  sort.add(new Option('更新日時順', 'recent'));
  const favorite = element('input');
  favorite.type = 'checkbox';
  const deleted = element('input');
  deleted.type = 'checkbox';
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const list = element('div', undefined, 'character-grid scenario-grid');
  const editor = element('aside');
  editor.hidden = true;
  const thumbs = thumbnailView(id => session.background(() => images.display(id)));
  const retry = action('保存を再試行', () => void run(() => service.retry()));
  const display = action('リスト表示', () => {
    const on = list.classList.toggle('character-list');
    display.textContent = on ? 'カード表示' : 'リスト表示';
    display.setAttribute('aria-pressed', String(on));
  });
  let current: ReturnType<typeof renderScenarioEditor> | undefined;
  let busy = false;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let drawn = '';
  const cards = new Map<string, { key: string; element: HTMLElement }>();
  const canLeave = () => !busy && (current?.allowed() ?? true);

  function close() {
    current?.dispose();
    current = undefined;
    editor.replaceChildren();
    editor.hidden = true;
    layout.classList.remove('editing-character');
  }
  function open(id?: string) {
    if (!canLeave()) return;
    close();
    const base = id ? service.detail(id) : undefined;
    if (id && (!base || base.deletedAt)) return;
    const extras = base && options.sections ? options.sections(base, () => {
      const updated = service.detail(base.id);
      if (updated) { base.updatedAt = updated.updatedAt; base.defaultEpisodeId = updated.defaultEpisodeId; }
    }) : [];
    current = renderScenarioEditor(service, session, images, base, extras, saved => {
      close();
      if (saved && !base) open(saved);
    });
    editor.replaceChildren(current.form);
    editor.hidden = false;
    layout.classList.add('editing-character');
    current.form.querySelector('input')?.focus({ preventScroll: true });
    if (matchMedia('(max-width: 759px)').matches) editor.scrollIntoView({ block: 'start' });
  }

  async function run(operation: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    status.textContent = '保存中…';
    try { await session.exclusive(async () => { await operation(); }); status.textContent = '保存済み'; }
    catch (error) { status.textContent = error instanceof Error ? error.message : '保存できませんでした。'; }
    finally { busy = false; draw(); }
  }

  function card(row: ScenarioRow) {
    const article = element('article', undefined, 'character-card scenario-card');
    article.dataset.scenarioId = row.id;
    const cover = element('div', monogram(row.name), 'character-visual');
    cover.setAttribute('aria-hidden', 'true');
    if (row.coverId) thumbs.watch(cover, row.coverId);
    const body = element('div', undefined, 'character-card-body');
    const avatars = element('div', undefined, 'scenario-avatars');
    for (const id of row.icons) {
      const item = element('span', '・', 'character-visual');
      thumbs.watch(item, id);
      avatars.append(item);
    }
    const tags = element('div', undefined, 'character-tags');
    tags.append(...row.tags.map(value => element('span', value)));
    const menu = element('details');
    menu.append(element('summary', '操作'));
    const use = (work: (base: Scenario) => Promise<unknown>) => {
      const base = service.detail(row.id);
      if (base && base.updatedAt === row.updatedAt) void run(() => work(base));
    };
    if (row.deletedAt) menu.append(action('復元', () => use(base => service.restore(base))));
    else {
      const copy = element('details', undefined, 'character-edit-group');
      const flags = [['basic', '基本設定'], ['casts', '配役'], ['episodes', '開始エピソード'],
        ['display', '表示設定'], ['references', '設定参照']] as const;
      const selections = flags.map(([key, title]) => {
        const control = element('input');
        control.type = 'checkbox';
        control.checked = key === 'basic';
        copy.append(label(title, control));
        return [key, control] as const;
      });
      const confirmCopy = () => use(base => {
        const choices = { basic: false, casts: false, episodes: false, display: false, references: false };
        for (const [key, control] of selections) choices[key] = control.checked;
        return service.duplicate(base, choices);
      });
      copy.prepend(element('summary', '複製する範囲'));
      copy.append(action('複製を作成', confirmCopy));
      const star = action(row.favorite ? '★' : '☆', () => use(base => service.favorite(base)), 'character-star');
      star.setAttribute('aria-label', row.name + 'のお気に入り');
      star.setAttribute('aria-pressed', String(row.favorite));
      menu.append(action('編集', () => open(row.id)), star, copy, action('削除', () => {
        if (window.confirm('シナリオを削除済みに移しますか？ 作成済みのルームは保持されます。')) use(base => service.remove(base));
      }));
      if (options.start) {
        const target = element('div');
        menu.append(action('新規ルーム', () => options.start?.(row.id, target)), target);
      }
    }
    body.append(element('h3', row.name), element('p', row.world, 'character-muted'), element('p', row.intro, 'character-intro'),
      avatars, tags, element('p', 'エピソード ' + row.episodes + ' ・ ルーム ' + row.rooms, 'character-muted'),
      element('time', new Intl.DateTimeFormat('ja', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.updatedAt)), 'character-muted'), menu);
    article.append(cover, body);
    return article;
  }

  function selectValues(input: HTMLSelectElement, values: { id: string; name: string }[]) {
    const key = JSON.stringify(values);
    if (input.dataset.key === key) return;
    const prior = input.value;
    input.replaceChildren(new Option('すべて', ''), ...values.map(item => new Option(item.name, item.id)));
    if (values.some(item => item.id === prior)) input.value = prior;
    input.dataset.key = key;
  }
  function draw() {
    if (panel.closest('[hidden]')) return;
    const unavailable = service.state === 'unloaded';
    create.disabled = unavailable || !service.worlds().length || busy;
    create.title = unavailable ? 'Laylaの保存先への接続が必要です。' : create.disabled ? '世界観の登録または処理の完了が必要です。' : '';
    retry.hidden = service.state !== 'failed';
    filters.hidden = unavailable;
    selectValues(au, service.worlds());
    const tags = [...new Set(service.list({ deleted: deleted.checked }).flatMap(item => item.tags))].sort();
    selectValues(tag, tags.map(value => ({ id: value, name: value })));
    const rows = service.list({ query: search.value, worldId: au.value, tag: tag.value,
      favorite: favorite.checked, deleted: deleted.checked, recent: sort.value === 'recent' });
    const key = JSON.stringify([unavailable, service.worlds().length, rows]);
    if (drawn === key) return;
    drawn = key;
    const visible = new Set(rows.map(item => item.id));
    const discard = (node: HTMLElement) => {
      for (const thumbnail of node.querySelectorAll<HTMLElement>('.character-visual')) thumbs.forget(thumbnail);
      node.remove();
    };
    for (const [id, item] of cards) {
      if (visible.has(id)) continue;
      discard(item.element);
      cards.delete(id);
    }
    list.querySelector('.character-empty')?.remove();
    rows.forEach((row, index) => {
      const key = JSON.stringify(row);
      let item = cards.get(row.id);
      if (item?.key !== key) {
        if (item) discard(item.element);
        item = { key, element: card(row) };
        cards.set(row.id, item);
      }
      const next = list.children.item(index);
      if (next !== item.element) list.insertBefore(item.element, next);
    });
    if (!rows.length) list.append(element('p', unavailable ? 'LaylaでSQLiteに接続してください。'
      : !service.worlds().length ? '世界観を登録してから、シナリオを作成できます。'
      : '条件に合うシナリオはありません。', 'character-empty'));
  }
  search.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(draw, 100); };
  for (const item of [au, tag, sort, favorite, deleted]) item.onchange = draw;
  filters.append(label('シナリオを検索', search), label('AU', au), label('タグ', tag), label('並べ替え', sort),
    label('お気に入りのみ', favorite), label('削除済み', deleted), display);
  catalog.append(filters, list);
  layout.append(catalog, editor);
  panel.append(heading, status, retry, layout);
  if (options.transfer) panel.append(options.transfer);
  session.onChange(draw);
  draw();
  return { panel, open, close, canLeave, refresh: draw };
}
