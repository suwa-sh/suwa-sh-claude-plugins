# 旧版の契約の組み直し

## 読むもの

点検の契約・全体横断文書の一覧、`copyContracts.js` の `mappings`、`contracts/planned/`、機能一覧、ADR の対応表、既存シナリオと移行ファイルを受け取る。分割契約は入口から参照をたどる。生成された旧版のまとめを正本にしない。

## 予定から正本へ移す

| 種類 | 移す時点 |
|---|---|
| HTTP・コマンド・非同期 | 乗り換えでは完了済みの機能が使う要素。未着手の分はその機能の契約の段。HTTP とコマンドの実行例は動作が分かる既存シナリオから作る |
| DB | 実装あり・準備までは既存の移行ファイルが作る表。文書だけは次回の基盤の契約の骨格で全表。未作成の表は作る機能の契約の段で外部キーの参照先と一緒に移す |

- 通常の正本の形で書く。参照先を含め、元の内容を保つ。CLI の実行名が ID にできない場合は元の `name` を残し `id` を足す。正本に入る表が 0 件なら DB 契約を置かず、最初の表を移すときに一覧へ加える。
- 旧版に機能と契約の対応が無い場合は実装・詳細仕様・シナリオから補う。完了済みの機能は `contracts/uc-index.yaml`、未着手の機能は `contracts/planned/uc-index.yaml`。共用要素を移した後も未着手の機能の対応行を保持する。
- 非同期の旧版の対応が操作を指す場合は、その操作に属するメッセージの移管行にも同じ機能 ID を記録する。予定の対応は元の操作との組を保持し、正本の対応はメッセージ ID で記録する。
- `contracts/planned/transfers.json` を `{elements, db_items}` で書く。`elements` の各行は `{type, id, uc_ids, status}`。種類は `openapi`、`asyncapi`、`cli-command`、`rdb-schema`、状態は `planned` または `moved`。移した行には `canonical_id` を書く。既存の DB 表を移した行は、それを作る旧版の移行ファイルをリポ相対の `migration` に書く。HTTP は operation ID、非同期は operation ID とメッセージ ID（旧版の publish/subscribe 形式では channel ID）、コマンドは ID または名前、DB は表名を使う。
- 表・索引の欄に収まらない項目はすべて `db_items` に `{file, pointer, to, destination}` を書く。`file` は予定のファイルのリポ相対パス、`pointer` は元の項目への JSON Pointer。`to` は正本の共通ファイル・DB 契約・ADR のパス、`destination` は移した欄の JSON Pointer または ADR の節の見出し。権限、設計理由、元情報への対応、共通型を落とさない。ADR の調整は決定の担当に渡す。

## 全体横断文書

1. 点検の `cross_cutting` の各 `path` を `contracts/planned/cross-cutting.json` の配列に 1 行ずつ書く。
2. 契約が指す規約は `{path, action: "copy", to}` とし、正本の契約の横に写す。本文と見出しを保ち、移転で変わるローカル参照のパスを直す。旧版の成果物を消した後も参照が通ることを確かめる。
3. 既に予定へ写した契約ファイルは `{path, action: "planned"}`。ADR の規則へ移した文書は `{path, action: "rules", ids}` とし、決定の担当が対応表に記録した元の ID を列挙する。
4. 派生表は `{path, action: "regenerate", reason}`。元資料を読んで削除する場合は `{path, action: "remove", reason}`、課題にする場合は `{path, action: "issue", to}`。課題を登録する必要があれば、下書きと根拠を進行役に渡す。

書き込みは `contracts/**`。元の予定ファイルの本文と、元の対応が記録されている行を保持する。契約の通常検査、予定と正本の照合、横断文書の照合に渡す。ライブラリ導入の範囲は通常の契約の骨格と同じ。
