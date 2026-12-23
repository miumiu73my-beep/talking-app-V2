import { thoughtTrials } from '../application/comparison-thought.ts';
import { suiteTrials, conditions } from '../application/comparison-plan.ts';
import type { SuiteTrial } from '../application/comparison-plan.ts';
import { formats, inputTrials, stopTrials, promptTrials, revisionTrials } from '../application/comparison-runner.ts';
import type { Batch, InputTrial, PromptTrial, StopTrial, TrialFormat } from '../application/comparison-runner.ts';
import { isRangeTrial, isTemperatureTrial, temperatureTrials, rangeTrials, samplerTrialHost, samplerHost } from '../application/comparison-sampler.ts';
import { fields } from '../application/comparison-record.ts';
import { keys } from '../application/comparison-export.ts';
import { action, element } from './character-dom.ts';

export function temperaturePanel(start: (mode: keyof typeof temperatureTrials) => void) {
  return pairedPanel(temperatureTrials, 20, 'Temperatureの比較 A-3-2',
    'A-3-1と同じ公開10入力を固定開始履歴から2周。S1の履歴は参考用に残し、T0とT1は各20件を新規生成します。自然文 A-2-4.1・入力 A-2-2.1・停止 A-2-3.1・P2・speaker-2・評価 A-2-5.1・standard。',
    (b, key) => b.mode === key && b.settings.commit === conditions.commit, start, true, 'temperature');
}

export function rangePanel(start: (mode: keyof typeof rangeTrials) => void) {
  return pairedPanel(rangeTrials, 20, '動的温度幅の比較 A-3-1',
    '全5場面 × 公開入力2種類 × 2周。毎回同じ開始履歴で、自然文 A-2-4.1・入力 A-2-2.1・停止 A-2-3.1・P2・speaker-2・評価 A-2-5.1・standard を使用します。',
    (b, key) => b.mode === key && b.settings.commit === conditions.commit, start, true, 'dynamicRange');
}

export function thoughtPanel(start: (mode: keyof typeof thoughtTrials) => void) {
  return pairedPanel(thoughtTrials, 10, '心の声の送信比較 A-2-6',
    '全5場面で心の声の直後と次の公開入力を各1回。自然文 A-2-4.1 共通。P2は心の声の代わりに固定の進行指示を送ります。',
    (b, key) => b.mode === key && b.settings.commit === conditions.commit, start, true);
}

export function suitePanel(start: (mode: SuiteTrial) => void) {
  return pairedPanel(suiteTrials, 25, '総合比較 A-2-5　全5場面 × 5入力',
    '各条件25件、最大75件。Aは番号方式、B・Cは自然文、入力 A-2-2.1、停止 A-2-3.1。開始順は自由です。実行順を保存します。',
    (b, key) => b.mode === key && b.settings.commit === conditions.commit, start, true);
}

export function formatPanel(start: (format: TrialFormat) => void) {
  return pairedPanel(formats, 3, '生成形式を比較　港の朝 v2・台詞', '同じ入力から各3回、計6生成。',
    (b, key) => b.mode === 'contrast' && b.settings.format === key, start);
}

export function revisionPanel(start: (mode: PromptTrial) => void) {
  return pairedPanel<keyof typeof revisionTrials>(revisionTrials, 5, 'プロンプトの修正を比較　港の朝 v2・自然文',
    '台詞・行動・心の声・進行指示・自由入力を各1回、計10生成。入力 A-2-2.1、停止 A-2-3.1、standard、文脈長8192。原文の形式遵守と話者の復元は別に集計します。',
    (b, key) => b.mode === key, start);
}

export function promptPanel(start: (mode: PromptTrial) => void) {
  return pairedPanel<keyof typeof promptTrials>(promptTrials, 5, 'プロンプトを比較　港の朝 v2・自然文',
    '台詞・行動・心の声・進行指示・自由入力を各1回、計10生成。入力 A-2-2.1、停止 A-2-3.1、アプリ文脈長 8192 は共通です。',
    (b, key) => b.mode === key, start);
}

export function stopPanel(start: (mode: StopTrial) => void) {
  return pairedPanel(stopTrials, 5, '停止処理を比較　港の朝 v2・自然文',
    '入力 A-2-2.1、プロンプト A-2-1.1。共通の5入力を各1回、計10生成。返答待ち・誤停止と、停止要求後のSDK終了を確認してください。',
    (b, key) => b.mode === key, start);
}

export function inputPanel(start: (mode: InputTrial) => void) {
  return pairedPanel(inputTrials, 5, '入力方式を比較　港の朝 v2・自然文',
    '台詞・行動・心の声・進行指示・自由入力を各1回、計10生成。心の声を聞いたような返答や、指示を台詞として扱った箇所を確認してください。',
    (b, key) => b.mode === key, start);
}

function pairedPanel<K extends string>(choices: Record<K, string>, count: number, title: string, description: string,
  matches: (batch: Batch, key: K) => boolean, start: (key: K) => void, once = false, axis?: 'dynamicRange' | 'temperature') {
  const node = element('section', undefined, 'character-editor');
  const grid = element('div', undefined, 'sampler-grid');
  const temperature = axis === 'temperature';
  const host = temperature ? samplerTrialHost('T0') : samplerHost('B');
  const detail = element('details');
  detail.append(element('summary', '共通の記録条件を確認'),
    element('p', ['アプリ文脈長 8192', ...keys(fields).filter(k => host[k] !== null && k !== axis)
      .map(k => fields[k] + ' ' + host[k])].join(' ／ ')));
  const cards = keys(choices).map(format => {
    const item = element('div');
    const progress = element('p', undefined, 'character-muted');
    const button = action(choices[format] + 'で' + count + '回', () => {
      const confirmation = isTemperatureTrial(format)
        ? 'Layla本体で動的温度幅 0、' + choices[format] + '、ローカルモデルと共通条件を照合しましたか？ 実効値は未確認です。'
        : isRangeTrial(format)
        ? 'Layla本体で「' + choices[format] + '」の値とローカルモデル・共通条件を照合しましたか？ 実効値は取得できません。'
        : 'Layla本体でローカルモデルと共通条件（DRY multiplier 0、動的温度幅 0.5）を確認しましたか？';
      if (window.confirm(choices[format] + 'で' + count + '回生成します。' + confirmation)) start(format);
    }, 'character-primary');
    item.append(button, progress);
    grid.append(item);
    return { format, button, progress };
  });
  node.append(element('h3', title),
    element('p', description + (temperature
      ? 'Layla本体で動的温度幅を両条件とも0に固定し、TemperatureだけをT0は0.82、T1は0.65に変更します。再開時も照合し、終了後はTemperatureを0.82に戻してください。実効値は未確認です。'
      : axis === 'dynamicRange'
      ? 'Layla本体で動的温度幅だけを切り替えます。S0 → 0.5、S1 → 0。再開時も値を照合し、終了後は0.5に戻してください。アプリは自動変更できず、実効値は未確認です。'
      : 'Layla本体でDRY multiplierを0、動的温度幅を0.5にし、各条件で設定を変えずに試してください。アプリは本体の設定を変更しません。')),
    detail, grid, element('p', '中断した試験は履歴から再開できます。言語混入や代筆の疑いは原文も確認してください。', 'character-muted'));
  function refresh(batches: Batch[], disabled: boolean, active: string) {
    for (const { format, button, progress } of cards) {
      const last = batches.filter(b => matches(b, format)).pop();
      const pending = last && (last.state === 'ready' || last.state === 'paused');
      button.disabled = disabled || !!pending || (once && !!last);
      progress.textContent = last ? last.results.length + ' / ' + count + ' 件保存済み' +
        (pending ? last.id === active ? '（実行中）' : '（履歴から再開）' : last.state === 'ended' ? '（終了）' : '') : '未実行';
    }
  }
  return { node, refresh };
}
