import type { CharacterRow } from '../application/characters.ts';
import { action, element } from './character-dom.ts';

export const monogram = (name: string): string => Array.from(name.trim())[0] ?? '・';

export function cardActions(deleted: boolean): readonly ('edit' | 'duplicate' | 'delete' | 'restore')[] {
  return deleted ? ['restore'] : ['edit', 'duplicate', 'delete'];
}

export function renderCard(row: CharacterRow, dispatch: (kind: ReturnType<typeof cardActions>[number]) => void,
  mark: () => void, image?: (target: HTMLElement, id: string) => void): HTMLElement {
  const card = element('article', undefined, 'character-card');
  const visual = element('div', monogram(row.name), 'character-visual');
  visual.setAttribute('aria-hidden', 'true');
  if (row.iconId) image?.(visual, row.iconId);
  const body = element('div', undefined, 'character-card-body');
  const title = element('h3', row.name);
  const toolbar = element('div', undefined, 'character-card-tools');
  const favorite = action(row.favorite ? '★' : '☆', mark, 'character-star');
  favorite.setAttribute('aria-label', row.name + 'のお気に入り');
  favorite.setAttribute('aria-pressed', String(row.favorite));
  favorite.disabled = row.deletedAt !== null;
  const menu = element('details', undefined, 'character-menu');
  const menuLabel = element('summary', '操作');
  menuLabel.setAttribute('aria-label', row.name + 'の操作');
  const names = { edit: '編集', duplicate: '複製', delete: '削除', restore: '復元' };
  menu.append(menuLabel, ...cardActions(row.deletedAt !== null).map(key => action(names[key], () => dispatch(key))));
  toolbar.append(favorite, menu);
  const tags = element('div', undefined, 'character-tags');
  tags.append(...row.tags.map(tag => element('span', tag)));
  body.append(title);
  if (row.intro) body.append(element('p', row.intro, 'character-intro'));
  body.append(tags, element('p', 'AU ' + row.variants + '件', 'character-muted'), toolbar);
  card.append(visual, body);
  card.dataset.characterId = row.id;
  return card;
}
