# スクリプトの入出力

各スクリプトは `node <スキル>/scripts/<ファイル名> --repo <Git リポのルート>` で呼ぶ。全件で標準出力に JSON を 1 件出し、`ok: false` なら終了コードは 1。点検と写しの検査では `errors` に理由が入る。

`--source <仕様の置き場>` は絶対パスか、呼び出し元の作業ディレクトリからの相対パス。省略時は旧版の実装設定の `specs_root`、次にリポ内の `docs` を見る。`--ref <復旧用の Git 参照>` を付けると、実装リポにあった旧版のファイルをそのコミットから読む。別の仕様リポから読み込む場合は `--source` を引き続き渡す。

| ファイル | 追加の引数 | 主な出力 |
|---|---|---|
| `inspect.js` | `--source` | `kind` は `documents-only`、`prepared`、`implemented` のいずれか。ほかに `source`、`repo`、`old_shape`、`dirty`、`copy`、`remove`、`missing`、`cross_cutting`、`instructions`、`counts` |
| `copyDocuments.js` | `--source`、`--ref` | `files`、`count`、派生文書を再生成する `regenerate` の引数配列 (先頭はスキル群からの相対パス) |
| `copyUseCases.js` | 同上 | `files`、`count`、`missing` |
| `copyContracts.js` | 同上 | `files`、`count`、`mappings: {supplied, planned, completed}` |
| `tagScenarios.js` | 同上 | タグを足した `files`、確認したファイルの `count` |
| `copyRecords.js` | 同上 | `files`、`counts`、移せない承認の `notes` |
| `copyIssues.js` | 同上 | `files`、`count` |
| `verifyCopies.js` | 同上。複数の対象を指定する場合は `--only documents,use-cases,contracts,scenarios,records,issues` のうち検査する対象。シナリオの照合には `--ref` が必須 | `counts`、`errors` |
| `verifyUnchanged.js` | `--source`、必須の `--ref` | 4 分類の `classified`、`changed_settings`、`new_files`、`errors` |
| `testResults.js` | 必須の `--mode capture\|compare` と `--reports <JSON>`。比較時は `--before <capture の JSON>` | 控えは `version`、`suites: [{suite, tests: [{name, status}]}]`、`total`。比較は `before`、`after`、`errors` |
| `removeLegacy.js` | `--source`、必須の `--ref`、一覧だけ出す `--dry-run` | `ref` のコミット ID、`dry_run`、対象の `files`、削除済みの `skipped` |

`files` は写しの処理が実際に書き込んだファイル。件数は読み込んだ成果物を数える。再実行で同じ内容があれば書き込みを省く。テストのレポート一覧は `[{ "suite": "工程名", "file": "レポートへのパス", "format": "tap" }]`。ファイルの相対パスは一覧を置いたディレクトリを基準に解決する。`format` 省略時は本文から形式を判定する。

`contracts/planned/` 以下には、旧版の契約を読み込み元のルートからの相対パスで置く。旧版の機能一覧にある明示の対応 `contract_elements: [{contract, element}]` と、契約カタログ `contracts.json` の `provides` / `consumes` を拾う。未完了分を `uc-index.yaml` の `version: "1.0"` と `mappings: [{uc_id, contract, element, role?, tier?}]` に書く。完了済み分も同じ欄で標準出力の `completed` に返す。

完了の印には `adopted_from: {kind: distillery-impl, uc_id, review_event, attempt}` を残す。前提と判定はティアごとの有効な試行を使い、承認は旧版の状態が指す人レビューのイベントから写す。

[旧版の形の検査表](../scripts/lib/current-shape.json) は `scope`、`file`、`field`、`type`、`guide` と、条件がある行の `when` を持つ。点検の `old_shape` に不一致の行が出る。
