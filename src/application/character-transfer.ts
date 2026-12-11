import { defaultWorld } from '../core/domain/scenario-settings.ts';
import { searchKey, editTime } from '../characters/catalog.ts';
import { portableJson, portableText, readCharacters } from '../characters/transfer.ts';
import type { PortableCharacter } from '../characters/transfer.ts';
import { blankAppearance, inheritAppearance } from '../core/domain/profile.ts';
import type { Characters } from './characters.ts';
import { requireCharacter } from './characters.ts';
import type { Saves } from './saves.ts';
import type { TextFile } from './ports/text-export.ts';
import { Recovery } from './recovery.ts';

export { characterTransferLimit } from '../characters/transfer.ts';

export class CharacterTransfer {
  private readonly saves: Saves;
  private readonly chars: Characters;
  private pending: { items: PortableCharacter[]; expectedVersion: number } | undefined;

  constructor(saves: Saves, characters: Characters) { this.saves = saves; this.chars = characters; }
  get available() { return this.saves.state !== 'unloaded'; }
  options() { return this.chars.list().map(({ id, name }) => ({ id, name })); }
  cancel(): void { this.pending = undefined; }

  async preview(raw: string, type: 'json' | 'text', name: string) {
    this.cancel();
    const version = this.saves.dataVersion;
    const items = await readCharacters(raw, type, name);
    const active = this.chars.list();
    this.pending = { items, expectedVersion: version };
    const group = new Map<string, number>();
    for (const item of items) {
      const key = searchKey(item.profile.name);
      group.set(key, (group.get(key) ?? 0) + 1);
    }
    return items.map(item => ({
      name: item.profile.name, variants: item.variants.length, retained: Boolean(item.importSource),
      withinFile: (group.get(searchKey(item.profile.name)) ?? 0) > 1,
      matches: active.filter(row => searchKey(row.name) === searchKey(item.profile.name))
        .map(({ id, name }) => ({ id, name })),
    }));
  }

  async apply(overwriteId?: string): Promise<{ created: number; replaced: number; variants: number }> {
    const plan = this.pending;
    if (!plan || this.saves.dataVersion !== plan.expectedVersion) throw new Error('データが変わりました。プレビューを作り直してください。');
    if (overwriteId && plan.items.length !== 1) throw new Error('上書きは単体入力で選択してください。');
    const overwrite = overwriteId ? this.chars.detail(overwriteId) : undefined;
    if (overwriteId && (!overwrite || overwrite.deletedAt !== null)) throw new Error('上書き先を利用できません。');
    const time = new Date().toISOString();
    if (overwrite) await new Recovery(this.saves).checkpoint(crypto.randomUUID(), time, 'キャラクター上書き前', 'manual');
    let variants = 0;
    this.saves.edit(data => {
      const worldIds = new Map<string, string>();
      for (const item of plan.items) {
        const meta = { createdAt: time, updatedAt: time, deletedAt: null };
        const characterId = overwrite?.id ?? crypto.randomUUID();
        const imported = { profile: item.profile, tags: item.tags, favorite: item.favorite, importSource: item.importSource };
        if (overwrite) {
          const target = requireCharacter(data.characters, overwrite.id, overwrite.updatedAt);
          Object.assign(target, imported);
          target.appearance.bubbleColor = item.bubbleColor;
          target.updatedAt = editTime(target.updatedAt, time);
        } else {
          data.characters.push({ ...meta, id: characterId, ...imported,
            appearance: { ...blankAppearance(), bubbleColor: item.bubbleColor } });
        }
        for (const variant of item.variants) {
          let worldId = worldIds.get(variant.worldKey);
          if (!worldId) {
            worldId = crypto.randomUUID();
            worldIds.set(variant.worldKey, worldId);
            data.worlds.push({ details: defaultWorld(), ...meta, id: worldId, name: variant.worldName, description: '' });
          }
          data.variants.push({ ...meta, id: crypto.randomUUID(), characterId, worldId, overrides: variant.overrides,
            appearance: { ...inheritAppearance(), bubbleColor: variant.bubbleColor } });
          variants++;
        }
      }
    });
    this.cancel();
    await this.saves.flush();
    return { created: overwrite ? 0 : plan.items.length, replaced: overwrite ? 1 : 0, variants };
  }

  async export(ids: readonly string[], mode: 'json' | 'txt' | 'md', includeAU: boolean): Promise<TextFile> {
    const worlds = new Map(this.saves.worldOptions().map(world => [world.id, world.name]));
    const items: PortableCharacter[] = [];
    for (const id of new Set(ids)) {
      const item = this.chars.detail(id);
      if (!item || item.deletedAt !== null) throw new Error('書き出し先の人物設定が見つかりません。');
      items.push({ profile: item.profile, tags: item.tags, favorite: item.favorite, bubbleColor: item.appearance.bubbleColor,
        importSource: item.importSource ?? '',
        variants: includeAU ? this.saves.variantsFor(id).filter(variant => variant.deletedAt === null).map(variant => ({
          worldKey: variant.worldId, worldName: worlds.get(variant.worldId) ?? variant.worldId,
          overrides: variant.overrides, bubbleColor: variant.appearance.bubbleColor,
        })) : [] });
    }
    return { name: 'talking-novel-v2-characters.' + mode,
      mime: mode === 'json' ? 'application/json' : 'text/plain',
      content: mode === 'json' ? await portableJson(items) : portableText(items, mode === 'md') };
  }
}
