# STEP 2-3 内部構造

## 目的と範囲
STEP 2-2の起動画面を main → bootstrap → Application → UI の構成に分割する。各機能の責務、依存方向、外部接続の境界を予約する。STEP 2-4の永続化データ型・業務ID・スキーマ、2-5以降のSQLite・SDK実装はまだ定義しない。空の成功応答、架空のLLM、仮の保存データも作らない。

## ディレクトリと責務
| 場所 | 責務 | 直接依存を許可する先（自分自身を除く） |
|---|---|---|
| main.ts | DOMの入口 | bootstrap、style.css |
| bootstrap | 構成・注入 | application、ui、storage、adapters、core |
| ui | 画面・操作 | application、core |
| application | ユースケース、調停 | ports、各機能、core |
| application/ports | 外部機能の契約 | core |
| core | 共通の型・純粋処理 | なし |
| characters | 共通設定、AU差分、操作権 | core |
| scenarios | 世界観、配役、開始場面 | core |
| chat | 確定会話、候補、編集、分岐 | core |
| memory | 記憶選択、予算、ロア検索 | core |
| llm | プロンプト・出力解析・検証 | core |
| diagnostics | 計測集計 | core |
| storage | 永続化、復元、移行 | ports、core |
| adapters | SDK、DB、ファイル境界 | ports、core、Layla SDK |

applicationはportsを参照し、bootstrapが具象実装を渡す。storageは下位I/O契約を受け取る。業務機能同士は直接importせず、Applicationが必要な情報を渡す。coreを業務機能の寄せ集めにしない。共有データ型を置く場所はSTEP 2-4で決定。UIからports・storage・adaptersへ直接アクセスさせない。アプリ独自のdiagnosticsは従来の独立診断アプリと別。

## 今後の生成処理の設計
1. UIから入力と操作対象ルームをApplicationへ渡す。
2. Applicationがルーム、設定版、配役、履歴を取得し、memoryへ選択を依頼。
3. llmが固定指示、確定履歴、最新ロア、入力を構築。変更のない固定部分の順序・文字列を保持し、送信済み履歴と表示用本文を分離する。
4. ApplicationがLLM portで生成を開始。adapterがLayla SDKを呼び出す。単一の生成を調停し、途中で停止・エラーがあれば次の生成を始める前に状態を確認する。
5. llmが出力を解析し、操作権違反や不明話者を検証。明らかな違反は採用保留、地の文の違反は完全検出できない。chatが候補と確定履歴を区別する。
6. Applicationが保存成功を確認して確定状態をUIへ返す。保存失敗は未確定扱いとし、再試行・復元を可能にする。永続化と表示の不整合対策はSTEP 2-5で定義。

## キャッシュ・記憶の設計条件
- STEP 2-1bのTTFT結果を踏襲。固定設定は前方、可変ロアは後方、履歴は追記。過去の送信時の可変情報をどう保持するかは後続で検証し、古い設定が現設定を上書きしないルールを定義。
- 上限付近でまとめて履歴整理。重要記憶・操作権・原文の保存を優先。再生成・編集・分岐・設定変更に必要な再計算は許容する。
- SDKからmax_tokensの反映、正確なトークン数、キャッシュ命中は確認できていない。Mini-Appで架空の推論設定や速度保証をしない。
- 保存はSQLiteを主とするが、この工程ではデータを書き込まない。localStorageは重要データの正本にしない。IndexedDBの採否は実機検証後。

## 自動検査
`npm run architecture` はTypeScript ASTでsrcのimport/re-export/type import/リテラルdynamic importを抽出し、許可された依存方向・循環・ファイル存在を確認する。非リテラルdynamic import、require、別名import、未登録外部依存を禁止。SDK importはadaptersのみ。CSSは入口またはUI内のローカルCSSに限る。例外追加は設計書とテストを同時に更新する。
これは静的なソース依存検査であり、実行時のデータアクセス、DOM/ネットワーク直接利用、動的なコード実行や間接参照まで保証するセキュリティ境界ではない。実装レビューと後続の実機試験が必要。

## 完了条件
- 予約ディレクトリと責務文書を追加。
- 起動画面のmain、bootstrap、Application、UIを分離。
- architecture検査、否定例・循環検出のテスト、起動画面データのテストを追加。
- CIで型検査、ビルド、配布3ファイル検証、レビューTXT生成。
- 診断アプリとVer.1には変更を加えない。
- STEP 2-4で業務データ構造、バージョン・参照整合性・分岐モデルを定義する。実機起動確認は未実施。
