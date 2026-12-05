# Talking Novel V2

Layla用ローカルLLMロールプレイMini-App（開発中）。

## 現在の段階
STEP 2-3: 内部構造・依存関係の設計。現時点の本体は起動確認用の画面のみ。生成・シナリオ管理・保存・移行は今後実装します。

- 本体: リポジトリ直下の `src/`、`public/`、`test/`
- SDK診断: `diagnostics/`（独立した既存Mini-App）
- 旧版: https://github.com/miumiu73my-beep/layla-talking-story-mini-app

## Codespaces
Node.js 22.16.0推奨（Viteには22.12以上が必要）。
```sh
npm ci
npm run check
npm run dev
```
ポート5173をプレビュー。ブラウザでは起動確認のみで、Laylaの推論を実行しません。
`npm run review` でレビュー用UTF-8 TXTを生成。

GitHub Actions「Build Talking Novel V2」で本体ZIPとレビューTXTを生成。SDK診断用のZIPとは別です。ZIP直下に index.html / app.json / icon.jpg があることを検証します。

詳細: [開発環境と検証結果](docs/step-2-2.md)

- [内部構造・依存関係](docs/step-2-3.md)
- `npm run architecture` でソースの依存方向と循環を検査。
