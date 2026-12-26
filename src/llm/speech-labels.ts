import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { normalizeLabel } from '../core/domain/speaker-codes.ts';

export type LabelledSpeech = {
  label?: string; endLine?: number; start: number; line: number; user: boolean; quoted: boolean; body: string;
};

// A name and every possible honorific expansion must have a unique owner.
// Ambiguous labels never establish a speaker.
export function speechLabels(snapshot: RoomSnapshot) {
  const owners = new Map<string, string | null>();
  for (const member of snapshot.cast) {
    for (const alias of [member.profile.name, ...member.profile.aliases.split(/[、,，／/\n]/u)]) {
      const name = normalizeLabel(alias);
      if (!name || /[「」『』\r\n|:]/u.test(name)) continue;
      for (const suffix of ['', 'さん', 'くん', '君', 'ちゃん', '様', 'さま', '先輩', '先生', '殿']) {
        const key = name + suffix;
        const prior = owners.get(key);
        owners.set(key, prior === undefined || prior === member.characterId ? member.characterId : null);
      }
    }
  }
  const users = new Set(snapshot.cast.filter(m => m.control === 'user-only').map(m => m.characterId));
  return new Map([...owners].map(([label, id]) => [label, id === null ? null : users.has(id)]));
}

const topic = /^(?:[、,。!?]|は(?!い(?:[、,。!?…]|$))|が|も(?!ちろん)|の|と|に|を|へ|から|なら|です|って|について|[（(])/u;
const voice = /^(?:はい|うん|ええ|いいえ|そう|わかった|もちろん|ありがとう|いいよ|おはよう|こんにちは|じゃあ|どうしよう)(?:[、,。!?…]|$)|(?:です|ます|ません|でしょう|ましょう|ください|だよ|だね|だな|かな|ですよ|ですね|ますか|ですか|ませんか|でしょうか|たい|よう|するよ|しよう|いいよ|だろう|だわ|でしょ|かなあ|行くよ|るね|たよ|たいな|いこう|だよね)[.。!?…]*$/u;
const prose = /(?:歩き|立ち|微笑|頷|うなず|見つめ|見渡|振り返|差し出|目を|視線を|手を|と答え|と話し|と言[いうっ]|に向か|を指さ)/u;

// Scan physical line starts only, outside quoted passages and parenthetical prose.
// For bare speech wait for a complete line. A partial word may still become narration.
export function labelledSpeech(labels: ReturnType<typeof speechLabels>, raw: string, final = true, modern = false) {
  const found: LabelledSpeech[] = [];
  let pending: { label: string; user: boolean; start: number; line: number; colon: boolean } | undefined;
  let start = 0, depth = 0, parens = 0;
  for (const [i, source] of raw.split('\n').entries()) {
    const previous = pending;
    pending = undefined;
    const here = start;
    start += source.length + 1;
    const inside = depth || parens;
    for (const c of source) {
      if (/[「『]/u.test(c)) depth++;
      if (/[」』]/u.test(c) && depth) depth--;
      if (!depth && /[（(]/u.test(c)) parens++;
      if (!depth && /[）)]/u.test(c) && parens) parens--;
    }
    if (inside) continue;
    const line = normalizeLabel(source);
    if (!line) continue;
    const label = /^([^\s:|「『]+)(?:\s*([:|])\s*|\s+|(?=[「『]|$))(.*)$/u.exec(line);
    const owner = label && labels.get(label[1]!);
    // A second speaker label (including a collision) cancels a pending name.
    if (label && labels.has(label[1]!) && owner == null) continue;
    const speaker = owner != null ? { label: label![1]!, user: owner, start: here, line: i + 1, colon: !!label![2] } : previous;
    if (!speaker) continue;
    const tail = owner != null ? label![3]! : line;
    if (!tail && owner != null) { pending = speaker; continue; }
    if (modern && previous && owner == null && /^\([^()]*\)$/u.test(line)) { pending = previous; continue; }
    const quoted = /^[「『]/u.test(tail);
    const narration = modern
      ? !speaker.colon && /^(?:[、,。!?]|は(?!い|じめ)|が|も(?!ちろん|う)|の|と(?=答|言|話)|に(?=向)|を|へ|から|なら|です|って|について|\()/u.test(tail)
      : topic.test(tail) || prose.test(tail);
    if (!quoted && ((!final && start > raw.length) || !tail || narration ||
        /[「」『』]/u.test(tail) || (!modern && !speaker.colon && !voice.test(tail)))) continue;
    if (!modern && !quoted && !speaker.colon && owner != null && /(?:さん|さま|様|君|くん|ちゃん|先生|先輩)$/u.test(label![1]!)) continue;
    const body = quoted ? tail.slice(1).split(/[」』]/u)[0]! : tail;
    found.push({ ...(modern ? { label: speaker.label, endLine: i + 1 } : {}), start: speaker.start, line: speaker.line, user: speaker.user, quoted, body });
  }
  return found;
}
