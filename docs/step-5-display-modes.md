# STEP 5 チャット表示の確認資料

チャットメニューの「表示モード」で切り替える。元の会話、時系列、保存済みの送信記録を共通に参照する。表示設定はルーム別にアプリを開いている間保持する。

| 表示 | 確認する点 | 合成データの画面 |
|---|---|---|
| チャット | AI側は左、ユーザー側は右。人物の色とアイコンで区別。行動・心理は別書式、ナレーションは中央。 | `review/chat-modes/chat.png` |
| 小説 | 横幅を絞った serif の本文、吹き出しのない連続した段落、話者名と元の改行。 | `review/chat-modes/novel.png` |
| シンプル | 話者名と本文を中心に表示。アイコンと背景画像の読み込みを抑える。 | `review/chat-modes/simple.png` |

画像は834px・ライトモードの開発用MockをChromiumで撮影したもの。全幅テストでは同じメッセージDOMが維持されることを確認する。配布ビルドの初期状態はLayla未接続。

```sh
npm run build
node node_modules/vite/bin/vite.js build --mode chat-mock --outDir review/chat-mock
TNV_CHAT_MOCK_HTML=review/chat-mock/index.html TNV_CHAT_SCREENSHOTS=review/chat-modes node scripts/check-offline.mjs --chat
```
