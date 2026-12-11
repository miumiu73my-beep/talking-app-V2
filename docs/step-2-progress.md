# STEP 2 開発進捗

基点は最新mainの `34fcc085b2a95bdaebe1eb8418a858ed4804a95c`。作業ブランチは `codex/step-2-foundation`。STEP 2-1・2-1b・2-2・2-3は実施済み。

| STEP | 状況 | 検証 | コミット |
|---|---|---|---|
| [2-4](step-2-4.md) | データモデル・読込検証を実装 | architecture、test、typecheck、build、verify、review | 150a30beb8d4aaf76f9bcff313b01e10fa261d12 |
| [2-5](step-2-5.md) | SQLite・差分・保存状態を実装 | 共通検査 | 61afd9feb0dafa149de9ba8ac509e7a5151e21b5 |
| [2-6](step-2-6.md) | バックアップ・復元を実装 | 共通検査 | 2b5f9e8bb66a662505ddabdacfd60facbdc1b2d6 |
| [2-7](step-2-7.md) | 旧版JSON移行を実装 | 共通検査 | e43ceb8970d8b95bba991af8312c3d431da7df30 |
| [2-8](step-2-8.md) | Laylaストリーム・停止・候補基盤を実装 | 共通検査 | 617ee4196cab05169f097cb46a24fdc3b86d88ae |
| [2-9](step-2-9.md) | 本体診断画面・計測を実装 | 共通検査 | この行の追加コミット |
| 2-10 | 次の工程 | 未実施 | |

初回の通常環境ではネットワークとesbuildの実行が制限された。準備済みnpmキャッシュを使う権限付きオフライン `npm ci` が成功した。次は統合検証・自己レビューと配布成果物の作成を行う。
