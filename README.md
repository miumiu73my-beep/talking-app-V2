# Talking Novel V2

Layla用ローカルLLMロールプレイMini-App（開発中）。

## STEP F-3　会話の抜粋の比較版（実機評価待ち）

**[Layla用完成済みZIP](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-f-3/talking-novel-v2-f-3-layla.zip)** ・ [試験手順と合格条件](docs/step-f-3.md)

AI要約の代わりに会話の抜粋を比較します。通常チャットの自動抜粋は既定無効です。「設定」→「比較試験」→「会話の抜粋の比較 F-3 を開始」を1回押し、計6生成で終了します。F-5は模擬SDKで再検証済みです。

固定メモの編集で誤記の訂正と物語上の変更を区別できます。直前の採用応答は「原文・操作」から取り消せます。子分岐に引き継いだ応答は保護します。F-4は保留し、固定メモを除く固定設定が概算2000を超え、文脈長12288でも足りない場合に再開します。STEP Gの残りは未着手です。

## 過去の記録　STEP F　F-2 AB評価確定・F-5先行統合検証

F-1のbatch方式は正式採用を維持し、F-2の固定メモは条件付き完了です。[AB実機比較](docs/step-f-2.md)は4件とも生成・採用できましたが、両案で受領者の混同と未確定情報の追加が残りました。案A・Bの通常チャットへの採用は見送りました。正しい記憶を送っても活用に課題があるため、F-3のAI履歴要約とF-4のキーワード挿入は保留します。

[F-5先行統合検証](docs/step-f-5.md)で既存の100ターン試験を拡張し、送信範囲、訂正、再試行、保存復元を確認しました。STEP F全体は未完了です。アプリ本体に変更はなく、**現在のF-2 AB版をそのまま利用できます。再インポート・新規実機生成は不要です。**

## STEP F-2　固定メモ・記憶活用比較

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-f-2-ab/talking-novel-v2-f-2-ab-layla.zip)** ・ [固定メモの使い方と実機試験](docs/step-f-2.md)

「チャットメニュー」→「固定メモ」で登録・編集・撤回できます。公開発言の「原文・操作」→「記憶に追加」から根拠を残せます。確認した有効なメモだけを固定設定の末尾に送ります。

「設定・データ管理」→「診断」→「比較試験」で過去の結果を参照できます。補助指示は試験限定です。

## 旧版 STEP F-1　履歴の一括整理

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-f-1/talking-novel-v2-f-1-layla.zip)** ・ [実機試験の手順と結果の読み方](docs/step-f-1.md)

通常チャットでは確定履歴を加えた概算が文脈の70%を超えると、50%を目標に古いターンを送信対象から外します。表示・保存・バックアップの履歴は残ります。実機評価に合格し、batch方式を正式採用しました。再試験は不要です。

## 旧版 STEP E-4　設定機能総合試験

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-e-4/talking-novel-v2-e-4-layla.zip)** ・ [実機試験の手順と結果の読み方](docs/step-e-4.md)

**STEP Eは条件付き完了です。** E-4の実機試験では3/3件の生成が完了し、2/3件を採用しました。登録・配役・AU・設定と履歴の送信検査は全件成功しました。通常設定の2回目に残った応答品質の課題を[開発記録](docs/step-e-4.md)にまとめました。

## 旧版 STEP E-3　配役・ルーム作成手順の簡素化

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-e-3/talking-novel-v2-e-3-layla.zip)** ・ [使い方と操作数の比較](docs/step-e-3.md)

シナリオの「会話を始める」から、新しいルームを開けます。配役が足りない場合は「登場人物」で各人物の「自分」「AI」「操作禁止」を選んでください。自分もAIも複数人を担当できます。名前やエピソードを変えて始めるには「操作」→「新規ルーム」、既存の会話には「再開」を使います。

## 旧版 STEP E-2　世界観・シナリオ設定の簡素化

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-e-2/talking-novel-v2-e-2-layla.zip)** ・ [使い方と旧版の項目対応](docs/step-e-2.md)

世界観は名前だけ、シナリオは名前と所属する世界観だけで保存できます。世界観の説明、シナリオの概要、全エピソード共通の開始場面は任意です。従来の細かな設定は「詳細設定」に残っています。エピソードごとのイントロは「開始エピソード」で編集できます。

## 旧版 STEP E-1　キャラクターブックの簡素化

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-e-1/talking-novel-v2-e-1-layla.zip)** ・ [変更点と互換性](docs/step-e-1.md)

「キャラクター」→「＋ 新規作成」から名前だけで保存できます。アイコン、キャラクター設定（自由記述）、口調、一人称、台詞例は任意です。必要に応じて「詳細設定」を開いてください。既存の設定はそのまま使えます。

[STEP Dは条件付き完了](docs/step-d-4.md)。今後の本体開発の基準モデルは HauhauCS版 Qwen3.5-9B Q4_K_M です。

## 旧版 STEP D-4　日常会話・履歴管理の実機統合検証

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-d-4/talking-novel-v2-d-4-layla.zip)** ・ [試験手順と結果の読み方](docs/step-d-4.md)

実機試験13件の生成・最終採用と長期履歴の自動省略、87/87件の保存保持を確認しました。再生成は不要です。

## 旧版 STEP D-3　長い会話の文脈予算管理

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-d-3/talking-novel-v2-d-3-layla.zip)** ・ [仕様と検証記録](docs/step-d-3.md)

応答予約を含めて予算を超える場合だけ、古いターンから送信対象外にします。会話の表示・保存・バックアップは維持します。「チャットメニュー」→「生成の詳細設定」→「送信プレビュー」で、保存済み入力に対する使用量の概算と送信範囲を確認できます。

## 旧版 STEP D-2　操作権・返答待ち・指定話者の判定

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-d-2/talking-novel-v2-d-2-layla.zip)** ・ [変更点と回帰検査](docs/step-d-2.md)

通常チャットで、公開入力で選んだ道への言及と新しい行動の代筆を区別します。疑問符がない質問や「海斗さんだけ」のような話者指定も検査します。警告がある候補は自動採用を保留し、明確な操作権違反は採用できません。実機原本は未照合で、抜粋と模擬Laylaで確認しました。

## 旧版 STEP D-1　日常会話の操作を減らす

**[Layla用完成済みZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-d-1/talking-novel-v2-d-1-layla.zip)** ・ [使い方と検証記録](docs/step-d-1.md)

「チャットメニュー」で「警告のない候補を自動採用」をオンにすると、検査を通った応答を自動で採用・保存し、そのまま次の入力に進めます。オフで手動採用に戻ります。選択はルームごとに保存されます。

「生成の詳細設定」の「自然文プロンプト」で A-2-4.3（既定）・A-2-4.2・A-2-4.1 を切り替えられます。STEP Aは条件付き完了とし、STEP B・Cは保留してLaylaを継続します。

## 旧版 STEP A-5-3　追加修正②　試験の継続と結果コピー

**[Layla用ZIPを直接ダウンロード](https://raw.githubusercontent.com/miumiu73my-beep/talking-app-V2/distribution/step-a-5-3-auto2/talking-novel-v2-a-5-3-auto2-layla.zip)** ・ [自動試験の手順と記録](docs/step-a-5-3.md)

STEP Aは条件付き完了。10ターンの再生成は不要です。「設定・データ管理」→「診断」→「比較試験」で通常チャット総合試験の履歴を選び、Markdown・JSONの保存またはコピー、要約コピーを利用できます。

試験中の参考警告は試験専用の手動採用として区別し、採用不可の応答は履歴から外して次の入力へ進みます。通常チャットの採用制限は維持しています。以下は過去の手順です。

## これまでの経過

[新ロードマップ STEP A〜H](docs/roadmap.md) に移行し、従来のSTEP 7以降は保留します。[A-0 開発準備](docs/step-a-0.md)、[A-1-1 内蔵テストデータ](docs/step-a-1-1.md)、[A-1-2 試験専用保存とデータ分離](docs/step-a-1-2.md)、[A-1-3 比較試験画面と自動実行](docs/step-a-1-3.md)、[A-1-4 診断結果の記録・比較・書き出し](docs/step-a-1-4.md) まで完了しました。[A-1-5 統合検証・配布](docs/step-a-1-5.md) を実施しました。[A-1-6 標準試験結果](docs/step-a-1-6.md)を記録し、[A-1-7 評価機能・試験条件の改善](docs/step-a-1-7.md)まで完了しました。[A-2-0-1 暫定サンプラーの比較試験準備](docs/step-a-2-0-1.md)の後、[A-2-0-3 実機予備試験15件](docs/step-a-2-0-3.md)を記録し、[A-2-1 会話主体の自然文方式](docs/step-a-2-1.md)を実装しました。

[A-2-1の実機評価](docs/step-a-2-1-device.md)を暫定合格とし、[A-2-2 ユーザー入力方式](docs/step-a-2-2.md)を実装しました。

[A-2-2の実機評価](docs/step-a-2-2-device.md)で新入力を暫定採用し、[A-2-3 生成停止・出力長制御](docs/step-a-2-3.md)を実装しました。

[A-2-3の実機評価](docs/step-a-2-3-device.md)で停止A-2-3.1を暫定採用し、[A-2-4 プロンプトの簡素化](docs/step-a-2-4.md)を実装しました。[実機評価は条件付き合格](docs/step-a-2-4-device.md)です。

[A-2-4 追加修正①](docs/step-a-2-4-2.md)でプロンプト A-2-4.2 と話者解析 speaker-2 を追加しました。原文の形式遵守・話者識別と、改行などを解析で復元できた件数を分けます。[追加修正①の実機評価](docs/step-a-2-4-2-device.md)を受けてA-2-4は条件付き完了としました。speaker-2を暫定採用し、両プロンプトを維持します。

## STEP A-5-2　操作権検出・停止と評価の最終調整（過去の手順）

**[A-5-2 Layla用ZIPをダウンロード](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-5-2/talking-novel-v2-a-5-2-layla.zip)** ・ [iPad実機試験手順](docs/step-a-5-2-guide.md) ・ [修正・検証記録](docs/step-a-5-2.md)

今回の新規生成は **F10の10件だけ** です。Layla本体はA-5-1と同じHauhauCS版Q6_K、Temperature 0.82、動的温度幅0の設定を維持します。モデルはZIPに含まれません。

1. 「設定・データ管理」→「診断」→「比較試験」→「重点試験 A-5-2」を開きます。
2. 旧データが残っていれば「A-5-1の保存結果を再評価（生成なし）」を押します。旧集計・当初判定・人手評価を保持し、A-5-2.1の判定を別に保存します。過去の320件は再生成しません。
3. 「F10 重点試験を準備」を選択し、本体設定を照合して開始します。終了後にMarkdownとJSONを書き出します。著しい発熱、メモリ不足、SDK終了未確認時は中止してください。

自然文 A-2-4.1、入力 A-2-2.1、speaker-2、P2、standardを維持し、F10で停止・評価 A-5-2.1 を使います。原文・停止による除外・採用候補の残存、本人名付きの入力反復、既出の選択や行動への参照を区別します。通常チャットの既定設定と既存ルームは維持します。

## STEP A-5-1　総合評価（計測完了）

[実機評価の報告](docs/step-a-5-1-device.md)では標準比較の総時間中央値はG0が19227 ms、G1が4539 ms、詳細比較はG0Dが22186 ms、G1Dが6396 msでした。G0DではSDK終了記録のないタイムアウトが2件ありました。連続会話は20/20成功し、心の声の送信検査で本文・固有語の混入はありませんでした。320件の原文はCodex側で未照合です。

G1Dの採用候補で自動判定が見逃した新規代筆があり、話者識別や返答待ちにも課題が残ります。現時点では **Layla継続を推奨し、ネイティブ化は保留** します。STEP Aの最終判定はA-5-2実機結果を待ちます。

[旧配布版 A-5-1](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-5-1/talking-novel-v2-a-5-1-layla.zip) ・ [旧試験手順](docs/step-a-5-1-guide.md) ・ [開発記録](docs/step-a-5-1.md) ・ [Laylaの制約](docs/step-a-5-1-layla.md)

## STEP A-4-2　HauhauCS 9Bの量子化比較（条件付き完了）

[実機評価40件](docs/step-a-4-2-device.md)ではQ0とQ1が各20/20成功しました。形式遵守は12/20と16/20、解析後の話者識別は14/20と18/20、総時間中央値は7225 msと7646 msです。自動判定で操作権違反は両方0件でしたが、ユーザーの選択を先取りした疑いが残ります。量子化による因果関係や統計的優位性は未確定です。

A-4全体を条件付き完了とし、iPad Pro M5の総合評価にはQ6_Kを選びました。Q4_K_Mは軽量な予備候補です。iPhoneの4Bは未比較です。Gemma、日本語調整版などの追加比較は保留します。

[旧配布版 A-4-2 のLayla用ZIP](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-4-2/talking-novel-v2-a-4-2-layla.zip) ・ [旧試験手順](docs/step-a-4-2-guide.md) ・ [開発記録](docs/step-a-4-2.md)

## STEP A-4-1 Qwen3.5-9Bのモデル比較（条件付き完了）

[実機評価](docs/step-a-4-1-device.md)ではM0が20/20、M1が17/20成功しました。解析後の話者識別は16/20と10/17です。M1の失敗3件はユーザーの台詞の開始2字で停止し、採用候補が空になりました。SDK終了が記録され、クラッシュは報告されていません。**M0を比較の基準に暫定採用**し、M1の記録は保持します。評価器と停止処理の課題は回帰試験候補として記録しました。

[旧配布版 A-4-1 のLayla用ZIP](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-4-1/talking-novel-v2-a-4-1-layla.zip) ・ [旧試験手順](docs/step-a-4-1-guide.md) ・ [開発記録](docs/step-a-4-1.md)

## STEP A-3-2 Temperatureの比較（暫定完了）

[実機報告](docs/step-a-3-2-device.md)ではT0・T1とも20/20成功。操作権違反は原文で0件と2件、採用候補で0件と1件でした。実行順25では結の台詞を除外でき、26では名前と台詞が別行で候補に残りました。指定の試験ファイルを取得できず、原文は未照合です。**A-3全体は条件付き完了**とし、Temperature 0.82、動的温度幅0を暫定採用します。未比較の設定はモデル選定後、必要に応じて検証します。

[旧配布版 A-3-2 のLayla用ZIP](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-3-2/talking-novel-v2-a-3-2-layla.zip) ・ [旧試験手順](docs/step-a-3-2-guide.md) ・ [開発記録](docs/step-a-3-2.md)

## STEP A-3-1 動的温度幅の比較（暫定完了）

[実機報告](docs/step-a-3-1-device.md)は両条件20/20成功。S0とS1の順に形式遵守・厳密な話者識別が12/20と14/20、解析後の話者識別が14/20と16/20、進行指示遵守が1/6と2/6でした。自動判定の操作権違反は両条件0件ですが、実行順6の結の台詞の見逃しと32の道順の先取りが報告されています。動的温度幅0を以降の比較で暫定採用し、優位性や因果関係は未確定とします。

[旧配布版 A-3-1 のLayla用ZIP](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-3-1/talking-novel-v2-a-3-1-layla.zip) ・ [旧試験手順](docs/step-a-3-1-guide.md) ・ [開発記録とSDKの設定対応表](docs/step-a-3-1.md)

## STEP A-2-6 心の声の送信比較（送信除外合格）

[実機報告](docs/step-a-2-6-device.md)は両条件とも10/10成功。P2は直後と次の公開入力で送信列への本文・固有語の混入が各0/5、公開入力は5/5保持。P1では完全一致で拾えない反応と直前のAI応答を通じた持ち越しが報告されました。A-2全体を暫定完了とし、比較の基準にP2を暫定採用します。話者識別、進行指示遵守、操作権の検出漏れは継続課題です。

**[旧配布版 A-2-6 のLayla用ZIP](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-6/talking-novel-v2-a-2-6-layla.zip)** ・ [iPad実機試験手順](docs/step-a-2-6-guide.md) ・ [開発記録](docs/step-a-2-6.md)

「設定・データ管理」→「診断」→「比較試験」→「心の声の送信比較 A-2-6」で、P1（未発声と明示して本文を送る）とP2（本文を除外）を比較します。共通の自然文 A-2-4.1 で、5場面それぞれ心の声の直後と次の公開入力を連続生成します。各10件、最大20件。履歴から再開でき、JSON・Markdownで送信検査と応答を別に確認できます。

通常チャットの既定は従来どおりです。ルーム別に「生成の詳細設定」→「送信プレビュー」→「心の声の送信」でP2を選べます。「生成設定を保存」で次回も維持します。入力モード「心理（心の声）」の原文は履歴・バックアップに残ります。P2で心の声だけを入力した場合は固定の中立指示を送ります。自由入力や既存のAI応答に含まれた内容は除去しません。

## STEP A-2-5 総合比較（条件付き完了）

[実機結果](docs/step-a-2-5-device.md)は75/75生成完了。R11、自然文 A-2-4.1、A-2-4.2 の順に原文の操作権違反は3・0・1件、候補は3・0・0件、総生成時間中央値は19651・5666・6068msでした。検出漏れと誤検出があり、統計的優位性や因果は未確定です。A-2-4.1を次の比較の基準に暫定採用し、他の2条件も残しています。

**[旧配布版 A-2-5 のLayla用ZIP](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-5/talking-novel-v2-a-2-5-layla.zip)** ・ [実機試験手順](docs/step-a-2-5-guide.md) ・ [開発記録](docs/step-a-2-5.md)

「設定・データ管理」→「診断」→「比較試験」→「総合比較 A-2-5」で、A（R11番号方式）、B（自然文 A-2-4.1）、C（自然文 A-2-4.2）を同じ5場面・各5入力で比較します。1条件25件、最大75件。配役登録は不要です。「中断」で保存し、試験履歴から再開できます。Layla本体の設定は全条件でそろえてください。

共通評価器 A-2-5.1 は括弧なし台詞の検出を追加しました。過去の判定を保持し、評価器の変更と生成品質を区別します。実行順と原文を含むJSON、集計と例を含むMarkdown、集計CSVを保存できます。

## 旧版

[旧配布版のLayla用ZIP（A-2-4.2）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-4-2/talking-novel-v2-a-2-4-2-layla.zip) ・ [10生成の実機操作手順](docs/step-a-2-4-2-guide.md)

「診断」→「比較試験」→「プロンプトの修正を比較」で「前版 A-2-4.1で5回」「修正版 A-2-4.2で5回」の順に実行します。「港の朝」v2、自然文、入力A-2-2.1、停止A-2-3.1、アプリ文脈長8192は共通です。Layla本体のDRY multiplier 0、動的温度幅0.5を維持します。

通常の自然文チャットでは配役から簡潔な指示を組み立て、人物設定や履歴を維持します。試験では送信文字数と停止記録を比較し、自動判定・再評価・任意の人手評価を分けて保存します。

[旧配布版のLayla用ZIP（A-2-4）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-4/talking-novel-v2-a-2-4-layla.zip) ・ [当時の操作手順](docs/step-a-2-4-guide.md)

[旧配布版のLayla用ZIP（A-2-3）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-3/talking-novel-v2-a-2-3-layla.zip) ・ [当時の操作手順](docs/step-a-2-3-guide.md)

自然文ではユーザーへの返答待ちやユーザー専用の台詞を検出し、採用候補と受信原文を分けます。通常の返信量は200〜350字前後を目安とし、句点や台詞の終端を優先します。SDKの終了を確認できない場合は再送できません。候補の短縮だけでは推論時間の短縮は判断できません。

[旧配布版のLayla用ZIP（A-2-2）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-2/talking-novel-v2-a-2-2-layla.zip) ・ [当時の操作手順](docs/step-a-2-2-guide.md)

通常チャットの未設定時は自然文が既定です。保存済みの出力形式を優先します。「チャットメニュー」→「生成の詳細設定」→「送信プレビュー」→「出力形式」から切り替えられます。自然文では台詞・行動・心の声・進行指示・自由入力を区別して送信します。心の声も同じモデルに渡るため、内容の漏出を完全には防げません。

[旧配布版のLayla用ZIP（A-2-1）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-1/talking-novel-v2-a-2-1-layla.zip) ・ [当時の操作手順](docs/step-a-2-1-guide.md)

[旧配布版のLayla用ZIP（A-2-0-1）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-2-0-1/talking-novel-v2-a-2-0-1-layla.zip) ・ [当時の操作手順](docs/step-a-2-0-1-guide.md)

[旧配布版のLayla用ZIP（A-1-5）](https://github.com/miumiu73my-beep/talking-app-V2/raw/refs/heads/distribution/step-a-1-5/talking-novel-v2-layla.zip) ・ [当時のiPad Pro M5 実機検証手順](docs/step-a-1-6-guide.md)

## 比較試験の使い方

1. Laylaでローカルモデルを選択し、「設定・データ管理」→「診断」→「比較試験」を開きます。
2. その他の試験では「比較する生成形式」を選び、単発（選択した入力を1回）、簡易（同じ入力を3回）、標準（全25入力）、詳細（全25入力を5巡）から選びます。必要に応じて「試験条件を一括登録」でモデル、量子化、文脈長、推論設定、端末機種、OS、Layla版を入力します。公開製品名のみを使い、個人名や端末の識別番号は入れないでください。予定回数を確認し「テストルームを作成」を押します。人物や配役の手入力は不要です。
3. 本体側のモデル・設定を確認してチェックを入れ、「試験を開始」または「固定入力を送信」を押します。試験中は本体の設定を変更しないでください。
4. 「中断」は次の送信を保留します。「生成を停止」は実行中の生成にも停止を要求します。終了未確認の場合はLaylaを完全に再起動し、診断で再起動を確認します。履歴から試験を選び、同じ条件を確認して「再開」を押します。再起動だけで生成は始まりません。
5. 「試験を終了」は残りを取りやめ、保存済みの結果を残します。「試験データを初期化」は確認後に全試験を消去します。通常チャットは保持されます。

### A-1-7で追加した操作

- 新規試験では「港の朝」v2が既定です。旧条件の再現にはv1を選びます。実機の詳細125生成は最終候補の確認まで延期します。
- 入力比較・形式比較・重点試験を除く履歴が残っていれば再起動後も直近のモデル・推論設定を再利用できます。別の履歴からは「保存した試験条件」→「この条件を新しい試験にコピー」を使います。開始・再開のたびにLayla本体と照合してください。
- 「保存した応答」を開くと規則に基づく判定、参考警告、初回・連続の別を確認できます。項目ごとに「あり」「なし」を選び「人手判定を保存」すると不一致を記録します。未評価も選べます。旧判定と再評価は別に表示します。
- A-1-7の評価機能はA-2-0-1の配布ZIPに含まれます。旧A-1-5配布ZIPは当時のままです。

### 比較と書き出し

- 記録用の条件は作成時に固定します。Layla側の設定は変更されません。自動取得できたLayla版を優先し、空欄は未取得にします。「保存した試験条件」で確認できます。旧版の結果は閲覧できますが、ビルドが変わった場合は新しい試験を作成してください。
- 「条件別の比較」で全体・場面・入力方式を切り替えます。生成成功率は実行済み件数、品質と生成性能は成功分の有効件数、保存時間は実行分の有効件数を使います。
- 同じ場面・固定入力で登録条件の違う成功例があると「条件を伏せて比較」を選べます。A・Bの順は無作為です。6項目を個別に選ぶか、組ごとスキップできます。
- 「全試験を書き出す」でMarkdown（報告と生成例）、JSON（全試行の原文と評価）、CSV（数値集計）を保存・コピーできます。Laylaの共有画面では端末への保存を選びます。合成試験の原文・登録条件を含むため、外部に共有する前に内容を確認してください。自動送信はありません。

各STEPの終了時には [終了手順](AGENTS.md) に従い、文書更新・開発ブランチへのコミットとプッシュ・SHA一致・作業ツリーの確認を行います。

## STEP 6までの実装と記録

STEP 6では、保存済み入力からLayla本体で選択したローカルモデルへ送信し、生成候補を確認・採用できます。通常ブラウザではLayla未接続と表示します。修正前のiPadで利用者が生成と保存を確認しました。今回の修正版は実機再検証待ちです。

- [R7〜R11の修正記録](docs/step-6-refinement-2-progress.md)
- [簡易ブックと生成品質の再検証](docs/step-6-refinement-2-device.md)
- [実機報告後の修正記録](docs/step-6-refinement-progress.md)
- [再検証と旧版復帰の注意](docs/step-6-refinement-device.md)
- [プロンプト比較仕様](docs/step-6-prompt-comparison.md)

- [STEP 6の進捗とコミット](docs/step-6-progress.md)
- [STEP 6の統合検証と自己レビュー](docs/step-6-10.md)
- [実機確認・スキーマと旧版復帰](docs/step-6-device-verification.md)
- [プロンプト仕様](docs/step-6-prompt-specification.md)
- [出力形式](docs/step-6-output-format.md)
- [操作権検証](docs/step-6-control-validation.md)
- [STEP 5の進捗・設計書](docs/step-5-progress.md)
- [STEP 5の統合検証・自己レビュー](docs/step-5-10.md)
- [STEP 5の実機確認・旧版復帰](docs/step-5-device-verification.md)
- [チャット表示モードの確認](docs/step-5-display-modes.md)
- [STEP 4の進捗・設計書](docs/step-4-progress.md)
- [STEP 4の統合検証・自己レビュー](docs/step-4-10.md)
- [STEP 4の実機確認・旧版復帰](docs/step-4-device-verification.md)
- [STEP 3の進捗・設計書](docs/step-3-progress.md)
- [STEP 3の統合検証・自己レビュー](docs/step-3-10.md)
- [キャラクター管理の実機手順](docs/step-3-device-verification.md)
- [STEP 2の進捗・コミット](docs/step-2-progress.md)
- [統合検証・自己レビュー・残課題](docs/step-2-10.md)
- [iPad・iPhoneでの確認手順](docs/layla-device-verification.md)
- [内部構造と依存関係](docs/step-2-3.md)
- [開発環境とSTEP 2-1bの測定値](docs/step-2-2.md)

本体は `src/`、`public/`、`test/`。独立したSDK診断Mini-Appは `diagnostics/`。 [Ver.1リポジトリ](https://github.com/miumiu73my-beep/layla-talking-story-mini-app)

## ビルドと配布

Node.js 22.16.0推奨。配布ZIPの作成には `zip` と `unzip` を使用します。

```sh
npm ci
npm run check
npm run package:layla
npm run review
```

`review/talking-novel-v2-layla.zip` 内の直下に `index.html`、`app.json`、`icon.jpg` があることを照合します。`review/talking-novel-v2-source-review.txt` はUTF-8形式です。GitHub Actions「Build Talking Novel V2」でも両方を生成します。

`npm run dev` はポート5173で起動します。通常ブラウザの診断画面ではLayla未接続と表示します。Chromiumを利用できる場合は、ビルド後に `node scripts/check-offline.mjs` でヘッドレスのオフライン確認を実行できます。 `--characters` を加えると模擬LaylaとSQLiteを使うキャラクター管理の画面統合テストも実行します。`--scenarios` では世界観からルーム再開までの確認も追加されます。`--chat` ではチャット、入力、保存復旧、3種類の表示も検証します。`--roleplay` では模擬Laylaブリッジで送信、候補採用、停止、再読込、比較試験の条件別集計・盲検評価・3形式の保存も確認します。開発用Mockの起動手順は表示モードの確認資料にあります。
