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
    detail: '世界観を登録し、キャラクターを配役して物語のルームを作成できます。',
    environment: 'TypeScript / Vite / SDK ' + buildInfo.sdkVersion,
    limitations: 'ロールプレイ画面は未実装です。',
  });
}
