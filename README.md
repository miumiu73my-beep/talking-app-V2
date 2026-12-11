# Talking Novel V2

Layla用ローカルLLMロールプレイMini-App（開発中）。

## 現在の段階

STEP 4のシナリオ管理を実装。ホームから世界観、キャラクター、配役、開始エピソード、ルームを管理できます。診断とバックアップは「設定・データ管理」にあります。ルームでは保存時の設定と開始場面を確認できます。通常のロールプレイ画面は今後の工程です。

- [STEP 4の進捗・設計書](docs/step-4-progress.md)
- [STEP 4の統合検証・自己レビュー](docs/step-4-10.md)
- [STEP 4の実機確認・旧版復帰](docs/step-4-device-verification.md)
- [STEP 3の進捗・設計書](docs/step-3-progress.md)
- [STEP 3の統合検証・自己レビュー](docs/step-3-10.md)
- [キャラクター管理の実機手順](docs/step-3-device-verification.md)
- [STEP 2の進捗・コミット](docs/step-2-progress.md)
- [統合検証・自己レビュー・残課題](docs/step-2-10.md)
- [iPad・iPhoneでの確認手順](docs/layla-device-verification.md)
- [内部構造と依存関係](docs/step-2-3.md)
- [開発環境とSTEP 2-1bの測定値](docs/step-2-2.md)

本体は `src/`、`public/`、`test/`。独立したSDK診断Mini-Appは `diagnostics/`。 [Ver.1リポジトリ](https://github.com/miumiu73my-beep/layla-talking-story-mini-app)

## ビルドと配布

Node.js 22.16.0推奨。配布ZIPの作成には `zip` と `unzip` を使用します。

```sh
npm ci
npm run check
npm run package:layla
npm run review
```

`review/talking-novel-v2-layla.zip` 内の直下に `index.html`、`app.json`、`icon.jpg` があることを照合します。`review/talking-novel-v2-source-review.txt` はUTF-8形式です。GitHub Actions「Build Talking Novel V2」でも両方を生成します。

`npm run dev` はポート5173で起動します。通常ブラウザの診断画面ではLayla未接続と表示します。Chromiumを利用できる場合は、ビルド後に `node scripts/check-offline.mjs` でヘッドレスのオフライン確認を実行できます。 `--characters` を加えると模擬LaylaとSQLiteを使うキャラクター管理の画面統合テストも実行します。`--scenarios` では世界観からルーム再開までの確認も追加されます。
