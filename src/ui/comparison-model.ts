import { action, element, label } from './character-dom.ts';
import { conditions } from '../application/comparison-plan.ts';
import type { Batch } from '../application/comparison-plan.ts';
import { keys, modelEventText } from '../application/comparison-export.ts';
import { isModelTrial, modelCheck, modelEvents, modelFiles, modelSources, modelTrials, quantizationTrials, thinkingLabels } from '../application/comparison-model.ts';
import type { ModelCheck, ModelTrial, ModelEvent } from '../application/comparison-model.ts';

export function modelPanel(prepare: (mode: ModelTrial) => void, note: (kind: ModelEvent['kind']) => void) {
  const node = element('section', undefined, 'character-editor');
  node.append(element('h3', '9B量子化比較 A-4-2'),
    element('p', 'HauhauCS版のQ4_K_MとQ6_Kを比較します。可能なら同一リビジョンの2ファイルを使用してください。'),
    element('p', modelSources.Q0),
    element('p', '固定履歴から公開10入力を2周。旧M0は参考用です。準備後に照合してから各20件を新規生成します。'),
    element('p', 'Layla本体で手動切替。可能なら両方ともThinkingオフ。Temperature 0.82、動的温度幅 0、Top K 40、Top P 1、Min P 0.1、Repeat penalty 1.03、DRY multiplier 0、Layla文脈長16384、アプリ8192。'));
  const grid = element('div', undefined, 'sampler-grid');
  const cards = keys(quantizationTrials).map(mode => {
    const card = element('div');
    const button = action(modelTrials[mode] + 'を準備', () => prepare(mode), 'character-primary');
    const status = element('p');
    card.append(button, element('p', modelFiles[mode]), status);
    grid.append(card);
    return { mode, button, status };
  });
  node.append(grid, element('p', '読込失敗、メモリ不足、著しい発熱時は開始せず、実行中なら停止して「状態を記録」を使ってください。'));
  const box = element('fieldset');
  const thinking = element('select');
  for (const k of keys(thinkingLabels)) thinking.add(new Option(thinkingLabels[k], k));
  const details = element('details');
  const source = element('input'), revision = element('input'), sha256 = element('input'), template = element('input');
  const sourceLabel = label('M0 配布元（所有者/リポジトリ）', source);
  details.append(element('summary', 'モデルの識別情報（任意）'),
    element('p', '確認できる公開情報だけを入力。英数字と . _ + - が使えます。空欄は未確認。端末パスやテンプレート本文は入力しないでください。'),
    sourceLabel, label('リビジョン', revision), label('ファイルSHA-256', sha256), label('表示テンプレート名', template));
  const reason = element('select');
  reason.add(new Option('状態を選択', ''));
  for (const k of keys(modelEvents)) if (k !== 'confirmed') reason.add(new Option(modelEvents[k], k));
  const record = action('状態を記録', () => {
    if (reason.value) note(reason.value as ModelEvent['kind']);
  });
  const log = element('div');
  const optional = element('div');
  optional.append(label('本体のThinking設定', thinking), details);
  box.append(optional, label('読込・連続生成の状態', reason), record, log);
  let last = '';
  function refresh(batches: Batch[], selected: string, disabled: boolean) {
    for (const { mode, button, status } of cards) {
      const b = batches.find(row => row.mode === mode && row.settings.commit === conditions.commit);
      button.disabled = disabled;
      button.textContent = modelTrials[mode] + (b ? 'の履歴を開く' : 'を準備');
      status.textContent = (b?.results.length ?? 0) + ' / 20 件保存済み';
    }
    const b = batches.find(row => row.id === selected);
    box.hidden = !b || !isModelTrial(b.mode);
    box.disabled = disabled;
    if (!b || !isModelTrial(b.mode)) return;
    optional.hidden = b.state === 'completed' || b.state === 'ended';
    sourceLabel.hidden = b.mode !== 'M0';
    if (last !== selected) {
      last = selected;
      const saved = b.modelLog?.slice().reverse().find(e => e.check)?.check;
      thinking.value = saved?.thinking ?? 'unknown';
      source.value = saved?.source ?? '';
      revision.value = saved?.revision ?? '';
      sha256.value = saved?.sha256 ?? '';
      template.value = saved?.template ?? '';
    }
    log.replaceChildren(...(b.modelLog ?? []).map(e => element('p', modelEventText(e), 'character-muted')));
    reason.value = '';
    record.disabled = true;
    reason.onchange = () => { record.disabled = !reason.value; };
  }
  function read(mode: ModelTrial): ModelCheck {
    const check = { file: modelFiles[mode], thinking: thinking.value,
      source: mode === 'M0' ? source.value.trim() || null : null,
      revision: revision.value.trim() || null, sha256: sha256.value.trim() || null, template: template.value.trim() || null };
    if (!modelCheck(check)) throw new Error('識別情報の形式を確認してください。SHA-256は16進数64桁、不明な項目は空欄にします。');
    return check;
  }
  return { node, box, refresh, read };
}
