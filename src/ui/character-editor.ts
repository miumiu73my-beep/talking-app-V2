import { imageLimits } from '../core/domain/raster.ts';
import type { CharacterInput } from '../application/characters.ts';
import type { Character } from '../core/domain/catalog.ts';
import { blankProfile, detailGroups } from '../core/domain/profile.ts';
import type { Profile } from '../core/domain/profile.ts';
import { charCount, profilePreview } from '../core/domain/profile-preview.ts';
import { action, element, label } from './character-dom.ts';

export type EditorActions = {
  save: (input: CharacterInput, icon?: File) => Promise<void>;
  retry: () => Promise<void>;
  hasPending: () => boolean;
  archive: (content: string) => Promise<void>;
  close: () => void;
};

export type EditorSection = { quick?: HTMLElement; title: string; element: HTMLElement; unsaved?: () => boolean; dispose?: () => void };

export function renderCharacterEditor(base: Character | undefined, events: EditorActions, extras: EditorSection[] = []) {
  const initial: CharacterInput = {
    profile: base?.profile ?? blankProfile(), tags: base?.tags ?? [], favorite: base?.favorite ?? false,
  };
  const profile = { ...initial.profile };
  const editor = element('form', undefined, 'character-editor');
  const inputs = element('fieldset', undefined, 'character-edit-inputs');
  const report = element('p', undefined, 'character-status');
  report.setAttribute('role', 'status');
  const name = element('input');
  name.required = true;
  name.value = profile.name;
  const tags = element('input');
  tags.value = initial.tags.join('、');
  const favorite = element('input');
  favorite.type = 'checkbox';
  favorite.checked = initial.favorite;
  const advanced = element('details', undefined, 'character-advanced');
  advanced.append(element('summary', '詳細設定'));
  const icon = element('input');
  icon.type = 'file';
  icon.accept = 'image/png,image/jpeg,image/webp';
  const preview = element('details', undefined, 'character-preview');
  const output = element('pre');
  const copyArea = element('textarea');
  copyArea.readOnly = true;
  copyArea.hidden = true;
  copyArea.setAttribute('aria-label', 'コピー用人物設定');
  const count = element('p', undefined, 'character-muted');
  let dirty = false;
  let busy = false;
  let pending = false;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const dirtyFields = new Set<string>();
  const initialTagText = tags.value;

  const read = (): CharacterInput => ({
    profile: { ...profile, name: name.value },
    tags: tags.value === initialTagText ? [...initial.tags] : tags.value.split(/[、,\n]/).map(tag => tag.trim()).filter(Boolean),
    favorite: favorite.checked,
  });
  const unload = (event: BeforeUnloadEvent) => {
    if (!dirty && !extras.some(extra => extra.unsaved?.())) return;
    event.preventDefault();
    event.returnValue = '';
  };
  const renderPreview = () => {
    const summary = profilePreview(read().profile);
    count.textContent = summary.characters + '文字・推定 ' + summary.estimatedTokens + 'トークン（UTF-8バイト数÷4）';
    if (preview.open) output.textContent = summary.text;
  };
  const changed = (key: string, different: boolean) => {
    if (different) dirtyFields.add(key);
    else dirtyFields.delete(key);
    const next = dirtyFields.size > 0;
    if (next !== dirty) {
      dirty = next;
      report.textContent = dirty ? '未保存の変更があります。' : '';
    }
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 120);
  };
  const assign = (key: keyof Profile, textarea: HTMLTextAreaElement, metric: HTMLElement) => {
    profile[key] = textarea.value;
    metric.textContent = charCount(textarea.value) + '文字';
    changed(key, textarea.value !== initial.profile[key]);
  };

  // The editor order is independent of detailGroups, which also defines the LLM format.
  const basic = element('div', undefined, 'character-basic');
  const heading = element('div', undefined, 'character-basic-heading');
  heading.append(element('strong', '基本設定'), element('span', '名前だけで保存できます', 'character-muted'));
  const nameField = label('キャラクター名（必須）', name);
  const nameLength = element('small', charCount(name.value) + '文字', 'character-muted');
  nameField.append(nameLength);
  basic.append(heading, nameField);
  if (!base) {
    const clear = action('選択を解除', () => { icon.value = ''; changed('icon', false); clear.hidden = true; });
    clear.hidden = true;
    icon.onchange = () => {
      clear.hidden = !icon.files?.length;
      changed('icon', !clear.hidden);
    };
    basic.append(label('アイコン画像（任意）', icon), clear);
  } else {
    for (const extra of extras) if (extra.quick) basic.append(extra.quick);
  }
  const textField = (key: keyof Profile, title: string, placeholder = '', rows = 2) => {
    const field = element('textarea');
    field.rows = rows;
    field.value = profile[key];
    field.placeholder = placeholder;
    const metric = element('small', charCount(field.value) + '文字', 'character-muted');
    const titled = label(title, field);
    titled.append(metric);
    field.oninput = () => assign(key, field, metric);
    return { titled, field };
  };
  const basicKeys = new Set<keyof Profile>();
  const basicText = (key: keyof Profile, title: string, placeholder: string, rows = 2) => {
    basicKeys.add(key);
    return textField(key, title, placeholder, rows).titled;
  };
  const book = basicText('notes', 'キャラクター設定（自由記述）', '性格や背景、人物関係など。ここに書いた内容はほかの欄に繰り返す必要はありません。', 5);
  book.classList.add('character-setting');
  basic.append(book);
  if (profile.description.trim() && !profile.notes.trim()) {
    basic.append(element('p', '登録済みの説明は「詳細設定」の「紹介」で編集できます。', 'character-muted'));
  }
  const speech = element('div', undefined, 'character-speech');
  speech.append(basicText('voice', '口調', '例：穏やかな敬語'),
    basicText('firstPerson', '一人称', '例：わたし'));
  basic.append(speech, basicText('dialogueSamples', '台詞例', '「雨が上がったら、港まで歩きませんか？」'));
  inputs.append(basic);
  const groupTitles: Record<string, string> = {
    '基本情報': 'プロフィール', '性格・口調': '性格・二人称・好み', '台詞・描写サンプル': '行動・描写', '自由記述': '紹介',
  };
  for (const [title, fields] of detailGroups) {
    const part = element('details', undefined, 'character-edit-group');
    part.append(element('summary', groupTitles[title] ?? title));
    for (const [key, title] of fields) {
      if (basicKeys.has(key)) continue;
      const { titled, field } = textField(key, title);
      if (key === 'aliases') {
        field.rows = 1;
        field.placeholder = '読点で区切って入力。代筆の検出にも使います。';
        advanced.append(titled, label('タグ（読点・カンマで区切る）', tags), label('お気に入り', favorite));
      } else part.append(titled);
    }
    if (part.childElementCount > 1) advanced.append(part);
  }
  name.oninput = () => {
    nameLength.textContent = charCount(name.value) + '文字';
    changed('name', name.value !== initial.profile.name);
  };
  tags.oninput = () => changed('tags', tags.value !== initialTagText);
  favorite.oninput = () => changed('favorite', favorite.checked !== initial.favorite);
  for (const extra of extras) {
    const group = element('details', undefined, 'character-edit-group');
    group.append(element('summary', extra.title), extra.element);
    advanced.append(group);
  }
  window.addEventListener('beforeunload', unload);
  preview.append(element('summary', 'LLM送信用の人物設定'), count, output);
  preview.ontoggle = renderPreview;
  renderPreview();

  const viewport = window.visualViewport;
  const adjustToolbar = () => {
    const inset = viewport?.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
    editor.style.setProperty('--character-keyboard', inset + 'px');
  };
  viewport?.addEventListener('resize', adjustToolbar);
  viewport?.addEventListener('scroll', adjustToolbar);
  function dispose() {
    window.removeEventListener('beforeunload', unload);
    for (const extra of extras) extra.dispose?.();
    clearTimeout(previewTimer);
    viewport?.removeEventListener('resize', adjustToolbar);
    viewport?.removeEventListener('scroll', adjustToolbar);
  }
  function requestClose(): boolean {
    if (busy) return false;
    if ((dirty || extras.some(extra => extra.unsaved?.())) && !window.confirm(pending
      ? '保存できなかった変更はメモリに残ります。編集画面を閉じますか？'
      : '未保存の入力を破棄して編集画面を閉じますか？')) return false;
    dispose();
    return true;
  }
  const finish = () => { dispose(); events.close(); };
  const save = action('保存', () => editor.requestSubmit(), 'character-primary');
  const retry = action('保存を再試行', () => void submit(true));
  retry.hidden = true;
  const cancel = action('閉じる', () => { if (requestClose()) events.close(); });
  const copy = action('入力をコピー', () => {
    copyArea.value = profilePreview(read().profile).text;
    void (async () => {
      try {
        await navigator.clipboard.writeText(copyArea.value);
        report.textContent = '入力をコピーしました。';
      } catch {
        copyArea.hidden = false;
        copyArea.focus();
        copyArea.select();
      }
    })();
  });
  const rescue = action('未保存入力を退避', () => {
    void events.archive(JSON.stringify({ format: 'talking-novel-v2-character-draft', ...read() }, null, 2)).then(
      () => { report.textContent = '共有先で退避ファイルを確認してください。'; },
      () => { report.textContent = '共有できませんでした。入力のコピーを試してください。'; });
  });
  const toolbar = element('div', undefined, 'character-editor-actions');
  toolbar.append(save, retry, cancel);
  const tools = element('div', undefined, 'actions');
  tools.append(copy, rescue);
  advanced.append(preview, tools, copyArea);
  inputs.append(advanced);

  async function submit(isRetry: boolean) {
    if (busy || (!isRetry && pending)) return;
    if (extras.some(extra => extra.unsaved?.())) {
      report.textContent = 'AU・表示設定の編集を保存または取り消してから、プロフィールを保存してください。';
      return;
    }
    busy = true;
    inputs.disabled = true;
    name.disabled = true;
    save.disabled = retry.disabled = true;
    report.textContent = '保存中…';
    try {
      if (isRetry) await events.retry();
      else {
        const file = icon.files?.[0];
        if (file && (!file.size || file.size > imageLimits.inputBytes)) throw new Error('12 MiB以下の画像を選択してください。');
        await events.save(read(), file);
      }
      finish();
    } catch (error) {
      pending = events.hasPending();
      retry.hidden = !pending;
      if (pending) toolbar.before(tools, copyArea);
      const message = error instanceof Error ? error.message : '保存できませんでした。';
      report.textContent = pending ? '保存失敗。画面の入力を保持しています。 ' + message : message;
    } finally {
      busy = false;
      inputs.disabled = name.disabled = save.disabled = pending;
      retry.disabled = false;
    }
  }
  editor.onsubmit = event => { event.preventDefault(); void submit(false); };
  editor.append(element('h3', base ? 'プロフィールを編集' : 'キャラクターを作成'), inputs, report, toolbar);
  return { element: editor, requestClose };
}
