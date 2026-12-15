# STEP 6 追加修正の記録

基点 codex/step-6-refinement faf3ec73ef99c602b724c8f92209c20d0355fdeb。作業先 codex/step-6-refinement-2。Node 22.16.0、SDK 7.8.1、スキーマ版6を維持。基点132件合格。各工程の共通検査は architecture、test、typecheck、build、verify、review、package:layla と差分の自己レビュー。実機は別途確認する。

## R7　Simplify character creation and preserve profile details

character-editor と character-catalog で名前だけを必須にし、任意のブックは既存 notes を単一欄で編集。description、口調、別名、タグなどは詳細に保持し、原文を自動分類しない。新規アイコンは CharacterImages.prepare で縮小、書込、読戻しを行い Characters.create の人物保存と同時に参照を確定。既存人物の画像変更は従来どおり選択時に保存。

長文の送信用プロフィール反映、過去ルームの不変性、無効名、画像読戻し失敗を検査。保存失敗時のコピー・退避が無効化される点を直し再検証。画像ファイルとSQLiteは別媒体のため、保存失敗時に未参照ファイルが残る可能性がある。

共通検査合格、テスト134件。次はR8。
コミット 582b3c9e0e379fec3e86fa4e498c7afce2e4235f

## R8　Simplify AU books with explicit inheritance and copy semantics

variant-editor で対象AUと自由記述を前に出し、個別項目の継承、複製・削除、AU登録を折りたたんだ。保存済みの共通設定と適用後の表示を比較できる。profile.variantBook は版6の notes に合わせ、空の追記は null で継承、追記時は保存済みの共通文を一度だけコピー、置換は空文字も有効とした。追記後は独立した全文として再編集できる。未保存の共通文はコピーに含まれない。

共通文の変更と古い差分の競合を検出し、保存中の追加入力を抑止。再試行は保留中の保存を完了してから同じ差分を再表示。既存の個別上書き・過去ルームの保護をテストした。

共通検査合格、テスト135件。次はR9。
