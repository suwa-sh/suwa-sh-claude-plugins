# 振り分け: モード・人に返すとき・前のステップの課題・縦横レビュー

d2-run の各段の手順から呼ぶ規則。`<H>` = `node <skills>/d2-common/scripts/handoff.js`、`<D>` = `node <skills>/d2-common/scripts/decisionLog.js`、`<RS>` = `node <skills>/d2-common/scripts/lib/runState.js`。

## モード

起動の引数 `mode=auto` (既定) / `mode=recommend`。config には置かない (③ で作り直されるため)。④ では run を開いた後に `mode_resolved {mode}` を記録する。

## 人に返すとき

| 場面 | auto | recommend |
|---|---|---|
| 選び方の問い (`choice`) で推奨がある | 推奨で決めて記録 | 推奨で決めて記録 |
| 事実が分からない問い (`unknown_fact`) | 人に返す | 推奨で仮置きして記録 (最後のまとめで「仮置き」) |
| 推奨が無い問い (`recommended: null`) | 人に返す | 進行役が推奨を作って仮置きし記録する (`<D> add ... --by recommended --provisional`。`route` の `make_recommendation`)。最後のまとめに「進行役が推奨を作った (仮置き)」で載る |
| 要求の承認 (①・要求の差分)・人レビュー | **必ず人に返す** | 推奨で承認して記録 |
| 決定・基盤の設定・シナリオ・やり直す UC の確認 | 推奨で承認して記録 (人に返す問いが 1 つでもあれば、その問いと一緒に確認ページを出す) | 同じ |
| レビューの反証で `needs_info` が残った | 人に返す (問いの ID は `page:refute:<場所>:<指摘の番号>`。その段の確認ページに載せる) | 進行役が推奨を作って仮置きし記録する (`--page page:refute:<場所>:<指摘の番号>` に `--provisional`) |
| 上流への課題 (`target_step` が requirements / decide / foundation) | 人に返す (機能を止めて、上流を直すか取り下げるか聞く) | 推奨の直し方で上流の差分へ進み、記録する |
| 戻り道の回数の上限 (`runState.js` が exit 3) | 人に返す | 人に返す |
| 未レビュー (`reviewStep.js` が exit 4) | 「縦・横レビュー」の未レビュー時の手順 | 同じ節に従う |
| 確かめていない観点がやり直し後も残った | 人に返す (「確かめていない観点が残ったとき」) | 同じ |
| ゲートが 2 回落ちた・受理の検査に落ちた (再派遣で直らない) | 人に返す | 機能の中なら `<RS> rewind <run> implementation` (回数に数える。上限で人へ)。上流の段なら落ちた出力を添えて担当を 2 回まで派遣し直す (`<D> add --root . --page page:upstream-retry:<段> --question "落ちたゲートを担当に直させるか" --answer "差し戻す (<n> 回目)" --by rule` で回数を残す)。3 回目も落ちたら戻り道の上限として人に返す |
| プラグインの不具合 (反証の結果・課題の戻し先が `plugin`。決定・基盤の差分の担当が返した `plugin`) | リポの中で回避した (`workaround` がある) なら止めずに報告。回避できないなら人に返す | 同じ: 回避したものは下の「プラグインの不具合」で `kind: plugin`・`workaround: true` の課題にして続ける。回避できないものだけ課題にして人に返す (機能の中ならその機能を止める。ほかの機能は続く) |
| 終わったとき | 完了報告 | 完了報告と、推奨で決めたものの一覧の確認ページ 1 枚 (`<D> list --root . --since <起動の時刻> --format md`) |

`mode=recommend` で人に返すのは、戻り道の上限、リポの中で回避できないプラグインの不具合、表の確かめていない観点がやり直し後も残った場合である (要求の承認と人レビューは推奨で承認する)。加えて、PR の取り込みで基盤の一括チェックが担当に直せない原因で落ちたときも人に返す (stage-foundation.md「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」)。それ以外の止まりは不具合として報告する。
上流への課題のうち、決定の差分が機械で作る実行設定の差の課題は、auto でも人に聞かない (「決定の差分」の「実行設定の差」)。
上流への課題は、1 回の確認ページにまとめて聞く。同じ段で受理する担当 (並列のティア、基盤の 3 つの派遣) の引き継ぎファイルをすべて処理してから、課題ごとの問い (`page:upstream:<課題>`) を、その段の確認ページ 1 枚に並べる。課題を 1 件見つけるたびに確認ページを出さない。上流の差分の途中で担当が返した次の段への課題も、その差分の確認ページに一緒に載せる。
上流の直しのレビューで記憶に置いた指摘 (「縦・横レビュー」の「記憶に置く指摘」) は、問いにしない。記憶に置いた件数と題名だけを、その段の確認ページに載せる。
人に返すときは human-html-review の確認ページを出して止まる。確認ページには、人に返す問いをすべて載せ、選択肢ごとに影響を、問いごとに推奨 (初期選択) を書く。
**推奨の無い確認ページを作らない** (推奨が決まらない問いだけは「推奨なし (理由)」と書く)。人が答えたら `--by human` で記録する。

### 確認ページの置き場と、止まった後の再開

確認ページは、どの段でも `.distillery/logs/reviews/` に置く (git 管理外)。
名前は、上流の段が `<段>-<ts>.html`、機能の中が `<slug>-<段>-<ts>.html` である (`<ts>` は `date -u +%Y%m%dT%H%M%SZ`)。
human-html-review には、このパスを出力先として渡す。
確認ページは、進行役が自分で作る (進行役が human-html-review を呼ぶ)。派遣表に無い担当を立てて任せない (確認ページに載せる問い・推奨・受理の結果を持っているのは進行役である)。
ほかの場所 (`tmp/` など) に置かない。追跡される場所に置くと、次の段の `git add -A` で commit に混ざる。

人に返して止まるとき:

機能の中で止まる前に、`<run>/` の追跡済みの記録への正規の追記 (決定・イベントなど) と、進行役が作った run の外の記憶の更新を確定する。進行役が今回書いた差分を確かめ、そのファイルを `git add -A -- <記録のパス>` と `git commit --only -m "impl(<slug>): records" -m "<attribution 行>" -- <同じパス>` で名指しする。未承認の成果物は作業ツリーに置く。追記と既存部分の書き換えは再開判定で区別できないため、追跡済みの run の記録に変更があると再開を止める (startup.md「再開のときの例外」)。

| 順 | すること |
|---|---|
| 1 | 確認ページを置き場に作る |
| 2 | `<D> page-open --root . [--run <run>] --stage <段> --file <確認ページ> --ask <問いの ID> [--ask <問いの ID> ...]` で、答え待ちを控える。確認ページに載せた、人に返す問いの ID をすべて並べる (機能の中は `--run` も付ける。置き場が違うと exit 1)。下の例外を除き、人に返す問いが 1 つでもあって止まるときは、その段の承認の問い (`page:<段>:approve`) も人に返す問いに入れる (同じ確認ページの問いは、まとめて答えを待つ。承認だけを先に推奨で決めて記録しない: 人の答えで、承認する中身が変わりうる)。引き継ぎファイルの問いは、`route` の `to_human[].log_id` (`handoff:<その引き継ぎファイルの step>:<問いの id>`) をそのまま渡し、そのファイルを `--handoff <引き継ぎファイル>` で添える (問いを載せたファイルの数だけ並べる)。記録が作らない ID (段の名前を読み替えた ID など) は exit 1 で、控えを作らない |
| 3 | 待ちの予約を消す (下の「止まる前に」) |
| 4 | 確認ページの URL とパスを報告して止まる |

承認の問いを載せない例外は、レビュー方法だけを聞くページ (「別系統のレビューを回せないとき」)、未確認の観点をどう確かめるかだけを聞くページ (「確かめていない観点が残ったとき」)、基盤の PR の一括チェックが落ちたときのページ (stage-foundation.md「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」)、基盤の段の中で、回避できないプラグインの不具合で止まるページ (「プラグインの不具合」の 3)。

#### 止まる前に

人に返して止まるとき・止まって報告するとき・完了報告を書くときは、その前に、待ちの予約をすべて取り消す。
待ちの予約とは、担当やレビューの完了を待つために置いた、時刻で起こす予約と、バックグラウンドで動かしたままの待ちのコマンドである。
残したまま報告を書くと、対話なしの実行では、予約の時刻までプロセスが終わらない。

次の起動では、自動選択が、止まった段をもう一度返す。

| 止まった段 | 自動選択が返すもの |
|---|---|
| 要求・決定 (commit の前) | `requirements` / `decide` に `uncommitted: true` が付く |
| 基盤 | `foundation` |
| 機能の中 | `continue-feature` |
| 上流の差分 | `continue-upstream` |

控えがある間、自動選択は、控えが指す段をほかの判定より先に返す (控えは、開いたときの branch を持つ)。
基盤の実行設定が先に main に入っていても上流の課題へ進まず、上流の差分の branch に commit がまだ無くても片付け (`cleanup`) を返さない。
上流で止めた機能が出した確認ページ (上流への課題をどうするか) は、今までどおり `switch-main` から上流の差分へ進む。

答え待ちの控えがあれば、どの action にも `pending_page` (段・確認ページ・問いの ID) が付く。
`pending_page` があるときは、その段の担当を派遣し直さない (成果物は作業ツリーに残っている)。次の順に進める。

シナリオの承認の答えを受け取ったときは、答えを記録する前に [シナリオの承認前の照合](stage-uc.md#シナリオの承認前の照合) を行う。確認ページのファイルだけを開き直すときは、元の内容の控えを新しいページのパスに引き継ぐ。控えが無いか中身が変わったときは、同じ照合の手順に従って答えを取り直す。

| 順 | すること |
|---|---|
| 1 | 起動の指示か人の発言から、`pending_page.asks` の問いごとの答えを読む。答えが届いていない問いがあれば、確認ページのパスを示し直して止まる (確認ページを作り直さない) |
| 2 | 答えを、問いごとに `<D> add (--run <run> \| --root .) ... --by human` で記録する (推奨と同じ答えでも `human`)。書く場所は 1 つ: `pending_page.run` があればその機能の記録 (`--run <pending_page.run>`)、無ければルートの記録 (`--root .`)。`pending_page.answers_to` が、その記録のパスである |
| 3 | `<D> page-close --root . --co-author "<attribution の値>"` で控えを閉じる (記録の足りない問いがあれば exit 1。別の場所に書いた答えは数えない)。上流で止めた機能の確認ページなら、答えを書いた機能の記録を feature に commit する (結果の `committed`。件名 `impl(<slug>): answers`)。作業ツリーが clean に戻るので、自動選択が返す `switch-main` でそのまま切り替えられる |
| 4 | レビュー方法だけを聞いたときは「別系統のレビューを回せないとき」から続ける。未確認の観点について聞いたときは「確かめていない観点が残ったとき」に従い、同じラウンドのレビューへ戻る。それ以外は、答えに従って、その段の手順の、確認ページの次から続ける。承認なら commit へ進む。直す点があるか、推奨と違う答えで成果物の直しが要るなら、その段の担当を、直す点を添えて派遣し直す |
| 5 | commit の後、自動選択をもう一度呼ぶ |

一括チェックの対応方針を聞いたときの再開も、stage-foundation.md「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」に従う。

`pending_page` が無いのに `uncommitted: true` が返ったとき (commit の前に起動が切れた) は、その段を手順の最初からやり直す (担当の派遣は再実行して安全)。

### 確認ページの問いの ID と推奨

| 問い | ID | 推奨 |
|---|---|---|
| この要求で進めてよいか (①・要求の差分) | `page:requirements:approve` | 承認。ただし、最後のラウンドの要求のレビューの指摘に、担当が直しても反証してもいないもの (引き継ぎファイルの `refutations` が `needs_info` のものと、`refutations` に無いもの。反証の対象から外した指摘 = 記憶に置いたもの (結果の `postponed`)・決め済みのもの・課題やプラグインへ振り替え済みのものは数えない) が残るなら「直す点」(その指摘を、直す点として確認ページに載せる)。指摘がすべて `accepted` (直し済み) か `refuted` (反証済み) なら、レビューの判定に FAIL があっても承認 (判定は、直す前の成果物へのものである。伝える直す点が無いのに「直す点」を推奨にしない) |
| この決定で進めてよいか | `page:decide:approve` | 承認 |
| この実行設定で基盤を確定してよいか | `page:foundation:approve` | 承認 |
| この振る舞いで合っているか (シナリオ) | `page:scenario:approve` | 承認 |
| やり直す / 後で (UC ごと。要求の差分で受入基準が増えたか変わった UC) | `page:reopen:<slug>` | やり直す |
| 残った作業ごとに対応する / 無視 (要求の差分) | `page:requirements-diff:<項目>` | 対応する (候補が 1 つに決まらない前提は推奨なし) |
| 回答必須の前提ごとに 承認 / 実装を直す / 要求を直す | `page:review:assumption:<tier>:<A-id>` | 検証役の verdict が `contradicts` でなければ承認、`contradicts` なら実装を直す |
| この実装で進めてよいか (人レビュー) | `page:review:approve` | 進める (回答必須の前提に「実装を直す」が無いとき) |
| 上流への課題をどうするか (記憶に置いた指摘を戻したものは聞かない: `FB take-postponed` が規則で「直す」と記録する) | `page:upstream:<課題>` | 上流を直す (担当の推奨の直し方で) |
| レビューの反証が決められなかった指摘 (`needs_info`) をどうするか | `page:refute:<場所>:<指摘の番号>` (`<場所>` はレビューの場所の名前: `requirements`・`decide`・`foundation`・`scenario`・`contract`・`implementation`・`asbuilt`。`<指摘の番号>` は `round<k>.md` の「指摘 N」の N) | 担当が `reason` に書いた案 (案が無ければ「推奨なし (理由)」) |
| 戻り道の上限を超えた | `page:limit:<slug>` | 止めて見直す (続けるなら `--override-limit`) |
| 回避していないプラグイン宛の課題をどうするか | `page:plugin:<課題>` | プラグインを直してから続ける |
| 残った記憶に置いた指摘をどうするか (機能がもう無いとき) | `page:postponed:left` | 1 回の上流の差分でまとめて直す |
| レビューを回せない | `page:review-unavailable:<場所>` | 同じモデルで代わりにレビューする |
| 確かめていない観点がやり直し後も残った | `page:review-unchecked:<場所>` | 追加の材料で確認する |
| 失敗したレビューを回し直すか (規則で 1 回だけ回し直す。人に聞かない) | `page:review-retry:<場所>` | 回し直す (1 回だけ) |
| 課題が求めた共通の契約の要素の変更で、既存の機能の契約が変わる (基盤の差分。規則で受け入れる。人に聞かない) | `page:contract-shared-change:<課題>` | 受け入れる |
| 途中で止まった還流 (0.1.x) | `page:migration:abandon` | 捨てる (課題ファイルは残る) |

答えは問いごとに `<D> add (--run <run> | --root .) --page <ID> --question "<問い>" --answer "<答え>" --by recommended|human [--recommended "<推奨>"]` で記録する。

## 引き継ぎファイルの処理 (担当を受理するたびに)

1. 担当の報告の本文を `.distillery/logs/report-<段>[-<tier>]-<ts>.md` に保存し、`<H> validate <handoff> --report <そのファイル>` が exit 0 (無い・不合格なら受理しない。再派遣。報告の「決めたこと」が `D<n>` で引き継ぎファイルの `decisions` と 1 対 1 か、ID の無い判断が無いかも見る。決めたことが無い報告は、見出しの下が「なし」の 1 行)。検証役は `<H> route <findings> --findings --mode <mode>`
2. `<H> route <handoff> --mode <mode>`:
   - `decide[]` と引き継ぎファイルの `decisions[]` (担当が自分で決めたこと) は、`<D> add-handoff (--run <run> | --root .) --handoff <handoff> --mode <mode>` の 1 回でまとめて記録する (機能の中は `--run`、上流の段は `--root .`。検証役は `--handoff <findings> --findings`。`unknown_fact` は自動で仮置きになる。回し直しても重ねない)。
     記録の ID は、問いが `handoff:<段>:<問いの id>`、決めたことが `<run>:<引き継ぎファイルの名前>:D<n>` (同じ `D<n>` が一覧まで残る)。結果の `to_human` / `make_recommendation` / `issues` / `needs_info` / `plugin_findings` は `route` と同じ
   - `to_human[]`: 人に返す問いとして、この段の確認ページに載せる (記録と控えに使う問いの ID は `log_id`。自分で組み立てない) (確認ページの無い段なら、この問いだけの確認ページを出して止まる)。recommend では出ない (推奨の無い問いは `make_recommendation[]` に、事実の問いは仮置きで `decide[]` に入る)
   - `make_recommendation[]` (recommend だけ): 問いの選択肢から推奨を 1 つ選び、理由を添えて `<D> add ... --handoff <handoff> --ask <id> --answer "<選んだ案>" --by recommended --provisional`
   - `issues`: 下の「前のステップの課題」(`issues.plugin` (回避できない) と `issues.plugin_noted` (担当がリポの中で回避した) は「プラグインの不具合」)。
     `issues.upstream_noted` (前の段への課題のうち、担当が `blocking: false` と書いたもの) は止めない: 下の「記憶に置く指摘」
   - `needs_info[]`: auto は人に返す。recommend は進行役が推奨を作って仮置きする (上の表)
   - `plugin_findings[]`: 「プラグインの不具合」
3. 記録の置き場: 機能の中は `<run>/handoff/`・`<run>/decisions.jsonl` (feature の commit に入る)。上流の段は `.distillery/handoff/`・`.distillery/decisions.jsonl` (その段の commit に `git add` で入れる)。
   feature の branch の上では、ルートの記録 (`--root .`) に書かない (`<D> add` と `<D> add-handoff` が exit 1 で拒む。機能を上流で止めた後の答えも、その機能の記録に書く)。
   確認ページも、feature の上では `--run` を付けて控える (付けないと `page-open` が exit 1)

## 前のステップの課題

1. 起票は引き継ぎファイルからだけ (担当は課題のファイルを直接書かない): `<H> file-drafts <handoff> --run <run>` (機能の中。`<run>/issues/` の下書き)、検証役は `<H> file-drafts <findings> --findings --run <run>`、上流の段は `<H> file-drafts <handoff> --root .` (`docs/feedback/` に直接。機能の中を戻し先にする課題には担当が `uc` を書く。無ければ exit 1 で、担当に差し戻す)。
   戻し先と題名が同じ既存の下書き・その場で直した下書き・課題ファイルがあれば書かない (結果の `duplicates`)。
   上流の差分のレビュー・反証から課題を作るときは `--chain-from <直している課題ファイル>` を付ける (連鎖の深さ `chain_depth` を数える。3 を超えた連鎖は自動選択が `limit-chain` で人に返す)。
   前の段 (要求・決定・基盤) への課題のうち、担当が `blocking: false` と書いたものは、同じコマンドが課題の置き場ではなく記憶の置き場 `.agents/memory/upstream-notes/` に書く (結果の `notes`)。機能も上流の差分も止めず、人にも聞かない (下の「記憶に置く指摘」)
2. 戻し先で振り分ける:

| 戻し先 | 機能の作業中 | main マージ済みの機能について |
|---|---|---|
| scenario / contract / implementation | **その場で巻き戻す**: `<RS> rewind <run> <戻し先> --issue <下書き> [--issue <下書き> ...] --reason "<題名>"` (同じ戻し先の下書きはまとめて渡す)。implementation は attempt を上げて tier から。contract・scenario も、tier を終えた後なら attempt が上がる (stage-uc.md「attempt を上げるとき」)。次の段からやり直す。戻し先がまだ done でない段なら巻き戻さずに `deferred: true` を返す (回数に数えない): その段の派遣文に下書き (`consumed_all`) の絶対パスを添える | 課題ファイルのまま残す。次の起動の自動選択が `reopen_targets` で開き直す |
| requirements / decide / foundation | **機能を止める**: 下書きを「上流で止めるとき」の手順で課題ファイルにして main に入れ、`blocked_on_upstream {issues}` を記録して feature に commit する (feature は消さない。上流の差分の後に写し直す) | 課題ファイルのまま。自動選択が上流の差分を選ぶ |

- 契約ゲート・結合・検証・人レビューの「実装を直す」も、同じ `rewind <run> implementation` で戻す (回数を数えるため)
- **巻き戻しの commit**: 巻き戻したら (`rewind` の直後に)、その時点の feature の変更をすべて commit する: `node <skills>/d2-common/scripts/implPaths.js add --slug <slug>` (実装のフォルダと docs と機能の実行状態を `git add -A` する。ティアのフォルダは実行設定から引く) → `impl(<slug>): rewind to <戻し先>`。`.qlty/qlty.toml` が変わっていれば それも入れる。
  実装の途中のコードも入れる (戻った段の担当が、今のコードの続きから直す)。commit の後に起動シーケンス 5 の clean 判定の対象が空であることを確かめる
- 巻き戻しも開き直しも写し直しも 3 回まで。超えたら `runState.js` / `resumeAfterUpstream.js` が exit 3 を返すので、人に返す (`page:limit:<slug>`)。人が続けると答えたら `--override-limit` を付けて回し直す。この答えは、人に返したその 1 回にだけ効く (次にまた上限を超えたら、同じ原因の続きでも、もう一度人に返す)

### 上流で止めるとき (要求・決定・基盤への課題)

今の feature を main に入れずに、課題だけを main に入れる。`<root>` = リポのルートの絶対パス、`<wt>` = `<root>/.distillery/worktrees/<slug>/<issue>`、`<issue>` = 課題ファイルにしていない下書きの 1 件目の名前:

0. 止める前に、反証して直すを派遣していないレビューの結果 (`<run>/reviews/<場所>[-<tier>]/<n>/round<k>.md` で、引き継ぎファイルの `refutations` が無いもの) を `<H> file-drafts <round<k>.md> --review --target <場所の段> --run <run>` で下書きにする (場所 → 段: scenario → scenario、contract → contract、implementation-<tier>・asbuilt → implementation)。指摘が止めた機能と一緒に消えないように

1. `git worktree add .distillery/worktrees/<slug>/<issue> -b feedback-req/<slug>/<issue> main`
2. `node <skills>/d2-common/scripts/feedbackBatch.js file-issues <root>/.distillery/runs/<slug> --cwd <wt>` (**run は feature の作業ツリー上の絶対パス**。下書きはすべて課題ファイルになり、`feedback_filed` は feature の run に記録される)
3. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd <wt>`
4. `git -C <wt> add -A -- docs` → `git -C <wt> commit -m "impl(<slug>): issues to feedback" -m "<attribution 行>"`
5. feature のまま `git fetch . feedback-req/<slug>/<issue>:main` で main を ff する
6. `git worktree remove <wt>` → `git merge-base --is-ancestor feedback-req/<slug>/<issue> main` が exit 0 なら `git branch -D feedback-req/<slug>/<issue>`
7. remote `origin` があれば `git push origin main` → `git push origin 'refs/distillery2/*:refs/distillery2/*'` (拒否されたら止まって報告する。force push はしない)
   `delivery: pr` のときは、5 と 7 の代わりに、その branch を PR で取り込む ([pr-delivery.md](pr-delivery.md)「上流の直し・基盤・課題だけの取り込み」。main へ直接 push しない。取り込んでから 6 へ)
8. `<RS> event <run> blocked_on_upstream --data-file <json>` (`{"issues": [{"id": "<課題ファイルの名前 (.md を除く)>", "target": "<戻し先>", "resume_from": "<課題の resume_from。無ければ書かない>"}]}`。2 で課題ファイルにした上流の課題ごとに 1 件)
9. feature の**変更をすべて** commit する: `node <skills>/d2-common/scripts/implPaths.js add --slug <slug>` → `impl(<slug>): <段> (blocked)`。commit の後に起動シーケンス 5 の clean 判定の対象が空であることを確かめる (実装の途中のコードも残す。写し直しで新しい main の上へ運ぶ)
10. 自動選択をもう一度呼んで続ける (上流の差分が選ばれ、直した後に写し直して同じ機能へ戻る)

上流で止めると、同じ run の機能の中の課題 (戻し先が scenario / contract / implementation の下書き) も課題ファイルになる (失わないため)。上流の直しの担当が返した、まだ main に入っていない UC への機能の中の課題 (「決定の差分」の 2) も同じである。これは `FB scan` の `carried` に出る (`[{uc, from, issues, items}]`。`items` は `[{issue, target_step, resume_from}]`): その UC を写し直した後 (と、課題だけが残った UC を新しく始めるとき)、その UC の `items` をそのまま `issues` に入れた JSON (`{"issues": [{"issue": "<課題ファイルの名前>", "target_step": "<戻し先>", "resume_from": <段か null>}]}`) をファイルに書き、`<RS> event <run> carried_issues --data-file <json>` で記録する (課題の名前だけの配列は、形の検査で拒まれる。実装の記録と main マージが `issues[].issue` を読む)。続けて、`items` の課題ごとの戻し先 (`target_step`) の段の派遣文に課題ファイルの絶対パスを添える (戻し先が違う課題を 1 つの段にまとめて渡さない)。その UC の main マージで消す (下の「課題の消し方」)。

### プラグインの不具合 (どの段でも)

直す場所がリポの中ではなく distillery2 の側だと分かったとき (反証の結果・担当の課題の戻し先が `plugin`、決定の差分の `reason_kind: plugin`):

先に、リポの中で回避できるかを見る (0.3.0。止めずに先へ進め、課題はプラグインへの報告として残す)。回避は、その課題を見つけた段の書き込み範囲の中で、担当がする
(例: 生成された雛形の書き直し・設定の追加。プラグインの生成器や手順書は直さない)。担当が回避したら引き継ぎファイルの課題に `workaround` (回避の仕方) を書く (`route` の `issues.plugin_noted`)。

1. 課題ファイルが既にあれば、理由をファイルに書いて `FB reclassify <issue> --reason-file <ファイル> [--workaround-file <回避の仕方のファイル>] --co-author "<attribution の値>"` (`kind: plugin` に書き換えて今の branch に commit。回避したら `workaround: true` が付く)。下書きなら `file-drafts` が `kind: plugin` (回避したら `workaround: true`) で書く
2. **回避した (`workaround` がある)**: 止めない。機能の中なら下書きのまま続け、main マージで課題ファイルにする (squash に入る)。上流の段なら課題ファイルをその段の commit に入れて続ける。終わったときの完了報告に「回避して続けたプラグインの不具合」として載せる
3. **回避できない**: 機能の中なら、その機能を「上流で止めるとき」の手順で止める (`blocked_on_upstream` の課題は `{"id": "<課題>", "target": "plugin"}`)。回避済みでない課題ファイルが main に残る間は写し直さない。
   基盤の段の中 (基盤の commit の前) なら、成果も課題ファイルも commit せずに作業ツリーに残し、承認の問いを載せずに止まる (次の起動は、残った成果から基盤を続ける)。
   人に返す (`page:plugin:<課題>`。推奨: プラグインを直してから課題ファイルを消す (commit 済みのファイルは、そのファイルを追跡している branch で `git rm` して commit。まだ commit していないファイルは `rm`))
4. **進行役が自分で回避したとき** (担当ではなく進行役が、手順書に無い扱いやスクリプトの不足を自分で埋めた): 続ける前に `<D> add (--run <run> | --root .) --page page:workaround:<短い名前> --question "<詰まったこと>" --answer "<回避の仕方>" --by rule` で記録し、完了報告の「手順書に無い回避」に載せる (担当の回避は引き継ぎファイルの `workaround` に残るが、進行役の回避は記録しないと消える)
5. `kind: plugin` の課題は自動選択のきっかけにしない。止まるかどうかは `FB scan` の `plugin_blocking` (回避していないもの) だけで決める (`plugin` は回避したものも含む一覧)
6. **回避していない課題が main に残るとき** (自動選択が `plugin-blocked` を返す。`issues` が課題の一覧): 新しい機能も開き直しも始めず、人に返す (`page:plugin:<課題>`。課題ごとに 1 問)。進行中の機能と上流の差分は、自動選択が先に選ぶので止まらない。選択肢と、答えの後にすること:

   | 答え | すること |
   |---|---|
   | プラグインを直してから続ける (推奨) | 止まって報告する。人が distillery2 を直して課題ファイルを消す (commit 済みのファイルは、そのファイルを追跡している branch で `git rm` して commit。まだ commit していないファイルは `rm`)後の起動で続く |
   | リポの中で回避したので続ける | 回避の仕方をファイル (`.distillery/logs/` の下) に書き、`FB workaround <課題> --workaround-file <ファイル> --co-author "<attribution の値>"` で回避済みに変える (`workaround: true` を付けて今の branch に commit する。`delivery: pr` のときは pr-delivery.md「main の上で作る commit」の branch で回す)。自動選択をもう一度呼ぶ。その課題で止めた機能は、写し直し待ちになって続く |
   | 回避せずに、ほかの機能を進める | 止まって報告する。人が `uc=<slug>` の名指しで起動した機能だけを進める (名指しは `plugin-blocked` を返さない) |

   進行役が自分でリポの中の回避をした後 (4) も、課題ファイルがあれば同じ `FB workaround` で回避済みに変える。変えないと、次の起動の自動選択が `plugin-blocked` で止まる

### 課題の消し方

- 機能の中の巻き戻し: 下書きは `issues/consumed/` へ移る (課題ファイルにならない)
- 開き直し: きっかけの課題は `reopened.json` の `issues` に残る。その機能の main マージ 1 の 3 で `git rm` し、squash の 1 commit に入れる (trailer `Feedback-Consumed:`)
- 持ち越した課題 (`carried_issues`): その機能の main マージ 1 の 3 で同じく `git rm` する
- 上流の差分: 反映した課題と取り下げた課題を `git rm` して、その差分の commit に入れる (`Feedback-Consumed:` / `Feedback-Dismissed:`)

## 上流の差分

自動選択が `FB scan` の `upstream` で選ぶ (要求 → 決定 → 基盤の順に 1 つ)。要求は stage-requirements.md の「要求の差分」。決定と基盤は下。どれも次の「上流の差分の branch」で行う。

### 上流の差分の branch (要求・決定・基盤で共通)

main を途中の状態にしない。差分は一時の branch で行い、確定してから main を進める。

1. **始め**: clean な main で、remote `origin` があれば `git fetch origin` して `git merge --ff-only origin/main` (分岐していたら止まって報告する)。`git switch -c upstream/<1 件目の課題の名前> main` (課題が 0 件で既存の持ち越しだけなら `upstream/carry-over`)
2. **段ごとの commit**: この branch に入れる (段ごとの commit は squash しない。basis が commit の ID を使う)。
   commit のたびに `git status --porcelain --untracked-files=all` を見る。起動シーケンス 5 の clean 判定の対象 (`implPaths.js dirty` の `targets`) が残っていれば、その差分の write-set の中なら追加の commit に入れ (`--amend` はしない)、外なら止まって報告する
   その差分の最後の commit より前は、次のファイルを残った変更として扱わない。「共通の変更への追随」で最後まで残すファイルと、stage-foundation.md「契約・画面を直した後の手順」で最後まで残す基盤の担当の未確定ファイル (ステージ済みを含む)
3. **確定**: `git switch main` → `git merge --ff-only upstream/<名前>` → `git branch -d upstream/<名前>` → remote `origin` があれば `git push origin main` と `git push origin 'refs/distillery2/*:refs/distillery2/*'`。ff できなければ (人が main に commit した) 止まって報告する。
   `delivery: pr` のときは、main を手元で早送りせず、この branch を PR で取り込む (pr-delivery.md「上流の直し・基盤・課題だけの取り込み」。CI が通ってから merge commit で取り込み、段ごとの commit の ID は変わらない。取り込む前に main が進んでいたら、同じ文書の「main が進んだとき」)
4. **途中で止まったとき** (人に返した・落ちた・起動が切れた): 自動選択が `continue-upstream` を返す。その branch に切り替え、同じ差分を最初の手順から回し直す (どの派遣も再実行して安全で、済んだ commit は残る。確認ページの答えが `.distillery/decisions.jsonl` にあれば、その答えで進める)。
   ただし、人に返して止まった後 (自動選択の結果に `pending_page` がある) は、最初から回し直さない。「確認ページの置き場と、止まった後の再開」のとおり、担当を派遣し直さずに答えを記録して、確認ページの次の手順から続ける
5. 確定の後は自動選択をもう一度呼ぶ (写し直し待ちの機能が先に選ばれる)

### 決定の差分 (`upstream.decide`)

1. 前提: 進行中の UC が無い。「上流の差分の branch」の 1 で branch を切る
2. 課題ごとに sub `d2-decide mode=feedback issue=<docs/feedback/<issue>.md> result=<.distillery/logs/decide-<issue>.result.json>` (派遣表「② 決定の差分 (ADR)」。ADR を 1 本足す。非機能グレード表の根拠だけの訂正 (レベルを変えない) なら ADR は足さず表だけを直す。結果ファイルは派遣の前に消す)。受理: 結果が `applied`、`validateAdr.js docs/adr` が exit 0 (非機能グレード表を直したら `validateNfrGrade.js docs/nfr/nfr-grade.yaml` も exit 0)、write-set の外が変わっていない、`node <skills>/d2-decide/scripts/checkAdrDiff.js docs/adr --base <1 で branch を切ったときの main の commit>` が exit 0 (この直しで足した ADR が、同じ直しの中で置き換えられていない。exit 1 なら、出た ADR を添えて担当に差し戻し、置き換えた側に中身を寄せさせる)、`node <skills>/d2-decide/scripts/checkAdrDiff.js --result <結果ファイル> --handoff <その担当の引き継ぎファイル>` が exit 0 (結果ファイルの `foundation_work` と引き継ぎファイルの止める基盤への課題 (`blocking: true`) が、どちらから照合しても漏れなく対応する。exit 1 なら、`errors` を添えて担当に差し戻す。実行設定に出ない基盤の作業は、下の「実行設定の差」では見つからない)。
   派遣文には `直しを始める前の commit: <1 で branch を切ったときの main の commit>` を添える (担当が、終える前に同じ検査を回す)。
   担当が引き継ぎファイルで返した機能の中への課題 (戻し先が scenario / contract / implementation で、`uc` を持つ。決定に合わせて機能のシナリオ・契約・実装を直す必要があるもの) は、人に聞かずに `<H> file-drafts <引き継ぎファイル> --root . --chain-from <直している課題ファイル>` で課題ファイルにする (5 の 2 の commit に入る。承認した決定の機械的な帰結なので、`page:upstream:<課題>` を出さない)。
   その後の扱いは `uc` で決まる: main マージ済みの UC への課題は、次の自動選択がその UC を開き直す (`reopen`)。まだ main に入っていない UC (この課題で上流に止めている機能) への課題は `FB scan` の `carried` に出て、その機能を写し直した後に `carried_issues` を記録して戻し先の段の派遣文に添える (「上流で止めるとき」の末尾の段落)。
   2 件目からの派遣文には、`この直しで足した決定の記録: <前の課題の結果ファイルの targets のうち足した ADR>` を添える (同じ決定への変更を、その ADR に書き足させる。1 本しか持てない決定に課題が重なっても、置き換えが連ならない)。
   結果が `blocked` なら: `reason_kind: plugin` は「プラグインの不具合」(理由をファイルに書いて `FB reclassify <issue> --reason-file <ファイル> --co-author "<attribution の値>"` でプラグインへ持ち帰る課題にする)。`reason_kind: scope` は auto なら人に返し (推奨: 戻し先を基盤にする)、recommend なら推奨どおり課題の `target_step` を `foundation` に書き換え (`kind` も合わせる) て `<D> add --root . --page page:upstream:<課題> --question "決定では直せない課題の戻し先をどうするか" --answer "戻し先を基盤にする" --by recommended` で記録し、基盤の差分で直す
3. 索引・開発ルール・アーキテストを作り直す (1 コマンドずつ): `node <skills>/d2-decide/scripts/genAdrIndex.js docs/adr docs/adr/index.md requirements=docs/requirements`、`node <skills>/d2-foundation/scripts/genRules.js --adr docs/adr --out docs/rules --cwd .`、`node <skills>/d2-foundation/scripts/genArchTests.js --adr docs/adr --out .dependency-cruiser.cjs --cwd .`。続けて `runGates.js --uc d2-feedback --only static` が通り、`contracts/` があれば `node <skills>/d2-contract/scripts/validateUcIndex.js contracts` が exit 0 (落ちた対象が、取り込み済みの機能のテストか、そのテストが確かめるコードなら、先に下の「共通の変更への追随」。ほかは「人に返すとき」の表のゲートの再失敗の行に従う: auto は人に返し、recommend は担当を 2 回まで派遣し直して 3 回目で人に返す)
4. 決定のレビュー (下の「縦・横レビュー」の `decide`。上流の直しのレビューなので `--diff-base main` を付け、結果の `postponed` の指摘は記憶に置く (「記憶に置く指摘」)。残りの指摘のうち戻し先が decide のものは、次の決定の差分にせず、この差分の「反証して直す」で扱う。戻し先が foundation の指摘のうち、担当の反証の理由が「直さないと、この決定の直しを確定できない」と書いたものだけを、課題ファイルにして main に戻さず、5 の 2 つの commit の後に**同じ branch のまま**下の「基盤の差分」の 2〜4 で直してから確定する (ほかは `--non-blocking` で記憶に置き、この branch では直さない: 「記憶に置く指摘」。5 の 3。課題ファイルは `--chain-from` を付けてこの branch に書き、基盤の差分の 4 で消す。連鎖の上限は同じ。0.3.0: 指摘が次の上流の差分を生み続けて往復が長くなった)。決定の差分の反証して直すは、sub `d2-decide mode=feedback issue=<指摘された決定の記録を足した課題ファイル。どの課題のものでもなければ、この差分の 1 件目の課題> result=<その課題の結果ファイル>` で派遣する (結果ファイルは派遣の前に消す。派遣文に `round<k>.md` の絶対パスと「この直しで足した決定の記録」の全件を添える。受理は 2 と同じで、引き継ぎファイルの `refutations` が全件あることを足す)。
   下の 2 つは、止める課題 (`route` の `issues.upstream`。担当が `blocking: true` と書いたもの) だけに当てる。止める課題の判定は handoff.md「止める課題と、記憶に置く指摘」に従う。担当が `blocking: false` と書いた残りの要求・基盤への課題 (`issues.upstream_noted`) は、`<H> file-drafts` が記憶に置き、確認ページの問いにも、この branch の直しにもしない。
   戻し先が requirements の指摘と、担当が引き継ぎファイルで返した要求への課題は、この branch では直さない (要求の直しは人の承認が要り、要求の差分の手順で行う): 課題ファイルを `--chain-from` を付けてこの branch に書き (5 の 2 の commit に入る)、次の確認ページに「要求も直すか」の問い (`page:upstream:<課題>`) として一緒に載せる。この差分を main へ確定した後、自動選択が要求の差分 (`requirements-diff`) を選ぶ (そこで改めて `page:upstream:<課題>` を聞かない。要求の差分の確認ページは承認だけを聞く)。
   担当が引き継ぎファイルで返した基盤への課題 (戻し先 foundation。決定の変更に合わせて基盤を直さないと、決定と基盤が食い違ったまま確定することになるもの = `blocking: true`) も同じに扱う: 課題ファイルを `--chain-from` を付けてこの branch に書き、次の確認ページに「基盤も直すか」の問い (`page:upstream:<課題>`) として一緒に載せ、同じ branch のまま基盤の差分で直す (自動選択が基盤の差分を選んだ後に、改めて確認ページを出さない) → 確認ページ (`page:decide:approve`。足した ADR (表だけの訂正なら直した表の項目と根拠) を載せる。main マージ済みの UC のやり直しは聞かない: 下の「STALE の UC の扱い」)
5. 2 回に分けて commit する (生成物の basis が、入力の ADR を入れた commit を指すように):
   1. `git add -A -- docs/adr docs/nfr` → `decide: feedback (adr)` (足した ADR と索引、直した非機能グレード表)
   2. 開発ルールとアーキテストを 3 と同じコマンドで作り直す (basis が 1 の commit になる) → 実行設定の差を調べる (下の「実行設定の差」) → 反映した課題を `git rm` → genDocsReadme → `node <skills>/d2-common/scripts/implPaths.js add-upstream` (docs・.distillery・依存の向きの検査の生成物を `git add -A` する。生成物は選んだ道具のものだけが在る) → `decide: feedback` で commit (trailer `Feedback-Consumed:`)。main マージ済みの UC の run は退避しない (下の「STALE の UC の扱い」)
   3. 4 で基盤向けの指摘を残したか、2 で実行設定の差の課題ができたなら、ここでは確定せず、同じ branch のまま「基盤の差分」の 2〜4 を回す (基盤の差分の 4 の確定が、この branch のただ 1 回の確定になる)。どちらも無ければ「上流の差分の branch」の 3 で main へ確定する
6. 上流で止めた機能の feature は消さない。自動選択をもう一度呼ぶと、止めた課題がすべて main から消えた機能を `resume` で選ぶ (下の「写し直し」)

実行設定の差 (5 の 2):

決定の差分が作り直すのは、開発ルールと依存の向きの検査の設定だけである。
決定が、実行設定に出る欄 (コマンド・テスト用の DB・CI の準備・取り込みの方式など) を変えると、実行設定と、それを元にした一括チェック・CI の定義・hook が古いまま残る。
これを機械で見つける (進行役が気づくことに頼らない)。

1. `node <skills>/d2-foundation/scripts/configDrift.js --cwd . --file-issue --chain-from <この差分で直している 1 件目の課題ファイル>` (JSON 1 行。今の実行設定は書き換えない。基盤の段の前で実行設定がまだ無ければ回さない)
2. `changed: false` なら何もしない
3. `changed: true` なら、基盤への課題ファイルが `issue` に入る (変わった欄の一覧が本文に入る)。回し直しで課題が既にあるときは、書き足さずに、既にある課題を `issue` に返す (`duplicate: true`)。差が前と変わっていれば、その課題の題名と「変わる欄」を今の差に書き換える (`updated: true`)。どちらの場合も 5 の 2 の commit に入れ、5 の 3 のとおり同じ branch のまま「基盤の差分」の 2〜4 で直す。
   直し方は、進行役が実行設定と一括チェックを作り直し (③ の 5 の 1 のスクリプト)、続けて基盤の担当を派遣する (担当が作った CI の定義・hook の導入・道具の設定を、変わった欄に合わせる)
4. この課題は、確認ページで承認した決定の機械的な帰結である。「人に返すとき」の表の上流への課題として人に聞かない (auto でも止まらない)。`<D> add --root . --page page:upstream:<課題> --question "決定の直しで変わった実行設定を基盤に反映するか" --answer "反映する" --by rule` で記録する

### 基盤の差分 (`upstream.foundation`)

1. 前提は決定の差分と同じ
2. 課題の推奨の直し方に合う直し方を選ぶ (実行設定の差の課題は、スクリプトの回し直しと基盤の担当の派遣の両方を行う): 開発ルール・実行設定・一括チェック (distillery2 のスクリプトが作るもの) は進行役がスクリプトを回し直す (`<skills>/d2-foundation/references/scripts.md`)、骨格・テストの土台・qlty の設定・CI の定義・契約テスト (担当が作るもの) は sub `d2-foundation` (派遣表「③ 基盤」。派遣文に、直す課題と `受理の検査の --base: <派遣の前の HEAD>` を添える)、契約の骨格は sub `d2-contract mode=skeleton` (UC がある契約は `<skills>/d2-common/references/review-points.md`「反証して直す派遣の引数」の基盤・契約の行)、画面部品は sub `d2-design mode=feedback items=<直すファイルと直す内容を 1 行ずつ>` (派遣表「① 要求の差分 (画面部品)」と同じ。画面部品が 1 つも無いときだけ ③ と同じ全生成。派遣の前に、stage-requirements.md の手順 4 の `design` と同じく `importUi.js --from docs/design/storybook-app --adopt --cwd .` で、機能が足した部品を見本へ写す)。どの派遣も再実行して安全。
   契約の骨格か画面部品を直したら、③ の 4 と同じく `git add contracts docs/design` → `foundation: feedback (contracts and design)` で commit する (実行設定などが basis に記録する入力の commit)。続けて ③ の 5 の 1 のスクリプト (契約込みの作り直し・構成図・画面部品の取り込み) を回し直す。
   基盤の担当を派遣する前に、ここまでの変更を `foundation: feedback (rules and config)` で commit する (変更が無ければ飛ばす。担当の変更の範囲を、この commit からの差で確かめる)
   担当が課題を直す場所をプラグインの側だと返したら「プラグインの不具合」: リポの中で回避した (担当の引き継ぎファイルの課題に `workaround` がある) なら `FB reclassify <issue> --reason-file <ファイル> --workaround-file <ファイル>` で止めない課題にして続け、回避できないなら `--workaround-file` 無しで reclassify して人に返す
3. 受理は ③ の「受理の検査 (手順 5)」と同じ (基盤の担当を派遣しなかったときも回す。`--base` は手順 2 で担当の変更前に確定した最後の commit。契約・画面の修正後は共通手順で更新する。`--handoff` は、基盤の担当を派遣したときだけ、その引き継ぎファイルを渡す。担当が作りを変えたら、基盤の決めごとの文書 `docs/foundation/conventions.md` の該当の件も直っていること) で、`validateUcIndex.js contracts --json --keep-from <契約の比較元>` が exit 0 も足す (契約の比較元は、この差分の branch を切ったときの main の commit。差し戻し・整形の直し・起動をまたぐ再開でも変えない: 契約の commit の後の HEAD と比べると、消えた機能を見落とす) (骨格を回し直しても既存の UC の契約を消さない・変えない。落ちたときは下の「既存の機能の契約が変わったとき」)。
   レビューの前に、③ の手順 6 と同じく、目で確かめる項目 (`<skills>/d2-foundation/references/acceptance.md`) のうち差分に当てはまる項目を確かめてから、基盤のレビュー (`--diff-base main` を付け、結果の `postponed` の指摘は記憶に置く。「記憶に置く指摘」) を回す。
   レビュー後に契約や画面部品を直したら、stage-foundation.md「契約・画面を直した後の手順」に従う。`checkFoundation.js --base` は共通手順で更新した比較元を使う。`validateUcIndex.js contracts --json --keep-from` は、branch を切ったときの main の commit のまま再検査する (差分の開始から既存 UC の契約を維持できたかを確かめる。担当の 1 回の派遣を受理する検査は review-points.md「反証して直す派遣の引数」)。受理と当てはまる目視の項目を確かめ、レビューの残りを終えてから確認ページへ進む。
   確認ページは `page:foundation:approve` を使う (main マージ済みの UC のやり直しは聞かない: 下の「STALE の UC の扱い」)。
   基盤のレビューは main の側だけを見るので、既に課題にしたことと、止めている機能が直し済みのことを、既知として渡す (渡さないと同じ指摘が出直し、main の側だけを直して、止めている機能の載せ直しで衝突する):
   - `--known`: `docs/feedback/*.md` の課題ファイルをすべて (`README.md` は除く。この差分で直している課題・回避済みのプラグイン宛の課題・機能へ持ち越した課題を含む)
   - `--known-note`: 上流で止めている機能 (`feature/<slug>`) ごとに `git diff --name-only main...feature/<slug> -- contracts` を回し、1 件でもあれば `--known-note "止めている機能 <slug> が、契約を変えている (載せ直しで main に載る。main の側に無いことを指摘しない): <ファイルの一覧>"` を 1 つ渡す
   既存の機能の契約が変わったとき (`--keep-from` が exit 1。結果の `keep_from` に、落ちた行が種類ごとに入る):

   | `keep_from` | 扱い |
   |---|---|
   | `validation_errors` が 1 件でもある (`--keep-from` のほかの契約の検査の落ち。`removed`・`changed` が空でも) | 契約の骨格の担当に差し戻す |
   | `removed` が 1 件でもある (機能・要素・切り出しが消えた、対応表の機能の行が変わった) | 契約の骨格の担当に差し戻す |
   | `changed` だけ (既存の機能が使う要素の定義か、参照先まで展開した切り出しが変わった) で、契約の骨格の担当の引き継ぎファイルの `decisions` に、変えた共通の要素と、その変更を求めた課題が書いてあり、`git diff <契約の比較元> -- contracts` の変更がその要素だけで、`validation_errors` (`--keep-from` のほかの契約の検査の落ち) が空である | 受理する。人に聞かない (直している課題が求めた変更で、課題を直すことは、もう決まっている)。`<D> add --root . --page page:contract-shared-change:<課題> --question "課題が求めた共通の契約の要素の変更で、既存の機能の契約が変わることを受け入れるか" --answer "受け入れる (変えた要素: <要素>)" --by rule` で記録し、確認ページに、変えた要素と、契約が変わった機能を載せる。取り込み済みの機能のテストが変更に合っていなければ、受理の検査のゲートが落ちる: 「共通の変更への追随」で直す |
   | `changed` だけだが、`decisions` に書いていないか、書いた要素のほかも変わっているか、`validation_errors` がある | 契約の骨格の担当に差し戻す |

   契約の骨格の担当の派遣文には、`既存の機能が使う共通の要素を変えるときは、変える要素と、その変更を求めた課題を decisions に書く。課題が求めていない要素は変えない` を添える
4. 反映した課題を `git rm` → genDocsReadme → `git add -A` (起動シーケンス 5 の clean 判定の対象外のルート直下の未追跡ファイルは入れない) → `foundation: feedback` で commit → 「上流の差分の branch」の 3 で main へ確定し、自動選択をもう一度呼ぶ (決定の差分の 6 と同じ)

### 共通の変更への追随 (決定・基盤の差分で、取り込み済みの機能のテストが落ちたとき)

決定・基盤の差分が共通のもの (共通の画面部品 `packages/ui/**`・契約の共通の要素・開発ルール・実行設定) を変えると、変わる前のものを期待していた、取り込み済みの機能のテストが落ちる。
差分の担当 (画面部品・契約の骨格) は機能のティアのフォルダを書けないので、その機能の実装の担当に、追随だけを直させる。人に返さない。進行役が自分で直さない。

当てはまるのは、差分の検査 (決定の差分の 3 の static、基盤の差分の 3 の受理の検査のゲートと一括チェック) が落ち、落ちた対象が、取り込み済みの機能のテストか、そのテストが確かめるコード (ティアのフォルダの下か step 定義) のときである。
落ちた対象が、この差分の担当の書き込みの範囲の中なら、今までどおり、その担当に差し戻す。

| 順 | すること |
|---|---|
| 1 | `git diff --output=.distillery/logs/follow-<slug>.diff <この差分の branch を切ったときの main の commit> -- packages/ui contracts docs/rules .distillery/config.yaml` で、この直しで変わった共通のファイルの差分を書く (出力をリダイレクトで保存しない。`<slug>` は、落ちたテストの機能。複数の機能のテストが落ちたら、機能ごとに書く。落ちたテストのファイルを `docs/as-built/_system/traceability-index.json` の `ucs[<slug>].files` から引く。引けなければ、落ちたシナリオのタグか、検査の記録の slug から引く。それでも決まらなければ、追随を派遣せず、下の「受理の検査に落ちた」の行に従う: 根拠なく機能を選ばない) |
| 2 | 落ちたテストの機能とティアの組ごとに、sub `d2-implement mode=follow` を 1 つずつ順に派遣する (並べて派遣しない。step 定義はティアで分かれない。すべての組を終えてから 3 の検査を回し直す。派遣表「④ follow」。落ちた検査の記録は、ゲートなら `.distillery/runs/<検査の slug>/reports/gates.json`、基盤の受理の検査なら `.distillery/runs/foundation-sample/reports/foundation.json`) |
| 3 | 受理する: 引き継ぎファイルが `<H> validate` で exit 0、派遣の前と比べて write-set の外 (シナリオ `*.feature`・契約・`packages/ui/**` を含む) が変わっていない、落ちた検査を回し直して通る |
| 4 | 追随で変えたファイルは、その場では commit しない (途中の commit の後始末は「上流の差分の branch」の 2)。その差分の最後の commit (決定の差分は 5 の 2、基盤の差分は 4) の `git add` の後に、追随で変えたファイルを名指しで `git add` して、同じ commit に入れる (決定の差分の `add-upstream` は、ティアのフォルダと step 定義を入れない)。その差分のレビューの対象 (`--target`) に、追随で変えたファイルを足す (ふるまいを変えていないかを見る)。確認ページに「共通の変更に合わせて直した、取り込み済みの機能のファイル」として載せる |

担当が「追随で解けない」と返したテストが残るとき (引き継ぎファイルの `upstream_issues` がある) は、「人に返すとき」の表の「受理の検査に落ちた」の行に従う (auto は人に返す。確認ページに、落ちたテストと、担当が書いた戻し先を載せる)。
追随は 1 つの差分につき 1 回である (最初に落ちた組をすべて派遣する一連で 1 回)。回し直した検査がまた落ちたら、同じ行に従う。

### STALE の UC の扱い (決定・基盤の差分)

決定・基盤の差分では、main マージ済みの UC を「上流が変わった」ことだけを理由にやり直さない。確認ページでも聞かない。

| UC | 扱い |
|---|---|
| 作り直しが要る UC | 差分の担当が、引き継ぎファイルの `upstream_issues` に `uc` 付きで挙げる (戻し先 scenario / contract / implementation)。課題ファイルになり、次の自動選択が `reopen_targets` でその段から開き直す |
| 上流が変わっただけの UC (STALE) | やり直さない。完了報告に載せる |

STALE の UC は、差分を main へ確定した後に `node <skills>/d2-common/scripts/lib/basis.js check <docs/as-built/*/*/index.md を展開した一覧> requirements=docs/requirements adr=docs/adr contracts=contracts` で出す (as-built がまだ無ければ回さない。basis は commit の ID で比べるので、差分の commit の前に回しても今回の変更は出ない)。
出た UC を完了報告に「実装の記録の basis が古い機能」として載せる。次にその UC を回したとき (受入基準が変わってやり直すときか、課題で開き直すとき) に作り直す (要求の差分の手順 6 と同じ扱い)。

理由: 古さの判定は、上流のディレクトリの最後の commit で比べる。決定の記録の題を直しただけでも、main マージ済みの UC がすべて STALE になる。
STALE は「その UC を作り直す必要がある」ことを示さない (会議室の予約の実地確認で、決定の記録の題を直しただけで完了済みの 2 機能が開き直しになった)。

## 機能の最初の点検 (新しい UC の branch を切る前)

機能の途中で上流の不足が 1 件ずつ見つかって往復するのを減らす。自動選択が `uc` を返したとき、clean な main の上で行う。

1. `.distillery/logs/precheck-<slug>/` を消してから、点検するティアごとに sub `d2-implement mode=precheck` を**同じメッセージで並列派遣**する (派遣表「④ precheck」。`{handoff}` は `.distillery/logs/precheck-<slug>/<tier>.handoff.json`)。自動選択の結果に `postponed` があれば、`due` に関わらず、派遣文に既知の課題 (`postponed.issues` の指摘のファイル (`.agents/memory/upstream-notes/<id>.md`。古い形は `docs/feedback/<id>.md`) の絶対パスを 1 行ずつ) を添える (記憶に置いたままの指摘を、点検の担当が同じことの課題にしない)。`due: true` なら `既知の課題 (記憶に置いた指摘。この機能の前にまとめて直す。同じことを課題にしない): <パス>`、`due: false` なら `既知の課題 (記憶に置いた指摘。この機能の入口では直さず、予定の機能をすべて作り終えた後にまとめて直す。同じことを課題にしない。この機能で要るなら、機能の中で決めて前提の記録に残す): <パス>`。点検するティアは、UC の行に `tiers` (契約から決めた関与ティア。開き直した UC などに付く) があればそれ、無ければ `tiers_hint` を `.distillery/config.yaml` の tiers の id に読み替えたもの (下の「`tiers_hint` の読み替え」)
   `tiers_hint` の読み替え (`tiers_hint` は要求の段の推定で、値は `frontend` / `backend` / `worker` だけである。決定は、ほかの種類のティア (コマンドライン型など) を選ぶことがある):

   | `tiers_hint` の値 | 読み替える先 (実行設定の `tiers[]`) |
   |---|---|
   | `frontend` | `kind` が `frontend` のティア。無ければ、読み替える先なし (画面を持たない構成) |
   | `backend`・`worker` | `kind` が同じティア。同じ `kind` のティアが 1 つも無ければ、`kind` が `frontend` でないティアのすべて (例: ティアが `kind: cli` の 1 つだけの構成では、`backend` をそのティアに読み替える) |

   読み替えた結果を合わせて、重なりを除く。1 つも残らなければ、全ティアを点検する
2. 受理: 各引き継ぎファイルが `<H> validate` で exit 0、`git status --porcelain` が派遣の前と同じ (追跡ファイルを書いていない)。問いは「引き継ぎファイルの処理」と同じに振り分けるが、**記録は branch を切った後に書く** (main を汚さない。3 なら run を開いた後に `--run <run>`、4 なら upstream の branch で `--root .`)
3. 止める上流の課題 (`route` の `issues.upstream`。担当が `blocking: true` と書いたもの) が 0 件で、回避できないプラグインの課題 (`issues.plugin`) も 0 件で、ここで直す記憶に置いた指摘も無い (自動選択の結果に `postponed` が無いか、`due: false`) なら ④ の branch を切って run を開き、2 の問いを記録する。点検の作業ログは main-merge.md「取り込み後の片付け」で消す。
   点検が出した止めない課題 (`issues.upstream_noted`。`blocking: false`) か、担当がリポの中で回避できると書いたプラグインの課題 (`issues.plugin_noted`) があれば、各ティアの引き継ぎファイルを `<H> file-drafts .distillery/logs/precheck-<slug>/<tier>.handoff.json --run <run>` で書く (止めない課題は記憶に置く: 結果の `notes`。`.agents/memory/upstream-notes/` に書かれ、機能の commit に入る。回答待ちで止まるときは「確認ページの置き場と、止まった後の再開」のとおり先に確定する。回避できる課題は下書きになる: 5 のとおり、回避に合う段の派遣文に添える)。書いたパスを、後の段 (シナリオ・契約・実装) の派遣文に既知の指摘として添える
4. 止める上流の課題 (`issues.upstream`) があるか、ここで直す記憶に置いた指摘がある (`postponed` が `due: true`) なら (点検が出した止めない課題は、下の `file-drafts --root .` が同じ commit で記憶に置く): 「上流の差分の branch」の 1 で `upstream/<1 件目の課題の id>` を切り (点検の課題が 0 件なら、記憶に置いた指摘の 1 件目の名前で切る)、先に、引き継ぎファイルを `.distillery/handoff/precheck-<slug>-<tier>.json` に写して `<H> file-drafts <写し> --root .` で課題ファイルにする (`uc` は無くてよい: 戻し先は上流だけ。記憶の指摘と同じ題名の止める課題は、ここで古い指摘に取って代わる。先に指摘を移すと、新しい止める理由が題名の重なりで捨てられる)。その後に、`due: true` なら `FB take-postponed --uc <slug>`、`due: false` なら `FB take-postponed --uc <slug> --mark-only` を回し (どちらも、この機能の入口で上流の直しに入った控え `.distillery/postponed/<slug>.json` を書く。`due: true` は、記憶の置き場から課題の置き場へ移す。`--mark-only` は移さない: 控えが無いと、この直しのレビューが出した指摘で、同じ機能がもう一度待つ。点検の課題と同じ branch・同じ確認ページでまとめて直す。記憶に置いた指摘は、記憶に置いた時点で直すと決まっているので、確認ページの問いにしない: `take-postponed` が、戻した課題ごとに `page:upstream:<課題>` を「直す」・`by: rule` で記録する (結果の `decided`。進行役は記録を足さない。auto でも止まらない)。確認ページには、まとめて直す記憶に置いた指摘の題名を載せるだけにし、人に聞くのは点検の課題の `page:upstream:<課題>` と、その直しの承認だけである)、2 の問いを `--root .` で記録する →
   `node <skills>/d2-common/scripts/genDocsReadme.js` (課題の一覧 `docs/feedback/README.md` と入口の文書を作り直す。作り直さないと commit の hook が鮮度で落ちる) → `git add -A -- docs .agents/memory .distillery/handoff .distillery/postponed .distillery/decisions.jsonl` (無いパスは名指ししない) → `precheck(<slug>): issues` で commit → `.distillery/logs/precheck-<slug>/` を消す → 自動選択をもう一度呼ぶ (その branch の上流の差分が `continue-upstream` で続き、直した後に同じ UC が選ばれて点検からやり直す)。
   やり直した点検の時点で、この直しのレビューが出した記憶に置いた指摘が残っていても、自動選択は `due: false` を返す (控えがある)。その機能は待たずに 3 へ進む
   機能の作業はまだ無いので写し直しは要らない
5. 止める上流の課題 (`issues.upstream`) が 0 件で、プラグインの課題 (戻し先が `plugin`) があり、ここで直す記憶に置いた指摘が無いなら (点検が出した止めない課題 `issues.upstream_noted` が一緒にあっても、この手順で扱う: 回避できないものがあれば、下の main の上の commit に `<H> file-drafts <写し> --root .` で記憶に置いたものも入れる)、upstream の branch を切らない (記憶に置いた指摘を直すときは、4 のとおり branch を切る)。すべて回避できる (`route` の `issues.plugin_noted` だけ) なら止めない: ④ の branch を切って run を開き、2 の問いを記録し、各ティアの引き継ぎファイルを `<H> file-drafts .distillery/logs/precheck-<slug>/<tier>.handoff.json --run <run>` で下書きにする。作業ログの片付けは 3 と同じ (回避は機能の中でする: 下書きの絶対パスを、回避の仕方に合う段の派遣文に添える。シナリオの前ならシナリオ、実装の手当てならティアの実装。その段で回避できなかったら、担当が「回避できない: 」で始まる題名の課題を `workaround` 無しで返すので、「プラグインの不具合」の 3 で機能を止める)。
   回避できないもの (`issues.plugin`) があれば、**main の上で** (upstream の branch を切らずに) 次の順で課題ファイルにして止まる (`delivery: pr` のときは、pr-delivery.md「main の上で作る commit」の branch で commit して PR で取り込む):
   各ティアの引き継ぎファイルを `.distillery/handoff/precheck-<slug>-<tier>.json` に写す → `<H> file-drafts <写し> --root .` (`kind: plugin`) → 2 の問いを `--root .` で記録 →
   `node <skills>/d2-common/scripts/genDocsReadme.js` → `git add -A -- docs .agents/memory .distillery/handoff .distillery/decisions.jsonl` → `precheck(<slug>): issues` で commit → `.distillery/logs/precheck-<slug>/` を消す → 「プラグインの不具合」の 3 で人に返して止まる (この UC はまだ始めない。プラグインを直して課題ファイルを `git rm` して commit した後の起動で、同じ UC が点検からやり直す)。
   プラグインの課題とほかの上流の課題が混ざるときは 4 のとおり (回避できないプラグインの課題も同じ commit で課題ファイルにする)。ただし 4 の `file-drafts` に `--skip-noted` を付け、機能の中でする回避 (`workaround`) の課題は課題ファイルにしない (まだ回避していないので「回避済み」の記録を残さない。上流を直した後の点検でもう一度出て、この 5 の道で機能の中へ運ばれる)。上流の差分が終わった後、回避していないプラグインの課題 (`FB scan` の `plugin_blocking`) が main に残っていれば同じく人に返して止まる

## 写し直し (上流で止めた機能を、上流を直した後の main の上で続ける)

自動選択が `resume` (止めた課題がすべて main から消えた) か `finish-resume` (途中で止まった写し直し) を返したとき。機能の作業は捨てない。

1. `resume` は clean な main の上で、`finish-resume` (途中で止まった写し直し) は今いる branch のまま (付け替えの後は feature にいて、作り直しの途中の変更が残っていてよい)、`node <skills>/d2-common/scripts/resumeAfterUpstream.js run <root> <slug> --co-author "<attribution の値>"` (JSON 1 行。処理の記録と git の状態を突き合わせて続きから終える。main に切り替えない)。
   止めたときの feature の変更を新しい main の上へ 3 方向で統合して 1 commit にし、feature をその commit に付け替えて切り替え、続きの段 (`from_stage`) 以降の done とレビューの置き場を退避し、`resumed_after_upstream` を記録して commit する。
   統合できなかったファイル (`conflicts`) は main の側を採り、機能側の差分を `diffs` (`<run>/resume/<n>/*.diff`) に残す。作り直せる生成物 (契約の bundle・slice・開発ルール・アーキテスト・README) は作り直す (`regenerated`)。
   衝突したファイルを入力にする生成物 (契約の入口が衝突したときの契約のまとめなど) の作り直しが落ちても止まらない: 出力を main の側に戻して進み、`regenerate_failed` (`[{id, error}]`) に載せる。
   `regenerate_failed` があれば、4 の差分を渡す担当の派遣文に「差分を反映した後に、その生成物を作り直す」と `error` を添える
2. exit 3 (写し直しが 3 回。結果の `counted` が `false` の載せ直しは数えない) は人に返す (`page:limit:<slug>`)。exit 1 は `error` を添えて止まって報告する (処理の記録 `.distillery/logs/resume-<slug>.json` は残す。人が直したら同じコマンドで続く)。
   feature を付け替えた後 (処理の記録の `done_steps` に 5 がある) に人が直してよいのは、処理の記録の `conflicts` に載ったファイルだけ (手直しは続きの commit に入る)。ほかの追跡済みの変更は commit に混ぜずに止まるので、報告にこの範囲を書く
3. `runState.js status <run>` の `next_stage` (= `from_stage`) から ④ を続ける。`<base_head>` は写し直した先の main になる (`status` の `base_head`)
4. `diffs` があれば、差分のファイルを書く段の派遣文に差分ファイルの絶対パスを添える (`features/**/*.feature` は scenario、`contracts/**`・`use-cases.yaml`・契約テスト (実行設定の `tiers[].contract_tests`)・移行ファイル (実行設定の `test_db.migrations`) は contract、`features/step_definitions/**`・`features/support/**` は integrate、ほかは tier の担当。ティアはパスの先頭のティアのフォルダ)。
   担当は引き継ぎファイルの `resume_diffs` に差分ごとの扱い (`applied` は反映したファイルを `where` に、`dropped` は理由) を書く。受理の検査に `node <skills>/d2-common/scripts/resumeAfterUpstream.js check-diffs <run> --handoff <その担当の引き継ぎファイル> --stage <scenario|contract|tier|integrate> [--tier <tier>]` が exit 0 を足す (その段とティアが受け持つ差分だけを見る。足りない行があれば差し戻す)。verify の派遣の前に、差分を渡したすべての担当の引き継ぎファイルを `--handoff` で並べて `--stage` なしで回し、全件が扱われたことを確かめる。
   `dropped` の差分は、人レビューの確認ページと最後のまとめに「写し直しで取り下げた変更」として載せる

入口はもう 1 つある: `delivery: pr` で、取り込む前にほかの取り込みで main が進んだ機能 (自動選択の `pr` の `step: rebase`、main マージの手順 2)。
同じコマンドに `--reason main-advanced` を付けて回す (止めた課題が無くても回せる。処理の中身と 2〜4 は同じ)。手順は pr-delivery.md「main が進んだとき」。

## 縦・横レビュー

場所・観点・回し方は [`<skills>/d2-common/references/review-points.md`](../../d2-common/references/review-points.md)。進行役が行う (サブエージェントに待ちを任せない)。

通常・代替ともに、確かめていない観点 (`UNCHECKED`) が 1 つでもあれば未レビュー (exit 4)。「確かめていない観点が残ったとき」に従う。

1. 担当の受理と引き継ぎファイルの処理の後に `node <skills>/d2-common/scripts/reviewStep.js run --point <場所> --target <対象> ... [--run <run>] [--known <課題ファイル> ...]` (Bash の timeout 600000 ms。`--known` は、この場所の成果物について既に課題ファイル (`docs/feedback/*.md`・`<run>/issues/*.md`) にした指摘と、記憶に置いた指摘 (`.agents/memory/upstream-notes/*.md` のうち、戻し先がこの場所の段のもの)。前のレビューで課題にしたものや記憶に置いたものが出直さない)
2. `status: reviewed` で `findings` が 1 以上 → その場所の担当を **反証して直す** で派遣し直す (派遣表の「反証して直す」の行。write-set はその場所と同じ。派遣文に結果の `result` を絶対パスにして添える)。引き継ぎファイルの `refutations` が全件あることを受理で確かめる。
   上流の段 (run が無い) のレビューで、反証の結果がほかの段へ戻す指摘は、進行役が引き継ぎファイルを自分で書かずに `<H> file-drafts <round<k>.md> --review --target <戻し先> --root . --finding <指摘の番号> [--finding ...] --chain-from <直している課題ファイル>` で課題ファイルにする (上流の差分の中でなければ `--chain-from` は付けない。戻し先が scenario / contract / implementation なら `--uc <slug>` も付ける)。
   戻し先が前の段 (要求・決定・基盤) で、担当の反証の理由に止める根拠が無い指摘は、`--chain-from` の代わりに `--non-blocking --assumption-file <置いた前提のファイル>` を付ける (記憶に置く。指摘を 1 つずつ。機能の中のレビューでは `--root .` の代わりに `--run <run>`。「記憶に置く指摘」)
3. 2 ラウンド目: `has_fail` か、`high_or_critical` の指摘が `refutations` で `accepted` なら、`--round 2 --previous <round1.md>` で 1 回だけ回す。指摘が残れば 2 と同じく直させ、もう回さない。
   1 ラウンド目で決め済み (`decide` で記録した・人が答えた) と振り替え済み (課題にした・`plugin`) の指摘は、2 ラウンド目の反証に回さない (派遣文にそれ以外の指摘だけを書く)。1 ラウンド目の反証で `needs_info` になり、まだ答えの無い指摘が、2 ラウンド目にまた出たときも、反証に回さない: 1 ラウンド目の問い (`page:refute:<場所>:<1 ラウンド目の指摘の番号>`) 1 つにまとめ、2 ラウンド目の指摘の番号を問いの文に添える (同じことを 2 つの問いにしない。答えが出たら、両方のラウンドの指摘に当てる)。回さなかったら `<D> add ... --page page:review-round2:<場所> --question "2 ラウンド目を回すか" --answer "回さない" --by rule` で残す
4. exit 4 (未レビュー) → `unchecked` があれば「確かめていない観点が残ったとき」、それ以外は「別系統のレビューを回せないとき」。
5. 機能のレビューでは `--run <run>` を渡す。スクリプトが場所とティアから置き場を決める (review-points.md「回し方」)。2 ラウンド目の `--previous` は 1 ラウンド目の `result`。

### 別系統のレビューを回せないとき

1. exit 4 (未レビュー) → 結果の `status` が `failed` (途中の失敗、回収できない、結果の形が足りない) か `timed_out` (締め切り切れ) なら、同じコマンドを 1 回だけ回し直す (`<D> add (--run <run> | --root .) --page page:review-retry:<場所> --question "失敗したレビューを回し直すか" --answer "回し直す (1 回だけ)" --by rule` で残す。人に聞かない)。回し直しが成功したら元の手順の 2〜3 に戻る。回し直しで `unchecked` が返ったら「確かめていない観点が残ったとき」に従う。それでも exit 4 のときと、`unavailable` (道具が無い・起動できない) のときは次へ。
2. 次の順でレビュー方法を決める。
   1. `recommend` なら、同じモデルで代わりにレビューする。
   2. `auto` で使い回せる答えがあれば、その答えで同じモデルで代わりにレビューする。使えるのは、人の「同じモデルで代わりにレビューする」という答えを受け取った起動内の同じリポで、`status` と `reason` がともに同じ未レビューだけ。
   3. `auto` で使い回せる答えが無ければ、レビュー方法専用の確認ページで「同じモデルで代わりにレビューする / このまま進む / 止める」を聞く (未確認の観点が出た後の同じラウンドでは「このまま進む」を選択肢から外す)。問いは `page:review-unavailable:<場所>` だけとし、承認の問いを載せない。ページに失敗の `status`・`reason`・依頼文のパス・元のレビューコマンドを控える。人の答えは `--by human` で記録し、問いの文に失敗の `status`・`reason`・依頼文のパスを含める。控えを閉じたら、その回・ラウンドの答えに従って再開する。
3. 同じモデルで代わりにレビューするときは、今回の `run` と同じ場所・対象・機能の run・ティア・既知の課題・差分の基準・ラウンドを渡して `reviewStep.js prompt` を回す。前の依頼文は流用しない。元の依頼に `--recheck` があれば同じ観点を渡す。返った `prompt` の絶対パスを新しいサブエージェント (Agent ツール、同じモデル) に渡す。担当は、依頼文が指定する `result_path` に結果の全文を書き出し、そのパスを報告する。回の番号や結果のパスを手で組み立てない。1 ラウンド目の代替は新しい回を使い、2 ラウンド目は `--previous` が指す回を使う。
4. `reviewStep.js summarize <result_path> --point <元の場所>` で、通常のレビューと同じ検査をして集計する (元のレビューに `--diff-base` があれば同じ値を付ける)。結果が読めないか不完全なら exit 4 (未レビュー)。不完全な正規の結果はスクリプトが `round<k>.failed.md` などに退避する。代替を実施した回ごとに `<D> add ... --page page:review-fallback:<場所> --by rule --answer "fallback: same-model"` で記録する。問いの文に失敗の `status`・`reason`、結果パス、人の答えを使い回した場合はその答えの記録の場所と時刻を含める。
5. 未確認の観点は「確かめていない観点が残ったとき」に従う。それ以外の失敗は、同じ引数で `prompt` から同じラウンドを 1 回やり直し、まだ失敗するなら理由を報告して止まる (やり直しでも先に `unchecked` の有無を判定する)。集計が成功したら `result` と指摘を元の手順の 2〜3 に渡す。反証と直しが終わってから、その段の承認に進む。
6. 手順 2 で「このまま進む」と答えたときは未レビューの記録を残して承認へ進める。「止める」と答えたときは承認へ進まない。

### 確かめていない観点が残ったとき

1. 進行役は結果の `unchecked` にある観点を名指しし、同じ方法で同じラウンドを 1 回やり直す。通常は `reviewStep.js run`、代替は `reviewStep.js prompt` からやり直し、どちらも `--recheck <観点 ID>` を 1 観点につき 1 つ付ける。他の引数 (ラウンドと 2 ラウンド目以降の `--previous` を含む) は保つ。依頼文は指定した観点を優先して確かめるよう求め、判定表には全観点を残す。
2. やり直しても未確認の観点が残れば、`recommend` と `auto` のどちらでも、残った観点と結果の退避先を示して人に返す。確認ページで、追加の材料を受け取って同じレビュー方法で確認するか、確認を止めるかを聞く (問いは `page:review-unchecked:<場所>`、推奨は追加の材料で確認する)。ページに元のコマンド (場所・ティア・ラウンドを含む) と未確認の観点を控える。確認が済むまで承認へ進まない。
3. 人が材料を示したら、答えを記録して控えを閉じ、対象にその材料を加え、残った観点を `--recheck` に渡して同じラウンドを再レビューする。その結果にも手順 1〜2 を適用する。確認を止めると答えたら、未レビューを報告して止まる。再レビューが成功したら、元の「縦・横レビュー」の手順 2〜3 へ戻る。

### 記憶に置く指摘 (前の段への課題のうち、直さなくても進めるもの)

前の段 (要求・決定・基盤) への課題を止める基準は handoff.md「止める課題と、記憶に置く指摘」に従う。
ほかは、エージェントの記憶 `.agents/memory/upstream-notes/` に置いて作業を続け、予定の機能をすべて作り終えた後に、まとめて 1 回の上流の差分で直す (人が頼めば、途中でも直す)
(点検やレビューが出す前の段への課題が、決定の直しと基盤の直しを行き来させ続ける連鎖を止める)。
記憶に置いた指摘は、次の担当が読み、同じ前提で作る (同じ穴を別の担当がまた課題にしない)。

まとめて直す時期は、2026-12-15 に「機能を 1 つ取り込んだ後の、次の機能の入口ごと」から「予定の機能をすべて作り終えた後に 1 回」へ変えた。
理由: まとめて直す直しのレビューが、次の記憶に置く指摘を生む。入口ごとに直すと、機能の本体に入る前に、まとめて直しを何度も通る
(実地確認で、2 つ目の機能に入る前に 2 回通り、2 時間を超えた。要求の直しで受入基準が増え、取り込み済みの機能の作り直しも起きた)。
記憶に置く指摘は、直さなくても検査が通るものなので、機能を先に通す。指摘は最後までたまるので、最後の直しと作り直しは大きくなる (途中で減らしたいときは、人が頼む)。

記憶に置くもの:

| 出どころ | 決め方 | 書き方 |
|---|---|---|
| 担当の引き継ぎファイルの `upstream_issues` (どの段でも。点検・実装・検証・反証・決定・基盤) | 担当が `blocking` を書く (前の段への課題には必ず。`false` なら `assumption` = 直さずに進めるために置いた前提、`true` なら `blocking_reason` = 直さないと満たせない完了条件と、その理由。無ければ `validate` が落ちる) | `<H> file-drafts` が、`blocking: false` のものを記憶の置き場に書く (結果の `notes`。`route` では `issues.upstream_noted`) |
| 上流の直し (要求・決定・基盤の差分) のレビューの、その直しの差分に関わらない指摘 | スクリプトが決める (下の表の 2) | `<H> file-drafts <round<k>.md> --review --postponed ...` |
| レビューの指摘のうち、反証の結果が前の段へ戻すもの | 担当の反証の理由に、正本の基準で止める根拠が無ければ、記憶に置く。担当は、反証の理由 (`refutations[].reason`) に、直さずに進めるために置いた前提を書く | `<H> file-drafts <round<k>.md> --review --non-blocking --target <戻し先> (--root . \| --run <run>) --finding <指摘の番号> --assumption-file <担当の反証の理由から、置いた前提を写したファイル。`.distillery/logs/` の下>` (指摘を 1 つずつ。前提が無ければ exit 2) |

記憶に置いた指摘は、課題の置き場 (`docs/feedback/`) に入らない。機能を止めず、上流の差分も始めず、確認ページの問いにもしない (件数と題名だけを載せる)。
機能の中で書いたものは、その機能の commit に入れる (`git add` に `.agents/memory` を足す)。記憶の入口 `.agents/memory/index.md` への 1 行は、スクリプトが足す。記憶の置き場が `.gitignore` で無視されていると、`file-drafts` が exit 1 で止まる (commit に入らない指摘は、次の担当にも、まとめて直す入口にも届かない。止まって人に返す)。
`blocking: true` の課題と、プラグイン宛の課題は、今までどおり止める (「前のステップの課題」)。記憶に置いた指摘と同じ題名でも、担当が `blocking: true` と書けば課題になる (前提を置いて進めた指摘が、後で「直さないと進めない」に変わったとき)。そのとき `file-drafts` が、取って代わられた古い指摘 (置いた前提) を記憶から消す (結果の `superseded`。担当は消さない。消したファイルも、同じ commit に入れる)。

上流の直しのレビュー (差分に関わる指摘だけを、その branch の中で扱う):

最初の段 (① ② ③) のレビューと、機能の中のレビュー (シナリオ・契約・実装・as-built) は、差分で絞らない (全体を見る)。それらの指摘が前の段へ戻るときは、上の表の 3 行目で決める。
記憶に置く指摘は、0.1.30〜0.1.31 の「持ち越し」(`carry_over`) とも、機能へ運ぶ課題 (`carried_issues`) とも別のものである。

| 順 | すること |
|---|---|
| 1 | 上流の差分のレビューは、`--diff-base main` を付けて回す (`reviewStep.js run ... --diff-base main`)。依頼文に、この直しで変わったファイルと、指摘ごとの `diff_related` の欄が載る (代替レビューの集計は「別系統のレビューを回せないとき」) |
| 2 | 結果の `postponed` が、記憶に置く指摘である。スクリプトが決める (進行役が選ばない): レビュアーが差分に関わらないと書き、指摘の対象がこの直しで変わった箇所を指さず、重さが high / critical でないもの。重い指摘 (重さが読めない指摘も) は、差分に関わらなくても、この branch の中で扱う。「変わった箇所を指す」は、ファイルが変わったかではなく、指す行で決まる: 対象が `<パス>:<行>` の形で変わったファイルの行を指すなら、その行が変わった行の前後 3 行までに入るとき。行なしで変わったファイルを指すなら、指す扱い。ただし、直しのたびに書き換わるファイル (人に見せる要約 `_review-summary.md` と、作り直す生成物 = 決定の索引・開発ルール・入口の文書など) は、行なしでは数えない |
| 3 | `postponed` の指摘を、`<H> file-drafts <round<k>.md> --review --postponed --target <そのレビューの場所の段> --root . --finding <指摘の番号> [--finding ...]` で記憶に置く (`.agents/memory/upstream-notes/` に書く。その段の commit に入れる。連鎖の深さには数えない: `--chain-from` は付けない) |
| 4 | 残りの指摘 (結果の `in_scope` 件) だけを、今までどおり「反証して直す」で扱う。派遣文に `扱わない指摘 (記憶に置いた): 指摘 <番号>, ...` を添え、引き継ぎファイルの `refutations` は残りの全件で受理する。`in_scope` が 0 なら派遣しない |
| 5 | 2 ラウンド目の条件は、結果の `has_fail` (記憶に置いた指摘だけによる FAIL を数えない) と `high_or_critical` で見る |
| 6 | 確認ページには、記憶に置いた指摘の件数と題名だけを載せる (問いにしない。1 件ずつ聞かない) |

記憶に置いた指摘の扱い:

| 場面 | 扱い |
|---|---|
| 自動選択 | 記憶に置いた指摘だけを理由に、上流の差分を始めない (`FB scan` の `postponed` に出て、`upstream` に入らない) |
| 機能に入るとき (自動選択の `uc` に `postponed` が付く) | `postponed.issues` を、点検と実装の担当へ既知の指摘として渡す (`due` に関わらず。担当は、そこに書かれた前提のまま作り、同じ指摘を課題にしない) |
| 機能の入口 (`due: false`。人が途中で直すと頼んでいない) | 待たせずに始める。記憶に置いた指摘では、どの機能も止めない (取り込み済みの機能を開き直した入口も同じ)。完了報告に、残っている件数と題名を載せる |
| 人が途中で直すと頼んだ (起動の引数 `notes=fix`) | 自動選択を `--fix-notes` を付けて呼ぶ。付けるのは、まとめて直す branch を切るまでである。入口で一度上流の直しに入った機能 (控えがある。開き直した機能も) は `due: false` のままで、待たせない。その機能を取り込んで起動を終えると、頼まれた直しは引き継がれない: 完了報告に「頼まれた記憶の指摘の直しは、まだ行っていない。次の起動に `notes=fix` を付ける」と書く。切った後の呼び直しには付けない (同じ起動で、2 回目のまとめて直しに入らない) |
| 頼まれた後の、次の機能の入口 (`due: true`) | 「機能の最初の点検」の手順で、点検の課題 (`blocking: true` のもの) と同じ 1 つの上流の branch・1 回の確認ページでまとめて直す。点検の課題が 0 件でも直す。記憶に置いた指摘の「直すか」は聞かない (`FB take-postponed` が、記憶の置き場から課題の置き場へ移し、規則で「直す」と記録する。聞くのは、その直しの承認だけ) |
| 頼まれてまとめて直した後のレビューで、また記憶に置く指摘が出た | その機能は待たずに始める (`--fix-notes` を付けて呼んでも、この入口で扱った控えがあるので `due: false`)。残った指摘 (`postponed.issues`。この入口で扱い済みのものは `postponed.handled`) は、機能をすべて作り終えた後に扱う。完了報告に件数と題名を載せる |
| 機能がもう無い (自動選択の `none` に `postponed` が付き、`ask: true`) | 人に 1 回だけ聞く (`page:postponed:left`。下の表)。`ask: false` (載せて終えると決めた後) は、完了報告に載せるだけ |
| 機能がもう無く、人が直すと頼んでいる (`none` の `postponed` が `requested: true`) | 聞かずに、下の表の「1 回の上流の差分でまとめて直す」を行う (branch を切った直後、`FB take-postponed` の前に、`<D> add --root . --page page:postponed:left --question "残った記憶に置いた指摘をどうするか" --answer "1 回の上流の差分でまとめて直す" --by human` で記録する) |

機能がもう無いときの答えと、その後にすること:

| 答え | すること |
|---|---|
| 1 回の上流の差分でまとめて直す (推奨) | 「上流の差分の branch」の 1 で `upstream/<記憶に置いた指摘の 1 件目の名前>` を切り、`FB take-postponed` (記憶の置き場から課題の置き場へ移す。指摘ごとの「直すか」は規則で「直す」と記録されるので、もう聞かない) → genDocsReadme → `git add -A -- docs .agents/memory .distillery/decisions.jsonl` → `postponed: issues` で commit → 自動選択をもう一度呼ぶ (`continue-upstream`)。移した課題の戻し先が要求・決定・基盤に分かれるときは、自動選択が段の順に上流の差分を選ぶ (確認ページは段ごとに出る。まとめるのは時期であり、branch の数ではない)。移した課題がすべて main から消えた後に残った指摘 (この直しのレビューで出たもの) は、もう聞かずに下の行の `FB keep-postponed` で印を付けて終える |
| 最後のまとめに載せて終える | `FB keep-postponed --co-author "<attribution の値>"` (残った指摘に `postponed: kept` を付けて、今の branch に commit する。`delivery: pr` のときは pr-delivery.md「main の上で作る commit」の branch で回す)。完了報告に「記憶に置いたまま残した指摘」として題名を載せる。後から直すときは、人が `notes=fix` で頼む |

## 途中で止まった還流 (0.1.x の repo)

`FB status` の `point` が `none` 以外 (0.2.0 で還流は廃止):
- `cleanup` (取り込み済み): `FB merge` で push と片付けを終える
- それ以外: 確認ページ `page:migration:abandon` (推奨: 捨てる。課題ファイルは main に残り、戻し先で扱い直す) → `FB abandon` (課題ファイルが main に無ければ拒む)
