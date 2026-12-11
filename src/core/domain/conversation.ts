import { metadata, snapshot, legacySnapshot, snapshotV2 } from './catalog.ts';
import { array, boolean, id, instant, integer, nullable, object, oneOf, string, text } from './schema.ts';
import type { Shape } from './schema.ts';

const roomFields = { ...metadata, name: text, activeBranchId: id };
export const legacyRoom = object({ ...roomFields, snapshot: legacySnapshot });
export const roomV2 = object({ ...roomFields, snapshot: snapshotV2 });
export const chatRoom = object({ ...roomFields, snapshot, favorite: boolean, lastUsedAt: instant });
export const branch = object({
  ...metadata, roomId: id, name: text,
  fork: nullable(object({ branchId: id, messageId: id })),
});
const scope = { roomId: id, branchId: id };
export const draft = object({ ...metadata, ...scope, input: string });
export const llmMessage = object({ role: oneOf('system', 'user', 'assistant'), content: string });
const segment = object({
  kind: oneOf('dialogue', 'action', 'thought', 'narration'), speakerId: nullable(id), text,
});
export const generation = object({
  ...metadata, ...scope, state: oneOf('pending', 'streaming', 'completed', 'stopped', 'failed', 'interrupted'),
  nativeEnd: oneOf('not-started', 'unknown', 'confirmed', 'host-restarted'),
  raw: string, error: nullable(text), request: array(llmMessage),
});
export const message = object({
  ...metadata, ...scope, sequence: integer, state: oneOf('confirmed'),
  origin: oneOf('user', 'ai', 'legacy'), generationId: nullable(id), editedFromId: nullable(id),
  display: array(segment), sent: nullable(llmMessage),
});
export const memory = object({
  ...metadata, ...scope, kind: oneOf('fixed', 'important', 'scene', 'summary'), body: text,
  author: oneOf('user', 'ai', 'legacy'), userConfirmed: boolean,
});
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
