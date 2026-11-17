<!-- 0.1.31: d2-foundation/references から d2-common へ移した (書き手は d2-decide の ADR、読み手は d2-foundation のスクリプト adr.js) -->
# ADR が持つ機械可読キー (基盤の段のスクリプトが読む範囲)

基盤の段で進行役が回すスクリプト (`genRules.js`・`genArchTests.js`・`genConfig.js`) が、`docs/adr/NNNN-<slug>.md` の front matter から読むキーだけを定める。
正本は d2-decide の `references/adr-format.md`。ここは「スクリプトが実際に読むキー」に絞る (最小)。
骨格・テストの土台・CI の定義は、基盤の担当が決定の記録の全文 (本文と `rules`) を読んで作る。スクリプトは作らない。

## front matter の形

```yaml
---
id: 0002
title: レイヤ依存方向
status: accepted            # accepted の ADR だけが rules / tiers / capabilities に寄与する
scope: [backend]            # ADR の対象。配列。system / testing は特別扱い (下記)
nfr_refs: [PERF-1]          # 参考。基盤は読まない
rules:
  - scope: common | tier:frontend | tier:backend | tier:worker | tier:data-pipeline | tier:cli | tier:mcp-server | testing
    text: "ルール文 1 文"
    arch_test:              # 任意。genArchTests.js が読む。glob はリポのルートからのパス (ティアのフォルダは tiers[].dir。リポ直下なら "facade/src/domain/**")
      from: "apps/backend-api/src/domain/**"
      to: "apps/backend-api/src/infrastructure/**"
      effect: forbid        # forbid | allow
      level: layer          # tier | layer。d2-decide の検証専用 (下記)。genArchTests.js は読まない
---
```

## genRules.js が読むキー

| キー | 使い方 |
|---|---|
| `status` | `accepted` 以外は無視 |
| `id` | 差し込み順 (昇順) と arch_test 名の一部 |
| `rules[].scope` | 出力ファイルの振り分け。未知の scope は exit 1 |
| `rules[].text` | 「決定ごとのルール」の、その決定の折りたたみに 1 行で差し込む。言語や道具に固有の決まりは、ここに書いたものだけが開発ルールに出る (ひな形は、どの言語でも同じ文だけを持つ) |
| `tiers[].kind` | tier ファイルを生成する kind の集合 (下記ティア構成 ADR) |
| `checks.repo.arch` | 「依存の向き」の表の前置きに、検査の道具の名前を書く |

## genArchTests.js が読むキー

- `rules[].arch_test.{from, to, effect}`。forbid → 禁止の規則、allow → 許可の規則。名前は `adr-<id>-<n>`。
- 機械チェックの ADR の `checks.repo.arch` で、生成物を作るかが決まる (言語ごとの既定は無い。書かなければ `none`)。選ばなかったのに残っている生成物は消す。

  | `checks.repo.arch` | 生成物 | 読むもの |
  |---|---|---|
  | `dependency-cruiser` (並びの中にあるときも) | `.dependency-cruiser.cjs` | JS / TS の import |
  | `none` か `{cmd}` か、書かない | 作らない | — |

  文字ベースの検査 (`text`) は 0.5.0 で外した。書いてあれば誤りにする。

- **`arch_test.level` (`tier` | `layer`) は読まない**。level は d2-decide の `validateAdr` が
  「ティア構成 ADR は level: tier を、app scope があれば level: layer を最低 1 つ持つ」を検査するための
  宣言であり、生成される規則には影響しない (from/to/effect だけが規則になる)。

## ティア構成 ADR (accepted かつ非空の `tiers[]` を持つ 1 本)

```yaml
scope: [system]             # ティア構成 ADR は scope に system を含む (validateAdr が要求)
tiers:
  - { id: backend-api, dir: apps/backend-api, kind: backend, lang: typescript, provides: [api], consumes: [db] }
  - { id: frontend, dir: apps/frontend, kind: frontend, lang: typescript, provides: [], consumes: [api] }
  - { id: ops, dir: ops, kind: cli, lang: bash, provides: [], consumes: [db] }   # リポ直下のフォルダ・別の言語でもよい
datastore_owner: backend-api
```

- **選択規則**: `collectTiers` は「`status: accepted` かつ非空の `tiers[]` を持つ ADR」を 1 本選ぶ
  (`validateAdr` の `tierStructureErrors` と同じ条件。検証を通れば必ずちょうど 1 本)。
  「先に現れた system ADR」ではない。空の `tiers[]` を持つ system ADR を先に拾ってティアが消えるのを避ける。
- `validateAdr` はティア構成 ADR **以外**が `tiers` キーを持つこと (空配列を含む) を禁止する。
  基盤が取り違える入力は検証段階で弾かれる前提。
- `genRules.js`: `tiers[].kind` の集合で tier ルールファイルを絞る。
- `genConfig.js`: `tiers[]` から config の `tiers[]` (フォルダは `dir`) と `datastore_owner` を作る。ティアの骨格は作らない (基盤の担当が作る)。
- `genConfig.js`: 機械チェックの ADR の `checks` から、ティアとリポ全体のコマンド (生成のコマンド `commands.generate` を含む)、レポートの形 (`reports`)、
  単体テストと契約テストのファイルの glob (`tiers[].unit_tests`・`tiers[].contract_tests`)、テスト用の DB (`test_db`)、CI の準備 (`ci.setup`) を作る。
  言語ごとの既定は無い。機械チェックの ADR が無い・観点の書き忘れがあると、genConfig は設定を書かずに誤りで止まる (下の「機械チェックの ADR」)。
- `genConfig.js`: ADR の `delivery` (取り込みの方式。`pr` | `local`) を、config の `delivery` にする (どの ADR にも無ければ `pr`)。
- スクリプトが読まないキー: `ui` (画面の枠組み)。基盤の担当が、決定の記録 (本文と rules) から読んで、画面の土台と依存の導入を行う。
- `tiers[]` の `profile` / `packages` / `dev_packages` は 0.5.0 で外した。書いてあれば `validateAdr` が誤りにする。

## 機械チェックの ADR (accepted で scope に `system` を含み、`checks` を持つ 1 本)

```yaml
scope: [system]
checks:
  repo:   {generate: none, format: {cmd: "qlty check ... --filter shfmt --fail-level fmt {files}"}, lint: qlty, security: [secrets], uc_bdd: cucumber-js, acceptance_api: cucumber-js}
  tiers:
    tool: {format: none, lint: none, build: {cmd: "..."}, test: {cmd: "... >{report}", report: tap, files: ["test/unit/**/*.bats"]}, contract: {cmd: "... >{report}", report: tap, files: ["test/contract/**"]}, security: none}
  test_db: {prepare: {cmd: "..."}, migrate: {cmd: "..."}, stop: {cmd: "..."}, env: {DATABASE_URL: "..."}, migrations: ["tool/migrations/**"]}   # 使わなければ none
  ci: {setup: []}
```

| キー | 読む側 | 使い方 |
|---|---|---|
| `checks.repo.<観点>` | `genConfig.js` | config の `commands` (`generate` / `format` / `quality` (lint) / `secrets` (security) / `arch_test` (arch) / `uc_bdd` / `acceptance_api` / `acceptance_browser`) と `reports` |
| `checks.tiers.<id か *>.<観点>` | `genConfig.js` | config の `tiers[].commands` (`format_check` / `lint` / `build` / `unit` (test) / `contract` / `security`)・`tiers[].reports`・`tiers[].unit_tests`・`tiers[].contract_tests` |
| `checks.test_db` | `genConfig.js` | config の `test_db`。DB の契約に表があるのに `none` なら誤りで止まる |
| `checks.ci.setup` | `genConfig.js` | config の `ci.setup`。CI の定義は、基盤の担当がこの順で並べる |
| `checks.repo.arch` | `genRules.js`・`genArchTests.js` | 依存の向きの検査の生成物と、開発ルールの前置きの文 |

- 選択規則: `collectChecks` は「`status: accepted` で `checks` を持つ ADR」を 1 本選ぶ (`validateAdr` が、ちょうど 1 本であることと、中身を検査する)。
- 欄の形と検査は `<skills>/d2-foundation/scripts/checks.js`、書き方は d2-decide の `references/decision-candidates/machine-checks.md`。

## testing ADR (scope に `testing` を含む)

```yaml
scope: [testing]
capabilities: { browser: false }
```

- `validateAdr` は accepted な testing ADR に `capabilities: { browser: <bool> }` を要求し、
  `capabilities` を宣言する accepted ADR は 1 本までに制限する。
- `genConfig.js`: `collectCapabilities` が accepted な testing ADR の `capabilities.browser` を読み、
  config の `capabilities.browser` にする (既定 false)。false ならブラウザ受入ジョブを組まない。
- `testing: { steps, scenarios }` (step 定義の言語とシナリオの置き場。0.5.0)。step 定義の置き場は、`steps` か `scenarios.steps` のどちらかで必ず決める
  (ティアの構成から既定を決めない)。`validateAdr` は、accepted な testing ADR に置き場が無い・知らない欄・知らない値を誤りにする
  (`<skills>/d2-common/scripts/lib/scenarios.js` の `validateTesting`)。`drivers` と `db` は 0.5.0 で外した (書いてあれば誤り)。
- `genConfig.js` が config の `testing` にする (`steps` は書いたときだけ、`scenarios` は既定と違う欄だけ)。step 定義の置き場が決まっていなければ、設定を書かずに誤りで止まる。

## 契約入力 (contracts/contracts.json)

`genConfig.js` は ADR ではなく `contracts/contracts.json` から契約を読む。形は `{ "contracts": [{id, type, source, provider, consumers}] }`。
ファイルが無ければ `contracts: []` にして警告する。
