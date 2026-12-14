import type { Speaker } from '../application/chat.ts';
import type { Message } from '../core/domain/conversation.ts';
import { bubbleColor, bubbleInk } from '../core/domain/raster.ts';
import { monogram } from './character-card.ts';
import { element } from './character-dom.ts';

type Display = Message['display'][number];
type Avatar = (node: HTMLElement, id: string) => void;

export function segmentPresentation(segment: Display, cast: ReadonlyMap<string, Speaker>) {
  const speaker = segment.speakerId === null ? undefined : cast.get(segment.speakerId);
  if (segment.kind === 'narration') return { side: 'narration', speaker: undefined } as const;
  if (!speaker) return { side: 'unknown', speaker: undefined } as const;
  if (speaker.control === 'user-only') return { side: 'user', speaker } as const;
  if (speaker.control === 'ai-main' || speaker.control === 'ai-sub') return { side: 'ai', speaker } as const;
  return { side: 'unknown', speaker } as const;
}

const kinds = { dialogue: '台詞', action: '行動', thought: '心理', narration: 'ナレーション' };

export function renderMessage(message: Message, cast: ReadonlyMap<string, Speaker>, image: Avatar): HTMLElement {
  const row = element('article', undefined, 'chat-message');
  row.dataset.messageId = message.id;
  row.dataset.sequence = String(message.sequence);
  row.dataset.origin = message.origin;
  if (message.composition?.mode === 'direction' || (message.composition?.mode === 'free' && !message.composition.actorId)) {
    row.append(element('small', message.composition.mode === 'direction' ? '進行指示' : '自由入力', 'chat-provenance'));
  }
  renderSegments(row, message.display, cast, image);
  if (message.origin === 'legacy') row.append(element('small', '旧版の原文', 'chat-provenance'));
  return row;
}

export function renderSegments(row: HTMLElement, segments: readonly Display[], cast: ReadonlyMap<string, Speaker>, image: Avatar) {
  let previous: { speakerId: string | null; side: string; group: HTMLElement; body: HTMLElement } | undefined;
  for (const segment of segments) {
    const view = segmentPresentation(segment, cast);
    const id = view.speaker?.characterId ?? null;
    if (!previous || previous.speakerId !== id || previous.side !== view.side) {
      const group = element('div', undefined, 'chat-segment chat-side-' + view.side);
      const body = element('div', undefined, 'chat-segment-body');
      const speaker = view.speaker;
      if (speaker) {
        const avatar = element('span', monogram(speaker.profile.name), 'chat-avatar chat-message-avatar');
        avatar.setAttribute('aria-hidden', 'true');
        if (speaker.appearance.iconId) image(avatar, speaker.appearance.iconId);
        group.dataset.speakerId = speaker.characterId;
        const color = speaker.appearance.bubbleColor ?? bubbleColor(speaker.characterId);
        group.style.setProperty('--bubble', color);
        group.style.setProperty('--bubble-ink', bubbleInk(color));
        group.append(avatar);
        const matches = [...cast.values()].filter(person => person.profile.name === speaker.profile.name);
        const suffix = matches.length > 1 ? '（' + (matches.indexOf(speaker) + 1) + '）' : '';
        body.append(element('strong', speaker.profile.name + suffix, 'chat-speaker'));
      } else if (view.side === 'unknown') body.append(element('strong', '話者未特定', 'chat-speaker'));
      group.append(body);
      row.append(group);
      previous = { speakerId: id, side: view.side, group, body };
    }
    const text = element('div', undefined, 'chat-piece chat-kind-' + segment.kind);
    if (segment.kind === 'action' || segment.kind === 'thought') text.append(element('small', kinds[segment.kind], 'chat-kind-label'));
    text.append(element('p', segment.text, 'chat-text'));
    previous.body.append(text);
  }
}
