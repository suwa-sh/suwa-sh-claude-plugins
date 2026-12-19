# ADR フォーマット (distillery2)

アーキテクチャ決定記録 (Architecture Decision Record)。adr-tools の連番慣習に従う。
1 決定 = 1 ファイル `docs/adr/NNNN-<slug>.md`。番号は 0001 から連番、ファイル名の番号と front matter の `id` を一致させる。

## ファイル構造

先頭に YAML front matter (`---` で挟む)、続けて Markdown 本文。本文は日本語で 背景 / 決定 / 却下した案 / 影響 の 4 節。

```markdown
---
id: "0003"
title: "API ティアは Express で実装する"
status: accepted            # proposed | accepted | superseded | deprecated
date: 2026-09-23
supersedes: []              # 置き換えた ADR の id 配列
superseded_by: null         # この ADR を置き換えた ADR の id (無ければ null)
basis: requirements@<sha>    # <skills>/d2-common/scripts/lib/basis.js で付ける
nfr_refs: ["B.1.1"]         # 動機になった nfr-grade のメトリクス id (任意)
scope: [system, app]        # system | app | data | infra | ui | testing のうち 1 つ以上
confidence: low             # high | medium | low (任意。low は人の確認対象)
rules:                      # 機械可読。段階③ (d2-foundation) の rules 生成 / arch test の入力
  - scope: tier:backend     # common | testing | tier:<kind>
    text: "backend-api は domain 層から infrastructure 層へ依存してはならない"
    arch_test:              # 任意。依存規則をアーキテストにする
      from: "apps/backend-api/src/domain/**"
      to: "apps/backend-api/src/infrastructure/**"
      effect: forbid        # forbid | allow
      level: layer          # tier | layer。arch_test があるとき必須 (下記)
---

# 背景

なぜこの決定が要るか。RDRA / NFR のどの要素が動機かを 1〜3 文で。

# 決定

何を選んだか。断定形で書く。

# 却下した案

- 案 A: 却下理由。
- 案 B: 却下理由。

# 影響

この決定がもたらす正負の帰結。
```

## front matter フィールド

| フィールド | 必須 | 説明 |
|---|---|---|
| `id` | ✓ | 4 桁ゼロ埋め。必ずクォートする (`"0003"`。0 始まりが数値化しないため) |
| `title` | ✓ | 決めたこと 1 つを 60 字までで言い切る。開発ルールの要点の表と `docs/README.md` にそのまま出る。前の決定を置き換える ADR も新しい決定だけを書き、別の ADR の番号から始めない (引き継ぐ相手は `supersedes`)。`validateAdr.js` が検査する ([writing.md](../../d2-common/references/writing.md)) |
| `status` | ✓ | `proposed` / `accepted` / `superseded` / `deprecated` |
| `date` | ✓ | `YYYY-MM-DD` |
| `supersedes` | | 置き換えた ADR の id 配列 (既定 `[]`) |
| `superseded_by` | | 置き換えた側の id、無ければ `null` |
| `basis` | ✓ | `requirements@<sha>` |
| `nfr_refs` | | nfr-grade のメトリクス id 配列 |
| `scope` | ✓ | `system` / `app` / `data` / `infra` / `ui` / `testing` から 1 つ以上 |
| `confidence` | | `high` / `medium` / `low`。auto-adopt で推奨案を採ったものは `low` を付け、レビューで人が確認する |
| `rules` | | 機械可読ルール配列。下記 |
| `legacy_decision_ids` | | 旧版から移した元の決定 ID の配列。元 ID を持つ ADR に記録する |

## rules[] の形

段階③ の `genRules` / `genArchTests` がこの配列を消費する。人が rules 文書を直接編集しない前提。

- `scope`: `common` (全ティア) / `testing` / `tier:<kind>` (`tier:frontend` `tier:backend` `tier:worker` 等)。
- `text`: `docs/rules/*.md` に転記される 1 文。
- `legacy_rule_ids`: 旧版から移した元の規則 ID の配列。元 ID を持つ規則に記録する。
- `arch_test` (任意): `from` / `to` (glob。書き方は下の「glob の書き方」) と `effect` (`forbid` / `allow`) と `level` (`tier` / `layer`)。依存方向のアーキテストになる。
  - `level`: `arch_test` があるとき**必須**。`tier` = ティア間の依存方向規則 (例: frontend → backend-api の内部)、
    `layer` = ティア内のレイヤ依存規則 (例: domain → infrastructure)。段階③の `genArchTests` は `level` を読まない
    (dependency-cruiser のルールは `from`/`to`/`effect` だけで作る)。`level` は下記カバレッジ検証専用の宣言。

## 段階③が読む追加の front matter (ティア構成 / テスト方針の ADR)

`rules[]` のほかに、次のキーを特定の ADR が持つ。d2-foundation の `genConfig` / `genRules` と、基盤の担当が読む
(正本: `../../d2-common/references/adr-inputs.md`)。`status: accepted` の ADR だけが寄与する。

```yaml
# ティア構成の ADR (tiers[] を宣言する 1 本だけ。通常 scope に system を含む) — 必須
tiers:
  - id: backend-api            # ティアの id
    dir: apps/backend-api      # ティアのフォルダ (リポのルートからの相対。リポ直下の facade でもよい。書かなければ apps/<id>)
    kind: backend              # frontend | backend | worker | data-pipeline | cli | mcp-server
    lang: typescript           # 言語 (必須)。言語ごとの既定の道具は無い。検査のコマンドは機械チェックの ADR の checks に書く
    provides: [api, events]    # 提供する契約 id (contracts.json と一致させる。骨格前は空でよい)
    consumes: [db]
    # 使う枠組み・ライブラリは、ここには書かない (packages / dev_packages / profile の欄は 0.5.0 で外した。書くと validateAdr が誤りにする)。
    # 決定の本文と rules に書き、基盤の担当が、その言語の道具で入れる
datastore_owner: backend-api   # 移行ファイルを持つティア

# 取り込みの方式 (任意。scope に system を含む ADR の 1 本だけ。書かなければ pr)
delivery: pr                   # pr = 機能ごとに PR を作り、CI が通ってから取り込む / local = 手元で main を早送りする

# コンテキストの境界 (任意。通常はティア構成 ADR に書く) — genArchitectureDoc がコンテキストマップ図を描く
contexts:
  - id: loan                   # 境界の id (ascii)
    name: 貸出コンテキスト       # 図に出す名前
    owner_tier: backend-api    # 任意。この境界を所有するティア id
    relations:
      - to: catalog            # 相手の context id
        kind: OHS              # 境界間の関係 (OHS / ACL / Conformist 等)
  - id: catalog
    name: 蔵書コンテキスト

# テスト方針の ADR (scope に testing を含む) — capabilities と testing は必須
capabilities:
  browser: false               # @browser シナリオをブラウザドライバで実行するか
testing:                       # step 定義の言語とシナリオの置き場 (0.5.0)。step 定義の置き場は必ず決める: steps か scenarios.steps のどちらかを書く
  steps: javascript            # step 定義と support の言語: typescript | javascript (既定の置き場の拡張子が決まる)。ほかの言語の step 定義は、scenarios.steps に置き場を書く
  scenarios:                   # シナリオと step 定義の置き場。書かなかった欄は既定 (features/<業務>/<slug>.feature など)
    uc: features/uc/<slug>.feature                          # 機能のシナリオのファイルのひな形 (<業務> と <slug> を置き換える)
    acceptance: ["features/atdd/**/*.feature"]              # 受入のシナリオの置き場 (glob の配列)
    steps: features/uc/steps/<slug>.steps.js                # 機能のシナリオの step 定義のファイルのひな形
    acceptance_steps: features/atdd/steps/<slug>.steps.js   # 受入のシナリオの step 定義のファイルのひな形 (既定は steps と同じ)
    support: ["features/support/**"]                        # World・hooks・ドライバの置き場 (glob の配列)
    acceptance_first: true                                  # 受入のシナリオが先にある (既定 false)

# UI 部品の方針の ADR (scope に ui を含む) — 任意。d2-design がヒントとして読む
ui:
  framework: react             # 例。ベンダー名でなく方式で書く
  rendering: spa               # spa | ssr | ssg
  styling: tailwind
  design_system: true
  component_lib: true
  brand:                       # ブランド方針。d2-design のトークンはここを起点にする (再推論しない)
    name: 図書館システム
    tagline: 蔵書をすぐ探せる    # 任意
    colors:
      primary: "#2563EB"       # 必須
      secondary: "#0EA5E9"     # 任意
      accent: "#F59E0B"        # 任意
      neutral: "#64748B"       # 任意
    typography:
      heading: "Inter"
      body: "Inter"
    tone: [信頼できる, 静か]     # 任意
    source: "brand skill"      # "brand skill" | "inferred" | "<path>"
    confidence: low            # inferred のときは low を付ける (UI ADR が人の確認箇所)
```

## 機械チェック `checks` (機械チェックの ADR。0.3.0)

`scope` に `system` を含む accepted ADR のちょうど 1 本が持つ (無ければ validateAdr が誤りにする)。言語ごとの既定は無く、次の 4 つを全部書く。

| 欄 | 書くこと |
|---|---|
| `repo` | リポ全体の観点: `generate` (生成のコマンド。無ければ `none`)・`format`・`lint`・`security`・`uc_bdd`・`acceptance_api` は必須。`security`・`uc_bdd`・`acceptance_api` は `none` にできない (ゲートが必ず回す)。`arch` (依存の向き) と `acceptance_browser` は、書かなければ回さない |
| `tiers` | ティアごとの 6 観点 (`format` / `lint` / `build` / `test` / `contract` / `security`)。`*` が全ティア、ティア id で観点ごとに上書きする。どのティアも 6 つすべてが決まっていること。`test` (単体テスト) と、契約を提供するティアの `contract` は `none` にできない (ゲートが必ず回す) |
| `test_db` | テスト用の DB: `prepare` (空の DB を用意する)・`migrate` (移行を流す)・`stop` (止める。無くてよい)・`env` (接続先の環境変数)・`migrations` (移行ファイルの glob)。DB を使わなければ `none` |
| `ci` | `setup`: CI の準備の手順の並び。要らなければ `[]` |

値は `{cmd: "<コマンド>"}` か、どの言語でも使える道具の名前 (`qlty` / `secrets` / `sast` / `cucumber-js` / `dependency-cruiser`) か `none`。
テストのコマンド (`test`・`contract`・`uc_bdd`・`acceptance_*`) は `{cmd, report}` と書き、コマンドに `{report}` を入れる。ティアの `test` と `contract` には `files` (テストのファイルの glob) も書く。glob の書き方は、下の「glob の書き方」にある。
`pre_merge` (取り込む前のコマンド) は 0.5.0 で外した (PR の CI が同じ役割を果たす)。
形と例は [decision-candidates/machine-checks.md](decision-candidates/machine-checks.md)。

## glob の書き方

決定の記録に書く glob は、どの欄も同じ書き方で読む。
対象の欄は、`checks` の `files` (単体テスト・契約テスト) と `test_db.migrations`、`testing.scenarios` の `acceptance` と `support`、`rules[].arch_test` の `from` と `to` である。

| 書き方 | 当たるもの | 例 |
|---|---|---|
| `**` | フォルダをまたいで、0 文字以上。`**/` は、フォルダ 0 個以上 | `test/**`、`src/**/*.test.ts` (`src/a.test.ts` にも `src/x/y/a.test.ts` にも当たる) |
| `*` | 1 つの名前の中で、0 文字以上 (`/` をまたがない) | `migrations/*.sql` |
| `{a,b}` | 並びのどれか。入れ子にでき、中に `*` と `**` を書ける | `src/**/*.test.{ts,tsx}`、`src/{domain,usecase}/**` |
| ほかの文字 | その文字そのもの | `test/unit/a.bats` |

使えない書き方は、`?` (任意の 1 文字)、`[...]` (文字の集まり)、先頭の `!` (除外)、`\` (打ち消し) である。書くと validateAdr が誤りにする。
除外したいときは、当てたい側を `{a,b}` で並べる。

読み手は 1 つである (`<skills>/d2-common/scripts/lib/glob.js`)。決定の検査・基盤の受理・足場の段の受理・契約の変更の分類・一括チェック・依存の向きの検査の生成が、同じ読み方をする。

## 取り込みの方式 `delivery` (0.5.0)

`pr` (既定) か `local`。`scope` に `system` を含む accepted ADR の 1 本だけが書ける。書いた値は実行設定 (`.distillery/config.yaml`) の `delivery` に出る。
選び方は [required-decisions.md](required-decisions.md) の「決めない領域」。

## 知らない欄

front matter に、このファイルに無い欄を書くと validateAdr が誤りにする (書いたつもりの決定が、黙って無視されるのを防ぐ)。

## コンテキストの境界 `contexts[]` (任意)

業務ドメインを複数の境界づけられたコンテキストに分けるとき、いずれかの accepted ADR (通常はティア構成 ADR) の
front matter に `contexts: [{id, name, owner_tier?, relations: [{to, kind}]}]` を書く。`genArchitectureDoc.js`
がこれを読んで `docs/adr/architecture.md` にコンテキストマップ図 (flowchart) を描く。単一ドメインの小さな
プロダクトでは書かなくてよい (書かなければ図は出ない)。決定領域の 9 番目 (任意) として `required-decisions.md` に載る。

## ブランド方針 `ui.brand` (任意)

`scope: [ui]` の ADR の `ui:` に `brand` を持たせる。**ブランドは UI ADR が人の決める場所**であり、d2-design は
ここを起点にトークン (色・タイポグラフィ) を作る (再推論しない)。`source` の値で由来を示す:

- `brand skill`: `brand` スキル (`~/.claude/skills/brand` 等) を走らせて埋めた。
- `inferred`: RDRA から推論した。`confidence: low` を付け、レビューで人が確認する。
- `<path>`: 既存のブランド資料を参照した。

## status 遷移と参照整合性 (validateAdr が検査)

- `superseded_by` を持つ ADR は `status: superseded`。
- `A.superseded_by = B` なら `B.supersedes` に `A.id` を含める (双方向リンク)。逆も同様。
- 参照先が存在しない (dangling) / id 重複はエラー。

## ティア構成 / テスト方針の追加 front matter (validateAdr が検査)

- `tiers[]` を非空で宣言する `status: accepted` の ADR は**ちょうど 1 つ** (0 件も 2 件以上もエラー)。この 1 本が
  ティア構成の ADR。各 tier は `id` / `dir` / `kind` (`frontend` | `backend` | `worker` | `data-pipeline` | `cli` | `mcp-server`) / `lang` が必須。
- ティア構成の ADR は `scope` に `system` を含む (下流はティア構成を system ADR から読む)。
- ティア構成の ADR **以外**は `tiers` キーを持てない (空配列でもエラー)。検証を通った空 `tiers[]` が下流で先に読まれて
  ティアが消える取り違えを防ぐ。決定領域ごとに ADR を分けてよいが、その ADR に `tiers` は書かない。
- ティア構成の ADR **だけ**が `datastore_owner` を持ち、その値は自分の `tiers[].id` のいずれかと一致させる。
- `capabilities` は `scope` に `testing` を含む ADR だけが宣言でき、あるなら `{ browser: boolean }` の形
  (それ以外のキーはエラー)。`accepted` かつ `scope` に `testing` を含む ADR は `capabilities.browser` を**必須**とし、
  `capabilities` を宣言する `accepted` ADR は**1 本まで**。
- `testing` (step 定義の言語とシナリオの置き場) は `scope` に `testing` を含む ADR だけが宣言でき、宣言する `accepted` ADR は**1 本まで**。
  `accepted` かつ `scope` に `testing` を含む ADR は、`testing` に `steps` か `scenarios.steps` のどちらかを**必須**とする
  (step 定義の置き場を、ティアの言語から推し量らない)。
  step 定義の置き場は `scenarios.steps` に書く。`steps` (言語) だけで済ませてよいのは、step 定義のファイルの置き場と拡張子が、既定
  (`features/step_definitions/<slug>.steps.ts` か `.js`) とちょうど同じになるときだけである。シナリオの道具が読むファイルの拡張子が違う構成
  (モジュールの形式で拡張子が変わる、ほかの言語の step 定義、など) では、必ず `scenarios.steps` に実際のパスのひな形を書く。
  基盤の担当は、この置き場に見本の step 定義を置き、シナリオの道具の設定をこの形に合わせる (基盤の受理の検査が、置き場と道具の食い違いを落とす)。
  欄は `steps` / `scenarios` だけで、知らない欄と知らない値は誤りになる。`drivers` と `db` は 0.5.0 で外した (書くと誤りになる。
  シナリオが対象を動かす口は決定の本文と rules に、テスト用の DB は機械チェックの ADR の `checks.test_db` に書く)。
  `scenarios` (シナリオの置き場) の欄は `uc` / `acceptance` / `steps` / `acceptance_steps` / `support` / `acceptance_first` で、
  ひな形 (`uc`・`steps`・`acceptance_steps`) に `<slug>` が無い・glob に置き換えがある・リポの外を指すパスは誤りになる。値の種類と既定は
  [decision-candidates/testing-stack.md](decision-candidates/testing-stack.md) の「テストの土台の欄」にある。`acceptance_first: true` では、機能のシナリオの段が既存の受入のシナリオの本文を保ち、不足分だけ `acceptance` に足す。
- `tiers[]` の `profile` / `packages` / `dev_packages` は 0.5.0 で外した (書くと誤りになる)。使う枠組み・ライブラリは決定の本文と rules に書く。

## rules[] のカバレッジ (validateAdr が検査)

下流の `genRules` / `genArchTests` の入力を担保するため、次を検査する。

- `scope` に `system` / `app` / `data` / `testing` / `ui` を含む `accepted` ADR は `rules[]` を最低 1 つ持つ
  (`infra` 専用の ADR は `rules` を持たなくてよい)。
- ティア構成の ADR (`tiers[]` を宣言する) は `arch_test.level: tier` を持つ `rule` を最低 1 つ持つ (ティア間依存方向の機械検証)。
- `accepted` かつ `scope` に `app` を含む ADR があるなら、いずれかの `accepted` ADR が `arch_test.level: layer` を持つ `rule` (レイヤ依存規則) を最低 1 つ持つ。

## 検証と索引生成

```bash
node <skills>/d2-decide/scripts/validateAdr.js docs/adr
node <skills>/d2-decide/scripts/genAdrIndex.js docs/adr docs/adr/index.md requirements=docs/requirements
```

`genAdrIndex` は id 昇順で `docs/adr/index.md` を決定論的に生成する。
