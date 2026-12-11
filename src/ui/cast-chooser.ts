import { control, controlRoles } from '../core/domain/catalog.ts';
import type { Control } from '../core/domain/catalog.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { element, label } from './character-dom.ts';

const roles: Record<Control, { name: string; explanation: string }> = {
  'ai-main': { name: 'AIメイン', explanation: 'AIが主な担当として台詞・行動・心理を生成できます。' },
  'ai-sub': { name: 'AIサブ', explanation: 'AIが脇役として台詞・行動・心理を生成できます。' },
  'user-only': { name: 'ユーザー専用', explanation: 'ユーザーが台詞・行動・心理を決めます。' },
  forbidden: { name: '操作禁止', explanation: 'この人物は操作対象から外れます。' },
};

export function castRoleLabel(role: Control): string { return roles[role].name; }

export function castPicker(initial: Control, describe: (value: Control) => void) {
  const select = element('select');
  for (const role of controlRoles) select.add(new Option(castRoleLabel(role), role));
  select.value = initial;
  const help = element('p', roles[initial].explanation, 'character-muted');
  select.onchange = () => {
    if (!control(select.value)) return;
    help.textContent = roles[select.value].explanation;
    describe(select.value);
  };
  const container = element('div');
  container.append(label('操作権', select), help);
  return container;
}

export function renderCastPreview(characterId: string, name: string) {
  const container = element('div');
  const result = element('p');
  result.dataset.castCharacterId = characterId;
  result.setAttribute('role', 'status');
  const show = (role: Control) => {
    result.textContent = name + ' ／ ' + castRoleLabel(role) + ' ／ ' +
      (aiCanControl(role) ? 'AIの生成対象' : 'AIの生成対象外');
  };
  show('ai-main');
  container.append(castPicker('ai-main', show), result,
    element('p', '操作権はシナリオの配役で設定します。このプレビューの選択は保存されません。', 'character-muted'));
  return { title: '操作権プレビュー', element: container };
}
