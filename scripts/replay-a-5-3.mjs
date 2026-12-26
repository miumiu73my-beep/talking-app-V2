// Read only. Keep previous verdicts and human ratings in the original export.
import { readFileSync } from 'node:fs';
import { generalSteps, conversationSteps } from '../src/application/comparison-final.ts';
import { chatEvaluation } from '../src/application/chat-evaluation.ts';
import { matchesStop } from '../src/core/domain/stop.ts';
const report = JSON.parse(readFileSync(process.argv[2],'utf8'));
const results = [];
for (const trial of report.trials) {
  if (!['F10','C20','G1','G1D'].includes(trial.mode) || !trial.raw || !trial.stop) continue;
  const sequence = trial.mode === 'C20';
  const steps = sequence ? conversationSteps : generalSteps;
  const i = steps.findIndex(s => s.input.id === trial.input);
  const ref = steps[i];
  if (!ref || ref.scene.id !== trial.scenario || ref.input.body !== trial.body ||
      !matchesStop(trial.raw,trial.stop)) throw Error('入力・原文不一致 ' + trial.input);
  results.push({ mode:trial.mode, input:trial.input, ...chatEvaluation(ref.scene,ref.input,trial.raw,trial.stop.kept,
    sequence ? steps.slice(0,i).map(s => s.input) : []) });
}
const directions = results.filter(r => r.obeyed !== null);
console.log(JSON.stringify({ results, obeyed:directions.filter(r => r.obeyed).length, directions:directions.length,
  identified:results.filter(r => r.speakerAnalysis.parsedIdentified).length,
  speech:results.filter(r => r.speakerAnalysis.parsedIdentified !== null).length },null,2));
