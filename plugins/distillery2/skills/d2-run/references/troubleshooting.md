# d2-run トラブルシューティング

オーケストレータ (d2-run) の実行環境 (headless の許可、npm、補助スクリプト) で踏んだ問題。実走で踏んだ環境依存の問題と回避策をためる (手順そのものには書かない)。項目は「症状 → 原因 → 回避」の順。
他のスキルの項目: [索引](../../d2-common/references/troubleshooting.md) (d2-common)

③ の `npm install` は 0.1.22 から d2-foundation (F7) が回す。npm 10 で落ちる件は [d2-foundation の項目](../../d2-foundation/references/troubleshooting.md) に移した。

## headless (`claude -p`) で `$VAR`・`$?`・`cd <dir> && git ...` を含む Bash が承認待ちで止まる

- 症状: `Contains simple_expansion` などと出て一部のコマンドが拒否される (0.1.26 の試し運転では還流の worktree での `cd <wt> && git ...` と、終了コードを見る `echo $?` で止まった)
- 原因: allowedTools の照合が、変数展開・`cd` を含む複合コマンドを通さない
- 回避: コマンドを分割し、変数展開を使わずに書く (パスは直書き)。別のディレクトリの git は `cd` せずに `git -C <dir> ...` で打つ。
  終了コードは `$?` を表示せず、コマンドを単独で回してツールの結果 (exit code) で見る。`feedbackBatch.js` (課題ファイル・途中の還流の片付け) はサブコマンドを 1 つずつ回す (JSON と終了コードで判断する)
- 0.1.27 の試し運転でも、還流の worktree での `cd <wt> && git status` と、受理の検査 (validateAdr・compileContracts など) を 1 つの sh にまとめたものが同じ症状で止まった。
  受理の検査も `git -C <wt>` と同様に worktree のパスを直書きして 1 コマンドずつ回す (手順書の例のとおり)
- 0.1.28 の試し運転でも `genDocsReadme.js; echo exit=$?` と、受理の検査をまとめた sh で再発した。手順書の例には `$?` も sh も無い。コマンドを単独で回し、ツールの結果の exit code で見る
- 0.1.30 の試し運転では `cd <wt> && git status` は止まったが、`cd <wt> && node <スクリプト>` は通った (止まるのは git を含む複合コマンド)。0.2.0 では worktree で回すのは「上流で止めるとき」の `--cwd <wt>` を取るスクリプトと `git -C <wt>` だけ
- 0.1.32〜0.1.34 の試し運転でも `; echo exit=$?` 付きのコマンドで再発した (「A variable in this command can't be checked before it runs」)。どれも分けて回して進めた

## headless で runGates の出力を `> <ファイル>` に保存できない

- 症状: `runGates.js ... > /tmp/gates.txt` が「作業ディレクトリの外への書き込み」で拒否され、`; echo $?` も拒否される (0.1.29 の試し運転では `| tail -30` で代えた)
- 原因: allowedTools の照合がリダイレクトと複合コマンドを通さない
- 回避: 出力を保存しない。runGates は `<run>/reports/gates.json` に job ごとの `output_tail` (末尾 4000 文字) と `failed_tests` (落ちたテスト名。0.1.30) を書くので、落ちた内容はそこを読む。
  落ちたゲートを報告するときも、その gates.json の該当の job を読む (0.1.x の還流でゲートの記録に gates.json を渡していたのと同じ。0.2.0 で還流は廃止)。回し直す前の写しは `cp` で `<run>/reports/gates.failed-1.json` に (作業ディレクトリの中なので通る)

## `"type": "module"` のリポで補助スクリプトを `.js` で書くと ESM として読まれて失敗する

- 症状: `require is not defined` / `module is not defined` で、オーケストレータが書いた補助スクリプトが落ちる
- 原因: 生成するルートの `package.json` は `"type": "module"`。`.js` は ES module として読まれる
- 回避: 補助スクリプトは `.cjs` にする (CommonJS)。`.distillery/logs/` に置く

## イベント記録と完了記録を同じ行に `&&` と `| cut` でつなぐと、失敗しても完了記録が走る

- 症状: 承認の記録が失敗したのに review の完了記録とコミットが走った (invalidate で復旧)
- 原因: パイプの終了コードは最後のコマンド (`cut`) のもので、前の失敗が隠れる
- 回避: 1 コマンド = 1 目的で分けて実行し、終了コードを見てから次へ進む。パイプで整形しない

## headless で確認ページの雛形 (human-html-review の `assets/base.html`) を読めない

- 症状: human-html-review のスキルのディレクトリ (`assets/base.html`・`references/*`・`scripts/validate.py`) の読み取りが権限で拒否され、確認ページを雛形なしで自作することになる。自作のページは検査 (`validate.py`) の ERROR が残る (会議室の予約の実地確認: 選択肢が組み立て部品の外・コピーボタンにコピー元の指定が無い)
- 原因: headless の起動で、toolbox プラグインのスキルのディレクトリが読み取りの許可に入っていない (distillery2 のスキルのディレクトリだけを渡している)
- 回避: 起動する側が、toolbox プラグインのディレクトリも読み取りの許可に入れる (`claude -p` なら `--add-dir <toolbox プラグインのディレクトリ>`)。進行役の側では回避しない: 雛形を読めないまま確認ページを自作せず、読めなかったパスを添えて止まって報告する

## `runState.js event` / `done` に長い日本語の JSON を argv で渡すとハーネスの検査で止まる

- 症状: 項目の一覧 (残った作業・閉じた前提の決定など) を含む JSON を引数にした `node runState.js event ...` が承認待ちで止まる、か引用符の扱いで壊れる (0.1.31 の試し運転 O18)
- 回避: JSON をファイル (`.distillery/logs/<name>.json`。gitignore) に書き、`--data-file <ファイル>` で渡す (argv の JSON と排他)

## headless で `shasum` が承認待ちで止まる

- 症状: `shasum -a 256` を含むコマンドが allowedTools に無く止まる
- 回避: `node -e` の `crypto.createHash('sha256')` で計算する (node は許可済み)。scenario の承認のハッシュは `runState.js scenario-approve` が計算するので、進行役が計算する場面は無い (0.1.33)

## headless で `/tmp` などリポの外への控えの保存が拒否される

- 症状: 作業の控え (diff や一覧) を `/tmp/<file>` に書こうとして「作業ディレクトリの外への書き込み」で止まる (0.1.32 の試し運転 P14)
- 回避: 控えは `.distillery/logs/` (gitignore) に置く。`git show <ref>:<path>` で読めるものは保存しない

## 契約テストが 0 件で落ちる (`contract tests ran 0 tests` / `required job(s) skipped`)

- 症状: contract ゲートが、落ちたテストの名前を出さずに fail になる。job の `note` に `contract tests ran 0 tests` が出るか、ゲートが `required job(s) skipped` で落ちる
- 原因と見方 (実装の誤りではないことが多い。上から確かめる):

| 原因 | 確かめ方 | 回避 |
|---|---|---|
| 提供するティアの言語の組に、その契約の種類の契約テストの作り方が無い (OpenAPI と AsyncAPI は typescript の組だけ) | `node <skills>/d2-contract/scripts/genContractTests.js contracts --config .distillery/config.yaml --out-root . --check` の結果の `unsupported` (契約の id・種類・組・何が足りないかの `message`) | 契約の種類か、提供するティアの言語を決め直す (戻し先 `decide`)。作り方を足すのは distillery2 の側 (戻し先 `plugin`) |
| 契約テストが生成されていない (契約の段の手順 6 を回していない、契約の骨格の後に基盤の仕上げを回していない) | 提供するティアの `test/contract/` にファイルがあるか | 契約の段へ戻す (`genContractTests.js --uc <slug>` と `genRdbDdl.js`) |
| 実行設定のティアに `commands.contract` が無い (`required job(s) skipped`)。契約の骨格より前に作った設定のまま | `.distillery/config.yaml` の、提供するティアの `commands.contract` と `provides` | 基盤の仕上げ (F8) で設定を契約込みで作り直す (戻し先 `foundation`) |
| 組が無い言語のティアが契約を提供しているのに、機械チェックの ADR の `contract` が `none` | ADR の `checks.tiers.<id>.contract` | 契約テストを回すコマンドを書く (戻し先 `decide`) |
| コマンドは回ったが、テストのファイルを 1 つも拾っていない (glob が合わない・置き場が違う) | 実行設定の `commands.contract` を手で回し、出力のテストの件数を見る | 組の既定の置き場 (`<ティアのフォルダ>/test/contract/`) と、コマンドの glob を合わせる |

- CI は、単体テストが 0 件のティアを落とさない。契約を提供するティアの契約テストは、ゲートが 0 件を通さない

## PR の CI が落ちた (`delivery: pr`)

- 症状: `deliverPr.js wait` か `status` の `state` が `ci_failed`、`merge` が exit 5 (`reason: ci_failed`)。自動選択は `pr` の `step: failed` を返す
- 見方: 結果の `checks.failing` (落ちた CI の名前・ワークフロー・リンク) を報告に添える。手元のゲートは通っているので、手元と CI の差 (道具の版、テスト用の DB やサービスの用意、秘密の値) を疑う。推測で直さない
- 一時の失敗 (通信・実行環境) と見たら、人が GitHub で CI を回し直す。通れば、次の起動の自動選択が `pr` の `step: merge` を返して続く (同じ commit の ID の結果なので認める)
- 直すとき (機能の PR):

| 順 | すること |
|---|---|
| 1 | feature の上で直し、件名 `impl(<slug>): <内容>` で commit する |
| 2 | `node runState.js invalidate <run> deliver "<理由>"` で main マージの done を退避し、`impl(<slug>): redo deliver` で commit する |
| 3 | main マージの手順 1 からやり直す (もう一度 1 commit にまとめ、done の commit を作り直す)。前にまとめた commit (`feat: <UC 名>`) は件名の検査で UC の commit として通す |
| 4 | `deliverPr.js open` が、最後に push した commit のままであることを確かめて上書きで push し直す。CI は新しい commit の ID で回り直す |

- 直すとき (機能以外の PR): 作業ブランチの上で、その段の件名 (`foundation: <内容>` など) で commit を足し、`deliverPr.js open` で push し直す (上書きはしない)。CI の定義や準備が原因なら、基盤の担当に差し戻す
- 直した commit を足すと `state` は `needs_push` になり、古い commit の CI の成功では取り込まれない

## PR が閉じられた (`delivery: pr`)

- 症状: `state` が `closed` (取り込まれずに閉じられた)。自動選択は `pr` の `step: closed` を返し続ける
- 原因: 人が GitHub で閉じた。進行役は PR を閉じない
- 回避: 人に返す (推奨なし。閉じた理由は進行役には分からない)。人の答えで分かれる:

| 人の答え | すること |
|---|---|
| 続ける | 人が GitHub で PR を開き直す。次の起動が同じ PR の続きから進む |
| 新しい PR にする | `node <skills>/d2-common/scripts/deliverPr.js forget <リポのルート> --branch <branch>` で控えを消し、`open` をもう一度回す |
| この作業を捨てる | `forget` で控えを消す。作業ブランチは消さない (機能なら、自動選択が進行中の機能として選ぶ。捨て方は人が決める) |

## 取り込む前に main が進んだ (`delivery: pr`)

- 症状: `state` が `behind`、`merge` か `open` が exit 5 (`reason: rebase_needed`)。CI が通っていても取り込まれない
- 原因: PR を開いた後に、ほかの取り込みで `origin` の main が進んだ (人が別の PR を取り込んだ・別の作業コピーが取り込んだ)
- 回避: 手順どおり (pr-delivery.md「main が進んだとき」)。機能は `resumeAfterUpstream.js run <リポのルート> <slug> --reason main-advanced` で載せ直して main マージからやり直す。機能以外は作業ブランチに main を取り込む。
  どちらも、ゲートを回し直してから push し直し、CI は新しい commit の ID で通ったものだけを認める
- 手元の main を `origin/main` へ早送りできない (`reason: main_diverged`) ときは、手元の main に `origin` に無い commit がある。進行役は main を書き換えない。人に返す

## PR の操作が exit 3 / exit 4 で止まる (`delivery: pr`)

| 終了コード | 原因 | 回避 |
|---|---|---|
| 3 (`gh_missing` / `gh_auth`) | GitHub の CLI が入っていないか、認証が無い | 人が入れて認証する (進行役は認証しない) |
| 4 (`no_origin` / `not_github` / `no_origin_main` / `merge_commit_disabled`) | remote `origin` が無い、GitHub のリポとして読めない、`origin` に main が無い、リポが merge commit を許していない | 人がリポの設定を直す。GitHub に置かないリポは、決定の差分で `delivery: local` にする |

## 手順書に書いていない扱い (迷ったら)

試し運転で進行役が迷ったが、自分で正しく処理できた事象 (0.1.35 で手順書の本文には足さず、ここにまとめた)。迷ったらこのとおりに扱う。

| 場面 | 事象 | 扱い |
|---|---|---|
| 要求の差分 | 既存の持ち越しの内容が、今回の課題の決定と食い違う | 新しい決定 (今回の課題) を推奨にし、両方を並べて人に選ばせる |
| 要求の差分 | 課題ファイルの本文の前提の番号 (`A-xxx`) が、実際の記録と食い違う | 本文の番号を信じず、3 の候補の列挙 (`grep -l "id: A-xxx"`) で照合する |
| 派遣文 | 書き込み範囲の行を「そのまま貼る」とき、どこまで貼るか | 派遣表の書き込み範囲の欄の中身だけを貼る (表の縦棒と段の名前は要らない) |
| 要求を直す | コマンド列の `<issue>` に拡張子を付けるか | 付けない (課題名だけ) |
| シナリオで止まる | 執筆役の下書きのファイル名の時刻が実際と違う | そのまま課題ファイルにしてよい (0.1.34 でも困らなかった)。進行役が時刻を取るときは `date -u +%Y%m%dT%H%M%SZ` |
| シナリオで止まる | 執筆役の下書きの front matter が `uc:` (定義は `from_uc`) | そのままでよい。`file-issues` が `from_uc` に直す |
| シナリオで止まる | 止まった後の作業ブランチが feature のまま | そのままでよい。次の起動は clean なら main に切り替える |
| 人レビュー | 全体の承認だけで、個別に答えていない回答任意の前提 | 未回答として `auto_confirmed`。検証役が足した前提 (`V-xxx`) も同じ |
| main マージ | 止まったときに並べる「指摘の対象ファイル」に、合否に関わらない軽い指摘の対象も出る | 合否を決める重さ (`--fail-level`) 以上の指摘の対象だけで判定する |
| main マージ | static で落ちると、単体テスト以降の段が回っていない | 報告に「単体テスト以降は回っていない」と添える |
| main マージ | squash の本文 (`prTrailers.js` の出力) をファイルにする方法 | 標準出力を `.distillery/logs/` の下のファイルへリダイレクトし、`git commit -F` で渡す (作業ディレクトリの中なら通る。`/tmp` は上の節のとおり拒まれる) |
| 名指しの起動 | 既存の持ち越しや旧形式の run が片付かない | 設計どおり (名指しは ④ だけ)。完了報告に「引数なしの起動で片付く」と添える |
| 還流 (0.1.x) | 契約の課題が既に契約に入っていた (`already-applied`) | 0.2.0 で還流は廃止。途中で止まったバッチは `FB abandon` で捨て、残った課題は戻し先で扱い直す (routing.md「途中で止まった還流」) |
| 要求の差分 | 決定記録 (ADR) がすべて STALE と出る | basis が要求全体の最後の commit 1 つのため。完了報告に載せるだけでよい |
| 要求の差分 | `use-cases.yaml` を作り直すと、引用符の付け方だけが変わる | 中身は同じ。一度作り直せば揃う |
| 全体 | 空のディレクトリ (`.distillery/logs/feedback/`、退避した feature の run の `learnings/` など) が残る | git は追跡しない。消してよい |
| ゲート | 回し直すと通るテストが、記録だけで課題にならない | 回し直しの規則どおり。対象リポのテストの問題として完了報告に書く |
| 人レビュー | 検証役の指摘 (major / minor) が課題ファイルにならない | 指摘は前提の記録に結びつき、人レビューで「承認 / 実装を直す / 要求を直す」を選ぶ。承認した前提は as-built の「決めたこと」に残る。直したいときは「要求を直す」を選ぶ |
| main マージ | 人が feature で直した commit (UC と無関係な検査の設定など) が squash で UC の 1 commit に入る | 手順どおり (feature の上で直す規則)。完了報告にその commit を挙げる |
| verify | 検証役が「git は禁止」を読み取りの git まで禁止と解釈し、差分でなく今のコードで照合する | 受理してよい。検証役の手順は git を使わない (変更ファイルは一覧で渡し、照合先は今のコード) |
| やり直し | 新しい run の前提の記録の番号が、前の run の番号の続きから始まる | そのままでよい。`validateAssumptions.js` が見るのは 1 つの記録ファイルの中で番号が重ならないことだけ |
| 画面の見本 | 修正役が項目に無い表現 (ボタンを押せなくするなど) を足しても、受理の検査 (ファイル単位) で拾えない | 項目のファイルの中の変更は受理する。確認ページの差分で人が見る |
| main の履歴 | 機能は squash して 1 commit なのに、上流の差分は段ごとの commit が main に並ぶ (粒度が揃わない) | 意図どおり。上流の差分の commit は basis が ID で指すので squash しない。差分は一時の branch でまとめて ff するので、途中の状態は main に入らない |
| 要求の差分 | 6 の `docs/adr/[0-9]*.md` をそのまま渡すか、展開して列挙するか | シェルの展開で列挙して渡す (`basis.js` は引数をそのままファイルとして読み、展開しないので、そのままだと MISSING になる) |

## 既知の不具合 (未確認)

1 回ずつ出たが、原因と対処を確かめていない事象。出たら課題 (`kind: plugin`) にする。

| 事象 | 出た版 |
|---|---|
| 画面の見本の担当が、要求に無い画面 (利用者一覧) を `screens.yaml` に出した | 0.1.10 |
| メール送信の UC に `tiers_hint` の frontend が付く (`genUseCases.js` の `inferTiers` が RDRA の画面の有無で判定する) | 0.1.13 |
| 生成物の `x-test-headers` を既存の operation に足すと、他の UC の契約テストも変わる | 0.1.19 ごろ |
| `classifyContractChanges.js` の copy の記録で、変わっていないコピー元も分類される | 0.1.19 |
| `genApiClient.js --check` の単体実行を、実走で確かめていない (単体テストはある) | 0.1.16 |
