<!-- 0.1.31: d2-run/references から d2-common へ移した (書き手は d2-foundation の genConfig.js、読み手は d2-run・runGates.js・d2-implement・d2-foundation) -->
# `.distillery/config.yaml` の形

対象プロジェクトの実行設定。段階③ (d2-foundation phase=F5) が ADR と契約カタログから生成し、人が確認する。
`d2-run` と `<skills>/d2-common/scripts/runGates.js` が読む。v1 の `impl-config.yaml` を次の点で簡素化した:
`specs_root` / `repo_root` の分離を廃止 (同一リポ)、ティアごとの BDD コマンドを廃止 (ティア BDD は契約テストに置換)、
`capabilities.ui_review` を `capabilities.browser` に統合。

```yaml
schema_version: "2.0"
docs_root: docs                      # 要求・ADR・as-built の置き場 (既定 docs)
tiers:
  - id: backend-api                  # ティア id
    dir: apps/backend-api            # ティアのフォルダ (ADR の dir そのまま。無ければ apps/<id>。リポ直下の facade でもよい)
    kind: backend                    # frontend | backend | worker | data-pipeline | cli | mcp-server
    lang: typescript                 # 言語。同じ名前の言語の組 (d2-common/profiles/) があれば、その組の道具が既定になる (profile があれば、その名前の組)
    provides: [api, events]          # 提供する契約 id
    consumes: [db]                   # 消費する契約 id
    commands:                        # ゲートと一括チェック (scripts/check.mjs) が実行するコマンド。{report} はレポート出力先に置換される。機械チェックの ADR の checks から作る (0.3.0)
      format_check: npm run format:check -w apps/backend-api
      lint: npm run lint -w apps/backend-api
      build: npm run build -w apps/backend-api          # tsc -p . (dist/ に出す。型の検査を含む)
      unit: npm run test -w apps/backend-api -- --run --reporter=json --outputFile={report}
      contract: npm run test:contract -w apps/backend-api -- --run --reporter=json --outputFile={report}   # 契約を提供するティアだけ
      security: npm audit -w apps/backend-api --audit-level=high --omit=dev && qlty check ... apps/backend-api   # 依存の脆弱性と SAST。ゲートでは落ちても advisory
    # reports: {unit: tap}           # レポートの形。vitest と cucumber の JSON 以外 (junit-xml / tap) のときだけ出る
    # unit_tests: ["**/*_test.go"]   # 単体テストのファイルの glob (ティアのフォルダからの相対)。機械チェックの ADR の test の files に書いたティアだけ出る
datastore_owner: backend-api         # migration を持つティア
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
commands:                            # ティアをまたぐコマンド。{slug} は UC slug、{report} はレポート出力先
  arch_test: npx depcruise --config .dependency-cruiser.cjs --output-type err apps packages
  quality: qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium   # lint + SAST (qlty)。static ゲートでリポ全体に 1 回
  uc_bdd: npx cucumber-js --tags "@uc:{slug}" --format json:{report}
  acceptance_api: npx cucumber-js --tags "@uc:{slug} and @acceptance and not @browser" --format json:{report}
  acceptance_browser: npx cucumber-js --tags "@uc:{slug} and @acceptance and @browser" --format json:{report}
ci:                                  # 機械チェックの ADR の checks.ci.setup があるときだけ。genCi.js が、言語ごとの組の準備の手順の後に並べる
  setup:
    - {name: "Go を入れる", uses: "actions/setup-go@v5", with: {go-version: "1.23"}}
    - {run: "sudo apt-get install -y -qq postgresql"}
capabilities:
  browser: false                     # true のとき受入ゲートで acceptance_browser も実行する
  has_asyncapi: true
  has_kvs: false
  has_design_system: true
testing:                             # テストの土台の方式 (0.5.0)。既定どおりで TypeScript・HTTP・pglite の形なら、この欄は出ない
  steps: javascript                  # step 定義と support の言語: typescript | javascript
  drivers: [command]                 # シナリオが対象を動かす口: http | command | browser
  db: postgres-temp                  # テスト用の DB の起こし方: pglite | postgres-temp | none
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

## 言語ごとに変わる欄

上の例は TypeScript の組の既定である。コマンドは、ティアの言語の組 (`<skills>/d2-common/profiles/<組>/profile.json`) の既定と、機械チェックの ADR の `checks` から決まる。

| 欄 | TypeScript の組 | bash の組 | 組が無い言語 |
|---|---|---|---|
| `tiers[].dir` | ADR の `dir` (既定 `apps/<id>`) | ADR の `dir` (リポ直下でもよい) | 同じ |
| `tiers[].commands` | biome / tsc / vitest | shfmt / shellcheck / `bash -n` / bats / node:test (契約テスト) | 機械チェックの ADR に書いたコマンドだけ |
| `tiers[].reports` | 出ない (vitest の JSON は runGates が見分ける) | `{unit: tap}` (契約を提供するティアは `contract: tap` も) | ADR の `report` |
| `tiers[].unit_tests` | 出ない (組の `tier.unit_tests` = `src/**/*.test.ts`・`src/**/*.test.tsx`) | 出ない (組の `test/**/*.bats`・`test/**/*.bash`) | ADR の `test` の `files` (必須) |
| `commands.arch_test` | `npx depcruise ...` | `node scripts/arch-text-check.mjs` | ADR の `checks.repo.arch` (`none` なら出ない) |

`unit_tests` を読むのは `<skills>/d2-common/scripts/checkScaffoldChanges.js` (足場の段の受理) である。設定に無ければ、組の `tier.unit_tests` で補う。

## テストの土台の方式 `testing`

テスト方針の ADR の `testing` と、ティア・契約から決まる既定を、genConfig.js が解決して書く。
種類の表と既定の決め方の正本は `<skills>/d2-common/scripts/lib/testing.js` である。

| 場合 | 設定の `testing` |
|---|---|
| ADR に `testing` が無く、既定が `steps: typescript`・`drivers` が `http` (と `browser`)・`db` が `pglite` か `none` | 出ない (0.4.0 までの設定と同じ出力にする) |
| それ以外 (ADR に既定と違う値を書いた・TypeScript 以外の構成) | 解決した `{steps, drivers, db}` が出る |
| ADR の `testing.scenarios` に既定と違う置き場を書いた | 解決した `{steps, drivers, db}` に、既定と違う欄だけの `scenarios` が付いて出る |

読む側は、`lib/testing.js` の `testingOf(config)` を使う。
`testing` が無い設定では、設定のティア・契約・`capabilities.browser`・`datastore_owner` から既定を決めて返す。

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
| `acceptance_first` | 真偽値 | `false` | 受入のシナリオが先にある。true のとき、シナリオの段は割り当て済みの受入基準のシナリオを新しく書かず、既存のシナリオ (`@acceptance:<ID>` のタグで探す) を使う |

- パスはリポのルートからの相対で書く (先頭の `/` と `..` は使えない)。glob の `**` はフォルダをまたぎ、`*` は 1 つの名前の中に当たる
- 設定には既定と違う欄だけが出る。読む側は `lib/scenarios.js` の `scenariosOf(config)` (設定のオブジェクトから) か `loadScenarios(root)` (リポのルートから) で既定を補う
- 機能に属するシナリオは、置き場のファイルのうち、Feature か Scenario のタグに `@uc:<slug>` を持つシナリオである (1 つのシナリオが複数の機能に属してよい)
- `testing.scenarios` がある設定では、シナリオの承認の指紋 (`runState.js scenario-approve`) を、受入のシナリオのファイルの bytes ではなく「その機能のタグを持つシナリオ」の内容で作る
- 基盤のひな形の cucumber の設定 (`cucumber.js`・`cucumber.cjs`) は既定の置き場を読む。置き場を変えたプロジェクトでは、cucumber の設定をプロジェクトの側で合わせる

`db` の既定は、DB の契約 (`rdb-schema`) が設定に無ければ `none` である。
契約の骨格より前 (F5) の設定では `none` になり、契約込みで作り直した設定 (F8) で `pglite` か `postgres-temp` になる。

## ゲートとコマンドの対応

| ゲート | 実行するもの | 並列 |
|---|---|---|
| static | 各ティアの `format_check` / `lint` / `build` (無い古い config は `typecheck`) / `security` (落ちても advisory) と `commands.arch_test`、リポ全体の `commands.format`・`commands.quality` (qlty)・`commands.secrets`、生成物の鮮度 (`scripts/check.mjs --only generate`。あるときだけ。落ちても advisory) | ティア並列 |
| unit | 各ティアの `unit` | ティア並列 |
| contract | 契約の提供側ティア (`contracts[].provider` / `tiers[].provides`) の `contract` だけ。消費側は skipped (not a provider)。提供側が無ければ pass (検査対象なし) | ティア並列 |
| uc-bdd | `commands.uc_bdd` | 単発 |
| acceptance | `commands.acceptance_api`、`capabilities.browser` が true なら続けて `commands.acceptance_browser` | 順次 |

無いコマンドは skip として記録する (失敗にはしない)。判定は終了コードだけ (v1 gates.md と同じ)。
