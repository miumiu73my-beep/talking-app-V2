import type { CastInput, ScenarioCasts } from '../application/scenario-cast.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Control, Scenario } from '../core/domain/catalog.ts';
import { defaultCast } from '../core/domain/scenario-settings.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { formatProfile } from '../core/domain/profile-preview.ts';
import { castRoleLabel } from './cast-chooser.ts';
import { action, element, label } from './character-dom.ts';

const notesFields = [['relation', '関係'], ['address', 'お互いの呼び方'], ['past', '関係の背景'], ['distance', '現在の距離感'],
  ['fixed', '固定する人物関係'], ['forbidden', '禁止する関係変化'], ['supplement', 'シナリオ固有の人物補足']] as const;

export function renderScenarioCast(service: ScenarioCasts, base: Scenario, session: DiagnosticSession, rebase: () => void) {
  const node = element('div');
  const input = element('input');
  input.type = 'search';
  const choices = element('div', undefined, 'cast-options');
  const container = element('div', undefined, 'scenario-cast-list');
  const summary = element('p', undefined, 'character-muted');
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const fieldset = element('fieldset', undefined, 'character-edit-inputs');
  let draft: CastInput[] = service.list(base.id);
  const removed = new Map<string, CastInput>();
  const aiRoles = new Map<string, Control>();
  let limit = 12;
  let dirty = false;
  let busy = false;
  let pending = false;

  function controls(id: string, name: string, member?: CastInput) {
    const buttons = element('div', undefined, 'cast-roles');
    buttons.setAttribute('role', 'group');
    buttons.setAttribute('aria-label', name + 'の担当');
    for (const [role, text] of [['user-only','自分'],['ai-main','AI'],['forbidden','操作禁止']] as const) {
      const active = role === 'ai-main' ? aiCanControl(member?.control) : member?.control === role;
      const button = action(text, () => {
        if (active || busy || pending) return;
        const current = draft.find(item => item.characterId === id);
        if (current !== member) return;
        const control = role === 'ai-main' ? aiRoles.get(id) ?? role : role;
        if (member) member.control = control;
        else {
          const prior = removed.get(id);
          draft.push(prior ? { ...prior, control } : { characterId:id, control, variantId:null, notes:defaultCast() });
          removed.delete(id);
        }
        mark();
        draw();
      });
      button.setAttribute('aria-pressed', String(active));
      buttons.append(button);
    }
    return buttons;
  }

  function candidates() {
    const selected = new Set(draft.map(item => item.characterId));
    const all = service.candidates();
    const available = (input.value ? service.candidates(input.value) : all).filter(char => !selected.has(char.id));
    const names = new Set<string>(), ambiguous = new Set<string>();
    for (const item of all) {
      if (names.has(item.name)) ambiguous.add(item.name);
      names.add(item.name);
    }
    choices.replaceChildren(...available.slice(0,limit).map(char => {
      const row = element('div', undefined, 'cast-option');
      const title = element('strong', char.name);
      if (ambiguous.has(char.name)) title.append(element('small',' ／ '+char.id.slice(0,8),'character-muted'));
      row.append(title,controls(char.id,char.name));
      return row;
    }));
    if (available.length > limit) choices.append(action('さらに表示', () => { limit += 12; candidates(); }));
    if (!available.length) choices.append(element('p', input.value ? '該当する未配役の人物はいません。' :
      draft.length ? '全員を配役しました。' : '「キャラクター」で人物を登録してください。','character-muted'));
    return ambiguous;
  }
  function check() {
    const ai = draft.filter(item => aiCanControl(item.control)).length;
    const user = draft.filter(item => item.control === 'user-only').length;
    summary.textContent = '自分が演じる '+user+'人 ／ AIが演じる '+ai+'人' +
      (user ? '' : '。「自分」を1人以上選んでください') + (ai ? '' : '。「AI」を1人以上選んでください');
  }
  function mark() { dirty = true; status.textContent = '変更した配役は「会話を始める」でも保存できます。'; check(); }
  function move(index: number, delta: number) {
    const next = index + delta;
    const member = draft[index];
    const other = draft[next];
    if (!member || !other) return;
    draft[index] = other;
    draft[next] = member;
    mark();
    draw();
  }
  function draw() {
    const ambiguous = candidates();
    check();
    container.replaceChildren(...draft.map((member, index) => {
      const id = member.characterId;
      if (aiCanControl(member.control)) aiRoles.set(id, member.control);
      const card = element('div', undefined, 'cast-member');
      const title = element('strong');
      const details = element('details');
      const field = element('select');
      const variants = service.variants(id, base.worldId);
      field.add(new Option('共通プロフィールを使用', ''));
      variants.forEach((variant, index) => field.add(new Option((variant.overrides.name ?? 'AU差分 ' + (index + 1)) + ' ／ ' + variant.id.slice(0, 8), variant.id)));
      if (member.variantId && !variants.some(item => item.id === member.variantId)) field.add(new Option('利用できないAU差分', member.variantId));
      field.value = member.variantId ?? '';
      const preview = element('details');
      const profile = element('pre');
      preview.append(element('summary', '共通・適用後のプロフィール'), profile);
      const refresh = () => {
        const alias = variants.find(v=>v.id===member.variantId)?.overrides.name;
        const original = service.name(id);
        const name = alias && alias!==original ? alias+'（'+original+'）' : original;
        title.textContent = name + (ambiguous.has(original) ? ' ／ '+id.slice(0,8) : '') + ' ／ ' + castRoleLabel(member.control);
        if (!preview.open) return;
        const value = service.profiles(member, base.worldId);
        profile.textContent = value ? '共通\n' + formatProfile(value.shared) + '\n\n適用後\n' + formatProfile(value.resolved) : '利用できない配役です。';
      };
      preview.ontoggle = refresh;
      field.onchange = () => { member.variantId = field.value || null; mark(); refresh(); };
      refresh();
      details.append(element('summary','詳細設定'));
      if (aiCanControl(member.control)) {
        const role = element('select');
        role.add(new Option('AIメイン','ai-main'));
        role.add(new Option('AIサブ','ai-sub'));
        role.value = member.control;
        role.onchange = () => {
          member.control = role.value === 'ai-sub' ? 'ai-sub' : 'ai-main';
          aiRoles.set(id, member.control);
          mark();
          refresh();
        };
        details.append(label('AIの担当区分',role));
      }
      const earlier = action('上へ', () => move(index, -1));
      const later = action('下へ', () => move(index, 1));
      earlier.disabled = index === 0;
      later.disabled = index === draft.length - 1;
      details.append(label('AU差分', field), preview, ...notesFields.map(([key, title]) => {
        const value = element('textarea');
        value.value = member.notes[key];
        value.oninput = () => { member.notes[key] = value.value; mark(); };
        return label(title, value);
      }), earlier, later, action('配役から外す', () => { removed.set(id,member); draft.splice(index, 1); mark(); draw(); }));
      card.append(title,controls(id,service.name(id),member),details);
      return card;
    }));
  }

  input.oninput = () => { limit=12; candidates(); };
  const save = action('配役を保存', () => void submit(false));
  const retry = action('配役の保存を再試行', () => void submit(true));
  retry.hidden = true;
  function reset() {
    draft = service.list(base.id);
    aiRoles.clear();
    removed.clear();
    dirty = false;
    status.textContent = '';
    draw();
  }
  async function submit(again: boolean) {
    if (busy || (pending && !again)) return false;
    if (!dirty && !again) return true;
    busy = true;
    fieldset.disabled = retry.disabled = true;
    status.textContent = '保存中…';
    const before = service.version;
    try {
      await session.exclusive(() => again ? service.retry() : service.save(base, draft));
      rebase();
      pending = false;
      reset();
      status.textContent = '配役を保存しました。';
      return true;
    } catch (error) {
      pending = service.state === 'failed' && (pending || before !== service.version);
      status.textContent = (pending ? '保存失敗。配役を保持しています。 ' : '') + (error instanceof Error ? error.message : '保存できませんでした。');
      return false;
    } finally {
      busy = false;
      fieldset.disabled = pending;
      retry.disabled = false;
      retry.hidden = !pending;
    }
  }
  const actions = element('div',undefined,'actions');
  actions.append(save,action('編集中の配役を取り消す', reset));
  fieldset.append(summary,container,label('未配役の人物を検索',input),choices,actions);
  node.append(fieldset,retry,status);
  draw();
  return { title: '登場人物', node, dirty: () => dirty || busy, saveCast: async () => {
    if (!draft.some(m=>m.control==='user-only') || !draft.some(m=>aiCanControl(m.control))) {
      check();
      return false;
    }
    return submit(pending);
  } };
}
