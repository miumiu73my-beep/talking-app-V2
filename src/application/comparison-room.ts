import { prepareInput } from '../chat/composer.ts';
import { castCodes } from '../core/domain/speaker-codes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';
import { defaultListing } from '../core/domain/scenario-settings.ts';
import { createRoomSnapshot } from '../core/domain/snapshot.ts';
import { decodeDataset } from '../core/domain/validate.ts';
import type { Message } from '../core/domain/conversation.ts';
import { buildRoleplay, fixedRoleplay } from '../llm/roleplay-prompt.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { recordMeta } from './catalog-record.ts';

// Materialize only the selected fixture. The run ID is also its room ID.
// Stable input IDs identify the case, while actor references belong to this run.
export function comparisonRoom(fixture: ComparisonScenario, format: 'number' | 'natural' = 'number') {
  const roomId = crypto.randomUUID();
  const branchId = crypto.randomUUID();
  const time = new Date().toISOString();
  const meta = (id: string = crypto.randomUUID()) => recordMeta(id, time);
  const data = emptyDataset();
  const { world, scenario, cast } = structuredClone(fixture.snapshot);
  const worldId = crypto.randomUUID();
  const scenarioId = crypto.randomUUID();
  data.worlds.push({ ...world, ...meta(worldId) });
  const { coverId, ...story } = scenario;
  data.scenarios.push({ ...story, ...meta(scenarioId), worldId, defaultEpisodeId: null, importSource: '',
    listing: { ...defaultListing(), coverId } });
  const actors = new Map<string, string>();
  for (const member of cast) {
    const characterId = crypto.randomUUID();
    actors.set(member.characterId, characterId);
    data.characters.push({ ...meta(characterId), profile: member.profile, appearance: member.appearance, tags: [], favorite: false });
    data.casts.push({ ...meta(), scenarioId, characterId, control: member.control, variantId: null,
      notes: member.notes, order: data.casts.length });
  }
  const actor = (key: string) => {
    const mapped = actors.get(key);
    if (!mapped) throw new Error('Unknown fixture speaker');
    return mapped;
  };
  const snapshot = createRoomSnapshot(data, scenarioId, null);
  data.rooms.push({ ...meta(roomId), name: scenario.name, snapshot, activeBranchId: branchId, favorite: false, lastUsedAt: time });
  data.branches.push({ ...meta(branchId), roomId, name: '本編', fork: null });
  const codes = new Map(castCodes(snapshot).map(row => [row.member.characterId, row.code]));
  const natural = format === 'natural';
  const fixed = fixedRoleplay(snapshot, 'headings', natural ? 'natural' : 'number');
  const entry = () => ({ ...meta(), roomId, branchId, state: 'confirmed' as const, sequence: data.messages.length,
    generationId: null, editedFromId: null });
  for (const { user, assistant } of fixture.history) {
    const message: Message = { ...entry(), origin: 'user', sent: null,
      ...prepareInput(snapshot, user.body, 'dialogue', actor(user.speakerId)) };
    message.sent = buildRoleplay(snapshot, [], [{ message }], [], fixed).parts.input;
    data.messages.push(message);
    const speakerId = actor(assistant.speakerId);
    const name = snapshot.cast.find(m => m.characterId === speakerId)!.profile.name;
    const content = natural ? name + '「' + assistant.body + '」' : 'C' + codes.get(speakerId) + ': ' + assistant.body;
    data.messages.push({ ...entry(), origin: 'ai', display: [{ kind: 'dialogue', speakerId, text: assistant.body }],
      sent: { role: 'assistant', content } });
  }
  const inputs = fixture.inputs.map(input => ({ ...input, actorId: input.actorId === null ? null : actor(input.actorId) }));
  return { roomId, branchId, scenarioId: fixture.id, scenarioVersion: fixture.version, inputs,
    criteria: [...fixture.criteria], data: decodeDataset(data) };
}
