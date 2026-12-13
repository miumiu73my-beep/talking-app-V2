import type { ChatDrafts, DraftValue } from '../application/chat-drafts.ts';
import type { Chat, ConversationScope, ConfirmInput, Speaker } from '../application/chat.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { inputModes } from '../core/domain/conversation.ts';
import type { InputMode } from '../core/domain/conversation.ts';
import { charCount } from '../core/domain/profile-preview.ts';
import { action, element, label } from './character-dom.ts';

const modeLabels: Record<InputMode, string> = {
  dialogue: '台詞', action: '行動', thought: '心理', free: '自由入力', direction: '進行指示',
};
export type ComposerValue = { input: string; mode: InputMode; actorId: string | null };
export type ComposerEvents = { confirmed: () => void; changed: (value: ComposerValue) => void; current: () => DraftValue };

export function renderComposer(service: Chat, session: DiagnosticSession, scope: ConversationScope, drafts: ChatDrafts, actors: Speaker[],
  initial: ComposerValue, events: ComposerEvents, connected = false) {
  const node = element('form', undefined, 'chat-composer');
  const speaker = element('select');
  speaker.add(new Option('担当を選択', ''));
  for (const actor of actors) speaker.add(new Option(actor.profile.name + (actors.filter(member =>
    member.profile.name === actor.profile.name).length > 1 ? ' ／ ' + actor.characterId.slice(0, 8) : ''), actor.characterId));
  speaker.value = initial.actorId ?? '';
  const mode = element('select');
  for (const item of inputModes) mode.add(new Option(modeLabels[item], item));
  mode.value = initial.mode;
  const editor = element('textarea');
  editor.placeholder = '物語への入力';
  editor.value = initial.input;
  editor.rows = 3;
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
    const named = ['dialogue', 'action', 'thought'].includes(data.mode);
    editor.readOnly = busy || pending !== undefined;
    speaker.disabled = busy || pending !== undefined || !named || actors.length < 2;
    mode.disabled = busy || pending !== undefined;
    confirm.disabled = busy || Boolean(pending) || !data.input.trim() || (named && !data.actorId) || composing;
    confirm.title = named && !data.actorId ? 'ユーザー担当を選んでください。' : '';
    retry.hidden = pending === undefined;
    retry.disabled = busy;
    if (previousText !== data.input) {
      count.textContent = charCount(data.input) + '文字';
      previousText = data.input;
    }
    draftRetry.hidden = drafts.state(scope) !== 'failed' || !!pending;
    draftRetry.disabled = busy;
    state.textContent = busy ? '保存中…' : pending ? '保存失敗。原文を保持しています。'
      : { dirty: '下書きに未保存の変更があります。', saving: '下書きを保存中…',
        failed: '下書きの保存失敗。原文を保持しています。', saved: '保存済み' }[drafts.state(scope)];
  };
  const changed = () => { events.changed(read()); refresh(); };
  editor.oninput = changed;
  speaker.onchange = mode.onchange = changed;
  editor.addEventListener('compositionstart', () => { composing = true; refresh(); });
  editor.addEventListener('compositionend', () => { composing = false; changed(); });
  const submit = async () => {
    if (busy || composing) return;
    const data = read();
    const request = pending ?? { ...scope, id: crypto.randomUUID(), text: data.input, mode: data.mode, actorId: data.actorId };
    busy = true;
    drafts.pause(scope);
    refresh();
    try {
      await drafts.settle(scope);
      await session.exclusive(() => service.confirm(request));
      pending = undefined;
      editor.value = '';
      drafts.completed(scope);
      if (actors.length === 1) speaker.value = actors[0]?.characterId ?? '';
      events.confirmed();
      message.textContent = connected ? '入力を保存しました。チャットの「ローカル生成を開始」から送信できます。' :
        '入力を保存しました。Layla未接続のため生成は利用できません。';
    } catch (error) {
      pending = service.pendingInput(scope) ?? pending;
      message.textContent = error instanceof Error ? error.message : '保存できませんでした。';
    } finally { busy = false; if (!pending) drafts.resume(scope); refresh(); }
  };
  const confirm = action('入力を確定', () => void submit(), 'character-primary');
  const retry = action('確定の保存を再試行', () => void submit());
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
  const selectors = element('div', undefined, 'chat-composer-options');
  selectors.append(label('ユーザー担当', speaker), label('入力モード', mode), count);
  const buttons = element('div', undefined, 'chat-composer-actions');
  const tools = element('details', undefined, 'chat-input-tools');
  const toolActions = element('div', undefined, 'chat-composer-actions');
  toolActions.append(copy, clear, archive);
  tools.append(element('summary', '原稿の操作'), toolActions);
  buttons.append(confirm, retry, draftRetry, tools);
  node.append(selectors, label('メッセージ入力', editor), buttons, state, message,
    element('small', connected ? '入力の確定後、保存済み入力を確認して送信します。' :
      'Layla未接続。入力確定は端末への保存です。', 'character-muted'));
  node.onsubmit = event => { event.preventDefault(); };
  const unsubscribe = drafts.subscribe(refresh);
  refresh();
  return { node, read, busy: () => busy, pending: () => pending !== undefined, dispose: unsubscribe };
}
