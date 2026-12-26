import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { normalizeLabel } from '../core/domain/speaker-codes.ts';
import { labelledSpeech, speechLabels } from './speech-labels.ts';
import { dialogueNames } from './natural-dialogue.ts';
import type { QualitySettings } from './quality-preset.ts';
import type { PromptInput } from './roleplay-prompt.ts';

export function replyTarget(snapshot: RoomSnapshot, settings: QualitySettings, inputs: PromptInput[]) {
  const style = snapshot.scenario.roleplay;
  const custom = settings.preset === 'custom' ? settings.custom : null;
  const specified = custom?.length ?? (settings.preset === style.preset ? style.replySize : '');
  const direction = inputs.flatMap(({ message }) => message.composition?.mode === 'direction' || message.composition?.mode === 'free'
    ? message.display.map(part => part.text) : []).join('\n').normalize('NFKC');
  // Leave explicit lengths and long-form presets to the existing prompt.
  if (specified.trim() || settings.preset === 'quality' || /長文|長め|詳しく|詳細に|たっぷり|[0-9一二三四五六七八九十百千,]+\s*文?字/u.test(direction)) return null;
  if (settings.preset === 'fast') return 180;
  const pace = custom?.pace.trim() || style.pace;
  return /slow|ゆっくり|遅/u.test(pace) ? 350 : /fast|速|早/u.test(pace) ? 230 : 300;
}

type Cut = { reason: 'wait' | 'user-line' | 'length'; end: number };
const ask = /(?:どう(?:し|思|考え|する|です|だ)|ど(?:ちら|っち|れ|こ|うやって)|何を|いかが|選び|決め|教えて|お願い|よろしい|いいです|大丈夫|ませんか|くれますか|もらえますか|いただけますか|ください|下さい|選んで|任せ|合図して|答えて|進みますか)/u;
const ending = /(?:か|の|する|思う|どうしよう|どう|どちら|どっち|いかが|いい|大丈夫|くれる|もらえる|頂ける|選ぶ|教えて|決めて|お願い|答えて|合図して|選んで|ください|下さい|任せます)[?。!…]*$/u;
const rhetorical = /(?:だろう|でしょうね|ものか|わけが|じゃないか|ありえ|かな[?。!…]*$|かしら|はずが|まさか|なんて)/u;

// A name is an addressee only in a direct address, not a topic in the middle of a sentence.
function wantsReply(speech: string, users: string[], actors: string[], direct: boolean, modern = false) {
  const parts = normalizeLabel(speech).split(/[。!?]+/u).map(part => part.trim()).filter(Boolean);
  const text = parts[parts.length - 1];
  if (!text || !users.length || rhetorical.test(text)) return false;
  if (modern && users.some(name => text.startsWith(name) &&
      /^(?:さん|君|くん|ちゃん|様)?(?:は|が)(?:今|いま)?(?:どこに|どちらに|何をして|いつ来|いつ戻)/u.test(text.slice(name.length)))) return false;
  const mentions = (name: string) => parts.some(part => part.startsWith(name) &&
    /^(?:さん|君|くん|ちゃん|様)?(?:[、,\s]|は|なら|にお願い)/u.test(part.slice(name.length)));
  if (actors.some(mentions)) return false;
  const named = users.some(mentions);
  if (!named && !direct) return false;
  return (ask.test(text) && ending.test(text)) || (named && /(?:ですか|ますか|ませんか|でしょうか|どう|いかが)$/u.test(text));
}

// Consume each code point once. Offsets for slicing are UTF-16 offsets, budgets count code points.
export class TurnStop {
  private readonly users: string[] = [];
  private readonly actors: string[] = [];
  private readonly target: number | null;
  private readonly direct: boolean;
  private readonly labels?: ReturnType<typeof speechLabels>;
  private readonly modern: boolean;
  private labelStart = 0;
  private lineStart = 0;
  private offset = 0;
  private chars = 0;
  private start = 0;
  private depth = 0;
  private parentheses = 0;
  private actor = false;
  private open = 0;
  private lastBoundary = 0;
  cut: Cut | null = null;

  constructor(snapshot: RoomSnapshot, target: number | null, waitInstruction = false, focus = false, modern = false) {
    this.modern = modern;
    if (focus) this.labels = speechLabels(snapshot);
    this.target = target;
    this.direct = waitInstruction || snapshot.cast.filter(m => aiCanControl(m.control)).length === 1;
    for (const [name, id] of dialogueNames(snapshot).speakers) {
      const role = snapshot.cast.find(row => row.characterId === id)?.control;
      if (role === 'user-only') this.users.push(name);
      if (aiCanControl(role)) this.actors.push(name);
    }
  }

  private checkLine(raw: string, end: number) {
    if (!this.labels || this.depth || this.parentheses) return false;
    if (this.modern) {
      const row = labelledSpeech(this.labels, raw.slice(this.labelStart, end), true, true).pop();
      if (!row || this.labelStart + row.start < this.lineStart && row.endLine !== raw.slice(this.labelStart, end).split('\n').length) return false;
      if (row.user) this.cut = { reason: 'user-line', end: raw.slice(0, this.labelStart + row.start).trimEnd().length };
      else if (!row.quoted && wantsReply(row.body, this.users, this.actors, this.direct, true))
        this.cut = { reason: 'wait', end };
      return !!this.cut;
    }
    // Examine at most the current line and its preceding potential speaker label.
    const row = labelledSpeech(this.labels, raw.slice(this.labelStart, end)).find(r => r.user);
    if (!row) return false;
    this.cut = { reason: 'user-line', end: raw.slice(0, this.labelStart + row.start).trimEnd().length };
    return true;
  }

  scan(raw: string, final = false) {
    if (this.cut) return this.cut;
    while (this.offset < raw.length) {
      const code = raw.codePointAt(this.offset)!;
      if (!final && code >= 0xd800 && code <= 0xdbff && this.offset + 1 === raw.length) break;
      const ch = String.fromCodePoint(code);
      this.offset += ch.length;
      this.chars++;
      if (ch === '\n') {
        if (this.checkLine(raw, this.offset - 1)) break;
        if (this.depth || this.parentheses) this.labelStart = this.offset;
        else if (!this.modern || !/^\s*[（(].*[）)]\s*$/u.test(raw.slice(this.lineStart, this.offset))) this.labelStart = this.lineStart;
        this.lineStart = this.offset;
        if (!this.depth) { this.start = this.offset; continue; }
      }
      if (ch === '（' || ch === '(') this.parentheses++;
      if ((ch === '）' || ch === ')') && this.parentheses) this.parentheses--;
      if (ch === '「' || ch === '『') {
        if (this.checkLine(raw, this.offset)) break;
        if (!this.depth++) {
          const speaker = normalizeLabel(raw.slice(this.start, this.offset - 1)).replace(/:$/u, '').trim();
          if (this.labels ? !this.parentheses && this.labels.get(speaker) === true : this.users.includes(speaker)) {
            this.cut = { reason: 'user-line', end: raw.slice(0, this.start).trimEnd().length };
            break;
          }
          this.actor = this.actors.includes(speaker);
          this.open = this.offset;
        }
      }
      const closed = (ch === '」' || ch === '』') && this.depth > 0 && --this.depth === 0;
      if (closed && this.actor && wantsReply(raw.slice(this.open, this.offset - 1), this.users, this.actors, this.direct, this.modern)) {
        this.cut = { reason: 'wait', end: this.offset };
        break;
      }
      const sentence = !this.depth && !this.parentheses && /[。！？!?]/u.test(ch);
      if (sentence) {
        const line = normalizeLabel(raw.slice(this.start, this.offset));
        if (this.users.some(name => line.includes(name) &&
            /^(?:さん|君|くん|ちゃん)?の(?:返事|返答|答え|判断|決断|選択|合図|反応)を待(?:つ|った|っている)。$/u.test(line.split(name).pop()!))) {
          this.cut = { reason: 'wait', end: this.offset };
          break;
        }
      }
      if ((closed && this.actor && !this.parentheses) || sentence) {
        if (this.target !== null && this.chars >= this.target) {
          this.cut = { reason: 'length', end: this.offset };
          break;
        }
        if (this.chars >= 200) this.lastBoundary = this.offset;
      }
      if (this.target !== null && this.chars >= 550 && this.lastBoundary) {
        this.cut = { reason: 'length', end: this.lastBoundary };
        break;
      }
      if (closed || sentence) this.start = this.offset;
    }
    if (final && !this.cut) this.checkLine(raw, raw.length);
    return this.cut;
  }
}
