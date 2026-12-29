import { blankWorld } from '../application/worlds.ts';
import type { Worlds, WorldInput } from '../application/worlds.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label, settingSections } from './character-dom.ts';

const worldFields = [
  ['intro', '短い紹介'], ['era', '時代'], ['setting', '舞台'], ['society', '社会制度'], ['organizations', '組織・職業'],
  ['powers', '異能・魔法'], ['rules', 'ルール'], ['prohibitions', '禁止事項'], ['glossary', '用語'], ['notes', '世界観の補足（旧・自由記述）'],
] as const;

export function renderWorlds(service: Worlds, session: DiagnosticSession) {
  const panel = element('section', undefined, 'character-workspace');
  panel.id = 'worlds';
  const heading = element('div', undefined, 'character-heading');
  const create = action('＋ 新規世界観', () => open(), 'character-primary');
  heading.append(element('h2', '世界観・設定集'), create);
  const layout = element('div', undefined, 'character-layout');
  const catalog = element('div', undefined, 'character-catalog');
  const search = element('input');
  search.type = 'search';
  const deleted = element('input');
  deleted.type = 'checkbox';
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const list = element('div', undefined, 'character-grid');
  const editor = element('aside');
  editor.hidden = true;
  const retry = action('保存を再試行', () => void run(() => service.retry()));
  let dirty = false;
  let busy = false;
  const hasChanges = () => dirty;
  function allowed() { return !busy && (!dirty || window.confirm('未保存の世界観設定を破棄しますか？')); }
  function close() {
    dirty = false;
    editor.hidden = true;
    editor.replaceChildren();
    layout.classList.remove('editing-character');
  }
  async function run(work: () => Promise<unknown>, afterwards?: () => void) {
    if (busy) return;
    busy = true;
    status.textContent = '保存中…';
    try { await session.exclusive(async () => { await work(); }); status.textContent = '保存済み'; afterwards?.(); }
    catch (error) { status.textContent = error instanceof Error ? error.message : '保存できませんでした。'; }
    finally { busy = false; draw(); }
  }
  function draw() {
    if (panel.hidden) return;
    create.disabled = service.state === 'unloaded' || busy;
    retry.hidden = service.state !== 'failed';
    const rows = service.list(search.value, deleted.checked);
    list.replaceChildren(...rows.map(row => {
      const card = element('article', undefined, 'character-card-body character-card');
      card.append(element('h3', row.name), element('p', row.intro), element('p',
        '人物差分 ' + row.variants + '件 ・ シナリオ ' + row.scenarios + '件', 'character-muted'),
        action(row.deletedAt ? '詳細・復元' : '詳細・編集', () => open(row.id)));
      return card;
    }));
    if (!rows.length) list.append(element('p', service.state === 'unloaded' ? 'Laylaの保存先への接続が必要です。' : '該当する世界観はありません。', 'character-empty'));
  }
  function open(id?: string) {
    if (!allowed()) return;
    close();
    const base = id ? service.detail(id) : undefined;
    if (id && !base) return;
    const draft: WorldInput = base ? { name: base.name, description: base.description, details: structuredClone(base.details) } : blankWorld();
    const form = element('form', undefined, 'character-editor');
    const name = element('input');
    name.required = true;
    name.value = draft.name;
    const field = (title: string, value: string, set: (value: string) => void) => {
      const input = element('textarea');
      input.value = value;
      input.readOnly = Boolean(base?.deletedAt);
      input.oninput = () => { set(input.value); dirty = true; status.textContent = '未保存の変更があります。'; };
      return label(title, input);
    };
    name.readOnly = Boolean(base?.deletedAt);
    name.oninput = () => { draft.name = name.value; dirty = true; status.textContent = '未保存の変更があります。'; };
    const { basic, advanced } = settingSections('名前だけで保存できます');
    basic.append(label('世界観の名前（必須）', name),
      field('世界観の説明・自由記述', draft.description, value => { draft.description = value; }));
    if (draft.details.notes.trim() && !draft.description.trim()) {
      basic.append(element('p', '以前の自由記述は「詳細設定」の「世界観の補足」にあります。', 'character-muted'));
    }
    advanced.append(...worldFields.map(([key, title]) =>
      field(title, draft.details[key], value => { draft.details[key] = value; })));
    form.append(element('h3', base ? base.name : '世界観を作成'), basic, advanced);
    if (base) {
      const links = service.links(base.id);
      const related = element('details', undefined, 'character-edit-group');
      related.append(element('summary', '使用中の設定と関連ロア'),
        element('p', 'ルーム ' + links.rooms + '件'),
        element('p', 'シナリオ　' + (links.scenarios.map(item => item.name).join('、') || 'なし')),
        element('p', 'キャラクター差分　' + (links.variants.map(item => item.name).join('、') || 'なし')));
      for (const book of links.lore) {
        const checked = element('input');
        checked.type = 'checkbox';
        checked.checked = draft.details.loreIds.includes(book.id);
        checked.disabled = Boolean(base.deletedAt);
        checked.onchange = () => {
          draft.details.loreIds = checked.checked ? [...draft.details.loreIds, book.id] : draft.details.loreIds.filter(id => id !== book.id);
          dirty = true;
          status.textContent = '未保存の変更があります。';
        };
        related.append(label(book.name, checked));
      }
      advanced.append(related);
      if (base.deletedAt) form.append(action('世界観を復元', () => void run(() => service.restore(base), close)));
      else {
        const variants = element('input');
        variants.type = 'checkbox';
        const scenarios = element('input');
        scenarios.type = 'checkbox';
        const copy = element('details', undefined, 'character-edit-group');
        copy.append(element('summary', '世界観を複製'), label('人物差分を含める', variants), label('シナリオを含める', scenarios),
          element('p', '差分を含めない場合は共通プロフィールを参照します。ロアとルームは複製対象外です。', 'character-muted'),
          action('複製を作成', () => { if (allowed()) void run(() => service.duplicate(base, { variants: variants.checked, scenarios: scenarios.checked }), close); }));
        advanced.append(copy, action('世界観を削除', () => {
          if (allowed() && window.confirm('使用されていない世界観を削除済みに移しますか？')) void run(() => service.remove(base), close);
        }));
      }
    }
    const commands = element('div', undefined, 'character-editor-actions');
    if (!base?.deletedAt) commands.append(action('世界観を保存', () => form.requestSubmit(), 'character-primary'));
    commands.append(action('閉じる', () => { if (allowed()) close(); }));
    form.append(commands);
    form.onsubmit = event => {
      event.preventDefault();
      const version = service.version;
      void run(async () => {
        try { if (base) await service.update(base, draft); else await service.create(draft); }
        catch (error) { if (version !== service.version && service.state === 'failed') { dirty = false; close(); } throw error; }
      }, close);
    };
    editor.replaceChildren(form);
    editor.hidden = false;
    layout.classList.add('editing-character');
    name.focus({ preventScroll: true });
    if (matchMedia('(max-width: 759px)').matches) editor.scrollIntoView({ block: 'start' });
  }
  const filters = element('div', undefined, 'character-filters');
  filters.append(label('世界観を検索', search), label('削除済み', deleted), retry);
  catalog.append(filters, list);
  layout.append(catalog, editor);
  panel.append(heading, status, layout, element('p', 'ロアブックの作成・編集は準備中です。', 'character-muted'));
  search.oninput = deleted.onchange = draw;
  session.onChange(draw);
  window.addEventListener('beforeunload', event => {
    if (!hasChanges()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  draw();
  return { panel, canLeave: allowed, close, refresh: draw };
}
