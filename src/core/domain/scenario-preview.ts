import type { RoomSnapshot, Scenario, World } from './catalog.ts';
import { charCount, formatProfile } from './profile-preview.ts';

type WorldInput = Pick<World, 'name' | 'description' | 'details'>;
type ScenarioInput = Pick<Scenario, 'name' | 'premise' | 'goal' | 'rules' | 'story' | 'starting' | 'roleplay'>;

export function scenarioSettingText(world: WorldInput | undefined, scenario: ScenarioInput,
  cast: readonly RoomSnapshot['cast'][number][] = []): string {
  const settings = scenario.story;
  const style = scenario.roleplay;
  const starting = scenario.starting;
  return JSON.stringify({
    world: world && { name: world.name, description: world.description, era: world.details.era, setting: world.details.setting,
      society: world.details.society, organizations: world.details.organizations, powers: world.details.powers, rules: world.details.rules,
      prohibitions: world.details.prohibitions, glossary: world.details.glossary, notes: world.details.notes },
    scenario: { name: scenario.name, premise: scenario.premise, goal: scenario.goal, rules: scenario.rules,
      situation: settings.situation, relationships: settings.relationships, background: settings.background,
      direction: settings.direction, prohibitions: settings.prohibitions, notes: settings.notes, supplement: settings.supplement,
      fixedRelationships: settings.fixedRelationships },
    cast: fixedCast(cast),
    start: { time: starting.time, place: starting.place, state: starting.state, relationships: starting.relationships, notes: starting.notes },
    style: { viewpoint: style.viewpoint, tense: style.tense, style: style.style, pace: style.pace, preset: style.preset,
      initiative: style.initiative, styleText: style.styleText, replySize: style.replySize, proportions: style.proportions,
      allowExtras: style.allowExtras, choices: style.choices },
  }, null, 2);
}

export function fixedCast(cast: readonly RoomSnapshot['cast'][number][]) {
  return cast.map(({ control, profile, notes }) => ({
    control, profile: JSON.parse(formatProfile(profile)) as unknown,
    relation: notes.relation, address: notes.address, past: notes.past, distance: notes.distance,
    fixed: notes.fixed, forbidden: notes.forbidden, supplement: notes.supplement,
  }));
}

export function scenarioSettingPreview(world: WorldInput | undefined, scenario: ScenarioInput) {
  const text = scenarioSettingText(world, scenario);
  return { text, chars: charCount(text), tokens: Math.ceil(new TextEncoder().encode(text).length / 4) };
}
