import type { ChatDrafts, DraftValue } from '../application/chat-drafts.ts';
import type { Chat, ConversationScope, ConfirmInput, Speaker } from '../application/chat.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { inputModes } from '../core/domain/conversation.ts';
import type { InputMode } from '../core/domain/conversation.ts';
import { charCount } from '../core/domain/profile-preview.ts';
import { action, element, label } from './character-dom.ts';

const modeLabels: Record<InputMode, string> = {
  dialogue: '台詞', action: '行動', thought: '心理（心の声）', free: '自由入力', direction: '進行指示',
};
export type ComposerValue = { input: string; mode: InputMode; actorId: string | null };
export type ComposerEvents = { confirmed: () => void; changed: (value: ComposerValue) => void; current: () => DraftValue };

export function renderComposer(service: Chat, session: DiagnosticSession, scope: ConversationScope, drafts: ChatDrafts, actors: Speaker[],
  initial: ComposerValue, events: ComposerEvents, generation: {
    thoughtPolicy: () => 'P1' | 'P2'; connected: boolean; ready: () => Promise<boolean>; send: (id: string) => void;
  }) {
  const node = element('form', undefined, 'chat-composer');
  const speaker = element('select');
  speaker.add(new Option('担当を選択', ''));
  for (const actor of actors) speaker.add(new Option(actor.profile.name + (actors.filter(member =>
    member.profile.name === actor.profile.name).length > 1 ? ' ／ ' + actor.characterId.slice(0, 8) : ''), actor.characterId));
  speaker.value = initial.actorId ?? (actors.length === 1 ? actors[0]?.characterId ?? '' : '');
  const mode = element('select');
  for (const item of inputModes) mode.add(new Option(modeLabels[item], item));
  mode.value = initial.mode;
  const editor = element('textarea');
  editor.placeholder = '物語への入力';
  editor.value = initial.input;
  editor.rows = 1;
  const visibility = element('small', undefined, 'character-muted');
  const count = element('small', undefined, 'character-muted');
  const state = element('p', undefined, 'chat-save-state character-muted');
  state.setAttribute('role', 'status');
  const message = element('p', undefined, 'character-status');
  message.setAttribute('role', 'status');
  let busy = false;
  let composing = false;
  let previousText: string | undefined;
  let pending: ConfirmInput | undefined = service.pendingInput(scope);

  const read = (): ComposerValue => ({ input: editor.value, mode: inputModes.find(value => value === mode.value) ?? 'free',
    actorId: speaker.value || null });
  const refresh = () => {
    const data = read();
    visibility.hidden = data.mode !== 'thought';
    visibility.textContent = generation.thoughtPolicy() === 'P2' ? 'P2　心の声の本文は送信しません' : 'P1　心の声の本文も送信します';
    const named = data.mode !== 'direction' && (data.mode !== 'free' || actors.length > 0);
    editor.readOnly = busy || pending !== undefined;
    speaker.disabled = busy || pending !== undefined || !named || actors.length < 2;
    mode.disabled = busy || pending !== undefined;
    confirm.disabled = busy || Boolean(pending) || !data.input.trim() || (named && !data.actorId) || composing;
    saveOnly.disabled = confirm.disabled;
    editor.placeholder = data.mode === 'free' ? 'メッセージを入力' : modeLabels[data.mode] + 'を入力';
    confirm.title = named && !data.actorId ? 'ユーザー担当を選んでください。' : '';
    retry.hidden = pending === undefined;
    retry.disabled = busy;
    if (previousText !== data.input) {
      count.textContent = charCount(data.input) + '文字';
      previousText = data.input;
    }
    draftRetry.hidden = drafts.state(scope) !== 'failed' || !!pending;
    draftRetry.disabled = busy;
    state.dataset.clean = String(!busy && !pending && drafts.state(scope) === "saved");
    state.textContent = busy ? '保存中…' : pending ? '保存失敗。原文を保持しています。'
      : { dirty: '下書きに未保存の変更があります。', saving: '下書きを保存中…',
        failed: '下書きの保存失敗。原文を保持しています。', saved: '保存済み' }[drafts.state(scope)];
  };
  const changed = () => { events.changed(read()); refresh(); };
  editor.oninput = changed;
  speaker.onchange = mode.onchange = changed;
  editor.addEventListener('compositionstart', () => { composing = true; refresh(); });
  editor.addEventListener('compositionend', () => { composing = false; changed(); });
  let sendAfterSave = false;
  const submit = async (send: boolean) => {
    if (busy || composing || (!pending && confirm.disabled)) return;
    sendAfterSave = send;
    const data = read();
    const request = pending ?? { ...scope, id: crypto.randomUUID(), text: data.input, mode: data.mode, actorId: data.actorId };
    busy = true;
    drafts.pause(scope);
    refresh();
    try {
      if (send && !await generation.ready()) return;
      await drafts.settle(scope);
      await session.exclusive(() => service.confirm(request));
      pending = undefined;
      editor.value = '';
      drafts.completed(scope);
      if (actors.length === 1) speaker.value = actors[0]?.characterId ?? '';
      events.confirmed();
      message.textContent = send ? '' : '入力を保存しました。未送信です。';
      tools.open = false;
      if (send) generation.send(request.id);
    } catch (error) {
      pending = service.pendingInput(scope) ?? pending;
      message.textContent = error instanceof Error ? error.message : '保存できませんでした。';
    } finally { busy = false; if (!pending) drafts.resume(scope); refresh(); }
  };
  const confirm = action(generation.connected ? '送信' : '保存', () => void submit(generation.connected), 'character-primary');
  const saveOnly = action('入力を確定', () => void submit(false));
  const retry = action('確定の保存を再試行', () => void submit(sendAfterSave));
  const draftRetry = action('下書きを再試行', () => void drafts.save(scope).catch(() => refresh()));
  const archive = action('原稿を退避', () => {
    const file = { name: 'talking-novel-v2-chat-draft.json', mime: 'application/json' as const,
      content: JSON.stringify({ format: 'talking-novel-v2-chat-draft', ...scope, ...events.current() }, null, 2) };
    void session.exclusive(() => session.share(file)).then(
      () => { message.textContent = '共有先で退避ファイルを確認してください。'; },
      () => { editor.focus(); editor.select(); message.textContent = '共有できません。この原文をコピーして退避できます。'; },
    );
  });
  const copy = action('入力をコピー', () => {
    void (async () => {
      try { await navigator.clipboard.writeText(editor.value); message.textContent = 'コピーしました。'; }
      catch { editor.focus(); editor.select(); message.textContent = '原文を選択しました。端末のメニューからコピーできます。'; }
    })();
  });
  const clear = action('消去', () => {
    if (busy || pending || !editor.value || !window.confirm('未確定の入力を消去しますか？')) return;
    editor.value = '';
    changed();
  });
  const tools = element('details', undefined, 'chat-input-tools');
  const toolActions = element('div', undefined, 'chat-composer-actions');
  toolActions.append(label('入力モード', mode), count, copy, clear, archive, saveOnly,
    element('small', '「入力を確定」は保存のみ。後でチャットメニューから送信できます。'));
  const more = element('summary', '＋');
  more.setAttribute('aria-label', '追加操作');
  tools.append(more, toolActions);
  const row = element('div', undefined, 'chat-input-row');
  row.append(label('メッセージ入力', editor), confirm);
  if (actors.length > 1) node.append(label('ユーザー担当', speaker));
  node.append(tools, visibility, row, retry, draftRetry, state, message);
  if (!generation.connected) node.append(element('small', 'Layla未接続。入力は保存のみです。'));
  node.onsubmit = event => { event.preventDefault(); };
  const unsubscribe = drafts.subscribe(refresh);
  refresh();
  function editThought(text: string, actorId: string) {
    if (busy || pending || composing || editor.value) {
      message.textContent = '下書きを保存・退避して入力欄を空にしてください。';
      return;
    }
    if (!actors.some(actor => actor.characterId === actorId)) return;
    mode.value = 'thought';
    speaker.value = actorId;
    editor.value = text;
    changed();
    message.textContent = '心の声を下書きに複製しました。確定すると別の入力として保存されます。';
    editor.focus();
  }
  return { node, read, editThought, refresh, busy: () => busy, pending: () => pending !== undefined, dispose: unsubscribe };
}
