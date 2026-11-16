# as-built ドキュメントの形と情報源

段階④の最後に `extractAsBuilt.js` が実装から抽出する。節の見出しに **抽出** (決定論スクリプト) / **要約** (LLM) /
**転記** (実行記録の写し) のラベルを付ける。要約は `<!-- 要約:begin <名前> -->…<!-- 要約:end -->` の中だけに、
コード位置 `path:line` を根拠に書く。

読者の問いの順に並べる: 何をする機能か → 結果は → 入口はどこか → どう動くか → 何を守っているか → 何を決めたか →
残っている課題は → 証跡 → 付録。機械向けの情報 (sha、変更ファイルの全列挙、内部 ID) は本文に出さない。

## 出力ファイル

```
docs/as-built/
  <業務>/<UC>/                  # 業務・UC は use-cases.yaml の日本語名
    index.md                    # 下表の節。front matter に basis/generated_at/code/uc/slug/attempt
    sequence.md                 # 全シナリオの sequenceDiagram (index.md には正常系 1 本だけ載せる)
  _system/
    traceability-index.json     # 全 UC 横断の追跡表 (canonical JSON。UC 単位でマージ。tables_rw / setup_tables_rw / instrumentation_gaps を持つ)
    api-inventory.md            # openapi bundle の全 operation と使用状況
    data-flow.md                # UC × テーブルの読み書き表と、UC → テーブルの図
    dependency-graph.md         # 実態 (依存の向きの検査の JSON。道具は決定の記録が選ぶ) の依存グラフと違反。JSON が無ければ config の
                                # ティア・契約から「決定からの図」を描く (実態か決定かを本文に明記。空にしない)
    index.md                    # 全 UC の as-built 一覧
```

抽出は、集計 `.distillery/runs/<slug>/reports/asbuilt.json` も書く。
中身は slug、attempt、計装なしのティアである。
d2-run が受理時に読む。

抽出の標準出力は 1 行である。
`計装なしのティア: …` は、トレースに現れないティアを指す。
`正常系に部品 (call) が無いティア: …` は、正常系のトレースに部品が無いティアを指す。
文章で書かれた古い要約を引き継いだときは、その件数も標準出力に出る。

0.1.4 以前の `coverage.md` は index.md の「証跡」に統合した (再実行時に古いファイルは消す)。

## index.md の節

| 節 | ラベル | 情報源と書き方 |
|---|---|---|
| (冒頭) 概要 | 要約 | 表 `\| 項目 \| 内容 \| 根拠 \|` (誰が / 何をする / 完了の条件)。要約ブロック名 `概要` |
| 結果 | 抽出 | 表 1 つ: ゲート (全段 pass / 部分実行 (未実行: …) / fail (落ちた段)。警告扱いで通った検査があれば `5 段 pass (警告 1: generate exit 1)` の形で、検査の名前と終了コードを添える。下の「警告扱いで通った検査」)、受入基準の被覆 n/m、シナリオ本数と pass (受入・ブラウザの内訳)、前提の件数と処遇の内訳、未決の課題の件数と種類 (片付いた課題は数えない。下の「未決の課題の決め方」)、**計装の範囲** (トレースに現れたティアとレイヤ。UC の tiers に無いものは「計装なし」) |
| 入口 | 抽出 | 表: API operation (http.in トレース + slice のパス。シナリオが前準備で呼んだ他の UC の操作には `(前準備)` を付ける)、画面 (screens.yaml の `uc_slugs`)、発行 / 購読イベント。続けて「主要な部品」(call トレースの component をティアごとに) |
| どう動くか | 抽出 | 正常系 1 本のシーケンス図 (2xx を返した最も長いシナリオ)、他シナリオとの分岐表 (応答 / 書き込み / 発行)、sequence.md へのリンク。小節「データの流れ」に全シナリオ合算の flowchart (読み = 点線、書き = 太線、ティアごとに subgraph)。図と表の読み方は下の「図と表の決まり」 |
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

## 警告扱いで通った検査

ゲートには、落ちても段を止めない検査がある。
`runGates.js` は、その検査の job を `status: pass` にして、`advisory` に落ちた事実を残す。
抽出は `advisory` のある job をすべて拾い、「結果」のゲートの行と「証跡」に出す。
警告扱いで通った検査があるときは、「すべて pass」と書かない。

| `advisory` の形 | 意味 | 表示 |
|---|---|---|
| `{kind, exit}` | 検査が落ちた。`kind` は `generate` (生成物の鮮度) か `security` (ティアの security) | `<検査の名前> exit <終了コード>`。ティアごとの検査は `<ティア>:<検査の名前>` |
| `{plugin, count, rules, files}` | quality が、依存の脆弱性の指摘だけで落ちた | `<検査の名前> 依存の脆弱性 <件数> 件` |

## UC 自身の操作と前準備の操作

シナリオは、前準備や後の確認のために、他の UC の操作を呼ぶことがある (例: 一覧の UC のシナリオが、取消の操作を呼ぶ)。
抽出は、その操作の中の読み書きと発行を、UC の読み書きと発行に数えない。

| 事柄 | 決まり |
|---|---|
| UC 自身の操作 | `contracts/uc-index.yaml` の、その UC の `operations` |
| 分け方 | 出来事の祖先のうち、いちばん外側の `http.in` (シナリオが呼んだ操作) の `operationId` を見る。UC 自身の操作にあれば UC の分、無ければ前準備の分 |
| UC の分だけを載せるもの | 入口の発行イベント、traceability-index の `operations`・`tables`・`tables_rw`・`messages` と横断の対応 (操作 → 使う UC、表 → 使う UC)、`_system/api-inventory.md` の「使う UC」、`_system/data-flow.md` の表と図、分岐の表の書き込みと発行 |
| 前準備の分の出し方 (入口) | API の操作の名前の後ろに `(前準備)` を付ける |
| 前準備の分の出し方 (分岐の表) | セルの後ろに `(前準備: <表か発行の名前>)` を付ける |
| 前準備の分の出し方 (データの流れ) | 操作の名前の後ろに `(前準備)` を付ける。同じ操作が UC 自身の処理の中 (自身の操作が中で呼ぶ) と前準備の両方に現れるときは、別のノードにする。読み書きと発行は、細い点線 `前準備 Read` / `前準備 Write` / `前準備 Publish` で描く。UC 自身の線とは別の 1 本にする |
| 前準備の分の出し方 (traceability-index) | `setup_operations` と `setup_tables_rw` だけに持つ。`operations` と、操作 → 使う UC の対応には入れない |
| シーケンス図 | 分けない。シナリオが呼んだ順にすべて描く |

操作を特定できない出来事は、UC の分に数える。

| 特定できない場合 | 理由 |
|---|---|
| `http.in` の外で起きた `db.query` と `publish` | API を入口にしない UC (worker など) の処理である。テストの前準備は、計装していない DB を直接触るので、トレースに出ない |
| `operationId` の無い `http.in` の下の出来事 | 契約の slice から操作を引けなかった。前準備と決める根拠が無い |
| uc-index にその UC が無い | UC 自身の操作が分からない。このときは、すべての操作を UC の分に数える |

## 図と表の決まり

| 事柄 | 描き方 |
|---|---|
| 並行の呼び出し | 同じ親の下で並行に動いた呼び出しを、シーケンス図の `par` / `and` / `end` で囲む。`par` と `and` の 1 つが 1 本の枝で、後ろはその枝の最初の呼び出しの名前である。枝の中に並ぶ呼び出しは、順に起きている (長い 1 本の間に順に起きた 2 本は、同じ枝に入る) |
| 並行かどうかの判定 | 後の span の `seq` が、前の span の `seq_end` より小さいとき並行とする。時刻 (`ts`) はミリ秒までなので使わない。`seq_end` の無いトレースは順に描く |
| 戻りの線の名前 | 例外なら `error`、値で返した結果の種類 (`meta.returned`) があればその名前、どちらでもなければ `ok` |
| 失敗した文 | `meta.result` が `error` の `db.query` は、文ごと取り消されている。シーケンス図では名前の後ろに `(失敗)` を付ける。分岐の表・データの流れ・traceability-index の `tables` と `tables_rw` には数えない |
| 60 行を超える図 | 切って残りの行数を注記する。開いたままの `par` は閉じる |
| 前準備で呼んだ他の UC の操作 | 下の「UC 自身の操作と前準備の操作」 |

`ok` は、例外が無かったことだけを示す。
値で返した業務の拒否は例外ではないので、`meta.returned` が無ければ `ok` と描かれる。
`meta.returned` に残るのは、call の戻り値が次の形のときだけである (tracer.ts の `returnLabel`)。

| 戻り値の形 | `meta.returned` |
|---|---|
| `{ ok: false, error: { code } }` | `code` の値 |
| `{ ok: false, error: { kind } }` (`code` が無い) | `kind` の値 |
| `{ ok: false, error: "<文字列>" }` | その文字列 |
| `{ ok: false }` で上のどれでもない | `rejected` |
| `{ ok: true, value: { kind } }` | `kind` の値。`value` に `code` もあれば `kind code` |
| `{ ok: true, value }` で `value` に `kind` が無い | 残さない |
| `{ kind }` | `kind` の値 |
| `{ kind, code }` | `kind code` |
| ほかの形 (配列、fetch の Response、`kind` も `ok` も無い値) | 残さない |

値は 40 字で切る。
`code` と `kind` は、空でない文字列のときだけ読む。
例外で終わった call と、call 以外の span には残さない。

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
  traceability-index の UC エントリは `gates_complete` にこの値を持つ。

## 実行の記録の形 (言語を問わない正本)

実行の記録 (トレース) は、シナリオを実行したときに、どの部品がどの順で何を呼んだかを残したものである。
as-built のシーケンス図・データの流れ・追跡表は、この記録から作る。
この節が、記録の形の正本である。
書き手は言語ごとに作る。別の言語の書き手は、この節だけを読んで作れる。

| 役割 | もの |
|---|---|
| 読み手 | `d2-asbuilt/scripts/traceTree.js` (`parseTraceLines` が入口) |
| 書き手 (TypeScript) | `packages/test-support` の `tracer.ts`。対象のプロセスの中で書く。1 行式 |
| 書き手 (bash) | `d2-common/profiles/bash/trace/d2-trace.bash`。外付けで、対象のコードを変えない。2 行式 |

### ファイルの置き場と名前

| 事柄 | 決まり |
|---|---|
| 置き場 | `.distillery/runs/<uc_slug>/traces/`。テストの土台は、環境変数 `D2_TRACE_DIR` があればそこに書く |
| 単位 | 1 シナリオ = 1 ファイル。1 シナリオの中で動いたすべてのプロセスが、同じファイルに追記する |
| シナリオの ID | `<uc_slug>#<シナリオ名>` |
| ファイル名 | `<ID を ASCII にした接頭辞>-<ID の sha256 の先頭 8 桁>.jsonl` |
| 接頭辞の作り方 | ID の `A-Z a-z 0-9 . _ # -` 以外の並びを `_` 1 つに置き換える。先頭と末尾の `_` を外す。100 字で切る。空なら `scenario` |
| 作り直し | テストの土台が、その実行で初めて書くときにファイルを消す。前回の分に追記すると、図に経路が二重に載る |
| 文字コードと行 | UTF-8。1 行 = 1 つの JSON のオブジェクト。行の終わりは改行 1 つ |
| 追記 | 1 行を 1 回の書き込みで追記する (`O_APPEND`)。複数のプロセスが同時に書いても行が混ざらない長さに収める |

ファイル名から元の ID は復元できない。
読み手は、行の `scenario` を ID として使う。

### 1 行式

span (開始から完了までの 1 つの呼び出し) を、完了したときに 1 行で書く。
ファイルの中の並びは完了順になる。読み手は `seq` で開始順に並べ直す。

| 項目 | 必須 | 型 | 意味 |
|---|---|---|---|
| `seq` | 必須 | 数値 | span の番号。条件は下の「seq の条件」 |
| `seq_end` | span なら必須 | 数値 | 完了した時点の番号。`seq` より大きい。これより小さい `seq` を持つ兄弟の span は、この span が終わる前に始まっている (並行) |
| `parent` | 根でなければ必須 | 数値 | 呼び出し元の span の `seq`。プロセスや通信をまたぐときも、呼び出し元の `seq` を運んで入れる (HTTP は `x-scenario-span` ヘッダ、子プロセスは環境変数) |
| `scenario` | 必須 | 文字列 | シナリオの ID |
| `kind` | 必須 | 文字列 | `call` / `http.in` / `http.out` / `db.query` / `publish` のどれか (下の表) |
| `name` | 必須 | 文字列 | 人が読む名前。`call` は `<component>.<fn>` |
| `ts` | 任意 | 文字列 | 開始の時刻 (ISO 8601)。読み手は順序の判定に使わない |
| `ts_end` | 任意 | 文字列 | 完了の時刻 (ISO 8601) |
| `meta` | 必須 | オブジェクト | `kind` ごとの項目 (下の表)。`meta.tier` はどの `kind` でも必須 |

`seq_end` の無い行は、始まった時点で終わったものとして扱う (瞬間の出来事)。
`seq` の無い旧形式 (0.1.4 以前) は、ファイル順のまま、http.in の直前に並ぶ行をその要求の子として扱う。

### 2 行式

span を、開始したときと完了したときの 2 行に分けて書く。
完了を書けないまま終わる呼び出し (プロセスを終わらせる関数、異常終了) を記録に残すための形である。
`ev` の無い行は 1 行式として読むので、1 つのファイルに両方の式を混ぜてよい。

| 行 | 形 |
|---|---|
| 開始の行 | `{"ev":"b", "seq", "parent"?, "scenario", "kind", "name", "ts"?, "meta": {...}}` |
| 完了の行 | `{"ev":"e", "seq", "seq_end", "ts_end"?, "meta"?: {...}}` |

| 事柄 | 読み手の扱い |
|---|---|
| まとめ方 | 同じ `seq` の開始の行と完了の行を、1 行式の span 1 つにまとめる。完了の行の `meta` は、開始の行の `meta` に重ねる |
| 完了の行に書くもの | `seq_end` と、完了して分かった `meta` (`result`、`returned`、`rc`、`status` など) |
| 完了の行が無い開始 | span として残す。`meta.result` が無ければ `exit` にする。`seq_end` は、自分と、自分の下で起きた span の、いちばん大きい番号 + 1 にする |
| 捨てる行 | 開始の無い完了の行。同じ `seq` の 2 つめの開始の行。`ev` が `b` でも `e` でもない行 |

完了の行が無い開始を、ファイルの最大の番号まで延ばさない。
延ばすと、子プロセスの根のように「完了を書けないが実際は終わっている」span が、後から始まった兄弟と並行に描かれる。

### seq の条件

| 条件 | 内容 |
|---|---|
| 数値 | JSON の整数。2^53 未満 (読み手は JavaScript の数値で読む) |
| 開始順 | 後から始まった span の `seq` が、先に始まった span の `seq` より大きい。別のプロセスの span とも、この順が合う |
| 一意 | 1 つのファイルの中で重ならない。プロセスをまたいでも重ならない |
| 範囲 | 意味を持つのは 1 つのファイルの中だけ。ファイルをまたいで比べない |

| 書き手 | 作り方 |
|---|---|
| TypeScript | プロセスの中の通し番号に、プロセス番号から作った基数を足す。1 シナリオを 1 プロセスで動かす前提 |
| bash | `(マイクロ秒の時刻 mod 2^42) × 1000 + (プロセス番号 mod 1000)`。プロセスの中では必ず増やす。複数のプロセスの開始順が、時刻で合う |

### kind と meta

| kind | 表すもの | meta | 図での使い方 |
|---|---|---|---|
| `call` | 部品 (関数・メソッド) の呼び出し | `{tier, layer?, component, fn, args?, result, returned?, rc?}` | 送信元 → 部品。子か `returned` があれば activate して戻る。戻りの線の名前は `error` / `returned` の値 / `ok` |
| `http.in` | HTTP の要求を受けた | `{method, path, status, operationId?, tier, layer?}` | 送信元 → ティア。operation を抽出 |
| `http.out` | HTTP の要求を出した | `{method, url, status, tier, layer?}` | 直下に http.in があれば 1 本の矢印にまとめる (画面 → API)。無ければ外部ホストとの往復 |
| `db.query` | DB に文を投げた | `{sql, tables:[...], component, tier, layer?, result}` | 部品 → DB。SQL の先頭の語で読み / 書きに分類。`result` が `error` の文は読み書きに数えない |
| `publish` | メッセージを発行した | `{message, channel, component, tier}` | 部品 -) Broker |

| meta の項目 | 意味 |
|---|---|
| `tier` | 部品が属するティアの id (`.distillery/config.yaml` の `tiers[].id`)。**必須**。無い span は、計装の範囲 (どのティアが記録に現れたか) に数えられない |
| `layer` | 部品が属するレイヤ (`presentation` / `usecase` / `domain` / `repository` など)。レイヤを持たない部品には付けない |
| `component` | 図の参加者の名前。クラス・モジュール・ファイルの名前 |
| `fn` | 関数・メソッドの名前。矢印の名前になる |
| `args` | 引数の数 (値は書かない) |
| `result` | `ok` / `error` (例外・失敗) / `exit` (完了を書けずに終わった。読み手が付ける) |
| `returned` | 値で返した結果の種類 (業務の拒否など)。戻りの線の名前になる |
| `rc` | 0 でない終了コード・戻り値 (bash)。真偽の意味の非 0 があるので、`result` は `ok` のまま付ける |

`meta.tier` / `meta.layer` は **部品ごと**に付ける。
1 つのプロセスで複数のティアを動かす実行があるので、プロセスの既定だけに頼らない。

### CLI の入口

HTTP を入口にしない機能 (コマンド) の入口は、`kind: call` で表す。
`http.in` に見立てない (メソッドもパスも無い)。

| 事柄 | 決まり |
|---|---|
| 入口の span | コマンドとして起動されたスクリプト・プログラム自身を、根の `call` として書く。`name` と `meta.fn` はファイル名、`meta.component` は拡張子を外したファイル名 |
| 子プロセス | 起動した先のプロセスも、自分を表す `call` を書く。`parent` は、起動した側のその時点の span |
| 親の受け渡し | 環境変数で渡す (bash の計装は `D2_TRACE_PARENT`)。テストの土台が自分の span の下に入口をつなぐときも、同じ変数に `seq` を入れて起動する |
| 図 | シナリオ実行者 → 入口の部品 → 呼ばれた部品、の順に描かれる。操作 (`operationId`) は持たないので、UC 自身の操作と前準備の操作は分けない |

### bash の外付けの計装

`d2-common/profiles/bash/trace/d2-trace.bash` を、bash の `BASH_ENV` に指定して対象のコマンドを起動する。
bash は、スクリプトを起動するたびにこのファイルを先に読む。対象のコードは 1 行も変えない。
使い方の正本は、そのファイルの冒頭と、組の `profile.json` の `trace` である。

| 環境変数 | 意味 |
|---|---|
| `BASH_ENV` | 計装のファイル (`profile.json` の `trace.env`) |
| `D2_TRACE_FILE` | 書き込む `.jsonl`。無ければ何もしない |
| `D2_TRACE_SCENARIO` | シナリオの ID |
| `D2_TRACE_TIERS` | `<ティアの id>=<フォルダ>` をカンマで並べる (例 `facade=facade,ops=ops`) |
| `D2_TRACE_ROOT` | 相対パスのフォルダの起点。無ければ、最初のプロセスの作業フォルダ |
| `D2_TRACE_SRC` | レイヤのフォルダの親の名前。既定 `src` (`<フォルダ>/src/<layer>/...`) |
| `D2_TRACE_LOAD` | `1` なら、読み込み (`source`) の最中に呼ばれた関数も記録する |

| 記録するもの | 形 |
|---|---|
| ティアのフォルダの下のファイルで定義された関数 | `call`。`component` はファイル名 (拡張子なし)、`layer` は `src` の直下のフォルダ名。戻り値が 0 でなければ `rc` |
| 起動されたスクリプト自身 (プロセスごと) | 根の `call` (`meta.script: true`)。完了の行は書かない |
| `psql` の `-c <sql>` と `-f <file>` | `db.query`。終了コードが 0 でなければ `result: error` |

| 取れないもの・外れる場合 | 理由 |
|---|---|
| bash 5 未満 (macOS の `/bin/bash` は 3.2) | 時刻 (`EPOCHREALTIME`) が無い。計装は何もしない |
| `sh` で動くスクリプト、bash 以外の子プロセス | `BASH_ENV` を読まない |
| 対象が自分で `DEBUG` / `RETURN` の trap を張った後の関数 | 計装の trap が置き換わる (bats のテスト本体の中で直接呼んだ関数など。bats から起動したコマンドは記録される) |
| `exit` で終わった関数、`set -e` で途中終了した関数の完了 | 完了の行を書く機会が無い。読み手が `result: exit` で閉じる |
| 読み込み (`source`) の中から呼ばれた関数 | 初期化の関数が図の雑音になるので、既定で記録しない。入口が本体を `source` し、その中で main を呼ぶ作りは `D2_TRACE_LOAD=1` にする |
| `command psql` や絶対パスで呼んだ psql、標準入力で渡した SQL | 包みは `psql` という名前の関数で、引数の SQL だけを読む |
| 番号と変数以外で返した戻り値 (`return $(...)` など) | `rc` を付けない |
| シンボリックリンクをまたぐパス | ティアのフォルダとファイルのパスを、文字列として比べる |

対象から見える違いは、`$-` の `T`、`trap -p` の `DEBUG` と `RETURN`、`$_`、`__d2_` で始まる変数と関数、`psql` という関数、`D2_TRACE_*` の環境変数である。
標準出力・標準エラー・終了コード・`$?`・`PIPESTATUS`・`BASH_REMATCH` は変えない。
`set -x` の出力には、計装のコマンドが混ざる。

コマンドごとに trap が走るので、外部コマンドを呼ばずに bash の中だけで回るループは遅くなる。
時間の上限を確かめるテストは、計装を付けずに回す。

## 計装の範囲 (トレースに出ない部品は図に出ない)

- UC の `tiers` (use-cases.yaml) のうちトレースに現れないティアを「計装なし」として結果の表と
  traceability-index の `instrumentation_gaps` に出す。d2-run はこれを integrate の不備として扱う
- ティアごとの ADR のレイヤ (arch_test `level: layer` の glob `<tier-dir>/src/<layer>/**`。`<tier-dir>` はティアのフォルダ) と観測レイヤは
  情報として持つ (domain のような純粋関数の層は計装しないのが正常なので、欠けを不備とはしない)

## 決定論の規則

- すべての一覧をコードポイント順にソートする (`localeCompare` は使わない)。`generated_at` だけ最新イベント ts
- traceability-index.json は key をソートした canonical JSON (`canonicalJson.js`)。UC 単位で置換し、
  横断マップ (acceptance / operations / tables) は全 UC から作り直す
