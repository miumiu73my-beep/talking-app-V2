import type { Rooms } from '../application/rooms.ts';
import { chatTools, messageTools } from './chat-tools.ts';
import type { ChatGeneration } from '../application/chat-generation.ts';
import { renderChatGeneration } from './chat-generation-view.ts';
import { renderComposer } from './chat-composer.ts';
import { ChatDrafts } from '../application/chat-drafts.ts';
import type { DraftValue } from '../application/chat-drafts.ts';
import { applyDisplay, displayControls, displayImages, initialDisplay } from './chat-display.ts';
import type { ChatDisplay } from './chat-display.ts';
import type { Chat } from '../application/chat.ts';
import type { CharacterImages } from '../application/character-images.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Message } from '../core/domain/conversation.ts';
import { renderMessage } from './chat-message.ts';
import { action, element } from './character-dom.ts';
import { monogram } from './character-card.ts';
import { thumbnailView } from './character-thumbnails.ts';
import { renderOpening } from './chat-opening.ts';

export function renderChat(service: Chat, images: CharacterImages, session: DiagnosticSession, generator: ChatGeneration, rooms: Rooms, back: () => void, settings: (target: 'diagnostics' | 'data') => void) {
  const panel = element('section', undefined, 'chat-screen');
  const drafts = new ChatDrafts(service);
  let canLeave = () => true;
  const preferences = new Map<string, ChatDisplay>();
  let dispose: (() => void) | undefined;
  function close() {
    dispose?.();
    dispose = undefined;
    canLeave = () => true;
    panel.replaceChildren();
  }
  function open(roomId: string) {
    close();
    try {
      const { scope, room, branch, userActors } = service.open(roomId);
      const snapshot = room.snapshot;
      let prefs = preferences.get(roomId) ?? initialDisplay(snapshot.scenario.display.chatStyle);
      applyDisplay(panel, prefs);
      const thumbs = thumbnailView(id => session.background(() => images.display(id)));
      dispose = () => thumbs.reset();
      const speakers = new Map(snapshot.cast.map(member => [member.characterId, member]));
      function asset(node: HTMLElement, id: string) {
        node.dataset.chatAsset = id;
        if (displayImages(prefs).avatars) thumbs.watch(node, id);
      }
      const messageNode = (message: Message) => {
        const row = renderMessage(message, speakers, asset);
        row.append(messageTools(message, speakers, service));
        return row;
      };
      const header = element('header', undefined, 'chat-header');
      const heading = element('div');
      heading.append(element('h2', room.name), element('p', [snapshot.scenario.name, snapshot.world.name, branch.name].join(' ／ '), 'character-muted'));
      const cast = element('div', undefined, 'chat-cast');
      for (const member of snapshot.cast) {
        const avatar = element('span', monogram(member.profile.name), 'chat-avatar');
        avatar.title = member.profile.name;
        if (member.appearance.iconId) asset(avatar, member.appearance.iconId);
        cast.append(avatar);
      }
      const menu = element('details', undefined, 'chat-menu');

      const backgroundId = snapshot.episode?.details.backgroundId ?? snapshot.scenario.display.backgroundId;
      const background = element('div', undefined, 'chat-background');
      background.setAttribute('aria-hidden', 'true');
      menu.append(element('summary', 'チャットメニュー'), displayControls(prefs, value => {
        const previous = displayImages(prefs);
        prefs = value;
        preferences.set(roomId, value);
        applyDisplay(panel, value);
        const next = displayImages(value);
        if (previous.avatars !== next.avatars) {
          for (const node of panel.querySelectorAll<HTMLElement>('[data-chat-asset]')) {
            const id = node.dataset.chatAsset;
            if (next.avatars && id && !node.querySelector('img')) thumbs.watch(node, id);
            else if (!next.avatars) thumbs.forget(node);
          }
        }
        if (backgroundId && previous.background !== next.background) {
          if (next.background && !background.querySelector('img')) thumbs.watch(background, backgroundId);
          else if (!next.background) { thumbs.forget(background); background.replaceChildren(); }
        }
      }));
      header.append(action('ルーム一覧へ戻る', back), heading, cast, menu);
      const log = element('div', undefined, 'chat-log');
      log.tabIndex = 0;
      log.setAttribute('aria-label', '会話履歴');
      const opening = renderOpening(snapshot);
      if (opening) log.append(opening);
      const list = element('div', undefined, 'chat-messages');
      let before: number | null = null;
      const older = action('以前の会話を読み込む', () => {
        if (before === null) return;
        const height = log.scrollHeight;
        const pos = log.scrollTop;
        const page = service.page(scope, { before });
        before = page.before;
        list.prepend(...page.rows.map(messageNode));
        older.hidden = before === null;
        log.scrollTop = pos + log.scrollHeight - height;
      });
      const fallback: DraftValue = { input: '', position: null, mode: userActors.length === 1 ? 'dialogue' : 'free',
        actorId: userActors.length === 1 ? userActors[0]?.characterId ?? null : null };
      const restored = drafts.value(scope, fallback);
      const pending = service.pendingInput(scope);
      const initial = pending ? { ...restored, input: pending.text, mode: pending.mode ?? 'free', actorId: pending.actorId ?? null } : restored;
      let position = restored.position;
      const startAt = position ? service.position(scope, position.messageId) : undefined;
      const first = startAt === undefined ? service.page(scope) : service.focus(scope, startAt);
      before = first.before;
      older.hidden = before === null;
      const newest = action('最新の会話へ', () => {
        const page = service.page(scope);
        applyPage(page);
        log.scrollTop = log.scrollHeight;
      });
      const applyPage = (page: ReturnType<Chat['page']>) => {
        for (const item of list.querySelectorAll<HTMLElement>('[data-chat-asset]')) thumbs.forget(item);
        before = page.before;
        older.hidden = before === null;
        list.replaceChildren(...page.rows.map(messageNode));
      };
      menu.append(chatTools(service, rooms, session, room, scope, (id, sequence) => {
        let target = list.querySelector<HTMLElement>('[data-message-id="' + id + '"]');
        if (!target) {
          applyPage(service.focus(scope, sequence));
          target = list.querySelector<HTMLElement>('[data-message-id="' + id + '"]');
        }
        target?.scrollIntoView({ block: 'nearest' });
        if (target) { target.tabIndex = -1; target.focus({ preventScroll: true }); }
      }, settings));
      list.append(...first.rows.map(messageNode));
      if (!first.rows.length) list.append(element('p', '確定済みの会話はまだありません。', 'chat-empty'));
      log.append(older, newest, list);
      const generation = renderChatGeneration(service, generator, session, scope);
      log.append(generation.node);
      dispose = () => { thumbs.reset(); generation.dispose(); };
      let last = first.rows[first.rows.length - 1]?.sequence;
      const composer = renderComposer(service, session, scope, drafts, userActors, initial, {
        current: () => ({ ...composer.read(), position }),
        changed(value) { drafts.update(scope, { ...value, position }); },
        confirmed() {
          position = null;
          const next = service.page(scope, last === undefined ? {} : { after: last });
          last = next.rows[next.rows.length - 1]?.sequence ?? last;
          list.querySelector('.chat-empty')?.remove();
          list.append(...next.rows.map(messageNode));
          log.scrollTop = log.scrollHeight;
        },
      });
      let scrollTimer: ReturnType<typeof setTimeout> | undefined;
      const capturePosition = () => {
        if (composer.busy() || composer.pending()) return;
        const nearEnd = log.scrollHeight - log.clientHeight - log.scrollTop < 24;
        const top = log.getBoundingClientRect().top;
        const anchor = nearEnd ? undefined : Array.from(list.children).find(item => item.getBoundingClientRect().bottom > top);
        const id = anchor instanceof HTMLElement ? anchor.dataset.messageId : undefined;
        const next = id ? { messageId: id, offset: Math.max(0, Math.round(top - (anchor?.getBoundingClientRect().top ?? top))) } : null;
        if (JSON.stringify(next) === JSON.stringify(position)) return;
        position = next;
        drafts.update(scope, { ...composer.read(), position });
      };
      log.onscroll = () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(capturePosition, 160); };
      canLeave = () => {
        if (composer.busy()) return false;
        clearTimeout(scrollTimer);
        capturePosition();
        if (composer.pending() || drafts.state(scope) === 'failed') {
          return window.confirm('保存できていない入力があります。原文を保持したまま移動しますか？');
        }
        void drafts.save(scope).catch(() => { /* The local entry can be reopened and retried. */ });
        return true;
      };
      const unload = (event: BeforeUnloadEvent) => {
        if (composer.busy() || composer.pending() || drafts.state(scope) !== 'saved') { event.preventDefault(); event.returnValue = ''; }
      };
      window.addEventListener('beforeunload', unload);
      const restoreFrame = requestAnimationFrame(() => {
        if (!log.isConnected) return;
        if (position) {
          const target = list.querySelector<HTMLElement>('[data-message-id="' + position.messageId + '"]');
          if (target) log.scrollTop += target.getBoundingClientRect().top - log.getBoundingClientRect().top + position.offset;
        } else log.scrollTop = log.scrollHeight;
      });
      dispose = () => {
        clearTimeout(scrollTimer);
        cancelAnimationFrame(restoreFrame);
        window.removeEventListener('beforeunload', unload);
        composer.dispose();
        generation.dispose();
        thumbs.reset();
      };
      const conversation = element('div', undefined, 'chat-conversation');
      conversation.append(background, log);
      if (backgroundId && displayImages(prefs).background) thumbs.watch(background, backgroundId);
      panel.append(header, conversation, composer.node);
    } catch (error) {
      panel.append(element('p', error instanceof Error ? error.message : 'ルームを開けませんでした。'),
        action('ルーム一覧へ戻る', back));
    }
  }
  return { node: panel, open, close, leave: () => canLeave() };
}
