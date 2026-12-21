import type { StartupView } from '../application/startup.ts';
import { action, element } from './character-dom.ts';

export type ScreenId = 'home' | 'characters' | 'scenarios' | 'worlds' | 'settings' | 'comparison' | 'chat';
export type Screen = { node: HTMLElement; leave?: () => boolean; close?: () => void; refresh?: () => void };
const labels: Partial<Record<ScreenId, string>> = {
  home: 'ホーム', characters: 'キャラクター', scenarios: 'シナリオ', worlds: '世界観・設定集', settings: '設定・データ管理',
};

export function renderStartup(root: HTMLElement, view: StartupView, screens: Record<ScreenId, Screen>) {
  const header = element('header', undefined, 'app-header');
  const title = element('h1', view.title);
  const nav = element('nav', undefined, 'app-navigation');
  nav.setAttribute('aria-label', 'アプリ内メニュー');
  header.append(title, nav);
  const content = element('div', undefined, 'app-content');
  root.replaceChildren(header, content);
  const scroll = new Map<ScreenId, number>();
  const routes = Object.keys(screens) as ScreenId[];
  const buttons = new Map<ScreenId, HTMLButtonElement>();
  let active: ScreenId | undefined;
  for (const id of routes) {
    const name = labels[id];
    if (name) {
      const control = action(name, () => go(id));
      control.dataset.route = id;
      control.setAttribute('aria-controls', 'screen-' + id);
      nav.append(control);
      buttons.set(id, control);
    }
    const screen = screens[id].node;
    screen.id = 'screen-' + id;
    screen.hidden = true;
    content.append(screen);
  }
  function go(id: ScreenId, after?: () => void): boolean {
    if (active === id) { after?.(); return true; }
    if (active && !(screens[active].leave?.() ?? true)) return false;
    if (active) {
      scroll.set(active, window.scrollY);
      screens[active].close?.();
    }
    active = id;
    root.classList.toggle('chat-active', id === 'chat');
    for (const route of routes) {
      screens[route].node.hidden = route !== id;
      if (route === id) buttons.get(route)?.setAttribute('aria-current', 'page');
      else buttons.get(route)?.removeAttribute('aria-current');
    }
    const current = screens[id];
    current.refresh?.();
    window.scrollTo(0, scroll.get(id) ?? 0);
    const heading = current.node.querySelector('h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    after?.();
    return true;
  }
  const viewport = window.visualViewport;
  viewport?.addEventListener('resize', () => {
    nav.classList.toggle('keyboard-open', viewport.scale === 1 && window.innerHeight - viewport.height > 160);
  });
  go('home');
  return go;
}
