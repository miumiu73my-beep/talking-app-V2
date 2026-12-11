# STEP 4 開発記録

基点はリモート codex/step-3-characters の 45df221ea4beb9557a70c897d38444f3fdaa1a6d。STEP 2の81d2a176e12064c504a7667b32717635fb896073を含むことを確認。作業ブランチは codex/step-4-scenarios。Node.js 22.16.0、初回オフラインnpm ci、基点69テスト、共通検査成功。

共通検査は architecture、全テスト、typecheck、build、verify、review。

| STEP | 実装と検証 | コミット |
|---|---|---|
| [4-1](step-4-1.md) | モデルと版1/2/3互換、共通検査・69件成功 | f75e3cd5145984b347fca1fe3dfedfcceb1a4292 |
| [4-2](step-4-2.md) | 世界観・AU管理、共通検査・71件成功 | 785edecfd98098547449593280f35075f40991c1 |
| [4-3](step-4-3.md) | シナリオ管理基盤、共通検査・73件成功 | cb2f688a9d09a1c2fb3c5a84382b94b11a99e2de |
| [4-4](step-4-4.md) | シナリオ一覧と編集、共通検査・74件成功 | cc36b82283fc0d60c4d938d51b785b05a43d9e34 |
| [4-5](step-4-5.md) | 登場人物と操作権の保存、共通検査・75件成功 | 95125c4af320050aa87bf135f84a9cbc536b23d2 |
| [4-6](step-4-6.md) | 開始エピソード、共通検査・76件成功 | 9379bfff3ab2682e3cab1c6f50ecf0569cf9e119 |
| [4-7](step-4-7.md) | チャットルーム管理、共通検査・78件成功 | 828bb9484f21c70638a0f41be5c4449305a30082 |
| [4-8](step-4-8.md) | シナリオ設定の持ち運び、共通検査・81件成功 | 26563e3bd6b73c37c1bc6179b382e27da2dba93f |
| [4-9](step-4-9.md) | ホームと画面切替、共通検査・82件成功 | 4a6861d5da65c0c8572a2645ae9d5bb9e599af6f |
| [4-10](step-4-10.md) | 統合検証・レビュー、共通検査・84件成功、Chromium・ZIP | b76a264dbeb9f9f1d6bc66232f2ded7e90380cae |

STEP 4-10まで完了。次はSTEP 5。実機結果は未検証。課題と引き継ぎは[統合記録](step-4-10.md)、試験手順は[実機手順](step-4-device-verification.md)。
