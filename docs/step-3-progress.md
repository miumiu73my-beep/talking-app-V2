# STEP 3 開発進捗

リモート `codex/step-2-foundation` の `81d2a176e12064c504a7667b32717635fb896073` を基点に `codex/step-3-characters` を作成。mainの最新先端は `34fcc085b2a95bdaebe1eb8418a858ed4804a95c`。初回のオフラインnpm ci、既存49テストと共通検査はNode.js 22.16.0で成功。

共通検査は architecture、test、typecheck、build、verify、review。

| STEP | 実装と検証 | コミット |
|---|---|---|
| [3-1](step-3-1.md) | モデル・スキーマ移行、共通検査・52テスト成功 | fbe186f801588da2cce6fa56481ec950e4c72dbc |
| [3-2](step-3-2.md) | 管理サービス、共通検査・55テスト成功 | af4a2a215c58a3ad37592a64cd7eb097af14f11d |
| [3-3](step-3-3.md) | キャラクター一覧、共通検査・57テスト成功 | 2fceba79250a58b3b921e12781f64c5540b8e7bb |
| [3-4](step-3-4.md) | 詳細プロフィール編集、共通検査・58テスト成功 | 964703a0a14ffd333e13a37a8cbe9f46e33c1128 |
| [3-5](step-3-5.md) | AU差分と継承、共通検査・59テスト成功 | 72dc675fd182ddbd0579eee7aa3cb8bad4a64200 |
| [3-6](step-3-6.md) | 画像と吹き出し、共通検査・61テスト成功 | 9423560775aafd8a8d126ba2108680b5af4aeccc |
| [3-7](step-3-7.md) | 操作権の選択部品、共通検査・63テスト成功 | 30027d23893ab6c2a38a27f433a7423a173995d8 |
| [3-8](step-3-8.md) | 設定のインポートとエクスポート、共通検査・66テスト成功 | d8868070d60e2d1938278275f5103e790bd51a74 |
| [3-9](step-3-9.md) | 操作性と表示負荷、共通検査・67テスト成功 | c7f0c044d005a845aff4e428ef1c262525476d5a |
| [3-10](step-3-10.md) | 統合検証・自己レビュー、共通検査・69テスト成功、Chromium・ZIP | c7ad9155495786b077ba83664c5684a282ae2876 |

STEP 3-10まで完了。未着手はSTEP 4以降。次工程へ配役コンポーネントを引き継ぐ。残事項は[統合レビュー](step-3-10.md)、端末確認は[実機手順](step-3-device-verification.md)。
