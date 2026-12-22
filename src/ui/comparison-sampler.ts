import { fields } from '../application/comparison-record.ts';
import { isSampler, samplerChanges, samplerHost, samplers } from '../application/comparison-sampler.ts';
import type { Sampler } from '../application/comparison-sampler.ts';
import type { Batch } from '../application/comparison-runner.ts';
import { keys } from '../application/comparison-export.ts';
import { action, element, label } from './character-dom.ts';

export function samplerPanel(start: (key: Sampler) => void, invalidate: () => void) {
  const node = element('section', undefined, 'character-editor comparison-sampler');
  const from = element('select');
  const options = keys(samplers);
  for (const key of options) from.add(new Option(key + (key === 'A' ? '（現行）' : ''), key));
  const details = element('details');
  const host = samplerHost('A');
  details.append(element('summary', '基準 A の照合用設定と固定入力'),
    element('p', ['アプリ文脈長 8192', ...keys(fields).filter(k => host[k] !== null)
      .map(k => fields[k] + ' ' + host[k])].join(' ／ ') + '。記載のない値は未取得。'),
    element('p', '港の朝 v2（台詞・自由入力）、手帳の仕立て v1（行動）、星祭りの開演前 v1（自由入力）を同じ順で2周します。'));
  const restore = element('p');
  const grid = element('div', undefined, 'sampler-grid');
  const cards = options.map(key => {
    const item = element('div');
    const delta = element('p');
    const progress = element('p', undefined, 'character-muted');
    const button = action(key + ' を開始（8生成）', () => {
      if (window.confirm('重点 ' + key + ' を8回生成します。\n' + delta.textContent +
        '\nLayla本体の設定は変わりません。ローカルモデルと設定が条件 ' + key + ' に一致し、反映済みであることを確認しましたか？')) {
        start(key);
      }
    }, 'character-primary');
    item.append(button, delta, progress);
    grid.append(item);
    return { key, button, delta, progress };
  });
  function update() {
    const current = from.value as Sampler;
    for (const { key, delta } of cards) delta.textContent = samplerChanges(current, key);
    restore.textContent = current === 'A' ? '終了後はLayla本体を A に戻してください。' :
      '終了後に A に戻す操作　' + samplerChanges(current, 'A') + '。Layla本体で手動変更してください。';
  }
  function confirmed(key: Sampler) {
    from.value = key;
    update();
  }
  from.onchange = () => { invalidate(); update(); };
  node.append(element('h3', '暫定サンプラー比較　4入力 × 2周 × 3条件 ＝ 24生成'),
    element('p', '記録専用です。Layla本体で下記の差分だけを変更し、反映を確認してから開始してください。再起動の要否は自動判定できません。Laylaが求める場合は先に再起動してください。'),
    details, label('変更前のLayla設定（前回の記録を初期表示・自動取得なし）', from), grid, restore,
    element('p', '各条件は個別に開始します。中断時は試験履歴から再開してください。少数例の暫定比較で、因果関係は判断できません。', 'character-muted'));
  let initialized = false;
  function refresh(batches: Batch[], disabled: boolean, active: string) {
    const previous = batches.filter(b => isSampler(b.mode)).reverse();
    if (!initialized && previous.length) {
      from.value = previous[0]!.mode;
      initialized = true;
    }
    from.disabled = disabled;
    for (const { key, button, progress } of cards) {
      const last = previous.find(b => b.mode === key);
      const pending = last && (last.state === 'ready' || last.state === 'paused');
      button.disabled = disabled || !!pending;
      progress.textContent = last ? last.results.length + ' / 8 件保存済み' +
        (last.id === active && pending ? '（実行中）' : pending ? '（履歴から再開）' : last.state === 'ended' ? '（終了）' : '') : '未実行';
    }
    update();
  }
  return { node, refresh, confirmed };
}
