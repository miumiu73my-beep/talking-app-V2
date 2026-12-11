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

export function label(text: string, control: HTMLElement): HTMLLabelElement {
  const result = element('label', undefined, 'character-field');
  result.append(element('span', text), control);
  return result;
}
