import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { element } from './character-dom.ts';

export function openingParts(snapshot: RoomSnapshot) {
  const episode = snapshot.episode;
  if (!episode) return null;
  const names = new Map(snapshot.cast.map(member => [member.characterId, member.profile.name]));
  const { dialogue, action, narration, segments } = episode.details;
  return { name: episode.name, prose: [episode.opening, narration, dialogue, action].filter(value => value.trim()),
    authored: segments.map(segment => ({ kind: segment.kind, body: segment.body,
      name: segment.speakerId === null ? null : names.get(segment.speakerId) ?? null })) };
}

export function renderOpening(snapshot: RoomSnapshot): HTMLElement | undefined {
  const opening = openingParts(snapshot);
  if (!opening) return undefined;
  const article = element('article', undefined, 'chat-opening');
  article.append(element('h3', opening.name), element('p', '作者による開始場面', 'character-muted'));
  for (const prose of opening.prose) article.append(element('p', prose, 'chat-text'));
  for (const part of opening.authored) {
    const label = { narration: 'ナレーション', dialogue: '台詞', action: '行動' }[part.kind];
    const block = element('div', undefined, 'chat-authored');
    block.append(element('small', (part.name ? part.name + ' ／ ' : '') + label), element('p', part.body, 'chat-text'));
    article.append(block);
  }
  return article;
}
