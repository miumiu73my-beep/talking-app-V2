import { characterTransferLimit } from '../application/character-transfer.ts';
import type { CharacterTransfer } from '../application/character-transfer.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label } from './character-dom.ts';

export function renderCharacterTransfer(transfer: CharacterTransfer, session: DiagnosticSession): HTMLElement {
  const details = element('details', undefined, 'character-transfer');
  const body = element('fieldset');
  const report = element('p', undefined, 'transfer-status');
  report.setAttribute('role', 'status');
  const selection = element('select');
  selection.multiple = true;
  selection.size = 4;
  const mode = element('select');
  for (const [name, key] of [['JSON（再取り込み用）', 'json'], ['TXT', 'txt'], ['Markdown', 'md']]) mode.add(new Option(name, key));
  const include = element('input');
  include.type = 'checkbox';
  include.checked = true;
  const over = element('select');
  const file = element('input');
  file.type = 'file';
  file.accept = '.json,.txt,.md,.markdown,text/plain,application/json,text/markdown';
  const content = element('textarea');
  content.placeholder = '日本語文章・Markdown・≡形式を貼り付け';
  const kind = element('select');
  kind.add(new Option('自由文・TXT・Markdown', 'text'));
  kind.add(new Option('キャラクターJSON', 'json'));
  const name = element('input');
  name.placeholder = '自由文を取り込むときの名前';
  let busy = false;
  let ready = false;
  let single = false;
  let priorOptions = '';
  function redraw() {
    const options = transfer.options();
    const key = JSON.stringify(options);
    if (key !== priorOptions) {
      const previous = new Set([...selection.selectedOptions].map(item => item.value));
      selection.replaceChildren(...options.map(item => new Option(item.name, item.id, false, previous.has(item.id))));
      priorOptions = key;
    }
    details.hidden = !transfer.available;
    body.disabled = busy;
    over.disabled = !ready || !single;
    share.disabled = selection.selectedOptions.length === 0;
    commit.disabled = !ready;
  }

  function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    redraw();
    void session.exclusive(work).catch((error: unknown) => {
      report.textContent = error instanceof SyntaxError ? 'JSONを解析できませんでした。'
        : error instanceof Error ? error.message : '操作に失敗しました。';
    }).finally(() => { busy = false; redraw(); });
  }

  const share = action('選択したキャラクターを共有', () => run(async () => {
    const ids = [...selection.selectedOptions].map(item => item.value);
    const format = mode.value === 'txt' || mode.value === 'md' ? mode.value : 'json';
    await session.share(await transfer.export(ids, format, include.checked));
    report.textContent = '共有先で設定ファイルを確認してください。';
  }));
  const preview = action('取り込みを確認', () => run(async () => {
    ready = false;
    const source = file.files?.[0];
    if (source && source.size > characterTransferLimit) throw new Error('2 MiB以下のファイルを選択してください。');
    const result = await transfer.preview(source ? await source.text() : content.value, kind.value === 'json' ? 'json' : 'text', name.value);
    single = result.length === 1;
    over.replaceChildren(new Option('新規追加', ''), ...(single ? transfer.options().map(item =>
      new Option(item.name + ' ／ ' + item.id.slice(0, 8), item.id)) : []));
    ready = true;
    report.textContent = result.map(item => [item.name + ' ／ AU ' + item.variants + '件',
      item.matches.length || item.withinFile ? '同名候補あり' : '',
      item.retained ? '未対応項目を原文記録に保持' : ''].filter(Boolean).join(' ／ ')).join('\n');
  }));
  const commit = action('取り込みを実行', () => {
    const id = over.value;
    if (id && !window.confirm('選択したキャラクターの設定を復元ポイントに保存してから上書きしますか？')) return;
    run(async () => {
      ready = false;
      const result = await transfer.apply(id || undefined);
      report.textContent = '追加 ' + result.created + '件、上書き ' + result.replaced + '件、AU差分 ' + result.variants + '件を保存しました。';
    });
  }, 'character-primary');
  const invalidate = () => { if (!busy) { ready = false; transfer.cancel(); report.textContent = ''; redraw(); } };
  selection.onchange = redraw;
  file.onchange = () => {
    const selected = file.files?.[0];
    if (selected) kind.value = /\.json$/i.test(selected.name) ? 'json' : 'text';
    invalidate();
  };
  content.oninput = name.oninput = kind.onchange = invalidate;
  const exportPanel = element('div', undefined, 'character-edit-group');
  exportPanel.append(element('h3', '書き出し'), label('書き出すキャラクター（複数選択可）', selection),
    label('出力形式', mode), label('AU差分を含める', include), share,
    element('p', 'キャラクター専用のテキスト形式です。画像は共有ファイルに含まれません。', 'character-muted'));
  const importPanel = element('div', undefined, 'character-edit-group');
  importPanel.append(element('h3', '取り込み'), label('ファイルを選択', file), label('形式', kind),
    label('名前', name), label('原文（ファイルが未選択の場合）', content), preview,
    label('追加または上書き先', over), commit);
  body.append(exportPanel, importPanel, report);
  details.append(element('summary', 'キャラクター設定のインポート・エクスポート'), body);
  session.onChange(redraw);
  redraw();
  return details;
}
