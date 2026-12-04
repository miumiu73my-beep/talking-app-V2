import { buildInfo } from './core/build-info.ts';
import './style.css';

const root = document.getElementById('app');
if (!(root instanceof HTMLElement)) throw new Error('Application root is missing');

const h = (tag: 'h1' | 'h2' | 'p', text: string): HTMLElement => {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
};
const header = document.createElement('header');
header.append(h('h1', buildInfo.name), h('p', buildInfo.stage + ' · v' + buildInfo.version));
const section = document.createElement('section');
section.append(
  h('h2', '起動確認'),
  h('p', 'Mini-Appの画面を正常に読み込めました。'),
  h('p', 'TypeScript / Vite / SDK ' + buildInfo.sdkVersion + '（依存関係のみ）'),
  h('p', 'この版は開発環境の確認専用です。LLM接続・保存・チャットなどの本体機能はまだ実装していません。'),
);
root.replaceChildren(header, section);
document.title = buildInfo.name;
