import type { Chat } from '../application/chat.ts';
import type { CharacterImages } from '../application/character-images.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Message } from '../core/domain/conversation.ts';
import { scenarioSettingText } from '../core/domain/scenario-preview.ts';
import { action, element } from './character-dom.ts';
import { monogram } from './character-card.ts';
import { thumbnailView } from './character-thumbnails.ts';
import { renderOpening } from './chat-opening.ts';

export function renderChat(service: Chat, images: CharacterImages, session: DiagnosticSession, back: () => void) {
  const panel = element('section', undefined, 'chat-screen');
  let dispose: (() => void) | undefined;
  function close() {
    dispose?.();
    dispose = undefined;
    panel.replaceChildren();
  }
  function open(roomId: string) {
    close();
    try {
      const { scope, room, branch, userActors } = service.open(roomId);
      const snapshot = room.snapshot;
      const thumbs = thumbnailView(id => session.background(() => images.display(id)));
      dispose = () => thumbs.reset();
      const header = element('header', undefined, 'chat-header');
      const heading = element('div');
      heading.append(element('h2', room.name), element('p', [snapshot.scenario.name, snapshot.world.name, branch.name].join(' ／ '), 'character-muted'));
      const cast = element('div', undefined, 'chat-cast');
      for (const member of snapshot.cast) {
        const avatar = element('span', monogram(member.profile.name), 'chat-avatar');
        avatar.title = member.profile.name;
        if (member.appearance.iconId) thumbs.watch(avatar, member.appearance.iconId);
        cast.append(avatar);
      }
      const menu = element('details', undefined, 'chat-menu');
      const settings = element('pre');
      menu.append(element('summary', 'チャットメニュー'), element('h3', '保存時の設定'), settings);
      menu.ontoggle = () => { if (menu.open && !settings.textContent) settings.textContent = scenarioSettingText(snapshot.world, snapshot.scenario, snapshot.cast); };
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
        list.prepend(...page.rows.map(renderMessage));
        older.hidden = before === null;
        log.scrollTop = pos + log.scrollHeight - height;
      });
      const first = service.page(scope);
      before = first.before;
      older.hidden = before === null;
      list.append(...first.rows.map(renderMessage));
      if (!first.rows.length) list.append(element('p', '確定済みの会話はまだありません。', 'chat-empty'));
      log.append(older, list);
      const count = service.candidates(scope).length;
      if (count) log.append(element('p', '未確定の生成候補が ' + count + ' 件あります。', 'character-muted'));
      const footer = element('footer', undefined, 'chat-composer');
      footer.append(element('p', userActors.length ? '担当　' + userActors.map(actor => actor.profile.name).join('、') : 'ユーザー担当なし', 'character-muted'),
        element('p', '入力・ロールプレイ生成は準備中です。', 'character-muted'));
      const send = action('送信', () => {});
      send.disabled = true;
      send.title = '入力・ロールプレイ生成は準備中です。';
      footer.append(send);
      panel.append(header, log, footer);
    } catch (error) {
      panel.append(element('p', error instanceof Error ? error.message : 'ルームを開けませんでした。'),
        action('ルーム一覧へ戻る', back));
    }
  }
  return { node: panel, open, close };
}

function renderMessage(message: Message): HTMLElement {
  const row = element('article', undefined, 'chat-message');
  row.dataset.messageId = message.id;
  for (const segment of message.display) row.append(element('p', segment.text, 'chat-text'));
  return row;
}
