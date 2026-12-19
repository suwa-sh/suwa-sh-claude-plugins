# スクリプトの入出力

各スクリプトは `node <スキル>/scripts/<ファイル名> --repo <Git リポのルート>` で呼ぶ。全件で標準出力に JSON を 1 件出し、`ok: false` なら終了コードは 1。点検と写しの検査では `errors` に理由が入る。

YAML ライブラリが見つからない場合は、`adoptionState.js workspace --repo <repo>` が返す `directory` に `npm install --prefix <directory> --no-save yaml` で導入する。
`D2_YAML_MODULE` にモジュールの絶対パスを指定すると最優先で使う。指定がなければ、対象リポ、開発用リポ、プラグインのルート、`d2-common` の順に直下の `node_modules` で `yaml` を探し、見つからなければ同じ順で `js-yaml` を探す。どちらも見つからなければ作業用の置き場の `node_modules/yaml` を探す。解決した実体が探索先の `node_modules` 内にある場合だけ読み込む。すべて見つからない場合は理由と導入コマンドを表示して停止する。
要求と非機能の表は、distillery2 の読み取りで値が一致する書き方ならそのまま写す。アンカーや複数行の引用などがある場合は、同じ値を distillery2 が読める書き方で出力する。

`--source <仕様の置き場>` は絶対パスか、呼び出し元の作業ディレクトリからの相対パス。省略時は旧版の実装設定の `specs_root` を使い、その設定も無ければリポ内の `docs` を見る。引数または `specs_root` で指定した置き場から要求を読めないときは、リポ内の `docs` に切り替えずに停止する。`--ref <復旧用の Git 参照>` を付けると、実装リポにあった旧版のファイルをそのコミットから読む。別の仕様リポから読み込む場合は `--source` を引き続き渡す。

| ファイル | 追加の引数 | 主な出力 |
|---|---|---|
| `inspect.js` | `--source`。控えを作る場合は `--write-scope <JSON>`。変更する設定はファイルごとに `--allow-setting <リポ相対パス>` | `kind` は `documents-only`、`prepared`、`implemented` のいずれか。ほかに `source`、`repo`、`old_shape`、`dirty`、`copy`、`remove`、`retain`、`missing`、`cross_cutting`、`instructions`、`counts`、確かめていない項目の `unchecked`。控えを書いた場合は `scope.file`、`scope.commit`、`settings_files` |
| `copyDocuments.js` | `--source`、`--ref` | `files`、`count`、派生文書を再生成する `regenerate` の引数配列 (先頭はスキル群からの相対パス) |
| `copyUseCases.js` | 同上 | `files`、`count`、`missing` |
| `copyContracts.js` | 同上 | `files`、`count`、`mappings: {supplied, explicit_pairs, planned, completed}`。明示の範囲は `explicit_pairs: [[機能 ID, 契約の種類]]` |
| `tagScenarios.js` | 同上。先に `copyUseCases.js` で機能一覧を写し、担当が点検で挙がった欄を補う | タグを足した `files`、確認したファイルの `count` |
| `copyRecords.js` | 同上 | `files`、`counts`、承認判断のない判定の一覧 `notes`。現在の試行や人の承認を確かめられない場合は `errors` |
| `copyIssues.js` | 同上。下書きの登録は `--drafts requirements\|cross-cutting` | `files`、`count`。下書き登録では登録先の一覧 `registered` も返し、パスが衝突したときは一覧の `file` または `to` を更新する |
| `verifyCopies.js` | 同上。時点を `--phase copied\|final` で指定する。対象を絞る場合は `--only documents,use-cases,contracts,scenarios,records,issues` のうち検査する対象。シナリオの照合には `--ref` が必須 | `counts`、`errors`、比較を省略した理由の `skipped` |
| `verifyUnchanged.js` | `--source`、必須の `--ref` と `--scope <点検の JSON>` | 4 分類の `classified`、`changed_settings`、`new_files`、`errors` |
| `testResults.js` | 必須の `--mode capture\|compare` と `--reports <リポ相対の JSON>`。比較時は `--before <リポ相対の capture JSON>`。再実行後の比較には `--retry-reports <リポ相対の JSON>` も渡す | 控えは `version: 3`、`suites: [{suite, format, tests}]`、`total`。比較は `before`、`after`、`errors` と下の 5 一覧 |
| `removeLegacy.js` | `--source`、必須の `--ref` と `--scope <点検の JSON>`、一覧だけ出す `--dry-run` | `ref` のコミット ID、`dry_run`、対象の `files`、削除済みの `skipped` |

`files` は写しの処理が実際に書き込んだファイル。件数は読み込んだ成果物を数える。再実行で同じ内容があれば書き込みを省く。作成日が旧版にない課題では `created` を省く。
`inspect.js` と開始時の再点検は、旧版の `@atdd_...` が `Examples` に付いていれば該当ファイルと行を示して止まるため、Scenario の行へ移してから乗り換える。

受入が先にある構成のシナリオの一致検査は、設定の受入の置き場に対応するタグが無い受入基準の数を `counts.acceptance_without_scenarios` に返す。

## 起動と進行の記録

`node <skills>/d2-adopt/scripts/adoptionState.js <操作> --repo <リポのルート>` で呼ぶ。進行の記録を手で編集しない。
`begin`、`update`、`finish` は `--co-author "<attribution の値>"` を受け付け、値を渡すと作成する commit に `Co-Authored-By` を付ける。

| 操作 | 追加の引数 | 主な出力と使い方 |
|---|---|---|
| `workspace` | 引数なし | 対象リポの実体パスから決まる、リポと Git 管理領域の外の専用ディレクトリを用意し、絶対パスを `directory` に返す。同じ worktree では再開時も同じ場所を使う |
| `detect` | `--source <仕様の置き場>` | `action: normal\|adopt\|resume\|stop`。`adopt` に `source: {root, prefix}`、`stop` に `errors` (exit 1)。作業ブランチの記録と復旧用タグから乗り換えを見つける。リモートの main に取り込まれていれば片付けを返す。確認に一時ファイルが必要な場合はリポと Git 管理領域の外に置き、終了時に消す |
| `begin` | 同上 | 確認ページ 1 の承認後に呼ぶ。点検をやり直し、変更のない main から復旧用タグと最初の進行記録を持つ `adopt/legacy` を作って切り替える。手元か読み取れたリモートに同名ブランチがあれば止まる。リモートを読めない場合は push 時に確認する。再実行時は続きの記録を返す |
| `update` | `--step <完了した手順番号>` と `--pending-page '<JSON>'` のうち更新する欄 | この手順の成果だけを `git add` してから呼ぶ。ステージしていない変更や無視対象外の未追跡ファイルがあれば止まる。ステージした成果と進行記録を一緒に commit する。答え待ちはページ番号 `number` (2 または 3) と、`file` (ローカルの絶対パス) または `url` (http(s)) を持つ JSON。両方を指定できる。新規の記録はどちらも [回答待ちの手順・ページ番号・段・承認の問いの組](flow.md#ページ-23-の回答待ち) に従う。`file` を指定する場合は、`decisionLog.js page-open` の控えにある開いたページと同じ実在の通常ファイルを渡す。答えを処理したら `null`。URL も元のファイルも無いときだけ、同じ手順で開き直したページに書き直せる |
| `finish` | `--counts '<件数名と 0 以上の整数の JSON オブジェクト>'` | 手順 10 と回答待ちの処理を `update` で commit した後に呼ぶ。取り込み用の記録を作り、そのファイルだけを commit する |
| `integrate` | 引数なし | 手元で取り込む。作業ブランチの先頭の完了記録と作業ツリーが揃い、PR の控えが無いときに main を早送りする。`action: integrated, commit`。復旧用タグと作業ブランチは残す。リモートの main に取り込み済みなら片付けを案内する |
| `abort` | 引数なし | `{action: aborted, commit, left_untracked: [リポ相対パス, …]}` または `{action: unchanged}`。`begin` 前なら何もしない。開始後は開始場所、作業ブランチの利用状況、main と復旧用タグ、作業ツリーを確かめる。未 commit の変更や無視対象外の未追跡ファイルがあれば列挙して止まる。リモートを読めない場合や、main に取り込み済みの場合も止まる。リモートの同名ブランチが今回の履歴と確かめられた場合は、PR を閉じてリモートのブランチと PR の控えを片付けるよう案内する。出所が不明なら持ち主と用途の確認を案内する。取りやめを始めるときは Git の参照に記録し、main へ切り替えて手元の hook 設定を復元し、作業ブランチ、タグ、取りやめの印をまとめて削除する |

`resume` (開始・更新・取り込み用の記録への置き換えを含む) は `file`、`branch`、`state`、`next` を返す。 `next: abort` のときは `state` を省く。
`state` は作業ブランチの先頭の commit にある記録。各操作は JSON 1 行を返し、成功時は `ok: true`、失敗時は `ok: false, errors: [...]` (exit 1)。

| `next` | 続け方 |
|---|---|
| 手順番号 | その手順を続ける |
| `switch-branch` | 開始した worktree の変更のない main から `begin` を呼ぶ |
| `await-page` | `state.pending_page` の `file` または `url` が指す確認ページの答えを読む |
| `reopen-page` | URL もローカルファイルも無い。未回答のページは検査済み成果から開き直す |
| `finish` | 手順 10 が commit 済み。 `finish` に件数を渡す |
| `retry-update` / `retry-finish` | 作業ツリーかステージの記録が先頭の commit と違う。 `retry: {step, pending_page}` または `retry: {counts}` があれば、その値を使い中断した操作を再試行する。記録が読めない場合は `retry` が付かないので、中断時の引数を確認する |
| `integrate` | 完了記録が commit 済み。手元なら `integrate`、PR なら `deliverPr.js open\|merge` で取り込む。最初の push はリモートに同名ブランチが無いときに行う。やり直すときは控えにある送信先と、送信を許可した完了 commit をリモートの先頭と照合する。取り込み先の main が進んだ場合は、開始時の commit を作業ブランチの履歴に残したまま、main の変更を取り込んで再確認する |
| `cleanup` | リモートの main に完了 commit がある。`remote` にリモート名、`commit` に確認した完了 commit が入る。`node <skills>/d2-common/scripts/deliverPr.js merge <リポのルート> --branch adopt/legacy` で手元の main を早送りし、作業ブランチ、復旧用タグ、控えを片付ける。PR の控えが無くても呼べる。作業ブランチやタグの先頭が照合結果と違えば、その参照は残す |
| `abort` | 取りやめの途中なので `abort --repo <リポのルート>` で続ける。印がある間は開始・更新・完了・取り込み・PR の作成と取り込みを断る |

PR の作成では push 前に `.distillery/logs/pr/adopt__legacy.json` へ `status: creating`、送る `head`、送信先の照合値を控える。中断後は `open` を再実行する。開いた PR が確認できたら番号と URL を記録し、`status: open` に変える。

取りやめでは、作業ブランチから取り出した `.gitignore` の規則を照合し、その規則に当たる `.distillery/` 内の未追跡ファイルを片付ける。個人の Git 設定だけで管理外になっているファイルはそのまま残す。片付け後に main で `git status --porcelain --untracked-files=normal` が示す未追跡のパスを、フォルダをまとめた形で `left_untracked` に返す。再度始めるには、人が片付ける。切り替え先と衝突する無視対象のファイルは Git が保護する。

記録の保存先は Git 管理下の `.distillery/adoption.json`。
`version: 1`、`status: in-progress`、`kind`、`step` (最後に済んだ手順)、`branch`、`start_commit`、
`source_tag`、`source: {root, prefix}`、`hooks_path: {present, values}` (ローカル設定)、`pending_page`、`worktree` (開始場所の絶対パス) を持つ。
取り込み用の記録は `version: 1`、`status: completed`、`kind`、`source_tag`、`counts` を持つ。

Git の読み込み元では、存在確認・読み取り・列挙をコミットにある通常ファイルにそろえる。点検で要求、RDRA の `BUC.tsv` と `システム概要.json`、非機能の表を読めなければ止まる。文書の一致検査は、これらが移行先にあることも写しの一覧とは別に確かめる。

テストのレポート一覧は `[{ "suite": "工程名", "file": "レポートへの相対パス", "format": "tap" }]`。
結果へのパスは一覧のディレクトリから解決し、リポ内の通常ファイルから読み取る。
`format` の省略時は本文で形式を判定する。
0 件、名前や結果を特定できない場合、TAP の節の計画や JUnit の宣言が結果件数と合わない場合は控えを作れない。

各結果には `name` と `status` がある。
TAP は親を `kind: group` で区別し、親からの名前の配列を `path` に入れる。
JUnit は親 suite の階層・クラス名・テスト名を、Vitest/Jest はリポ相対のテストファイル名とテスト名を `path` に入れる。Vitest/Jest に親グループ名とテスト名が分けて記録されていれば、階層を維持する。
Cucumber の `path` には、仕様ファイルのリポ相対パス、機能名、シナリオ名、step の名前を記録する。ファイルや step の名前がない控えでは該当箇所は空にする。step の結果を確定できないときは工程名とシナリオを表示し、控えの作成と比較を止める。

比較は旧版の各工程で形式を照合し、テストの識別情報と結果を比べる。旧版のテストの欠落はエラーになる。総件数の差だけでは停止しない。各一覧は `{count, items}`。行は `suite`、`name`、記録にあれば `path` と `kind`、前後の結果 `before` と `after`（追加分は `status`）を持つ。

| 一覧 | 内容 |
|---|---|
| `retry_required` | 前は通り、後は落ちたテスト。空でなければ `ok: false` と exit 1。比較の `errors` が空なら、進行役が該当テストを 1 回再実行して比較を続ける |
| `flaky` | 後の初回だけ落ち、再実行で通ったテスト。行に `retry: "passed"` も入る |
| `previously_failed` | 前は落ち、後は通ったテスト |
| `added` | 後にだけあるテスト。追加分の結果で比較は止まらない。一括チェックで通常の合格条件を適用する |
| `ambiguous` | 同じ識別情報の件数が増え、後の結果が複数種類あるため旧版との対応を特定できないテスト。行の `before` は前の件数、`after` は結果ごとの件数。空でなければ比較は失敗し、該当する識別情報は `added` に含めない |

再実行のレポート一覧は通常の一覧と同じ形式とし、元と同じ工程名・レポート形式を使う。テストを選べない道具では、その工程全体のレポートを渡す。対象を一意に照合できない、または再実行の成功が確認できない場合は `errors` と exit 1 で止まる。前後とも失敗した同じテストは一致として扱う。

## 派遣と検査済み成果の控え

`dispatchState.js <操作> --repo <repo> --ref <復旧用タグ> --receipt <リポ相対の JSON>` で呼ぶ。控えは Git の管理外の `.distillery/logs/adoption/` に置く。

| 操作 | 引数 | 主な出力 |
|---|---|---|
| `capture` | `--kind dispatch` と、担当に許可する `--path <個別のパス>`、`--glob <Git の glob>` を必要な数だけ指定する。検査後は `--kind accepted` と成果ごとの `--path` を渡す。成果が本当に 0 件の場合は `--path` の代わりに `--empty` を渡す | `receipt`、`kind`、`head`、記録した `paths`。同じパスの異なる控えは上書きできない |
| `compare` | 共通の引数のみ | `kind`、`changed`、`errors`。派遣の控えとの比較は変更のうち `untracked` と `new_files` も返す。範囲外の変更、index や HEAD の変更、検査済み成果の不一致があれば `ok: false` と終了コード 1 |

## 点検で作る範囲の控え

控えの保存先には仕様の置き場の外にあるファイルを指定する。
仕様のディレクトリから Git のルートを求める。実装リポ内に入れ子になった別のリポも含め、別の Git リポにある場合はその実体ルートの外を指定する。
写しや削除の対象が別の仕様リポに入る場合も処理を止める。
削除と保護対象の検査では、点検した commit を指す `--ref` と同じ控えを渡す。

| 欄 | 内容 |
|---|---|
| `version` | 控えの形式の版。現在は `1` |
| `source` | 仕様を読む実体のルート `root` と、その中の相対パス `prefix` |
| `repo`・`commit` | 乗り換え先の実体パスと点検時の Git commit ID |
| `copy`・`remove` | 写すものの一覧と、削除を認める旧版の通常ファイルの一覧 |
| `settings`・`settings_files` | 点検で許可した設定ファイルのパス一覧 |

設定には、点検時の commit にある通常ファイルを 1 件ずつ指定する。
シナリオ、削除対象、[旧版の配置で保護するファイル](../scripts/lib/protected-layout.json)を指定すると点検が止まる。旧版の実装設定にあるティアのフォルダに本番コード・単体テスト・step 定義・データ移行の配置を当てはめる。
確認ページでは `settings_files` を 1 件ずつ表示する。
削除候補、シナリオ、指定した設定のいずれにも当たらない既存ファイルは、内容と実行属性を保護する。

| 実装リポで削除するもの | 出所の確かめ方 |
|---|---|
| 旧版の実装の置き場 `docs/impl` の `latest` 直下にある設定・機能一覧・契約 lock・準備完了の記録 | 旧版の実装設定と機能一覧があり、旧版が定めた名前のファイルが点検時点に存在する |
| 機能ごとの状態、入力の控え、段の完了・前提・検証の記録 | 旧版の機能一覧に ID があり、その機能の状態が読め、記録のパスが旧版の規約に合う |
| 実装イベント | 旧版の実装の置き場にある `events/<ID>/event.yaml` のイベント ID が親フォルダと一致し、種類が記録されている |
| `docs/dev-rules` の開発ルール | 旧版 bootstrap が配った原本と名前・SHA-256 が一致する |

仕様の置き場が別の場合、実装リポの同名の文書やローカル編集済みの開発ルールは保持し、旧版の置き場と重なるものは `retain` に出す。

## 写しを照合する時点

| `--phase` | 照合するもの |
|---|---|
| `copied` | 旧版で確定した機能一覧の欄と未着手の契約対応。点検が挙げた未確定の欄は、補完前または妥当な補完後の値を受け付ける |
| `final` | 未確定だった欄の補完。旧版に明示の対応がある機能と契約種別の組ごとに、予定に残る分は 5 項目、正本へ移した分は正本の形式で照合する。API カタログは HTTP・非同期だけを照合する |

旧版に明示の対応がない場合は契約対応の比較を省略し、理由を `skipped` に出す。
文書だけの乗り換えで機能一覧が無い場合も、最後の検査に比較を省略した理由を出す。

`contracts/planned/` 以下には、旧版の契約を読み込み元のルートからの相対パスで置く。旧版の機能一覧にある明示の対応 `contract_elements: [{contract, element}]` と、契約カタログ `contracts.json` の `provides` / `consumes` を拾う。未完了分を `uc-index.yaml` の `version: "1.0"` と `mappings: [{uc_id, contract, element, role?, tier?}]` に書く。完了済み分も同じ欄で標準出力の `completed` に返す。
カタログがある場合は、各機能の `provides` と `consumes` が配列であることを確かめる。

## 完了済み機能の証拠

`.distillery/runs/<slug>/adopted/` に現在の試行の証拠を元のバイト列で保管する。

```text
adopted/
  index.yaml
  events/<承認イベントID>/event.yaml
  tiers/<ティア>/S4_tier-impl.<ティア>.assumptions.yaml
  tiers/<ティア>/S4_tier-impl.<ティア>.done.yaml
  tiers/<ティア>/S5_verify.<ティア>.findings.yaml
  tiers/<ティア>/S5_verify.<ティア>.done.yaml
```

| 索引の欄 | 内容 |
|---|---|
| `uc_id`、`attempt`、`tiers` | 旧版の機能 ID、試行番号、関与ティア |
| `files` | コピーしたファイルの `path`（索引からの相対パス）と `sha256` |
| `assumptions`、`verdicts` | 前提と検証判定の件数 |
| `decisions` | `tier`、`id`、旧版での `decision` の一覧 |
| `without_decision` | 承認判断がない判定の `tier` と `id`。点検では `missing.assumption_decisions` に機能 ID を添えて表示する |

`stages/deliver.done.yaml` の `adopted_from` に `kind`、`uc_id`、`review_event`、`attempt`、機能の実行フォルダから索引への相対パス `index: adopted/index.yaml` を書く。
旧版から起こす印の `adopted_from.kind` は `distillery-impl`。distillery2 で機能を取り込んだ commit を指す `squash` と `base_head` は省く。
一致検査は旧版からファイルと索引を照合する。移行先のすべての実行フォルダで `attempt-*` の混入を検査し、完了印を持つ機能は旧版の完了済み機能と一致させる。
承認判断の件数は `counts.legacy_decisions` に出す。
[旧版の記録の点検範囲](legacy-evidence.md) は `inspect.js` の `unchecked` とあわせて確認ページに示す。

## 旧版の形

[旧版の形の検査表](../scripts/lib/current-shape.json) の `guide` が、旧版の変更ガイドの導入版と項目を示す。点検の `old_shape` に読めないファイルや不一致の理由が出る。機能別の詳細仕様・契約要約・切り出し・仕様イベント内の欄の版は入口条件に含めない。

| 入力 | 条件と旧版の変更ガイド |
|---|---|
| 要求・RDRA・非機能の表 | コピーに必要なファイルと欄の形。旧版の対応表に該当する変更項目なし |
| HTTP・非同期の分割契約 | カタログ、入口、正本の参照先ファイル、まとめのローカル参照先（同一ファイル内を含む）、正本とまとめの操作・型・非同期のメッセージとチャネルの名前の集合。distillery 1.10.0 API-CATALOG、1.11.0 HTTP-SPLIT、1.12.0 ASYNC-RDB-SPLIT、1.13.6 API-DIRECTORIES |
| 分割 DB | 入口・領域正本・所有索引・bundle の表と構造の対応。distillery 1.12.0 ASYNC-RDB-SPLIT、1.12.1 RDB-OWNER-INDEX |
| DB の文字列列 | RDRA の状態・バリエーションに値があり `enum` が無い列の候補を `missing.rdb_enum_candidates` に出す。distillery 1.15.0 RDB-ENUM |
| 実装設定と契約 lock | 宣言の ID・種別・入力パスと実ファイルのハッシュ、読み取り範囲・生成物。distillery-impl 0.13.2 UC-CONTRACT-SLICE、0.13.3 LATEST-HTTP-SOURCE、0.13.4 ASYNC-RDB-SOURCE、0.13.5 RDB-OWNER-READ、0.13.7 API-SOURCE-PROBE |
| 機能一覧・シナリオ | 機能 ID、関与ティア、受入の割り当て、機能・ティアのファイル名と確定した `branch_slug` の一致。distillery-impl 状態スキーマと 0.14.1 BDD-FEATURE-SLUG |
| 実装・検証・承認の記録 | 現在の試行・各ティアの完了・人の承認と指紋。distillery-impl 0.13.0 ASSUMPTION-EVIDENCE |

準備の完了条件は旧版 `dist-impl-bootstrap/SKILL.md` に沿う。

| 段 | 省略できる条件 |
|---|---|
| P1 事前点検、P2 設定、P3 骨格、P4 契約 | 省略不可 |
| P5 UI | 実装設定で `has_design_system: false` かつ取り込み元の Storybook が無い場合 |
| P6 CI、P7 受入 | 省略不可 |

## 担当の成果の受け取り

`node <skills>/d2-adopt/scripts/checkHandoff.js <検査> --repo <Git リポのルート> --ref <復旧用参照>` を回す。仕様の置き場が別なら、点検と同じ `--source <仕様の置き場>` を付ける。標準出力に JSON を 1 件出す。失敗は `{ok: false, errors: [最初の誤り]}` と終了コード 1。ファイルは書き換えない。

| 検査 | 担当の手順 | 入力と成功時の `counts` |
|---|---|---|
| `decisions` | [決定](adopt-decide.md) | `docs/adr/adoption-map.json` と ADR。元の `decisions` と `rules` の件数 |
| `contracts` | [契約](adopt-contract.md) | 予定の元ファイル、移管の表、機能の対応、正本を作った場合はカタログの入口と分割ファイル。`moved`、`pending`、`db_items` (共通と DB の項目)、`unmapped_db_items` (元の項目に対応する行が無い件数) |
| `cross-cutting` | [全体横断文書](adopt-contract.md#全体横断文書) | 点検と同じ一覧、行き先の表、コピー先、決定の対応表、登録済みの課題。全体の `files` と `copies` |
| `screens` | [画面](adopt-design.md) | 旧版の画面一覧と Storybook、写した Storybook、`screens.yaml` と機能一覧。元の `screens` と `files`。新旧とも画面一覧と Storybook の成果が無い場合は `ok: true`、`counts: {screens: 0, files: 0, applicable: false}` |
| `instructions` | [基盤](adopt-foundation.md) | 旧版のスキル名と復旧用参照から求めた削除予定パス。検査した指示ファイルの `files` |
| `issues` | [要求](adopt-requirements.md) | 下書きの一覧と登録済みの課題。 `issues` |

[実装の記録](adopt-asbuilt.md) は、証拠の `verifyCopies.js --phase final --only records` と通常の `checkAsBuilt.js` で受け取る。

`verifyCopies.js` の契約の照合は、担当が後から書く移管の表と横断文書の行き先の表を別に扱う。旧版から写したファイルは全件を照合し、2 つの表は `checkHandoff.js` で確かめる。

### 契約の検査を回す時期

[通常の検査の実行条件](../../d2-common/references/contract-tests.md#正本を検査する時期) に従う。

| 場合 | 乗り換え時の予定の契約・移管の表・予定の対応の照合 | 通常のコンパイル・正本の対応表の検査 |
|---|---|---|
| 文書だけ | 回す。要素は全件 `planned`。共通・DB の項目は `{file, pointer}` の行の全件一致を照合する | 次回の基盤の段で正本を作ってから通常の検査を回し、`contract-items` で共通・DB の項目の行き先と値を照合する |
| 準備まで | 回す。共通・DB の項目の行き先と値、移した表の正本も照合する | 正本を作った段で回す。乗り換えで作った場合は予定との照合の前に回す |
| 実装あり | 回す。共通・DB の項目の行き先と値、完了済みの機能の要素と既存の移行ファイルが作る表の正本も照合する | 正本を作った段で回す。乗り換えで作った場合は予定との照合の前に回す |

基盤の契約担当は `node <skills>/d2-adopt/scripts/checkHandoff.js contract-items --repo . --base <骨格の着手前のcommit>` を回す。比較元は予定の契約を取り込んだ後の commit。成功時の `counts` は `{db_items, unmapped_db_items}`、`unchecked_details` は `db_adr_meaning`。失敗と終了コードは受け取りの検査と同じ。

通常の検査は次を回す。パスは対象リポのルートを基準にする。

| 成果 | コマンド | 結果 |
|---|---|---|
| 決定・非機能 | `node <skills>/d2-decide/scripts/validateAdr.js docs/adr --json` と `node <skills>/d2-decide/scripts/validateNfrGrade.js docs/nfr/nfr-grade.yaml --json` | `status: pass` |
| 契約・DB・機能対応 | `node <skills>/d2-contract/scripts/compileContracts.js contracts --check`、`node <skills>/d2-contract/scripts/compileRdbSchema.js contracts --check`、`node <skills>/d2-contract/scripts/validateUcIndex.js contracts --json` | compile は終了コード 0、対応は `status: pass` と `errors: []` |
| 画面 | `node <skills>/d2-design/scripts/validateScreens.js docs/design/screens.yaml --app docs/design/storybook-app/src --use-cases docs/requirements/use-cases.yaml --json` | `status: pass` と `errors: []` |
| 基盤 | `node <skills>/d2-foundation/scripts/checkFoundation.js --base <派遣直前のcommit> --handoff <引き継ぎ> --cwd .`、`verifyUnchanged.js --repo . --ref <復旧用参照> --scope <範囲の控え>` | 基盤の検査ごとの結果と終了コード 0、保護の検査は `ok: true` |
| 実装の記録 | `node <skills>/d2-asbuilt/scripts/checkAsBuilt.js 'docs/as-built/<業務>/<機能>/index.md'` | 節・要約ブロック・課題の行の件数と終了コード 0 |
| 機能の一覧 | `node <skills>/d2-requirements/scripts/validateUseCases.js docs/requirements/use-cases.yaml docs/requirements/requirements.yaml --json` | `status: pass` |

### 確認ページに渡す結果

成功時は `{ok: true, counts, errors: [], unchecked, unchecked_details}` を出す。`unchecked` は [確認ページで扱う項目](handoff-coverage.md) の文字列配列。検査ごとに次の件数と一覧を確認ページに載せる。

| 検査と確認ページ | 件数の出力 | 一覧の出力・成果物 |
|---|---|---|
| `decisions`、2 | `counts.decisions`、`counts.rules`、`review.merged_rules.count`、`review.merged_decisions.count` | `docs/adr/adoption-map.json` の `decisions` と `rules`、`review.merged_rules.items`、`review.merged_decisions.items` (複数の元の決定をまとめた決定の記録) |
| `contracts`、3 | `counts` と各 `unchecked_details.*.count` | `contracts/planned/transfers.json` の `elements` から移行の根拠、文書だけの場合は `db_items` から基盤に引き継ぐ項目、各 `unchecked_details.*.items` から補った対応・一意に決まらない名前・対応の無い要素・ADR に組み直した項目 |
| `cross-cutting`、1 と 3 | 1 は `inspect.js` の `cross_cutting` の長さ。3 は `counts.files` と `counts.copies` | 1 は `inspect.js` の `cross_cutting`。3 は `contracts/planned/cross-cutting.json` の行き先、規則 ID、理由、課題のパス |
| `screens`、3 | `counts.screens` と `counts.files` | `docs/design/screens.yaml` の `screens` から画面名、元の名前、`story`、`variants` |
| `instructions`、3 | `counts.files` は検査した件数。変更件数は復旧用参照との指示ファイルの差分から数える | 変更した `CLAUDE.md`・`AGENTS.md` のパスと差分 |
| `issues`、3 | `counts.issues` | `docs/requirements/adoption-issues.json` から `file`、`title`、`evidence`、`from_uc` |
| 実装の記録、3 | `verifyCopies.js --phase final --only records` の `counts.records`、`counts.legacy_decisions` と、機能ごとの `checkAsBuilt.js` の件数 | 完了済みの機能一覧、各実装記録の旧版の証拠への参照と `adopted/index.yaml` |

`contracts` の `unchecked_details` には `contract_uses`、`contract_source_names`、`contract_elements_without_source`、`db_adr_meaning` がある。ほかの 5 検査では `unchecked_details` は空のマッピング。

点検が `migration_files` に列挙するファイルを、既存の DB 表を移す根拠に使う。規約への参照は正本の契約を作った後にも `cross-cutting` で照合する。
