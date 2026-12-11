import type { CharacterInput } from '../application/characters.ts';
import type { Character } from '../core/domain/catalog.ts';
import { blankProfile, detailGroups } from '../core/domain/profile.ts';
import type { Profile } from '../core/domain/profile.ts';
import { charCount, profilePreview } from '../core/domain/profile-preview.ts';
import { action, element, label } from './character-dom.ts';

export type EditorActions = {
  save: (input: CharacterInput) => Promise<void>;
  retry: () => Promise<void>;
  hasPending: () => boolean;
  archive: (content: string) => Promise<void>;
  close: () => void;
};

export type EditorSection = { title: string; element: HTMLElement; unsaved?: () => boolean; dispose?: () => void };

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
  const mode = element('select');
  mode.add(new Option('詳細入力', 'detail'));
  mode.add(new Option('自由記述', 'free'));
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

  const sections: { title: string; node: HTMLDetailsElement }[] = [];
  for (const [title, fields] of detailGroups) {
    const part = element('details', undefined, 'character-edit-group');
    part.open = title === '基本情報' || title === '自由記述';
    part.append(element('summary', title));
    if (title === '基本情報') part.append(label('キャラクター名（必須）', name),
      label('タグ（読点・カンマで区切る）', tags), label('お気に入り', favorite));
    for (const [key, title] of fields) {
      const field = element('textarea');
      field.value = profile[key];
      const metric = element('small', charCount(field.value) + '文字', 'character-muted');
      const titled = label(title, field);
      titled.append(metric);
      part.append(titled);
      field.oninput = () => assign(key, field, metric);
    }
    sections.push({ title, node: part });
    inputs.append(part);
  }
  mode.onchange = () => {
    for (const { title, node } of sections) {
      node.hidden = mode.value === 'free' && title !== '基本情報' && title !== '自由記述';
    }
  };
  const nameLength = element('small', charCount(name.value) + '文字', 'character-muted');
  name.parentElement?.append(nameLength);
  name.oninput = () => {
    nameLength.textContent = charCount(name.value) + '文字';
    changed('name', name.value !== initial.profile.name);
  };
  tags.oninput = () => changed('tags', tags.value !== initialTagText);
  favorite.oninput = () => changed('favorite', favorite.checked !== initial.favorite);
  for (const extra of extras) {
    const group = element('details', undefined, 'character-edit-group');
    group.append(element('summary', extra.title), extra.element);
    inputs.append(group);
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
  toolbar.append(save, retry, cancel, copy, rescue);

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
      else await events.save(read());
      finish();
    } catch (error) {
      pending = events.hasPending();
      retry.hidden = !pending;
      const message = error instanceof Error ? error.message : '保存できませんでした。';
      report.textContent = pending ? '保存失敗。画面の入力を保持しています。 ' + message : message;
    } finally {
      busy = false;
      inputs.disabled = name.disabled = save.disabled = pending;
      retry.disabled = false;
    }
  }
  editor.onsubmit = event => { event.preventDefault(); void submit(false); };
  editor.append(element('h3', base ? 'プロフィールを編集' : 'キャラクターを作成'), label('入力モード', mode),
    inputs, preview, report, copyArea, toolbar);
  return { element: editor, requestClose };
}
