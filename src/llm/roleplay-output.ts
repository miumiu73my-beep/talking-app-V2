import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Message } from '../core/domain/conversation.ts';
import { normalizeLabel, speakerTable } from '../core/domain/speaker-codes.ts';

export type OutputFormat = 1 | 2;
export type Segment = Message['display'][number];
export type OutputIssue = { kind: 'format' | 'speaker' | 'incomplete' | 'control' | 'suspect' | 'kind' | 'pace'; line: number; text: string };
export type ParsedOutput = { items: { line: number; part: Segment }[]; issues: OutputIssue[] };

const code = /^[ \t]*([CATNＣＡＴＮ])([0-9０-９]*)[ \t]*[:：][ \t]?(.*)$/u;
const japanese = /^(?:([^|｜]+)[|｜](台詞|行動|心理)|地の文)[:：][ \t]?(.*)$/u;
const continuation = /^[ \t]*[|｜][ \t]?(.*)$/u;

export class OutputParser {
  private readonly speakers: ReadonlyMap<string, string>;
  private readonly parsed: ParsedOutput = { items: [], issues: [] };
  private rest = '';
  private line = 0;
  private previous: Segment | undefined;
  private ended = false;

  private readonly format: OutputFormat;
  constructor(snapshot: RoomSnapshot, format: OutputFormat = 1) {
    this.format = format;
    this.speakers = new Map(speakerTable(snapshot).map(({ code, label, member }) => [format === 1 ? code : normalizeLabel(label), member.characterId]));
  }

  append(delta: string): void {
    if (this.ended || !delta) return;
    let from = 0;
    for (let end = delta.indexOf('\n'); end >= 0; end = delta.indexOf('\n', from)) {
      this.parseLine(this.rest + delta.slice(from, end));
      this.rest = '';
      from = end + 1;
    }
    this.rest += delta.slice(from);
  }

  /** Only lines closed with a newline are available during streaming. */
  view() {
    return { completedLines: this.line, segments: this.parsed.items.length, partial: this.rest };
  }

  finish(complete: boolean): ParsedOutput {
    if (!this.ended) {
      this.ended = true;
      if (complete && this.rest) this.parseLine(this.rest);
      if (!complete) this.issue('incomplete', this.rest);
      if (complete && !this.parsed.items.length && !this.parsed.issues.length) this.issue('format', '');
    }
    return this.parsed;
  }

  private issue(kind: OutputIssue['kind'], text: string) {
    this.parsed.issues.push({ kind, line: Math.max(1, this.line + (kind === 'incomplete' ? 1 : 0)), text });
  }

  private parseLine(line: string) {
    this.line++;
    const text = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (!text.trim()) { this.previous = undefined; return; }
    const more = continuation.exec(text);
    if (more && this.previous) { this.previous.text += '\n' + (more[1] ?? ''); return; }
    this.previous = undefined;
    if (this.format === 2) {
      const match = japanese.exec(text.trimStart());
      const content = match?.[3];
      if (!match || !content?.trim()) { this.issue('format', text); return; }
      const speaker = match[1] ? this.speakers.get(normalizeLabel(match[1])) : null;
      if (speaker === undefined) { this.issue('speaker', text); return; }
      const kind = match[2] === '台詞' ? 'dialogue' : match[2] === '行動' ? 'action' : match[2] === '心理' ? 'thought' : 'narration';
      this.previous = { kind, speakerId: speaker, text: content };
      this.parsed.items.push({ line: this.line, part: this.previous });
      return;
    }
    const match = code.exec(text);
    const label = match?.[1]?.normalize('NFKC');
    const number = match?.[2]?.normalize('NFKC');
    const content = match?.[3];
    if (!content?.trim() || (label === 'N' ? number !== '' : !number || number.startsWith('0'))) {
      this.issue('format', text); return;
    }
    const speaker = label === 'N' ? null : this.speakers.get(number ?? '');
    if (speaker === undefined) { this.issue('speaker', text); return; }
    const kind = label === 'N' ? 'narration' : label === 'C' ? 'dialogue' : label === 'A' ? 'action' : 'thought';
    this.previous = { kind, speakerId: speaker, text: content };
    this.parsed.items.push({ line: this.line, part: this.previous });
  }
}

export function parseRoleplay(snapshot: RoomSnapshot, raw: string, complete: boolean, format: OutputFormat = 1) {
  const parser = new OutputParser(snapshot, format);
  parser.append(raw);
  return parser.finish(complete);
}
