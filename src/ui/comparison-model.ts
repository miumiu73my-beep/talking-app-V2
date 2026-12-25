import { generalTrials, extendedTrials, isFinalTrial } from '../application/comparison-final.ts';
import { action, element, label } from './character-dom.ts';
import { conditions, counts } from '../application/comparison-plan.ts';
import type { Batch } from '../application/comparison-plan.ts';
import { keys, modelEventText } from '../application/comparison-export.ts';
import { isModelTrial, modelCheck, modelEvents, modelFiles, modelSources, modelTrials, quantizationTrials, thinkingLabels } from '../application/comparison-model.ts';
import type { ModelCheck, ModelTrial, ModelEvent } from '../application/comparison-model.ts';

export function modelPanel(prepare: (mode: ModelTrial) => void, note: (kind: ModelEvent['kind']) => void) {
  const node = element('section', undefined, 'character-editor');
  node.append(element('h3', '重点試験 A-5-2'),
    element('p', '全条件で同じHauhauCS版 Q6_Kを使用。設定を照合してから送信します。'),
    element('p', modelFiles.G1),
    element('p', 'Temperature 0.82、動的温度幅 0、Top K 40、Top P 1、Min P 0.1、Repeat penalty 1.03、DRY multiplier 0、Layla文脈長16384、アプリ8192。可能ならThinkingオフ。'));
  const cards = ['F10' as const, ...keys(generalTrials), ...keys(extendedTrials), ...keys(quantizationTrials)].map(mode => {
    const card = element('div');
    const button = action(modelTrials[mode] + 'を準備', () => prepare(mode), 'character-primary');
    const status = element('p');
    card.append(button, element('p', !isFinalTrial(mode) ? modelFiles[mode] :
      mode === 'F10' ? '固定10入力を各1回。自然文 A-2-4.1・P2、停止と評価 A-5-2.1。旧320件の再生成は不要です。' :
      mode === 'C20' ? '港の朝 v2。公開入力と採用候補を蓄積し、心の声の送信除外を検査します。' :
      mode === 'G0' || mode === 'G0D' ? 'R11・番号方式。合成した心の声も送信します。' :
        '自然文 A-2-4.1・P2。心の声の本文を除外します。'), status);
    return { mode, button, status, card };
  });
  function group(...modes: ModelTrial[]) {
    const grid = element('div', undefined, 'sampler-grid');
    for (const entry of cards) if (modes.includes(entry.mode)) grid.append(entry.card);
    return grid;
  }
  const extra = element('details');
  extra.append(element('summary', '任意の詳細試験（各125件・初回は不要）'), group('G0D', 'G1D'));
  const old = element('details');
  old.append(element('summary', '旧試験 A-4-2 量子化比較'), element('p', modelSources.Q0), group('Q0', 'Q1'));
  const previous = element('details');
  previous.append(element('summary', '旧試験 A-5-1 総合評価'), element('h4', '① 新旧方式の比較　各25件'), element('p', '毎回同じ開始履歴から生成します。終了後に保存した候補を匿名で比較できます。'),
    group('G0', 'G1'), element('h4', '② 20ターン連続会話'), group('C20'), extra);
  node.append(group('F10'),
    element('p', '読込失敗、メモリ不足、著しい発熱、SDK終了未確認時は試験を中止してください。状態を記録できます。'), previous, old);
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
      status.textContent = (b?.results.length ?? 0) + ' / ' + counts[mode] + ' 件保存済み';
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
