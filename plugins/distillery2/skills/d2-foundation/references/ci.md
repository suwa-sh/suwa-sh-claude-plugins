# CI (.github/workflows/ci.yml)

F5 と F8 の genCi が生成する。機械チェックの一括実行 `node scripts/check.mjs --mode ci` を回す 1 本の job (0.3.0)。一括チェックは genCheck.js が `.distillery/config.yaml` から作る (コマンドの正はローカルの `runGates.js` と同じ config)。

走るのは main と `feature/**` への push (`on: push: branches: [main, 'feature/**']`)。PR は作らないので pull_request では回さない (0.1.26)。d2-run が push するのは main だけ (remote があるとき)。

## job

- `check` の 1 本: checkout (credential を残さない) → setup-node → `npm ci` → 言語ごとの準備 → qlty の install (SHA ピン) → `node scripts/check.mjs --mode ci`
- 一括チェックは 6 観点を順に回し、落ちたものを最後にまとめて exit 1: generate (生成物の鮮度) → format → lint (アーキテストを含む) → build → test (単体・提供側の契約・UC のシナリオ・受入) → security (秘密情報・ティアごとの依存の脆弱性と SAST)
- generate は distillery2 のスクリプトが要る。CI では `.distillery/distillery2.lock.json` の repo と commit を取る (genCheck.js がプラグインの commit を書く)

## 準備の手順 (言語の実行環境と道具の導入)

準備の手順は、次の 4 つを順に並べる (同じ手順は 1 回だけ)。

| 順 | 手順 | 出どころ |
|---|---|---|
| 1 | setup-node と `npm ci` | どの構成でも入れる。一括チェック (`scripts/check.mjs`) とシナリオの道具 (cucumber-js) が Node で動くため |
| 2 | 使っている言語ごとの組の手順 | `<skills>/d2-common/profiles/<名前>/profile.json` の `ci.setup` |
| 3 | テストの方式で決まる手順 | 設定の `testing` (テスト方針の ADR)。genCi.js の表 `TESTING_SETUP` から引く |
| 4 | リポに固有の手順 | 機械チェックの ADR の `checks.ci.setup`。genConfig が設定の `ci.setup` に写す |

テストの方式で決まる手順は、言語の組ではなく方式の値で決まる。種類を足すときは `TESTING_SETUP` に 1 行足す。

| 方式 | 足す手順 |
|---|---|
| `db: postgres-temp` | PostgreSQL を apt で入れ、`initdb`・`pg_ctl`・`psql` のある `bin` を PATH に載せる |
| ほか (`db: pglite`・`none`、step の言語、ドライバ) | なし |

実行ファイルをダウンロードする手順は、必ずハッシュを確かめてから入れる (組の手順も、この表の手順も同じ)。

| 組 | 組が持つ手順 |
|---|---|
| typescript | なし (1 の setup-node と `npm ci` で足りる) |
| bash | shellcheck と bats を apt で入れ、shfmt をリリースのバイナリで入れる |
| 組が無い言語 | なし。`checks.ci.setup` に書く |

`checks.ci.setup` は手順の並びで、1 つの手順は `{name, run}` か `{name, uses, with}` である (`name` と `with` は省ける)。
表に無い道具のように、リポに固有の準備もここに書く。
組が無い言語のティアがあるのに `checks.ci.setup` が無ければ、validateAdr と genCi が誤りで止める (CI に「後で埋める」印は残さない)。
準備が要らない言語なら、空の並び (`setup: []`) を書く。

```yaml
checks:
  ci:
    setup:
      - {name: "Go を入れる", uses: "actions/setup-go@v5", with: {go-version: "1.23"}}
      - {run: "sudo apt-get install -y -qq postgresql"}
```

## コマンドの変換

一括チェックのコマンドは config から組む。CI 変種にするため次を変換する (genCheck.js)。

- `{report}` を書き出す引数は落とす。判定は exit code だけ。落とす形は、言語ごとの組の `ci.strip_report` (TypeScript の組は `--reporter=json --outputFile={report}`)、cucumber-js の `--format json:{report}`、標準出力をレポートへ書く `>{report}` である。
- 単体と契約は、テストが 0 件のティアで落とさない (ローカルの runGates では落とす。red baseline は 0 件で落ちることを使う)。契約は提供側だけ。足し方は組の `ci.no_tests_ok` が決める。TypeScript の組は `--passWithNoTests` を付ける。bash の組は、ティアに `*.bats` が無ければ bats を呼ばない。組が無い言語のコマンドには何も足さない。
- cucumber の `--tags` から `@uc:{slug}` を外し、全 UC を回す (uc-bdd は `not @browser`、受入は `@acceptance and not @browser`。`capabilities.browser: true` のときだけ `@acceptance and @browser` も)。

## コミットのとき (hook)

`.githooks/commit-msg` (genCheck.js が生成。`git config core.hooksPath .githooks` は genCheck.js とルートの package.json の `prepare` が入れる) が `node scripts/check.mjs --mode hook` を回す。
ルートの package.json、`.distillery/config.yaml`、使っている組が決めたファイル (`check.all_tiers_on`。TypeScript の組は `packages/`・`tsconfig.base.json`・`biome.json`、bash の組は `.shellcheckrc`・`.editorconfig`) を変えたときは、全ティアを回す。
コミットするファイルに関わるものだけ: 変えたティアの format・lint・build・単体テスト、文書類の format・lint (コミットするファイルだけ)、生成物の鮮度、秘密情報 (コミットするファイルだけ)。
検査は作業ツリーの内容を読むので、ステージした内容と作業ツリーの内容が違うファイル (部分ステージ) があれば止まる (コミットする内容と検査した内容を揃える)。
d2-run の commit (件名が `impl(` `req(` `req: ` `decide: ` `foundation: ` `precheck(` `feedback` で始まるか、件名が `feat: ` で trailer (`git interpret-trailers --parse`) に `UC-Slug:` と `Gates:` がある main マージの squash) は回さない。

## ローカル green = CI green

- ローカルは `runGates.js --uc <slug>` で `@uc:<slug>` に絞り、CI は全 UC を回す。コマンド源は同じ config。
  Cucumber のタグ式に前方一致 (ワイルドカード) はない。全 feature が UC シナリオなので、CI の uc-bdd は `not @browser` で全件を選ぶ。
- `@browser` は `capabilities.browser: true` のときだけ。off のサンプルでは CI にもブラウザ step を入れない。
- 判定は exit code だけ。
