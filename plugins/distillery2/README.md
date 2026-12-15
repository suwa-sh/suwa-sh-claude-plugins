# distillery2

> 要求から実装までを 1 プラグインで回す。distillery (仕様生成) + distillery-impl (実装ハーネス) の再設計版。

## なぜ作り直したか

v1 は「事前に決めるべきこと」と「コードから導けること」を区別せず、全部を事前に文書化していた。
個別仕様の考慮漏れ → 変更要求 → 上流再生成の往復が 4 本あり、Verifier の読解突合と LLM の帳簿作業がトークンと時間を食っていた。

v2 は成果物を 3 つに分ける。

| 分類 | 何 | 作り方 |
|---|---|---|
| A 人が決める | 要求 (USDM / RDRA)・受入基準・UC のシナリオ・非機能要求グレード表・ADR | 事前に。人が承認する |
| B 機械が検証する | 契約と契約テスト・開発ルール・依存方向の検査・デザイン部品・テスト基盤 | 事前に骨格、以後は差分。文章にしない |
| C コードから導く | UC ごとの as-built 文書 (結果 / 入口 / 何を守るか / 決めたこと / 課題 / 証跡)・追跡表・依存の実態 | 実装後に抽出する。手で書かない。シナリオの実行は記録しない (計装しない)。入口からの呼び出しと読み書きは、main に取り込んだ後のコードを as-built-atlas (別の道具) で分析して見る |

## 流れ

```
要望 → ① 要求 → ② 決定 (NFR 表 + ADR) → ③ 基盤 (rules / arch test / 契約骨格 / テスト基盤 / 画面部品)
                                                 │
        ┌────────────────────────────────────────┘
        ▼  UC ごとに繰り返す
  最初の点検 → シナリオ → 契約差分 → 足場 → ティア実装 (並列) → ゲート (安い順) → 別モデル検証 (2 観点)
  → 人レビュー → as-built 抽出 → 課題を課題ファイル docs/feedback/ にして、1 commit に squash して、PR で main へ取り込む
        │
        ▼  前のステップの課題は、戻し先のステップへ戻す
  機能の中 (シナリオ・契約・実装) はその場で巻き戻す / main マージ済みの UC はその段から開き直す /
  上流 (要求・決定・基盤) は一時のブランチで直して main に入れ、止めた機能の作業ブランチを
  新しい main の上に写し直して続きの段から再開する (作業は捨てない。戻り道はそれぞれ 3 回まで)
```

最初の点検は、シナリオを書く前に、要る決定や部品が上流にそろっているかを見る。足りなければ機能の作業が無いうちに上流を直すので、写し直しが要らない。
前のステップの課題にするのは、食い違う / 後の機能と食い違う / 方式が決まっていない、のどれかに当たるものだけ ([handoff.md](skills/d2-common/references/handoff.md))。機能の中で足せる結線は止めずに先に直して報告する。
人が読む文章は、共通の書き方の決まり ([writing.md](skills/d2-common/references/writing.md)) で書く。要点を先に置き、細目は折りたたみや箇条書きに分ける (開発ルールの文書・RDRA の条件の説明)。
起動のたびに、次にすること (取り込み待ちの PR・片付け・進行中の機能・上流の直し・写し直し・次の機能) を `nextAction.js` が決める。

どのステップも同じ型で進む: 担当が作る → 形式の検査 → 成果物ごとの縦・横レビュー (別系統のモデル。要求・決定・基盤・シナリオ・契約・実装・as-built の 7 か所) → 担当が反証して直す → 進行役が振り分け。
担当は引き継ぎファイルで「人に聞くこと」と「前のステップの課題」を返し、進行役がモードの規則で人に返すか推奨で決めて記録する。
起動の引数 `mode=auto` (既定。不明点・課題は人に返す。要求の承認と人レビューは必ず止まる) / `mode=recommend` (推奨で進めて最後にまとめて見せる)。
main への取り込みは GitHub flow で行う: 機能ごとに PR を作り、CI が通ってから merge commit で取り込む (要求・決定・基盤の直しも PR にする。main へ直接 push しない)。
issue は今までどおり使わない (課題は `docs/feedback/` のファイル)。

| 実行設定の `delivery` | 取り込み方 | 使う場面 |
|---|---|---|
| `pr` (既定) | PR を作り、CI が通ってから取り込む。GitHub の CLI (`gh`) と認証が要る | GitHub に置くリポ |
| `local` | 手元で main を早送りする (PR を作らない) | remote の無いリポ、GitHub 以外のホスト |

手順は [pr-delivery.md](skills/d2-run/references/pr-delivery.md)。CD (デプロイ) は対象外。
直す場所が distillery2 側と分かった課題は `kind: plugin` にして、一覧の別の表に出す。

ゲートは 静的 → 単体 → 契約 → UC BDD (HTTP かコマンドのドライバ) → 受入 (タグ絞り込み、`@browser` はブラウザドライバ) の順。落ちたゲートで止まる。
ゲートが回すコマンドは、決定の段で決めた道具から作る (特定の言語の道具を前提にしない)。

## スキル

| skill | 役割 |
|---|---|
| `d2-run` | オーケストレータ。通常はこれだけ呼ぶ |
| `d2-requirements` | ① 要求。USDM / RDRA / UC 一覧 |
| `d2-decide` | ② 決定。非機能要求グレード表 + ADR (機械可読 rules 付き) + C4 図 (architecture.md)。決定の差分では mode=feedback でルールの穴を ADR 1 本にする |
| `d2-foundation` | ③ 基盤の担当。決定の記録・開発ルール・契約・実行設定に従って、骨格・テストの土台・qlty の設定・CI の定義・hook の導入・契約テスト・最初の移行ファイルを作る。開発ルール・実行設定・一括チェックを作るスクリプトと、基盤の受理の検査 (`checkFoundation.js`) を持つ |
| `d2-design` | ③ 画面部品。tokens (ブランド起点) + Storybook + アセット + 目視証跡 |
| `d2-contract` | 契約カタログ (skeleton / uc の 2 モード)。契約のまとめと機能ごとの切り出しを作り、形と例を検査する。契約テストは作らない (担当が書く) |
| `d2-implement` | ④ 実装者 (precheck / scenario / scaffold / tier / integrate)。precheck は機能の最初の点検 |
| `d2-verify` | ④ 別モデルの検証 (UC の意図・前提の整合) |
| `d2-asbuilt` | ④ 実装からの文書抽出 (依存グラフの実態・抽出・要約・書式の検査まで) |
| `d2-common` | 他のスキルが参照する共通定義。直接は起動しない。**処理と入出力の正本** ([dataflow.yaml](skills/d2-common/references/dataflow.yaml)) と、そこから生成した DFD ([dataflow.md](skills/d2-common/references/dataflow.md)) |

呼び出し名は `/distillery2:<skill>`。SKILL.md の `name` は Agent Skills 仕様どおりディレクトリ名 (`d2-run` など) で、Claude Code がプラグイン名を前置する。
スキル間の入出力 (各スキルの読む / 書く、d2-run の直接の読み書き。派遣表の write-set は正本から生成する。0.1.31) は正本と
`tests/distillery2/integration/dataflow.test.js` で照合する。入出力を変えたら正本も直して `node skills/d2-common/scripts/genDataflow.js` で図を作り直す。

`docs/README.md` は `skills/d2-common/scripts/genDocsReadme.js` が各段階の commit 前に生成する (共通のスクリプトはすべて `skills/d2-common/scripts/`。手順書は `<skills>/d2-common/scripts/...` と書く。0.1.29) (上流から下流まで辿る入口。管理ブロックの外と distillery2 以外の文書は触らない)。

## 対象プロジェクトの構成

言語・道具・フォルダ・テストの方式は、決定の段 (② の ADR) で決める。
distillery2 は、ルールと方針を示して検査する。実装は担当 (サブエージェント) に任せる。言語ごとの生成器やひな形は使わない。
特定の言語やフォルダの形を前提にしない (画面・バックエンド・コマンドライン型・非同期ワーカー・データパイプラインのどの組み合わせでもよい)。

| distillery2 が持つ (言語を問わない) | 担当に任せる (決定の記録と開発ルールに従う) |
|---|---|
| 段の進行と状態の記録 | 骨格、テストの土台、qlty の設定、CI の定義、道具の導入 |
| 要求・決定・契約の形式の検査、契約のまとめと機能ごとの切り出し | 契約から作るコードの生成の組み込み |
| 実行設定 (決定の記録から作る) とゲートの実行、一括チェックと hook | 契約テスト |
| 開発ルールの生成 (決定の記録の規則と、言語を問わないひな形から)、入口の文書 | 単体テスト、シナリオの step、移行ファイルと移行の道具 |
| 基盤の受理の検査、受入基準の網羅の検査、レビュー、課題の扱い | — |

| 決めること | 決める場所 (ADR) | 例 |
|---|---|---|
| ティアの種類・フォルダ・言語 | ティア構成の `tiers[]` (`kind`・`dir`・`lang`) | `apps/backend-api` (typescript)、リポ直下の `facade` (bash) |
| 検査のコマンド (生成・整形・lint・ビルド・単体テスト・契約テスト・セキュリティ・依存の向き)、テスト用の DB、CI の準備 | 機械チェックの `checks` | 整形・lint・セキュリティは qlty、ビルドとテストは言語の道具のコマンド |
| シナリオの道具と置き場、契約テストの決まり、step から使う部品の呼び方 | テスト方針の `testing` と規則 | cucumber-js、`features/uc/<slug>.feature` |
| データストアと移行の道具 | データストアの決定 | PostgreSQL と SQL の移行ファイル (足すだけ) |
| 契約の種類 | 契約のカタログ `contracts/contracts.json` | OpenAPI / AsyncAPI / RDB スキーマ / コマンド |

言語ごとの既定は無い。検査のコマンドは、どの言語のティアでも、機械チェックの ADR に全部書く (書き忘れは検査が止める)。
言語に固有の決まり (単体テストの置き場、整形の道具など) は、ADR の `rules[]` に書くと開発ルールに出る。

どの構成でも同じ置き場:

```
contracts/             契約の正本 (openapi/ asyncapi/ db/ cli/) と generated/ (まとめと切り出し)
docs/                  requirements/ nfr/ adr/ rules/ design/ as-built/
.distillery/           ツールの実行状態 (config.yaml、runs/<uc>/)
scripts/check.mjs      一括チェック (CI と hook が回す)   .githooks/
```

決定の記録が決める置き場 (実行設定 `.distillery/config.yaml` に出る):

```
<ティアのフォルダ>/    骨格・実装・単体テスト・契約テスト (tiers[].dir、unit_tests、contract_tests)
移行ファイル           DB の移行ファイルを持つティアの下 (test_db.migrations)
シナリオ               機能のシナリオ・受入・step 定義・support (testing.scenarios。書かなければ features/ の下)
CI の定義              .github/workflows/ (PR で一括チェックを回す)
```

履歴は Git。生成物は先頭に `basis: requirements@<sha> adr@<sha> contracts@<sha>` を持ち、UC の squash commit は trailer (`UC:`, `Basis-*:`, `Gates:`, `Assumptions:`) を持つ。

## Installation

```
/plugin marketplace add suwa-sh/suwa-sh-claude-plugins
/plugin install distillery2@suwa-sh-claude-plugins
```

前提 (進行役が起動の最初に確かめる):

| 前提 | 無いとき |
|---|---|
| toolbox プラグインの `human-html-review` (人への確認ページ) と `mid-harness` (リポの中ハーネスの展開) | 入れ方を示して止まる (`/plugin install toolbox@suwa-sh-claude-plugins`) |
| toolbox プラグインの `review-refute-loop` (別系統のモデルのレビュー) | [routing.md](skills/d2-run/references/routing.md)「別系統のレビューを回せないとき」に従う。既定の `auto` で使い回せる答えがなければレビュー方法を人に聞く |
| リポの中ハーネス (`AGENTS.md`・`docs/README.md`・エージェントの記憶 `.agents/memory/`・`.agents/harness.yaml`) | 進行役が `mid-harness` の init を回して展開し、commit してから進む。python3 3.11 以上と PyYAML が要る |

どの段の担当も、`docs/` と `.agents/memory/` を読める前提で動く。直さなくても進める前の段への指摘は `.agents/memory/upstream-notes/` に置き、予定の機能をすべて作り終えた後に、まとめて 1 回で直す (途中で直したいときは `notes=fix` を付けて起動する)。

## 状態

初期の開発段階である。要望から複数の UC を main に取り込むまでを通し、後のステップで見つけた問題を、機能の作業を捨てずに前のステップへ戻して直す範囲を対象にする。
リリース後の変更入口・ドリフト検知・既存プロダクトの取り込みは未対応。変更履歴は [CHANGELOG.md](CHANGELOG.md)。

言語と構成ごとの確かめた範囲 (0.5.0 の「任せる形」。どれも `mode=auto`。断りが無ければ、要望から 1 つ目の機能を main に取り込むまで):

| 構成 | 取り込みの方式 | 確かめた範囲 |
|---|---|---|
| TypeScript の API (DB あり) | `local` | 1 機能が main に入った。止まったのは確認ページだけ。途中で見つかった不具合 (依存の向きの検査が、無い共有フォルダを指す) は直した |
| TypeScript の画面 + Go の API (DB あり) | `local` | 準備からやり直して、2 機能が続けて main に入った (通算 7 時間 45 分。取り込んだ main を別の場所へ clone した一括チェックも通った)。2 つ目の機能は、後回しにした指摘 4 件に待たされなかった。止まったのは確認ページ 19 回と、報告なしの終了 1 回。別系統のレビューは、最初のジョブのロックが残って以後すべて回せず、同じモデルの代わりのレビューになった (直した。直した後は回し直していない) |
| bash のコマンドライン型 (DB あり) | `pr` | 1 機能が PR で main に入った。PR を開いたままの中断と再開、main が進んだときの載せ直しも働いた。最初の PR の CI が 1 回落ちた (原因の「履歴を 1 commit しか取らない」は、基盤の受理の検査が先に見つけるように直した) |

確かめていない: 3 つ目以降の機能、後回しにした指摘を最後にまとめて直す段、共通の変更への追随、保護された main (PR 必須)、載せ直しで衝突が出る場合、`mode=recommend`。

0.4.0 までの TypeScript 向けの生成器 (骨格・テストの土台・CI・qlty の設定・依存の導入・契約テスト) と、言語ごとの道具の既定は、0.5.0 で外した。

実走で踏んだ環境依存の問題と回避策は、スキルごとの `references/troubleshooting.md` にためる: [d2-run](skills/d2-run/references/troubleshooting.md) (headless の許可) / [d2-foundation](skills/d2-foundation/references/troubleshooting.md) (qlty、テストの道具、依存の導入) / [d2-contract](skills/d2-contract/references/troubleshooting.md) (契約テスト)。
旧版 (`distillery` / `distillery-impl`) はそのまま残る。
