import { cleanTags, editTime, searchKey } from '../characters/catalog.ts';
import type { Asset, Character } from '../core/domain/catalog.ts';
import { blankAppearance, profile } from '../core/domain/profile.ts';
import type { Profile } from '../core/domain/profile.ts';
import type { Saves } from './saves.ts';

export type CharacterInput = { profile: Profile; tags: string[]; favorite: boolean };
export type CharacterRow = ReturnType<Saves['characterRows']>[number];
export type CharacterQuery = { query?: string; tag?: string; favorites?: boolean; deleted?: boolean; sort?: 'name' | 'recent' };

export class CharacterConflict extends Error {
  constructor() { super('別の編集が保存されています。最新の設定を開き直してください。'); }
}

export class Characters {
  private readonly saves: Saves;
  private readonly newId: () => string;
  private readonly now: () => string;
  private cacheVersion = -1;
  private rows: { row: CharacterRow; search: string; tags: string[] }[] = [];

  constructor(saves: Saves, options: { newId?: () => string; now?: () => string } = {}) {
    this.saves = saves;
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => new Date().toISOString());
  }

  get dataVersion(): number { return this.saves.dataVersion; }
  get state() { return this.saves.state; }
  detail(id: string): Character | undefined { return this.saves.readCharacter(id); }

  list(query: CharacterQuery = {}): CharacterRow[] {
    if (this.cacheVersion !== this.saves.dataVersion) {
      this.rows = this.saves.characterRows().map(row => ({
        row, search: searchKey([row.name, row.aliases, row.intro, ...row.tags].join('\n')), tags: row.tags.map(searchKey),
      }));
      this.cacheVersion = this.saves.dataVersion;
    }
    const keyword = searchKey(query.query ?? '');
    const tag = searchKey(query.tag ?? '');
    const collator = new Intl.Collator('ja', { numeric: true });
    return this.rows.filter(({ row, search, tags }) =>
      (row.deletedAt !== null) === !!query.deleted && (!query.favorites || row.favorite) &&
      (!tag || tags.includes(tag)) && (!keyword || search.includes(keyword)))
      .map(({ row }) => ({ ...row, tags: [...row.tags] }))
      .sort((a, b) => (query.sort === 'recent' ? b.updatedAt.localeCompare(a.updatedAt) : collator.compare(a.name, b.name))
        || a.id.localeCompare(b.id));
  }

  async create(input: CharacterInput, prepareIcon?: () => Promise<Asset>): Promise<string> {
    const values = this.input(input);
    const icon = await prepareIcon?.();
    const id = this.newId();
    const time = this.now();
    this.saves.edit(data => {
      if (icon && !data.assets.some(asset => asset.id === icon.id)) data.assets.push(icon);
      data.characters.push({
        ...values, id, createdAt: time, updatedAt: time, deletedAt: null,
        appearance: { ...blankAppearance(), iconId: icon?.id ?? null },
      });
    });
    await this.retry();
    return id;
  }

  async update(id: string, expected: string, input: CharacterInput): Promise<void> {
    const values = this.input(input);
    await this.change(id, expected, character => {
      if (character.deletedAt !== null) throw new Error('削除済みのキャラクターです。');
      Object.assign(character, values);
    });
  }

  async favorite(id: string, expected: string, favorite: boolean): Promise<void> {
    await this.change(id, expected, character => { character.favorite = favorite; });
  }

  async delete(id: string, expected: string): Promise<void> {
    await this.change(id, expected, character => { character.deletedAt = character.updatedAt; });
  }

  async restore(id: string, expected: string): Promise<void> {
    await this.change(id, expected, character => { character.deletedAt = null; });
  }

  async duplicate(id: string, expected: string): Promise<string> {
    const copyId = this.newId();
    const time = this.now();
    this.saves.edit(data => {
      const source = requireCharacter(data.characters, id, expected);
      if (source.deletedAt !== null) throw new Error('削除済みのキャラクターです。');
      const copy = structuredClone(source);
      copy.profile.name += '（コピー）';
      data.characters.push({ ...copy, id: copyId, createdAt: time, updatedAt: time, favorite: false });
    });
    await this.retry();
    return copyId;
  }

  retry(): Promise<void> { return this.saves.flush(); }

  private input(input: CharacterInput): CharacterInput {
    if (!profile(input.profile)) throw new Error('キャラクター名を入力してください。');
    return { profile: { ...input.profile, name: input.profile.name.trim() }, tags: cleanTags(input.tags), favorite: input.favorite };
  }

  private async change(id: string, expected: string, apply: (character: Character) => void): Promise<void> {
    this.saves.edit(data => {
      const character = requireCharacter(data.characters, id, expected);
      character.updatedAt = editTime(character.updatedAt, this.now());
      apply(character);
    });
    await this.retry();
  }
}

export function requireCharacter(list: Character[], id: string, expected: string): Character {
  const value = list.find(character => character.id === id);
  if (!value || value.updatedAt !== expected) throw new CharacterConflict();
  return value;
}
