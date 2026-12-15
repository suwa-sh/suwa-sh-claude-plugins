# as-built ドキュメントの形と情報源

段階④の最後に `extractAsBuilt.js` が実装から抽出する。節の見出しに **抽出** (決定論スクリプト) / **要約** (LLM) /
**転記** (実行記録の写し) のラベルを付ける。要約は `<!-- 要約:begin <名前> -->…<!-- 要約:end -->` の中だけに、
コード位置 `path:line` を根拠に書く。

読者の問いの順に並べる: 何をする機能か → 結果は → 入口はどこか → どう動くか (案内だけ) → 何を守っているか → 何を決めたか →
残っている課題は → 証跡 → 付録。機械向けの情報 (sha、変更ファイルの全列挙、内部 ID) は本文に出さない。

シナリオの実行は記録しない。
入口からの呼び出しと読み書き (シーケンス図・データの流れ・表の読み書き) は、この記録に載せない。
main に取り込んだ後のコードを as-built-atlas で分析して見るもので、distillery2 の流れには入れない。
記録に載るのは、テストの結果・実行の状態 (前提・指摘・課題)・契約・git の変更ファイルから作れる節だけである。

## 出力ファイル

```
docs/as-built/
  <業務>/<UC>/                  # 業務・UC は use-cases.yaml の日本語名
    index.md                    # 下表の節。front matter に basis/generated_at/code/uc/slug/attempt
  _system/
    traceability-index.json     # 全 UC 横断の追跡表 (canonical JSON。UC 単位でマージ。下の「追跡表の欄」)
    api-inventory.md            # openapi bundle の全 operation と、使うと宣言した UC (下の「API の一覧」)
    dependency-graph.md         # 実態 (依存の向きの検査の JSON。道具は決定の記録が選ぶ) の依存グラフと違反。JSON が無ければ config の
                                # ティア・契約から「決定からの図」を描く (実態か決定かを本文に明記。空にしない)
    index.md                    # 全 UC の as-built 一覧
```

抽出は、集計 `.distillery/runs/<slug>/reports/asbuilt.json` も書く。
中身は slug、attempt、generated_at、シナリオの数、宣言した操作の数、要約の書式違反の数である。
d2-run が受理時に、slug と attempt を照合する。

抽出の標準出力は 1 行である。
文章で書かれた古い要約を引き継いだときは、その件数も標準出力に出る。

前の版が書いて、いまは作らないファイルは、再実行のときに消す: `coverage.md` (0.1.4 まで。index.md の「証跡」に統合した)、`sequence.md` と `_system/data-flow.md` (0.4.0 まで。実行の記録から描いた図)。

## index.md の節

| 節 | ラベル | 情報源と書き方 |
|---|---|---|
| (冒頭) 概要 | 要約 | 表 `\| 項目 \| 内容 \| 根拠 \|` (誰が / 何をする / 完了の条件)。要約ブロック名 `概要` |
| 結果 | 抽出 | 表 1 つ: ゲート (全段 pass / 受入は対象なしとその理由 / 部分実行 (未実行: …) / fail (落ちた段)。警告扱いで通った検査があれば `5 段 pass (警告 1: generate exit 1)` の形で、検査の名前と終了コードを添える。下の「警告扱いで通った検査」)、受入基準の被覆 n/m、シナリオ本数と pass (受入・ブラウザの内訳)、前提の件数と処遇の内訳、未決の課題の件数と種類 (片付いた課題は数えない。下の「未決の課題の決め方」) |
| 入口 | 抽出 | 表: API (契約と機能の対応表 `contracts/uc-index.yaml` の、その UC の `operations`。メソッドとパスは slice から)、コマンド (同じく `commands`)、画面 (screens.yaml の `uc_slugs`)、メッセージ (同じく `messages`)、購読イベント (slice の asyncapi)、上流へのリンク (要求・シナリオ・契約)。表の下に「対応表が宣言したもので、実行して観測したものではない」と書く |
| どう動くか | 案内 | 図も表も出さない。案内の文 2 行だけを置く (下の「どう動くかの案内」) |
| 何を守るか | 要約 | 表 `\| 守ること \| 手段 \| 根拠 \|` (原子性 / 競合 / 冪等 / 障害と副作用。手段は `<br>` で 1 行 1 つ)。要約ブロック名 `整合性` |
| 決めたこと | 転記 | AssumptionRecord を処遇 (人が承認 / 推奨案で承認 = `review_approved` の承認が `by: recommended` / 自動承認 / 却下 / 未確認) でグループ化した表: ティア / 分類 (日本語) / 何を決めたか (`title`) / 検証 (Verifier の判定。major 以上は太字で severity 併記) / 場所 (ファイル名:行)。前提の全文 (`assumption`) は各表の下の折りたたみ。続けて Verifier の未申告の判断、前提以外の指摘 (`title`。major 以上は本文、minor は折りたたみ、全文 `claim` は折りたたみ) |
| 課題 | 抽出 + 要約 | 未決の課題の表 (種類 = ルール / 契約 / 要求、題名)、片付いた課題の件数の 1 行 (あるときだけ)、要約ブロック `課題` (表 `\| 課題 \| 背景 \| 今の実装 \| 対処 \| 根拠 \|`。課題が無ければ課題の列が `なし` の 1 行) |
| 証跡 | 抽出 | ゲート 1 行、警告扱いで通った検査の箇条書き (あるときだけ。検査の名前・終了コード・段)、関与ティアの単体・契約件数、受入基準 (Given / When / Then を 3 行に分ける) → シナリオ (結果) の表。未カバーは太字 |
| 付録 | 抽出 | `<details>` 3 つ: 変更ファイル (ティア別)、シナリオの実行結果 (種別 / 結果 / ms)、生成情報 (basis と code は 7 桁、生成日時、試行、凡例) |

内部 ID の置き換え: category (`persistence` → 永続化 …)、verdict (`spec_absent` → 仕様に無い …)、
decision (`auto_confirmed` → 自動承認 …)、issue kind (`rule` → ルール …)。シナリオ名は `slug#` を外す。

## 未決の課題の決め方

課題のファイルは、片付いた後も `<run>/issues/` に残る。
抽出は、未決かどうかを run のイベントで決める。
次のどちらかに当たる課題は片付いたものとして、未決の件数と表から外す。

| 片付き方 | 見るイベント | 意味 |
|---|---|---|
| 上流の差分で反映か取り下げ | `resumed_after_upstream` の `issues[].id` | 上流を直した後に写し直した。写し直しは、課題ファイルが main から消えたことを確かめている |
| この UC の段で扱った | `carried_issues` の `issues[].issue` | 戻し先の段の派遣文に添えて扱った。課題ファイルは main マージで消す |

片付いた課題があるときは、表の下に `片付いた課題 N 件は数えない (…)。` の 1 行を出す。
`issues/consumed/` (その場で巻き戻して直した下書き) は読まない。
今も上流で止まっている課題と、課題ファイルにしただけの課題 (`feedback_filed`) は未決のままである。

`.agents/memory/upstream-notes/` にある `status: open` の指摘のうち、この UC から出た指摘と、発生元の UC を持たない上流の指摘を足す。run の課題と同じ ID の指摘は 1 件とする。結果の件数と課題の表は同じ一覧を使い、表には「後回し」と元のファイルへのリンクを出す。

## 依存グラフとテストの証跡

構造化された依存の抽出結果が全ティアを覆わないときは、実行設定のティアのフォルダと契約の consumer → provider から「決定からの図」を描く。実態が取れなかったティアは理由付きで列挙する。static ゲートにある依存の向きの検査結果は別に表示する。実態の図と違反の欄は抽出できた範囲を示す。

証跡の単体・契約テストは `use-cases.yaml` の `tiers` に載るティアだけを読む。ティアごとのゲートの警告も同じ範囲を表示する。

## 警告扱いで通った検査

ゲートには、落ちても段を止めない検査がある。
`runGates.js` は、その検査の job を `status: pass` にして、`advisory` に落ちた事実を残す。
抽出は `advisory` のある job をすべて拾い、「結果」のゲートの行と「証跡」に出す。
警告扱いで通った検査があるときは、「すべて pass」と書かない。

| `advisory` の形 | 意味 | 表示 |
|---|---|---|
| `{kind, exit}` | 検査が落ちた。`kind` は `generate` (生成物の鮮度) か `security` (ティアの security) | `<検査の名前> exit <終了コード>`。ティアごとの検査は `<ティア>:<検査の名前>` |
| `{plugin, count, rules, files}` | quality が、依存の脆弱性の指摘だけで落ちた | `<検査の名前> 依存の脆弱性 <件数> 件` |

## 節がそろっていること (checkAsBuilt.js が機械で検査する)

実装の記録の段の完了条件である。

| 規則 | 内容 |
|---|---|
| S1 | 節の見出しがそろっている: 結果 / 入口 / どう動くか (案内) / 何を守るか / 決めたこと / 課題 / 証跡 / 付録。要約ブロック 概要 / 整合性 / 課題 がある |
| S2 | 「どう動くか」の節に案内の文があり、図 (mermaid) が無い |

違反は、抽出を回し直して直す (抽出節と案内は手で書かない)。

## 要約の書式 (checkAsBuilt.js が機械で検査する)

長い文は認知負荷が高い (ユーザー指摘)。要約は**表で書き、文章で書かない**。

| 規則 | 内容 |
|---|---|
| R1 | ブロックは空でない |
| R2 | ブロックに表 (見出し行 + 区切り行 + データ行 1 行以上) がある |
| R3 | 表のセル 1 行 (`<br>` で分けた単位) は 40 字以内。最後の列 (根拠) は数えない。数えないのはコード位置 `path:line`・URL・強調記号だけで、`code` の中身と句読点は数える |
| R4 | 表の外に文を書かない (空行以外はすべて表の行) |
| R5 | 見出し (`#`) を使わない |

0.1.5 以前の as-built を再抽出すると、引き継いだ文章形式の要約がこの規則に違反する。`extractAsBuilt.js` が標準出力で
件数を知らせるので、d2-asbuilt が表に書き直す (移行はこの 1 回だけ)。

転記する記録も同じ思想で、AssumptionRecord と findings は `title` (30 字以内) を持ち、表には title だけを載せる
(`validateAssumptions.js` が字数を検査する。`schema_version: "2.1"` で必須、`"2.0"` の旧記録は全文で代用)。issues の
`title` は 40 字以内。

## 要約ブロックの契約

- スクリプトは `概要` / `整合性` / `課題` の 3 か所に `<!-- 要約:begin <名前> -->` と `<!-- 要約:end -->` を必ず置く
- LLM はこの 2 行の間だけに書く。スクリプトを再実行しても、中身は名前で対応づけて保存される
  (0.1.4 以前の名前無しブロックは出現順に 整合性 / 課題 へ対応づける)
- 直前に `<!-- 要約: ... -->` のガイドコメントを置く。ここは書き換えない

## レポートの形 (Context7 で確認済み)

- **cucumber-js legacy JSON formatter** (`--format json:{report}`): feature オブジェクトの配列。
  `feature.elements[]` がシナリオ。`element.tags[].name`、`element.steps[].result.status`
  (小文字 `passed`/`failed`/`skipped`/`pending`/`undefined`/`ambiguous`)、`result.duration` (ナノ秒)。
  シナリオの結果はステップから導く (1 つでも failed なら failed、など)。
- **vitest JSON reporter** (`--reporter=json`): `numTotalTests` / `numPassedTests` / `numFailedTests` /
  `numPendingTests` / `numTodoTests` と `testResults[]`。ティア別件数はこの数を使う。
  JSON でない形のレポート (`junit-xml` / `tap`。bats や node:test など) は、`runGates.js` がこの形の最小のものに直して `<名前>.json` に置く。
  抽出は、どの言語のティアでも `<名前>.json` を同じ読み方で読む。
- **gates.json** (`runGates.js`): `{uc, result, all_recorded, gates:[{name, status, jobs:[...]}]}`。
  job の `advisory` は、落ちたが段を止めない検査の印である (下の「警告扱いで通った検査」)。
  未実行の段は `status: missing` として残り、`all_recorded` は全段が記録済みなら true。
  部分実行 (`--from`/`--upto`/`--only`) では `result: pass` でも `all_recorded: false` になり得る。
  実装の記録と追跡表では、取り込み検査と同じ条件を満たす記録を `pass` にする。部分実行は `partial` と未実行の段、記録の不一致は `inconsistent` と表示し、追跡表の `gates_complete` はいずれも false にする。

## どう動くかの案内

| 事柄 | 決まり |
|---|---|
| 節の見出し | `## どう動くか (案内)` |
| 本文 | 案内の文 2 行だけ。入口からの呼び出しと読み書きは載せないこと、main に取り込んだ後のコードを as-built-atlas で分析して見ること |
| 文の正本 | `d2-common/scripts/lib/atlasNotice.js` の 1 か所。抽出はここから書き、`checkAsBuilt.js` はここと照合する。文書に文面を写さない |
| 載せないもの | 図 (mermaid)、as-built-atlas の使い方 (as-built-atlas の文書が正) |
| 全体横断の一覧 | `_system/index.md` にも同じ案内を置く |

## 追跡表の欄

`_system/traceability-index.json` は、UC ごとの欄 `ucs.<slug>` と、横断の対応 `acceptance` だけを持つ。

| 欄 | 中身 | 情報源 |
|---|---|---|
| `ucs.<slug>.business` / `uc` / `spec_ids` / `as_built` | 業務、UC の名前、仕様の ID、記録の置き場 | use-cases.yaml |
| `ucs.<slug>.scenarios` | シナリオの名前・タグ・結果 | シナリオのレポート |
| `ucs.<slug>.files` | その UC の変更ファイル | git の差分 (`<base_head>..HEAD`。`--changed` があればそれ) |
| `ucs.<slug>.gates` / `gates_complete` / `generated_at` | ゲートの結果、全段を記録したか、生成日時 | gates.json、実行のイベント |
| `acceptance.<受入基準の ID>` | その受入基準を覆う UC とシナリオ | 全 UC の `scenarios` のタグ |

実行の記録に由来する欄 (観測した操作、テーブルの読み書き、前準備の操作、計装の抜け) は持たない。
0.4.0 までの追跡表を読み込んだときは、その欄を落として書き直す。
UC が契約のどの要素を使うかは、追跡表に写さない。正本は `contracts/uc-index.yaml` である。

`files` は、検証役へ渡す「ほかの機能との重なり」の元になる (`runState.js verify-list` が、今の機能の変更ファイルと突き合わせる)。

## API の一覧

`_system/api-inventory.md` は、openapi の bundle の全 operation を 1 行ずつ出す。

| 列 | 決め方 |
|---|---|
| 使う UC | 契約と機能の対応表 (`contracts/uc-index.yaml`) で、その operation を `operations` に持つ UC。**宣言した対応**であり、実行して観測したものではない |
| 状態: 実装済み | 使う UC のどれかが完了している。完了は、完了の記録 (`.distillery/runs/<slug>/stages/deliver.done.yaml`) があること。いま記録を作っている UC も数える (人レビューまで済み、この記録と同じ commit で main に入る) |
| 状態: 未実装 | 使う UC はあるが、どれも完了していない |
| 状態: 未使用 | どの UC も宣言していない |

## 決定論の規則

- すべての一覧をコードポイント順にソートする (`localeCompare` は使わない)。`generated_at` だけ最新イベント ts
- traceability-index.json は key をソートした canonical JSON (`canonicalJson.js`)。UC 単位で置換し、
  横断の対応 (acceptance) は全 UC から作り直す
