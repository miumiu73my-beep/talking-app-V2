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
コミット 39a7fd9060f8ac80e234b694e0eeea239db66f67

## R9　End examples at the question and check long responses

roleplay-prompt と quality-preset で現在の入力への反応を一度に限定し、必要な人物・描写だけを選ぶ指示に整理。書式例は質問後の地の文を先頭へ移動。control-validation で疑問符で終わる台詞の後さらに台詞が2つ続く、同じ本文が3回出る、17項目に達する場合は警告。反復テストで三点リーダーが正規化でピリオドに変わる見逃しを確認し、末尾の句読点を後ろから比較対象外にして再合格した。原文は保持する。

ChatGeneration の180秒は維持。Generate のタイムアウト経路で3,436文字を2回に分けて受信し、短縮した試験タイマーで停止。遅延到着を無視し、原文保存、採用禁止、再読込後の停止ゲート、ホスト再起動確認後の同一入力再試行を検証。実際の180秒経過とネイティブ停止は未測定。文字数による強制停止や自動再生成は行わない。

共通検査合格、テスト137件。次はR10。
コミット 1d86a3a6676d4579e3ef37b7602769b3541f7582

## R10　Flag unprovided reactions and implied group decisions

roleplay-prompt に声・表情・全員での行動を補わない指示を追加。reaction-check に自然文の確認を分離し、既入力・質問・推測と未入力の断定を区別した。自己レビューで疑問文に先行する断定も検査するよう修正。両出力形式と候補修正後の再検証を確認。自動採用の保留と明確な違反の拒否を維持。[判定仕様と限界](step-6-control-validation.md)参照。

共通検査合格、テスト141件。次はR11。
コミット 3b1bfea310561f70d4a3186312e3ca2a5286d032

## R11　Verify simplified books and generation safeguards end to end

scripts/check-offline.mjs と character-transfer.test.js で長文入力と詳細切替、紹介・口調の再読込、画像縮小、AU保存失敗と再試行、人物JSONの往復と改変拒否、模擬Laylaのリクエスト中のブックと既存ルームの分離を検証した。Chromium 390・620・834・1194px、明暗、オフライン起動とページ外部通信なし、IME、保存再試行、候補修正・破棄、自動採用、停止と再起動ゲート、5,200件の履歴表示窓が合格。実際のiOSキーボードと端末内推論は未検証。

自己レビューでAU登録後の「保存済み」が追加入力後も残る表示を直し、未保存表示の検査を追加。比較欄のJSONを項目別の表示に変更。狭幅の人物編集中は重複した作成ボタンを隠し、全検査を再実行。SDK・依存関係・スキーマは変更なし。外部レビュー未実施。残件は[実機手順](step-6-refinement-2-device.md)に記載した生成長・反復・代筆・速度・タイムアウト後の停止と復旧。

共通検査合格、テスト142件。次は実機再検証。STEP 7は未着手。
コミット 11e2d7f5c1464e6999e037d871583e784edb5e00
