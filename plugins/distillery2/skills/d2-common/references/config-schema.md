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
  - id: backend-api                  # ティア id (= apps/ 配下のディレクトリ名)
    dir: apps/backend-api
    kind: backend                    # frontend | backend | worker | data-pipeline | cli | mcp-server
    lang: typescript
    provides: [api, events]          # 提供する契約 id
    consumes: [db]                   # 消費する契約 id
    commands:                        # ゲートと一括チェック (scripts/check.mjs) が実行するコマンド。{report} はレポート出力先に置換される。機械チェックの ADR の checks から作る (0.3.0)
      format_check: npm run format:check -w apps/backend-api
      lint: npm run lint -w apps/backend-api
      build: npm run build -w apps/backend-api          # tsc -p . (dist/ に出す。型の検査を含む)
      unit: npm run test -w apps/backend-api -- --run --reporter=json --outputFile={report}
      contract: npm run test:contract -w apps/backend-api -- --run --reporter=json --outputFile={report}   # 契約を提供するティアだけ
      security: npm audit -w apps/backend-api --audit-level=high --omit=dev && qlty check ... apps/backend-api   # 依存の脆弱性と SAST。ゲートでは落ちても advisory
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

## テストの土台の方式 `testing`

テスト方針の ADR の `testing` と、ティア・契約から決まる既定を、genConfig.js が解決して書く。
種類の表と既定の決め方の正本は `<skills>/d2-common/scripts/lib/testing.js` である。

| 場合 | 設定の `testing` |
|---|---|
| ADR に `testing` が無く、既定が `steps: typescript`・`drivers` が `http` (と `browser`)・`db` が `pglite` か `none` | 出ない (0.4.0 までの設定と同じ出力にする) |
| それ以外 (ADR に既定と違う値を書いた・TypeScript 以外の構成) | 解決した `{steps, drivers, db}` が出る |

読む側は、`lib/testing.js` の `testingOf(config)` を使う。
`testing` が無い設定では、設定のティア・契約・`capabilities.browser`・`datastore_owner` から既定を決めて返す。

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
