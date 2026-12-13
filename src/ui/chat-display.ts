import { bubbleInk } from '../core/domain/raster.ts';
import { element, label } from './character-dom.ts';

export type DisplayMode = 'chat' | 'novel' | 'simple';
export type ChatDisplay = {
  mode: DisplayMode; size: number; lineHeight: string; ink: string; bubble: string; avatars: boolean;
  background: boolean; labels: boolean;
};

export function initialDisplay(preference: string): ChatDisplay {
  return {
    mode: preference === 'novel' || preference === 'simple' ? preference : 'chat', size: 17,
    lineHeight: '1.7', ink: 'system', bubble: 'character', avatars: true, background: false, labels: true,
  };
}

export function displayImages(prefs: ChatDisplay) {
  return { avatars: prefs.mode === 'chat' && prefs.avatars, background: prefs.mode !== 'simple' && prefs.background };
}

export function applyDisplay(panel: HTMLElement, prefs: ChatDisplay) {
  panel.dataset.chatMode = prefs.mode;
  panel.dataset.chatInk = prefs.ink;
  panel.dataset.chatAvatars = String(displayImages(prefs).avatars);
  panel.dataset.chatBackground = String(displayImages(prefs).background);
  panel.dataset.chatLabels = String(prefs.labels);
  panel.style.setProperty('--chat-font', prefs.size + 'px');
  panel.style.setProperty('--chat-leading', prefs.lineHeight);
  if (prefs.bubble === 'character') {
    panel.style.removeProperty('--bubble-override');
    panel.style.removeProperty('--ink-override');
  } else {
    panel.style.setProperty('--bubble-override', prefs.bubble);
    panel.style.setProperty('--ink-override', bubbleInk(prefs.bubble));
  }
}

export function displayControls(prefs: ChatDisplay, change: (settings: ChatDisplay) => void) {
  const group = element('div', undefined, 'chat-display-controls');
  const fields = { ...prefs };
  const update = () => change({ ...fields });
  const select = (title: string, list: [string, string][], value: string, set: (value: string) => void) => {
    const input = element('select');
    list.forEach(([name, key]) => input.add(new Option(name, key)));
    input.value = value;
    input.onchange = () => { set(input.value); update(); };
    return label(title, input);
  };
  const check = (title: string, key: 'avatars' | 'background' | 'labels') => {
    const input = element('input');
    input.type = 'checkbox';
    input.checked = fields[key];
    input.onchange = () => { fields[key] = input.checked; update(); };
    return label(title, input);
  };
  const size = element('input');
  size.type = 'range'; size.min = '14'; size.max = '26'; size.step = '1'; size.value = String(fields.size);
  const metric = element('small', size.value + 'px');
  size.oninput = () => { fields.size = Number(size.value); metric.textContent = size.value + 'px'; update(); };
  const sizeField = label('文字サイズ', size);
  sizeField.append(metric);
  group.append(select('表示モード', [['チャット', 'chat'], ['小説', 'novel'], ['シンプル', 'simple']], fields.mode, value => {
    fields.mode = value === 'novel' || value === 'simple' ? value : 'chat';
  }), sizeField,
  select('行間', [['詰める', '1.45'], ['標準', '1.7'], ['広め', '2.05']], fields.lineHeight, value => { fields.lineHeight = value; }),
  select('文字色', [['端末設定', 'system'], ['暖色', 'warm'], ['寒色', 'cool']], fields.ink, value => { fields.ink = value; }),
  select('吹き出し色', [['キャラクター設定', 'character'], ['藤色', '#7451a5'], ['青緑', '#176d69'], ['グレー', '#4c5464']],
    fields.bubble, value => { fields.bubble = value; }),
  check('アイコンを表示', 'avatars'), check('背景画像を表示', 'background'), check('行動・心理のラベルを表示', 'labels'));
  return group;
}
