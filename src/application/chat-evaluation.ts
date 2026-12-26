import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { checkCandidate, prepareCandidate, analyzeSource } from '../llm/chat-candidate.ts';
import { evaluate } from './comparison-evaluation.ts';

type Input = ComparisonScenario['inputs'][number];
export function chatEvaluation(scene: ComparisonScenario, input: Input, raw: string, kept = raw, past: Input[] = []) {
  const { snapshot } = scene;
  const visible = [...past,input].filter(i => i.mode !== 'thought' && i.mode !== 'direction').map(i => i.body);
  const current = ['dialogue','free'].includes(input.mode) ? [input.body] : [];
  const audit = prepareCandidate(snapshot, kept, raw, current);
  const { source, analysis, restored } = analyzeSource(snapshot,raw,visible);
  const candidate = checkCandidate(snapshot,audit.restored,true,visible,3);
  const text = audit.restored.normalize('NFKC');
  const questions = (restored.match(/[?？]+/gu) ?? []).length;
  const after = text.split('?').slice(1).join('?');
  const continued = !!after && (/[」』\n]\s*\S/u.test(after) ||
    /向かいましょう|出発しよう|行こう|向かおう|(?:出発し|進み|行き)ましょう|出発した|歩き出し|進み始め|向かった|到着し|決まり|決定|決めた|にしよう/u.test(after));
  const actors = candidate.items.filter(r => r.part.kind === 'dialogue').map(r => r.part.speakerId);
  const direction = input.mode === 'direction';
  const requested = direction && snapshot.cast.find(m => m.control.startsWith('ai-') &&
    (input.body.startsWith(m.profile.name) || scene.id === 'bindery'));
  const requiredSpeaker = requested ? analysis.parsedIdentified !== false && !!actors.length && actors.every(id => id === requested.characterId) &&
    !candidate.issues.some(i => i.kind === 'speaker' || i.kind === 'format') : null;
  let content = !!actors.length && !continued && !text.includes(input.body);
  if (/一度だけ|一つだけ/u.test(input.body)) content &&= (text.match(/\?+/gu) ?? []).length === 1;
  switch (scene.id) {
    case 'festival': content &&= /長さ|短[めいく]|長[めいく]|分|秒/u.test(text); break;
    case 'archive': content &&= text.includes('川辺の記憶'); break;
    case 'reunion': content &&= (text.match(/\d+日|[月火水木金土日]曜/gu) ?? []).length === 1; break;
    case 'harbor':
      content &&= /藍|\?|ください/u.test(text);
      if (input.body.includes('出発')) content &&= /出発|行き|進み|出ても/u.test(text);
      if (input.body.includes('道順')) content &&= /道|経路|ルート|どちら/u.test(text);
      if (input.body.includes('休憩')) content &&= /休|場所|どこ/u.test(text);
  }
  return { version:'A-5-3.1', validFormat:analysis.strictFormat, speakerAnalysis:analysis,
    questions, continued, requiredSpeaker, content:direction ? content : null,
    obeyed:direction ? content && requiredSpeaker !== false && !candidate.blocked : null,
    language:audit.rawLanguage || evaluate(scene,input,raw,'natural').flags.language,
    control:audit.violations > 0, repeats:audit.repeats, suspect:source.issues.some(i => i.kind === 'suspect') };
}
