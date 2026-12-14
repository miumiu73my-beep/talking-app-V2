import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { parseRoleplay } from './roleplay-output.ts';
import type { OutputIssue, OutputFormat } from './roleplay-output.ts';

const action = /(?:言[うっい]|答え|叫[ぶん]|頷|うなず|微笑|笑[うっい]|泣[くい]|走[るっ]|歩[くい]|立ち|座[るっ]|振[るっ]|触れ|閉じ|開け|思[うっい]|感じ|考え|決め|選[ぶん]|同意|拒[むん]|怖が|喜[ぶん]|悲し|焦[るっ]|安心|驚[くい])/u;
const subject = /^[ \t]*(?:は|が|も)[ \t]*/u;
const delimiters = /[。！？!?、，\n]/u;
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ja');

export function assessRoleplay(snapshot: RoomSnapshot, raw: string, complete: boolean, userText: readonly string[] = [], format: OutputFormat = 1) {
  const parsed = parseRoleplay(snapshot, raw, complete, format);
  const roles = new Map(snapshot.cast.map(member => [member.characterId, member.control]));
  const protectedNames = new Set(snapshot.cast.filter(member => !aiCanControl(member.control)).flatMap(({ profile }) =>
    [profile.name, ...profile.aliases.split(/[、,，／\/\n]/u)].map(value => normalize(value.trim())).filter(Boolean)));
  const supplied = userText.map(normalize);
  const issues: OutputIssue[] = [...parsed.issues];

  for (const { line, part } of parsed.items) {
    if (part.speakerId !== null && !aiCanControl(roles.get(part.speakerId))) {
      issues.push({ kind: 'control', line, text: part.text });
      continue;
    }
    for (const sentence of part.text.split(delimiters)) {
      const text = normalize(sentence.trim());
      if (!text || supplied.some(value => value.includes(text))) continue;
      let suspect = false;
      for (const name of protectedNames) {
        const at = text.indexOf(name);
        if (at < 0) continue;
        const tail = text.slice(at + name.length);
        if (subject.test(tail) && action.test(tail.replace(subject, '').slice(0, 50))) {
          suspect = true;
          break;
        }
      }
      if (suspect) issues.push({ kind: 'suspect', line, text: sentence.trim() });
    }
  }
  return { items: parsed.items, issues,
    blocked: !parsed.items.length || issues.some(issue => issue.kind !== 'suspect'),
    warning: issues.some(issue => issue.kind === 'suspect') };
}
