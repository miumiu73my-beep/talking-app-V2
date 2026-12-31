import { aiCanControl } from '../core/domain/cast-rules.ts';
import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Message } from '../core/domain/conversation.ts';
import { normalizeLabel, speakerTable } from '../core/domain/speaker-codes.ts';
import { dialogueNames } from './natural-dialogue.ts';

export type OutputFormat = 1 | 2 | 3;
export function outputFormat(mode: string): OutputFormat {
  return mode === 'natural' ? 3 : mode === 'name' ? 2 : 1;
}
export type Segment = Message['display'][number];
export type OutputIssue = { kind: 'format' | 'speaker' | 'incomplete' | 'control' | 'suspect' | 'kind' | 'language' | 'pace'; line: number; text: string; detail?: string };
export type ParsedOutput = { items: { line: number; part: Segment }[]; issues: OutputIssue[]; recoveredLines?: number[] };

const code = /^[ \t]*([CATNＣＡＴＮ])([0-9０-９]*)[ \t]*[:：][ \t]?(.*)$/u;
const japanese = /^(?:([^|｜]+)[|｜](台詞|行動|心理)|地の文)[:：][ \t]?(.*)$/u;
const continuation = /^[ \t]*[|｜][ \t]?(.*)$/u;

// Only the outer pair delimits the bubble. A quoted title may contain
// another balanced pair, but two consecutive speakers cannot share a line.
function balancedSpeech(line: string, start: number) {
  let depth = 0;
  for (let i = start; i < line.length; i++) {
    if (line[i] === '「') depth++;
    if (line[i] === '」') {
      depth--;
      if (depth === 0) return i === line.length - 1;
    }
  }
  return false;
}

export class OutputParser {
  private readonly speakers: ReadonlyMap<string, string>;
  private readonly parsed: ParsedOutput = { items: [], issues: [] };
  private rest = '';
  private pendingSpeech: string[] = [];
  private line = 0;
  private previous: Segment | undefined;
  private ended = false;
  private pendingLabel: { name: string; id: string; line: number } | undefined;

  private readonly allowed: Set<string>;
  private readonly format: OutputFormat;
  constructor(snapshot: RoomSnapshot, format: OutputFormat = 1) {
    this.format = format;
    this.allowed = new Set(snapshot.cast.filter(member => aiCanControl(member.control)).map(row => row.characterId));
    this.speakers = format === 3 ? dialogueNames(snapshot).speakers :
      new Map(speakerTable(snapshot).map(({ code, label, member }) =>
        [format === 1 ? code : normalizeLabel(label), member.characterId]));
  }

  append(delta: string): void {
    if (this.ended || !delta) return;
    let from = 0;
    for (let end = delta.indexOf('\n'); end >= 0; end = delta.indexOf('\n', from)) {
      this.receiveLine(this.rest + delta.slice(from, end));
      this.rest = '';
      from = end + 1;
    }
    this.rest += delta.slice(from);
  }

  /** Only lines closed with a newline are available during streaming. */
  view() {
    return { completedLines: this.line + this.pendingSpeech.length, segments: this.parsed.items.length, partial: this.rest };
  }

  finish(complete: boolean): ParsedOutput {
    if (!this.ended) {
      this.ended = true;
      if (complete && this.rest) this.receiveLine(this.rest);
      this.flushSpeech();
      if (!complete) this.issue('incomplete', this.rest);
      if (complete && !this.parsed.items.length && !this.parsed.issues.length) this.issue('format', '');
    }
    return this.parsed;
  }

  private issue(kind: OutputIssue['kind'], text: string) {
    this.parsed.issues.push({ kind, line: Math.max(1, this.line + (kind === 'incomplete' ? 1 : 0)), text });
  }

  private flushSpeech() {
    for (const line of this.pendingSpeech) this.parseLine(line);
    this.pendingSpeech = [];
  }

  // Only buffer an unambiguous registered opening label. Physical lines and
  // the source string stay intact for audit, control checks and stop handling.
  private receiveLine(source:string) {
    if (this.format!==3) return this.parseLine(source);
    const line = source.replace(/\r$/u,'');
    const value = line.trim();
    const opening = value.indexOf('「');
    const labelled = opening>0 && this.speakers.has(normalizeLabel(value.slice(0,opening)));
    if (this.pendingSpeech.length) {
      if (!value || /^[^「」『』。！？]{1,64}[「『]/u.test(value) ||
          /^(?:[「『]|[^。！？]{1,64}[:：])/u.test(value)) {
        this.flushSpeech();
      } else {
        this.pendingSpeech.push(line);
        const joined = this.pendingSpeech.join('\n').trim();
        if (balancedSpeech(joined,joined.indexOf('「'))) {
          const size = this.pendingSpeech.length;
          this.pendingSpeech = [];
          const first = this.line+1;
          this.parseLine(joined);
          this.line += size-1;
          if (this.parsed.items[this.parsed.items.length-1]?.line===first) {
            const recovered = this.parsed.recoveredLines ??= [];
            if (!recovered.includes(first)) recovered.push(first);
          }
        } else if (this.pendingSpeech.length>=6) this.flushSpeech();
        return;
      }
    }
    if (labelled && !value.includes('」')) this.pendingSpeech.push(line);
    else this.parseLine(line);
  }

  private parseLine(line: string) {
    this.line++;
    const text = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (!text.trim()) { this.previous = undefined; return; }
    const more = continuation.exec(text);
    if (this.format !== 3 && more && this.previous) { this.previous.text += '\n' + (more[1] ?? ''); return; }
    this.previous = undefined;
    let result = this.decode(text);
    if (this.format === 3) {
      const prior = this.pendingLabel;
      this.pendingLabel = undefined;
      const value = text.trim();
      if (prior && /^[「『]/u.test(value)) {
        // A blank line or a malformed quote cannot establish an AI speaker.
        // Still block an explicit protected name, including on subsequent edits.
        const joined = prior.line + 1 === this.line ? this.decode(prior.name + value) : null;
        if (joined && typeof joined !== 'string' && joined.kind === 'dialogue') {
          this.parsed.items.pop();
          result = joined;
          (this.parsed.recoveredLines ??= []).push(this.line);
        } else if (!this.allowed.has(prior.id)) this.issue('control', text);
      } else if (typeof result !== 'string' && result.kind === 'narration') {
        const id = this.speakers.get(normalizeLabel(value));
        if (id) this.pendingLabel = { name: value, id, line: this.line };
      } else if (typeof result !== 'string' && result.kind === 'dialogue' && /\s$/u.test(value.slice(0, value.indexOf('「')))) {
        (this.parsed.recoveredLines ??= []).push(this.line);
      }
    }
    if (typeof result === 'string') { this.issue(result, text); return; }
    this.previous = result;
    this.parsed.items.push({ line: this.line, part: result });
  }

  preview() {
    const rows = this.parsed.items.slice(0, 100).map(row => row.part);
    // Don't flash a possible speaker label as a separate scenery bubble.
    if (!this.ended && this.pendingLabel && rows.length === this.parsed.items.length) rows.pop();
    const pendingName = this.format === 3 && !/[。！？」]\s*$/u.test(this.rest);
    const partial = !this.ended && this.rest ? pendingName ? 'format' : this.decode(this.rest.replace(/\r$/u, '')) : null;
    if (partial && typeof partial !== 'string' && rows.length < 100) rows.push(partial);
    const visible = rows.filter(row => (!row.speakerId || this.allowed.has(row.speakerId)) &&
      !/^\s*(?:[CATNＣＡＴＮ][0-9０-９]*|[^|｜\n]{1,64}[|｜](?:台詞|心理|行動)|地の文)\s*[:：]/mu.test(row.text));
    return { parts: visible.map(row => ({ ...row })), uncertain: visible.length !== rows.length ||
      typeof partial === 'string' || this.parsed.issues.length > 0, limited: this.parsed.items.length > 100 };
  }

  private decode(text: string): Segment | 'format' | 'speaker' {
    if (this.format === 3) {
      const line = text.trim();
      if (code.test(line) || japanese.test(line) || continuation.test(line) || /^(```|[#*>]|[-+]\s)/u.test(line)) return 'format';
      const start = line.indexOf('「');
      if (start >= 0) {
        if (!balancedSpeech(line, start)) return 'format';
        const speakerId = this.speakers.get(normalizeLabel(line.slice(0, start)));
        if (!speakerId) return 'speaker';
        const content = line.slice(start + 1, -1);
        if (!content.trim()) return 'format';
        return { kind: 'dialogue', speakerId, text: content };
      }
      // Never guess the previous speaker, or turn a malformed speech label into scenery.
      if (/[「」『』“”"]|^[^。！？]{1,64}[:：]/u.test(line)) return 'format';
      return { kind: 'narration', speakerId: null, text: line };
    }
    if (this.format === 2) {
      const match = japanese.exec(text.trimStart());
      const content = match?.[3];
      if (!match || !content?.trim()) return 'format';
      const speaker = match[1] ? this.speakers.get(normalizeLabel(match[1])) : null;
      if (speaker === undefined) return 'speaker';
      const kind = match[2] === '台詞' ? 'dialogue' : match[2] === '行動' ? 'action' : match[2] === '心理' ? 'thought' : 'narration';
      return { kind, speakerId: speaker, text: content };
    }
    const match = code.exec(text);
    const label = match?.[1]?.normalize('NFKC');
    const number = match?.[2]?.normalize('NFKC');
    const content = match?.[3];
    if (!content?.trim() || (label === 'N' ? number !== '' : !number || number.startsWith('0'))) {
      return 'format';
    }
    const speaker = label === 'N' ? null : this.speakers.get(number ?? '');
    if (speaker === undefined) return 'speaker';
    const kind = label === 'N' ? 'narration' : label === 'C' ? 'dialogue' : label === 'A' ? 'action' : 'thought';
    return { kind, speakerId: speaker, text: content };
  }
}

export function parseRoleplay(snapshot: RoomSnapshot, raw: string, complete: boolean, format: OutputFormat = 1) {
  const parser = new OutputParser(snapshot, format);
  parser.append(raw);
  return parser.finish(complete);
}
