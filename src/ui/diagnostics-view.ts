import type { DiagnosticSession } from '../application/diagnostic-session.ts';

export function renderDiagnostics(session: DiagnosticSession, compare: () => void): HTMLElement {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = '診断';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const details = document.createElement('p');
  const local = document.createElement('input');
  local.type = 'checkbox';
  const localLabel = document.createElement('label');
  localLabel.append(local, ' Layla本体でローカルモデルを選択しました');
  const preset = document.createElement('select');
  preset.setAttribute('aria-label', '診断入力');
  preset.add(new Option('桜を描写', 'flower'));
  preset.add(new Option('雨を描写', 'rain'));
  const controls = document.createElement('div');
  controls.className = 'actions';
  const run = button('診断生成');
  const stop = button('停止要求');
  const restart = button('Laylaの完全再起動を確認');
  const retry = button('保存先を再確認');
  const flush = button('保存を再試行');
  const txt = button('TXT出力');
  const json = button('JSON出力');
  const clear = button('診断ログを消去');
  const metrics = document.createElement('dl');
  const note = document.createElement('p');
  note.textContent = '全体集計には診断生成も含みます。条件別は通常チャットの完了分です。推定トークン数は本文のUTF-8バイト数を4で割った目安です。共通部分は送信テキストの比較です。';
  const exportArea = document.createElement('textarea');
  exportArea.hidden = true;
  exportArea.readOnly = true;
  exportArea.setAttribute('aria-label', '診断の出力内容');
  controls.append(preset, run, stop, restart, retry, flush, txt, json, clear);
  const comparison = button('比較試験');
  comparison.onclick = compare;
  section.append(heading, comparison, status, details, localLabel, controls, metrics, note, exportArea);
  let busy = false;
  let generating = false;

  const refresh = () => {
    const { connection, storage, blocked, rows, summary, comparisons, comparisonReload, comparisonRetry } = session.state();
    const connected = connection === 'layla-bridge';
    const storageLabels = { unloaded: '未確認', saved: '読込済み', dirty: '未保存', saving: '保存中', failed: '保存失敗' };
    details.textContent = (connected ? 'Laylaブリッジ検出' : 'Layla未接続') + ' / SQLite ' + storageLabels[storage];
    local.disabled = busy || !connected;
    run.disabled = busy || !connected || storage !== 'saved' || blocked || !local.checked;
    stop.disabled = !generating;
    restart.hidden = !blocked || comparisonReload || comparisonRetry;
    restart.disabled = busy || !connected || storage === 'unloaded';
    retry.hidden = !connected || (storage !== 'unloaded' && !comparisonReload);
    retry.disabled = busy;
    flush.hidden = !connected || (storage !== 'failed' && !comparisonRetry);
    flush.disabled = busy;
    txt.disabled = busy;
    json.disabled = busy;
    clear.disabled = busy || rows.length === 0;
    const last = [...rows].reverse().find(row => row.kind === 'generation');
    const number = (value: number | null | undefined, unit = '') =>
      value === null || value === undefined ? '未取得' : new Intl.NumberFormat('ja', { maximumFractionDigits: 1 }).format(value) + unit;
    const pairs = [
      ['完了 / 停止 / タイムアウト / エラー', [summary.completed, summary.stopped, summary.timeouts, summary.errors].join(' / ')],
      ['TTFT中央値', number(summary.medianTtftMs, ' ms')],
      ['保存時間中央値', number(summary.medianSaveMs, ' ms')],
      ['保存エラー', number(summary.storageFailures)],
    ];
    if (last) pairs.push(
      ['直近のTTFT', number(last.ttftMs, ' ms')],
      ['直近の初回SDKイベント', number(last.firstEventMs, ' ms')],
      ['直近の生成時間', number(last.totalMs, ' ms')],
      ['直近の入出力文字数', number(last.inputChars) + ' / ' + number(last.outputChars)],
      ['推定入力トークン数', number(last.estimatedInputTokens)],
      ['実測の入出力トークン数', number(last.exactInputTokens) + ' / ' + number(last.exactOutputTokens)],
      ['生成速度', number(last.charsPerSecond, ' 文字/秒') + ' / ' + number(last.tokensPerSecond, ' トークン/秒')],
      ['直前と共通する文字数', number(last.commonPrefixChars)],
    );
    const percent = (value: number | null) => value === null ? '対象なし' : number(value * 100, '%');
    for (const group of comparisons) {
      const condition = group.condition.replace('natural', '自然文').replace('number', '番号').replace('name', '日本語').replace('baseline', '旧指示')
        .replace('fast', '高速').replace('standard', '標準').replace('quality', '品質').replace('custom', 'カスタム');
      pairs.push([condition + '（完了' + group.count + '件）',
        '中央値 TTFT ' + number(group.medianTtftMs, ' ms') + ' ／ 総時間 ' + number(group.medianTotalMs, ' ms') +
        ' ／ ' + number(group.medianChars, '字') + '　話者識別 ' + percent(group.speakerRate) +
        ' ／ 形式遵守 ' + percent(group.formatRate) + ' ／ 操作権違反 ' + group.violations +
        ' ／ 代筆疑い ' + group.suspected + ' ／ 警告なし ' + percent(group.cleanRate)]);
    }
    metrics.replaceChildren(...pairs.flatMap(([name, value]) => {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = name ?? '';
      dd.textContent = value ?? '';
      return [dt, dd];
    }));
  };

  const perform = async (action: () => Promise<void>, failure: string) => {
    if (busy) return;
    busy = true;
    refresh();
    try { await session.exclusive(action); }
    catch { status.textContent = failure; }
    finally { busy = false; generating = false; refresh(); }
  };
  const open = () => void perform(async () => {
    await session.open();
    status.textContent = session.state().blocked ? '推論の終了を確認できません。Laylaを完全終了してから再起動してください。' : '';
  }, 'SQLiteを読み込めませんでした。Laylaで保存先を確認してください。');
  retry.onclick = open;
  flush.onclick = () => void perform(async () => {
    await session.retrySave();
    status.textContent = '保存を確認しました。';
  }, '保存を確認できませんでした。データ確認からバックアップを作成できます。');
  local.onchange = refresh;
  run.onclick = () => {
    generating = true;
    void perform(async () => {
      status.textContent = '診断生成を準備しています…';
      const result = await session.run(preset.value === 'rain' ? 'rain' : 'flower', local.checked);
      if (session.state().blocked) status.textContent = '推論終了は未確認です。Laylaを完全終了してから再起動してください。';
      else status.textContent = result === 'completed' ? '診断生成を完了しました。' : '診断生成が終了しました。';
    }, '生成または候補の保存に失敗しました。SQLiteとローカルモデルの状態を確認してください。');
  };
  stop.onclick = () => {
    session.stop();
    stop.disabled = true;
    status.textContent = '停止を要求しました。';
  };
  restart.onclick = () => {
    if (!window.confirm('Laylaを完全に終了し、再起動しましたか？')) return;
    void perform(async () => {
      await session.hostRestarted();
      local.checked = false;
      status.textContent = '利用者による再起動確認を記録しました。';
    }, '再起動確認を保存できませんでした。');
  };
  const saveReport = (format: 'txt' | 'json') => void perform(async () => {
    const file = session.file(format);
    exportArea.value = file.content;
    exportArea.hidden = false;
    if (session.state().hostExport) {
      await session.share(file);
      status.textContent = 'Laylaに共有を依頼しました。保存先でファイルを確認してください。';
    } else {
      const url = URL.createObjectURL(new Blob([file.content], { type: file.mime + ';charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      section.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = '出力を用意しました。';
    }
  }, '共有できませんでした。出力欄からコピーできます。');
  txt.onclick = () => saveReport('txt');
  json.onclick = () => saveReport('json');
  clear.onclick = () => {
    session.clear();
    exportArea.value = '';
    exportArea.hidden = true;
    status.textContent = '';
    refresh();
  };
  session.onChange(refresh);
  refresh();
  open();
  return section;
}

function button(label: string): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  return control;
}
