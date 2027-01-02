import { memoDialog } from './memo-dialog.ts';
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
import { renderMessage, renderSegments } from './chat-message.ts';
import { action, element } from './character-dom.ts';
import { monogram } from './character-card.ts';
import { thumbnailView } from './character-thumbnails.ts';
import { renderOpening } from './chat-opening.ts';

export function renderChat(service: Chat, images: CharacterImages, session: DiagnosticSession, generator: ChatGeneration, rooms: Rooms, back: () => void, home: () => void, settings: (target: 'diagnostics' | 'data') => void) {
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
      const notes = memoDialog(service,scope,snapshot.cast,()=>generation.changedMemos());
      const messageNode = (message: Message) => {
        const row = renderMessage(message, speakers, asset);
        row.append(messageTools(message, speakers, service, (text, actor) => composer.editThought(text, actor),
          ()=>service.memoSource(scope,message.id) ? action('記憶に追加',()=>notes.open(message.id)) : undefined,
          ()=>message.origin==='ai' && message.branchId===scope.branchId ? generation.withdrawal(message.id) : undefined));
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
      heading.className = 'room-heading';
      const menu = element('details', undefined, 'chat-menu');

      const backgroundId = snapshot.episode?.details.backgroundId ?? snapshot.scenario.display.backgroundId;
      const background = element('div', undefined, 'chat-background');
      background.setAttribute('aria-hidden', 'true');
      const menuContent = element('div', undefined, 'chat-menu-content');
      const menuToggle = element('summary', 'チャットメニュー');
      menuToggle.setAttribute('aria-label', 'チャットメニュー');
      menu.append(menuToggle, menuContent);
      menuContent.append(displayControls(prefs, value => {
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
      const routes = element('div', undefined, 'chat-routes');
      const roomsButton = action('ルーム一覧へ戻る', back, 'chat-back');
      roomsButton.setAttribute('aria-label', 'ルーム一覧へ戻る');
      routes.append(roomsButton);
      menuContent.append(action('ホームへ戻る', home));
      header.append(routes, heading, cast, menu);
      const log = element('div', undefined, 'chat-log');
      log.tabIndex = 0;
      log.setAttribute('aria-label', '会話履歴');
      const opening = renderOpening(snapshot);
      if (opening) log.append(opening);
      const list = element('div', undefined, 'chat-messages');
      const fallback: DraftValue = { input: '', position: null, mode: 'free',
        actorId: userActors.length === 1 ? userActors[0]?.characterId ?? null : null };
      const restored = drafts.value(scope, fallback);
      const pending = service.pendingInput(scope);
      const initial = pending ? { ...restored, input: pending.text, mode: pending.mode ?? 'free', actorId: pending.actorId ?? null } : restored;
      let position = restored.position;
      const startAt = position ? service.position(scope, position.messageId) : undefined;
      const first = startAt === undefined ? service.page(scope) : service.focus(scope, startAt);
      let before = first.before;
      let after = first.after;
      const historyWindow = 120;
      const nearBottom = () => log.scrollHeight - log.clientHeight - log.scrollTop < 24;
      const locate = (id: string) => list.querySelector<HTMLElement>('[data-message-id="' + id + '"]');
      const visibleRow = () => {
        const top = log.getBoundingClientRect().top;
        return Array.from(list.querySelectorAll<HTMLElement>('[data-message-id]'))
          .find(row => row.getBoundingClientRect().bottom > top);
      };
      const forget = (row: Element) => {
        for (const item of row.querySelectorAll<HTMLElement>('[data-chat-asset]')) thumbs.forget(item);
      };
      function boundary(row: Element | null): number | null {
        return row instanceof HTMLElement && row.dataset.sequence !== undefined ? Number(row.dataset.sequence) : null;
      }
      const older = action('以前の会話を読み込む', () => {
        if (before !== null) extend(service.page(scope, { before }), true);
      });
      const later = action('次の会話を読み込む', () => {
        if (after !== null) extend(service.page(scope, { after }), false);
      });
      const newest = action('最新の会話へ', () => {
        const page = service.page(scope);
        if (after !== null) replace(page);
        log.scrollTop = log.scrollHeight;
        newest.textContent = '最新の会話へ';
      });
      function controls() {
        older.hidden = before === null;
        later.hidden = after === null;
      }
      function replace(page: ReturnType<Chat['page']>) {
        forget(list);
        before = page.before;
        after = page.after;
        list.replaceChildren(...page.rows.map(messageNode));
        if (!page.rows.length) list.append(element('p', '確定済みの会話はまだありません。', 'chat-empty'));
        controls();
      }
      function extend(page: ReturnType<Chat['page']>, prepend: boolean) {
        const anchor = visibleRow();
        const offset = anchor?.getBoundingClientRect().top ?? 0;
        list.querySelector('.chat-empty')?.remove();
        const rows = page.rows.map(messageNode);
        if (prepend) {
          before = page.before;
          list.prepend(...rows);
        } else {
          after = page.after;
          list.append(...rows);
        }
        while (list.children.length > historyWindow) {
          const row = prepend ? list.lastElementChild : list.firstElementChild;
          if (!row) break;
          forget(row);
          row.remove();
          if (prepend) after = boundary(list.lastElementChild);
          else before = boundary(list.firstElementChild);
        }
        controls();
        if (anchor?.isConnected) log.scrollTop += anchor.getBoundingClientRect().top - offset;
        else if (prepend) log.scrollTop = 0;
        else list.firstElementChild?.scrollIntoView({ block: 'start' });
      }
      menuContent.append(chatTools(service, rooms, session, room, scope, (id, sequence) => {
        if (!locate(id)) replace(service.focus(scope, sequence));
        const target = locate(id);
        target?.scrollIntoView({ block: 'nearest' });
        if (target) { target.tabIndex = -1; target.focus({ preventScroll: true }); }
      }, settings));
      replace(first);
      menuContent.append(newest);
      const jump = action('新着メッセージへ ↓', () => newest.click(), 'chat-jump');
      jump.hidden = true;
      newest.addEventListener('click', () => { jump.hidden = true; });
      const paging = element('div', undefined, 'chat-paging');
      paging.append(later);
      log.append(older, list, paging);
      const historyChanged = (ownInput = false) => {
        const tail = list.lastElementChild?.getAttribute('data-message-id');
        if (tail && service.position(scope,tail)===undefined) {
          replace(service.page(scope));
          position = null;
          log.scrollTop = log.scrollHeight;
          return;
        }
        const last = boundary(list.lastElementChild);
        if (service.page(scope, last === null ? {} : { after: last, limit: 1 }).rows.length === 0) return;
        if (ownInput) jump.hidden = true;
        if (ownInput && after !== null) {
          replace(service.page(scope));
          position = null;
          log.scrollTop = log.scrollHeight;
          return;
        }
        const follow = ownInput || (after === null && nearBottom());
        if ((after !== null || !follow) && last !== null) {
          after = last;
          controls();
          jump.hidden = false;
          return;
        }
        if (last === null) replace(service.page(scope));
        else extend(service.page(scope, { after: last }), false);
        position = null;
        log.scrollTop = log.scrollHeight;
      };
      const generation = renderChatGeneration(service, generator, session, scope,
        { render: (row, segments) => renderSegments(row, segments, speakers, asset), forget }, () =>
        after === null && nearBottom() ? () => { log.scrollTop = log.scrollHeight; } : undefined, historyChanged);
      menuContent.prepend(action('固定メモ',()=>{menu.open=false;notes.open();}),generation.adoption, generation.settings);
      log.append(generation.node);
      dispose = () => { thumbs.reset(); generation.dispose(); };

      const composer = renderComposer(service, session, scope, drafts, userActors, initial, {
        current: () => ({ ...composer.read(), position }),
        changed(value) { drafts.update(scope, { ...value, position }); },
        confirmed() {
          historyChanged(true);
          generation.refresh();
          if (after !== null) {
            position = null;
            clearTimeout(scrollTimer);
            scrollTimer = setTimeout(capturePosition, 160);
          }
        },
      }, generation);
      generation.settings.addEventListener('change', composer.refresh);
      let scrollTimer: ReturnType<typeof setTimeout> | undefined;
      const capturePosition = () => {
        if (composer.busy() || composer.pending()) return;
        const nearEnd = after === null && nearBottom();
        const top = log.getBoundingClientRect().top;
        const anchor = nearEnd ? undefined : visibleRow();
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
          const target = locate(position.messageId);
          if (target) log.scrollTop += target.getBoundingClientRect().top - log.getBoundingClientRect().top + position.offset;
        } else log.scrollTop = log.scrollHeight;
      });
      const viewport = window.visualViewport;
      const fitViewport = () => {
        if (viewport && viewport.scale === 1) panel.style.setProperty('--chat-viewport', viewport.height + 'px');
        else panel.style.removeProperty('--chat-viewport');
      };
      viewport?.addEventListener('resize', fitViewport);
      fitViewport();
      dispose = () => {
        viewport?.removeEventListener('resize', fitViewport);
        clearTimeout(scrollTimer);
        cancelAnimationFrame(restoreFrame);
        window.removeEventListener('beforeunload', unload);
        composer.dispose();
        generation.dispose();
        thumbs.reset();
      };
      const conversation = element('div', undefined, 'chat-conversation');
      conversation.append(background, log, jump);
      if (backgroundId && displayImages(prefs).background) thumbs.watch(background, backgroundId);
      panel.append(header, conversation, composer.node, notes.dialog);
      const title = heading.querySelector('h2');
      if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
    } catch (error) {
      panel.append(element('p', error instanceof Error ? error.message : 'ルームを開けませんでした。'),
        action('ルーム一覧へ戻る', back));
    }
  }
  return { node: panel, open, close, leave: () => canLeave() };
}
