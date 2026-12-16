# 契約の種類 (契約レジストリ)

契約は、ティアの間の依存面 (API、メッセージ、共有するデータの形、コマンド) を宣言したものである。
まとめ・切り出し・検証・書き込みの保護の対象にする。

| 持つもの | 置き場 |
|---|---|
| 契約の宣言 (id / type / source / provider / consumers) | `contracts/contracts.json` (カタログ)。実行設定 `.distillery/config.yaml` の `contracts[]` はその写し |
| 機能が契約のどの要素を使うか | `contracts/uc-index.yaml` ([uc-index.md](uc-index.md)) |
| 種類ごとの扱い | 契約の種類の表 `scripts/lib/contractKinds.js` (1 種類が 1 件。中身は `scripts/lib/kinds/<名前>.js`) |

各スクリプトは種類の名前を持たず、表を回す。
種類を足すときは、表に 1 件足す (下の「種類の足し方」)。

## 種類の一覧

| type | 正本の入口 | まとめ (`contracts/generated/`) | 対応表のキー | 関与ティアの元 |
|---|---|---|---|---|
| `openapi` | `openapi/openapi.yaml` (分割できる) | `openapi.bundle.yaml` | `operations` (operationId) | カタログの provider と consumers |
| `asyncapi` | `asyncapi/asyncapi.yaml` | `asyncapi.bundle.yaml` | `messages` (`components.messages` のキー) | カタログの provider と consumers |
| `rdb-schema` | `db/rdb-schema.yaml` と `db/domains/<id>.yaml` | `rdb-schema.bundle.yaml`、`table-index.yaml` | `tables` (表の名前) | カタログの provider と consumers |
| `cli-command` | `cli/cli-commands.yaml` (分割できる) | `cli-command.bundle.yaml` | `commands` (コマンドの ID) | 機能が使うコマンドの `tier` と `consumers` |

契約テスト・契約から作るコード・移行ファイルは、distillery2 は作らない。担当が、決定の記録に従って書く。
契約テストが種類ごとに確かめることは、下の各節の「契約テスト」と [contract-tests.md](../../d2-common/references/contract-tests.md) にある。

## type: openapi

- **正本**: `contracts/openapi/openapi.yaml` (分割できる)。`compileContracts.js` が redocly でまとめる。`--check` は正本との一致を見る。
- **切り出し**: `contract-slice.json` の `openapi` に、機能の operation と、`$ref` で届く component を入れる。`fixtures` に、機能が参照するテスト用データを入れる。
- **検査** (`validateUcIndex.js`): 機能が使う operation がまとめにあること。例の必須、テスト用の要求の形、区別できない例 ([uc-index.md](uc-index.md))。
- **契約テスト** (担当が書く): 例ごとに、要求を送り、status と応答の本文を確かめる。例が無い所は保留にする。
- **配るもの**: 提供する側と使う側に、切り出し。正本の全体は配らない。契約から作るコード (型・クライアント) は、決定の記録に生成のコマンドがあるときだけある。

## type: asyncapi

- **正本**: `contracts/asyncapi/asyncapi.yaml`。`bundleAsyncapi.js` (ref-parser) でまとめる。operation の channel は参照のまま残す。
- **切り出し**: `contract-slice.json` の `asyncapi` に、機能の message を扱う operation と、channel、message、payload の schema を入れる。
- **検査**: 機能が使う message が、まとめの `components.messages` にあること。
- **契約テスト** (担当が書く): message の例を、payload の schema で確かめる。例が無い message は保留にする。
- **配るもの**: 提供する側と使う側の両方に、切り出し。

## type: rdb-schema

- **正本**: 入口 `contracts/db/rdb-schema.yaml` (domains の一覧) と `db/domains/<id>.yaml`。`compileRdbSchema.js` がまとめ、列、型、外部キーを確かめる。
- **実行条件**: `compileRdbSchema.js` はカタログに `rdb-schema` の宣言があるときに DB の入口を読み込む。宣言が無いときは、生成済みの DB のまとめと切り出しが残っていないことを `--check` で確かめる。
- **切り出し**: `rdb-slice.yaml` に、機能の表の全文と、外部キーの参照先 (キーの列だけ。読み取り専用) を入れる。
- **検査**: 機能が使う表が、まとめにあること。
- **契約テスト** (担当が書く): 渡された接続先の DB (ゲートが、空の DB を用意して移行を流したもの) を、まとめと突き合わせる。照合する項目は [contract-tests.md](../../d2-common/references/contract-tests.md) の「表の契約テスト」。
- **移行ファイル**: 担当が、決定の記録が決めた置き場 (実行設定の `test_db.migrations`) に足す。契約から作り直さない。

### 表の書き方

入口 (`db/rdb-schema.yaml`) は `schema_version: distillery2.rdb-split/v1`・`datastore: rdb`・`version`・`domains` を持つ。
`domains` は 1 つ以上で、各項目は `id` と `file: domains/<id>.yaml` である。入口に `tables` は書かない。
表・索引に属さない権限、設計の理由、元の情報との対応は、入口の `metadata` (マッピング) に記録する。中身の項目はプロジェクトが決める。まとめにそのまま保持される。
表は全体で 1 つ以上要る (骨格の時点で、RDRA の情報モデルの表を書く)。0 だと `compileRdbSchema.js` が `domains cannot be empty` か `no tables` で落ちる。

`db/domains/<id>.yaml` は `subdomain_id: <id>` と `tables` を持つ。表に書けるキーは次だけである。ほかのキー (独自の `x-...` を含む) は誤りになる。

| キー | 中身 |
|---|---|
| `name` | 表の名前 (英小文字で始まり、英小文字・数字・`_`) |
| `description` | 表の説明 (必須) |
| `columns` | 列の一覧。列は `name`・`type` (`string` / `integer` / `bigint` / `decimal` / `boolean` / `date` / `datetime` / `text` / `uuid`)・`nullable`・`description` を持つ。値を列挙する列は `enum`、既定値を持つ列は `default` (式の文字列) を足す |
| `primary_key` | 主キーの列の一覧 (NULL 可の列は不可) |
| `checks` | 値の制約の一覧。各項目は表内で一意な `name` (表名と同じ形式) と `expression` (式の文字列) |
| `indexes` | 索引の一覧。索引は `name`・`unique` (`true` / `false`)・`columns` を持つ。`where` と `description` を足せる |
| `foreign_keys` | 外部キーの一覧。`columns` と `references` (`table`・`columns`)。`on_delete` を足せる。参照先は、主キーか条件なしの一意索引に限る |

`default` と `expression` は、空でない文字列で書く。数値の既定値でも文字列として引用する (例: `default: "0"`)。CHECK は条件だけを書く (例: `expression: "quantity >= 0"`)。式はまとめと機能が使う表の切り出しに保持する。

条件付きの一意索引 (ある条件の行の中でだけ一意にする) は、`indexes` に `unique: true` と `where` で書く。

```yaml
indexes:
  - name: loans_open_book_id_key
    unique: true
    columns:
      - book_id
    where: "returned_at IS NULL"
    description: "同じ蔵書の未返却の貸出は 1 つまで"
```

- `where` は、その表の列だけを使う SQL の条件を 1 行で書く (`;` と改行は誤りになる)
- 条件付きの一意索引は、外部キーの参照先にできない
- 移行ファイルでは、制約ではなく条件付きの一意索引として作る (`CREATE UNIQUE INDEX ... WHERE ...`)
- 契約テストは、索引の存在 (名前・列・一意・条件) と、条件に当たる 2 件目の行が弾かれることを確かめる

## type: cli-command

コマンドライン型のティアが提供するコマンドの契約である。

- **正本**: `contracts/cli/` の下の YAML。入口 (カタログの `source`) の形は下の「コマンドの契約の形」。`compileContracts.js` がまとめる。
- **切り出し**: `contract-slice.json` の `cli-command` に、機能が使うコマンドと、入口の `commands` 以外のキー (規約など) を入れる。
  カタログにこの種類の契約があるプロジェクトだけ、このキーが出る。
- **検査**: 機能が使うコマンドがまとめにあること。起動するコマンドと例の必須、例の形、区別できない例 ([uc-index.md](uc-index.md))。
- **契約テスト** (担当が書く): コマンドを子プロセスで起動し、例の終了コード、標準出力、標準エラーを照合する。提供するティアの言語を問わない。例の読み方は [contract-tests.md](../../d2-common/references/contract-tests.md) の「コマンドのテスト用の例」。
- **関与ティア**: 機能が使うコマンドの `tier` (提供するティア) と、コマンドの `consumers` (そのコマンドを呼ぶティア)。カタログの provider と consumers は使わない。
- **カタログの provider**: コマンドを提供するティアのうち 1 つを書く。
- **提供するティア**: カタログの provider と、コマンドごとの `tier`。どのティアも、実行設定の `provides` にこの契約の id が入り、契約テストのコマンドを持つ。

### コマンドの契約の形

```yaml
schema_version: distillery2.cli-command/v1   # 必須
command_files:                               # 分割するときに書く。入口からの相対パス。各ファイルは commands だけを持つ
  - commands/ops.yaml
conventions:                                 # commands と command_files 以外の最上位のキーは検査しない (規約、共通の決まり、設定ファイルの形など)
  option_style: "--kebab-case"
commands:
  - name: validate-config.sh                 # 必須。コマンドの名前
    id: validate-config                      # 名前がファイル名にならないとき (空白や / や $ を含む) に書く。英数字と . _ -
    tier: facade                             # 必須。提供するティア (実行設定の tiers の id)
    consumers: [ops]                         # このコマンドを呼ぶティアがあるときに書く
    exit_codes:                              # 必須。1 件以上
      - code: 0                              # 0〜255 の整数か、説明の文字列 (値が実行時に決まるとき)
        meaning: 成功
      - code: 2
        meaning: 入力の誤り
      - code: 6
        meaning: 内部の失敗
        x-test-required: false               # 契約テストで起こせない終了コードに書く (例を求めない)
    synopsis: "validate-config.sh --job-map <path>"   # ここから下は検査しない (引数、標準出力の説明、冪等性、注記など)
    x-test-command: ["bash", "{root}/facade/bin/validate-config.sh"]
    x-test-examples:
      valid:
        args: ["--job-map", "{workdir}/job-map.csv"]
        files:
          job-map.csv: "JOB001,/opt/jobs/job001.sh\n"
        expect:
          exit_code: 0
          stdout: "valid\n"
```

| 項目 | 必須 | 決まり |
|---|---|---|
| `schema_version` | 必須 | `distillery2.cli-command/v1` |
| `commands[].name` | 必須 | 空でない文字列 |
| `commands[].id` | 名前がファイル名にならないとき | 英数字と `.` `_` `-` (先頭は英数字)。書かなければ `name` が ID になる。ID は重ねない |
| `commands[].tier` | 必須 | 提供するティア |
| `commands[].exit_codes[].code` | 必須 | 0〜255 の整数か、説明の文字列。整数は重ねない |
| `commands[].consumers` | — | ティアの名前の配列 |
| `commands[].x-test-command`、`x-test-examples` | 機能が使うコマンドでは必須 | [contract-tests.md](../../d2-common/references/contract-tests.md) の「コマンドのテスト用の例」 |
| そのほかのキー | — | 検査せず、まとめと切り出しにそのまま残す |

機能とコマンドの対応 (どの機能がそのコマンドを決めたか、使うか) は、正本ではなく `uc-index.yaml` の `commands` に書く。

## 種類の足し方

1. `scripts/lib/kinds/<名前>.js` を書く。持つ項目は下の表のとおり。
2. `scripts/lib/contractKinds.js` の `KINDS` に 1 件足す。
3. この文書に種類の節を足し、`tests/distillery2/d2-contract/` にテストを足す。

スクリプト (`compileContracts.js`、`validateUcIndex.js`)、関与ティア (`runState.js`)、ゲートの要素の照合 (`runGates.js`)、対応表のスキーマは、表から引くので直さない。

| 項目 | 中身 | 使う側 |
|---|---|---|
| `type` | カタログの `type` | カタログの検査 |
| `ucIndexKey`、`elementLabel` | 対応表のキーと、要素の呼び名 | 対応表の読み込みと検査 |
| `source` | 正本の入口の既定の置き場 | 骨格の手順 |
| `compiledBy`、`bundleFile` | まとめを作るスクリプトと、まとめのファイル名 | `compileContracts.js` / `compileRdbSchema.js` |
| `load(contractsDir, contract)` | 正本を読み、確かめて、まとめを返す | `compileContracts.js` |
| `readBundle`、`elementIds`、`missingBundle`、`missingElement` | 生成済みのまとめの読み方、要素の ID、誤りの文 | `validateUcIndex.js` |
| `checkUse(bundle, id)` | 機能が使う要素の検査 (例の必須など) | `validateUcIndex.js` |
| `definition(bundle, id)` | 要素の定義 (回し直しで変えていないかを比べる) | `validateUcIndex.js --keep-from` |
| `slice` | 切り出しのファイル名と、切り出す値の作り方 | `compileContracts.js` |
| `tiers(contract, ids, { contractsDir })` | 機能が使う要素から、提供するティアと使うティアを返す | `runState.js uc-tiers` |
| `providerTiers(contract, { contractsDir })` | 契約の要素を提供するティアの一覧 (実行設定の `provides` の元) | `genConfig.js` |

検査 (`checkUse`) を必ず書く。確かめられない契約は、ゲートにならない。

表には、契約テストと契約からのコードを作る項目 (`tests`・`codegen`・`generate`) も残っているが、手順からは呼ばない。
