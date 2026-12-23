import { customFields } from '../application/chat-generation.ts';
import type { ChatGeneration } from '../application/chat-generation.ts';
import type { ConversationScope } from '../application/chat.ts';
import { action, element, label } from './character-dom.ts';

const presets = { fast: '高速', standard: '標準', quality: '品質重視', custom: 'カスタム' } as const;
export function renderChatQuality(service: ChatGeneration, scope: ConversationScope) {
  const values = service.quality(scope);
  const group = element('fieldset');
  const format = element('select');
  format.add(new Option('自然文（人物名「台詞」）', 'natural'));
  format.add(new Option('人物番号（改善版）', 'number'));
  format.add(new Option('人物名と日本語ラベル', 'name'));
  format.add(new Option('旧固定指示（比較用）', 'baseline'));
  format.value = service.mode(scope);
  format.onchange = () => service.setMode(scope, format.value === 'natural' ? 'natural' : format.value === 'name' ? 'name' : format.value === 'baseline' ? 'baseline' : 'number');
  const thought = element('select');
  thought.add(new Option('P1　本文を送る（従来）', 'P1'));
  thought.add(new Option('P2　本文を送らない', 'P2'));
  thought.value = service.thoughtPolicy(scope);
  thought.onchange = () => service.setThoughtPolicy(scope, thought.value === 'P2' ? 'P2' : 'P1');
  const mode = element('select');
  for (const [key, title] of Object.entries(presets)) mode.add(new Option(title, key));
  mode.value = values.preset;
  const form = element('div', undefined, 'chat-display-controls');
  const update = () => { service.setQuality(scope, values); form.hidden = values.preset !== 'custom'; };
  for (const key of Object.keys(customFields) as (keyof typeof customFields)[]) {
    const input = element('input');
    input.type = 'text';
    input.value = values.custom[key];
    input.oninput = () => { values.custom[key] = input.value; };
    input.onchange = update;
    form.append(label(customFields[key], input));
  }
  form.append(action('カスタム設定を反映', update));
  mode.onchange = () => {
    const choice = (Object.keys(presets) as (keyof typeof presets)[]).find(key => key === mode.value);
    if (choice) { values.preset = choice; update(); }
  };
  form.hidden = values.preset !== 'custom';
  group.append(element('legend', 'ロールプレイ設定'), label('出力形式', format), label('生成プリセット', mode),
    label('心の声の送信', thought),
    element('small', 'P2は「心の声」入力を表示・保存し、単独時は固定の進行指示を送ります。自由入力や過去のAI応答に含まれる内容は除外しません。再起動後も使うには生成設定を保存してください。'),
    element('small', '返信量は目安です。Layla本体の推論パラメーターはそのまま使用します。'), form);
  return group;
}
