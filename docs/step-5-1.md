# STEP 5-1 会話履歴の投影

既存のChatRoom・Branch・Message・Generation・Draftを使用。現在分岐の祖先は分岐点まで取得し、削除済みの分岐点を境界として残しつつ表示から除外する。前後のカーソルと会話総数を提供し、必要なページだけを複製する。候補、下書き、作者イントロを確定会話から分離。送信履歴は既存sentのみを取得する。

入力確定の接続基盤を用意し、確定IDによる再試行でも重複を防ぐ。STEP 5の入力はLLM未送信なのでsentはnull。UIは後続工程で接続。変更は chat/history、application/chatとsaves、履歴テスト。スキーマ変更なし。
