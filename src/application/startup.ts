import { buildInfo } from '../core/build-info.ts';

export type StartupView = Readonly<{
  title: string;
  subtitle: string;
  heading: string;
  detail: string;
  environment: string;
  limitations: string;
}>;

// 起動確認専用の表示モデル。実際のSDK接続や永続化の成功を示さない。
export function getStartupView(): StartupView {
  return Object.freeze({
    title: buildInfo.name,
    subtitle: buildInfo.stage + ' · v' + buildInfo.version,
    heading: '内部構造の起動確認',
    detail: 'Mini-Appの画面を正常に読み込めました。',
    environment: 'TypeScript / Vite / SDK ' + buildInfo.sdkVersion + '（依存関係のみ）',
    limitations: '内部構造の確認専用です。LLM接続・保存・チャットなどの本体機能は未実装です。',
  });
}
