import type { CharacterVariant } from '../core/domain/catalog.ts';
import type { Variants } from '../application/variants.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { detailFields, inheritProfile } from '../core/domain/profile.ts';
import { formatProfile } from '../core/domain/profile-preview.ts';
import { action, element, label } from './character-dom.ts';

export function renderVariants(service: Variants, session: DiagnosticSession, characterId: string) {
  const panel = element('div');
  const choices = element('select');
  const worlds = element('select');
  const newWorld = element('input');
  const feedback = element('p', undefined, 'character-status');
  feedback.setAttribute('role', 'status');
  const fields = element('div');
  const comparison = element('details');
  const compareText = element('pre');
  comparison.append(element('summary', '共通設定とAU適用後を比較'), compareText);
  const duplicateWorld = element('select');
  let current = '';
  let draft = inheritProfile();
  let dirty = false;
  let busy = false;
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
    retry.hidden = service.state !== 'failed';
  }
  function preview() {
    if (!comparison.open) return;
    const base = service.base(characterId);
    if (base) compareText.textContent = '共通設定\n' + formatProfile(base.profile) +
      '\n\nAU適用後\n' + formatProfile(service.preview(characterId, draft));
  }
  function drawFields() {
    fields.replaceChildren();
    const details = element('details');
    details.append(element('summary', '項目ごとの継承と上書き'));
    const base = service.base(characterId);
    for (const [key, title] of [['name', '名前'], ...detailFields] as const) {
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
        dirty = true;
        preview();
      };
      text.oninput = () => { draft[key] = text.value; dirty = true; preview(); };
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
    sync();
    drawFields();
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    panel.setAttribute('aria-busy', 'true');
    try { await session.exclusive(work); feedback.textContent = '保存済み'; }
    catch (error) { feedback.textContent = error instanceof Error ? error.message : '保存できませんでした。'; }
    finally { busy = false; panel.removeAttribute('aria-busy'); sync(); }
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
    const controls = { ...draft };
    if (value) await service.update(value, controls);
    else current = await service.create(characterId, worlds.value, controls);
    choose(current);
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
  const retry = action('AU保存を再試行', () => void run(async () => { await service.retry(); choose(current); }));
  const reset = action('編集中の差分を取り消す', () => choose(current));
  panel.append(label('新しいAU名', newWorld), addWorld, label('編集する差分', choices),
    label('適用先のAU', worlds), fields, comparison, save, reset, label('複製先のAU', duplicateWorld), duplicate, remove, retry, feedback);
  choose('');
  return { title: 'AU設定', element: panel, unsaved: () => dirty || busy };
}
