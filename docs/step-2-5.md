# STEP 2-5 保存基盤

StoragePortは読込・リビジョン付き差分コミット。ApplicationのSavesはメモリ上の作業状態、最後に確認できた保存状態、再試行用の処理IDを保持する。自動保存をまとめ、書込中の追加編集は次の差分で保存する。失敗時もメモリ上の入力・候補・会話を保持し、再試行に同じ処理IDを使う。別の書込元との競合では失敗を返し、暗黙の上書きを行わない。

SQLiteStorageはSDKのexecuteSqlを注入して使用。SQLの値はプレースホルダーで渡す。差分とコミット番号は一つのINSERT文で記録し、期待リビジョンを同じ文で比較する。続くSELECTで処理IDと保存内容を照合する。複数呼出しをまたぐトランザクション契約は必要としない。DB形式のuser_versionは1。初期化のCREATEは再実行可能。未知の版と欠損リビジョンはエラーとして扱う。既存履歴に保存されたメッセージを保持し、ルームの設定スナップショットは通常編集で変更できない。

変更ファイルは `src/application/{ports/storage,saves}.ts`、`src/core/domain/changes.ts`、`src/adapters/sqlite-storage.ts`、`src/storage/memory-storage.ts`、`test/storage.test.js`。Node内蔵SQLiteとインメモリで検証。IndexedDB、localStorageは正本に使用しない。

## Layla実機での確認

パラメータ付きSQLの日本語・絵文字、PRAGMAと条件付きINSERT、読み戻しの結果形式、強制終了前後の原子性、同じ処理IDでの再試行、長時間での読込時間・DBサイズを検証する。保存履歴は現段階では追記のみ。圧縮・保持期間は実機測定後に設計する。失敗時の入力退避・復元はSTEP 2-6で扱う。
