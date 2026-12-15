# スクリプトの入出力

各スクリプトは `node <スキル>/scripts/<ファイル名> --repo <Git リポのルート>` で呼ぶ。全件で標準出力に JSON を 1 件出し、`ok: false` なら終了コードは 1。点検と写しの検査では `errors` に理由が入る。

`--source <仕様の置き場>` は絶対パスか、呼び出し元の作業ディレクトリからの相対パス。省略時は旧版の実装設定の `specs_root`、次にリポ内の `docs` を見る。`--ref <復旧用の Git 参照>` を付けると、実装リポにあった旧版のファイルをそのコミットから読む。別の仕様リポから読み込む場合は `--source` を引き続き渡す。

| ファイル | 追加の引数 | 主な出力 |
|---|---|---|
| `inspect.js` | `--source`。控えを作る場合は `--write-scope <JSON>` と、変更する設定があれば `--allow-setting <リポ相対パスまたは glob>` を繰り返す | `kind` は `documents-only`、`prepared`、`implemented` のいずれか。ほかに `source`、`repo`、`old_shape`、`dirty`、`copy`、`remove`、`retain`、`missing`、`cross_cutting`、`instructions`、`counts`。控えを書いた場合は `scope.file` と `scope.commit` |
| `copyDocuments.js` | `--source`、`--ref` | `files`、`count`、派生文書を再生成する `regenerate` の引数配列 (先頭はスキル群からの相対パス) |
| `copyUseCases.js` | 同上 | `files`、`count`、`missing` |
| `copyContracts.js` | 同上 | `files`、`count`、`mappings: {supplied, planned, completed}` |
| `tagScenarios.js` | 同上。先に `copyUseCases.js` で機能一覧を写し、担当が点検で挙がった欄を補う | タグを足した `files`、確認したファイルの `count` |
| `copyRecords.js` | 同上 | `files`、`counts`。現在の試行や人の承認を確かめられない場合は `errors` |
| `copyIssues.js` | 同上 | `files`、`count` |
| `verifyCopies.js` | 同上。時点を `--phase copied\|final` で指定する。対象を絞る場合は `--only documents,use-cases,contracts,scenarios,records,issues` のうち検査する対象。シナリオの照合には `--ref` が必須 | `counts`、`errors` |
| `verifyUnchanged.js` | `--source`、必須の `--ref` と `--scope <点検の JSON>` | 4 分類の `classified`、`changed_settings`、`new_files`、`errors` |
| `testResults.js` | 必須の `--mode capture\|compare` と `--reports <リポ相対の JSON>`。比較時は `--before <リポ相対の capture JSON>` | 控えは `version`、`suites: [{suite, tests: [{name, status}]}]`、`total`。比較は `before`、`after`、`errors` |
| `removeLegacy.js` | `--source`、必須の `--ref` と `--scope <点検の JSON>`、一覧だけ出す `--dry-run` | `ref` のコミット ID、`dry_run`、対象の `files`、削除済みの `skipped` |

`files` は写しの処理が実際に書き込んだファイル。件数は読み込んだ成果物を数える。再実行で同じ内容があれば書き込みを省く。作成日が旧版にない課題では `created` を省く。

テストのレポート一覧は `[{ "suite": "工程名", "file": "レポートへの相対パス", "format": "tap" }]`。結果へのパスは一覧のディレクトリから解決する。全ファイルをリポ内の通常ファイルから読み取る。`format` の省略時は本文で形式を判定する。0 件のレポートや、TAP の節ごとの計画・JUnit の宣言と結果件数が合わないレポートは控えにできない。

## 点検で作る範囲の控え

控えの保存先には仕様の置き場の外にあるファイルを指定する。削除と保護対象の検査では、点検した commit を指す `--ref` と同じ控えを渡す。

| 欄 | 内容 |
|---|---|
| `version` | 控えの形式の版。現在は `1` |
| `source` | 仕様を読む実体のルート `root` と、その中の相対パス `prefix` |
| `repo`・`commit` | 乗り換え先の実体パスと点検時の Git commit ID |
| `copy`・`remove` | 写すものの一覧と、削除を認める旧版の通常ファイルの一覧 |
| `settings`・`settings_files` | 点検に渡した設定のパスまたは glob と、点検時の commit で一致したファイル |

設定の glob は `*`、`**`、`{a,b}` を使える。既存のファイルは `remove`・シナリオ・`settings_files` のいずれにも当たらない場合に保護する。新規ファイルには `new_files` を使う。

| 実装リポで削除するもの | 出所の確かめ方 |
|---|---|
| 旧版の実装の置き場 `docs/impl` の `latest` 直下にある設定・機能一覧・契約 lock・準備完了の記録 | 旧版の実装設定と機能一覧があり、旧版が定めた名前のファイルが点検時点に存在する |
| 機能ごとの状態、入力の控え、段の完了・前提・検証の記録 | 旧版の機能一覧に ID があり、その機能の状態が読め、記録のパスが旧版の規約に合う |
| 実装イベント | 旧版の実装の置き場にある `events/<ID>/event.yaml` のイベント ID が親フォルダと一致し、種類が記録されている |
| `docs/dev-rules` の開発ルール | 旧版 bootstrap が配った原本と名前・SHA-256 が一致する |

仕様の置き場が別の場合、実装リポの同名の文書やローカル編集済みの開発ルールは保持し、旧版の置き場と重なるものは `retain` に出す。

## 写しを照合する時点

| `--phase` | 照合するもの |
|---|---|
| `copied` | 旧版で確定した機能一覧の欄と未着手の契約対応。点検が挙げた未確定の欄は、補完前または妥当な補完後の値を受け付ける |
| `final` | 未確定だった欄の補完、正本の `contracts/uc-index.yaml` に移した完了済みの機能の対応、正本と予定の対応を合わせた組の集合 |

`contracts/planned/` 以下には、旧版の契約を読み込み元のルートからの相対パスで置く。旧版の機能一覧にある明示の対応 `contract_elements: [{contract, element}]` と、契約カタログ `contracts.json` の `provides` / `consumes` を拾う。未完了分を `uc-index.yaml` の `version: "1.0"` と `mappings: [{uc_id, contract, element, role?, tier?}]` に書く。完了済み分も同じ欄で標準出力の `completed` に返す。

完了の印には `adopted_from: {kind: distillery-impl, uc_id, review_event, attempt}` を残す。関与ティアすべての S4・S5 の完了記録と現在の試行を照合し、旧版のハッシュで人の承認を確かめてから distillery2 のハッシュを計算する。照合では、旧版の人レビューのイベントから独立に数えた承認判断の件数も `counts.legacy_decisions` に出す。

## 旧版の形

[旧版の形の検査表](../scripts/lib/current-shape.json) の `guide` が、旧版の変更ガイドの導入版と項目を示す。点検の `old_shape` に読めないファイルや不一致の理由が出る。機能別の詳細仕様・契約要約・切り出し・仕様イベント内の欄の版は入口条件に含めない。

| 入力 | 条件と旧版の変更ガイド |
|---|---|
| 要求・RDRA・非機能の表 | コピーに必要なファイルと欄の形。旧版の対応表に該当する変更項目なし |
| HTTP・非同期の分割契約 | カタログ・入口・ローカル参照先・bundle。distillery 1.10.0 API-CATALOG、1.11.0 HTTP-SPLIT、1.12.0 ASYNC-RDB-SPLIT、1.13.6 API-DIRECTORIES |
| 分割 DB | 入口・領域正本・所有索引・bundle の表と構造の対応。distillery 1.12.0 ASYNC-RDB-SPLIT、1.12.1 RDB-OWNER-INDEX |
| DB の文字列列 | RDRA の状態・バリエーションに値があり `enum` が無い列の候補を `missing.rdb_enum_candidates` に出す。distillery 1.15.0 RDB-ENUM |
| 実装設定と契約 lock | 宣言の ID・種別・入力パスと実ファイルのハッシュ、読み取り範囲・生成物。distillery-impl 0.13.2 UC-CONTRACT-SLICE、0.13.3 LATEST-HTTP-SOURCE、0.13.4 ASYNC-RDB-SOURCE、0.13.5 RDB-OWNER-READ、0.13.7 API-SOURCE-PROBE |
| 機能一覧・シナリオ | 機能 ID、関与ティア、受入の割り当て、機能・ティアのファイル名と確定した `branch_slug` の一致。distillery-impl 状態スキーマと 0.14.1 BDD-FEATURE-SLUG |
| 実装・検証・承認の記録 | 現在の試行・各ティアの完了・人の承認と指紋。distillery-impl 0.13.0 ASSUMPTION-EVIDENCE |

準備の完了条件は旧版 `dist-impl-bootstrap/SKILL.md` に沿う。

| 段 | 省略できる条件 |
|---|---|
| P1 事前点検、P2 設定、P3 骨格、P4 契約 | 省略不可 |
| P5 UI | 実装設定で `has_design_system: false` かつ取り込み元の Storybook が無い場合 |
| P6 CI、P7 受入 | 省略不可 |
