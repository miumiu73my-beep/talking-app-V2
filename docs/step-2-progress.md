# STEP 2 開発進捗

基点は最新mainの `34fcc085b2a95bdaebe1eb8418a858ed4804a95c`。作業ブランチは `codex/step-2-foundation`。STEP 2-1・2-1b・2-2・2-3は実施済み。

| STEP | 状況 | 検証 | コミット |
|---|---|---|---|
| [2-4](step-2-4.md) | データモデル・読込検証を実装 | 共通検査・21テスト | 150a30beb8d4aaf76f9bcff313b01e10fa261d12 |
| [2-5](step-2-5.md) | SQLite・差分・保存状態を実装 | 共通検査・28テスト | 61afd9feb0dafa149de9ba8ac509e7a5151e21b5 |
| [2-6](step-2-6.md) | バックアップ・復元を実装 | 共通検査・33テスト | 2b5f9e8bb66a662505ddabdacfd60facbdc1b2d6 |
| [2-7](step-2-7.md) | 旧版JSON移行を実装 | 共通検査・37テスト | e43ceb8970d8b95bba991af8312c3d431da7df30 |
| [2-8](step-2-8.md) | Laylaストリーム・停止・候補基盤を実装 | 共通検査・42テスト | 617ee4196cab05169f097cb46a24fdc3b86d88ae |
| [2-9](step-2-9.md) | 本体診断画面・計測を実装 | 共通検査・47テスト | e8d7cc5668f254bdd5dc5ccfd6a448d31359575f |
| [2-10](step-2-10.md) | 統合検証・レビュー・配布成果物 | 共通検査・49テスト、オフライン、ZIP | 9e762c67a14b7565b20085f0d8016dcc5f91b79b |

初回の通常環境ではネットワークとesbuildの実行が制限された。準備済みnpmキャッシュを使う権限付きオフライン `npm ci` が成功した。STEP 2-10まで完了。未検証・引き継ぎは[統合レビュー](step-2-10.md)と[実機手順](layla-device-verification.md)に記録した。STEP 3は未着手。

共通検査は architecture、test、typecheck、build、verify、review。
