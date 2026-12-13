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
    detail: '保存済み入力からローカル推論を開始し、候補を確認できます。',
    environment: 'TypeScript / Vite / SDK ' + buildInfo.sdkVersion,
    limitations: 'Laylaに接続し、本体でローカル推論を選ぶと生成を利用できます。',
  });
}
