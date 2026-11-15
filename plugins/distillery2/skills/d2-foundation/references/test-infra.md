# テスト基盤: 方式の選び方と、使うライブラリ

F3 (`genTestSupport.js`) は、シナリオ (`features/**/*.feature`) を回す土台を置く。
土台の方式は 3 つの欄で決まる。決める場所は、テスト方針の ADR (scope に `testing` を含む) の front matter の `testing` である。

```yaml
testing:
  steps: javascript        # step 定義と support の言語
  drivers: [command]       # シナリオが対象を動かす口
  db: postgres-temp        # テスト用の DB の起こし方
```

書かなかった欄は、ティア構成の ADR から既定が決まる。
種類の表と既定の決め方の正本は `<skills>/d2-common/scripts/lib/testing.js` である。

## 方式の 3 つの欄

| 欄 | 値 | 既定 |
|---|---|---|
| `steps` | `typescript` / `javascript` | TypeScript の組のティアが 1 つでもあれば `typescript`、無ければ `javascript` |
| `drivers` | `http` / `command` / `browser` の配列 | ティアの種類から決める。`backend` があれば `http`、`cli` があれば `command`、`capabilities.browser` が true なら `browser`。`http` も `command` も決まらなければ `http` |
| `db` | `pglite` / `postgres-temp` / `none` | DB の契約 (`rdb-schema`) が無ければ `none`。あれば、DB の移行ファイルを持つティア (`datastore_owner`) の組が TypeScript なら `pglite`、それ以外なら `postgres-temp` |

F3 は契約より前に回るので、DB の契約の有無を見ない。
DB の契約があるものとして土台を置き、実行時に移行ファイルのフォルダ (`<DB の移行ファイルを持つティアのフォルダ>/migrations`) が無ければ DB を起こさない。
DB の部品を置かないのは、ADR に `db: none` と書いたときだけである。

## 種類の表

**step の言語**

| 値 | 置く設定 | 読み方 |
|---|---|---|
| `typescript` | `cucumber.js` と `tsx-register.js` | ESM。tsx で変換して読む |
| `javascript` | `cucumber.cjs` と `features/package.json` (`"type": "commonjs"`) | CommonJS。変換なしで読む (tsx を使わない) |

**ドライバ**

| 値 | step からの使い方 | ひな形がある step の言語 |
|---|---|---|
| `http` | `this.driver.request(method, path, body, headers)`、`this.api.asFetch(placement)`。テスト用の composition root (`createTestApp`) をプロセスの中で叩く | `typescript` |
| `command` | `await this.command.run(argv, { stdin, env, cwd, tier })` が `{ exit, stdout, stderr }` を返す。作業フォルダはシナリオごとの一時フォルダ (sandbox) で、シナリオの後に消える | `typescript` / `javascript` |
| `browser` | `@browser` のシナリオで `this.driver` がブラウザのドライバになる (現版はスタブ) | `typescript` |

**テスト用の DB**

| 値 | 起こし方 | step からの使い方 | ひな形がある step の言語 |
|---|---|---|---|
| `pglite` | プロセスの中の埋め込み PostgreSQL。シナリオごとに新しい DB | `this.db` (pglite のクライアント) | `typescript` |
| `postgres-temp` | `initdb` と `pg_ctl` で、実行ごとに一時インスタンスを 1 つ起こす。待ち受けは UNIX ソケットだけ。シナリオごとに、移行ファイルを流したひな形から新しい DB を作る。終わったら止めて消す | `this.db.psql('<SQL>')`。接続先は `this.db.env` (`PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER`)。コマンドのドライバは、接続先をコマンドに渡す | `typescript` / `javascript` |
| `none` | 起こさない | なし | `typescript` / `javascript` |

ひな形が無い組み合わせ (例: `steps: javascript` と `http`) は、validateAdr と F3 が誤りにする。
ADR に `testing` を書かなくても、既定で決まった組み合わせにひな形が無ければ誤りにする (例: 同梱の組が無い言語の `backend` だけの構成)。
そのときは、テスト方針の ADR の `testing` に方式を書く。

`postgres-temp` は、`initdb` / `pg_ctl` / `psql` が PATH にあることを前提にする。
無い環境では、最初に DB が要るシナリオが誤りで落ちる (飛ばさない)。

## 方式ごとに置くファイル

| 条件 | ひな形 (`templates/`) | 置き場 |
|---|---|---|
| `steps: typescript` | `test-support/` (tracer・pglite のハーネス・固定の時計・README) | `packages/test-support/` |
| `steps: typescript` | `features-support/` (`world.ts`・`hooks.ts`・`drivers/`) | `features/support/` |
| `steps: typescript` | `cucumber.js`、`tsx-register.js` | リポのルート |
| `steps: javascript` | `test-support-js/` (README) | `packages/test-support/` |
| `steps: javascript` | `features-support-js/` (`world.js`・`hooks.js`) | `features/support/` |
| `steps: javascript` | `cucumber.cjs`、`features-package.json` | リポのルート、`features/package.json` |
| `command` がある | `features-support-shared/drivers/command.cjs` | `features/support/drivers/` |
| `db: postgres-temp` | `features-support-shared/db/postgres-temp.cjs` | `features/support/db/` |
| 上の 2 つのどちらか、または `steps: javascript` | `features-support-shared/lib/runtime.cjs` (実行設定のティアの読み取り・シナリオの名前・記録用の環境変数) | `features/support/lib/` |

- `world` と `hooks` は、設定にあるドライバと DB だけを読み込む。`http` が無い構成では、`test-app` も supertest も import しない
- ひな形の中の `// @d2:if <条件>` から `// @d2:end` までの行は、条件が合うときだけ残る。条件は `http`・`db:pglite`・`steps:javascript` などで、`|` (または)・`&` (かつ)・`!` (否定) を使える
- `steps: typescript`・`http` (と `browser`)・`db: pglite` の構成の出力は、0.4.0 と同じである (`pglite-harness.ts` の移行ファイルの置き場だけ、設定のティアのフォルダから引くように変えた)
- `steps: typescript` では、`db` の値に関係なく `pglite-harness.ts` と pglite への依存が `packages/test-support/` に入る (`drivers/api.ts` が pglite の型を参照するため)
- ティアのフォルダと DB の移行ファイルを持つティアは、実行時に `.distillery/config.yaml` (`tiers[].dir`・`datastore_owner`) から引く。`apps/` を直書きしない

## 実行の記録 (トレース)

記録の方式は、ティアの言語の組 (`<skills>/d2-common/profiles/<組>/profile.json`) の `trace` で決まる。

| `trace.mode` | 記録する場所 | 土台がすること |
|---|---|---|
| `in-process` | step と同じプロセスの中 (`packages/test-support/src/tracer.ts`) | hooks がシナリオの文脈を張る。実装が tracer を結線する |
| `external` | 起動されたコマンドの側 (外付けの計装。本番のコードは変えない) | F3 が組の `trace/` を `packages/test-support/profiles/<組>/trace/` に写し、`packages/test-support/profiles/trace.json` に環境変数の定義を書く。コマンドのドライバが、起動するコマンドに記録用の環境変数を付ける |

コマンドのドライバが付ける環境変数は次のとおりである。パスはすべて絶対パスである (コマンドの作業フォルダが sandbox のため)。

| 変数 | 中身 |
|---|---|
| `D2_TRACE_FILE` | 記録の出力先。`${D2_TRACE_DIR}/<sanitizeScenarioId(scenario)>.jsonl`。`D2_TRACE_DIR` が未設定なら `.distillery/runs/<slug>/traces/`。置き場と名前の決まりは in-process と同じ |
| `D2_TRACE_SCENARIO` | `<uc_slug>#<シナリオ名>` |
| `D2_TRACE_TIERS` | `<ティア id>=<ティアのフォルダ>` をカンマ区切り (設定の全ティア) |
| 計装のファイル | 組の `trace.env` の変数 (例: `BASH_ENV`)。値の `{profile_dir}` は、対象リポに写した `packages/test-support/profiles/<組>` に置き換える。プラグインのパスは指さない (CI にはプラグインが無い) |

- 計装のファイルの変数は、起動するコマンドのティアの組が `external` のときだけ付く。ティアは、`run` の `tier` か、`argv` の中でティアのフォルダの下を指す最初の絶対パスから決まる
- 組に `trace` の欄が無ければ、F3 は何も写さない。欄があって `trace/` のフォルダが無ければ、環境変数の定義だけを書く
- AsyncAPI の、プロセスをまたぐ記録は未対応である

## 種類を足すとき

| 足すもの | すること |
|---|---|
| ドライバ | `lib/testing.js` の `DRIVERS` に 1 行足す (既定で使うティアの種類・ひな形がある step の言語)。ひな形の部品を `templates/features-support-shared/drivers/` に置き、`genTestSupport.js` の `FILE_RULES` に 1 行足す。`world` と `hooks` のひな形に `// @d2:if <ドライバ>` の行を足す |
| DB の起こし方 | `lib/testing.js` の `DB_MODES` に 1 行足す。ひな形の部品を `templates/features-support-shared/db/` に置き、`FILE_RULES` に 1 行足す。`world` と `hooks` のひな形に `// @d2:if db:<値>` の行を足す |
| step の言語 | `lib/testing.js` の `STEP_LANGS` に 1 行足す。`templates/` にその言語の `world`・`hooks`・Cucumber の設定を置き、`genTestSupport.js` の `SETS` に行を足す |

値の検査 (validateAdr)、設定への出力 (genConfig)、ひな形の条件の検査は、表から決まる。

## 使うライブラリ (TypeScript の組)

F3 のテンプレートと F5 の生成 `package.json` が依存するライブラリ。API は Context7 で公式ドキュメントを確認した
(2026-09-23 時点)。生成 `package.json` は caret 範囲で入れる。

| ライブラリ | 検証バージョン | Context7 で確認したこと |
|---|---|---|
| `@cucumber/cucumber` | 13.2.1 | `setWorldConstructor(World 継承クラス)`、`Before/After(hook => …)`、ESM プロジェクト (`"type":"module"`) では `cucumber.js` の default export が **既定プロファイルそのもの** (`export default { paths, import, ... }`。`{ default: {...} }` で包まない)、名前付き export が追加プロファイル (`export const dryrun = {...}` を `-p dryrun` で使う)、TypeScript は `import` オプション + `tsx` で読む (`requireModule: ts-node/register` は使わない)、CLI `--format json:<path>` |
| `@biomejs/biome` | 2.2.x (系) | formatter / linter。ルート `biome.json` (`formatter.enabled` / `linter.rules.recommended`)。`biome format .` (差分を検査)、`biome lint .`、`biome format --write .` (整形)。各 app と root の `format:check` / `lint` script はこれを呼ぶ |
| `@redocly/cli` | 2.4.x (系) | OpenAPI の bundle / lint (d2-contract compileContracts が使う)。root devDependencies に必須 (無いと最初の compileContracts が exit 1) |
| `@apidevtools/json-schema-ref-parser` | 15.1.x (系) | 契約 codegen で `$ref` を解決して 1 枚のスキーマに束ねる |
| `tsx` | 4.20.x (系) | Cucumber の ESM TypeScript ローダ。`tsx-register.js` が `import { register } from 'tsx/esm/api'; register()` を呼び、`cucumber.js` の `import: ['./tsx-register.js', 'features/**/*.ts']` で登録する |
| `@electric-sql/pglite` | 0.5.8 | `new PGlite()` → `await pg.waitReady`、`pg.exec(multiStatementSql)` (migration 向け)、`pg.query(text, params)`、`pg.transaction(fn)` (例外で rollback)、`pg.close()` |
| `dependency-cruiser` | 18.4.0 | `.cjs` は `module.exports = { forbidden, allowed?, options }`。forbidden[].{name, severity, from:{path 正規表現}, to:{path|circular|orphan}}。`options.doNotFollow.path`、`options.tsConfig.fileName` |
| `vitest` | 3.2.x (系) | 単体テストランナ。`--run --reporter=json --outputFile=<path>` で JSON レポート |
| `supertest` | 7.3.0 | `request(app).<method>(path).set().send()` で composition root を叩く |
| `@playwright/test` | 1.63.0 | @browser 受入用。ライブラリとして `chromium.launch()` (現版はスタブ) |
| `ajv` + `ajv-formats` | 8.20.0 / 3.0.1 | 契約テスト (F4, d2-contract) の JSON Schema 検証。2020-12 |
| `typescript` | 5.9.x (系) | tsconfig.base.json は `module: ESNext` / `moduleResolution: bundler`。各 app の `tsconfig.json` は base を継承し (`typecheck` = `tsc --noEmit -p .`)、frontend は `jsx: react-jsx` |
| `react` / `react-dom` / `@types/react` | 19.2.x (系) | frontend ティアがある時だけ root devDependencies に追加。TSX と jsdom 上の単体テストで使う |

## 使うもの (step の言語が JavaScript の構成・一時の PostgreSQL)

| 道具 | 確かめた版 | 確かめたこと (実際に動かした。2026-11-16) |
|---|---|---|
| `@cucumber/cucumber` | 13.3.0 | 設定ファイル `cucumber.cjs` は `--config` を渡さなくても読まれる。CommonJS の設定は `module.exports` のキーがプロファイル名 (`default` が既定、`-p dryrun` で `dryrun`)。`require` に書いた glob の `.js` を CommonJS として読む。リポルートの package.json が `"type": "module"` でも、`features/package.json` が `"type": "commonjs"` なら `features/` の下の `.js` を読める。`setWorldConstructor`・`Before`・`After`・`AfterAll` |
| PostgreSQL (`initdb` / `pg_ctl` / `psql`) | 14.23 | `initdb -D <dir> -U <user> -A trust -E UTF8 --no-locale --no-sync`、`pg_ctl -D <dir> -l <log> -w -o "-h '' -k '<ソケットの置き場>' -p <port> -F" start`、`pg_ctl -D <dir> -m immediate -w stop`、`psql -X -q -A -t -v ON_ERROR_STOP=1 -d <db> -c <SQL> / -f <file>`、`CREATE DATABASE <名前> TEMPLATE <ひな形>`、`DROP DATABASE IF EXISTS <名前> WITH (FORCE)` (13 以降)。接続先は `PGHOST` (ソケットの置き場)・`PGPORT`・`PGUSER`・`PGDATABASE` |

- UNIX ソケットのパスには長さの上限がある (macOS は 104 バイト)。一時フォルダのパスが 80 字を超えるときは、ソケットの置き場を `/tmp` の下にする
- PostgreSQL の決まりで、`initdb` は root では動かない (手元では確かめていない)。root で回る CI では、別の利用者で回す

TypeScript の step から `command.cjs` と `postgres-temp.cjs` を読む形 (tsx 経由) は、このリポでは実行して確かめていない。
確かめたのは、ESM (`.mjs`) から名前付きで import できることと、作ったファイルの構文が通ることである。

## 生成される依存とスクリプト (genSkeleton。TypeScript の組)

- **root `package.json` devDependencies** (常時): `@biomejs/biome` / `@cucumber/cucumber` / `@electric-sql/pglite` / `@redocly/cli` / `@apidevtools/json-schema-ref-parser` / `dependency-cruiser` / `vitest` / `supertest` / `@types/supertest` / `@playwright/test` / `ajv` / `ajv-formats` / `tsx` / `typescript`。frontend ティアがあれば `react` / `react-dom` / `@types/react` / `@types/react-dom` を追加。
- **各 app `package.json` scripts** (実コマンド。echo プレースホルダは廃止): `test` = `vitest run` / `typecheck` = `tsc --noEmit -p .` / `lint` = `biome lint .` / `format:check` = `biome format .` / `test:contract` = `vitest run -c vitest.contract.config.ts`。
- **各 app に生成**: `tsconfig.json` (base 継承、frontend は jsx 有効)、`vitest.config.ts` (単体: src/) と `vitest.contract.config.ts` (契約テスト: test/contract/) (frontend は `environment: jsdom` + 自動 JSX)、
  空の `src/index.ts` (画面の土台を置く frontend は除く)、提供側 (kind≠frontend) には仮の `src/test-app.ts` (`createTestApp(_options?: { fixture?: string }): never` と、何もしない `closeTestApps(): Promise<void>`。契約テストと api ドライバの import 先。実装で置き換える。`closeTestApps` は、生成された契約テストが各テストの後に呼ぶ一時 DB の後始末)。
- **画面の土台** (ADR の `ui` が React の SPA・Tailwind のとき、frontend ティアだけ。0.3.0): `index.html`・`vite.config.ts`・`src/{main.tsx, App.tsx, routes.tsx, styles.css, vite-env.d.ts}`。
  scripts に `dev` / `preview` を足し、`build` を `tsc --noEmit -p . && vite build` にする。devDependencies に `vite` / `@vitejs/plugin-react` / `tailwindcss` / `@tailwindcss/vite`。
  既にある root の package.json が React を持たなければ、`react` / `react-dom` (dependencies) と型定義 (devDependencies) も画面のティアに足す。
  `styles.css` は F5 では `tailwindcss` を直接 `@import` し、F6 の importUi が `packages/ui/entry.css` を書けたら、それを読む形に替える (書けなければ戻す。手で変えたものは触らない)。
  Tailwind 固有の at-rule (`@source` / `@theme`) は書かない (biome 2.2.5 の lint が未知の at-rule として落とす)。画面のソースは vite の root として Tailwind が自動で走査する
- **root に生成**: `biome.json` (formatter / linter 有効)。

## 決めたこと

- **DB の隔離** (pglite): UC BDD と受入はシナリオごとに新しい DB を作る (`PgHarness.fresh()`)。単体・リポジトリのテストで速さが要るときだけ
  トランザクションの rollback (`withRollback`) を使う。pglite は単一プロセスの埋め込み DB なのでテストは直列。
- **DB の隔離** (一時の PostgreSQL): インスタンスは実行ごとに 1 つ、DB はシナリオごとに 1 つ。`initdb` をシナリオごとに回すより速く、
  移行ファイルを流すのは 1 回で済む (ひな形の DB から `CREATE DATABASE ... TEMPLATE` で写す)。
- **トレースは、言語の組が決める**。in-process (TypeScript の tracer。supertest 経由) か、external (起動するコマンドの外付けの計装) である。
  プロセスをまたぐ AsyncAPI のトレースは未対応。
- **step の言語と対象の言語は別に決める**。bash のコマンドのシナリオを JavaScript の step で書ける (cucumber-js が回す)。
- **ブラウザは opt-in**。`capabilities.browser: false` の間は BrowserDriver はスタブ。別ディレクトリの e2e spec は作らない。

## v1 から落としたもの (理由 1 行)

- **ティア BDD (第 3 段)**: 契約から生成する契約テストに置換 (`{tier_dir}/features/` を作らない)。
- **events/ + latest/ + status/lease/NEXT**: 履歴は Git、実行状態は `.distillery/runs/`、下流は `basis:` ヘッダ。
- **impl-config の specs_root / repo_root 分離**: docs と実装コードを同一リポに置く。
- **vitest の設定は単体と契約テストで分ける** (0.1.13〜): `apps/<tier>/vitest.config.ts` (unit: `src/**`) と
  `vitest.contract.config.ts` (test:contract: `test/contract/**`)。同じ include だと契約テストの失敗が unit ゲートにも出る。
  生成した .ts は先頭の `biome-ignore-all format / lint` を持つが、format の抑止は biome 2.2.5 では効かない (2.5.14 では効く) ので、
  ルート `biome.json` の `files.includes` で `!**/test/contract/**` も外す (0.1.15〜。0.1.13 実走で実装者が app の biome.json で回避していた)。
- **qlty の焼き込み** (0.1.11〜): `genQlty.js` が `.qlty/qlty.toml` を生成する。**プラグインの選定は qlty 自身の提案を優先**する
  (`qlty init --yes --dry-run` の出力を土台にする。qlty init は git 追跡済みファイルしか見ないので、未追跡ファイルを `git add -N` で一時的に見せ、保存した index ファイルを書き戻す)。
  distillery2 は上乗せだけ: biome の版を lockfile / package.json に固定 (qlty 既定の 1.9.4 は biome 2 系の設定を読めない)、インストールとビルドの場所 (node_modules・dist・build) だけを
  `exclude_patterns` に置き、生成物・流用物の除外は末尾の `[[exclude]]` に書く (`plugins` は trufflehog を除く全プラグイン。`exclude_patterns` は trufflehog にも効くので、生成物をそこに置くと秘密の検出が生成物を見ない)、qlty 既定除外の `**/db/**` `**/config/**` は外す (実装のレイヤ名になりやすい)、lockfile は除外しない、
  `features/**` を test、radarlint-* は `[[triage]]` で low。qlty CLI が無いときは固定リスト (biome / radarlint-js / actionlint / zizmor / trufflehog / osv-scanner) にフォールバック。ゲートは `.distillery/config.yaml` の `commands.quality` =
  `qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium` で、static ゲートと CI がリポ全体で 1 回回す。
  各ティアの `format:check` / `lint` (biome) は実装者の手元の速い検査として残す。**`qlty check --fix` は使わない** (formatter がリポ全体に
  適用され、修正候補の位置ずれで識別子が壊れる実績)。整形は `qlty fmt --all`。ルール単位の無視は `[[ignore]]` / `[[triage]]` で書き、
  `[[exclude]]` に `rules` は書かない (そのパスでプラグイン全体が外れる)。qlty CLI は対象マシンに要インストール (公式の install script。CI は `qltysh/qlty-action/install`)。
  仕様の正本は https://docs.qlty.sh/cli/qlty-toml (要約に頼らず使い捨てコピーで実測する)。
  提案はその時点のファイル種別で決まるので、`genQlty.js --refresh` を npm install の後 (lockfile → osv-scanner) と各 UC の integrate で全ゲートを回す前 (python 等が増えたら ruff 等。指摘は static に出て、verify / as-built の前に直す) に回し、
  増えた plugins だけ足す (0.1.14〜。0.1.13 の実走で osv-scanner が抜けた)。
  osv-scanner (依存の脆弱性) の指摘だけで quality が落ちたときは、runGates が通して gates.json の job に `advisory` を残す (CI はそのまま落ちる)。
- **DOM snapshot / capture_review / ui_review capability**: 受入の `@browser` シナリオに集約。
