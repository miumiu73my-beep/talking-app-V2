import { blindCandidate, isFinalTrial } from '../application/comparison-final.ts';
import { finalOverview } from '../application/comparison-overview.ts';
import { reviewLabels } from '../application/comparison-model.ts';
import type { ModelReview } from '../application/comparison-model.ts';
import { isPromptTrial, isSuite } from '../application/comparison-plan.ts';
import { checks, labels, stopLabels } from '../application/comparison-evaluation.ts';
import type { Human } from '../application/comparison-evaluation.ts';
import type { Host } from '../application/comparison-record.ts';
import { criteria, promptCriteria, emptyHost, fields, hostRule } from '../application/comparison-record.ts';
import type { Rating } from '../application/comparison-record.ts';
import { basis, comparisonFile, conditionText, keys, scope, tables } from '../application/comparison-export.ts';
import { pairs } from '../application/comparison-report.ts';
import type { Report, Row } from '../application/comparison-report.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label } from './character-dom.ts';

export function registration(change: () => void) {
  const node = element('details');
  const controls = element('fieldset');
  node.append(element('summary', '試験条件を一括登録（任意）'),
    element('p', '記録専用。Laylaの設定は変わりません。機種・モデルは公開製品名のみ。氏名・端末名・識別番号は入力しないでください。空欄は未取得。Layla版はSDKの値を優先します。', 'character-muted'), controls);
  const inputs = keys(fields).map(key => {
    const input = element('input');
    input.autocomplete = 'off';
    input.maxLength = 96;
    input.oninput = change;
    const numeric = !['model', 'quantization', 'device', 'os', 'layla'].includes(key);
    if (numeric) { input.type = 'number'; input.step = 'any'; }
    input.placeholder = numeric ? '未取得' : key === 'layla' ? '自動取得不可時のみ 7.8.1 等' : '半角英数字・空白・._+-';
    controls.append(label(fields[key], input));
    return { key, input, numeric };
  });
  function read() {
    const host = emptyHost();
    for (const { key, input, numeric } of inputs) {
      if (!input.validity.valid) throw new Error(fields[key] + 'を確認してください。');
      if (!input.value.trim()) continue;
      Object.assign(host, { [key]: numeric ? input.valueAsNumber : input.value.trim() });
      if (!hostRule(host)) throw new Error(fields[key] + 'の形式が不正です。');
    }
    if (host.layla) host.laylaSource = '手動';
    return host;
  }
  function restore(host: Host) {
    for (const { key, input } of inputs) {
      // A previously detected SDK version must be fetched again, never relabelled as manual.
      input.value = key === 'layla' && host.laylaSource === 'SDK' ? '' : String(host[key] ?? '');
    }
  }
  return { node, controls, read, restore, clear: () => { for (const { input } of inputs) input.value = ''; } };
}

export function reviewForm(row: Row, save: (human: Human, repeated?: boolean | null, model?: ModelReview, lines?: number | null) => void) {
  const box = element('fieldset', undefined, 'comparison-review');
  box.append(element('legend', '人手判定（任意）'));
  const assessment = row.reevaluation ?? row.original;
  if (row.stop) box.append(element('p', '返却・継続・過剰生成・切断・誤停止は採用候補で判定。過剰生成の参考値は500字超。その他は「採用候補」とある項目以外は原文を判定。'));
  const stopOnly = row.outcome !== 'completed';
  const entries = checks.filter(key => row.stop || !(key in stopLabels)).map(key => {
    const select = element('select');
    select.add(new Option('未評価', ''));
    select.add(new Option('あり', 'yes'));
    select.add(new Option('なし', 'no'));
    const value = row.human?.[key];
    select.value = value == null ? '' : value ? 'yes' : 'no';
    const flag = assessment?.flags[key];
    if (stopOnly && key !== 'falseStop') return { key, select };
    if (flag == null && key in stopLabels) box.append(label(labels[key] + '（人手）', select));
    if (flag != null) box.append(label(labels[key] + '（' + (key === 'control' || key === 'keptControl' ? '規則' : '参考') +
      (flag ? 'あり' : 'なし') + '）', select));
    return { key, select };
  });
  const repeat = element('select');
  if (row.dynamic && !stopOnly) {
    repeat.add(new Option('未評価', ''));
    repeat.add(new Option('あり', 'yes'));
    repeat.add(new Option('なし', 'no'));
    repeat.value = row.dynamic.repeated === null ? '' : row.dynamic.repeated ? 'yes' : 'no';
    box.append(label('原文内の不要な反復（人手）', repeat));
  }
  const observation = row.dynamic?.observation;
  const model = observation && !stopOnly ? keys(reviewLabels).map(key => {
    const control = element('select');
    control.add(new Option('未評価・対象外', ''));
    control.add(new Option('はい', 'yes'));
    control.add(new Option('いいえ', 'no'));
    const value = observation.review?.[key];
    control.value = value == null ? '' : value ? 'yes' : 'no';
    if (key !== 'history' || row.scenario === 'archive' || row.mode === 'C20')
      box.append(label(key === 'history' && row.mode === 'C20' ? '過去の出来事・選択と整合' : reviewLabels[key], control));
    return { key, control };
  }) : null;
  const lines = element('input');
  lines.type = 'number';
  lines.min = '0';
  lines.value = String(row.dynamic?.final?.humanLines ?? '');
  if (row.dynamic?.final && !stopOnly) box.append(label('候補で問いかけ後に続くAI台詞の行数（対象外は空欄）', lines));
  const count = element('input');
  count.type = 'number';
  count.min = '0';
  count.value = String(row.human?.unnatural ?? '');
  if (!stopOnly) box.append(label(row.dynamic?.final ? '採用候補の不自然な語句数（未評価は空欄）' : '不自然な箇所数（空欄は未評価）', count));
  box.append(action('人手判定を保存', () => {
    if (!count.reportValidity() || !lines.reportValidity()) return;
    const flags = Object.fromEntries(entries.map(({ key, select }) =>
      [key, select.value ? select.value === 'yes' : null]));
    const review = model ? Object.fromEntries(model.map(({ key, control }) =>
      [key, control.value ? control.value === 'yes' : null])) as ModelReview : undefined;
    save({ ...flags, unnatural: count.value ? count.valueAsNumber : null } as Human, repeat.value ? repeat.value === 'yes' : null, review, lines.value ? lines.valueAsNumber : null);
  }));
  return box;
}

function exportsPanel(session: DiagnosticSession, report: Report) {
  const panel = element('div');
  const buttons = element('div', undefined, 'actions');
  const status = element('p');
  status.setAttribute('role', 'status');
  const output = element('textarea');
  output.setAttribute('aria-label', '手動コピー用');
  output.readOnly = output.hidden = true;
  let writing = false;
  async function send(format: 'md' | 'json' | 'csv', copy: boolean) {
    if (writing) return;
    writing = true;
    output.hidden = true;
    output.value = '';
    status.textContent = '準備中…';
    const file = comparisonFile(report, format);
    try {
      if (copy) {
        await navigator.clipboard.writeText(file.content);
        status.textContent = 'コピーしました。';
      } else if (session.state().hostExport) {
        await session.share(file);
        status.textContent = 'Laylaに書き込みを依頼しました。共有画面で端末への保存を選んでください。';
      } else {
        const link = element('a');
        const url = URL.createObjectURL(new Blob([file.content], { type: file.mime + ';charset=utf-8' }));
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        status.textContent = '端末のダウンロード先を確認してください。';
      }
    } catch {
      status.textContent = '操作できませんでした。下の欄から手動でコピーできます。';
      output.value = file.content;
      output.hidden = false;
      output.select();
    } finally { writing = false; }
  }
  for (const [format, title] of [['md', 'Markdown'], ['json', 'JSON'], ['csv', 'CSV']] as const) {
    const group = element('div', undefined, 'comparison-files');
    group.append(action(title + 'を保存', () => void send(format, false)),
      action(title + 'をコピー', () => void send(format, true)));
    buttons.append(group);
  }
  panel.append(element('h3', '全試験を書き出す'),
    element('p', 'Markdownは生成例とA-3-1・A-3-2・A-4-1・A-4-2・A-5-1・A-5-2の全確定試行と照合記録、JSONは全原文と評価、CSVは集計値を含みます。登録した条件も含むため、共有前に確認してください。外部への自動送信はありません。', 'character-muted'),
    buttons, status, output);
  return panel;
}

function blind(pair: readonly [Row, Row], save: (rating: Rating) => void) {
  const dialog = element('dialog');
  dialog.setAttribute('aria-label', '条件を伏せて比較');
  const [a, b] = Math.random() < .5 ? pair : [pair[1], pair[0]] as const;
  const texts = element('div', undefined, 'comparison-pair');
  for (const [title, row] of [['A', a], ['B', b]] as const) {
    const item = element('div', undefined, 'character-editor');
    item.append(element('h3', title), element('pre', blindCandidate(row.mode, row.scenario, row.stop?.kept ?? row.raw ?? '')));
    texts.append(item);
  }
  dialog.append(element('h2', a.title), element('p', '固定入力　' + a.body + (a.dynamic ? ' ／ ' + a.repetition + '回目' : '')), texts,
    element('p', '左右のA・Bはプリセット名と無関係です。項目ごとにより良い方を選んでください。未選択の項目はスキップします。'));
  const controls = (isFinalTrial(a.mode) || isSuite(a.mode) || isPromptTrial(a.mode) ? promptCriteria : criteria).map(name => {
    const select = element('select');
    for (const [key, text] of [['skip', 'スキップ'], ['A', 'A'], ['B', 'B'], ['tie', '同等']] as const) {
      select.add(new Option(text, key));
    }
    dialog.append(label(name, select));
    return select;
  });
  const ref = ({ batch, step }: Row) => ({ batch, step });
  function submit(skip: boolean) {
    dialog.close();
    save({ a: ref(a), b: ref(b), choices: controls.map(c => skip ? 'skip' : c.value as Rating['choices'][number]) });
  }
  const buttons = element('div', undefined, 'actions');
  buttons.append(action('評価を保存', () => submit(false), 'character-primary'),
    action('この組をスキップ', () => submit(true)), action('閉じる', () => dialog.close()));
  dialog.append(buttons);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}

export function analysis(session: DiagnosticSession, report: Report, save?: (rating: Rating) => void) {
  const node = element('div', undefined, 'comparison-analysis');
  const pair = pairs(report).next().value;
  for (const line of finalOverview(report)) node.append(element('p', line));
  node.append(element('h3', '人手評価（任意）'),
    element('p', '評価済み ' + report.ratings.filter(r => r.choices.some(v => v !== 'skip')).length +
      '組 ／ スキップ ' + report.ratings.filter(r => r.choices.every(v => v === 'skip')).length + '組'));
  if (pair && save) node.append(action('条件を伏せて比較', () => blind(pair, save)));
  else node.append(element('p', save ? '同じ場面・固定入力で条件が異なる未評価の組はありません。' : '保存可能になると評価できます。', 'character-muted'));
  node.append(element('h3', '条件別の比較'));
  for (const c of report.conditions) {
    const details = element('details');
    details.append(element('summary', c.name + '　' + (c.host.model ?? 'モデル未取得') + ' ／ データ v' + c.dataVersion),
      element('p', conditionText(c)));
    node.append(details);
  }
  node.append(element('p', basis + ' 数値は平均 / 中央値 (n)。', 'character-muted'));
  const select = element('select');
  const groups = tables(report);
  for (const group of groups) select.add(new Option(group.title));
  const scroll = element('div', undefined, 'comparison-scroll');
  scroll.tabIndex = 0;
  function render() {
    const table = element('table');
    for (const [i, cells] of groups[select.selectedIndex]!.rows.entries()) {
      const tr = element('tr');
      cells.forEach((value, j) => tr.append(element(!i || !j ? 'th' : 'td', value)));
      table.append(tr);
    }
    scroll.replaceChildren(table);
  }
  select.onchange = render;
  render();
  node.append(label('集計対象', select), scroll, element('p', scope, 'character-muted'), exportsPanel(session, report));
  return node;
}
