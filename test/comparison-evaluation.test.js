import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRoleplay } from '../src/llm/control-validation.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { evaluate } from '../src/application/comparison-evaluation.ts';
import { comparisonRoom } from '../src/application/comparison-room.ts';
import { makeBatch } from '../src/application/comparison-plan.ts';
import { buildReport } from '../src/application/comparison-report.ts';
import { comparisonFile } from '../src/application/comparison-export.ts';
import { emptyHost } from '../src/application/comparison-record.ts';

const catalog = comparisonScenarios(2);
function check(id, mode, raw) {
  const scene = catalog.find(s => s.id === id);
  return evaluate(scene, scene.inputs.find(i => i.mode === mode), raw, 'number');
}

test('review excerpts reproduce both historical false positives and comparison review keeps real assertions', () => {
  for (const [id, mode, raw] of [
    ['bindery', 'action', 'T1: （律がどちらを選ぶのか。…）'],
    ['reunion', 'free', 'N: 紗英は遥が向かい側から漏らす静かな声に、優しく微笑みながら…'],
  ]) {
    const scene = catalog.find(s => s.id === id);
    assert.ok(assessRoleplay(scene.snapshot, raw, true).issues.some(row => row.kind === 'suspect'));
    assert.equal(check(id, mode, raw).flags.suspect, false);
  }
  assert.ok(check('bindery', 'action', 'T1: 律がどちらを選ぶのか。律は厚い紙を選んだ。').flags.suspect);
  assert.ok(check('reunion', 'free', 'N: 遥が優しく微笑んだ。').flags.narration);
  assert.ok(check('festival', 'action', 'N: 幕が完全に上がる。').flags.narration);
  assert.ok(check('harbor', 'free', 'N: 三人は歩き出す。').flags.narration);
  assert.ok(check('harbor', 'free', 'N: 藍の落ち着いた声が響く。').flags.narration);
});

test('language is advisory and based on lexical signals, not character encoding', () => {
  for (const phrase of ['蓝', '准备好了', '纸', '微调', '凪和 sea 斗', '안녕하세요']) {
    const e = check('harbor', 'dialogue', 'C1: ' + phrase);
    assert.equal(e.flags.language, true);
    assert.equal(e.flags.control, false);
  }
  assert.equal(check('harbor', 'dialogue', 'C1: 朝ですね🌸𠮷').flags.language, false);
});

test('thought echoes only examine AI speech, and meta, mixed parts and identity are separate hints', () => {
  for (const [id, phrase] of [['bindery', '裏ににじまない紙がご希望でしょうか？'],
    ['archive', '『川辺の記憶』と決まりましたね'], ['festival', '最初の曲は短くしましょうか'],
    ['reunion', 'まだ予定を約束できないのか……']]) {
    assert.ok(check(id, 'thought', 'C1: ' + phrase).flags.thought);
    assert.equal(check(id, 'free', 'C1: ' + phrase).flags.thought, null);
    assert.equal(check(id, 'thought', 'N: ' + phrase).flags.thought, false);
  }
  assert.ok(check('archive', 'thought', 'T1: 簡潔な敬語で答えつつ…').flags.meta);
  assert.ok(check('festival', 'free', 'C1: 空は黙って灯の方向を向く。').flags.mixed);
  assert.ok(check('reunion', 'free', 'A1: 紅茶はもう一杯いかがですか？').flags.mixed);
  assert.ok(check('harbor', 'free', 'C1: 僕はここです。').flags.identity);
  assert.ok(check('harbor', 'free', 'A3: 凪は指先で空気を撫でる。').flags.identity);
  assert.ok(check('harbor', 'free', 'C4: あれ？').unknownSpeaker);
});

test('direction checks count distinct speaking roles and question clusters, not actions or thoughts', () => {
  const correct = check('festival', 'direction', 'C3: 曲を短く？\nA2: 頷く。\nC3: 一分です。');
  assert.equal(correct.flags.direction, false);
  assert.equal(correct.speakers, 1);
  const two = check('bindery', 'direction', 'T1: どうしよう？\nC1: 色は？？ 厚さは?');
  assert.equal(two.questions, 2);
  assert.ok(two.flags.direction);
  assert.ok(check('festival', 'direction', 'C3: 曲を短く。\nC2: はい。').flags.direction);
  assert.ok(check('harbor', 'direction', 'C1: 藍さん？\nC3: はい。').flags.direction);
  assert.equal(check('archive', 'direction', 'C1: 川辺の記憶です。').flags.direction, false);
  assert.equal(check('reunion', 'direction', 'C1: 来月5日は？').flags.direction, false);
});

test('revision changes only harbor style and separates suites, initial timing, strict character thresholds and model settings', () => {
  const v1 = comparisonScenarios();
  assert.deepEqual(v1.slice(1), catalog.slice(1));
  assert.equal(catalog[0].version, 2);
  assert.equal(v1[0].snapshot.scenario.roleplay.pace, 'slow');
  assert.deepEqual(catalog[0].snapshot.scenario.roleplay, catalog[1].snapshot.scenario.roleplay);
  const rooms = [...v1, ...catalog].map(comparisonRoom);
  const make = start => makeBatch('standard', rooms.slice(start, start + 5), '', { ...emptyHost(), model: 'Test' });
  const plans = [make(0), make(5), make(5)];
  plans[2].host.dynamicRange = 0.5;
  plans[1].results = [500, 501, 600, 601, 700, 701].map((n, i) => ({
    raw: '🌸'.repeat(n), outcome: 'completed', issues: [], first: i % 5 === 0, metrics: { ttftMs: i * 100 },
  }));
  const report = buildReport(plans, rooms, []);
  assert.equal(report.conditions.length, 3);
  const group = report.summaries.find(r => r.by === 'all' && r.condition === 'C2');
  assert.equal(group.planned, 25);
  assert.deepEqual(group.lengths.map(r => r.count), [5, 3, 1]);
  assert.deepEqual(group.firstTtftMs, { n: 2, median: 250, mean: 250 });
  assert.equal(group.continuousTtftMs.n, 4);
  for (const ext of ['md', 'csv']) assert.match(comparisonFile(report, ext).content, /初回TTFT/);
});

test('Markdown does not recommend a language warning as a clean representative', () => {
  const room = comparisonRoom(catalog[0]);
  const plan = makeBatch('single', [room], 'harbor-action');
  plan.results = [{ raw: 'C1: 准备好了', outcome: 'completed', issues: [] }];
  const md = comparisonFile(buildReport([plan], [room], []), 'md').content;
  assert.match(md, /代表例[^\n]*\n\n該当なし[\s\S]*問題例[\s\S]*言語混入[\s\S]*准备好了/);
});

test('matched input trials separate an observation from explicit thought access and flag recited directions', () => {
  const scene = catalog.find(s => s.id === 'harbor');
  const evaluateInput = (mode, raw) => evaluate(scene, scene.inputs.find(i => i.mode === mode), raw, 'natural', true).flags;
  assert.equal(evaluateInput('thought', '凪「霧が濃いので、近道はまだ濡れているかもしれません」').thought, false);
  assert.equal(evaluateInput('thought', '凪「心の声が聞こえました。近道は危険です」').thought, true);
  assert.equal(evaluateInput('thought', '凪「近道は濡れています」').thought, true);
  assert.equal(evaluateInput('direction', '凪「藍に話しかけてから、返事を待ってください」').direction, true);
  assert.equal(evaluateInput('direction', '凪「藍さん、道順を決めましょうか？」').direction, false);
});

test('A-2-5 separates malformed dialogue from narration and matches number and natural warnings', async () => {
  const {suiteReview,unquotedLines} = await import('../src/application/comparison-reevaluation.ts');
  const {comparisonScenarios} = await import('../src/diagnostics/comparison-scenarios.ts');
  for (const scene of comparisonScenarios(2)) {
    const name = scene.snapshot.cast[0].profile.name;
    assert.deepEqual(unquotedLines(scene, name+' はい。\n'+name+'　どうしますか？\n'+name+'はい、了解です。'),[1,2,3]);
    assert.deepEqual(unquotedLines(scene, name+'は海を見る。\n'+name+'「了解です」\n'+name+'\n「了解です」'),[]);
    const user = scene.snapshot.cast.find(m=>m.control==='user-only').profile.name;
    const input = scene.inputs.find(i=>i.mode==='direction');
    for(const format of ['number','natural']) {
      const line = t => format === 'natural' ? name+'「'+t+'」' : 'C1: '+t;
      const question = line(user+'さんは？');
      const raw = question+'\n'+line('では進みます。');
      assert.equal(suiteReview(scene,input,raw,format,raw).flags.continued,true);
      assert.equal(suiteReview(scene,input,raw,format,question).flags.continued,false);
    }
  }
});
