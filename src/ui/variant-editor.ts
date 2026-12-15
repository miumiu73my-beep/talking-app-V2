import type { CharacterVariant } from '../core/domain/catalog.ts';
import type { Variants } from '../application/variants.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { detailFields, inheritProfile, variantBook } from '../core/domain/profile.ts';
import type { Profile } from '../core/domain/profile.ts';
import { action, element, label } from './character-dom.ts';

function describe(profile: Profile) {
  const lines = ['名前　' + profile.name];
  for (const [key, title] of detailFields) {
    if (profile[key]) lines.push(title + '　' + profile[key]);
  }
  return lines.join('\n');
}

export function renderVariants(service: Variants, session: DiagnosticSession, characterId: string) {
  const panel = element('div');
  const controls = element('fieldset', undefined, 'character-edit-inputs');
  const choices = element('select');
  const worlds = element('select');
  const newWorld = element('input');
  const feedback = element('p', undefined, 'character-status');
  feedback.setAttribute('role', 'status');
  const fields = element('div');
  const comparison = element('details');
  const compareText = element('pre', undefined, 'variant-comparison');
  comparison.append(element('summary', '共通設定とAU適用後を比較'), compareText);
  const duplicateWorld = element('select');
  let current = '';
  let draft = inheritProfile();
  let dirty = false;
  let busy = false;
  let pendingSelection: string | undefined;
  let copiedFrom: string | undefined;
  let selected: CharacterVariant | undefined;

  function sync() {
    const available = service.worlds();
    const currentWorld = worlds.value;
    const copyInto = duplicateWorld.value;
    choices.replaceChildren(new Option('新しい差分', ''), ...service.list(characterId).map((item, index) =>
      new Option((available.find(world => world.id === item.worldId)?.name ?? item.worldId) +
        ' ・ ' + (item.overrides.name ?? '差分 ' + (index + 1)), item.id)));
    choices.value = current;
    worlds.replaceChildren(new Option('AUを選択', ''), ...available.map(world => new Option(world.name, world.id)));
    duplicateWorld.replaceChildren(new Option('複製先のAU', ''), ...available.map(world => new Option(world.name, world.id)));
    worlds.value = selected?.worldId ?? currentWorld;
    duplicateWorld.value = copyInto;
    worlds.disabled = current !== '' || busy;
    duplicate.disabled = !current || busy;
    remove.disabled = !current || busy;
    retry.hidden = pendingSelection === undefined && service.state !== 'failed';
    controls.disabled = busy || !retry.hidden;
  }
  function preview() {
    if (!comparison.open) return;
    const base = service.base(characterId);
    if (base) compareText.textContent = '共通設定\n' + describe(base.profile) +
      '\n\nAU適用後\n' + describe(service.preview(characterId, draft));
  }
  function markDirty() {
    dirty = true;
    feedback.textContent = 'AU差分に未保存の変更があります。';
    preview();
  }

  function drawFields() {
    fields.replaceChildren();
    const details = element('details');
    details.append(element('summary', '項目ごとの継承と上書き'));
    const base = service.base(characterId);
    const common = base?.profile.notes ?? '';
    const mode = element('select');
    mode.add(new Option('共通をコピーして追記', 'append'));
    mode.add(new Option('このAUの記述で置換', 'replace'));
    mode.add(new Option('共通をそのまま継承', 'inherit'));
    mode.value = draft.notes === null ? 'append' : 'replace';
    const book = element('textarea', undefined, 'character-book');
    book.value = draft.notes ?? '';
    book.placeholder = 'この世界での役割、能力、関係など';
    const help = element('p', undefined, 'character-muted');
    const apply = (edited: boolean) => {
      const strategy = mode.value === 'inherit' || mode.value === 'replace' ? mode.value : 'append';
      book.disabled = strategy === 'inherit';
      help.textContent = strategy === 'inherit' ? '保存済みの共通ブックに追従します。入力欄の内容は保存されません。'
        : strategy === 'replace' ? 'このAUでは入力欄の全文を使います。空欄で保存すると明示的な空になります。'
        : '空欄なら継承。追記すると保存済みの共通ブックを一度だけコピーし、以後は独立します。';
      copiedFrom = strategy === 'append' && book.value ? common : undefined;
      if (!edited) return;
      draft.notes = variantBook(common, book.value, strategy);
      markDirty();
    };
    apply(false);
    book.oninput = mode.onchange = () => apply(true);
    fields.append(label('ブックの扱い', mode), help, label('AU固有の設定', book));
    for (const [key, title] of [['name', '名前'], ...detailFields] as const) {
      if (key === 'notes') continue;
      const inherit = element('input');
      inherit.type = 'checkbox';
      inherit.checked = draft[key] === null;
      const text = element(key === 'name' ? 'input' : 'textarea');
      text.value = draft[key] ?? '';
      text.disabled = inherit.checked;
      text.placeholder = base?.profile[key] ?? '';
      const row = element('div', undefined, 'character-variant-field');
      row.append(label(title, text), label(title + 'を共通設定から継承', inherit));
      inherit.onchange = () => {
        text.disabled = inherit.checked;
        draft[key] = inherit.checked ? null : text.value;
        markDirty();
      };
      text.oninput = () => { draft[key] = text.value; markDirty(); };
      details.append(row);
    }
    fields.append(details);
    preview();
  }

  function choose(id: string) {
    current = id;
    selected = service.list(characterId).find(item => item.id === current);
    draft = selected ? { ...selected.overrides } : inheritProfile();
    dirty = false;
    feedback.textContent = '';
    sync();
    drawFields();
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    controls.disabled = retry.disabled = true;
    panel.setAttribute('aria-busy', 'true');
    try {
      await session.exclusive(work);
      feedback.textContent = dirty ? 'AU差分に未保存の変更があります。' : '保存済み';
    }
    catch (error) { feedback.textContent = error instanceof Error ? error.message : '保存できませんでした。'; }
    finally { busy = retry.disabled = false; panel.removeAttribute('aria-busy'); sync(); }
  }

  choices.onchange = () => {
    if (dirty && !window.confirm('未保存のAU編集を破棄しますか？')) { choices.value = current; return; }
    choose(choices.value);
  };
  comparison.ontoggle = preview;
  const addWorld = action('AUを登録', () => void run(async () => {
    const id = await service.createWorld(newWorld.value);
    newWorld.value = '';
    sync();
    if (!current) worlds.value = id;
  }));
  const save = action('AU差分を保存', () => void run(async () => {
    const value = selected;
    if (copiedFrom !== undefined && copiedFrom !== service.base(characterId)?.profile.notes) {
      throw new Error('共通ブックが更新されました。追記内容を控えて開き直してください。');
    }
    const before = new Set(service.list(characterId).map(item => item.id));
    try {
      if (value) await service.update(value, { ...draft });
      else current = await service.create(characterId, worlds.value, { ...draft });
      choose(current);
    } catch (error) {
      if (service.state === 'failed') {
        pendingSelection = value?.id ?? service.list(characterId).find(item => !before.has(item.id))?.id;
      }
      throw error;
    }
  }), 'character-primary');
  const duplicate = action('差分を複製', () => void run(async () => {
    const value = selected;
    if (!value) return;
    if (dirty && !window.confirm('保存済みの差分を複製しますか？')) return;
    choose(await service.duplicate(value, duplicateWorld.value));
  }));
  const remove = action('差分を削除', () => {
    const value = selected;
    if (value && window.confirm('このAU差分を論理削除しますか？')) void run(async () => { await service.delete(value); choose(''); });
  });
  const retry = action('AU保存を再試行', () => void run(async () => {
    await service.retry();
    if (pendingSelection !== undefined) {
      choose(pendingSelection);
      pendingSelection = undefined;
    }
  }));
  const reset = action('編集中の差分を取り消す', () => {
    if (!dirty || window.confirm('未保存のAU編集を破棄しますか？')) choose(current);
  });
  const register = element('details');
  register.append(element('summary', '新しいAUを登録'), label('新しいAU名', newWorld), addWorld);
  const manage = element('details');
  manage.append(element('summary', '複製・削除'), label('複製先のAU', duplicateWorld), duplicate, remove);
  const actions = element('div', undefined, 'variant-actions');
  actions.append(save, reset);
  controls.append(label('編集する差分', choices), label('適用先のAU', worlds), register, fields, comparison,
    actions, manage);
  panel.append(controls, retry, feedback);
  choose('');
  return { title: 'AU設定', element: panel, unsaved: () => dirty || busy };
}
