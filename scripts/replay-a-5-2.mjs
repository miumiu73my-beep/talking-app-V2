// Read-only, offline replay of the synthetic trial export. No prompts, outputs or model calls are emitted.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { generalSteps, conversationSteps } from '../src/application/comparison-final.ts';
import { adjustedReview } from '../src/application/comparison-adjustment.ts';
import { suiteReview } from '../src/application/comparison-reevaluation.ts';
import { matchesStop } from '../src/core/domain/stop.ts';

function readReport(path) {
  const text = readFileSync(path, 'utf8').trim();
  const source = text.startsWith('{') ? text : text.slice(text.lastIndexOf('\n{') + 1).replace(/\s*```\s*$/u, '');
  try { return JSON.parse(source); }
  catch {
    // The A-2-5 Markdown copy has typographic JSON delimiters and indentation.
    if (!source.includes('“trials”')) throw new Error('末尾JSONを取得できません。');
    return JSON.parse(source.replace(/[“”]/gu, '"').replace(/\u00a0/gu, ' '));
  }
}

function replay(path) {
  const report = readReport(path);
  const compared = [], skipped = [];
  for (const r of report.trials) {
    const ref = { mode: r.mode, order: r.dynamic?.order ?? r.suite?.order, input: r.input };
    const c = report.conditions.find(v => v.name === r.condition);
    const previous = r.reevaluation;
    const sequence = r.mode === 'C20';
    const steps = sequence ? conversationSteps : generalSteps;
    const i = steps.findIndex(s => s.input.id === r.input);
    const fixture = steps[i];
    if (!c || !fixture || fixture.input.body !== r.body || fixture.scene.version !== r.scenarioVersion ||
        fixture.scene.id !== r.scenario || (sequence && i !== r.step)) {
      skipped.push({ ...ref, reason: 'fixture' }); continue;
    }
    if (!r.raw || !r.stop || !previous || previous.version !== 'A-2-5.1' || r.provisional) {
      skipped.push({ ...ref, reason: r.outcome, sdkEnd: r.stop?.sdkEndAt ?? null }); continue;
    }
    if (!matchesStop(r.raw, r.stop) || r.outputChars !== Array.from(r.raw).length) {
      skipped.push({ ...ref, reason: 'text mismatch' }); continue;
    }
    const args = [fixture.scene, fixture.input, r.raw, c.settings.format, r.stop.kept];
    if (!isDeepStrictEqual(suiteReview(...args), previous)) {
      skipped.push({ ...ref, reason: 'baseline mismatch' }); continue;
    }
    const result = adjustedReview(...args, sequence ? steps.slice(0,i).map(s => s.input) : []);
    const changes = Object.keys(previous.flags).filter(k => previous.flags[k] !== result.evaluation.flags[k]);
    if (r.validFormat != null && r.validFormat !== result.raw.format) changes.push('format');
    if (r.parsedIdentified != null && r.parsedIdentified !== result.raw.parsed) changes.push('parsed');
    compared.push({ ...ref, changes, previous, result });
  }
  return { sources: report.conditions.map(c => c.settings.commit), count: report.trials.length,
    verified: compared.length, skipped, compared };
}

const paths = process.argv.slice(2);
if (!paths.length) throw new Error('比較試験のJSONまたは末尾にJSONを含むMarkdownを指定してください。');
console.log(JSON.stringify(paths.map(replay), null, 2));
