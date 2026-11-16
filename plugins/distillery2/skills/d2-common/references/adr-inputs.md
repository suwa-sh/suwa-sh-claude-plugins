<!-- 0.1.31: d2-foundation/references から d2-common へ移した (書き手は d2-decide の ADR、読み手は d2-foundation の生成器 adr.js) -->
# ADR が持つ機械可読キー (d2-foundation が読む範囲)

F1 (genRules) と F5 (genConfig / genSkeleton) が `docs/adr/NNNN-<slug>.md` の front matter から読むキーだけを定める。
正本は d2-decide の `references/adr-format.md`。ここは「基盤が実際に読むキー」に絞る (最小)。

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
    arch_test:              # 任意。F2 が読む。glob はリポのルートからのパス (ティアのフォルダは tiers[].dir。リポ直下なら "facade/src/domain/**")
      from: "apps/backend-api/src/domain/**"
      to: "apps/backend-api/src/infrastructure/**"
      effect: forbid        # forbid | allow
      level: layer          # tier | layer。d2-decide の検証専用 (下記)。F2 は読まない
---
```

## F1 (genRules) が読むキー

| キー | 使い方 |
|---|---|
| `status` | `accepted` 以外は無視 |
| `id` | 差し込み順 (昇順) と arch_test 名の一部 |
| `rules[].scope` | 出力ファイルの振り分け。未知の scope は exit 1 |
| `rules[].text` | `## プロジェクトの決定から` に 1 行で差し込む |
| `tiers[].kind` | tier ファイルを生成する kind の集合 (下記ティア構成 ADR) |
| `tiers[].lang`・`profile` | 言語の組を決める。ひな形の、言語ごとに違う所 (単体テストの置き場・整形の道具など) を、組の断片 (`<skills>/d2-common/profiles/<組>/rules.md`) で埋める。組が 1 つならその組の文、言語が混ざるか組が無ければ言語を問わない文になる |
| `checks.repo.arch` | 「依存の向き」の表の前置きに、検査の道具の名前を書く |

## F2 (genArchTests) が読むキー

- `rules[].arch_test.{from, to, effect}`。forbid → 禁止の規則、allow → 許可の規則。名前は `adr-<id>-<n>`。
- 機械チェックの ADR の `checks.repo.arch` (書かなければティアの言語の組の既定) で、作る生成物が決まる。選ばなかった道具の生成物は消す。

  | `checks.repo.arch` | 生成物 | 読むもの |
  |---|---|---|
  | `dependency-cruiser` (typescript の組の既定) | `.dependency-cruiser.cjs` | JS / TS の import |
  | `text` (bash の組の既定) | `scripts/arch-text-check.mjs` | 読み込み文と、関数の定義とほかのファイルでの同じ名前の参照。読み方は言語の組の `arch.text` |
  | 両方の並び (言語が混ざるリポ) | 両方 | それぞれの言語のティア |
  | `none` か `{cmd}` | 作らない | — |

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
- F1: `tiers[].kind` の集合で tier ルールファイルを絞る。
- F5: `tiers[]` から config の `tiers[]` とティアの骨格 (フォルダは `dir`。中身は言語の組が決める。組が無い言語はフォルダだけ)、`datastore_owner` を作る。
- F5: 機械チェックの ADR の `checks` から、ティアとリポ全体のコマンド、レポートの形 (`reports`)、CI の準備 (`ci.setup`)、単体テストのファイルの glob (`tiers[].unit_tests`。`test` の `files` を書いたティアだけ) を作る。
- F5: ADR の `ui` (`framework` / `rendering` / `styling` / `brand.name`。`collectUi` が accepted のうち scope に ui を含む最初の 1 本、無ければ ui を持つ最初の 1 本を読む。d2-design と同じ) が
  React の SPA・Tailwind (省略時・`ui` が無いときは react / spa / tailwind。d2-design の既定と同じ) なら、genSkeleton が frontend ティアに画面の土台を置く (0.3.0。`index.html`・`vite.config.ts`・`src/main.tsx`・`src/App.tsx`・`src/routes.tsx`・`src/styles.css`、build を vite に)。
  スタイルの入口は Tailwind を直接読み、画面部品を取り込んだら (F6) importUi が書く `packages/ui/entry.css` を読む形に替わる。それ以外の組み合わせでは置かず、
  「最初の画面の機能が ADR に従って作る」と報告する
- F7: `tiers[].packages` / `dev_packages` (npm のパッケージ名の配列。版は付けない) を `installTierPackages.js` が各ティアの package.json に `npm install -w` で入れる (0.3.0)。対象は npm を使う組 (TypeScript) のティアだけで、ほかのティアに書くと誤りで止まる。

## testing ADR (scope に `testing` を含む)

```yaml
scope: [testing]
capabilities: { browser: false }
```

- `validateAdr` は accepted な testing ADR に `capabilities: { browser: <bool> }` を要求し、
  `capabilities` を宣言する accepted ADR は 1 本までに制限する。
- F5: `collectCapabilities` が accepted な testing ADR の `capabilities.browser` を読み、
  config の `capabilities.browser` にする (既定 false)。false ならブラウザ受入ジョブを組まない。
- `testing: { steps, drivers[], db }` (テストの土台の方式。0.5.0) の書かなかった欄は、ティアの構成から既定が決まる
  (`<skills>/d2-common/scripts/lib/testing.js`)。`validateAdr` は、知らない欄・知らない値・ひな形が無い組み合わせを誤りにする。
- F3: `genTestSupport.js` が `collectTesting` で読み、step の言語・ドライバ・テスト用の DB に合わせてひな形を作り分ける
  (`tiers[]` の `kind`・`lang`・`profile` と `capabilities.browser` から既定を決める)。
- F5: `genConfig.js` が config の `testing` にする (既定どおりで TypeScript・HTTP・pglite の形なら書かない)。

## 契約入力 (contracts/contracts.json)

F5 は ADR ではなく `contracts/contracts.json` から契約を読む。形は `{ "contracts": [{id, type, source, provider, consumers}] }`。
ファイルが無ければ `contracts: []` にして警告する。
