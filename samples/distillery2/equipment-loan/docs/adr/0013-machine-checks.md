---
id: "0013"
title: "整形と lint と秘密情報は qlty で、ビルドとテストは言語の道具で回す"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["C.2.1.2", "E.3.1.1", "E.10.2.1"]
scope: [system]
confidence: medium
checks:
  repo:
    generate: none
    format: {cmd: "qlty check --no-fix --no-progress --no-upgrade-check --filter gofmt,prettier --fail-level fmt {files}"}
    lint: qlty
    security: [secrets]
    arch: [dependency-cruiser, {cmd: "go -C apps/api run ./tools/archcheck"}]
    uc_bdd: cucumber-js
    acceptance_api: cucumber-js
    acceptance_browser: cucumber-js
  tiers:
    "*":
      format: none
      lint: none
      security: none
    api:
      build: {cmd: "go -C {dir} build ./..."}
      test:
        cmd: "go -C {dir} tool gotestsum --junitfile {report} -- ./internal/..."
        report: junit-xml
        files: ["internal/**/*_test.go"]
      contract:
        cmd: "go -C {dir} tool gotestsum --junitfile {report} -- ./contracttest/..."
        report: junit-xml
        files: ["contracttest/**"]
    web:
      build: {cmd: "npm run build -w {dir}"}
      test:
        cmd: "npm run test -w {dir} -- --reporter=json --outputFile={report}"
        report: vitest-json
        files: ["src/**/*.test.{ts,tsx}"]
      contract: none
  test_db:
    prepare: {cmd: "bash scripts/db/test-db.sh prepare"}
    migrate: {cmd: "bash scripts/db/migrate.sh"}
    stop: {cmd: "bash scripts/db/test-db.sh stop"}
    env:
      DATABASE_URL: "postgresql://equipment@127.0.0.1:54329/equipment_test"
    migrations: ["apps/api/migrations/**"]
  ci:
    setup:
      - name: "Go を入れる"
        uses: "actions/setup-go@v5"
        with:
          go-version-file: "apps/api/go.mod"
      - name: "Node.js を入れる"
        uses: "actions/setup-node@v4"
        with:
          node-version: "22"
      - name: "PostgreSQL を入れる"
        run: "sudo apt-get update -qq && sudo apt-get install -y -qq postgresql postgresql-contrib"
      - name: "qlty を入れる"
        run: "curl -fsSL https://qlty.sh | bash && echo \"$HOME/.qlty/bin\" >> \"$GITHUB_PATH\""
      - name: "JavaScript の依存を入れる"
        run: "npm ci"
      - name: "ブラウザを入れる"
        run: "npm run setup:browsers && npx playwright install-deps chromium"
rules:
  - scope: common
    text: "整形・lint・秘密情報の検出は qlty で、リポ全体に対して回す。整形器や lint の道具を、qlty を通さずに別のコマンドで回さない"
  - scope: common
    text: "qlty の設定は .qlty/qlty.toml に置く。有効にするのは golangci-lint と eslint (lint)・gofmt と prettier (整形)・trufflehog (秘密情報)。整形器は qlty init では有効にならないので、[[plugin]] name = \"gofmt\" と [[plugin]] name = \"prettier\" を必ず書く"
  - scope: common
    text: "eslint は ESLint 9 の flat config (apps/web/eslint.config.js) で設定する。golangci-lint の設定は apps/api/.golangci.yml に置く"
  - scope: common
    text: "<skills>/d2-common/references/generated-files.md の一覧のパスを、整形器と lint の検査器の対象から外す。qlty では [[exclude]] に plugins と file_patterns で書く。秘密情報の検出 (trufflehog) からは外さない"
  - scope: common
    text: "依存とビルドの出力 (**/node_modules/**・**/dist/**・**/coverage/**・.distillery/**) は、qlty の exclude_patterns で全部の検査器から外す。package-lock.json と go.sum は整形器の対象から外す"
  - scope: common
    text: "npm install と go get の後は、書き換わった package.json と go.mod を qlty fmt <ファイル> で整形してからコミットする"
  - scope: common
    text: "コミットの前に node scripts/check.mjs --mode hook が通る状態にする (hook が自動で回す)。整形を直すときは qlty fmt を回し、qlty check --fix は使わない"
  - scope: common
    text: "hook は、clone した人が npm install を回すと入る。ルートの package.json の prepare のスクリプトが git config core.hooksPath .githooks を回す"
  - scope: common
    text: "CI の定義は .github/workflows/ci.yml に置き、pull_request と main への push で起動する。実行環境は ubuntu-24.04、権限は contents: read だけにする。準備の手順 (checks.ci.setup) をこの順に並べてから node scripts/check.mjs --mode ci を 1 回呼ぶ"
  - scope: common
    text: "GitHub に置かないので、CI の定義は手元では動かない。取り込む前の検査は、手元で node scripts/check.mjs --mode ci を回して代える"
  - scope: common
    text: "ルートの package.json の setup:browsers のスクリプトは、Playwright の chromium をリポの node_modules の下に入れる (Playwright の公式の文書にある PLAYWRIGHT_BROWSERS_PATH=0 の入れ方をスクリプトの中で使う)"
  - scope: common
    text: "道具の版は、go 1.26 以上・Node.js 22 系・npm 10 系・PostgreSQL 14 以上・qlty 0.618.0 以上とする。どれも手元の版を含む"
---

# 背景

API は Go、画面は TypeScript で、検査の道具が言語ごとに要る。
手元の道具は go 1.26.4・node 22.23・npm 10.9・qlty 0.618.0・psql 14.23 で、入れ替えられない。
GitHub に置かないので、PR の CI は動かない (SPEC-003-06)。

# 決定

6 つの観点を、次の道具で回す。

| 観点 | リポ全体 | api (Go) | web (TypeScript) |
|---|---|---|---|
| 生成 | なし | — | — |
| 整形 | qlty (gofmt・prettier) | qlty が見る | qlty が見る |
| lint | qlty (golangci-lint・eslint) | qlty が見る | qlty が見る |
| ビルド | — | `go build` | `tsc --noEmit` と `vite build` |
| テスト | cucumber-js (シナリオと受入。画面はブラウザで) | `go test` (単体・契約) | vitest (単体) |
| セキュリティ | qlty (trufflehog) | qlty が見る | qlty が見る |

依存の向きは、言語ごとに検査する。

| ティア | 検査 |
|---|---|
| web | dependency-cruiser |
| api | `go -C apps/api run ./tools/archcheck` |

テスト用の DB は、手元の PostgreSQL の initdb と pg_ctl で起こす。

| 欄 | 値 |
|---|---|
| 用意 | `bash scripts/db/test-db.sh prepare` |
| 移行 | `bash scripts/db/migrate.sh` |
| 停止 | `bash scripts/db/test-db.sh stop` |
| 接続先 | `DATABASE_URL=postgresql://equipment@127.0.0.1:54329/equipment_test` |
| 移行ファイル | `apps/api/migrations/**` |

CI の定義は GitHub Actions の形で作る (ubuntu-24.04、権限は読むだけ)。
手元では、同じ一括チェック `node scripts/check.mjs --mode ci` を回して代える。

道具の版は、どれも手元の版を含む範囲で決めた。

| 道具 | 手元の版 | 決めた版 |
|---|---|---|
| go | 1.26.4 | 1.26 以上 |
| node | 22.23.5 | 22 系 |
| npm | 10.9.9 | 10 系 |
| psql・pg_ctl・initdb | 14.23 | PostgreSQL 14 以上 |
| qlty | 0.618.0 | 0.618.0 以上 |

手元と違う版を決めた道具は無い。

# 却下した案

- ティアごとに gofmt や eslint を直接回す: qlty でリポ全体に 1 回回す決まりから外れ、設定が 2 か所に分かれる。
- Go の依存の向きを検査しない: レイヤの決まり ([レイヤの決定](0003-layers.md)) が、レビューでしか守られない。
- テスト用の DB を docker で起こす: 手元に PostgreSQL 14 があり、docker の起動を前提にしなくて済む。
- CI の定義を作らない: 基盤の受理が CI の定義を求める。後で GitHub に置くときにも使える。

# 影響

- CI の定義は、GitHub に置くまで動かない。CI の実行環境の PostgreSQL は ubuntu の版 (16 系) になり、手元 (14 系) と違う
- CI で入れる qlty は、その時点の最新になる。手元の 0.618.0 と挙動が違うときは、CI の手順で版を固定する
- シナリオでブラウザを使うので、CI では chromium の実体と OS の部品を入れる手順が要る
