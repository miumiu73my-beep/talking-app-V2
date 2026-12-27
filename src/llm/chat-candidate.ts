import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { normalizeLabel } from '../core/domain/speaker-codes.ts';
import { assessParsed, speakerAnalysis } from './control-validation.ts';
import { dialogueNames } from './natural-dialogue.ts';
import { parseRoleplay } from './roleplay-output.ts';
import type { OutputFormat } from './roleplay-output.ts';
import { labelledSpeech, speechLabels } from './speech-labels.ts';

import { onlySpeaker, replyCheck } from './reply-check.ts';
import type { Evidence } from './choice-evidence.ts';

export type ReviewContext = { legacy?: boolean; evidence?: Evidence[]; input?: string; wait?: boolean };
const replacements: Record<string,string> = { 蓝:'藍', 雾:'霧', 纸:'紙', 风:'風' };
const foreign = /[语们吗这说话对为让过从]|中国語|中文|外国語|固有名詞|https?:/u;
const compact = (s: string) => normalizeLabel(s).replace(/[\s「」『』。!?、…]/gu, '');

export function restoreSpeech(snapshot: RoomSnapshot, text: string) {
  const lines = text.split('\n');
  const names = dialogueNames(snapshot);
  const rows = labelledSpeech(speechLabels(snapshot), text, true, true);
  for (const row of rows) {
    if (row.user || row.quoted) continue;
    const key = row.label!;
    const id = names.speakers.get(key) ?? names.speakers.get(key.replace(/(?:さん|くん|君|ちゃん|様|さま|先輩|先生|殿)$/u,''));
    const name = id && names.labels.get(id);
    if (!name) continue;
    const index = row.endLine! - 1;
    let body = lines[index]!.trim();
    if (row.line === row.endLine) body = body.replace(/^[^\s:：|｜]+(?:\s*[:：|｜]\s*|\s+)/u,'');
    else lines[row.line - 1] = '';
    lines[index] = name + '「' + body + '」';
  }
  return { rows, restored: lines.join('\n') };
}

export function prepareCandidate(snapshot: RoomSnapshot, kept: string, raw: string, current: readonly string[]) {
  const labels = speechLabels(snapshot);
  const properNames = snapshot.cast.flatMap(m => [m.profile.name,...m.profile.aliases.split(/[、,，／/\n]/u)]).map(n => n.trim()).filter(Boolean);
  const changes: { offset: number; from: string; to: string }[] = [];
  // Offsets refer to the unchanged UTF-16 string, not the reflowed dialogue.
  const corrected = kept.replace(/[^\n]+/gu, (line: string, start: number) => {
    if (foreign.test(line) || !/[ぁ-んァ-ン]/u.test(line)) return line;
    return line.replace(/[蓝雾纸风]/gu, (from: string, i: number) => {
      const to = replacements[from]!;
      const tail = line.slice(i+1);
      if (properNames.some(n => n.includes(from) && line.startsWith(n, i - n.indexOf(from))) || labels.has(from) || /[『“"]([^』”"]*)$/u.test(line.slice(0,i))) return from;
      if (from === '蓝' ? !labels.has('藍') || !/^(?:さん|君|様|ちゃん|くん|[「：:\s、はがをにの])/u.test(tail)
          : !/^[はがをにのでもとへ、。]/u.test(tail) || /\p{Script=Han}$/u.test(line.slice(0,i))) return from;
      changes.push({ offset: start+i, from, to });
      return to;
    });
  });
  const { restored } = restoreSpeech(snapshot, corrected);
  const users = labelledSpeech(labels, raw, true, true).filter(r => r.user);
  const repeats = users.filter(r => compact(r.body) && current.some(s => compact(s) === compact(r.body)));
  return { corrected, restored, changes, repeats: repeats.length, violations: users.length - repeats.length,
    rawLanguage: /[蓝雾纸风语们吗这说话对为让过从]/u.test(raw) };
}

export function checkCandidate(snapshot: RoomSnapshot, text: string, complete: boolean, visible: string[], format: OutputFormat, context: ReviewContext = {}) {
  const daily = !context.legacy && format === 3;
  const evidence = daily ? context.evidence ?? visible.map(body=>({ actorId:null, body })) : undefined;
  const result = assessParsed(snapshot, parseRoleplay(snapshot,text,complete,format),visible,format,true,evidence);
  if (daily) {
    const reply = replyCheck(snapshot,result.items,context.wait ?? false);
    const requested = onlySpeaker(snapshot,context.input ?? '');
    const wrong = requested && result.items.find(r=>r.part.kind === 'dialogue' && r.part.speakerId !== requested);
    const warn = (line: number, detail: string) => {
      result.issues.push({ kind:'pace', line, text:text.split('\n')[line-1] ?? text, detail });
      result.warning = true;
    };
    if (reply.continued) warn(reply.line,'質問の後、返答を待たずに進んだ可能性があります。');
    if (wrong || (requested && !result.items.some(r=>r.part.kind === 'dialogue'))) {
      warn(wrong ? wrong.line : 1,'指定した人物だけが答えているか確認してください。');
    }
  }
  for (const row of labelledSpeech(speechLabels(snapshot),text,true,true)) {
    if (row.user && !result.issues.some(i => i.kind === 'control' && i.line === row.line)) {
      result.issues.push({ kind:'control', line:row.line, text:row.body });
      result.blocked = true;
    }
  }
  if (format === 3 && /[蓝雾纸风]/u.test(text)) {
    // A manual edit must not bypass the guard by reintroducing a simplified label.
    const { corrected } = prepareCandidate(snapshot,text,text,[]);
    if (corrected !== text) {
      for (const row of labelledSpeech(speechLabels(snapshot),corrected,true,true)) {
        if (!row.user) continue;
        result.issues.push({ kind:'control', line:row.line, text:row.body });
        result.blocked = true;
      }
    }
  }
  if (/[语们吗]/u.test(text)) {
    result.issues.push({ kind:'language', line:text.slice(0,text.search(/[语们吗]/u)).split('\n').length, text });
    result.warning = true;
  }
  return result;
}

export function analyzeSource(snapshot: RoomSnapshot, raw: string, visible: string[], context: ReviewContext = {}) {
  const { rows, restored } = restoreSpeech(snapshot,raw);
  const source = checkCandidate(snapshot,restored,true,visible,3,context);
  const analysis = speakerAnalysis(source);
  const bare = rows.filter(r => !r.quoted).map(r => r.line);
  const unknown = raw.split('\n').some((line,i) => !rows.some(r => r.line === i+1 || r.endLine === i+1) &&
    /^(?:[「『]|[^\s、。「」]{1,12}[\s:：]+.*(?:[？?!！]|です。|ます。|だよ。|だね。))/.test(line));
  if (bare.length || unknown) {
    analysis.strictFormat = analysis.strictIdentified = false;
    analysis.recoveredLines.push(...bare);
    if (unknown) analysis.parsedIdentified = false;
    analysis.usableAfterRecovery = !unknown && !source.blocked;
  }
  return { analysis, source, restored };
}
