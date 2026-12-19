# distillery2 のスクリプトが作るもの (基盤の段)

基盤の段で、言語に依存しないものは distillery2 のスクリプトが作る。進行役 (d2-run) が直接回す。基盤の担当は回さない。
回す順と、派遣・受理との前後は、進行役の基盤の段の手順書にある。ここは、スクリプトごとの読むもの・書くものと細目を書く。

## スクリプトと生成物

スクリプトは `<skills>/d2-foundation/scripts/` にある (別のスキルのものは、表に置き場を書く)。`--cwd <repo>` で対象リポを指す。どれも、再実行して安全である。

| スクリプト | 読む | 書く | `--check` |
|---|---|---|---|
| `genRules.js --adr docs/adr --out docs/rules --cwd <repo>` | `docs/adr/*.md` (`rules[]`・`tiers[]`・機械チェックの `checks.repo.arch`)、`references/rule-templates/` | `docs/rules/{index,common,testing,tier-<kind>}.md` | ある |
| `genArchTests.js --adr docs/adr --out .dependency-cruiser.cjs --cwd <repo>` | `docs/adr/*.md` (`rules[].arch_test`・`checks.repo.arch`) | `.dependency-cruiser.cjs` (`dependency-cruiser` を選んだときだけ) | ある |
| `genConfig.js --adr docs/adr --contracts contracts/contracts.json --out .distillery/config.yaml --cwd <repo>` | `docs/adr/*.md` (`tiers[]`・`checks`・`delivery`・`testing`)、`contracts/contracts.json`、`contracts/**` (CLI 契約の提供ティアをまとめから読み、まとめが無ければ正本から読む) | `.distillery/config.yaml` | 無い |
| `configDrift.js --cwd <repo> [--file-issue [--chain-from <課題ファイル>]]` (決定の差分の終わりに回す) | `docs/adr/*.md`、`contracts/contracts.json`、`.distillery/config.yaml` | 実行設定は書かない (一時の出力は `.distillery/logs/config-drift/`。git 管理外)。`--file-issue` で差があるときだけ、基盤への課題 `docs/feedback/<ts>_decide_config-drift_config-drift.md` (既にあれば書かずに、その課題を結果の `issue` に返す) | 無い |
| `genCheck.js --cwd <repo>` | `.distillery/config.yaml` | `scripts/check.mjs`、`.githooks/commit-msg`、`.distillery/distillery2.lock.json`。`git config core.hooksPath .githooks` も入れる | ある |
| `genGitignore.js --cwd <repo>` | `.gitignore` | `.gitignore` の管理ブロック (ほかの行は変えない) | ある |
| `<skills>/d2-decide/scripts/genArchitectureDoc.js docs/adr docs/adr/architecture.md --contracts contracts/contracts.json --rdra docs/requirements/rdra requirements=docs/requirements contracts=contracts --cwd <repo>` | `docs/adr/*.md`、`contracts/contracts.json`、`docs/requirements/rdra/**` | `docs/adr/architecture.md` (構成図) | 無い |
| `importUi.js --from docs/design/storybook-app --cwd <repo>` | `docs/design/storybook-app/src/` (d2-design の出力) | `packages/ui/**`、`packages/ui/.imported.yaml`、`packages/ui/entry.css` | 無い |
| `<skills>/d2-common/scripts/genDocsReadme.js --cwd <repo>` | 要求・決定・契約・シナリオ・課題の一覧 | `docs/README.md`、`docs/feedback/README.md` | ある |

`genConfig.js` と `genCheck.js` は、各出力を同じフォルダの一時ファイルに書き切ってから置き換える。書き込みや置き換えに失敗したら一時ファイルを消し、強制終了で残った一時ファイルは同じ生成器の再実行で片付ける。

基盤の担当が回すスクリプトは、受理の検査 (`checkFoundation.js`)・入口の文書 (`genDocsReadme.js`) と、壊して確かめる写しを作る `breakCopy.js --name <名前> --cwd <repo>` (読む: 作業ツリー。書く: `.distillery/logs/break-check/<名前>/`。git 管理外) である。

生成物の先頭の `basis:` の行は、その生成物がどの入力 (最後に commit した commit) を基に作られたかの記録である。
入力を commit してから生成する (未 commit の入力から作ると、basis が空になり、後で古さを検出できない)。

| 決まり | 内容 |
|---|---|
| 生成物を手で直さない | 直したい変更は、入力 (決定の記録・契約・画面の見本) に戻す。基盤の担当が生成物を変えると、受理の検査が落とす |
| 手書きのファイルを上書きしない | 出力先に `basis:` の行の無い手書きのファイルがあると、`genConfig.js` と `genRules.js` は上書きせずに exit 1 を返す。潰すときだけ `--force` を付ける |
| 決定論 | 同じ入力と同じ git の状態なら、同じ出力になる |
| 鮮度 | 一括チェックの「生成」の観点が、`--check` のあるものを回す (CI と hook)。表は `<skills>/d2-common/scripts/lib/generators.js` にある |

## 開発ルール (genRules.js)

開発ルールは、決定の記録の `rules` と、どの言語・どの構成でも同じひな形 ([rule-templates/](rule-templates/)) だけから作る。
言語や道具に固有の文は、ひな形にもスクリプトにも持たない。言語に固有の決まりは、決定の担当が決定の記録の `rules` に書き、「決定ごとのルール」に出る。
ひな形の文と決定ごとのルールが食い違うときは、決定ごとのルールを正とする (生成物にもそう書いてある)。

## 依存の向きの検査の道具 (genArchTests.js)

機械チェックの決定の `checks.repo.arch` で、作る生成物が決まる。書いていなければ `none` である (言語ごとの既定は無い)。

| `checks.repo.arch` | 作る生成物 | 検査のコマンド (`commands.arch_test`) |
|---|---|---|
| `dependency-cruiser` | `.dependency-cruiser.cjs` | JS/TS の import を見る。道具そのものは、基盤の担当が導入する。tsconfig の場所と、検査から外すフォルダは渡さない |
| `{cmd: "npx depcruise --config .dependency-cruiser.cjs --ts-config <tsconfig> --exclude \"<外すフォルダの正規表現>\" --output-type err {tier_dirs}"}` | `.dependency-cruiser.cjs` (コマンドが生成物の名前を含むので作る) | tsconfig の別名 (paths) を使う構成・ビルドの出力がティアの中に残る構成・共有のフォルダも見る構成は、この形で引数を渡す |
| `[dependency-cruiser, {cmd: "..."}]` | `.dependency-cruiser.cjs` | 並べた分を回し、どれかが落ちれば落ちる |
| `{cmd: "..."}` | 作らない | 決定の記録に書いたコマンド (道具と設定は、基盤の担当が置く) |
| `none` | 作らない | 回さない。開発ルールの「依存の向き」の表は、レビューで確かめる決まりになる |

選ばなかったのに生成物が残っていたら、`genArchTests.js` が消す。
文字ベースの検査 (`text`) は 0.5.0 で外した (言語ごとの読み方を、プラグインに持たない)。書いてあれば、`validateAdr.js` と `genConfig.js` が誤りにする。
JS/TS 以外の言語は、その言語の道具を `{cmd: "..."}` で書く。

## 一括チェックと hook (genCheck.js)

`scripts/check.mjs` は、実行設定のコマンドを 6 つの観点 (生成・整形・lint・ビルド・テスト・セキュリティ) の順に回し、落ちたものを最後にまとめて exit 1 を返す。
手元のゲート (`runGates.js`) と同じ実行設定からコマンドを取る。

| 呼び方 | 回すもの |
|---|---|
| `node scripts/check.mjs --mode ci` | 全ティア・全観点。CI の定義が、PR ごとに絞らずに 1 回呼ぶ (CI の定義は基盤の担当が作る) |
| `node scripts/check.mjs --mode hook` | commit するファイルに関わるものだけ。`.githooks/commit-msg` が呼ぶ |

- ci は、テスト用の DB (実行設定の `test_db`) があれば、契約テストとシナリオの前に 空の DB を用意する → 移行を流す を回し、最後に止める。
- ci は、機能のシナリオと受入を、ゲートと同じコマンド (実行設定の `commands.uc_bdd`・`commands.acceptance_api`・`commands.acceptance_browser`) のまま、機能ごとに `{slug}` を入れて回す。道具ごとの引数は読み替えない。
  - 機能の一覧は、機能のシナリオの置き場 (実行設定の `testing.scenarios.uc`) にあるファイルの、タグ `@uc:<slug>` から取る。基盤の見本のシナリオも同じ置き場にあるので、機能と同じに回る。受入のシナリオの置き場だけにあるタグは数えない
  - タグが 1 つも無ければ、落とす (`FAIL [test] scenarios`。置き場を理由に出す)。基盤は見本のシナリオを必ず置くので、基盤ができた後にタグが 0 なのは、シナリオのファイルかタグが消えたときである。基盤の担当は、見本のシナリオ (作るものの 4) を置いてから、一括チェックを絞らずに回す (受理の検査が回す)
  - 取り込み済みの機能には、その機能のタグを持つ機能のシナリオが 1 本以上必要 (無ければ FAIL [test] scenarios delivered)。取り込み済みの機能は、完了の記録 (.distillery/runs/<slug>/stages/deliver.done.yaml) があるものである。見本のタグが残っていると「タグが 0」にはならないので、機能ごとに照合する。取り込み中の機能は、完了の記録と同じ作業ブランチにシナリオがあるので落ちない。開き直した機能は、run を退避するので数えない
  - 機能の一覧で、slug が一意で、その機能に受入基準 0 件と理由 (acceptance_ids: [] と no_acceptance_reason) が記録されていれば、その機能の受入を省く。機能で絞れない受入は、回す機能がすべて対象外のときだけ省く。機能のシナリオの確認と実行は省かない。
  - 実行設定にコマンドが無い観点は回さない (ブラウザの受入 `acceptance_browser` を `none` にしたとき。機能のシナリオと受入は `none` にできない)
- コマンドの `{report}` は、管理外の置き場 (`.distillery/logs/check/` の下の絶対パス) に置き換える。機能のシナリオ (`uc_bdd`) は標準出力のリダイレクト (`>{report}`) も保持する。取り込み済みの機能ではレポートを読み、通ったシナリオが 1 本以上あることを確かめる。`{report}` が無ければ、機能のシナリオのファイルで確認する。終了コードで判定する他のコマンドは `>{report}` を外して結果を画面に出す。残ったレポートは、落ちたときに末尾を画面に出す。
- hook でコミットするファイルだけを見るのは、コマンドに `{files}` があるとき (そこにファイルを入れる) と、名前で選べる qlty の形 (`qlty` で始まり `--all` が付く。`--all` を外してファイルを渡す) だけである。どちらでもないコマンドには引数を足さない: 整形と lint は hook で飛ばし (ci とゲートが全体で回す)、秘密情報の検出は全体で回す。
- 「生成」の観点は、distillery2 のスクリプトが要る。探す順は、環境変数 `D2_SKILLS` (明示したものが最優先。ゲートと基盤の受理の検査は、自分の版を渡す) → 入っているプラグイン (その commit が `.distillery/distillery2.lock.json` の commit と同じときだけ) → lock の commit の写し (`.distillery/logs/d2-plugin/<commit>/`。無ければ、ci のときだけプラグインのリポから取る)。入っているプラグインの版が lock と違うときは使わない (別の版の生成器で比べると、生成物が古くなくても落ちる): ci は lock の commit を取り、hook は「確かめられない」と出して通す。CI では `.distillery/distillery2.lock.json` に書いたプラグインの commit を取る。対象リポの CI から、その commit を取れること (push 済みであること) が前提になる。プラグインの commit を決められないとき (プラグインが git の写しでもインストール済みでもない場所にある) は、`genCheck.js` は何も書かずに exit 2 で止まる。固定の写しを使うときは、環境変数 `D2_PLUGIN_COMMIT` に公開済みの commit (40 桁) を渡す。
- hook は、進行役の commit (件名が `impl(` `req(` `req: ` `decide: ` `foundation: ` `precheck(` `feedback` で始まるもの、機能をまとめた commit) では回さない。進行役は、ゲートを記録付きで回すためである。
- hook は作業ツリーの内容を読む。ステージした内容と作業ツリーの内容が違うファイルがあれば止まる。

## `.gitignore` の管理ブロック (genGitignore.js)

distillery2 の実行の記録 (`.distillery/runs/*/reports/`・`.distillery/logs/`)、qlty の作業フォルダ、一時の worktree を、git の管理外にする行である。
`.gitignore` が無ければ作り、あれば管理ブロックの範囲だけを最新にする。
管理ブロックは、始まりの行 (distillery2 が書く `# distillery2 実行状態 (...)` の行と完全に一致する行) から、終わりの印の行 (`# distillery2 の管理ブロックの終わり ...`) までである。スクリプトは、この内側だけを置き換える。
言語や道具に固有の行 (ビルドの出力、依存のフォルダ、テスト用の DB のデータなど) は、基盤の担当が管理ブロックの外 (終わりの印の下か、始まりの行の上) に書く。
終わりの印が無い古い形の管理ブロックは、distillery2 が書いた行だけを置き換え、利用者が足した行を終わりの印の下に残す。

## 画面部品の取り込み (importUi.js)

画面のティアがあり、d2-design が部品を生成したときだけ回す。`docs/design/storybook-app/` を `packages/ui/` に取り込む。

- CSS の入口 (`packages/ui/entry.css`) は、画面の部品の決定が Tailwind を選んだ構成のためのものである。出力の `css:` が `none` になるのは、取り込み元の Tailwind の CSS が 0 本か 2 本以上のとき、取り込み元に同じ名前の `entry.css` があるときである。
- 画面の部品の決定が Tailwind を選んだ構成で `none` のときは、画面部品の色や書体が画面に効かない。d2-design の出力を課題にする。
- 画面の部品の決定が Tailwind を選ばなかった構成 (CSS Modules など) では、`none (Tailwind の CSS が無い)` で正しい。課題にしない。この構成では、画面部品の担当が、部品の入口 (取り込み後の `packages/ui/index.ts`) からトークンと土台の CSS を読み込む形にする。基盤の担当は、画面のスタイルの入口を `entry.css` につながず、画面の描画の入口が部品の入口を読み込むことを確かめる。
- 取り込んだ部品を、画面の土台とリポの依存の一覧につなぐのは、基盤の担当である ([build-items.md](build-items.md) の「ティアの骨格」)。

機能が足した部品 (取り込みの一覧 `packages/ui/.imported.yaml` に無いファイル):

| 場面 | 扱い |
|---|---|
| 機能の中 | 画面のティアの担当が、足りない部品を `packages/ui/` に新しいファイルとして足す。既にあるファイルは変えられない (機能の受理の `checkScaffoldChanges.js --ui` が誤りにする)。画面部品の見本 (`docs/design/**`) は触らない |
| 取り込み直し | 一覧に無いファイルは、消さない・上書きしない。取り込み元が同じパスに違う中身を持つと、何も書かずに exit 1 で止まる |
| 足した部品の一覧 | `node <skills>/d2-foundation/scripts/importUi.js --list-added --cwd <repo>` (JSON 1 行の `added`。記録を別に持たない)。数えるのは通常のファイルだけ。symlink があれば `symlinks` に出して exit 1 (辿らない。`--adopt` も何も写さずに exit 1) |
| 見本へ戻す | 次に画面部品を直すとき (要求の差分の画面部品の直し、基盤の差分の画面部品の直し) に、進行役が担当の派遣の前に `importUi.js --from docs/design/storybook-app --adopt --cwd <repo>` を回す。足した部品を見本の同じパスへ写す (取り込みはしない)。担当が `screens.yaml` の対応に足し、受理の後の取り込み直しで一覧に載る |
