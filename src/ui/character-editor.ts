import type { CharacterInput } from '../application/characters.ts';
import type { Character } from '../core/domain/catalog.ts';
import { blankProfile } from '../core/domain/profile.ts';
import { action, element, label } from './character-dom.ts';

export type EditorActions = {
  save: (input: CharacterInput) => Promise<void>;
  retry: () => Promise<void>;
  close: () => void;
};

export function renderCharacterEditor(base: Character | undefined, events: EditorActions): HTMLElement {
  const profile = base?.profile ?? blankProfile();
  const editor = element('form', undefined, 'character-editor');
  const name = element('input');
  name.value = profile.name;
  name.required = true;
  const desc = element('textarea');
  desc.value = profile.description;
  const report = element('p');
  report.setAttribute('role', 'status');
  const save = action('保存', () => editor.requestSubmit(), 'character-primary');
  const retry = action('保存を再試行', () => {
    void events.retry().then(events.close, () => { report.textContent = '保存できませんでした。'; });
  });
  retry.hidden = true;
  editor.onsubmit = event => {
    event.preventDefault();
    save.disabled = true;
    void events.save({ profile: { ...profile, name: name.value, description: desc.value },
      tags: base?.tags ?? [], favorite: base?.favorite ?? false }).catch((error: unknown) => {
      report.textContent = error instanceof Error ? error.message : '保存できませんでした。';
      retry.hidden = false;
    }).finally(() => { save.disabled = false; });
  };
  editor.append(element('h3', base ? 'プロフィールを編集' : 'キャラクターを作成'),
    label('名前', name), label('紹介', desc), report, save, retry, action('閉じる', events.close));
  return editor;
}
