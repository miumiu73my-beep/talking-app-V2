# STEP 3-7 操作権の選択部品

操作権はSTEP 2のScenarioCast／RoomSnapshotの4種を再利用。共通キャラクターの保存項目は変更しない。操作権の説明付き選択部品、キャラを選び表示するプレビュー、IDとAU・削除状態の検証、AI担当抽出を実装した。既存の確定会話検証も同じAI担当判定を使う。

プレビューで選んだ操作権はセッション内の表示だけ。STEP 4で既存モデルの配役入力に再利用できる。自然言語の話者判別や地の文中の代筆判定はSTEP 6。変更は core/domain/cast-rulesとcatalog・validate-conversation、ui/cast-chooser、test/cast-rules。
