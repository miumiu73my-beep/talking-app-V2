# Talking Novel V2

Layla用ローカルLLMロールプレイMini-App（開発中）。

## 現在の段階

[新ロードマップ STEP A〜H](docs/roadmap.md) に移行し、従来のSTEP 7以降は保留します。[A-0 開発準備](docs/step-a-0.md)、[A-1-1 内蔵テストデータ](docs/step-a-1-1.md)、[A-1-2 試験専用保存とデータ分離](docs/step-a-1-2.md) が完了しました。合成シナリオ5本から試験ルームを作成・復旧する内部処理を備えています。画面からの作成と自動実行は次のA-1-3で実装予定です。

## STEP 6までの実装と記録

STEP 6では、保存済み入力からLayla本体で選択したローカルモデルへ送信し、生成候補を確認・採用できます。通常ブラウザではLayla未接続と表示します。修正前のiPadで利用者が生成と保存を確認しました。今回の修正版は実機再検証待ちです。

- [R7〜R11の修正記録](docs/step-6-refinement-2-progress.md)
- [簡易ブックと生成品質の再検証](docs/step-6-refinement-2-device.md)
- [実機報告後の修正記録](docs/step-6-refinement-progress.md)
- [再検証と旧版復帰の注意](docs/step-6-refinement-device.md)
- [プロンプト比較仕様](docs/step-6-prompt-comparison.md)

- [STEP 6の進捗とコミット](docs/step-6-progress.md)
- [STEP 6の統合検証と自己レビュー](docs/step-6-10.md)
- [実機確認・スキーマと旧版復帰](docs/step-6-device-verification.md)
- [プロンプト仕様](docs/step-6-prompt-specification.md)
- [出力形式](docs/step-6-output-format.md)
- [操作権検証](docs/step-6-control-validation.md)
- [STEP 5の進捗・設計書](docs/step-5-progress.md)
- [STEP 5の統合検証・自己レビュー](docs/step-5-10.md)
- [STEP 5の実機確認・旧版復帰](docs/step-5-device-verification.md)
- [チャット表示モードの確認](docs/step-5-display-modes.md)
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

`npm run dev` はポート5173で起動します。通常ブラウザの診断画面ではLayla未接続と表示します。Chromiumを利用できる場合は、ビルド後に `node scripts/check-offline.mjs` でヘッドレスのオフライン確認を実行できます。 `--characters` を加えると模擬LaylaとSQLiteを使うキャラクター管理の画面統合テストも実行します。`--scenarios` では世界観からルーム再開までの確認も追加されます。`--chat` ではチャット、入力、保存復旧、3種類の表示も検証します。`--roleplay` では模擬Laylaブリッジで送信、候補採用、停止、再読込も確認します。開発用Mockの起動手順は表示モードの確認資料にあります。
