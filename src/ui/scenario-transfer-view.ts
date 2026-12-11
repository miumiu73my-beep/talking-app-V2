import { scenarioFileLimit } from '../application/scenario-transfer.ts';
import type { CharacterLink, ScenarioTransfer } from '../application/scenario-transfer.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label } from './character-dom.ts';

export function renderScenarioTransfer(service: ScenarioTransfer, session: DiagnosticSession): HTMLElement {
  const panel = element('details', undefined, 'character-transfer');
  const fields = element('fieldset');
  const summary = element('p', undefined, 'transfer-status');
  summary.setAttribute('role', 'status');
  const selectable = element('select');
  selectable.multiple = true;
  selectable.size = 4;
  const output = element('select');
  output.add(new Option('JSON（再取込用）', 'json'));
  output.add(new Option('TXT', 'txt'));
  output.add(new Option('Markdown', 'md'));
  const flags = { casts: element('input'), episodes: element('input'), profiles: element('input'), variants: element('input') };
  for (const control of Object.values(flags)) { control.type = 'checkbox'; control.checked = true; }
  const file = element('input');
  file.type = 'file';
  file.accept = '.json,.txt,.md,.markdown,application/json,text/plain,text/markdown';
  const type = element('select');
  type.add(new Option('自由文・TXT・Markdown', 'text'));
  type.add(new Option('シナリオJSON・退避原稿', 'json'));
  const name = element('input');
  const world = element('input');
  const source = element('textarea');
  source.placeholder = '通常文・Markdown・≡形式の原文';
  const overwrite = element('select');
  const mapping = element('div');
  let ready = false;
  let single = false;
  let busy = false;
  let optionsKey = '';
  let links: { id: string; mode: HTMLSelectElement; target: HTMLSelectElement }[] = [];

  function run(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    draw();
    void session.exclusive(task).catch((error: unknown) => {
      summary.textContent = error instanceof SyntaxError ? 'JSONを解析できませんでした。'
        : error instanceof Error ? error.message : '操作に失敗しました。';
    }).finally(() => { busy = false; draw(); });
  }
  const share = action('選択したシナリオを共有', () => run(async () => {
    const ids = [...selectable.selectedOptions].map(item => item.value);
    const mode = output.value === 'md' || output.value === 'txt' ? output.value : 'json';
    await session.share(await service.export(ids, mode, { casts: flags.casts.checked, episodes: flags.episodes.checked,
      profiles: flags.profiles.checked, variants: flags.variants.checked }));
    summary.textContent = '共有先にテキスト出力を用意しました。';
  }));
  const preview = action('シナリオ取り込みを確認', () => run(async () => {
    ready = false;
    const selected = file.files?.[0];
    if (selected && selected.size > scenarioFileLimit) throw new Error('4 MiB以内のファイルを選択してください。');
    const result = await service.preview(selected ? await selected.text() : source.value, type.value === 'json' ? 'json' : 'text', name.value, world.value);
    single = result.scenarios.length === 1;
    overwrite.replaceChildren(new Option('新規登録', ''), ...(single ? service.options().map(item => new Option(item.name + ' ／ ' + item.id.slice(0, 8), item.id)) : []));
    const people = service.people();
    const rows = result.people.map(person => {
      const mode = element('select');
      mode.add(new Option('選択してください', ''));
      mode.add(new Option('既存キャラクターを使用', 'reuse'));
      if (result.profiles) {
        mode.add(new Option('新しいキャラクターを追加', 'new'));
        mode.add(new Option('既存設定を更新（他シナリオにも影響）', 'update'));
      }
      const target = element('select');
      target.add(new Option('既存の人物を選択', ''));
      for (const item of people) target.add(new Option(item.name + ' ／ ' + item.id.slice(0, 8), item.id));
      target.disabled = true;
      mode.onchange = () => { target.disabled = mode.value === 'new' || mode.value === ''; draw(); };
      target.onchange = draw;
      const group = element('div', undefined, 'character-edit-group');
      group.append(element('strong', person.name + (person.matches ? '（同名候補あり）' : '')),
        label('取り込み方法', mode), label('既存キャラクター', target));
      return { id: person.id, mode, target, group };
    });
    links = rows;
    mapping.replaceChildren(...rows.map(item => item.group));
    summary.textContent = result.scenarios.map(item => item.name + (item.duplicate ? '（同名候補あり）' : '')).join('、') +
      '\n配役 ' + result.assignments + '件 ／ 開始エピソード ' + result.episodes + '件';
    ready = true;
  }));
  const apply = action('シナリオ取り込みを実行', () => {
    const people: CharacterLink[] = links.map(({ id, mode, target }) => mode.value === 'new'
      ? { sourceId: id, kind: 'new' } : { sourceId: id, kind: mode.value === 'update' ? 'update' : 'reuse', targetId: target.value });
    if ((overwrite.value || people.some(item => item.kind === 'update')) &&
        !window.confirm('上書き前の復元ポイントを作成します。共通人物の更新は、今後作る他の物語にも適用されます。実行しますか？')) return;
    run(async () => {
      ready = false;
      const result = await service.apply(people, overwrite.value || undefined);
      summary.textContent = 'シナリオ ' + result.scenarios + '件、人物参照 ' + result.people + '件を保存しました。';
      mapping.replaceChildren();
    });
  }, 'character-primary');
  function draw() {
    panel.hidden = !service.available;
    fields.disabled = busy;
    const options = service.options();
    const key = JSON.stringify(options);
    if (key !== optionsKey) {
      const previous = new Set([...selectable.selectedOptions].map(item => item.value));
      selectable.replaceChildren(...options.map(item => new Option(item.name, item.id, false, previous.has(item.id))));
      optionsKey = key;
    }
    share.disabled = selectable.selectedOptions.length === 0;
    overwrite.disabled = !ready || !single;
    apply.disabled = !ready || links.some(item => !item.mode.value || (item.mode.value !== 'new' && !item.target.value));
  }
  const reset = () => {
    if (busy) return;
    ready = false;
    service.cancel();
    mapping.replaceChildren();
    summary.textContent = '';
    draw();
  };
  selectable.onchange = draw;
  file.onchange = () => { const selected = file.files?.[0]; if (selected) type.value = /\.json$/i.test(selected.name) ? 'json' : 'text'; reset(); };
  type.onchange = name.oninput = world.oninput = source.oninput = reset;
  const exports = element('div', undefined, 'character-edit-group');
  exports.append(element('h3', '書き出し'), label('書き出すシナリオ（複数可）', selectable), label('出力形式', output),
    label('配役を含める', flags.casts), label('エピソードを含める', flags.episodes),
    label('人物設定を含める', flags.profiles), label('使用中のAU差分を含める', flags.variants), share,
    element('p', 'Worldを含みます。画像、ロア本文、実際の物語の履歴は省きます。', 'character-muted'));
  const imports = element('div', undefined, 'character-edit-group');
  imports.append(element('h3', '取り込み'), label('設定ファイル', file), label('取り込み形式', type), label('シナリオ名（自由文用）', name),
    label('世界観名（自由文・退避原稿用）', world), label('原文（ファイル未選択時）', source),
    preview, mapping, label('新規または上書き先', overwrite),
    element('p', '上書き時は現在の世界観と画像参照を維持し、取り込んだ世界観は原文記録に残します。', 'character-muted'), apply);
  fields.append(exports, imports, summary);
  panel.append(element('summary', 'シナリオ設定のインポート・エクスポート'), fields);
  session.onChange(draw);
  draw();
  return panel;
}
