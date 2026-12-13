import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { LlmMessage } from '../core/domain/conversation.ts';

export const presetNames = ['fast', 'standard', 'quality', 'custom'] as const;
export type Preset = typeof presetNames[number];

export const customFields = {
  length: '希望する返信文字量', ratio: '台詞と描写の比率', thoughts: '心理描写の頻度',
  style: '文体', viewpoint: '視点', tense: '時制', pace: '展開速度', initiative: '進行の積極性',
};
type Custom = Record<keyof typeof customFields, string>;
export type QualitySettings = { preset: Preset; custom: Custom };

export const presetDefaults = {
  fast: { length: '100〜250字程度', direction: '台詞と必要な行動を中心に簡潔に。', reserve: 512 },
  standard: { length: '250〜500字程度', direction: '台詞と描写のバランスを取り、口調と設定を守る。', reserve: 768 },
  quality: { length: '500〜1,000字程度', direction: '情景、人物関係、心理を自然に描写する。', reserve: 1536 },
  custom: { length: '', direction: '', reserve: 1024 },
} as const;

export function initialQuality(scenario: RoomSnapshot['scenario']): QualitySettings {
  const style = scenario.roleplay;
  return { preset: style.preset, custom: { length: style.replySize, ratio: style.proportions, thoughts: '',
    style: style.styleText, viewpoint: '', tense: '', pace: '', initiative: '' } };
}

export function presetInstructions(scenario: RoomSnapshot['scenario'], settings: QualitySettings) {
  const defaults = presetDefaults[settings.preset];
  const lines = settings.preset === 'custom'
    ? Object.entries(customFields).flatMap(([key, label]) => {
      const value = settings.custom[key as keyof Custom]?.trim();
      return value ? [label + ' ' + JSON.stringify(value)] : [];
    })
    : settings.preset === 'standard' && !scenario.roleplay.replySize.trim()
      ? []
      : [defaults.direction, '返信の目安 ' + JSON.stringify(
        settings.preset === scenario.roleplay.preset && scenario.roleplay.replySize.trim() ? scenario.roleplay.replySize : defaults.length)];
  const variable: LlmMessage[] = lines.length ? [{ role: 'user', content: '今回だけの文体・返信量の指定\n' + lines.join('\n') }] : [];
  return { variable, reserve: defaults.reserve };
}
