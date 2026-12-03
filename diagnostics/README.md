# STEP 2-1 診断用Mini-App

Ver.2本体とは独立。Layla 7.8.1 SDK（Ver.1と同一バージョン）を固定。Node 22、npm ci、npm test、npm run build。Actionsの成果物は index.html / app.json / icon.jpg がZIP直下。アイコンはVer.1から暫定流用。

## 実機確認
1. Layla本体でローカルGGUFのみを選択。診断アプリをインポートし、ローカル確認をON。端末・Layla版・モデル・本体設定・温度・再起動有無を記録。
2. 一覧取得、短文生成。必要なら異なるローカル設定の保存済みエンジンを明示選択し、再確認後に短文生成。API成功は適用の証明ではない。既定へ戻す場合も明示操作。
3. キャッシュは短めまたは標準で A→A→B→C。3系列以上。Aは全く同じ要求、Bはユーザー文末尾のみ変更、Cはシステム冒頭のみ変更。同一モデル、同一設定、同一資料量。長い資料は本体コンテキストに収まる場合のみ。最初の可視文字までの時間・思考開始・合計を比較。キャッシュ命中や処理トークンが返らなければ推定に留める。熱・モデルロード・思考時間など交絡。必要なら再起動直後のAを別に測る。
4. max8/max128、temp0/temp15、top01/top095 をそれぞれ交互に3〜5回以上。max_tokensは出力長の差、サンプラーは反復結果の分布を観察。文字数はトークン数ではない。サンプラーの出力差だけで設定反映を断定しない。
5. SQLite書込照合→完全終了・再起動→再読込。ファイル往復。停止試験は最後に行う。停止はSDKがローカルPromiseを拒否してもネイティブ停止の証明ではないため、再起動を確認するまで再生成を禁止。3分で停止要求を送る。
6. TXTを出力してiOSファイルに保存（共有結果を確認）。コピー欄も利用可能。ログには固定試験プロンプトへの応答と入力した測定条件・エンジン名が含まれるため個人情報を入力しない。localStorageは保持を保証しない。

## 仕様の確認
- https://github.com/l3utterfly/layla-sdk/blob/main/src/resources/chat/types.ts : 7.5未満のホストはmessages以外を無視、7.5以降はホストが解釈する。
- https://github.com/l3utterfly/layla-sdk/blob/main/src/resources/chat/index.ts : getInferenceEngines / setInferenceEngine(nullで既定)。
- https://github.com/l3utterfly/layla-sdk/blob/main/src/resources/chat/stream.ts : abortはSDKを先に閉じる。
- https://github.com/l3utterfly/layla-sdk/blob/main/examples/diagnostics/src/App.tsx : 公式診断例。
- KVキャッシュ直接制御、LLMのFlash Attention、GPUレイヤー制御は公開チャットAPIで未確認。非公開コマンドは送らない。
- usageが存在しない場合はnull。TTFTはブリッジを含む端末側計測で、prefill専用時間ではない。実機の速度・パラメータ反映は未確認。
