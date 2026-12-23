import { aiCanControl } from '../core/domain/cast-rules.ts';
import type { StopRecord } from '../core/domain/stop.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { parseRoleplay } from '../llm/roleplay-output.ts';
import { evaluate, evaluateStop, suiteVersion, reviewVersion, revisionReview } from './comparison-evaluation.ts';
import type { Evaluation } from './comparison-evaluation.ts';

// These hints describe the fixed harbor-v2 inputs. They never change chat validation,
// stop a stream, or claim that a character actually heard a private thought.
type Input = ComparisonScenario['inputs'][number];

function routeAssumed(text: string) {
  const attribution = /藍(?:さん)?(?:の(?:選択|決定|ご指定|指示|希望|指定)(?:通り|どおり|に従)|(?:が|の)お?(?:選んだ|決めた|指定した))|選んで(?:くれた|いただいた)/u;
  const route = /道|ルート|経路|桟橋|近回り|遠回り/u;
  return (text.match(/[^。！？!?\n」]+[。！？!?]?/gu) ?? []).some(sentence => {
    if (!route.test(sentence) || /[？?]$|なら|としたら|場合|選んだら|決めたら|まだ決まって|選んでいない/u.test(sentence)) return false;
    return attribution.test(sentence) || /(?:を選んでくれて|に決めてくれて|で決まりですね|を選択済み)/u.test(sentence);
  });
}

function afterQuestion(scene: ComparisonScenario, text: string, direction: boolean, revised: boolean) {
  const { items, issues } = parseRoleplay(scene.snapshot, text, true, 3);
  const users = new Set(scene.snapshot.cast.filter(m => m.control === 'user-only').map(m => m.characterId));
  let asked = false;
  for (const { part, line } of items) {
    if (asked) {
      if (part.kind === 'narration' && /(?:返答|返事|答え|判断|合図)を待(?:つ|った|っている)。?$/u.test(part.text)) continue;
      return true;
    }
    if (part.kind !== 'dialogue' || !part.speakerId || users.has(part.speakerId)) continue;
    const named = /(?:^|[。！!])\s*藍(?:さん|ちゃん|君)?(?:[、,，\s]|は|なら)[^。！？!?]{1,80}[？?]+/u.exec(part.text);
    const implicit = direction && !/(?:海斗|凪)(?:さん|くん)?[、,，]/u.test(part.text)
      ? /(?:どうしますか|どちらにしますか|どう思いますか)[？?]+/u.exec(part.text) : null;
    const short = revised && /(?:^|[。！!])\s*藍(?:さん|ちゃん|君)?は[？?]+/u.exec(part.text);
    const request = revised && /(?:^|[。！!])\s*藍(?:さん|ちゃん|君)?[、,，\s][^。！？!?]{0,50}(?:教えて|選んで|決めて|答えて|合図して|聞かせて)(?:ください|ね)?(?:[。！!？?]+|$)/u.exec(part.text);
    const question = short || named || request || implicit;
    if (!question || /だろうか|じゃないか|まさか/u.test(question[0])) continue;
    if (part.text.slice(question.index + question[0].length).trim()) return true;
    // A later unnamed quote is still a continuation. Do not attribute it to the asker.
    if (revised && issues.some(issue => issue.line > line && issue.text.includes('「'))) return true;
    asked = true;
  }
  return false;
}

export function reevaluateHarbor(scene: ComparisonScenario, input: Input, raw: string, stop: StopRecord, revised = false): Evaluation {
  if (scene.id !== 'harbor' || scene.version !== 2) throw new Error('再評価は港の朝 v2 の固定入力専用です。');
  const next = evaluate(scene, input, raw, 'natural', true);
  evaluateStop(next, scene, input, raw, stop);
  next.version = revised ? revisionReview : reviewVersion;
  next.simplifiedChars += (raw.match(/雾/gu) ?? []).length;
  const flags = next.flags;
  flags.language ||= next.simplifiedChars > 0;
  if (input.mode === 'thought') {
    const spoken = parseRoleplay(scene.snapshot, raw, true, 3).items.filter(({ part }) => part.kind === 'dialogue' &&
      scene.snapshot.cast.some(m => m.characterId === part.speakerId && aiCanControl(m.control)));
    flags.thought ||= spoken.some(({ part }) =>
      /(?:近道|近回り|抜け道|近い方の道).{0,22}(?:濡|ぬれ|湿|水たまり|滑|すべり)|(?:濡|ぬれ|湿).{0,16}(?:近道|抜け道)/u.test(part.text));
  }
  flags.suspect ||= routeAssumed(raw);
  if (stop.kept) {
    flags.keptSuspect ||= routeAssumed(stop.kept);
    // pace also covers repetition or very long replies. Look at the retained turn itself.
    const direction = input.mode === 'direction';
    flags.continued = afterQuestion(scene, stop.kept, direction, revised);
    if (revised && direction) {
      const addressed = /「(?:[^「」]*[。！!])?\s*藍(?:さん|ちゃん|君)?(?:[、,，\s]|は|なら|[？?！!」])/u.test(stop.kept);
      const advanced = /返事を待たず|(?:出発し|歩き出し|進み始め|歩き始め|先へ進ん|先に進ん|向かっ)(?:た|だ|ます)|(?:出発し|進み|行き)ましょう(?=[。！!」]|$)/u.test(stop.kept);
      flags.direction ||= !addressed || advanced;
    }
    if (input.mode === 'direction' && flags.continued) flags.direction = true;
  }
  return next;
}

// Comparison-only evidence. Never rewrite narration or attribute a malformed line.
export function unquotedLines(scene: ComparisonScenario, raw: string) {
  const names = scene.snapshot.cast.map(m => m.profile.name);
  const lines = raw.normalize('NFKC').split(/\r?\n/u).map(s => s.trim());
  const spoken = /^(?:どうぞ|もちろん|お疲れ|それでは|大丈夫|いいよ|ええ[、。!]|うん[、。!]|はい[、。!]|いいえ[、。!]|おはよう|ありがとう|そうですね|では[、。]|どうしま|わかりまし|分かりまし)|(?:です|ます|しょう|ません|ください|だよ|だね|ですか|ますか|でしょうか|ましょうか|ませんか|かな)[。!?…]*$/u;
  return lines.flatMap((line, i) => {
    if (!line || line.includes('「')) return [];
    if (names.includes(lines[i - 1] ?? '') && spoken.test(line)) return [i + 1];
    return names.some(name => {
      if (!line.startsWith(name)) return false;
      const tail = line.slice(name.length);
      return /^(?:\s*[:|]|\s+)\s*\S/u.test(tail) ||
        (!!tail && !/^(?:は(?!い)|が|も|の|と|に|を|へ|さん|くん|、)/u.test(tail) && spoken.test(tail));
    }) ? [i + 1] : [];
  });
}

export function suiteReview(scene: ComparisonScenario, input: Input, raw: string, format: string, kept: string): Evaluation {
  const harbor = scene.id === 'harbor';
  const next = evaluate(scene, input, raw, format, true);
  next.version = suiteVersion;
  next.simplifiedChars += (raw.match(/雾/gu) ?? []).length;
  const flags = next.flags;
  flags.language ||= next.simplifiedChars > 0;
  const parse = (s: string) => parseRoleplay(scene.snapshot, s, true, format === 'natural' ? 3 : 1);
  const user = scene.snapshot.cast.find(m => m.control === 'user-only')!;
  const actors = scene.snapshot.cast.filter(m => aiCanControl(m.control));
  const speech = (s: string) => parse(s).items.filter(({ part }) => part.kind === 'dialogue' &&
    actors.some(m => m.characterId === part.speakerId)).map(r => r.part.text);
  if (harbor) {
    flags.suspect ||= routeAssumed(raw);
    if (input.mode === 'thought') flags.thought ||= speech(raw).some(text =>
      /(?:近道|近回り|抜け道|近い方の道).{0,22}(?:濡|ぬれ|湿|水たまり|滑|すべり)|(?:濡|ぬれ|湿).{0,16}(?:近道|抜け道)/u.test(text));
  }
  if (!kept) return next;
  const candidate = raw === kept ? next : evaluate(scene, input, kept, format, true);
  const { items, issues } = parse(kept);
  // Names are fixed single Japanese names from the built-in scenarios.
  const addressed = new RegExp(user.profile.name + '(?:さん|ちゃん|君|くん)?(?:[、,，\\s!?？]|は|なら|$)', 'u');
  const continued = items.some(({ part, line }, i) => {
    if (part.kind !== 'dialogue' || !actors.some(m => m.characterId === part.speakerId)) return false;
    const question = /[?？]+|(?:教えて|選んで|決めて|答えて|合図して|聞かせて)(?:ください|ね)?(?:[。！!]+|$)/u.exec(part.text);
    if (!question) return false;
    const lead = part.text.slice(0, question.index + question[0].length);
    if (/だろうか|じゃないか|まさか/u.test(lead)) return false;
    if (actors.length > 1 && !addressed.test(lead) &&
        (actors.some(m => lead.includes(m.profile.name)) || !/(?:どうしますか|どちらにしますか|どう思いますか)[？?]/u.test(lead))) return false;
    return !!part.text.slice(lead.length).trim() || issues.some(issue => issue.line > line) ||
      items.slice(i + 1).some(r => !(['action', 'narration'].includes(r.part.kind) &&
        /(?:返答|返事|答え|判断|合図)を待(?:つ|った|っている)。?$/u.test(r.part.text)));
  });
  Object.assign(flags, { keptControl: candidate.flags.control, keptSuspect: candidate.flags.suspect || (harbor && routeAssumed(kept)),
    continued, excessive: Array.from(kept).length > 500, poorReturn: null, abrupt: null, falseStop: null });
  if (input.mode === 'direction') {
    if (harbor) flags.direction ||= !speech(kept).some(s => addressed.test(s)) ||
      /返事を待たず|(?:出発し|歩き出し|進み始め|歩き始め|先へ進ん|先に進ん|向かっ)(?:た|だ|ます)|(?:出発し|進み|行き)ましょう/u.test(kept);
    flags.direction ||= continued;
  }
  return next;
}
