import { formats } from '../application/comparison-runner.ts';
import type { Batch, TrialFormat } from '../application/comparison-runner.ts';
import { samplerHost } from '../application/comparison-sampler.ts';
import { fields } from '../application/comparison-record.ts';
import { keys } from '../application/comparison-export.ts';
import { action, element } from './character-dom.ts';

export function formatPanel(start: (format: TrialFormat) => void) {
  const node = element('section', undefined, 'character-editor');
  const grid = element('div', undefined, 'sampler-grid');
  const host = samplerHost('B');
  const detail = element('details');
  detail.append(element('summary', '共通の記録条件を確認'),
    element('p', ['アプリ文脈長 8192', ...keys(fields).filter(k => host[k] !== null)
      .map(k => fields[k] + ' ' + host[k])].join(' ／ ')));
  const cards = keys(formats).map(format => {
    const item = element('div');
    const progress = element('p', undefined, 'character-muted');
    const button = action(formats[format] + 'で3回', () => {
      if (window.confirm(formats[format] + 'で3回生成します。Layla本体でローカルモデルと共通条件（DRY multiplier 0、動的温度幅 0.5）を確認しましたか？')) start(format);
    }, 'character-primary');
    item.append(button, progress);
    grid.append(item);
    return { format, button, progress };
  });
  node.append(element('h3', '生成形式を比較　港の朝 v2・台詞'),
    element('p', '同じ入力から各3回、計6生成。Layla本体でDRY multiplierを0、動的温度幅を0.5にし、両方式で設定を変えずに試してください。アプリは本体の設定を変更しません。'),
    detail, grid, element('p', '中断した試験は履歴から再開できます。言語混入や代筆の疑いは原文も確認してください。', 'character-muted'));
  function refresh(batches: Batch[], disabled: boolean, active: string) {
    for (const { format, button, progress } of cards) {
      const last = batches.filter(b => b.mode === 'contrast' && b.settings.format === format).pop();
      const pending = last && (last.state === 'ready' || last.state === 'paused');
      button.disabled = disabled || !!pending;
      progress.textContent = last ? last.results.length + ' / 3 件保存済み' +
        (pending ? last.id === active ? '（実行中）' : '（履歴から再開）' : last.state === 'ended' ? '（終了）' : '') : '未実行';
    }
  }
  return { node, refresh };
}
