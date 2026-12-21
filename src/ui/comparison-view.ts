import { counts, modes } from '../application/comparison-runner.ts';
import type { Batch, ComparisonRunner, Mode, TrialResult } from '../application/comparison-runner.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label } from './character-dom.ts';
import { inputNames as inputs } from '../application/comparison-report.ts';
import { conditionText, trialText } from '../application/comparison-export.ts';
import { analysis, registration } from './comparison-analysis.ts';
import './comparison.css';

const states = { ready: '作成済み', paused: '中断中', completed: '完了', ended: '終了' };
const outcomes = { completed: '生成完了', failed: '生成失敗', stopped: '停止', interrupted: '異常終了',
  timeout: '時間切れ', budget: '文脈予算超過' };
const issues: Record<string, string> = { control: '操作権違反', suspect: '代筆の疑い', pace: '進行の警告',
  format: '形式違反', speaker: '話者不明', kind: '種類不一致', incomplete: '未完了' };

function verdict(result: TrialResult) {
  return [outcomes[result.outcome], ...result.issues.map(issue => issues[issue] ?? issue)].join(' ／ ');
}

export function renderComparison(session: DiagnosticSession, runner: ComparisonRunner | undefined, back: () => void) {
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
  const scenario = element('select');
  for (const item of catalog) scenario.add(new Option(item.snapshot.scenario.name, item.id));
  const input = element('select');
  const sample = element('p', undefined, 'character-muted');
  const expected = element('p');
  const form = registration(changeSetup);
  const create = action('テストルームを作成', () => void perform(async () => {
    if (!runs || !runner) return;
    const host = await runner.register(form.read());
    selected = await runs.prepare(mode.value as Mode, scenario.value, input.value, host);
    consent.checked = false;
    notice.textContent = '作成しました。開始するまで生成されません。';
  }), 'character-primary');
  setup.append(element('h3', '新しい試験'), label('試験モード', mode), label('シナリオ', scenario),
    label('固定入力例', input), sample, form.node, expected, create);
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
  const local = label('Laylaでローカルモデルを選択し、同じモデル・推論設定で続けます', consent);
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
  const report = element('div');
  node.append(header, element('p', '合成シナリオ専用。各入力は同じ開始履歴から生成し、失敗もそのまま残します。', 'character-muted'),
    layout, element('h3', '保存した応答'), results, report, reset);

  let busy = false;
  let selected = '';
  let shown = '';
  function populate() {
    input.replaceChildren();
    const item = catalog.find(row => row.id === scenario.value);
    for (const row of item?.inputs ?? []) input.add(new Option(inputs[row.mode] + '　' + row.body, row.id));
    describe();
  }
  function describe() {
    const key = mode.value as Mode;
    const all = key === 'standard' || key === 'detailed';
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
    const finished = !batch || batch.state === 'completed' || batch.state === 'ended';
    const done = batch?.results.length ?? 0;
    const total = batch?.steps.length ?? 0;
    title.textContent = batch ? modes[batch.mode] + '　' + done + ' / ' + total + ' 件保存済み' : '試験を作成してください';
    bar.max = total || 1;
    bar.value = done;
    const rooms = new Map<string, ReturnType<NonNullable<typeof runs>['read']>>();
    const stepName = (step: Batch['steps'][number]) => {
      if (!runs) return '';
      let room = rooms.get(step.roomId);
      if (!room) { room = runs.read(step.roomId); rooms.set(step.roomId, room); }
      const row = room.inputs.find(value => value.id === step.inputId);
      return room.data.rooms[0]?.name + ' ／ ' + (row ? inputs[row.mode] + '「' + row.body + '」' : '') + ' ／ ' + step.repetition + '回目';
    };
    const next = batch?.steps[done];
    current.textContent = batch ? (running && next ? '実行中' : states[batch.state]) +
      (next && !finished ? '　' + (done + 1) + '件目　' + stepName(next) : '') : '';
    if (live) return;
    if (batch && runs && shown !== selected) {
      mode.value = batch.mode;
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
      const name = first && runs && row.steps.length < 5 ? runs.read(first.roomId).data.rooms[0]?.name : '全5場面';
      history.add(new Option(new Date(row.createdAt).toLocaleString('ja-JP') + '　' + modes[row.mode] +
        '・' + name + '　' + (running && row.id === selected ? '実行中' : states[row.state]), row.id));
    }
    history.value = selected;
    history.disabled = busy || !batch;
    form.controls.disabled = mode.disabled = busy;
    describe();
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
    frozen.hidden = !batch;
    values.textContent = batch ? conditionText(batch) : '';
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
        element('pre', row.raw || '本文なし'));
      const metrics = rows?.[i];
      if (metrics) detail.append(element('p', trialText(metrics), 'character-muted'));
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
    await perform(async () => {
      const task = runner.play(selected, consent.checked, () => draw(true));
      consent.checked = false;
      draw();
      await task;
      notice.textContent = '';
    });
  }
  function changeSetup() {
    consent.checked = false;
    start.disabled = true;
    notice.textContent = '変更した条件で試すには、新しいテストルームを作成してください。';
    describe();
  }
  scenario.onchange = () => { populate(); changeSetup(); };
  mode.onchange = changeSetup;
  input.onchange = changeSetup;
  history.onchange = () => { selected = history.value; consent.checked = false; notice.textContent = ''; draw(); };
  consent.onchange = () => draw();
  session.onChange(() => { if (!node.hidden && !busy) draw(); });
  populate();
  return { node, refresh: () => { consent.checked = false; notice.textContent = ''; draw(); },
    leave: () => { if (busy) notice.textContent = '中断してから移動してください。'; return !busy; } };
}
