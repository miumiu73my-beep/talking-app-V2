import { getStartupView } from '../application/startup.ts';
import { renderStartup } from '../ui/startup-view.ts';

// 将来、SDK・保存アダプタの構築と依存注入もここに集約する。
export function start(root: HTMLElement): void {
  const view = getStartupView();
  renderStartup(root, view);
  document.title = view.title;
}
