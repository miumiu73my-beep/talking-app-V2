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
export type ComposerEvents = { confirmed: () => void; changed: (value: ComposerValue) => void };

export function renderComposer(service: Chat, session: DiagnosticSession, scope: ConversationScope, actors: Speaker[],
  initial: ComposerValue, events: ComposerEvents) {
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
  let pending: ConfirmInput | undefined;
  let locallyEdited = false;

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
    count.textContent = charCount(data.input) + '文字';
    state.textContent = busy ? '保存中…' : pending ? '保存失敗。原文を保持しています。'
      : locallyEdited ? '未確定の入力' : service.state === 'saved' ? '保存済み' : service.state;
  };
  const changed = () => { locallyEdited = true; events.changed(read()); refresh(); };
  editor.oninput = changed;
  speaker.onchange = mode.onchange = changed;
  editor.addEventListener('compositionstart', () => { composing = true; refresh(); });
  editor.addEventListener('compositionend', () => { composing = false; changed(); });
  const submit = async () => {
    if (busy || composing) return;
    const data = read();
    const request = pending ?? { ...scope, id: crypto.randomUUID(), text: data.input, mode: data.mode, actorId: data.actorId };
    const version = service.version;
    busy = true;
    refresh();
    try {
      await session.exclusive(() => service.confirm(request));
      pending = undefined;
      editor.value = '';
      locallyEdited = false;
      if (actors.length === 1) speaker.value = actors[0]?.characterId ?? '';
      events.changed(read());
      events.confirmed();
      message.textContent = '入力を保存しました。ローカル推論への送信はまだ行いません。';
    } catch (error) {
      if (pending || (service.version !== version && service.state === 'failed')) pending = request;
      message.textContent = error instanceof Error ? error.message : '保存できませんでした。';
    } finally { busy = false; refresh(); }
  };
  const confirm = action('入力を確定', () => void submit(), 'character-primary');
  const retry = action('確定の保存を再試行', () => void submit());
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
  buttons.append(confirm, retry, copy, clear);
  node.append(selectors, label('メッセージ入力', editor), buttons, state, message,
    element('small', 'ロールプレイ生成は準備中です。入力の確定は端末への保存のみです。', 'character-muted'));
  node.onsubmit = event => { event.preventDefault(); };
  refresh();
  return { node, read, busy: () => busy, pending: () => pending !== undefined };
}
