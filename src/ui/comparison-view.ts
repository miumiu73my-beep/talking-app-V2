import { harborPanel } from './harbor-panel.ts';
import type { HarborTrial } from '../application/harbor-trial.ts';
import { isFinalTrial } from '../application/comparison-final.ts';
import { isQuantizationTrial, isModelTrial, modelFiles, thinkingLabels } from '../application/comparison-model.ts';
import { conditions } from '../application/comparison-plan.ts';
import { modelPanel } from './comparison-model.ts';
import type { SamplerTrial } from '../application/comparison-sampler.ts';
import { isTemperatureTrial, isSamplerTrial, samplerTrialHost, isSampler, samplerHost } from '../application/comparison-sampler.ts';
import { samplerPanel } from './comparison-sampler.ts';
import { isThoughtTrial } from '../application/comparison-thought.ts';
import type { ThoughtPolicy } from '../core/domain/thought-policy.ts';
import { isSuite } from '../application/comparison-plan.ts';
import type { SuiteTrial } from '../application/comparison-plan.ts';
import { temperaturePanel, rangePanel, thoughtPanel, suitePanel, formatPanel, inputPanel, promptPanel, revisionPanel, stopPanel } from './comparison-formats.ts';
import { counts, modes, formats, isFiveTrial } from '../application/comparison-runner.ts';
import type { Batch, ComparisonRunner, Mode, FiveTrial, TrialFormat, TrialResult } from '../application/comparison-runner.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label } from './character-dom.ts';
import { inputNames as inputs } from '../application/comparison-report.ts';
import { assessmentText, conditionText, trialText } from '../application/comparison-export.ts';
import { analysis, registration, reviewForm } from './comparison-analysis.ts';
import './comparison.css';

const states = { ready: '作成済み', paused: '中断中', completed: '完了', ended: '終了' };
const outcomes = { completed: '応答完了', failed: '生成失敗', stopped: '停止', interrupted: '異常終了',
  timeout: '時間切れ', budget: '文脈予算超過' };
const issues: Record<string, string> = { control: '操作権違反', suspect: '代筆の疑い', pace: '進行の警告',
  missingReply: '直前の候補なし・未送信', format: '形式違反', speaker: '話者不明', kind: '種類不一致', incomplete: '未完了' };

function trialName(row: Batch) {
  return modes[row.mode] + '・' + (row.settings.format === 'natural' ? formats.natural : formats.number);
}

function verdict(result: TrialResult) {
  return [outcomes[result.outcome], ...((result.dynamic ?? result.privacy ?? result.suite)?.unquotedLines.length ? ['括弧なし台詞の疑い'] : []), ...(result.speakerAnalysis?.recoveredLines.length ? ['原文の書式ずれ・話者復元'] : []), ...result.issues.map(issue => issues[issue] ?? issue)].join(' ／ ');
}

export function renderComparison(session: DiagnosticSession, runner: ComparisonRunner | undefined, back: () => void, trial?: HarborTrial) {
  const runs = session.comparisons;
  const catalog = session.comparisonScenarios();
  const node = element('section', undefined, 'comparison character-workspace');
  const header = element('div', undefined, 'character-heading');
  const leave = action('診断に戻る', back);
  header.append(element('h2', '比較試験'), leave);
  const layout = element('div', undefined, 'comparison-layout');
  const setup = element('div', undefined, 'character-editor');
  const mode = element('select');
  for (const key of ['quick', 'standard', 'detailed', 'single'] as const) mode.add(new Option(modes[key] + '（' + counts[key] + '回）', key));
  const format = element('select');
  for (const key of ['number', 'natural'] as const) format.add(new Option(formats[key], key));
  const scenario = element('select');
  for (const item of catalog) scenario.add(new Option(item.snapshot.scenario.name, item.id));
  const revision = element('select');
  revision.add(new Option('v2　他の場面と統一（推奨）', '2'));
  revision.add(new Option('v1　三人称・現在・ゆっくり', '1'));
  const versionField = label('港の朝の版', revision);
  const input = element('select');
  const sample = element('p', undefined, 'character-muted');
  const expected = element('p');
  const form = registration(changeSetup);
  const provisional = action('A-2の暫定設定を記録欄に入力', () => {
    form.restore(samplerHost('B'));
    form.node.open = true;
    changeSetup();
    notice.textContent = 'DRY multiplier 0・動的温度幅 0.5。Layla本体は変更されません。設定を照合してください。';
  });
  const create = action('テストルームを作成', () => void perform(async () => {
    if (!runs || !runner) return;
    const host = await runner.register(form.read());
    selected = await runs.prepare(mode.value as Mode, scenario.value, input.value, host, revision.value === '1' ? 1 : 2, format.value as TrialFormat);
    consent.checked = false;
    notice.textContent = '作成しました。開始するまで生成されません。';
  }), 'character-primary');
  setup.append(element('h3', '新しい試験'), label('試験モード', mode), label('比較する生成形式', format), label('シナリオ', scenario),
    versionField, label('固定入力例', input), sample, provisional, form.node, expected, create);
  const panel = element('div', undefined, 'comparison-panel');
  const frozen = element('details');
  const values = element('p');
  frozen.append(element('summary', '保存した試験条件'), values);
  const history = element('select');
  const info = element('p', undefined, 'character-muted');
  const title = element('h3');
  const bar = element('progress');
  bar.setAttribute('aria-label', '保存済み件数');
  const current = element('p');
  current.setAttribute('role', 'status');
  const consent = element('input');
  consent.type = 'checkbox';
  const local = label('Laylaのローカルモデルと推論設定を保存した条件と照合しました（変更は自動検知できません）', consent);
  const notice = element('p', undefined, 'character-status');
  notice.setAttribute('role', 'status');
  const warning = element('p', undefined, 'character-status');
  warning.setAttribute('role', 'alert');
  const buttons = element('div', undefined, 'actions');
  const start = action('試験を開始', () => void play(), 'character-primary');
  const pause = action('中断', () => {
    runner?.pause();
    notice.textContent = '現在の処理を保存してから中断します。';
  });
  const stop = action('生成を停止', () => {
    runner?.stop();
    notice.textContent = '停止を要求しました。終了確認が必要になる場合があります。';
  });
  const end = action('試験を終了', () => {
    if (!window.confirm('残りの試行を取りやめ、この試験を終了しますか？ 保存済みの結果は残ります。')) return;
    void perform(async () => { await runs?.end(selected); consent.checked = false; });
  });
  buttons.append(start, pause, stop, end);
  const reuse = action('この条件を新しい試験にコピー', () => {
    const trial = runs?.trials().find(r => r.id === selected);
    if (!trial) return;
    form.restore(trial.host);
    format.value = trial.settings.format;
    form.node.open = true;
    changeSetup();
    form.node.scrollIntoView({ block: 'start' });
  });
  frozen.append(reuse);
  panel.append(label('試験履歴', history), title, bar, current, info, frozen, local, buttons, notice, warning);
  layout.append(setup, panel);
  const results = element('div', undefined, 'comparison-results');
  const reset = action('試験データを初期化', () => {
    if (!window.confirm('すべての試験ルームと試験履歴を削除しますか？ 通常データと内蔵シナリオは残ります。')) return;
    void perform(async () => {
      await runs?.reset();
      form.clear();
      selected = '';
      shown = '';
      consent.checked = false;
      notice.textContent = '試験データを初期化しました。';
    });
  });
  const focus = samplerPanel(key => void perform(async () => {
    if (!runs || !runner) return;
    consent.checked = false;
    const host = await runner.register(samplerHost(key));
    selected = await runs.prepare(key, '', '', host);
    await runConfirmed(runner);
  }), () => { consent.checked = false; start.disabled = true; });
  const prior = element('details');
  prior.append(element('summary', '旧サンプラー比較（A・B・C）'), focus.node);
  const contrast = formatPanel(key => void perform(async () => {
    if (!runs || !runner) return;
    consent.checked = false;
    const host = await runner.register(samplerHost('B'));
    selected = await runs.prepare('contrast', 'harbor', 'harbor-dialogue', host, 2, key);
    await runConfirmed(runner);
  }));
  const fixedTrial = (key: FiveTrial | SuiteTrial | ThoughtPolicy | SamplerTrial) => void perform(async () => {
    if (!runs || !runner) return;
    consent.checked = false;
    const host = await runner.register(isSamplerTrial(key) ? samplerTrialHost(key) : samplerHost('B'));
    selected = await runs.prepare(key, 'harbor', '', host);
    await runConfirmed(runner);
  });
  const models = modelPanel(mode => void perform(async () => {
    if (!runs || !runner) return;
    consent.checked = false;
    const prior = runs.trials().find(b => b.mode === mode && b.settings.commit === conditions.commit);
    selected = prior?.id ?? await runs.prepare(mode, '', '', await runner.register(samplerTrialHost(mode)));
    panel.scrollIntoView({ block: 'start' });
  }), kind => void perform(async () => {
    await runs?.recordModel(selected, kind);
    consent.checked = false;
    notice.textContent = '状態を記録しました。追加の生成はありません。';
  }));
  panel.insertBefore(models.box, local);
  const replay = action('A-5-1の保存結果を再評価（生成なし）', () => void perform(async () => {
    if (!runs) return;
    const count = await runs.replayFinal();
    notice.textContent = count + '件に A-5-2.1 の判定を追加しました。当初判定は保持しています。';
  }));
  models.node.insertBefore(replay, models.node.querySelector('details'));
  const temperature = temperaturePanel(fixedTrial);
  const priorTemperature = element('details');
  priorTemperature.append(element('summary', '旧試験 A-3-2 Temperature（T0は参考用）'), temperature.node);
  const range = rangePanel(fixedTrial);
  const priorRange = element('details');
  priorRange.append(element('summary', '旧試験 A-3-1 動的温度幅（S1は参考用）'), range.node);
  const privacy = thoughtPanel(fixedTrial);
  const suite = suitePanel(fixedTrial);
  const revisions = revisionPanel(fixedTrial);
  const prompts = promptPanel(fixedTrial);
  const methods = inputPanel(fixedTrial);
  const stops = stopPanel(fixedTrial);
  const priorPrompts = element('details');
  priorPrompts.append(element('summary', '過去のプロンプト比較（A-2-1.1・A-2-4.1）'), prompts.node);
  const priorMethods = element('details');
  priorMethods.append(element('summary', '過去の停止・入力方式比較'), stops.node, methods.node);
  const previousFormats = element('details');
  previousFormats.append(element('summary', '旧生成形式比較（番号・自然文）'), contrast.node);
  const report = element('div');
  const excerptPanel = harborPanel(session,trial,perform,'F-3');
  const comparisonPanel = harborPanel(session,trial,perform,'F-2 AB');
  const memoPanel = harborPanel(session,trial,perform,'F-2');
  const batchPanel = harborPanel(session,trial,perform,'F-1');
  const settingsPanel = harborPanel(session,trial,perform,'E-4');
  const dailyPanel = harborPanel(session,trial,perform,'D-4');
  const normalPanel = harborPanel(session,trial,perform);
  node.append(header, excerptPanel.node, comparisonPanel.node, memoPanel.node, batchPanel.node, settingsPanel.node, dailyPanel.node, normalPanel.node, element('p', '合成シナリオ専用。連続会話と心の声比較の2件目は履歴を引き継ぎます。失敗も記録します。', 'character-muted'),
    models.node, priorTemperature, priorRange, privacy.node, suite.node, revisions.node, priorPrompts, priorMethods, previousFormats, prior, layout, element('h3', '保存した応答'), results, report, reset);

  let busy = false;
  let selected = '';
  let shown = '';
  let restored = false;
  let openReview: number | undefined;
  function populate() {
    input.replaceChildren();
    const item = catalog.find(row => row.id === scenario.value);
    for (const row of item?.inputs ?? []) input.add(new Option(inputs[row.mode] + '　' + row.body, row.id));
    describe();
  }
  function describe() {
    const key = mode.value as Mode;
    const all = key === 'standard' || key === 'detailed';
    revision.disabled = busy;
    versionField.hidden = !all && scenario.value !== 'harbor';
    scenario.disabled = input.disabled = busy || all;
    const item = catalog.find(row => row.id === scenario.value);
    sample.textContent = all ? catalog.map(row => row.snapshot.scenario.name).join(' ／ ') :
      item?.inputs.find(row => row.id === input.value)?.body ?? '';
    expected.textContent = '予定 ' + counts[key] + ' 生成　' + (all ? '5場面 × 5入力 × ' + (key === 'standard' ? 1 : 5) + '回' :
      key === 'quick' ? '選んだ入力を3回' : '選んだ入力を1回');
  }

  function draw(live = false) {
    const batches = runs?.trials() ?? [];
    const batch = batches.find(row => row.id === selected) ?? batches[batches.length - 1];
    selected = batch?.id ?? '';
    const running = !!runner?.running;
    const { blocked, comparisonReload, comparisonRetry, storage } = session.state();
    const disabled = busy || !runner || !runs?.loaded || blocked || storage !== 'saved';
    excerptPanel.refresh(disabled,busy);
    comparisonPanel.refresh(disabled,busy);
    memoPanel.refresh(disabled,busy);
    batchPanel.refresh(disabled,busy);
    settingsPanel.refresh(disabled,busy);
    dailyPanel.refresh(disabled,busy);
    normalPanel.refresh(disabled,busy);
    const finished = !batch || batch.state === 'completed' || batch.state === 'ended';
    const done = batch?.results.length ?? 0;
    const total = batch?.steps.length ?? 0;
    title.textContent = batch ? trialName(batch) + '　' + done + ' / ' + total + ' 件保存済み' : '試験を作成してください';
    bar.max = total || 1;
    bar.value = done;
    const rooms = new Map<string, ReturnType<NonNullable<typeof runs>['read']>>();
    const stepName = (step: Batch['steps'][number]) => {
      if (!runs) return '';
      let room = rooms.get(step.roomId);
      if (!room) { room = runs.read(step.roomId); rooms.set(step.roomId, room); }
      const row = room.inputs.find(value => value.id === step.inputId);
      return room.data.rooms[0]?.name + ' v' + room.scenarioVersion + ' ／ ' + (row ? inputs[row.mode] + '「' + row.body + '」' : '') + ' ／ ' + step.repetition + '回目';
    };
    const next = batch?.steps[done];
    current.textContent = batch ? (running && next ? '実行中' : states[batch.state]) +
      (next && !finished ? '　' + (done + 1) + '件目　' + stepName(next) : '') : '';
    models.refresh(batches, selected, disabled);
    replay.disabled = disabled || !batches.some(b => isFinalTrial(b.mode) && b.mode !== 'F10' &&
      b.results.some(r => r.outcome === 'completed' && r.raw && r.stop && r.reevaluation && !r.dynamic?.final?.adjustment));
    temperature.refresh(batches, disabled, running ? selected : '');
    range.refresh(batches, disabled, running ? selected : '');
    privacy.refresh(batches, disabled, running ? selected : '');
    suite.refresh(batches, disabled, running ? selected : '');
    revisions.refresh(batches, disabled, running ? selected : '');
    prompts.refresh(batches, disabled, running ? selected : '');
    stops.refresh(batches, disabled, running ? selected : '');
    methods.refresh(batches, disabled, running ? selected : '');
    contrast.refresh(batches, disabled, running ? selected : '');
    focus.refresh(batches, disabled, running ? selected : '');
    if (live) return;
    if (!restored && batch) {
      const regular = [...batches].reverse().find(b => !isSamplerTrial(b.mode) && !isThoughtTrial(b.mode) && !isSuite(b.mode) && !isSampler(b.mode) && !isFiveTrial(b.mode) && b.mode !== 'contrast');
      if (regular) form.restore(regular.host);
      restored = true;
    }
    if (batch && !isSamplerTrial(batch.mode) && !isThoughtTrial(batch.mode) && !isSuite(batch.mode) && !isSampler(batch.mode) && !isFiveTrial(batch.mode) && batch.mode !== 'contrast' && runs && shown !== selected) {
      mode.value = batch.mode;
      format.value = batch.settings.format;
      const first = batch.steps[0];
      if (first) {
        scenario.value = runs.read(first.roomId).scenarioId;
        populate();
        input.value = first.inputId;
      }
    }
    shown = selected;
    history.replaceChildren();
    for (const row of [...batches].reverse()) {
      const first = row.steps[0];
      const name = row.mode === 'C20' ? '港の朝・連続20ターン' : isFiveTrial(row.mode) ? '港の朝 v2・5入力' : isSampler(row.mode) ? '重点4入力' : first && runs && row.steps.length < 5 ? runs.read(first.roomId).data.rooms[0]?.name : '全5場面';
      history.add(new Option(new Date(row.createdAt).toLocaleString('ja-JP') + '　' + trialName(row) +
        '・' + name + '　' + (running && row.id === selected ? '実行中' : states[row.state]), row.id));
    }
    history.value = selected;
    history.disabled = busy || !batch;
    format.disabled = form.controls.disabled = mode.disabled = busy;
    describe();
    provisional.disabled = busy;
    create.disabled = disabled;
    leave.disabled = busy;
    consent.disabled = disabled || finished;
    start.textContent = batch?.state === 'paused' ? '再開' : batch?.mode === 'single' ? '固定入力を送信' : '試験を開始';
    start.disabled = disabled || finished || !consent.checked;
    pause.disabled = stop.disabled = !running;
    end.disabled = disabled || finished;
    reset.disabled = disabled || !runs?.list().length;
    warning.textContent = !runner ? '試験の実行にはLaylaとの接続が必要です。' :
      comparisonRetry || comparisonReload || storage !== 'saved' ? '診断に戻り、保存または読み込みを再試行してください。' :
      blocked ? '推論終了が未確認です。Laylaを完全に再起動し、診断で再起動を確認してください。' : '';
    info.textContent = batch ? (batch.host.model ?? 'モデル未取得') + ' ／ ' + batch.settings.format + '・' +
      batch.settings.preset + ' ／ 文脈 ' + batch.settings.context + '。Layla本体の設定を変えずに続けてください。' : '';
    if (batch && isFiveTrial(batch.mode)) {
      info.textContent = '港の朝 v2 ／ プロンプト版 ' + batch.settings.promptVersion + ' ／ 停止処理版 ' + batch.settings.stopVersion + ' ／ 入力方式版 ' + batch.settings.inputVersion + ' ／ DRY multiplier 0 ／ 動的温度幅 0.5。' +
        (finished ? '条件別の比較と各応答の人手判定を確認できます。' : '再開時も本体の設定を照合してください。');
    }
    if (batch?.mode === 'contrast') {
      info.textContent = '港の朝 v2・台詞 ／ DRY multiplier 0 ／ 動的温度幅 0.5。' +
        (finished ? '両方式の結果は条件別の比較で確認できます。' : '再開時も本体の設定を照合してください。');
    }
    if (batch && isSampler(batch.mode)) {
      info.textContent = '記録条件 ' + batch.mode + '　DRY multiplier ' + batch.host.dryMultiplier +
        ' ／ 動的温度範囲 ' + batch.host.dynamicRange + '。' + (finished ? '次の条件と復元手順は画面上部にあります。' : info.textContent);
    }
    if (batch && isModelTrial(batch.mode)) {
      info.textContent = batch.mode + '　' + batch.host.model + ' ／ 9B・' + batch.host.quantization + '。実効テンプレート・Thinking・推論設定は未確認。' +
        (finished ? '保存した応答と状態を確認できます。' : '本体でこのファイルと共通設定を照合後、チェックして開始・再開します。');
      if (batch.results.length && batch.results[batch.results.length - 1]?.outcome !== 'completed')
        info.textContent += ' 生成が完了しませんでした。状態を記録し、安全に再開できるまで中断してください。';
    } else if (batch && isTemperatureTrial(batch.mode)) {
      info.textContent = 'Layla本体の動的温度幅 0 ／ Temperature ' + batch.host.temperature + '（手動照合・実効値未確認）。' +
        (finished ? '次の条件は画面上部から開始します。全試験後はTemperatureを0.82に戻し、動的温度幅は0のままにします。' :
          '開始・再開前に両方の値を確認してください。');
    } else if (batch && isSamplerTrial(batch.mode)) {
      info.textContent = 'Layla本体の動的温度幅 ' + batch.host.dynamicRange + '（手動照合・実効値未確認）。' +
        (finished ? '次の条件は画面上部から開始します。終了後は0.5に戻してください。' : '開始・再開前に値を確認してください。');
    }
    frozen.hidden = !batch;
    reuse.hidden = !!batch && (isSamplerTrial(batch.mode) || isThoughtTrial(batch.mode) || isSuite(batch.mode) || isSampler(batch.mode) || isFiveTrial(batch.mode));
    reuse.disabled = busy;
    const harbor = batch && runs?.list().find(r => r.scenarioId === 'harbor' &&
      batch.steps.some(step => step.roomId === r.roomId));
    values.textContent = batch ? (harbor ? '港の朝 v' + harbor.scenarioVersion + ' ／ ' : '') + conditionText(batch, isSamplerTrial(batch.mode) || isSampler(batch.mode) ? batch.mode : null) : '';
    report.replaceChildren();
    let summary;
    if (runs && batch && !busy) {
      try { summary = runs.report(); }
      catch { report.append(element('p', '内蔵データと照合できないため、集計・書き出しを停止しました。')); }
    }
    if (summary && runs) report.append(analysis(session, summary, disabled ? undefined : rating =>
      void perform(async () => { await runs.rate(rating); notice.textContent = '評価を記録しました。'; })));
    const selectedIndex = batches.findIndex(row => row.id === selected);
    const rows = summary?.trials.filter(r => r.batch === selectedIndex);
    results.replaceChildren();
    if (!disabled && runs && batch?.state === 'completed' && isFiveTrial(batch.mode) &&
        batch.results.some(r => r.outcome === 'completed' && r.stop && r.evaluation && !r.reevaluation)) {
      results.append(action('当初判定を残して再評価（A-2-4.1）', () => void perform(async () => {
        await runs.reevaluate(batch.id);
        notice.textContent = '再評価を別に保存しました。追加の生成はありません。';
      })));
    }
    const attempts = next && runs ? runs.read(next.roomId).data.generations : [];
    const pending = attempts[attempts.length - 1];
    if (pending && !batch?.results.some(row => row.generationId === pending.id)) {
      results.append(element('p', '進捗の確定前に保存された候補があります。', 'character-muted'),
        element('pre', pending.raw || '本文なし'));
    } else if (!done) results.append(element('p', 'まだ応答はありません。', 'character-muted'));
    batch?.results.forEach((row, i) => {
      const step = batch.steps[i];
      if (!step) return;
      const detail = element('details');
      detail.append(element('summary', (i + 1) + '. ' + verdict(row) + '　' + stepName(step)),
        element('strong', '受信原文'), element('pre', row.raw || '本文なし'));
      if (row.stop) {
        detail.append(element('strong', '採用候補'), element('pre', row.stop.kept || '本文なし'));
        if (row.stop.omitted) detail.append(element('strong', '省略部分'), element('pre', row.stop.omitted));
        if (row.stop.afterRequest) detail.append(element('strong', '要求後の受信'), element('pre', row.stop.afterRequest));
      }
      const metrics = rows?.[i];
      if (metrics) {
        detail.append(element('p', trialText(metrics), 'character-muted'), element('p', assessmentText(metrics)));
        if (metrics.human) detail.append(element('p', '人手判定を保存済み' +
          (metrics.originalDifferences.length ? ' ／ 当初の判定との差 ' + metrics.originalDifferences.length + '項目' : '')));
        if (runs && !disabled && (row.outcome === 'completed' || (row.dynamic?.final && row.stop?.requestedAt))) {
          detail.ontoggle = () => {
            if (!detail.open || detail.querySelector('fieldset')) return;
            detail.append(reviewForm(metrics, (human, repeated, model, lines) => void perform(async () => {
              await runs.review(batch.id, i, human, repeated, model, lines);
              openReview = i;
              notice.textContent = '人手判定を保存しました。';
            })));
          };
          if (openReview === i) { detail.open = true; openReview = undefined; }
        }
      }
      results.append(detail);
    });
  }
  async function perform(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    notice.textContent = '';
    draw();
    try { await session.exclusive(work); }
    catch (error) { notice.textContent = error instanceof Error ? error.message : '試験を中断しました。'; }
    finally { busy = false; draw(); }
  }
  async function play() {
    if (!runner || !consent.checked) return;
    const active = runner;
    await perform(() => runConfirmed(active));
  }
  async function runConfirmed(active: ComparisonRunner) {
    const key = runs?.trials().find(b => b.id === selected)?.mode;
    if (key && isSampler(key)) focus.confirmed(key);
    const check = key && isModelTrial(key) ? models.read(key) : undefined;
    const mismatch = key && (isQuantizationTrial(key) || isFinalTrial(key)) && check?.revision && runs?.trials().some(b =>
      b.settings.commit === conditions.commit && (isFinalTrial(key) ? isFinalTrial(b.mode) : isQuantizationTrial(b.mode)) &&
      b.modelLog?.some(e => e.check?.revision && e.check.revision !== check.revision));
    if (check && key && isModelTrial(key) && !window.confirm(key + '　' + modelFiles[key] +
        ' ／ Thinking ' + thinkingLabels[check.thinking] +
        (mismatch ? '。記録済みのリビジョンと異なります。可能ならキャンセルして同一版を選んでください' : '') +
        '。' + (isFinalTrial(key) ? modes[key] + '（計' + counts[key] + '件）。' : '') + 'Laylaでこのモデルの読込と共通設定を確認しましたか？ 残りの試行を実行します。')) {
      consent.checked = false;
      return;
    }
    const task = active.play(selected, true, () => draw(true), check);
    consent.checked = false;
    draw();
    panel.scrollIntoView({ block: 'start' });
    await task;
    notice.textContent = '';
  }
  function changeSetup() {
    consent.checked = false;
    start.disabled = true;
    notice.textContent = '変更した条件で試すには、新しいテストルームを作成してください。';
    describe();
  }
  scenario.onchange = () => { populate(); changeSetup(); };
  format.onchange = revision.onchange = mode.onchange = changeSetup;
  input.onchange = changeSetup;
  history.onchange = () => { selected = history.value; consent.checked = false; notice.textContent = ''; draw(); };
  consent.onchange = () => draw();
  session.onChange(() => { if (!node.hidden && !busy) draw(); });
  populate();
  return { node, refresh: () => { consent.checked = false; notice.textContent = ''; draw(); },
    leave: () => { if (busy) notice.textContent = '中断してから移動してください。'; return !busy; } };
}
