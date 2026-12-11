import { resolveProfile } from '../core/domain/catalog.ts';
import type { Scenario, ScenarioCast } from '../core/domain/catalog.ts';
import { validateCastSelection } from '../core/domain/cast-rules.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import type { Characters } from './characters.ts';
import { expectedRecord, recordMeta, touch } from './catalog-record.ts';
import type { Saves } from './saves.ts';

export type CastInput = Pick<ScenarioCast, 'characterId' | 'variantId' | 'control' | 'notes'>;

export class ScenarioCasts {
  private readonly saves: Saves;
  private readonly characters: Characters;

  constructor(saves: Saves, characters: Characters) {
    this.saves = saves;
    this.characters = characters;
  }
  get state() { return this.saves.state; }
  get version() { return this.saves.dataVersion; }
  candidates(query = '') { return this.characters.list({ query }); }
  name(id: string) { return this.characters.detail(id)?.profile.name ?? id; }
  list(scenarioId: string): ScenarioCast[] {
    return this.saves.scenarioContext(scenarioId).casts.filter(item => item.deletedAt === null).sort((a, b) => a.order - b.order);
  }
  variants(characterId: string, worldId: string) {
    return this.saves.variantsFor(characterId).filter(item => item.worldId === worldId && item.deletedAt === null);
  }
  profiles(input: CastInput, worldId: string) {
    const character = this.characters.detail(input.characterId);
    if (!character || character.deletedAt !== null) return null;
    const variant = input.variantId === null ? null : this.variants(input.characterId, worldId).find(item => item.id === input.variantId);
    return variant === undefined ? null : { shared: character.profile, resolved: resolveProfile(character, variant) };
  }
  retry() { return this.saves.flush(); }

  async save(base: Scenario, input: CastInput[]): Promise<void> {
    if (base.id === diagnosticIds.scenario) throw new Error('診断用の配役です。');
    this.saves.edit(data => {
      const scenario = expectedRecord(data.scenarios, base.id, base.updatedAt);
      if (scenario.deletedAt) throw new Error('削除済みシナリオです。');
      const ids = new Set<string>();
      const time = new Date().toISOString();
      const current = new Map(data.casts.filter(item => item.scenarioId === base.id && item.deletedAt === null)
        .map(member => [member.characterId, member]));
      const entries = input.map((member, order) => {
        validateCastSelection(data, scenario.worldId, member);
        if (ids.has(member.characterId)) throw new Error('同じキャラクターを重複して配役できません。');
        ids.add(member.characterId);
        const prior = current.get(member.characterId);
        return { member, order, prior };
      });
      for (const { member, order, prior } of entries) {
        const fields = { characterId: member.characterId, variantId: member.variantId, control: member.control, notes: { ...member.notes }, order };
        if (prior) Object.assign(prior, fields, { updatedAt: touch(prior.updatedAt, time) });
        else data.casts.push({ ...fields, ...recordMeta(crypto.randomUUID(), time), scenarioId: base.id });
      }
      for (const [id, member] of current) {
        if (ids.has(id)) continue;
        member.updatedAt = touch(member.updatedAt, time);
        member.deletedAt = member.updatedAt;
      }
      scenario.updatedAt = touch(scenario.updatedAt, time);
    });
    await this.retry();
  }
}
