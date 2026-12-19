# 旧版の契約の組み直し

## 読むもの

点検の契約・全体横断文書の一覧、`copyContracts.js` の `mappings`、`contracts/planned/`、機能一覧、ADR の対応表を受け取る。既存シナリオと移行ファイルは、準備まで・実装ありで存在する分を使う。分割契約は入口から参照をたどる。生成された旧版のまとめを正本にしない。

## 予定から正本へ移す

| 種類 | 移す時点 |
|---|---|
| HTTP・コマンド・非同期 | 乗り換えでは完了済みの機能が使う要素。未着手の分はその機能の契約の段。HTTP とコマンドの実行例は動作が分かる既存シナリオから作る |
| DB | 実装あり・準備までは既存の移行ファイルが作る表。文書だけは次回の基盤の契約の骨格で全表。未作成の表は作る機能の契約の段で外部キーの参照先と一緒に移す |

- 通常の正本の形で書く。参照先を含め、元の内容を保つ。CLI の実行名が ID にできない場合は元の `name` を残し `id` を足す。正本に入る表が 0 件なら DB 契約を置かず、最初の表を移すときに一覧へ加える。
- 旧版の契約自体に機能の定義元・利用先がある場合も、その対応を引き継ぐ。DB 表の `used_by[].uc` と索引の `used_by[]` は機能一覧と照らし、一意に決まる機能をその表の対応に残す。元に対応が無い要素や、名前が一意に決まらない機能の対応は、実装・詳細仕様・シナリオから補う。完了済みの機能は `contracts/uc-index.yaml`、未着手の機能は `contracts/planned/uc-index.yaml`。共用要素を移した後も未着手の機能の対応行を保持する。
- 非同期の旧版の対応が操作を指す場合は、その操作に属するメッセージの移管行にも同じ機能 ID を記録する。予定の対応は元の操作との組を保持し、正本の対応はメッセージ ID で記録する。
- `contracts/planned/transfers.json` を `{elements, db_items}` で書く。`elements` の各行は `{type, id, uc_ids, status}`。種類は `openapi`、`asyncapi`、`cli-command`、`rdb-schema`、状態は `planned` または `moved`。移した行には `canonical_id` を書く。既存の DB 表を移した行は、それを作る旧版の移行ファイルをリポ相対の `migration` に書く。HTTP は operation ID、非同期は operation ID とメッセージ ID（旧版の publish/subscribe 形式では channel ID）、コマンドは ID または名前、DB は表名を使う。
- `migration` には点検で保護対象とした移行ファイルの置き場にある、復旧用参照と一致するファイルを指定する。そのファイルに表名が必要。
- KVS と Object Storage の定義も `db_items` に記録する。キーのパターンとバケットは 1 件ずつ記録し、ほかの欄も記録する。
- HTTP・非同期・DB・コマンドの入口で、要素とその読み込みに使う欄以外は、共通の項目として `db_items` に記録する。DB の表・索引や分割ファイルで要素の定義に収まらない欄も記録する。非同期の操作はメッセージへの参照を保ち、共用のチャネルとメッセージ以外の `components` の欄を記録する。
- 文書だけの場合、`elements` はすべて `planned`、`db_items` は全件 `{file, pointer}` で書く。`file` は予定のファイルのリポ相対パス、`pointer` は元の項目への JSON Pointer。正本と正本の機能対応は次回の基盤まで作らない。
- 次回の基盤では、契約担当が共通・DB の各項目に以下の形で行き先を書き、`checkHandoff.js contract-items` を回す。引数は [契約の検査を回す時期](scripts.md#契約の検査を回す時期) に従う。
- 準備まで・実装ありの場合、各項目は `{file, pointer, to, destination}` で書く。構造のある値を保つ行の `to` は、同じ種類の正本があれば入口からたどれるファイルを指し、`destination` に元と同じ値がある欄の JSON Pointer を書く (文書の根なら空文字列)。正本の入口に元と同じ欄があれば、その値も保つ。DB の入口の `schema_version` は、DB の正本がある場合は正本の形式の値を保つ。元の値は、正本の入口からたどれる YAML・JSON の別の欄 (`/metadata/legacy/schema_version` など) に移し、`destination` にその欄の JSON Pointer を書く。DB の正本が無い場合は、元の値を `contracts/` の YAML・JSON の欄に保存する。最初の表を正本に移すときは `contract-items` で、その行き先を正本の入口からたどれることも確かめる。この値の行き先に ADR や規約の写しは指定できない。分割ファイルの直下にある `schema_version` は、元と同じ欄の値も保つ通常の項目として扱う。コピーした規約へのパスだけを持つ項目は `to` に対応表のコピー先、`destination` に `copy` を書く。ADR へ組み直す行は `destination` に見出しの文字列を書き、その節に ``- 元の項目: `<file>#<pointer>``` の形で元の項目を記録する。ADR の調整は決定の担当に渡す。

## 全体横断文書

1. 点検の `cross_cutting` の各 `path` を `contracts/planned/cross-cutting.json` の配列に 1 行ずつ書く。
2. 契約が指す規約は `{path, action: "copy", to}` とし、正本の契約の横に写す。本文と見出しを保ち、移転で変わるローカル参照のパスを直す。正本を作った種類の契約では、参照が対応表のコピー先へ届くことを確かめる。
3. 既に予定へ写した契約ファイルとその構造の参照先は `{path, action: "planned"}`。ADR の規則へ移した文書は `{path, action: "rules", ids}` とし、決定の担当が対応表に記録した元の ID を列挙する。
4. 派生表は `{path, action: "regenerate", reason}`。元資料を読んで削除する場合は `{path, action: "remove", reason}`、課題にする場合は `{path, action: "issue", to}`。新規の課題は同じ行に `draft: {target_step, title, body, from_uc}` を付ける。戻し先は `requirements` または `contract`、機能を特定できなければ `from_uc` は省く。進行役は `X copyIssues --drafts cross-cutting` を呼ぶ。登録した課題の `evidence` に元の `path` が入る。

書き込みは `contracts/**`。元の予定ファイルの本文と、元の対応が記録されている行を保持する。[契約の検査を回す時期](scripts.md#契約の検査を回す時期) に沿って進行役へ渡す。ライブラリ導入の範囲は通常の契約の骨格と同じ。
