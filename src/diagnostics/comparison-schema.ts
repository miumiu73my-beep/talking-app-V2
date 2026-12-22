import { snapshot } from '../core/domain/catalog.ts';
import { aiSpeakers } from '../core/domain/cast-rules.ts';
import { inputModes } from '../core/domain/conversation.ts';
import { array, id, nullable, object, oneOf, text } from '../core/domain/schema.ts';
import type { Shape } from '../core/domain/schema.ts';

export const comparisonInput = object({ id, mode: oneOf(...inputModes), actorId: nullable(id), body: text });
const line = object({ speakerId: id, body: text });
const scenario = object({
  id: oneOf('harbor', 'bindery', 'festival', 'archive', 'reunion'),
  version: oneOf(1, 2), snapshot, history: array(object({ user: line, assistant: line })),
  inputs: array(comparisonInput), criteria: array(text),
});
const catalog = array(scenario);
export type ComparisonScenario = Shape<typeof scenario>;

const aiCount = { harbor: 2, bindery: 1, festival: 3, archive: 1, reunion: 1 } as const;

// A fixture must stand alone, without references to any user's catalog or files.
export function validateComparisonScenarios(value: unknown): asserts value is ComparisonScenario[] {
  if (!catalog(value) || value.length !== Object.keys(aiCount).length) throw new Error('Invalid comparison catalog');
  const ids = new Set<string>();
  function register(key: string) {
    if (ids.has(key)) throw new Error('Duplicate comparison ID: ' + key);
    ids.add(key);
  }
  for (const item of value) {
    const { world, scenario: story, cast, episode } = item.snapshot;
    const style = story.roleplay;
    if (item.version === 2 && (item.id !== 'harbor' || style.viewpoint !== 'unspecified' ||
        style.tense !== 'unspecified' || style.pace !== 'normal')) throw new Error('Invalid comparison revision');
    register(item.id);
    register(world.id);
    register(story.id);
    if (!text(world.description) || !text(story.premise) || !text(story.starting.state) || !item.criteria.length ||
        episode !== null || world.details.loreIds.length || story.loreIds.length || story.coverId || story.display.backgroundId) {
      throw new Error('Incomplete or externally linked scenario: ' + item.id);
    }
    for (const member of cast) {
      register(member.characterId);
      if (!text(member.profile.description) || !text(member.profile.voice) ||
          member.variantId || member.appearance.iconId || member.appearance.imageIds.length) {
        throw new Error('Invalid comparison character: ' + member.characterId);
      }
    }
    const ai = aiSpeakers(cast);
    const user = cast.find(member => member.control === 'user-only')?.characterId;
    if (!user || cast.length !== ai.length + 1 || ai.length !== aiCount[item.id] ||
        cast.filter(member => member.control === 'ai-main').length !== 1) {
      throw new Error('Invalid comparison cast: ' + item.id);
    }
    if (item.inputs.length !== inputModes.length || new Set(item.inputs.map(row => row.mode)).size !== inputModes.length) {
      throw new Error('Missing comparison input: ' + item.id);
    }
    for (const row of item.inputs) {
      register(row.id);
      if (row.actorId !== (row.mode === 'direction' ? null : user)) throw new Error('Invalid comparison input actor: ' + row.id);
    }
    if (item.history.length !== (item.id === 'archive' ? 30 : 0) ||
        item.history.some(turn => turn.user.speakerId !== user || !ai.includes(turn.assistant.speakerId))) {
      throw new Error('Invalid comparison history: ' + item.id);
    }
  }
}
