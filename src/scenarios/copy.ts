import type { Scenario } from '../core/domain/catalog.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { validateCastSelection } from '../core/domain/cast-rules.ts';
import { defaultDisplay, scenarioDefaults } from '../core/domain/scenario-settings.ts';

export type CopyChoices = { basic?: boolean; casts: boolean; episodes: boolean; display: boolean; references: boolean };
type Metadata = () => { id: string; createdAt: string; updatedAt: string; deletedAt: null };

export function copyScenario(data: Dataset, original: Scenario, worldId: string, name: string, choices: CopyChoices,
  meta: Metadata, variantMap?: ReadonlyMap<string, string>): string {
  const record = structuredClone(original);
  const scenario = { ...record, ...meta(), name, worldId };
  if (choices.basic === false) {
    const defaults = scenarioDefaults();
    Object.assign(scenario, { premise: '', goal: '', rules: '', story: defaults.story,
      roleplay: defaults.roleplay, starting: defaults.starting, importSource: '',
      listing: { ...defaults.listing, coverId: scenario.listing.coverId } });
  }
  scenario.listing.favorite = false;
  scenario.defaultEpisodeId = null;
  if (!choices.display) {
    scenario.display = defaultDisplay();
    scenario.listing.coverId = null;
  }
  if (!choices.references || worldId !== original.worldId) scenario.loreIds = [];
  for (const episode of data.episodes.filter(item => choices.episodes && item.scenarioId === original.id && item.deletedAt === null)) {
    const copy = { ...structuredClone(episode), ...meta(), scenarioId: scenario.id };
    if (!choices.display) copy.details.backgroundId = null;
    data.episodes.push(copy);
    if (original.defaultEpisodeId === episode.id) scenario.defaultEpisodeId = copy.id;
  }
  for (const cast of data.casts.filter(item => choices.casts && item.scenarioId === original.id && item.deletedAt === null)) {
    const variantId = cast.variantId === null || worldId === original.worldId ? cast.variantId : variantMap?.get(cast.variantId) ?? null;
    const copy = { ...structuredClone(cast), ...meta(), scenarioId: scenario.id, variantId };
    validateCastSelection(data, worldId, copy);
    data.casts.push(copy);
  }
  data.scenarios.push(scenario);
  return scenario.id;
}
