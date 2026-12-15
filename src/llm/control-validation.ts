import { aiCanControl } from '../core/domain/cast-rules.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { normalizeLabel, speakerTable } from '../core/domain/speaker-codes.ts';
import { parseRoleplay } from './roleplay-output.ts';
import type { OutputIssue, OutputFormat } from './roleplay-output.ts';

const action = /言[うっい]|答え|返[事答]|叫[ぶん]|呟|頷|うなず|微笑|笑[うっい]|泣[くい]|走[るっ]|歩[くい]|立ち|座[るっ]|振[るっ]|触れ|閉じ|開け|思[うっい]|感じ|考え|決め|選[ぶん]|同意|承諾|拒[むん否]|断[るっ]|受け入れ|了承|怖が|喜[ぶん]|悲し|焦[るっ]|安心|驚[くい]|赤らめ|黙[るっ]|応じ|口を開|つぶや|見[るた]|[「『]/u;
const subject = /^\s*(?:さん|君|くん|ちゃん|様)?(?:は|が|も)\s*/u;
const implied = /^(?:つられて|思わず|それに応じて|誘われるまま|小さく|静かに|うれしそうに|嬉しそうに|しばらく迷って)?(?:頷|うなず|首を[横縦]に|首を振|微笑み返|笑い返|答え|返事を|同意|承諾|拒否|了承|応じ|[「『].{0,80}[」』]と(?:答|返|言))/u;
const voiced = /^[「『"].{1,200}[」』"](?:$|と(?:声|言|叫|話|答|告|口))/u;
const greeting = /^(?:おはよう(?:ございます)?|こんにちは|こんばんは|おやすみ(?:なさい)?|いらっしゃいませ)[!。、?]*$/u;
const normalize = normalizeLabel;

function questionable(sentence: string, names: Set<string>, narration: boolean, supplied: readonly string[]) {
  if (!sentence || supplied.some(value => value.includes(sentence))) return false;
  // Ignore reported words inside paired quotes when looking for an acting subject.
  const outside = sentence.replace(/「[^「」]*」|『[^『』]*』|"[^"]*"/gu, '「」');
  if (narration && implied.test(outside)) return true;
  for (const name of names) {
    let start = 0;
    for (let at = outside.indexOf(name); at !== -1; at = outside.indexOf(name, start)) {
      start = at + name.length;
      const tail = outside.slice(start);
      const match = subject.exec(tail);
      if (!match) continue;
      const predicate = tail.slice(match[0].length).trimStart();
      if (action.test(predicate.slice(0, 64)) && !supplied.some(value => value === predicate)) return true;
    }
  }
  return false;
}

export function assessRoleplay(snapshot: RoomSnapshot, raw: string, complete: boolean, userText: readonly string[] = [], format: OutputFormat = 1) {
  const parsed = parseRoleplay(snapshot, raw, complete, format);
  return assessParsed(snapshot, parsed, userText, format);
}

export function assessParsed(snapshot: RoomSnapshot, parsed: ReturnType<typeof parseRoleplay>, userText: readonly string[], format: OutputFormat) {
  const roles = new Map(snapshot.cast.map(member => [member.characterId, member.control]));
  const protectedNames = new Set(['あなた', '君', 'ユーザー']);
  const owners = new Map<string, Set<string>>();
  for (const { member, label } of speakerTable(snapshot)) {
    for (const name of [label, member.profile.name, ...member.profile.aliases.split(/[、,，／/\n]/u)].map(normalize).filter(Boolean)) {
      if (!aiCanControl(member.control)) protectedNames.add(name);
      owners.set(name, (owners.get(name) ?? new Set<string>()).add(member.characterId));
    }
  }
  const supplied = userText.map(text => normalize(text).replace(/[。！？!?]+$/u, ''));
  const issues: OutputIssue[] = [...parsed.issues];
  // A wrong format must not disguise an explicit protected speaker on edit.
  const alternative = parsed.issues.filter(issue => issue.kind === 'format' &&
    /^(?:[CATＣＡＴ][0-9０-９]+\s*[:：]|[^|｜]+[|｜](?:台詞|行動|心理)[:：])/u.test(issue.text.trim()));
  if (alternative.length) {
    const other = parseRoleplay(snapshot, alternative.map(x => x.text).join('\n'), true, format === 1 ? 2 : 1);
    for (const item of other.items) {
      const source = alternative[item.line - 1];
      if (source && item.part.speakerId && !aiCanControl(roles.get(item.part.speakerId))) {
        issues.push({ ...source, kind: 'control' });
      }
    }
  }
  const seen = new Map<string, number>();
  let repliesAfterQuestion = -1;
  for (const { line, part } of parsed.items) {
    if (part.speakerId !== null && !aiCanControl(roles.get(part.speakerId))) {
      issues.push({ kind: 'control', line, text: part.text });
      continue;
    }
    const content = normalize(part.text);
    let end = content.length;
    while (end && /[。、.!?・\s]/u.test(content.charAt(end - 1))) end--;
    const key = content.slice(0, end) || content;
    const times = (seen.get(key) ?? 0) + 1;
    seen.set(key, times);
    // A question can be rhetorical or addressed to another actor. Only flag extended dialogue.
    const dialogue = part.kind === 'dialogue';
    if (dialogue && repliesAfterQuestion >= 0) repliesAfterQuestion++;
    if (dialogue && repliesAfterQuestion < 0 && /\?[」』"]?$/u.test(content)) repliesAfterQuestion = 0;
    if ((dialogue && repliesAfterQuestion === 2) || times === 3 || (parsed.items.length > 16 && line === parsed.items[16]?.line)) {
      issues.push({ kind: 'pace', line, text: part.text });
    }
    if ((part.kind === 'thought' || part.kind === 'action') && (voiced.test(content) || greeting.test(content))) {
      issues.push({ kind: 'kind', line, text: part.text });
    }
    for (const [offset, value] of part.text.split('\n').entries()) {
      const text = normalize(value);
      // A second label inside an otherwise valid line is not a continuation.
      const nested = /^(?:[catn]\d*|[^|]{1,64}\|(?:台詞|行動|心理)|地の文)\s*:/u.exec(text);
      if (nested) {
        const inner = parseRoleplay(snapshot, value.trim(), true, text.includes('|') ? 2 : 1);
        const forbidden = inner.items.some(row => row.part.speakerId !== null && !aiCanControl(roles.get(row.part.speakerId)));
        issues.push({ kind: forbidden ? 'control' : 'format', line: line + offset, text: value });
      }
      const named = /^([^:「『]{1,64})[:「『]/u.exec(text)?.[1]?.trim();
      const ids = named && owners.get(named);
      if (ids && (ids.size !== 1 || !part.speakerId || !ids.has(part.speakerId))) {
        const protectedLabel = ids.size === 1 && [...ids].every(id => !aiCanControl(roles.get(id)));
        issues.push({ kind: protectedLabel ? 'control' : 'speaker', line: line + offset, text: value });
      }
      for (const sentence of text.split(/[。！？!?\n]/u)) {
        if (questionable(sentence.trim(), protectedNames, part.kind === 'narration', supplied)) {
          issues.push({ kind: 'suspect', line: line + offset, text: value });
        }
      }
    }
  }
  const caution = (issue: OutputIssue) => issue.kind === 'suspect' || issue.kind === 'pace';
  return { items: parsed.items, issues, blocked: !parsed.items.length || issues.some(issue => !caution(issue)),
    warning: issues.some(caution) };
}
