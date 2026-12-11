import { resolveAppearance, resolveProfile } from './catalog.ts';
import type { RoomSnapshot } from './catalog.ts';
import type { Dataset } from './dataset.ts';

export function createRoomSnapshot(data: Dataset, scenarioId: string, episodeId: string | null): RoomSnapshot {
  const scenario = active(data.scenarios, scenarioId);
  const world = active(data.worlds, scenario.worldId);
  const episode = episodeId === null ? null : active(data.episodes, episodeId);
  if (episode && episode.scenarioId !== scenario.id) throw new Error('Episode belongs to a different scenario');
  const cast = data.casts.filter(member => member.scenarioId === scenarioId && member.deletedAt === null)
    .sort((a, b) => a.order - b.order)
    .map(member => {
      const base = active(data.characters, member.characterId);
      const variant = member.variantId === null ? null : active(data.variants, member.variantId);
      if (variant && variant.worldId !== world.id) throw new Error('Variant belongs to a different AU');
      return { characterId: base.id, variantId: member.variantId, control: member.control,
        profile: resolveProfile(base, variant), appearance: resolveAppearance(base, variant), notes: { ...member.notes } };
    });
  return {
    world: { id: world.id, name: world.name, description: world.description, details: structuredClone(world.details) },
    scenario: { id: scenario.id, name: scenario.name, premise: scenario.premise, goal: scenario.goal, rules: scenario.rules,
      story: { ...scenario.story }, roleplay: { ...scenario.roleplay }, starting: { ...scenario.starting },
      display: { ...scenario.display }, loreIds: [...scenario.loreIds], coverId: scenario.listing.coverId },
    episode: episode && { id: episode.id, name: episode.name, opening: episode.opening, details: structuredClone(episode.details) },
    cast,
  };
}

function active<T extends { id: string; deletedAt: string | null }>(records: T[], id: string): T {
  const record = records.find(record => record.id === id && record.deletedAt === null);
  if (!record) throw new Error('Missing or deleted catalog record');
  return record;
}
