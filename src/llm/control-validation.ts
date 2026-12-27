import { aiCanControl } from '../core/domain/cast-rules.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { normalizeLabel, speakerTable } from '../core/domain/speaker-codes.ts';
import { speakerParserVersion } from '../core/domain/conversation.ts';
import type { SpeakerAnalysis } from '../core/domain/conversation.ts';
import { parseRoleplay } from './roleplay-output.ts';
import type { OutputIssue, OutputFormat } from './roleplay-output.ts';

import { choices } from './choice-evidence.ts';
import type { Evidence } from './choice-evidence.ts';
import { reactionCheck } from './reaction-check.ts';

const voiced = /^[「『"].{1,200}[」』"](?:$|と(?:声|言|叫|話|答|告|口))/u;
const greeting = /^(?:おはよう(?:ございます)?|こんにちは|こんばんは|おやすみ(?:なさい)?|いらっしゃいませ)[!。、?]*$/u;
const normalize = normalizeLabel;

export function assessRoleplay(snapshot: RoomSnapshot, raw: string, complete: boolean, userText: readonly string[] = [], format: OutputFormat = 1) {
  const parsed = parseRoleplay(snapshot, raw, complete, format);
  return assessParsed(snapshot, parsed, userText, format);
}

export function assessParsed(snapshot: RoomSnapshot, parsed: ReturnType<typeof parseRoleplay>, userText: readonly string[], format: OutputFormat, modern = false, evidence?: readonly Evidence[]) {
  const roles = new Map(snapshot.cast.map(member => [member.characterId, member.control]));
  const protectedNames = new Set(['あなた', '君', 'ユーザー']);
  const owners = new Map<string, Set<string>>();
  for (const { member, label } of speakerTable(snapshot)) {
    for (const name of [label, member.profile.name, ...member.profile.aliases.split(/[、,，／/\n]/u)].map(normalize).filter(Boolean)) {
      if (!aiCanControl(member.control)) protectedNames.add(name);
      owners.set(name, (owners.get(name) ?? new Set<string>()).add(member.characterId));
    }
  }
  const users = snapshot.cast.filter(m => m.control === 'user-only');
  const facts = evidence && choices(evidence.map(input => input.actorId === null && users.length === 1
    ? { ...input, actorId:users[0]!.characterId } : input));
  const forName = (name: string) => {
    const ids = owners.get(name);
    const id = ids?.size === 1 ? [...ids][0] : !ids && users.length === 1 ? users[0]!.characterId : undefined;
    if (!id || roles.get(id) !== 'user-only') return undefined;
    return facts?.get(id);
  };
  const questionable = reactionCheck(protectedNames, userText.map(normalize),
    snapshot.cast.some(member => member.control === 'user-only'), format === 3, modern, facts ? forName : undefined);
  const issues: OutputIssue[] = [...parsed.issues];
  // A wrong format must not disguise an explicit protected speaker on edit.
  const alternative = parsed.issues.filter(issue => issue.kind === 'format' &&
    /^(?:[CATＣＡＴ][0-9０-９]+\s*[:：]|[^|｜]+[|｜](?:台詞|行動|心理)[:：])/u.test(issue.text.trim()));
  if (format === 3) {
    // A broken or extra dialogue line can still explicitly name a protected actor.
    for (const issue of parsed.issues) {
      const labels = normalize(issue.text).matchAll(/(?:^|」)\s*([^「」『:|]+)(?:[「『:]|\|(?:台詞|行動|心理):)/gu);
      if ([...labels].some(match => {
        const ids = owners.get(match[1]!.trim());
        return ids?.size === 1 && [...ids].every(id => !aiCanControl(roles.get(id)));
      })) {
        issues.push({ ...issue, kind: 'control' });
      }
    }
  }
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
      for (const sentence of text.match(/[^。!?\n]+[。!?]*/gu) ?? []) {
        if (questionable(sentence.trim(), part.kind === 'narration')) {
          issues.push({ kind: 'suspect', line: line + offset, text: value });
        }
      }
    }
  }
  const caution = (issue: OutputIssue) => issue.kind === 'suspect' || issue.kind === 'pace';
  return { items: parsed.items, issues, recoveredLines: parsed.recoveredLines ?? [], blocked: !parsed.items.length || issues.some(issue => !caution(issue)),
    warning: issues.some(caution) };
}

export function speakerAnalysis(result: ReturnType<typeof assessParsed>): SpeakerAnalysis {
  const { recoveredLines } = result;
  const ambiguous = result.issues.some(i => i.kind === 'format' || i.kind === 'speaker' || i.kind === 'incomplete');
  const parsedIdentified = ambiguous ? false : result.items.some(r => r.part.speakerId !== null) ? true : null;
  return { version: speakerParserVersion, recoveredLines,
    strictFormat: !recoveredLines.length && !ambiguous && !result.issues.some(i => i.kind === 'kind'),
    strictIdentified: recoveredLines.length ? false : parsedIdentified, parsedIdentified,
    usableAfterRecovery: !!recoveredLines.length && !result.blocked };
}
