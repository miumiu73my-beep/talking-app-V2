# STEP A-0 開発準備の記録

[新ロードマップとA-1設計](roadmap.md) を今後の参照先とする。対象資料は添付「Talking Novel V2 コード分析と開発計画」。今回は文書とブランチのみ。実機試験、試験データ作成、製品コード変更は行っていない。

## 基点の確定

- 開始時のローカルは `work`、`34fcc085b2a95bdaebe1eb8418a858ed4804a95c`（STEP 2-3）。追跡変更・未追跡ファイルなし。開発記録はSTEP 2-2と2-3まで。元の参照を保持した。
- `origin`（miumiu73my-beep/talking-app-V2）から `codex/step-6-refinement-2` を取得。取得時の先端は `7556f3ed001375755562bc6f3f9d1f5da9c9ca1d` でClaudeの分析対象と完全一致。開始時のworkからは直系65コミット先、222ファイル差（追加14,186行、削除41行）。この差は既存開発分。
- 取得した先端からローカル `codex/step-a-preparation` を作成。編集前の追跡263ファイル、分析対象との差分ゼロ。直前の実装検証コミット `11e2d7f` との差はR11の記録1行。リモート変更なし。
- [STEP 6-10](step-6-10.md) → [R1〜6](step-6-refinement-progress.md) → [R7〜11](step-6-refinement-2-progress.md) を確認。[実機残件](step-6-refinement-2-device.md) はA-1以降へ継承。STEP 7の記憶とSTEP 8の編集・分岐は将来のF・Gで再検討する。

## Claudeの指摘と実装の照合

分析後の追加修正はない。以下は分析対象の時点で存在した機能・制約。パスは特記がなければ src/ 以下。

| 論点 | 確認結果と判断 |
|---|---|
| 断片形式と例 | application/chat-generation.ts の既定は number。llm/roleplay-prompt.ts と roleplay-output.ts には旧指示 baseline、人物番号、人物名＋日本語ラベルの3方式・解析2版がある。全方式がコード必須という解釈は誤り。行単位の制約は残る。AIが2人なら例は地の文・台詞・行動・台詞で心理はなく、1人なら最後の質問もない。全種類・全員の強制ではない。 |
| 入力と設定 | chat/composer.ts と buildRoleplay は自由入力・台詞・行動・心理・進行指示を区別。人物番号は担当指定時に付く。自由入力の意図は曖昧になり得る。core/domain/profile-preview.ts と textFields はJSONで改行をエスケープ。送信対象は選択された項目で、空欄省略あり。R7・R8で人物の名前だけの登録とAUブック簡素化は実施済み。 |
| 生成と停止 | adapters/layla-llm.ts は model、messages、signal を渡す。stop、max_tokens、サンプラー、テンプレート、思考切替の指定なし。reasoning は初動の検出には使い、本文には含めない。application/generate.ts には手動停止、通常180秒のタイムアウト、abort、遅延通知の無視、終了未確認時の再送防止がある。未実装は内容・長さによる自動停止。中断要求だけで端末側の終了は保証できない。 |
| 形式・代筆・履歴 | R9で質問後の台詞2件、同文3回、17項目に警告。R10で反応・集団行動の検査を追加（llm/control-validation.ts、reaction-check.ts）。自然文の誤判定は残る。application/saves.ts は明白な操作権違反を拒否。警告のみなら確認後に採用でき、修正した場合は修正文が sent に入る。解析はラベル除去や継続行の結合を行うが、語彙を自然な日本語に書き換える処理は見当たらない。 |
| 文脈・速度 | llm/request.ts は固定、確定履歴、可変指示、入力の順。llm/context-budget.ts は既定8192、手動変更可。本文バイト数÷3に余裕を加え超過時は送信拒否。quality-preset.ts の予約量は出力上限ではない。診断用推定は÷4。memory はREADMEのみで自動要約なし。ホストの設定やキャッシュ命中は推定値から確定できない。 |
| 保存・移植 | core/domain/dataset.ts は版6。SDK直接参照は adapters の5ファイル（型参照含む）。SQLiteStorage は SqlExecutor を注入できるが固定テーブルと PRAGMA user_version に依存。ネイティブ互換・バックアップ復元・画像移行・終了保証は実機で別途検証する。 |
| 診断 | application/diagnostic-session.ts は花・雨の短文用に通常の Saves に固定IDの合成診断ルームを作る。clear はログのみ。bootstrap/start.ts で通常利用と共有されるため、配役付きの隔離試験・初期化にはそのまま使えない。診断集計の再利用範囲はA-1参照。 |

[STEP 2-2](step-2-2.md) で max_tokens が効かなかったのは過去の環境。現行ホストの対応は未確定。R1の完了5件、TTFT中央値318ms、総時間中央値24,465msは診断混在の可能性があり、生成例の版やキャッシュ命中の証拠にならない。9B、量子化、派生モデル、DRY、否定表現、書式が日本語・代筆に与える影響は仮説。費用・署名条件・モデル適合性も移行決定前に再確認する。

## 検査

Node.js 24.22.3、npm 11.19.1、既存依存を使用（推奨・CIはNode 22.16.0。workと基点のロックファイルは同一）。

- `npm run check` 成功。architecture（依存・循環）、npm test（40ファイル合格）、build内のtypecheck（tsc --noEmit）、Vite本番ビルド（108モジュール）、verify（Layla用3ファイルとJS・CSS内包）すべて合格。
- 件数照合のため `node --experimental-strip-types --test --test-isolation=none test/*.test.js` も実行。142件合格、失敗・スキップ・中止0。R11と一致。
- 上記はクラウドでの自動検査。iOS・Laylaの推論、発熱、実際の停止・復旧、ブラウザ統合試験は今回未実施。会話・個人データの外部送信なし。
