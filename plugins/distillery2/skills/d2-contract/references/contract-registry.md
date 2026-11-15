# 契約の種類 (契約レジストリ)

契約は、ティアの間の依存面 (API、メッセージ、共有するデータの形、コマンド) を宣言したものである。
生成、検証、書き込みの保護の対象にする。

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

契約テストは提供するティアの言語の組で、契約からのコードは使うティア (提供するティアを含む) の言語の組で決まる。
組は、実行設定の `tiers[].profile`、無ければ `tiers[].lang` である。

| type | 契約テスト | 契約からのコード (`packages/contracts/<id>/`) | 言語を問わない生成物 |
|---|---|---|---|
| `openapi` | typescript: `<operationId>.test.ts` (vitest + supertest + ajv) | typescript: `types.ts`、`client.ts`、`server.ts`、`test-headers.json` | `stubs/<operationId>.<status>.json` |
| `asyncapi` | typescript: `messages.test.ts` | typescript: `validators.ts` | — |
| `rdb-schema` | typescript: `db-schema.test.ts` (vitest + pglite) / ほかの組と組なし: `db-schema.test.mjs` (node:test + 一時の PostgreSQL) | typescript: `tables.ts` / bash: `<id>.sh`、`schema.json`、`README.md` | `<提供するティア>/migrations/0001_schema.sql` |
| `cli-command` | typescript: `<コマンドの ID>.test.ts` (vitest) / ほかの組と組なし: `<コマンドの ID>.test.mjs` (node:test) | — | — |

作り方を持たない組のティアには、その生成物を作らない。
作らなかったものは、生成のスクリプトの結果の `unsupported` に出る (契約の id、種類、`tests` か `codegen`、組の名前、何が足りないかを言う `message`)。
openapi と asyncapi の契約テストは typescript の版だけがある。ほかの組のティアが提供すると、契約テストが 1 件も作られず、契約テストのゲートが「0 件」で落ちる。原因は `unsupported` の `message` に出る。

## type: openapi

- **正本**: `contracts/openapi/openapi.yaml` (分割できる)。`compileContracts.js` が redocly でまとめる。`--check` は正本との一致を見る。
- **切り出し**: `contract-slice.json` の `openapi` に、機能の operation と、`$ref` で届く component を入れる。`fixtures` に、機能が参照するテスト用データを入れる。
- **検査** (`validateUcIndex.js`): 機能が使う operation がまとめにあること。例の必須、テスト用の要求の形、区別できない例 ([uc-index.md](uc-index.md))。
- **契約テスト**: 例ごとに、要求を送り、status と応答の本文を確かめる。例が無い所は `it.todo` になる。
- **配るもの**: 提供する側には `server.ts` の型と切り出し。使う側には `client.ts`、スタブ、切り出し。正本の全体は配らない。

## type: asyncapi

- **正本**: `contracts/asyncapi/asyncapi.yaml`。`bundleAsyncapi.js` (ref-parser) でまとめる。operation の channel は参照のまま残す。
- **切り出し**: `contract-slice.json` の `asyncapi` に、機能の message を扱う operation と、channel、message、payload の schema を入れる。
- **検査**: 機能が使う message が、まとめの `components.messages` にあること。
- **契約テスト**: message の例を、payload の schema で確かめる。例が無い message は `it.todo` になる。
- **配るもの**: 提供する側と使う側の両方に、`validators.ts` と切り出し。

## type: rdb-schema

- **正本**: 入口 `contracts/db/rdb-schema.yaml` (domains の一覧) と `db/domains/<id>.yaml`。`compileRdbSchema.js` がまとめ、列、型、外部キーを確かめる。
- **切り出し**: `rdb-slice.yaml` に、機能の表の全文と、外部キーの参照先 (キーの列だけ。読み取り専用) を入れる。
- **検査**: 機能が使う表が、まとめにあること。
- **契約テスト**: テスト用の DB に migration を当て、`information_schema` とまとめを突き合わせる。一意制約 (主キーと UNIQUE) が 2 件目の行を弾くことも確かめる。
  typescript の組は vitest と pglite、ほかの組と組なしは node:test と一時の PostgreSQL で回す ([contract-tests.md](contract-tests.md) の「DB 契約テスト」)。
- **契約からのコード**: `genRdbDdl.js` が作る。
  - typescript: `tables.ts` (row 型と、表と列の名前の定数)。
  - bash: `<id>.sh` (source して使う定数)、`schema.json` (表の定義の写し)、`README.md`。
- **bash の定数の名前**: 接頭辞を `P` として、次の形になる。

  | 定数 | 値 |
  |---|---|
  | `P_TABLE_<表>` | 表の名前 |
  | `P_PK_<表>` | 主キーの列 (空白区切り) |
  | `P_COLUMNS_<表>` | 全部の列 (空白区切り) |
  | `P_COL_<表>_<列>` | 列の名前 |
  | `P_ENUM_<表>_<列>` | 列挙値 (空白区切り。値に空白があれば出さない) |
  | `P_<表>_<列>_<値>` | 列挙値 1 つ |

  接頭辞は、カタログの契約の `const_prefix` である。書かなければ、契約の id を大文字にしたものになる (`management-db` は `MANAGEMENT_DB`)。
  名前は英大文字、数字、`_` に直す。直した名前が重なると、生成が誤りで止まる。
- **migration**: 提供するティア (実行設定の `datastore_owner`) の `migrations/0001_schema.sql` に置く。

## type: cli-command

コマンドライン型のティアが提供するコマンドの契約である。

- **正本**: `contracts/cli/` の下の YAML。入口 (カタログの `source`) の形は下の「コマンドの契約の形」。`compileContracts.js` がまとめる。
- **切り出し**: `contract-slice.json` の `cli-command` に、機能が使うコマンドと、入口の `commands` 以外のキー (規約など) を入れる。
  カタログにこの種類の契約があるプロジェクトだけ、このキーが出る。
- **検査**: 機能が使うコマンドがまとめにあること。起動するコマンドと例の必須、例の形、区別できない例 ([uc-index.md](uc-index.md))。
- **契約テスト**: `<コマンドの tier のフォルダ>/test/contract/<コマンドの ID>.test.mjs`。Node の標準のテストランナー (node:test) がコマンドを子プロセスで起動し、例の終了コード、標準出力、標準エラーを照合する。
  提供するティアの言語を問わない (typescript の組のティアだけ、同じ照合を vitest で回る `.test.ts` にする)。書き方は [contract-tests.md](contract-tests.md) の「コマンドの契約テスト」。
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
| `commands[].x-test-command`、`x-test-examples` | 機能が使うコマンドでは必須 | [contract-tests.md](contract-tests.md) の「コマンドの契約テスト」 |
| そのほかのキー | — | 検査せず、まとめと切り出しにそのまま残す |

機能とコマンドの対応 (どの機能がそのコマンドを決めたか、使うか) は、正本ではなく `uc-index.yaml` の `commands` に書く。

## 種類の足し方

1. `scripts/lib/kinds/<名前>.js` を書く。持つ項目は下の表のとおり。
2. `scripts/lib/contractKinds.js` の `KINDS` に 1 件足す。
3. この文書に種類の節を足し、`tests/distillery2/d2-contract/` にテストを足す。

スクリプト (`compileContracts.js`、`validateUcIndex.js`、`genContractTests.js`)、関与ティア (`runState.js`)、生成物のパターン (`generators.js`)、対応表のスキーマは、表から引くので直さない。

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
| `providerTiers(contract, { contractsDir })` | 契約の要素を提供するティアの一覧 (実行設定の `provides` と、契約テストのコマンドを出すティアの元) | `genConfig.js` |
| `tests[<組>]` | 契約テストの作り方 (提供するティアの組ごと。`'*'` は言語を問わない) | `genContractTests.js` / `genRdbDdl.js` |
| `codegen[<組>]` | 契約からのコードの作り方 (使うティアの組ごと)。`outputs` に生成物のパターンを書く | 同上、`generators.js` |
| `outputs` | 言語を問わない生成物のパターン | `generators.js` |
| `generate(ctx)` | `tests` と `codegen` を引いて、生成するファイルを足す | `genContractTests.js` |

検査 (`checkUse`) を必ず書く。確かめられない契約は、ゲートにならない。

## 組ごとの生成の足し方

既にある種類に、別の言語の契約テストか契約からのコードを足すときは、その種類の `tests` か `codegen` に、組の名前のキーで 1 件足す。
組は `d2-common/profiles/<名前>/profile.json` である。
契約テストを回すコマンドは、組の `tier.tools.contract` と `tier.defaults.contract` に書く。
