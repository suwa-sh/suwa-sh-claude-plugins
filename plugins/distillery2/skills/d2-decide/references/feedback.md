# mode=feedback (決定の差分)

実装で見つかった「ルールの穴」を、新しい ADR 1 本の `rules[]` にする mode である。

## いつ呼ばれるか

d2-run が、決定の差分で派遣する。
作業ディレクトリはリポのルートで、clean な main である。

対象は、戻し先が `decide` の課題ファイル `docs/feedback/<issue>.md` である (古い課題は `kind: rule`)。
課題が非機能グレード表の誤りなら、表を直す。

開発ルールとアーキテストは作り直さない。
課題をすべて ADR にした後に、d2-run が作り直す。

このプラグインの中のスクリプト・テスト・見本を、決定の根拠や写しの元にしない (段階②と同じ)。決定は、要求・非機能グレード表・決定の手引きから決める。

## 手順

| 順 | すること |
|---|---|
| 1 | 課題を読む。既存の ADR をすべて読み、課題がどの決定に関わるかを決める |
| 2 | ADR で直せない課題なら、**ADR を書かずに**止まる (下の「止まる条件」) |
| 3 | 課題が非機能グレード表の誤りなら、表を直す (下の「非機能グレード表を直す」) |
| 4 | 新しい ADR を 1 本書く。この直しで足した ADR が同じ決定を扱っていれば、新しく足さずに、その ADR に書き足す |
| 5 | 既存の決定を置き換えるときだけ、新旧の ADR に置き換えを記録する |
| 6 | 検証と索引を回し、要約に追記する |
| 7 | 結果ファイルへ `status: applied` を書く |

### 手順 2: 止まる条件

次のどれかに当たるなら、結果ファイルへ `status: blocked`、理由、理由の種類 `reason_kind` を書いて止まる。

| 当たるもの | `reason_kind` | d2-run の扱い |
|---|---|---|
| ADR の `rules[]` で表せない (distillery2 のスクリプトの直し、手順書の直し) | `reason_kind: plugin` | 課題を `kind: plugin` に書き換える。直す場所は distillery2 側である |
| ティア構成、データストア、testing の capabilities を変える必要がある (config と骨格の作り直しが要る) | `reason_kind: scope` | 戻し先を基盤 (`foundation`) にするか、人に返す |

distillery2 のスクリプトが作る生成物 (開発ルール・実行設定・一括チェックなど) は、スクリプトが作り直す。
対象リポジトリで直しても戻るので、ADR では直せない。

### 手順 3: 非機能グレード表を直す

課題が非機能グレード表 (`docs/nfr/nfr-grade.yaml`) の誤りのときだけ行う。
誤りとは、根拠の書き違いか、レベルの見直しである。

表を直して、段階②と同じ 2 つを回す。
md は手で書かない。

```bash
node <skills>/d2-decide/scripts/validateNfrGrade.js docs/nfr/nfr-grade.yaml
node <skills>/d2-decide/scripts/generateNfrGradeMd.js docs/nfr/nfr-grade.yaml
```

- レベルを変えずに済むなら、ADR は書かず、手順 6 へ進む
- レベルを変えたら、そのレベルに依る決定を、手順 4 の新しい ADR で直す

### 手順 4: 新しい ADR を書く

形は [adr-format.md](adr-format.md) にある。

| 項目 | 書き方 |
|---|---|
| 連番 | 既存の最大 + 1 |
| `status` | `accepted` |
| `basis` | 既存の ADR と同じ書き方 |
| `rules[]` | 1 つ以上 |
| 本文の背景 | 課題の要点を書く (課題のファイル名と、front matter の `from_uc`) |

#### この直しで足した ADR に書き足すとき

1 回の決定の直し (1 つの branch で、課題を順に直す) の中では、同じ決定への変更を 1 本の ADR にまとめる。
派遣文の「この直しで足した決定の記録」に ADR があり、今回の課題がその ADR と同じ決定を変えるなら、新しい ADR を足さない。

| 場面 | すること |
|---|---|
| 今回の課題が、この直しで足した ADR と同じ決定を変える (同じ既存の ADR を置き換えることになる。1 本しか持てない決定 (front matter に `checks`・`tiers`・`delivery` を持つ ADR) への変更は、必ずこれに当たる) | この直しで足した ADR に、`rules[]`・front matter・本文の背景 (今回の課題のファイル名) を書き足す。題は、足した後の決定の全体を言い切る形に直す。結果ファイルの `targets` には、その ADR を書く |
| 今回の課題が、別の決定を変える | 新しい ADR を 1 本書く (上の表のとおり) |

この直しで足した ADR は、まだ main に入っていない。書き足してよいのは、この ADR だけである (前からある ADR は、下の「置き換えの記録」の 2 項目のほかは変えない)。
この直しで足した ADR を、同じ直しの中で別の新しい ADR で置き換えない (置き換えの連なりができ、足した直後に無効になる記録が残る。進行役の検査 `checkAdrDiff.js` が落とす)。

### 手順 5: 置き換えの記録

既存の決定を置き換えるときだけ行う。

- 新しい ADR に `supersedes` を書く
- 旧 ADR は、front matter の `status: superseded` と `superseded_by` の 2 項目だけを変える

旧 ADR の本文と旧 `rules[]` は変えない (決定の履歴を残す)。
既存の ADR を、それ以外で変えない。

### 手順 5 の後: 機能への波及 (main マージ済みの UC と、作りかけの UC)

足した ADR に合わせて、機能のシナリオ・契約・実装を直す必要があるかを、ADR の `rules[]` と UC の一覧から判断する。
見る UC は 2 種類ある。

| UC | 見分け方 | 書いた課題の、その後 |
|---|---|---|
| main マージ済みの UC | `docs/requirements/use-cases.yaml` の `status: done` | 進行役が課題ファイルにし、次の自動選択がその UC をその段から開き直す |
| 作りかけの UC (この課題で上流に止めている機能) | 課題ファイルの front matter の `from_uc` | 進行役が課題ファイルにし、その機能を写し直した後に、戻し先の段の担当へ渡す (機能へ運ぶ課題)。その機能の中で直る |

直す必要がある UC は、UC ごとに引き継ぎファイルの `upstream_issues` に書く (戻し先 `target_step` は `scenario` / `contract` / `implementation` のうち直し始める段。`uc` にその UC の slug。`uc` が無いと、進行役は課題ファイルにできない)。
契約 (`contracts/**`) とシナリオは、この派遣では直さない (書き込みの範囲の外。決定に合わせた直しは、機能の担当が行う)。
書かなかった UC は、開き直しの推奨にならない (決定が変わっただけでは作り直さない)。

### 手順 6: 検証、索引、要約への追記

`validateAdr.js` → `genAdrIndex.js` を回す (段階②と同じコマンド)。
自分が足した ADR (と、置き換えで front matter を変えた旧 ADR) の違反は、PASS するまで直す。
この派遣で触っていない既存の ADR だけが落ちるときは、その ADR を直さない (手順 5 の「既存の ADR を変えない」が先に立つ)。
自分の変更を残したまま、結果ファイルへ `status: blocked`、`reason_kind: scope`、理由 (落ちた ADR と検査の出力の要点) を書いて止まる。
`genArchitectureDoc.js` は回さない (ティアを変えないので、図は変わらない)。

`_review-summary.md` は作り直さず、**追記する**。

| 追記する節 | 書くこと |
|---|---|
| 「作り方の決定」 | 足した ADR。置き換えなら、旧 ADR を置き換えた旨 |
| 「確認してほしいこと」 | 足した ADR の `confidence: low` の前提と、直した非機能グレード表の根拠を、1 行ずつ |

既存の行は、置き換えた ADR の行だけ直す。
それ以外の既存の行には、注記も足さない (足した ADR の行に「どの決定を補うか」を書けば足りる)。
追記しないと、要約を読む人に変更が見えない。
決定のレビューが、毎回「要約が古い」を課題にする。

### 手順 7: 結果ファイル

結果ファイルへ、次を書く。

- `status: applied`
- `targets`: 足した ADR のファイル名と、置き換えた旧 ADR。表を直したら `docs/nfr/nfr-grade.yaml`
- `reason`: 1 行
- `foundation_work`: この決定に合わせて基盤で要る作業の一覧 (下の「基盤で要る作業」)。無ければ空の配列 `[]`

道具の版を足す・変える決定では、段階②と同じに、手元の版を `localTools.js` で集めて比べる ([scripts.md](scripts.md) の「手元の道具の版」)。

結果ファイルは JSON のオブジェクト 1 つである。d2-run は、このファイルで分岐する。

| 欄 | 値 | 要るとき |
|---|---|---|
| `status` | `applied` (直した) か `blocked` (止まった) | 必ず |
| `reason` | 1 行の文 | 必ず |
| `targets` | パスの配列 (1 件以上): 足した・書き足した ADR、置き換えた旧 ADR、直した `docs/nfr/nfr-grade.yaml` | `applied` |
| `foundation_work` | `[{"what": "<作業の要点>", "issue": "<引き継ぎファイルの upstream_issues の id>"}]`。基盤で要る作業が無ければ空の配列 `[]` | `applied` |
| `reason_kind` | `plugin` か `scope` (手順 2 の表) | `blocked` |

例: `{"status": "applied", "targets": ["docs/adr/0016-x.md", "docs/adr/0013-y.md"], "reason": "…", "foundation_work": [{"what": "…", "issue": "ci-timeout"}]}`

受理は、次の 3 つで行う (報告文では判断しない)。終える前に、担当も同じコマンドで確かめる。使い方はここに書いたものが全部である (スクリプトの中を読まない。`node <skills>/d2-decide/scripts/checkAdrDiff.js --help` でも同じ使い方が出る)。

| コマンド | 確かめること | 出力と終了コード |
|---|---|---|
| `node <skills>/d2-decide/scripts/validateAdr.js docs/adr` | ADR の形 | exit 0 で PASS |
| `node <skills>/d2-decide/scripts/checkAdrDiff.js docs/adr --base <派遣文の「直しを始める前の commit」>` | この直しで足した ADR が、同じ直しの中で置き換えられていない | `{ok, added, violations}`。exit 0 よい / 1 置き換えが連なっている |
| `node <skills>/d2-decide/scripts/checkAdrDiff.js --result <結果ファイル> --handoff <自分の引き継ぎファイル>` | 結果ファイルの形 (上の表) と、`foundation_work` の `issue` がすべて「基盤で要る作業」のとおりに引き継がれていること | `{ok, errors}`。exit 0 よい / 1 足りない (`errors` を直す) / 2 ファイルが無い・読めない |

#### 基盤で要る作業

足した決定と基盤の成果物 (道具の設定・版の固定・CI の定義・hook・骨格・テストの土台など) が食い違ったまま確定するなら、その直しは必須である。作業ごとに次の 2 つを書く。後回しにできる改善は `blocking: false` の指摘として返し、`foundation_work` には入れない。

| 書く場所 | 書くこと |
|---|---|
| 引き継ぎファイルの `upstream_issues` | 戻し先 `foundation`、`blocking: true` の課題。直すファイルと内容を推奨の直し方に、直さないと決定と何が食い違うかを `blocking_reason` に書く |
| 結果ファイルの `foundation_work` | `what` (作業の要点) と `issue` (上の課題の `id`) |

実行設定 (`.distillery/config.yaml`) の欄が変わる分は、進行役が機械で見つけて課題にするので、ここに書かなくてよい。
実行設定に出ない作業 (lint の規則、道具の版の固定など) は、ここに書かないと基盤の直しが始まらない。
報告の本文にだけ「基盤で直す」と書かない (進行役は、報告文では判断しない)。

## mode=feedback: 読むもの

- 課題ファイル `docs/feedback/<issue>.md` (派遣文で渡す)
- `docs/adr/*.md` (既存の ADR と索引)、`docs/nfr/nfr-grade.yaml` (決定の根拠)
- `docs/requirements/use-cases.yaml` (main マージ済みの UC への波及を判断するとき)

## mode=feedback: 書くもの

- `docs/adr/NNNN-<slug>.md` (新しい ADR 1 本。置き換えなら旧 ADR の front matter 2 項目も)、`docs/adr/index.md` (genAdrIndex)
- `docs/nfr/nfr-grade.yaml` / `nfr-grade.md` (課題が非機能グレード表の誤りのときだけ)
- 結果ファイル `.distillery/logs/decide-<issue>.result.json` (派遣文で渡す)
- git は使わない (commit は d2-run が行う)

## mode=feedback: 完了報告

次のものだけを報告する。

- 結果ファイルの `status`
- 足した ADR と、置き換えた旧 ADR のパス
- `validateAdr.js` の結果 (blocked なら理由)
