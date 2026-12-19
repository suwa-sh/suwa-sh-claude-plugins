<!-- 0.1.31: d2-run/references から d2-common へ移した (書き手は d2-foundation の genConfig.js、読み手は d2-run・runGates.js・d2-implement・d2-foundation) -->
# `.distillery/config.yaml` の形

対象プロジェクトの実行設定。段階③ (d2-foundation の genConfig.js) が ADR と契約カタログから生成し、人が確認する。
コマンドは、機械チェックの ADR の `checks` に書いたものだけが出る (言語ごとの既定は無い。書き忘れがあると、genConfig は設定を書かずに誤りで止まる)。
`d2-run` と `<skills>/d2-common/scripts/runGates.js` が読む。v1 の `impl-config.yaml` を次の点で簡素化した:
`specs_root` / `repo_root` の分離を廃止 (同一リポ)、ティアごとの BDD コマンドを廃止 (ティア BDD は契約テストに置換)、
`capabilities.ui_review` を `capabilities.browser` に統合。

```yaml
schema_version: "2.0"
docs_root: docs                      # 要求・ADR・as-built の置き場 (既定 docs)
delivery: pr                         # 取り込みの方式 (0.5.0)。pr = 機能ごとに PR を作り、CI が通ってから取り込む (既定) / local = 手元で main を早送りする。ADR の delivery から
tiers:
  - id: backend-api                  # ティア id
    dir: apps/backend-api            # ティアのフォルダ (ADR の dir そのまま。無ければ apps/<id>。リポ直下の facade でもよい)
    kind: backend                    # frontend | backend | worker | data-pipeline | cli | mcp-server
    lang: typescript                 # 言語 (ADR の lang そのまま)
    provides: [api, events]          # 提供する契約 id
    consumes: [db]                   # 消費する契約 id
    commands:                        # ゲートと一括チェック (scripts/check.mjs) が実行するコマンド。{report} はレポート出力先に置換される。機械チェックの ADR の checks.tiers から作る。none にした観点のキーは出ない (unit と、契約を提供するティアの contract は none にできないので、必ず出る)
      format_check: npm run format:check -w apps/backend-api
      lint: npm run lint -w apps/backend-api
      build: npm run build -w apps/backend-api          # tsc -p . (dist/ に出す。型の検査を含む)
      unit: npm run test -w apps/backend-api -- --run --reporter=json --outputFile={report}
      contract: npm run test:contract -w apps/backend-api -- --run --reporter=json --outputFile={report}   # 契約を提供するティアだけ
      security: npm audit -w apps/backend-api --audit-level=high --omit=dev && qlty check ... apps/backend-api   # 依存の脆弱性と SAST。ゲートでは落ちても advisory
    reports: {unit: vitest-json, contract: vitest-json}   # レポートの形 (vitest-json / cucumber-json / junit-xml / tap)。ゲートは、この形でレポートを読む
    unit_tests: ["src/**/*.test.ts"]                      # 単体テストのファイルの glob (ティアのフォルダからの相対)。checks の test の files
    contract_tests: ["test/contract/**"]                  # 契約テストのファイルの glob (同じ)。checks の contract の files。契約を提供するティアだけ
datastore_owner: backend-api         # 移行ファイルを持つティア
contracts:
  - id: api
    type: openapi                    # openapi | asyncapi | rdb-schema | cli-command (種類の表は d2-contract の contract-registry.md)
    source: contracts/openapi/openapi.yaml
    provider: backend-api
    consumers: [frontend]
  - id: events
    type: asyncapi
    source: contracts/asyncapi/asyncapi.yaml
    provider: backend-api
    consumers: [worker]
  - id: db
    type: rdb-schema
    source: contracts/db/rdb-schema.yaml
    provider: backend-api
    consumers: [worker]
commands:                            # ティアをまたぐコマンド。{slug} は UC slug (ゲートはいまの機能、一括チェックの ci は機能ごとに回して入れる)、{report} はレポート出力先、{files} は検査するファイル (ゲートと ci は全体を表す .、hook はコミットするファイル)
  generate: npm run codegen          # 生成のコマンド (契約からのコードなど)。checks.repo.generate が none なら出ない。ゲートと ci は、回した後に作業ツリーに差分が出たら落とす
  arch_test: npx depcruise --config .dependency-cruiser.cjs --output-type err apps   # 依存の向き。checks.repo.arch を書いたときだけ。道具の名前で書くと、対象はティアのフォルダだけ (共有のフォルダも見るなら {cmd} で書く)
  format: qlty check --no-fix --no-progress --no-upgrade-check --filter biome --fail-level fmt {files}   # 整形の検査 (qlty の整形器だけ)
  quality: qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium   # lint + SAST (qlty)。static ゲートでリポ全体に 1 回
  secrets: qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium --filter trufflehog   # 秘密情報の検出
  uc_bdd: npx cucumber-js --tags "@uc:{slug}" --format json:{report}
  acceptance_api: npx cucumber-js --tags "@uc:{slug} and @acceptance and not @browser" --format json:{report}
  acceptance_browser: npx cucumber-js --tags "@uc:{slug} and @acceptance and @browser" --format json:{report}
reports: {uc_bdd: cucumber-json, acceptance_api: cucumber-json, acceptance_browser: cucumber-json}   # シナリオのレポートの形
test_db:                             # テスト用の DB (0.5.0)。checks.test_db が none なら出ない
  prepare: bash scripts/db/test-db.sh prepare        # 空の DB を用意する
  migrate: bash scripts/db/migrate.sh                # 移行を流す
  stop: bash scripts/db/test-db.sh stop              # 止める (決めていれば)
  env: {DATABASE_URL: "postgresql://127.0.0.1:54329/app_test"}   # 接続先を渡す環境変数。用意・移行・契約テスト・シナリオに同じ値を渡す
  migrations: ["apps/backend-api/migrations/**"]     # 移行ファイルの glob (リポのルートからの相対)。足すだけで、既にあるものは書き換えない
ci:                                  # CI の準備の手順 (checks.ci.setup)。CI の定義は、この順で準備してから node scripts/check.mjs --mode ci を呼ぶ
  setup:
    - {name: "Go を入れる", uses: "actions/setup-go@v5", with: {go-version: "1.23"}}
    - {run: "sudo apt-get install -y -qq postgresql"}
capabilities:
  browser: false                     # true のとき受入ゲートで acceptance_browser も実行する
  has_asyncapi: true
  has_kvs: false
  has_design_system: true
testing:                             # step 定義の言語とシナリオの置き場 (0.5.0)。必ず出る
  steps: javascript                  # step 定義と support の言語: typescript | javascript。決定の記録に書いたときだけ出る (無ければ scenarios.steps が置き場を決める)
  scenarios:                         # シナリオと step 定義の置き場。既定と違う欄だけが出る (全部が既定なら scenarios は出ない)
    uc: features/uc/<slug>.feature
    acceptance: ["features/atdd/**/*.feature"]
    steps: features/uc/steps/<slug>.steps.js
    acceptance_steps: features/atdd/steps/<slug>.steps.js
    acceptance_first: true
models:
  implementer: null                  # null = セッション既定モデル。d2-run が実際のモデル名に解決する
  verifier: opus                     # Agent/Task の model パラメータに渡せる有効値 (opus / sonnet / haiku 等)。
                                     # `claude-opus-5` のようなフル ID は model パラメータとして無効なので使わない。
                                     # implementer と同じモデルに解決されてもよい (独立検証の条件は別サブエージェント + 同等以上のモデル)
```

- `verifier` は `Agent` / `Task` ツールの `model` パラメータへそのまま渡せる短い別名 (`opus` / `sonnet` / `haiku` など) を書く。フルのモデル ID は `model` パラメータとして無効になる。
- `implementer: null` はセッション既定モデルを指す。d2-run は起動時に implementer を実際のモデル名へ解決し、verifier と並べて `models_resolved` に記録する。
  独立検証の条件は「別のサブエージェント (文脈が新しい) で、実装役と同等以上のモデル」。同じモデル ID に解決されても止めない (別名の解決先は Claude Code 側で変わる。0.1.13 の実走では両方 claude-opus-5-5)。
  verifier を実装役より弱いモデルにしない (例: 実装役 opus に対して haiku)。

## 決定の記録から出る欄

コマンドと、その周りの欄は、機械チェックの ADR の `checks` から出る (欄の形は d2-decide の `references/decision-candidates/machine-checks.md`)。

| 設定の欄 | 決定の記録の欄 | 読む側 |
|---|---|---|
| `delivery` | ADR の `delivery` (無ければ `pr`) | 進行役 (取り込みの手順) |
| `tiers[].commands`・`tiers[].reports` | `checks.tiers.<id か *>` | runGates.js、一括チェック |
| `tiers[].unit_tests` | `checks.tiers.<id>.test.files` | `<skills>/d2-common/scripts/checkScaffoldChanges.js` (足場の段の受理。単体テスト以外を変えていないか)。単体テストを回すティアに無ければ、誤りで止まる (言語ごとの既定の glob は無い) |
| `tiers[].contract_tests` | `checks.tiers.<id>.contract.files` | 同じ (契約テストは担当が書くファイルとして、変えてよい)。契約テストを回すティアに無ければ、誤りで止まる |
| `commands`・`reports` | `checks.repo` | runGates.js、一括チェック |
| `test_db` | `checks.test_db` | runGates.js・一括チェック (用意 → 移行 → テスト → 停止)、`checkScaffoldChanges.js --migrations` (既存の移行ファイルを書き換えていないか) |
| `ci.setup` | `checks.ci.setup` | CI の定義 (基盤の担当が、この順で並べる) |

`pre_merge` (取り込む前のコマンド) は 0.5.0 で外した。PR の CI が同じ役割を果たす。

## 基盤の見本 `foundation_sample`

基盤の受理と再検査で使うタグ `@uc:<slug>` の slug を kebab-case で控える。
`genConfig.js --sample <slug>` で設定し、再生成でも引き継ぐ。
`checkFoundation.js` は `--sample`、この欄、`foundation-sample` の順で使う。

## step 定義の言語とシナリオの置き場 `testing`

欄は `steps` (step の言語) と `scenarios` (シナリオの置き場) の 2 つである。
`drivers` と `db` は 0.5.0 で外した (テストの土台は担当が作る。テスト用の DB は上の `test_db` が正)。

テスト方針の ADR の `testing` を、genConfig.js が写す。ティアの言語から既定を決めない。
step 定義の置き場 (`steps` か `scenarios.steps`) が決定の記録に無ければ、genConfig.js は設定を書かずに誤りで止まる。
欄の検査の正本は `<skills>/d2-common/scripts/lib/scenarios.js` である。

| ADR の `testing` | 設定の `testing` |
|---|---|
| `steps` を書いた | `steps` が出る |
| `scenarios` に既定と違う置き場を書いた | 既定と違う欄だけの `scenarios` が出る |
| `steps` も `scenarios.steps` も無い | 誤り (設定を書かない) |

読む側は、`lib/scenarios.js` の `scenariosOf(config)` を使う。

### シナリオの置き場 `testing.scenarios`

機能のシナリオ・受入のシナリオ・step 定義・support の置き場である。テスト方針の ADR の `testing.scenarios` を genConfig.js が写す。
欄の表と既定、シナリオを探す処理の正本は `<skills>/d2-common/scripts/lib/scenarios.js` である。

| 欄 | 形 | 既定 | 意味 |
|---|---|---|---|
| `uc` | ひな形 (文字列) | `features/<業務>/<slug>.feature` | 機能のシナリオのファイル。`<slug>` は UC の slug、`<業務>` は use-cases.yaml の `business` に置き換える。`<slug>` は必須 |
| `acceptance` | glob の配列 | `["features/acceptance/**/*.feature"]` | 受入のシナリオの置き場。機能のシナリオのファイルは、書かなくても常に探索範囲に入る |
| `steps` | ひな形 (文字列) | `features/step_definitions/<slug>.steps.<拡張子>` (拡張子は `testing.steps` が typescript なら `ts`、javascript なら `js`) | 機能のシナリオの step 定義のファイル。`<slug>` は必須 |
| `acceptance_steps` | ひな形 (文字列) | `steps` と同じ | 受入のシナリオの置き場にあるシナリオの step 定義のファイル。`<slug>` は必須 |
| `support` | glob の配列 | `["features/support/**"]` | World・hooks・ドライバの置き場 |
| `acceptance_first` | 真偽値 | `false` | 受入のシナリオが先にある。true のとき、シナリオの段は割り当て済みの受入基準について既存のシナリオ (`@acceptance:<ID>` のタグで探す) を本文を変えずに使い、不足分だけ `acceptance` の置き場に足す |

- パスはリポのルートからの相対で書く (先頭の `/` と `..` は使えない)。glob の `**` はフォルダをまたぎ、`*` は 1 つの名前の中に当たる
- 設定には既定と違う欄だけが出る。読む側は `lib/scenarios.js` の `scenariosOf(config)` (設定のオブジェクトから) か `loadScenarios(root)` (リポのルートから) で既定を補う
- 機能に属するシナリオは、置き場のファイルのうち、Feature か Scenario のタグに `@uc:<slug>` を持つシナリオである (1 つのシナリオが複数の機能に属してよい)
- `testing.scenarios` がある設定では、シナリオの承認の指紋 (`runState.js scenario-approve`) を、受入のシナリオのファイルの bytes ではなく「その機能のタグを持つシナリオ」の内容で作る
- シナリオの道具の設定は、基盤の担当が、この置き場を読む形で置く


## ゲートとコマンドの対応

| ゲート | 実行するもの | 並列 |
|---|---|---|
| static | 最初に `commands.generate` (あれば。回した後に作業ツリーに差分が出たら落とす)。続けて、各ティアの `format_check` / `lint` / `build` (無い古い config は `typecheck`) / `security` (落ちても advisory) と `commands.arch_test`、リポ全体の `commands.format`・`commands.quality` (qlty)・`commands.secrets`、distillery2 の生成物の鮮度 (`scripts/check.mjs --only generate --no-codegen`。あるときだけ。落ちても advisory) | ティア並列 |
| unit | 各ティアの `unit` | ティア並列 |
| contract | `contracts` に載る契約の提供側 (`contracts[].provider` と CLI 契約のコマンドごとの `tier`) の `contract` だけ。消費側は skipped (not a provider)。提供側が無ければ pass (検査対象なし)。回した後に、契約の要素と契約テストを照合する (下)。照合するのは機能が使う要素のすべてで、--tiers で絞っても変わらない。試し回し (--trial) で --tiers を付けたときだけ、そのティアが提供する要素に絞る | ティア並列 |
| uc-bdd | `commands.uc_bdd`。レポートで通ったシナリオが 1 本以上必要 | 単発 |
| acceptance | `commands.acceptance_api`、`capabilities.browser` が true なら続けて `commands.acceptance_browser`。両方のレポートを合わせて通ったシナリオが 1 本以上必要。機能の一覧で `acceptance_ids: []` と空白以外を含む理由 `no_acceptance_reason` を持つ機能は、受入を実行せず理由付きの `not_applicable` とする | 順次 |

無いコマンドは skip として記録する (失敗にはしない)。判定は終了コードと、テストのレポートである。

### テスト用の DB (contract / uc-bdd / acceptance)

DB の契約に表があるとき (契約のまとめ `contracts/generated/rdb-schema.bundle.yaml` に表がある)、ゲートは `test_db.prepare` → `test_db.migrate` → テスト → `test_db.stop` の順で回し、4 つに `test_db.env` の環境変数を渡す。

- 用意か移行が落ちたら、テストを回さずにゲートを落とす (停止は回す)
- 停止が落ちても、テストの結果は変えない (記録に残して報告する)
- 表があるのに設定に `test_db` が無ければ、何も回さずにゲートを落とす
- ゲートの記録 (`gates.json`) には、渡した変数の名前だけを残す (接続先の値は残さない)。コマンドの出力 (`output_tail`)・落ちたテストの名前 (`failed_tests`)・直して書くレポート (`<名前>.json`) に値が出ていたら、`<変数の名前>` に置き換えて伏せる (4 文字未満の値は置き換えない)。コマンドが書いた元のレポート (TAP・XML と、そのまま使う JSON) は加工しない

### 契約の要素と契約テストの照合 (contract)

契約の要素 (operation・メッセージ・表・コマンド) ごとに、要素の ID を名前に持つ契約テストが要る。足りない要素は、ゲートの記録の `contract_elements.missing` に出て、契約ゲートが落ちる。
契約テストを回したのに照合できないとき (`contracts/` が無い、対応表 `contracts/uc-index.yaml` が読めない、`all` で契約のまとめが読めない) も、契約ゲートが落ちる (`contract_elements.checked: false` と `reason`)。契約を提供するティアが無い構成は、照合の対象が無いので落とさない。
種類の違う要素 (例: operation とコマンド) で ID が重なっていると、照合が取り違えるので、契約ゲートが落ちる (`contract_elements.duplicate_ids`)。契約の側で、どちらかの ID を変える。

| 引数 | 値 | 意味 |
|---|---|---|
| `--contract-elements` | `uc` (既定) | その機能が使う要素 (`contracts/uc-index.yaml` の機能の欄) |
| | `all` | 契約のまとめにある全要素 (基盤の受理) |
| `--contract-tests` | `passed` (既定) | 通ったテストが 1 件以上。保留 (`# TODO` / `# SKIP`)・飛ばしたテストは数えない (機能の受理) |
| | `present` | 保留でもテストが 1 件以上ある (基盤の受理。まだ実装が無い要素の契約テストは、中身を書いて保留にする) |

- テスト名の中の ID は、前後が英数字・`_`・`-` でないものだけを数える (`stock` は `stock_movements` に当たらない)
- 入れ子のテスト (まとまりの中のテスト) は、外側のまとまりの名前から ` > ` でつないだ名前で照合する。外側のまとまりに付けた保留は、中のテストにも及ぶ
