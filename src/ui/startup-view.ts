import type { StartupView } from '../application/startup.ts';

export function renderStartup(root: HTMLElement, view: StartupView): void {
  const h = (tag: 'h1' | 'h2' | 'p', text: string): HTMLElement => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  };
  const header = document.createElement('header');
  header.append(h('h1', view.title), h('p', view.subtitle));
  const section = document.createElement('section');
  section.append(h('h2', view.heading), h('p', view.detail),
    h('p', view.environment), h('p', view.limitations));
  root.replaceChildren(header, section);
}
