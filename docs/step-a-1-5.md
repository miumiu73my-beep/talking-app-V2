# STEP A-1-5　統合検証・Layla配布

基点は fbfa9b8b317f1ba707fc6590a47a329a5771d9da。アプリ本体は変更せず、検査スクリプトと文書を更新した。[配布先](https://github.com/miumiu73my-beep/talking-app-V2/tree/distribution/step-a-1-5) の talking-novel-v2-layla.zip を使う。[実機手順書](step-a-1-6-guide.md) は次工程用。実機の測定は未実施。

## 通常生成の回帰

STEP 6-R11（7556f3ed001375755562bc6f3f9d1f5da9c9ca1d）を別ディレクトリでビルドし、同じ模擬Laylaで通常チャットを実行。5件のブリッジ要求の cmd と data が文字列単位で一致。プロンプト、入力変換、ChatGeneration、依存ロックに差分なし。

- generate.ts は生成通知にSDK終了区分を追加。停止・解析・候補保存は同じ。
- ports/llm.ts は任意の版取得と終了区分の型を追加。
- layla-llm.ts は比較用の版取得と結果の終了区分を追加。送信引数、ストリーム、終了確認条件に変更なし。
- metrics.ts は既存の中央値関数を公開。計算式は同じ。

## 検査記録

Node.js 22.16.0で174件合格。型、依存境界、ビルド、Layla構成も合格。Chromiumで合成データのみを使用し、単発、簡易、中断・再読込・再開、履歴、集計、盲検評価とスキップ、3形式の保存、通常履歴の除外、初期化を確認。比較中の手動停止・推論終了未確認時の再開禁止はSQLite自動テストで確認した。

標準25件と詳細125件は5場面・25入力を画面から自動実行。連番付き応答と保存したJSONの原文・順序・形式判定・TTFT・保存時間を全件照合し、欠落・重複なし。模擬応答のため実機の性能評価には使わない。

## 再検査

npm run check と npm run package:layla を実行し、ZIP直下の3ファイルと展開内容を照合する。展開した index.html を TNV_IMPORT_HTML に指定して node scripts/check-offline.mjs --roleplay で再検査できる。R11のHTMLで TNV_RECORD_BASELINE に一時ファイルを指定して模擬要求を記録し、現行版で TNV_COMPARE_BASELINE に同じファイルを指定すると通常送信も比較する。配布物に検査用ファイルは含めない。
