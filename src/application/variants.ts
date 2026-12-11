import { defaultWorld } from '../core/domain/scenario-settings.ts';
import { editTime } from '../characters/catalog.ts';
import { resolveProfile } from '../core/domain/catalog.ts';
import type { CharacterVariant } from '../core/domain/catalog.ts';
import { inheritAppearance, profileOverrides } from '../core/domain/profile.ts';
import type { ProfileOverrides } from '../core/domain/profile.ts';
import type { Saves } from './saves.ts';
import { CharacterConflict } from './characters.ts';

export class Variants {
  private readonly saves: Saves;
  private readonly id: () => string;
  private readonly now: () => string;

  constructor(saves: Saves, id = () => crypto.randomUUID(), now = () => new Date().toISOString()) {
    this.saves = saves;
    this.id = id;
    this.now = now;
  }
  get state() { return this.saves.state; }
  list(characterId: string) { return this.saves.variantsFor(characterId).filter(variant => variant.deletedAt === null); }
  worlds() { return this.saves.worldOptions(); }
  base(characterId: string) { return this.saves.readCharacter(characterId); }
  retry(): Promise<void> { return this.saves.flush(); }

  async createWorld(name: string): Promise<string> {
    if (!name.trim()) throw new Error('AU名を入力してください。');
    const meta = this.metadata();
    this.saves.edit(data => data.worlds.push({ details: defaultWorld(), ...meta, name: name.trim(), description: '' }));
    await this.retry();
    return meta.id;
  }

  preview(characterId: string, overrides: ProfileOverrides) {
    const base = this.base(characterId);
    if (!base) throw new Error('キャラクターが見つかりません。');
    return resolveProfile(base, { ...this.metadata('preview'), characterId, worldId: 'preview', overrides,
      appearance: inheritAppearance() });
  }

  async create(characterId: string, worldId: string, overrides: ProfileOverrides): Promise<string> {
    return this.insert(characterId, worldId, overrides, inheritAppearance());
  }

  async duplicate(source: CharacterVariant, worldId: string): Promise<string> {
    return this.insert(source.characterId, worldId, source.overrides, source.appearance, source);
  }

  async update(source: CharacterVariant, overrides: ProfileOverrides): Promise<void> {
    this.assertOverrides(overrides);
    this.saves.edit(data => {
      const record = lookup(data.variants, source);
      if (!data.characters.some(item => item.id === record.characterId && item.deletedAt === null)) {
        throw new Error('キャラクターは削除済みです。');
      }
      record.overrides = { ...overrides };
      record.updatedAt = editTime(record.updatedAt, this.now());
    });
    await this.retry();
  }

  async delete(source: CharacterVariant): Promise<void> {
    this.saves.edit(data => {
      const record = lookup(data.variants, source);
      record.updatedAt = editTime(record.updatedAt, this.now());
      record.deletedAt = record.updatedAt;
    });
    await this.retry();
  }

  private async insert(characterId: string, worldId: string, overrides: ProfileOverrides,
    appearance: CharacterVariant['appearance'], source?: CharacterVariant): Promise<string> {
    this.assertOverrides(overrides);
    const meta = this.metadata();
    this.saves.edit(data => {
      if (source) lookup(data.variants, source);
      if (!data.characters.some(item => item.id === characterId && item.deletedAt === null) ||
          !data.worlds.some(item => item.id === worldId && item.deletedAt === null)) {
        throw new Error('キャラクターまたはAUを利用できません。');
      }
      data.variants.push({ ...meta, characterId, worldId, overrides: { ...overrides }, appearance: structuredClone(appearance) });
    });
    await this.retry();
    return meta.id;
  }

  private assertOverrides(overrides: ProfileOverrides): void {
    if (!profileOverrides(overrides)) throw new Error('名前を上書きする場合は空欄にできません。');
  }

  private metadata(id = this.id()) {
    const time = this.now();
    return { id, createdAt: time, updatedAt: time, deletedAt: null };
  }
}

function lookup(items: CharacterVariant[], source: CharacterVariant): CharacterVariant {
  const record = items.find(item => item.id === source.id);
  if (!record || record.characterId !== source.characterId || record.worldId !== source.worldId ||
      record.updatedAt !== source.updatedAt || record.deletedAt !== null) throw new CharacterConflict();
  return record;
}
