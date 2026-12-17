# ④ UC の縦切り

UC を 1 つ、シナリオから main マージまで進める。

| 記号 | 意味 |
|---|---|
| `<run>` | `.distillery/runs/<slug>` |
| `<base_head>` | `runState.js status <run>` の `base_head` (有効な分岐元。写し直した後は写し直した先の main) |

## 始めるとき

新しい UC は branch を切る前に機能の最初の点検 (routing.md「機能の最初の点検」) を行い、上流の課題が無ければ git-delivery.md「UC branch の開始と再開」の 2 に従って `startFeature.js` で branch と run を作り、その後に `models_resolved` を記録する。
自動選択の結果に `postponed` があり `due: true` なら (人が途中で直すと頼んだときだけ)、上流の課題が 0 件でも、点検の手順の中で記憶に置いた指摘をまとめて直してから始める (routing.md「機能の最初の点検」の 4 と「記憶に置く指摘」)。`due: false` なら、記憶に置いた指摘では待たずに始める。
再開は `node runState.js status <run>` で次の段階を決める。
自動選択の結果に `pending_page` があれば (確認ページで止まった後)、その段の担当を派遣し直さず、人の答えを記録してから、その段の確認ページの次の手順へ進む (routing.md「確認ページの置き場と、止まった後の再開」)。

run を開いたら `mode_resolved {mode}` を記録し、`FB scan` の `carried` にこの UC があれば routing.md「上流で止めるとき」の末尾の段落のとおり `carried_issues` を記録して (`{"issues": <その UC の items>}` を `--data-file` で渡す) 戻し先の段の派遣文に添える。

## 全段に共通の決まり

- 各段階の done を書いたら `impl(<slug>): <stage>` で commit する (attribution 行を付ける。git-delivery.md「commit の attribution」)
- 各段の担当を受理するたびに引き継ぎファイルを処理する (routing.md)
- 前のステップの課題で巻き戻したら、巻き戻しの commit (routing.md「前のステップの課題」) をしてから、`runState.js status` の `next_stage` から続ける
- `runState.js status` の `deferred_issues` (巻き戻さずに先送りした課題で、その段がまだ done でないもの) は、その段の派遣文に添える
- 段の完了の記録 (`runState.js done <run> <段>`) に data を渡すのは、手順書が形を書いている段だけである: scenario (`{"feature": "<path>"}`)、scaffold (実装が既にあるときの `{"red_tiers": [...]}`)、deliver (`{"squash", "base_head"}`)。ほかの段 (contract・tier・contract-gate・integrate・verify・review・asbuilt) は、data なしで `node runState.js done <run> <段>` とする。段の結果 (指摘の件数・ゲートの結果・レビューの回数) は、その段の記録 (findings・`reports/gates.json`・レビューの結果・events) が持つ。done に書き写さない (スクリプトが done の中身を読むのは deliver だけで、ほかの段は、段が終わったことだけを見る)
- `runState.js done` / `event` の data は argv の JSON で渡す。長い JSON (日本語の一覧など) は `.distillery/logs/<name>.json` に書いて `--data-file <ファイル>` で渡す (argv と排他)
- 要求の差分で残った作業は ④ に持ち込まない (要求の差分が種類ごとの宛先に流す)

## モデル名の記録

開いた直後に、起動シーケンス 2 (startup.md) で解決したモデル名を記録する (as-built の生成情報とトークン集計で「どのモデルで実行したか」を示すため)。

`node runState.js event <run> models_resolved '{"session":"<このセッションのモデル名>","implementer":"<実装者の解決名>","verifier":"<Verifier の解決名>"}'`

値は **モデル ID だけ** (例 `claude-opus-4-7`)。別名の説明や注記を混ぜない (as-built の生成情報にそのまま出る)。

| 場面 | 扱い |
|---|---|
| 別名の解決先が分かっている | Agent ツールの別名 (`opus` 等) の解決先が分かっていれば (ハーネスの指示、過去の run の `models_resolved`、Verifier の報告) 最初から ID で書く |
| 別名の解決先が分からない | 分からないときだけ別名のまま書き、verify 段で Verifier の報告 1 行目 `model: <ID>` を得たら同じイベントを解決済みの ID で記録し直す (最後の models_resolved が有効) |
| 再開 | 再開時は、run の `models_resolved` に同じ ID が記録済みなら記録しない (別名しか無いときだけ解決済みの ID で記録し直す) |
| squash 済みで main マージの done が無い再開 (`merge=hold` で止めた後など) | 記録を main マージの 6 まで遅らせ、main マージの done と同じ commit に含める |

遅らせる理由: 追跡ファイルの `events.jsonl` が変わると feature が clean でなくなり、main へ取り込めない。

再開時や main マージ 6 で記録するときは、run の `models_resolved` に解決済みの ID があればそれを流用し、別名で記録し直さない。

## 段階の一覧

| 段階 | すること | done の条件 |
|---|---|---|
| **scenario** | シナリオを書かせ、網羅を検査し、レビューして、承認を記録する | 承認済み |
| **contract** | 契約を書かせ、検査し、レビューして、変わった生成物を分類する | slice が生成済み、`contract_changes` 記録済み |
| **scaffold** | step 骨格、red 単体テスト、機能が足した・変えた要素の契約テスト (保留) を書かせる | red baseline |
| **tier** | ティアごとに並列で実装させ (契約テストの保留を外して通す)、自分が 1 回だけゲートを回す | 全ティアの assumptions が ok、上の runGates で static / unit が pass、移行ファイルと共通の画面部品を足すだけにしている |
| **contract-gate** | 契約のゲートを回す (機能が使う要素ごとに、通った契約テストがあること) | contract まで pass |
| **integrate** | 結合させ、全段のゲートと、他 UC への回帰を回す | static から acceptance まで pass (受入基準 0 件の UC の acceptance は理由付きの `not_applicable`)、共有の補助を変えたなら回帰の相手 (main マージ済みの UC と開き直した UC) の uc-bdd も pass |
| **verify** | 実装のレビューを回して直してから、ティアごとに並列で検証させる | 実装のレビューを反証して直した、全ティアの findings が ok で blocker 0 |
| **review** | 人レビュー ([review.md](review.md)) | `review_approved` 記録済み |
| **asbuilt** | 実装の記録を作らせ、検査し、レビューする | as-built が生成済みで、残した節がそろっている (`checkAsBuilt.js` が ok) |
| **deliver** | main マージ ([main-merge.md](main-merge.md)) | `stages/deliver.done.yaml` が main にあり、`runState.js status` の `unfiled_issues` が空 |

verify と review の前提: `runGates.js --uc <slug> --check-record` が exit 0 (記録だけを検査する)。部分実行の後は
`runGates.js --uc <slug> --tiers <関与ティア>` で 1 回通し、全段の証跡を揃えてから verify に進む
(`--tiers` を省くと config の全ティアに unit が走り、UC に関与しないティア (テスト 0 件) で落ちる)。

## 段階ごとの手順

### scenario の手順

(④ 冒頭で切った branch の上で) sub `d2-implement mode=scenario`。

この節の `features/<業務>/<slug>.feature` は既定の置き場の表記で、設定に `testing.scenarios` があれば機能のシナリオのファイルはその `uc` の置き場にある (読み替えは d2-implement の scenario.md「置き場とタグの決まり」)。
派遣前の `git rev-parse HEAD` を作業の記録に控え、再派遣と再開でも同じ比較元を使う。受入の書き込み範囲は実行設定の `testing.scenarios.acceptance` で照合し、未追跡ファイルは `git status --porcelain --untracked-files=all` で個別に調べる。

`node <skills>/d2-implement/scripts/checkScenario.js features/<業務>/<slug>.feature --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml --uc <slug> --base <派遣前の commit>` を回し、結果 (JSON 1 行。`ok` / `missing` / `covered` / `unknown_tags` / `errors`) を読む。`acceptance_first: true` では、設定の `acceptance` に足した分も網羅に数える。既存の本文やタグが書き換えられた場合や、追加分に今の `@uc:<slug>` が無いか比較元の不足分以外が含まれる場合は受理せず担当に戻す。受入の置き場が無ければ UC の feature だけで網羅を判定する。

**`missing` (対応づかない受入基準) があれば ok の前に分岐する** (`missing` があると `ok: false` で exit 1):

- 執筆役の報告がそれを**他 UC の振る舞い**と判断していれば、**要求の課題にして止まる**: 執筆役が `<run>/issues/` に書いた下書き (`target_step: requirements`。無ければ d2-run が書く: 対応づかない受入基準と、どの UC の振る舞いか、受入基準の割り当ての修正案。割り当ての欄が無ければ「仕様を UC 単位に分ける」) で routing.md「上流で止めるとき」の手順で止める (scenario は done にしない。要求の差分で受入基準の割り当てか仕様を直した後、写し直して scenario から続ける)
- 執筆役が「この UC の振る舞い」と判断していれば (書き漏れ) 執筆役に差し戻す

`missing` が無く ok なら、次の順に進める。

1. シナリオのレビュー (`--point scenario`、対象は feature と受入の feature) を回す。レビューの修正後にも同じ比較元で受理の検査を回す
2. シナリオの確認 (問い: この振る舞いで合っているか。追加した受入のシナリオも含める。モードの規則で人に返す問いがあるときだけ確認ページで止まり、無ければ推奨で承認して記録。置き場と、止まるときの控えは routing.md「確認ページの置き場と、止まった後の再開」)。確認する内容を読む直前に `node runState.js scenario-evidence <run> --feature features/<業務>/<slug>.feature` の JSON を確認ページと同じ置き場の `<確認ページのパス>.evidence.json` に控える (推奨で承認するときも同じ置き場に控える)。
3. [シナリオの承認前の照合](#シナリオの承認前の照合) を通し、承認を `node runState.js scenario-approve <run> --feature features/<業務>/<slug>.feature --expect-evidence <JSON の控え>` で記録する。
4. `node runState.js done <run> scenario '{"feature": "<path>"}'`
5. `node <skills>/d2-common/scripts/genDocsReadme.js` で README のシナリオ列を更新し、`git --literal-pathspecs add -A -- docs .agents/memory .distillery/runs/<slug> <checkScenario の files の各パス>` → `git commit -m "req(<slug>): scenarios" -m "<attribution 行>"`

手順 3 の `scenario-approve` は、feature の bytes の sha256 と、`@uc:<slug>` を持つ受入 feature の指紋を計算して `scenario_approved {feature, feature_sha256, acceptance: {<path>: <sha256>}}` を書く。
受入の feature が無ければ `acceptance: {}`。受入のシナリオの置き場は実行設定から引く。
設定に `testing.scenarios` があるときは、受入の feature の値を、ファイルの bytes ではなく「`@uc:<slug>` を持つシナリオ」の内容の指紋にする (`acceptance_by: uc-scenarios`。同じファイルのほかの UC のシナリオが変わっても値は変わらない)。
進行役が自分で計算しない。

#### シナリオの承認前の照合

承認を記録する直前に、再開の場合も、派遣前に控えた同じ比較元で `checkScenario.js --base <派遣前の commit>` を回し直し、exit 0 を確かめる。
続けて `node runState.js scenario-evidence <run> --feature features/<業務>/<slug>.feature --expect-evidence <JSON の控え>` で、提示した feature と受入 feature のファイルの内容を照合する。
検査が落ちたら承認を記録せず、差し戻して検査を通してから確認をやり直す。中身が変わったか控えを読めない場合も古い答えで承認せず、新しい控えと確認ページを作って人に返す。答え待ちからの再開では通常の `page-open` で新しいページに差し替え、前のページの答えを引き継がない。

### contract の手順

sub `d2-contract mode=uc uc=<slug>`。

受理の検査: `compileContracts.js contracts --check`、`compileRdbSchema.js contracts --check`、`validateUcIndex.js contracts` が exit 0。

examples が書けずに止まったら、担当の引き継ぎファイルの前のステップの課題を routing.md で振り分ける (要求に戻すなら上流で止める)。

受理の後に契約のレビュー (`--point contract`、対象は `git diff <base_head> -- contracts/` の変わったファイル) を回す。

契約のレビュー後は、[契約の再生成](#契約の再生成) の条件に従う。

受理時に `node <skills>/d2-contract/scripts/classifyContractChanges.js --uc <slug> --base <base_head> --json` で変わった契約の生成物 (`--base` で commit 済みの変更も数える。写し直しの後は機能の変更が commit 済みになる)を own / other_uc / shared に分け、結果を done の `contract_changes` に書く (契約は UC 間で共有するので、enum の追加などで他 UC のテストや共有の型も書き換わる)

done を書く前に `node runState.js uc-tiers . <slug>` で関与ティアを `use-cases.yaml` に書き戻す (下記「関与ティアの決め方」)。

#### 契約の再生成

実行設定に載る契約カタログか、CLI 契約ごとのコマンドの提供ティアの集合が変わったときだけ、進行役が実行設定と一括チェックを作り直す。どちらも変わらない通常の機能では入力の commit も再生成も行わない。

初回はレビュー後に `genDocsReadme.js` を回して、生成の入力となる契約と、入口文書 `docs/README.md`・課題一覧 `docs/feedback/README.md` の差分 (削除も含む) を名指しで `impl(<slug>): contract inputs` に確定する。再開で今の契約の段の同名の commit があり入力が一致すれば、その同じ入力を使い、二重に commit しない。

確定した同じ入力と同じ版の生成器で [基盤と同じコマンド](stage-foundation.md#手順) の `genConfig.js` → `genCheck.js` を順に回す。中断後は、入力の commit と作業ツリーの入力が同じこと、[起動時の例外](startup.md#再開のときの例外) に従って同じ機能の正規の契約レビューの記録を除き、派遣の書き込み範囲外の変更が [基盤のスクリプト一覧](../../d2-foundation/references/scripts.md#スクリプトと生成物) にある 2 つの生成器の出力だけであることを照合し、書きかけの実行設定を引き継がないよう `git restore --source <入力の commit> --staged --worktree -- .distillery/config.yaml` で確定済みの実行設定を戻してから、派遣とレビューを繰り返さず同じ順で生成し直す。足場の派遣前に、生成物を名指しでステージして契約の段の commit に含める。

### scaffold の手順

sub `d2-implement mode=scaffold`。

受理の検査:

- 受理時に既存の非テストファイルを変えていないことを確かめる: `node <skills>/d2-common/scripts/checkScaffoldChanges.js` が exit 0 (subagent-template.md「受理時の検査」)
- `runGates.js --uc <slug> --tiers <関与ティア> --only unit --expect-red unit` が exit 0、dry-run で undefined step 0

**実装が既にあるとき** (`<run>/invalidated/` に、足場か tier の done の退避 `*_scaffold.done.yaml`・`*_tier.done.yaml` がある。巻き戻し・写し直しで、足場を 1 度終えた後に scenario か contract へ戻った run。ティアの実装の途中 (tier を done にする前) で巻き戻した run も入る: step 定義と red のテストが既にあり、実装が一部ある。開き直した UC の run (stage-requirements.md「やり直し」) も、コードが main にあるので同じに扱う):

- 派遣文に `実装が既にある。この段より前で変わったファイル: <git diff --name-only <前回の scaffold の done の commit>..HEAD -- features contracts の一覧>` を添える (前回の scaffold の commit は `node <skills>/d2-common/scripts/lib/runState.js scaffold-base <run>` の `commit`。載せ直した後は、載せ直しの前の feature の控えから引く (載せ直しは機能の commit を 1 つにまとめるので、今の branch の履歴には無い)。足場の commit が無い run (開き直した UC) は `<base_head>` が返る)
- red は、変わった振る舞いを実装するティアにだけ求める。担当の報告の「red を書いたティア」で `runGates.js --uc <slug> --tiers <そのティア> --only unit --expect-red unit` を回す
- 担当が「red を書いたティア: なし」(変わった振る舞いが無い。説明文だけの変更など) と報告したら、`--expect-red` を回さずに `runGates.js --uc <slug> --tiers <関与ティア> --only unit` が exit 0 (既存のテストが緑のまま) を確かめ、done に `red_tiers: []` を書く
- 既存の非テストファイルを変えていないことは同じに確かめる (契約の変更で既存の実装が合わなくなった分は、tier の段が直す)

### tier の手順

attempt = `currentAttempt`。関与ティア (下記「関与ティアの決め方」) ごとに sub `d2-implement mode=tier` を**同じメッセージで並列派遣** (model = implementer)。
実装者は runGates を使わず commands を直接回す (記録なし)。

受理時に `node <skills>/d2-implement/scripts/validateAssumptions.js record <run>/attempt-<n>/assumptions.<tier>.yaml --uc <slug> --tier <tier> --attempt <n>` を全ティアで実行し、全ティアの受理後に**自分が 1 回だけ** `runGates.js --uc <slug> --tiers <関与ティア> --upto unit` を回す (記録の単一 writer。runGates は gates.json をゲート名単位で置き換えるので、並列の実装者に回させると互いの記録を消す)。
落ちたティアは同じ attempt のまま再派遣する

続けて、移行ファイルを足すだけにしていることを確かめる: `node <skills>/d2-common/scripts/checkScaffoldChanges.js --migrations --base <base_head>` が exit 0
(機能の作業ブランチの土台にあった移行ファイルが、変わっても消えてもいないこと。移行ファイルの glob は実行設定の `test_db.migrations`。無ければ確かめるものが無いので通る)。
exit 1 なら、出たファイルを添えて DB の移行ファイルを持つティアを再派遣する (既にある移行ファイルを元に戻し、変更は新しい移行ファイルにする)。
移行ファイルを書くのは tier の段だけなので、ここで確かめる (契約のゲートは、移行を流した DB を契約と照合するので、その前に済ませる)

続けて、共通の画面部品を足すだけにしていることを確かめる: `node <skills>/d2-common/scripts/checkScaffoldChanges.js --ui --base <base_head>` が exit 0
(機能の作業ブランチの土台にあった `packages/ui/` の下のファイルが、変わっても消えてもいないこと。画面のティアの担当は、足りない部品を新しいファイルとして足せる。置き場が無ければ確かめるものが無いので通る)。
exit 1 なら、出たファイルを添えて画面のティアを再派遣する (既にあるファイルを元に戻す。既にある部品を変えないと解けないなら、担当が戻し先 `foundation` の課題を返す)。課題にはしない (差し戻しである)。
検証の後の「実装を直す」で tier をやり直したときと、verify の手順 3 でレビューの直しを commit する前も、同じ検査を回す (レビューの「足りない部品」の指摘は、画面のティアの担当が `packages/ui/` に足して直す。基盤への課題にしない)

### contract-gate の手順

`runGates.js --uc <slug> --tiers <関与ティア> --upto contract`。
契約の照合は既定の厳しさで回す (`--contract-elements` と `--contract-tests` を付けない): この機能が使う契約の要素ごとに、通った契約テストが 1 件以上あること。保留のままの要素は落ちる (基盤か scaffold が書いた保留を、提供するティアの担当が外していない)。
落ちたら `runState.js rewind <run> implementation` で tier に戻し、提供側ティアだけ再派遣する (落ちたのが static なら、下の「static の落ちの戻り先」の表で戻り先を決める。他ティアは下の carry-forward。上限の exit 3 は人に返す)

### integrate の手順

1. sub `d2-implement mode=integrate`
2. `runGates.js --uc <slug> --tiers <関与ティア> --from static` (落ちたら報告の分析に従い `rewind <run> implementation` で該当ティアを tier に戻す。static の落ちは、下の「static の落ちの戻り先」の表で戻り先を決める。verify / review / as-built はこの後なので、直した実装も検証と記録の対象になる)
3. 受理して done を書き `impl(<slug>): integrate` で commit する
4. 他 UC への回帰を回す (下)

差し戻しの後 (attempt ≥ 2) の扱い:
attempt ≥ 2 (差し戻しの後) も sub は**必ず派遣**する (ティアの入口や注入対象が変わっていれば結線の更新が要る)。
sub が「結線の変更は不要」と判断し、integrate.md の完了条件 (runGates `--from uc-bdd`、受入の網羅) を満たしたと報告すれば、`features/` に差分が無くても done にしてよい。done に `wiring_changed: false` を書く。

**他 UC への回帰は d2-run が回す**: 受理して done を書き `impl(<slug>): integrate` で commit した後、`git diff --name-only <base_head>..HEAD -- features/support features/step_definitions` (commit 済みの変更だけを見るので、commit の前に回さない) に変更があれば、回帰の相手 (`node runState.js regression-targets . --except <slug>` の全件。`status: done` の UC と、開き直した UC。開き直した UC は status が `planned` に戻るが、コードは main に残る) ごとに、そうでなくても contract の done の `contract_changes` に他の UC にも効く変更 (`also_used_by` の付いた own、`other_uc`、`shared`) があれば、その UC ごとに、`runGates.js --uc <他 slug> --only uc-bdd` を 1 つずつ順に回し (並べて回さない。シナリオの実行が同じ作業ツリーの資源を使う) (他 UC の `<run>/reports/**` は d2-run の runGates が書く。gitignore。as-built はその UC を次に回したときに作り直す)、落ちたら報告の分析に従い `rewind <run> implementation` で該当ティアを tier に戻す (integrate の write-set は自分の UC の reports だけなので、実装者には回させない)

上の `git diff` に渡す `features/support features/step_definitions` は既定の置き場で、設定に `testing.scenarios` があれば、その `steps`・`acceptance_steps`・`support` のフォルダを渡す。

### verify の手順

実装のレビューを先に回し、直しを終えてから検証役を派遣する。
レビューと検証を同時に回すと、レビューの直しで前提やコードが変わり、検証の結果が古くなって検証役を派遣し直すことになる。

| 順 | すること |
|---|---|
| 1 | 変更ファイルの一覧を書く |
| 2 | 実装のレビューを、ティアごとに順に回す |
| 3 | 指摘があれば反証して直させ、ゲートを回し直して commit し、一覧を書き直す |
| 4 | ティアごとに検証役を並列で派遣する |
| 5 | 受理する |

1. `node runState.js verify-list <run>` で、変更ファイルの一覧 `.distillery/logs/verify-<slug>-attempt-<n>.txt` と、変更前との差分 `.distillery/logs/verify-<slug>-attempt-<n>.diff` を書く (どちらも gitignore。件数で渡し方を変えず、**常に**ファイルで渡す)。
   結果の `uncommitted` が 0 でなければ、先に commit する (verify の前の段の変更が残っている。作業ツリーが clean の状態で検証させる)
2. 実装のレビュー (`--point implementation`) を、ティアごとに 1 依頼を順に回す: `reviewStep.js run --point implementation --targets-file <一覧> --tier <tier> --run <run>` (対象は一覧のそのティアの分。ティアのフォルダは実行設定から引く)。
   一覧にそのティアのフォルダで始まる行が 1 つも無いティア (契約の生成物だけが変わったティアなど) は、レビューを回さない (`reviewStep.js` は対象が無いと exit 2 で拒む)。`decisionLog.js add --run <run> --page page:review-skip:implementation-<tier> --question "実装のレビューを回すか" --answer "回さない (変更ファイルが無い)" --by rule` で残し、検証役は派遣する
3. 指摘があれば routing.md「縦・横レビュー」のとおり、そのティアの担当を「反証して直す」で派遣する。
   引き継ぎファイルの `refutations` に `accepted` が 1 件でもあれば (コードか前提が変わった)、全ティアで `validateAssumptions.js record` を回し直し、`runGates.js --uc <slug> --tiers <関与ティア>` で全段を回し直して pass を確かめ、`impl(<slug>): review fixes` で commit し、1 の `verify-list` を回し直す
4. ティアごとに sub `d2-verify` を**同じメッセージで並列派遣** (agent_type `distillery2:d2-verifier`、model = verifier)。派遣文に、変更ファイルの一覧のパス、変更前との差分のパス、実装者の固定指示のパス (`<skills>/d2-implement/references/tier-impl.md` の絶対パス。前提の照合先) を渡す。この attempt で、回し直しで通ったゲートがあれば (`<run>/reports/gates.failed-1.json` がある。下の「ゲートの回し直し」)、`回し直しで通ったゲート: <写しの絶対パス>` も渡す
5. 受理時の作業 (下)

一覧の中身:

- 変更ファイル = `<base_head>` から今の作業ツリーまでの差分 (`git diff --name-only <base_head>..HEAD` に、commit 前の変更と未追跡のファイルを足したもの) から `docs/README.md`・`docs/requirements/use-cases.yaml`・`docs/feedback/**` (どの UC も書く簿記のファイル) を除いたもの
- 「他 UC と共有する変更ファイル」の初期候補 = 変更ファイルと `docs/as-built/_system/traceability-index.json` の `ucs[<他の slug>].files` の共通部分 (他 UC の slug つき。追跡表が無ければ「なし」)

追跡表の files は各 UC が**変更した**ファイルなので、基盤から在る共通コードは拾えない。Verifier が import 元を辿って足す (viewpoints.md「他 UC への波及」)。

受理時の作業:

- 受理時に、ティアごとに `node <skills>/d2-implement/scripts/validateAssumptions.js verdicts <run>/attempt-<n>/findings.<tier>.yaml --assumptions <run>/attempt-<n>/assumptions.<tier>.yaml --uc <slug> --tier <tier> --attempt <n>` が exit 0 (引数は全部要る。前に、そのティアの `validateAssumptions.js record` が ok であること。verdicts は record の sha256 と照らす)
- 報告 1 行目の `model: <ID>` が models_resolved.verifier と違えば models_resolved を記録し直す
- blocker があれば `rewind <run> implementation` で該当ティアを tier に戻す (回数の上限は rewind が数える)
- findings の `upstream_issues` と `asks` も routing.md で振り分ける

### asbuilt の手順

1. `<run>/reports/asbuilt.json` があれば消し、`node runState.js set-aside-asbuilt-drafts <run>` で課題ファイルにしていない要約役の下書き (`issues/*_asbuilt_*.md`) を `invalidated/` へ移す
2. sub `d2-asbuilt` を派遣する (依存グラフの実態 → `extractAsBuilt.js` の抽出 → 要約 → `checkAsBuilt.js` の検査まで、要約役が通しで行う)
3. 受理時の検査をする (下)
4. 受理したら as-built のレビュー (`--point asbuilt`) を回し、`node <skills>/d2-common/scripts/genDocsReadme.js` (docs/README.md の UC 一覧に実装の記録を載せる。リンク切れなら exit 1)。commit

手順 1 の理由: 再開・差し戻しの後に前回の集計や下書きで受理しないため。
asbuilt を含む差し戻しの `invalidate --from` も同じく移す。

受理時の検査 (読むだけ):

- `node <skills>/d2-asbuilt/scripts/checkAsBuilt.js docs/as-built/<業務>/<UC>/index.md` が exit 0 (節がそろっている、「どう動くか」が案内だけである、要約ブロックの書式が合う)
- `<run>/reports/asbuilt.json` があり、`slug` が今回の UC、`attempt` が `runState.js status` の attempt と一致する
- 要約役の完了報告 (要約した 3 ブロックと引用したコード位置、課題の下書きの一覧) が届いている
- 一覧の下書きのファイルが `<run>/issues/` にあり、「下書きにした課題」と「下書きにしなかった行」の件数の合計が `checkAsBuilt.js` の出力の「課題の行」と同じ

どれかを満たさなければ d2-asbuilt に差し戻す。

要約役の完了報告を待つ理由: 抽出は前回の要約を残すので、成果物だけでは今回の要約を区別できない (subagent-template.md の例外)。
下書きの件数を照合する理由: as-built は人レビューの後なので、要約役が見つけた課題は下書きにして main マージ 1 の 3 で課題ファイルにする。

実態が取れないティアがあれば extractAsBuilt が実行設定から全ティアの「決定からの図」を描き、取れなかった範囲と理由を載せる。
未決の課題の数と表には、記憶にある対象の指摘も入る。既に記憶に置いた指摘は下書きの件数に入れず、下書きにしなかった行として照合する。
単体・契約テストの証跡は機能の一覧の関与ティアに絞る。

入口からの呼び出しと読み書きは、実装の記録に載せない (シナリオの実行を記録しない)。
main に取り込んだ後のコードを as-built-atlas で分析して見るもので、この流れには入れない。
実装の記録の段から結合の段へ戻す処理は無い。

### deliver の手順

[main-merge.md](main-merge.md) のとおり。
UC の課題を課題ファイルにし、squash して、main へ取り込む。
取り込み方は実行設定の `delivery` で決まる: `pr` (既定) は main マージの done を feature の上で commit して PR で取り込み、`local` は main へ ff merge して main の上で commit する。
UC はここで終わる (課題は次の起動の自動選択が戻し先で振り分ける)

## ゲートが落ちたとき

**ゲートの回し直し**: 記録付きのゲート (runGates) が落ちたら、コードも commit も変えずに同じコマンドを **1 回だけ**回し直してよい (順番や並列に左右される不安定なテストの切り分け)。**static は回し直さない** (検査器の決定論的な指摘で、順番や並列に左右されない。④ のどこでも同じ)。

| 順 | すること |
|---|---|
| 1 | 回し直す前に 1 回目の `<run>/reports/gates.json` を `<run>/reports/gates.failed-<n>.json` に写す (`<n>` は、この run で回し直した回の通し番号。既にある写しの次の番号で、前の写しを上書きしない。runGates は回し直した段を上書きするので、1 回目の `failed_tests` が消える) |
| 2 | 同じコマンドを 1 回だけ回し直す |
| 3 | 回し直して通ったら、先へ進む。ただし、不安定として流さない (同時実行や順序に左右される本体の不具合でも、回し直しで通る): 写しを消さず、verify の手順 4 の検証役の派遣文に `回し直しで通ったゲート: <写しの絶対パス>` を添える (回し直しで通った写しが複数あれば、すべてを 1 行ずつ) (検証役が、落ちたテストの経路をコードで読んで、原因を指摘に書く)。verify の後のゲートで起きたときは、verify へ戻さず、人レビューの確認ページに載せる。人レビューの承認の後 (main マージの前の作り直し) で起きたときは、取り込まずに、`node runState.js invalidate <run> verify "承認の後のゲートが回し直しで通った" --from` で verify 以降を退避して、verify からやり直す (承認も検証も、この落ちを見ていない。検証役に写しを渡し、人レビューをやり直す)。このやり直しは 1 つの機能につき 1 回である: やり直した後の承認の後にまた起きたら、取り込まずに止まって、落ちたゲートとテスト名を報告する。人レビューの確認ページと完了報告に、1 回目に落ちたゲートとテスト名 (写しの `failed_tests`) を書く |
| 4 | 2 回目も落ちたら落ちた扱い (推測で直さない・課題を外さない)。3 回目は回さない。1 で作った写しは消す (残る写しを、回し直しで通ったものだけにする) |

落ちた内容は出力をファイルに保存せず (headless では保存が拒まれる) gates.json の job の `output_tail` と `failed_tests` で読む。

**依存の脆弱性** (どの段階の runGates でも。ティアごとの `security` と生成物の鮮度の `generate` も、落ちたら job に `advisory` を残して通す。CI と hook は止める): static の quality が依存の脆弱性の指摘 (osv-scanner) だけで落ちたときは、runGates が通して job に `advisory` を残す (脆弱性情報の更新で UC と無関係に毎回落ちるため。CI は `commands.quality` をそのまま回すので、main の CI では落ちる)。`advisory` は止めずに、人レビューの材料と完了報告 (④ の main マージ) に載せる

**static の落ちの戻り先** (tier・contract-gate・integrate の runGates): 指摘の対象ファイル (`output_tail`) の書き込み範囲 (派遣表) で決める。

| 指摘の対象ファイルの範囲 | 戻り先 |
|---|---|
| あるティアの範囲 | 「tier の手順」「integrate の手順」のとおり (ティアの再派遣か attempt++) |
| integrate の範囲 (`features/step_definitions/**`・`features/support/**` など) | integrate の担当に差し戻す (attempt は上げない)。integrate をまだ派遣していない段 (tier・contract-gate) で落ちたら、同じ書き込み範囲で integrate の担当を派遣し、指摘だけを直させる (派遣文に `静的検査の指摘だけを直す派遣: <static の出力>` を添える。attempt は上げない。巻き戻さない。integrate の done は書かない。直した後に、進行役が落ちたゲートを回し直す) |
| 契約の範囲 (`contracts/**`。生成物は除く) | 契約の段へ巻き戻す: 戻し先 `contract` の下書き (対象のファイルと static の出力) を、進行役が `<run>/issues/` に書き (進行役のゲートで初めて見つかる落ちで、担当の引き継ぎファイルに無い。「起票は引き継ぎファイルからだけ」の例外)、routing.md「前のステップの課題」と同じ `runState.js rewind <run> contract --issue <下書き> --reason "<題名>"` で巻き戻す (下書きを `--issue` で渡さないと、取り込みのときに直し済みの課題が起票される。`rewind` の結果の `consumed_all` のファイルを、attempt が上がらなくても、次の契約の派遣文に添える。進行役は整形を直さない。static は回し直さない) |
| どの派遣の範囲でもない (依存の一覧・検査の設定・ワークフローなど) | main マージ 1 の 2 と同じく、推測で直さず材料を添えて止まる (人が feature に `impl(<slug>): <内容>` で commit して再開) |

## attempt を上げるとき

attempt++ は `runState.js rewind` が行う (done の退避と attempt-<n+1> の作成をまとめて行い、戻った回数を数える)。

| 巻き戻し先 | attempt |
|---|---|
| `implementation` | 必ず上げる (`tier` 以降の done を退避する) |
| `contract` / `scenario` | tier を終えた後 (tier の done がある) なら上げる。tier をもう一度回すので、前回の前提の記録と検証結果を上書きしないためである。tier の前なら上げない |

上がったかどうかは、`rewind` の結果の `attempt` と `runState.js status <run>` の `attempt` で見る (自分で数えない)。

| 順 | すること |
|---|---|
| 1 | 前 attempt に検証結果 (`<run>/attempt-<n-1>/findings.<tier>.yaml`) があれば、そのパスを tier の派遣に渡す (契約・シナリオへ巻き戻して attempt が上がったときも同じ。巻き戻しの間の段 (contract・scaffold) の派遣には、巻き戻しの課題の下書きを渡す) |
| 2 | 戻さないティアの assumptions は `node runState.js carry-assumptions <run> --tiers <戻さないティア>` で新 attempt に複製する (carry-forward。複製したファイルの `attempt` フィールドを新しい番号に書き換える。hash の対象外なので値は変わらない) |
| 3 | 複製後に全ティアで `validateAssumptions.js record <assumptions> --uc <slug> --tier <tier> --attempt <n+1>` を再実行して ok を確認してから verify に進む |

## 関与ティアの決め方

**関与ティアの決め方** (scaffold / tier / contract-gate / integrate / 全段の証跡の `--tiers` と派遣先に使う。正は 1 か所。`--tiers` にはカンマ区切りで渡す。例 `--tiers frontend,backend-api`):

- contract 段階の完了時に、`node runState.js uc-tiers . <slug>` で関与ティアを確定し、`use-cases.yaml` の該当行の `tiers` に書き戻す (d2-run の write-set)。以後はこの `tiers` だけを読む。
  決め方: `contracts/uc-index.yaml` のその UC の operations / messages / tables / commands が空でない種別の契約について、提供するティアと使うティアを集め、config の tiers の順に並べる。
  operations / messages / tables は `contracts.json` の provider と consumers、commands はその UC が使うコマンドの `tier` と `consumers` から引く。
  結果に `ambiguous` (同じ種別の契約が 2 つ以上ある) が出たら、contract の担当の報告と照らして `tiers` を確かめ、違えば手で直す
  使うティアは契約の単位で引く (その契約をどこかの機能が使えば入る)。この機能の `tiers_hint` に画面の見込み (frontend) が無い (要求が、この機能は画面を使わないと決めている) のに、結果に画面のティアが使うティアとして入ったら、`tiers` から画面のティアを外して手で直す (外すのは画面のティアだけ。提供するティアと、画面のほかの使うティアは外さない。`<D> add --run <run> --page page:uc-tiers:<slug> --question "画面を使わない機能の関与ティアから、画面のティアを外すか" --answer "外す" --by rule` で記録する)
  同じ理由で、次の 2 つも `tiers` から外して手で直し、同じ ID (`page:uc-tiers:<slug>`) で、外したティアと根拠を記録する (提供するティアは外さない):
  画面のティアが 2 つ以上あり、`docs/design/screens.yaml` でこの機能の画面を持たない画面のティア (根拠: この機能の画面の行と、画面のティアを分けた ADR) /
  表だけを使う側として入ったティア (`contracts.json` の表の契約の consumers) で、この機能の `tiers_hint` にその種類が無く、`uc-index.yaml` のこの機能に、そのティアが使う messages も commands も無いもの
- `tiers_hint` (要求段階の推定) は slice が無い間の仮値であり、slice と食い違えば slice を優先する
- red baseline は関与する全ティアが落ちなければ成立しない (unit コマンド未定義のティアがあれば fail)
