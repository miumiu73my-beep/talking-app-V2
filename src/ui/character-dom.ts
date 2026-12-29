export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, css?: string): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (css) result.className = css;
  return result;
}

export function action(text: string, run: () => void, css?: string): HTMLButtonElement {
  const button = element('button', text, css);
  button.type = 'button';
  button.onclick = run;
  return button;
}

export function settingSections(hint: string) {
  const basic = element('div', undefined, 'character-basic story-basic');
  const heading = element('div', undefined, 'character-basic-heading');
  heading.append(element('strong', '基本設定'), element('span', hint, 'character-muted'));
  basic.append(heading);
  const advanced = element('details', undefined, 'character-advanced');
  advanced.append(element('summary', '詳細設定'));
  return { basic, advanced };
}

export function label(text: string, control: HTMLElement): HTMLLabelElement {
  const result = element('label', undefined, 'character-field');
  result.append(element('span', text), control);
  return result;
}
