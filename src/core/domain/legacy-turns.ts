import { integer, isRecord } from './schema.ts';

type Turn = { user: string; reply: string | undefined; at: unknown; start: unknown; end: unknown; hash: unknown; prelude: string };

export function readTurns(value: unknown): Turn[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20_000) throw new Error('旧版の会話履歴が不正です');
  return value.map((turn: unknown) => {
    if (!isRecord(turn) || typeof turn.user !== 'string') throw new Error('旧版の履歴に不正な入力があります');
    return { user: turn.user, reply: typeof turn.reply === 'string' ? turn.reply : undefined,
      at: turn.at, start: turn.bodyStart, end: turn.bodyEnd, hash: turn.replyHash,
      prelude: typeof turn.userPrelude === 'string' ? turn.userPrelude : '' };
  });
}

function legacyFingerprint(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return text.length + ':' + (hash >>> 0).toString(16);
}

export function legacyTimeline(body: string, turns: Turn[]) {
  let cursor = 0;
  const entries: { prefix: string; narration: string; reply: string }[] = [];
  for (const turn of turns) {
    if (!integer(turn.start) || !integer(turn.end) || turn.start < cursor || turn.end <= turn.start || turn.end > body.length) return null;
    const segment = body.slice(turn.start, turn.end);
    if (legacyFingerprint(segment) !== turn.hash || !segment.startsWith(turn.prelude) || turn.prelude.length >= segment.length) return null;
    entries.push({ prefix: body.slice(cursor, turn.start), narration: segment, reply: segment.slice(turn.prelude.length) });
    cursor = turn.end;
  }
  return { entries, tail: body.slice(cursor) };
}
