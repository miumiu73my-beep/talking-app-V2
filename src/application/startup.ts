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
    heading: '開発版',
    detail: 'ルームを再開して保存済みの会話を読み、入力を記録できます。',
    environment: 'TypeScript / Vite / SDK ' + buildInfo.sdkVersion,
    limitations: '通常チャットのロールプレイ生成は未実装です。',
  });
}
