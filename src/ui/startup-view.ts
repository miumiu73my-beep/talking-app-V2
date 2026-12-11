import type { StartupView } from '../application/startup.ts';

export function renderStartup(root: HTMLElement, view: StartupView): void {
  const header = document.createElement('header');
  header.className = 'app-header';
  const title = document.createElement('h1');
  title.textContent = view.title;
  const navigation = document.createElement('nav');
  navigation.setAttribute('aria-label', 'アプリ内メニュー');
  for (const [target, text] of [['characters', 'キャラクター'], ['scenarios', 'シナリオ'], ['rooms', 'ルーム'], ['worlds', '世界観'], ['diagnostics', '診断'], ['data', 'データ確認']]) {
    const link = document.createElement('a');
    link.href = '#' + target;
    link.textContent = text ?? '';
    navigation.append(link);
  }
  header.append(title, navigation);
  root.replaceChildren(header);
}
