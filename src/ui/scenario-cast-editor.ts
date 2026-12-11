import type { CastInput, ScenarioCasts } from '../application/scenario-cast.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Scenario } from '../core/domain/catalog.ts';
import { defaultCast } from '../core/domain/scenario-settings.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { formatProfile } from '../core/domain/profile-preview.ts';
import { castPicker, castRoleLabel } from './cast-chooser.ts';
import { action, element, label } from './character-dom.ts';

const notesFields = [['relation', '関係'], ['address', 'お互いの呼び方'], ['past', '関係の背景'], ['distance', '現在の距離感'],
  ['fixed', '固定する人物関係'], ['forbidden', '禁止する関係変化'], ['supplement', 'シナリオ固有の人物補足']] as const;

export function renderScenarioCast(service: ScenarioCasts, base: Scenario, session: DiagnosticSession, rebase: () => void) {
  const node = element('div');
  const input = element('input');
  input.type = 'search';
  const choices = element('select');
  const container = element('div', undefined, 'scenario-cast-list');
  const summary = element('p', undefined, 'character-muted');
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const fieldset = element('fieldset', undefined, 'character-edit-inputs');
  let draft: CastInput[] = service.list(base.id);
  let dirty = false;
  let busy = false;
  let pending = false;

  function candidates() {
    const prior = choices.value;
    const available = service.candidates(input.value).filter(char => !draft.some(item => item.characterId === char.id));
    choices.replaceChildren(new Option('配役する人物を選択', ''), ...available.map(char => new Option(char.name + ' ／ ' + char.id.slice(0, 8), char.id)));
    if (available.some(char => char.id === prior)) choices.value = prior;
    add.disabled = !choices.value;
  }
  function check() {
    const ai = draft.filter(item => aiCanControl(item.control)).length;
    const user = draft.filter(item => item.control === 'user-only').length;
    summary.textContent = 'AI担当 ' + ai + '人 ／ ユーザー専用 ' + user + '人' +
      (ai && user ? '' : '。通常の開始には両方の配役が必要です。');
  }
  function mark() { dirty = true; status.textContent = '配役に未保存の変更があります。'; check(); }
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
    candidates();
    check();
    container.replaceChildren(...draft.map((member, index) => {
      const card = element('details', undefined, 'character-edit-group');
      const title = element('summary', service.name(member.characterId) + ' ／ ' + castRoleLabel(member.control));
      const field = element('select');
      const variants = service.variants(member.characterId, base.worldId);
      field.add(new Option('共通プロフィールを使用', ''));
      variants.forEach((variant, index) => field.add(new Option((variant.overrides.name ?? 'AU差分 ' + (index + 1)) + ' ／ ' + variant.id.slice(0, 8), variant.id)));
      if (member.variantId && !variants.some(item => item.id === member.variantId)) field.add(new Option('利用できないAU差分', member.variantId));
      field.value = member.variantId ?? '';
      const preview = element('details');
      const profile = element('pre');
      preview.append(element('summary', '共通・適用後のプロフィール'), profile);
      const refresh = () => {
        if (!preview.open) return;
        const value = service.profiles(member, base.worldId);
        profile.textContent = value ? '共通\n' + formatProfile(value.shared) + '\n\n適用後\n' + formatProfile(value.resolved) : '利用できない配役です。';
      };
      preview.ontoggle = refresh;
      field.onchange = () => { member.variantId = field.value || null; mark(); refresh(); };
      const pick = castPicker(member.control, role => { member.control = role; title.textContent = service.name(member.characterId) + ' ／ ' + castRoleLabel(role); mark(); });
      const earlier = action('上へ', () => move(index, -1));
      const later = action('下へ', () => move(index, 1));
      earlier.disabled = index === 0;
      later.disabled = index === draft.length - 1;
      card.append(title, label('AU差分', field), pick, preview, ...notesFields.map(([key, title]) => {
        const value = element('textarea');
        value.value = member.notes[key];
        value.oninput = () => { member.notes[key] = value.value; mark(); };
        return label(title, value);
      }), earlier, later, action('配役から外す', () => { draft.splice(index, 1); mark(); draw(); }));
      return card;
    }));
  }

  const add = action('登場人物を追加', () => {
    if (!choices.value || draft.some(item => item.characterId === choices.value)) return;
    draft.push({ characterId: choices.value, variantId: null, control: 'ai-main', notes: defaultCast() });
    mark();
    draw();
    (container.lastElementChild as HTMLDetailsElement | null)?.setAttribute('open', '');
  });
  input.oninput = candidates;
  choices.onchange = () => { add.disabled = !choices.value; };
  const save = action('配役を保存', () => void submit(false), 'character-primary');
  const retry = action('配役の保存を再試行', () => void submit(true));
  retry.hidden = true;
  async function submit(again: boolean) {
    if (busy) return;
    busy = true;
    fieldset.disabled = retry.disabled = true;
    status.textContent = '保存中…';
    const before = service.version;
    try {
      await session.exclusive(() => again ? service.retry() : service.save(base, draft));
      rebase();
      dirty = pending = false;
      draft = service.list(base.id);
      draw();
      status.textContent = '配役を保存しました。';
    } catch (error) {
      pending = service.state === 'failed' && (pending || before !== service.version);
      status.textContent = (pending ? '保存失敗。配役を保持しています。 ' : '') + (error instanceof Error ? error.message : '保存できませんでした。');
    } finally {
      busy = false;
      fieldset.disabled = pending;
      retry.disabled = false;
      retry.hidden = !pending;
    }
  }
  fieldset.append(label('キャラクターを検索', input), label('登場人物', choices), add, summary, container, save,
    action('編集中の配役を取り消す', () => { draft = service.list(base.id); dirty = false; status.textContent = ''; draw(); }));
  node.append(fieldset, retry, status);
  draw();
  return { title: '登場人物', node, dirty: () => dirty || busy };
}
