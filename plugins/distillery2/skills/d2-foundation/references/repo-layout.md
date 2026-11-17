# 対象リポのレイアウト (distillery2)

一般的なリポの慣習 + Cucumber に収める。v1 の独自テストディレクトリ (`features/uc`、
`features/atdd`、ティア別 `features/`、`tools/*-tests`、`docs/impl`) は作らない。

配置は 2 つに分かれる。

| 部分 | 決めるもの |
|---|---|
| どの構成でも同じ部分 (文書、契約、シナリオ、実行設定、CI) | distillery2 |
| ティアのフォルダの中と、リポ直下の言語ごとのファイル | ティアの言語ごとの組 (`<skills>/d2-common/profiles/<名前>/`) |

ティアのフォルダは、ティア構成の ADR の `tiers[].dir` をそのまま使う (無ければ `apps/<id>`)。
リポの直下 (`facade/`) でも、深い場所 (`services/api/`) でもよい。

## どの構成でも同じ部分

```
<repo>/
  <ティアのフォルダ>/               # config の tiers[].dir。中は、ティアの組が決める (下の節)
  features/                        # Cucumber 既定構成
    <業務>/<uc_slug>.feature       # UC BDD。@uc:<slug> と @acceptance:<SPEC>-<n> タグ
    acceptance/*.feature           # UC をまたぐ受入基準だけ
    step_definitions/              # step 実装 (d2-implement)
    support/                       # World・hooks・ドライバ (F3)
  docs/
    requirements/  nfr/  adr/  rules/  design/  as-built/
  contracts/
    openapi/ asyncapi/ db/  contracts.json  generated/
  .distillery/config.yaml          # 実行設定 (d2-common/references/config-schema.md)
  .github/workflows/ci.yml         # F5 (genCi)
  scripts/check.mjs  .githooks/    # 機械チェックの一括実行と、コミットのときの hook (genCheck)
  .qlty/qlty.toml                  # F5 (genQlty)
  package.json                     # シナリオの道具 (cucumber-js) と一括チェックのスクリプト。どの構成でも作る
  .gitignore
```

## TypeScript の組 (typescript)

npm workspaces のモノレポにする。組の定義とひな形は `<skills>/d2-common/profiles/typescript/` にある。

```
<repo>/
  apps/
    <tier>/                        # ティアのフォルダ。例 frontend / backend-api / worker
      package.json  tsconfig.json  vitest.config.ts  vitest.contract.config.ts
      src/                         # 実装本体。単体テストは *.test.ts を同居
        index.ts                   # 空のエントリ (実装が置き換える)
        test-app.ts                # 仮の composition root (frontend 以外。実装が置き換える)
      test/contract/               # 契約テスト (契約から生成。F4 / d2-contract)
      migrations/                  # datastore_owner だけ。DB 契約から生成
      index.html  vite.config.ts   # frontend の画面の土台 (ADR の ui が React の SPA・Tailwind のとき F5 が置く)
      src/{main.tsx, App.tsx, routes.tsx, styles.css}   # 画面の機能は routes.tsx に 1 行足す
  packages/
    contracts/                     # 契約からの codegen 出力 (型・クライアント・stub)
    ui/                            # design tokens + 部品 + stories (F6 が取り込む)。entry.css は画面の土台が読む CSS の入口
    test-support/                  # in-process の fetch + pglite harness + 固定の時計 (F3)
      src/{in-process-fetch.ts, pglite-harness.ts, clock.ts, index.ts}
      README.md                    # 実装者が結線するもの (d2-implement mode=integrate が読む)
  features/support/
    world.ts                       # タグ @browser でドライバを選ぶ World
    hooks.ts                       # Before で scenario_id・DB・ドライバ、After で teardown
    drivers/{types.ts, api.ts, browser.ts}
  .dependency-cruiser.cjs          # F2
  cucumber.js  tsconfig.base.json  biome.json
  package.json                     # workspaces (apps/*、packages/*) と、TypeScript の道具の devDependencies を足す
```

`apps/` の直下でないフォルダに置いた TypeScript のティアは、ルートの package.json の workspaces に 1 つずつ足す。
ティアの `tsconfig.json` は、フォルダの深さに合わせてルートの `tsconfig.base.json` を継承する。

## bash の組 (bash)

ティアのフォルダに `src/` と `test/` だけを作る。空のフォルダには `.gitkeep` を置く。
ティアに package.json や tsconfig は作らない。リポ直下に足すファイルも無い。

```
<repo>/
  <ティアのフォルダ>/               # 例 facade / ops (リポの直下でよい)
    src/                           # 実装本体 (*.sh)
    test/                          # 単体テスト (*.bats)
```

## 組が無い言語

同梱の組が無い言語のティアは、ティアのフォルダだけを作る。
フォルダの中の構成は、ティア構成の ADR と開発ルールに従って、最初の機能の実装が作る。

## 組が混ざるリポ

ティアごとに自分の組の骨格を作る。リポ直下のファイルは、使っている組を合わせたものになる。
たとえば TypeScript のティアと bash のティアがあるリポでは、TypeScript の組のリポ直下のファイルをすべて作り、
ルートの package.json のスクリプトには TypeScript のティアの分だけを入れる。

## 命名

- tier ディレクトリ名は config の `tiers[].dir` が正 (既定は `apps/<tier id>`)。
- UC 系 feature は `<uc_slug>` (use-cases.yaml の slug、kebab-case)。step 定義も同じ slug。
- 契約テストは `<提供側のティアのフォルダ>/test/contract/<operationId>.test.ts` (TypeScript の組)。

## 生成物と手編集の境界

- `basis:` ヘッダを持つ生成物 (docs/rules、.dependency-cruiser.cjs、config.yaml、packages/ui/.imported.yaml) は
  再生成で上書きする。直したい変更は上流 (ADR・契約・design) に戻す。
- 骨格 (package.json、ティアのフォルダの中、言語ごとの組がリポ直下に置くファイル) は既存を上書きしない。
