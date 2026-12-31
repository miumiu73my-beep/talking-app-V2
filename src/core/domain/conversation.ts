import { matchesStop, stopRule } from './stop.ts';
import type { StopRecord } from './stop.ts';
import { metadata, snapshot, legacySnapshot, snapshotV2 } from './catalog.ts';
import { array, boolean, id, isRecord, instant, integer, nullable, object, oneOf, string, text } from './schema.ts';
import type { Rule, Shape } from './schema.ts';

const roomFields = { ...metadata, name: text, activeBranchId: id };
export const legacyRoom = object({ ...roomFields, snapshot: legacySnapshot });
export const roomV2 = object({ ...roomFields, snapshot: snapshotV2 });
const fields = { ...roomFields, snapshot, favorite: boolean, lastUsedAt: instant };
const originalRoom = object(fields);
const privateRoom = object({ ...fields, defaultThought: oneOf('P2') });
export const chatRoom: Rule<Shape<typeof originalRoom> & { defaultThought?: 'P2' }> =
  (value): value is Shape<typeof chatRoom> => originalRoom(value) || privateRoom(value);
export const branch = object({
  ...metadata, roomId: id, name: text,
  fork: nullable(object({ branchId: id, messageId: id })),
});
const scope = { roomId: id, branchId: id };
export const inputModes = ['dialogue', 'action', 'thought', 'free', 'direction'] as const;
const inputMode = oneOf(...inputModes);
const composition = object({ mode: inputMode, actorId: nullable(id) });
export type InputMode = Shape<typeof inputMode>;
export type Composition = Shape<typeof composition>;
const draftFields = { ...metadata, ...scope, input: string };
export const draftV3 = object(draftFields);
const composedDraft = object({ ...draftFields, composer: object({
  mode: inputMode, actorId: nullable(id), position: nullable(object({ messageId: id, offset: integer })),
}) });
export const draft: Rule<Shape<typeof composedDraft> | (Shape<typeof draftV3> & { composer?: never })> =
  (value): value is Shape<typeof draft> => draftV3(value) || composedDraft(value);
export type DraftComposer = Shape<typeof composedDraft>['composer'];
export const llmMessage = object({ role: oneOf('system', 'user', 'assistant'), content: string });
const segment = object({
  kind: oneOf('dialogue', 'action', 'thought', 'narration'), speakerId: nullable(id), text,
});
const generationFields = {
  ...metadata, ...scope, state: oneOf('pending', 'streaming', 'completed', 'stopped', 'failed', 'interrupted'),
  nativeEnd: oneOf('not-started', 'unknown', 'confirmed', 'host-restarted'),
  raw: string, error: nullable(text), request: array(llmMessage),
};
export const generationV4 = object(generationFields);
const turnFields = {
  inputs: array(object({ messageId: id, requestIndex: nullable(integer) })),
  basis: array(id),
  dispatch: oneOf('prepared', 'attempted', 'responded'),
  resolution: oneOf('open', 'accepted', 'discarded'),
  acceptedId: nullable(id),
};
const plainTurn = object({ ...turnFields, format: oneOf(1, 2, 3) });
const acceptedTurn = object({ ...turnFields, format: oneOf(3), resolution: oneOf('accepted'), acceptedChars: integer });
const usage = object({
  limit:integer, reserve:integer, before:integer, after:integer, fixed:integer, history:integer, current:integer,
  turns:integer, omitted:integer, sentMessages:integer, omittedMessages:integer,
});
export type ContextUsage = Shape<typeof usage>;
const turn: Rule<Shape<typeof plainTurn> & { acceptedChars?: number; historyIds?: string[]; usage?: ContextUsage }> =
  (value): value is Shape<typeof turn> => {
    if (!isRecord(value)) return false;
    const { usage:record, historyIds, ...prior } = value;
    if ('historyIds' in value && (!array(id)(historyIds) || !usage(record) || historyIds.length!==record.sentMessages)) return false;
    return (!('usage' in value) || (usage(record) && record.omitted <= record.turns &&
      record.before >= record.after && record.after + record.reserve <= record.limit &&
      record.after === record.fixed + record.history + record.current + 16)) &&
      (plainTurn(prior) || acceptedTurn(prior));
  };
const oldTurn = object({ ...generationFields, turn: object({ ...turnFields,
  inputs: array(object({ messageId: id, requestIndex: integer })), format: oneOf(1) }) });
export const generationV5: Rule<Shape<typeof oldTurn> | Shape<typeof generationV4>> =
  (value): value is Shape<typeof generationV5> => generationV4(value) || oldTurn(value);
const roleplayGeneration = object({ ...generationFields, turn });
export const speakerParserVersion = 'speaker-2';
export const speakerAnalysisRule = object({
  version: oneOf(speakerParserVersion), strictFormat: boolean, strictIdentified: nullable(boolean),
  recoveredLines: array(integer), parsedIdentified: nullable(boolean), usableAfterRecovery: boolean,
});
export type SpeakerAnalysis = Shape<typeof speakerAnalysisRule>;
const analyzedGeneration = object({ ...generationFields, turn, stop: stopRule, speakerAnalysis: speakerAnalysisRule });
const audit = object({ corrected: string, restored: string, changes: array(object({ offset: integer, from: string, to: string })),
  repeats: integer, violations: integer, rawLanguage: boolean });
const audited = object({ ...generationFields, turn, stop: stopRule, speakerAnalysis: speakerAnalysisRule, audit });
const measuredGeneration = object({ ...generationFields, turn, stop: stopRule });
export type RoleplayTurn = Shape<typeof turn>;
export const generation: Rule<(Shape<typeof roleplayGeneration> | (Shape<typeof generationV4> & { turn?: never })) & { audit?: Shape<typeof audit>; stop?: StopRecord; speakerAnalysis?: SpeakerAnalysis }> =
  (value): value is Shape<typeof generation> => generationV4(value) || roleplayGeneration(value) ||
    ((audited(value) || measuredGeneration(value) || analyzedGeneration(value)) && value.turn.format === 3 && matchesStop(value.raw, value.stop));
const messageFields = {
  ...metadata, ...scope, sequence: integer, state: oneOf('confirmed'),
  origin: oneOf('user', 'ai', 'legacy'), generationId: nullable(id), editedFromId: nullable(id),
  display: array(segment), sent: nullable(llmMessage),
};
export const messageV3 = object(messageFields);
const composedMessage = object({ ...messageFields, composition });
export const message: Rule<Shape<typeof composedMessage> | (Shape<typeof messageV3> & { composition?: never })> =
  (value): value is Shape<typeof message> => messageV3(value) || composedMessage(value);
const memoryFields = {
  ...metadata, ...scope, kind: oneOf('fixed', 'important', 'scene', 'summary'), body: text,
  author: oneOf('user', 'ai', 'legacy'), userConfirmed: boolean,
};
export const memoKinds = ['選択','出来事','預かり物','準備','提案','予定','関係','設定','現在の状態'] as const;
const oldMemory = object(memoryFields);
const fixedMemory = object({ ...memoryFields, kind:oneOf('fixed'), author:oneOf('user','ai'),
  memo:object({
    category:oneOf(...memoKinds), actorId:nullable(id), evidenceId:nullable(id), anchorId:nullable(id),
    source:oneOf('manual','message'), confirmedBy:nullable(oneOf('user')),
    state:oneOf('active','withdrawn'), replaces:nullable(id),
  }),
});
export type FixedMemory = Shape<typeof fixedMemory>;
export const memory: Rule<FixedMemory | (Shape<typeof oldMemory> & {memo?:never})> =
  (value): value is Shape<typeof memory> => oldMemory(value) || fixedMemory(value);
export const checkpoint = object({
  ...metadata, reason: oneOf('automatic', 'manual', 'before-restore', 'before-import'), revision: integer, label: text,
});

export type ChatRoom = Shape<typeof chatRoom>;
export type Branch = Shape<typeof branch>;
export type Draft = Shape<typeof draft>;
export type LlmMessage = Shape<typeof llmMessage>;
export type Generation = Shape<typeof generation>;
export type Message = Shape<typeof message>;
export type Memory = Shape<typeof memory>;
export type Checkpoint = Shape<typeof checkpoint>;
