# 乗り換えの手順

対象リポのルート `<repo>` を作業ディレクトリにする。仕様の置き場と実装リポが別なら、実装リポで `d2-run source=<仕様の置き場>` を起動する。
`detect` が返す仕様の実体を `<source>` とし、下の `--source <source>` に毎回渡す。 `source.root` が対象リポの外なら、そのルートを渡してスクリプトに `source.prefix` を再解決させる。対象リポの中なら `source.root` と `source.prefix` を結合して渡す。再開時は進行記録の `source` から同じ値を得る。
別の仕様リポは読み取り専用とし、削除の対象も実装リポに限る。文書だけなら仕様リポを対象リポにする。
`A workspace` が返す絶対パス `directory` を `<workspace>` とする。
開始前に保存した範囲の控えとページ 1（承認の記録を含む）は、開始後と再開時も同じ `<workspace>` から読む。
`<tag>` は `begin` が返す `state.source_tag`。写しと検査はタグの時点を読む。

以下の略記は、引数を一つずつ渡して実行する。値やファイルの一覧をシェルの式として展開しない。

| 表記 | 実行するコマンド |
|---|---|
| `A <操作> <引数>` | `node <skills>/d2-adopt/scripts/adoptionState.js <操作> --repo <repo> <引数>` |
| `A begin`、`A update`、`A finish` | 上の引数に必ず `--co-author "<attribution の値>"` を足す。再開と再試行も同じ値を渡す |
| `X <ファイル> <引数>` | `node <skills>/d2-adopt/scripts/<ファイル>.js --repo <repo> --source <source> --ref <tag> <引数>` |
| `S <操作> <引数>` | `node <skills>/d2-adopt/scripts/dispatchState.js <操作> --repo <repo> --ref <tag> <引数>` |
| `H <検査>` | `node <skills>/d2-adopt/scripts/checkHandoff.js <検査> --repo <repo> --source <source> --ref <tag>` |
| `R <操作> <引数>` | `node <skills>/d2-common/scripts/deliverPr.js <操作> <repo> --branch adopt/legacy <引数>` |
| `D <操作> <引数>` | `node <skills>/d2-common/scripts/decisionLog.js <操作> --root <repo> <引数>` |

手順 2〜10 の完了時は、手順で指定した成果のうち今回の差分だけを `git --literal-pathspecs add -A -- <該当ファイル…>` で名指しし、`A update --step <番号>` を呼ぶ。成果が 0 件の手順も進行を記録する。手順 11 は `A finish` を使う。
生成する課題一覧は課題が 0 件なら削除される。今回の差分にある場合にステージする。
パスが多い場合は同じ個別パスを NUL 区切りで標準入力へ渡し、`git --literal-pathspecs add -A --pathspec-from-file=- --pathspec-file-nul` を使う。
進行記録はスクリプトに任せる。確認ページ、点検の控え、生の検査結果、引き継ぎファイルは管理外に置き、通常の段が追跡する決定ログと記憶の変更は該当手順に含める。
範囲の控えを作ったら、`shasum -a 256 <scope>` の値をページ 1 の承認の記録と一緒に保存する。以降、`--scope` を渡す前に同じコマンドでこの値を照合し、異なれば取りやめる。
派遣は [派遣のテンプレート](../../d2-run/references/subagent-template.md) の乗り換えの行を使い、同じ手順の担当も順に派遣する。受け取り時は `node <skills>/d2-common/scripts/handoff.js validate <引き継ぎ>` を通す。課題下書きの引き継ぎは `node <skills>/d2-common/scripts/handoff.js file-drafts <引き継ぎ> --root <repo>` で処理する。登録を行う手順は [担当ごとの表](dispatch.md) のとおり。進行役は登録の結果に出た課題ファイルをその手順の成果として名指しでステージする。
[派遣の成果の受け取り](dispatch.md) の `S capture --kind dispatch` と `S compare` で、今回の変更を派遣ごとの書き込み範囲と照合する。許可した新規ファイルは、該当する検査の後に進行役が名指しでステージする。範囲外の変更または検査の失敗があれば、成果と出力を担当に返してその手順で直す。担当が直せない、または同じ受け取りが 3 回失敗したら [取りやめ](#取りやめ)。
保護対象の変更が必要と判明した時点で作業を止め、変更理由を示して [取りやめ](#取りやめ)。
手順番号から再開するときは、まず HEAD との差分（index と作業ツリー）と無視対象外の未追跡ファイルを読み、その手順で許可した成果および生成物と照合する。検査済み成果は `S capture --kind accepted --receipt <検査ごとの控え> --path <成果のパス> ...` でパスと内容を控え、再開時の `S compare --receipt <検査ごとの控え>` で一致した成果は受け取りから続ける。`--path` は実在する通常ファイルに限る。成果が本当に 0 件と確かめた場合だけ、`--path` に代えて `--empty` を使う。書きかけは同じ担当に返す。途中・最後の更新を呼ぶ前に、許可済みのすべての差分を名指しでステージし直し、範囲外の差分があれば理由とパスを示して停止する。

## 1. 点検と範囲の確認

この手順で作り直すもの。なし（[入力と時点](regeneration.md)）。

1. `git branch --show-current` で今のブランチを読む。`main` 以外（空欄を含む）なら停止する。`node <skills>/d2-adopt/scripts/inspect.js --repo <repo> --source <source>` を回す。判定か点検で旧版の YAML ライブラリが見つからない場合は、`A workspace` で置き場を用意し、[導入方法](scripts.md) の `npm install --prefix <workspace> --no-save yaml` を回す。起動の判定を同じ引数でやり直し、`adopt` なら点検をやり直す。点検がほかの理由で失敗したら `errors`、`old_shape`、`dirty` の該当項目を示して停止する。
2. `node <skills>/d2-common/scripts/prereq.js <repo>` でスキルの前提を読む。中ハーネスの未展開は手順 2 に回す。スキルが足りないときは [起動の前提](../../d2-run/references/startup.md#手順-0-前提の確認) に従って止まる。
3. 点検結果と旧版の CI、設定、文書を読む。既存ファイルから、手順 2・7・8 が編集する設定をパスごとに列挙する。正本に移す OpenAPI または AsyncAPI の契約があり、まとめの道具が足りない場合に限り、採用済みの依存管理のリポ直下の依存一覧と lockfile をパスで列挙する。既存のものを承認と `--allow-setting` の対象にし、新規のものは追加予定として承認を得る。生成器で更新する `docs/README.md`・`docs/feedback/README.md` が既存ファイルなら、変更するパスに含める。既存の指示ファイルの扱いと全体横断文書の行き先案もここで示す。保護対象に当たるパスは設定に含めない。旧版の `design/latest/design-event.yaml` に画面があれば、画面一覧と Storybook のソースの置き場も控える。
4. [ページ 1](pages.md#ページ-1-乗り換えの範囲) を提示する。プロジェクトを読み取り専用に保つため、`<workspace>/page1.html` に出す。承認の ID は `page:adopt-scope:approve`。答えは人に求める。範囲変更なら点検とページ提示を繰り返す。取りやめなら終了する。承認まで commit はない。

## 2. 開始と前提の展開

この手順で作り直すもの。なし（[入力と時点](regeneration.md)）。

1. 承認された設定一覧で `node <skills>/d2-adopt/scripts/inspect.js --repo <repo> --source <source> --write-scope <scope> --allow-setting <パス> ...` を回す。`--allow-setting` は承認済みの既存ファイルごとに 1 回。空なら付けない。`<scope>` は `<workspace>/scope.json` とする。開始前の新しい承認で以前の控えが残っている場合は、別名に移してから新しい控えを書き出す。開始済みの再開では承認時の控えを使う。点検結果が承認した範囲と異なれば手順 1 に戻る。
2. ページ 1 の問い・承認の答え・範囲の控えのパスを、`<workspace>/page1-approval.json` に控えてから `A begin --source <source>` を呼ぶ。読み取れるリモートに同名ブランチがあると停止する。リモートが読めない状態で開始できた場合は PR の送信時に照合される。`state.start_commit` と控えの `commit` が異なれば取りやめる。開始が済んでいれば同じ `begin` の結果に従う。再開時は控えの `repo`、`source`、`commit` と進行記録を照合する。別の仕様リポではページ 1 の提示時に仕様リポの HEAD と clean な作業ツリーを控え、各手順の開始と再開で一致を確認する。値が違う、または控えが無い場合は取りやめる。
3. 準備まで・実装ありでは、旧版の CI と同じコマンドと選択条件で旧版のテストを回す。コマンド、工程名、作業ディレクトリ、タグなどの選択条件を値まで控え、削除後も同じ条件を渡せるようにする。 中ハーネスの展開などを始める前に、管理外の今回専用の保存先を空にして `mkdir -p .distillery/logs/adoption/before` を実行し、工程ごとにテスト名と結果を含むレポートをその下へ出す。旧版の CI の条件で実行対象が空の工程は、理由を控えて前後ともレポートの一覧から除く。[一覧の形式](scripts.md#起動と進行の記録)で `.distillery/logs/adoption/before/reports.json` を作る。 `node <skills>/d2-adopt/scripts/testResults.js --repo <repo> --mode capture --reports .distillery/logs/adoption/before/reports.json` の JSON を `.distillery/logs/adoption/before.json` に控える。結果の取り込みに成功した直後に、実行前後で一致を確認した `state.start_commit`、対象リポ、旧版のコマンドと選択条件、`before.json` の SHA-256 を同じ作業用ディレクトリに控える。結果または選択条件を確定できない場合は取りやめる。文書だけではこの処理を省く。
4. ページ 1 の前提の確認で `harness.applied: false` なら、作業ブランチで中ハーネスを展開する。信頼済みの `<mh>` の解決、Python と PyYAML の確認は [中ハーネスの展開](../../d2-run/references/startup.md#中ハーネスの展開) のとおり。 `mkdir -p .distillery/logs/mid-harness` の後、`python3 <mh>/scripts/inventory.py . --out .distillery/logs/mid-harness/inventory.json` を実行してページ 1 の配置と照合する。 `python3 <mh>/scripts/scaffold.py . --targets claude-code,codex`、`python3 <mh>/scripts/gen_adapters.py .`、`python3 <mh>/scripts/check_drift.py .` の順に回す。既存の指示は承認された配置を使い、対象外の資産を保持する。手書きの agent や既存の adapter と衝突し、生成が止まった場合はパスを示して取りやめる。通常の main 用の branch 判定と単独 commit に代えて、作業ブランチで今回の `update` に含める。 `harness.applied: true` なら既存の構成を使う。
5. `node <skills>/d2-foundation/scripts/genGitignore.js --cwd .` でログを管理外にし、控えと検査結果を `.distillery/logs/adoption/` に置く。中ハーネスのファイルが無視対象になっていないことを確かめる。ページ 1 の答えを `D add --page page:adopt-scope:approve --question <問い> --answer <回答> --by human` で記録する。再開時は `D list --format json` で同じ問いと答えが記録済みかを確かめ、記録済みならその行を使う。
6. **commit** は中ハーネス、承認済みの既存設定の差分、`.gitignore`、決定ログ。

旧版のテストを回す前後に、`git diff --quiet <tag> -- . ':(exclude).distillery/adoption.json'` が exit 0 であることを確かめる。`git ls-files --others --exclude-standard -z` に今回のレポートの保存先以外のパスがあれば、旧版の結果を確定する前に止まる。
旧版のテスト結果は手順 2 の再開時と後続の比較に使う前に、対象リポと `state.start_commit`、コマンドと選択条件、保存した `before.json` の SHA-256 を控えと照合する。一致すれば旧版のテストを回し直さず、中ハーネスの展開または次の処理から続ける。控えが使えず、手順 2 の展開や設定変更の前なら旧版の結果を取り直す。旧版の状態で取り直せなければ取りやめる。

## 3. 要求と機能一覧の写し

この手順で作り直すもの。写しの派生文書、入口文書と課題一覧（[入力と時点](regeneration.md)）。

写しを始める前に `node <skills>/d2-common/scripts/prereq.js <repo>` が exit 0 であることを確かめる。失敗したら `harness` と不足する前提を示して止まる。手順 2 の commit の直後から再開した場合もこの検査を行う。

1. `X copyDocuments`、`X copyUseCases`。前者の `regenerate` が返した各配列の先頭のスクリプトを `<skills>` 基準で解決し、残りを引数として `node` で回す。
2. `X verifyCopies --phase copied --only documents,use-cases`。元の機能一覧が無い場合は手順 5 の生成を待つ。転記直後の未確定欄はここで機械が許した範囲に限る。`node <skills>/d2-requirements/scripts/validateRequirements.js docs/requirements/requirements.yaml --json` も回す。
3. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` を回す。**commit** は `docs/requirements/**`、`docs/nfr/**` の写しと派生文書、入口文書と課題一覧。

## 4. 決定

この手順で作り直すもの。非機能の Markdown、構成の文書、ADR 索引、入口文書と課題一覧（[入力と時点](regeneration.md)）。

1. 派遣表「乗り換え 決定」で [決定の担当](adopt-decide.md) を派遣する。`<tag>` と `<source>`、点検の全体横断文書、要求・RDRA・非機能の表、旧版の実装設定とテストコマンド、シナリオの置き場（後三者はある場合）を渡す。準備まで・実装ありは、既存の運用に合う `delivery` も ADR に記録する。
2. `X verifyCopies --phase final --only documents`、`H decisions` と [通常の決定・非機能の検査](scripts.md#担当の成果の受け取り) を回し、引き継ぎを処理する。[通常の決定のレビュー](../../d2-run/references/stage-decide.md) と [縦・横レビュー](../../d2-run/references/routing.md#縦横レビュー) に従い、`node <skills>/d2-common/scripts/reviewStep.js run --point decide --target docs/adr --target docs/nfr` から始める。外部レビューはこの場所で行う。直しは対応表と元の証拠を保持し、ページ 2 の提示や推奨による承認の前にこの項の検査を回し直す。
3. [ページ 2](pages.md#ページ-2-決定の承認) を確認に使う。通常の決定の規則が推奨で承認するときは推奨の答えを記録して進む。人に返す場合は次の「ページ 2・3 の回答待ち」に従う。答えが成果を変えるなら同じ担当に戻し、検査と承認を取り直す。
4. `node <skills>/d2-decide/scripts/generateNfrGradeMd.js docs/nfr/nfr-grade.yaml`、`node <skills>/d2-decide/scripts/genArchitectureDoc.js docs/adr docs/adr/architecture.md --rdra docs/requirements/rdra requirements=docs/requirements --cwd .`、`node <skills>/d2-decide/scripts/genAdrIndex.js docs/adr docs/adr/index.md requirements=docs/requirements --cwd .`、`node <skills>/d2-common/scripts/genDocsReadme.js --cwd .`。**commit** は ADR、対応表、非機能の表、派生文書、決定ログ、レビューの正規記録、登録した課題、記憶の変更。答え待ちから進むときは `A update --step 4 --pending-page null`。

### ページ 2・3 の回答待ち

通常の [確認ページの置き場と再開](../../d2-run/references/routing.md#確認ページの置き場と止まった後の再開) に沿って、`D page-open --stage <段> --file <確認ページ> --ask <問いの ID> ...` を使う。新しく答え待ちを記録するときは、ローカルと公開のどちらも次の組に従う。

| 承認する手順 | 記録時の `state.step` | ページ番号 | 段 | 承認の問いの ID |
|---|---:|---:|---|---|
| 4. 決定 | 3 | 2 | `decide` | `page:decide:approve` |
| 7. 再承認 | 6 | 2 | `decide` | `page:decide:approve` |
| 7. 再承認 (手順 8 から) | 7 | 2 | `decide` | `page:decide:approve` |
| 9. 削除と取り込み | 8 | 3 | `adopt-result` | `page:adopt-result:approve` |

ページを開いた出力の `opened.asks` と `opened.log_lines`、検査結果を管理外に保存し、検査した成果は `S capture --kind accepted --receipt <ページごとの控え> --path <検査した成果のパス> ...` で控える。`--path` はページの検査に使った入力ファイルごとに渡す。この手順の成果をステージし、`A update --pending-page <待ちの JSON>` で答え待ちと成果を一緒に commit する。待ちの JSON は `{"number":2,"file":"/確認ページの絶対パス.html"}` の形とし、`file` は `opened.file` を `<repo>` から絶対パスに直す。`A update` は通常の控えにある開いたページと同じ実在ファイルを受け付ける。公開したページは `url` も添える。ページ 3 なら `number` は 3。この時点では `--step` を進めない。
取りやめの答えは作業ブランチへ記録せず、回答待ちを残したまま、その場で `A abort` を呼ぶ。呼ぶ前に中断したら、次の起動は答え待ちに戻る。次の決まりに従って確認ページを示し、人にもう一度答えてもらう。取りやめの印ができた後の中断は `next: abort` から再開する。
承認または差し戻しは、通常の決まりに従って答えを `D add` で記録し、`D page-close --co-author <attribution の値>` で閉じる。再開では `D page-status` で問いと記録済みの答えを読み、未回答があれば `state.pending_page` にある URL とローカルパスのうち使えるものを示す。URL かローカルファイルが使える限り、通常のとおり確認ページを作り直さない。閉じた直後に中断したときは、控えた `opened.log_lines` の行数より後から、問い ID ごとの最後の答えを取り、同じ回答処理から続ける。通常の控えだけが残ったときは、同じページを使って乗り換えの答え待ちの記録を確定する。差し戻しでは、今回追記した決定ログを `git --literal-pathspecs add -- .distillery/decisions.jsonl` で名指しし、`A update --pending-page null` で待ちを解除して同じ手順をやり直す。ページを閉じた直後から再開した場合も、同じ答えがログにあることを確かめ、同じステージと解除を行う。承認は、その答えを確定する `A update` に `--pending-page null` を渡す。

`next: reopen-page` は URL もローカルファイルも無い場合に返る。答えが揃っていれば同じ回答処理から続ける。未回答のページを示す必要がある場合は、`S compare --receipt <ページごとの控え>` で同じ手順の検査済み成果を照合し、控えた検査結果と問いから確認ページを新しいパスに作り直す。控えが失われたか、成果や問いが一致しなければ止めて理由を示す。元と同じ段と問いに `D page-open --replace-missing --stage <段> --file <作り直したページ> --ask <問いの ID> ...` を使う。この操作は元の `log_lines` を引き継ぐため、既に記録した答えは決定ログから読み直す。決定ログに今回の差分があれば名指しでステージし、同じページ番号と新しい `file` で `A update --pending-page <待ちの JSON>` を呼ぶ。書き直せるのは URL も元のファイルも無い場合だけ。開き直した直後に中断したら、`D page-status` が返す新しいファイルの実在と、保存した段・問い・`log_lines` との一致を確かめてから `A update` で確定する。未回答の問いだけを新しいページで示す。

## 5. 予定の契約、機能の名前と画面

この手順で作り直すもの。入口文書と課題一覧（[入力と時点](regeneration.md)）。

1. `X copyContracts` と `X verifyCopies --phase copied --only contracts`。元に機能一覧が無い場合は `node <skills>/d2-requirements/scripts/genUseCases.js docs/requirements/requirements.yaml docs/requirements/rdra/BUC.tsv docs/requirements/use-cases.yaml` で候補を生成し、旧版の仕様イベントに機能一覧があれば元の業務・BUC・機能との一致を確かめる。
2. 派遣表「乗り換え 要求」で [要求の担当](adopt-requirements.md) の機能名確定を行う。旧版の仕様、要求・RDRA、ADR、点検の未確定欄、予定の契約、機能一覧を渡す。確定した機能の英語名と slug を受け取り、[機能一覧の検査](scripts.md#担当の成果の受け取り) を通す。`X verifyCopies --phase final --only use-cases` も通す。画面の対応づけと課題の登録はこの後に行う。
3. 派遣表「乗り換え 契約」で [全体横断文書](adopt-contract.md#全体横断文書) の行き先の表を受け取る。点検の一覧と承認済みの行き先、`copyContracts.js` の結果、予定の契約、ADR 対応表、機能一覧を渡す。課題にする行 (`action: "issue"`) が 1 件でもあれば、新しい下書きだけの場合も手順 6 の登録後に `H cross-cutting` を回す。その行が無ければここで回す。文書だけでは同じ派遣で、契約の移管の表と予定の対応も受け取る。`H contracts` と `X verifyCopies --phase final --only contracts` を通し、すべての契約を予定の状態に留める。正本に移す処理は次回の基盤へ渡す。
4. 点検に旧版の画面があれば、派遣表「乗り換え 画面」で [画面の担当](adopt-design.md) に旧版の画面と Storybook、確定済みの機能一覧、要求と ADR を渡す。`H screens` と [通常の画面の検査](scripts.md#担当の成果の受け取り) を回す。旧版に画面が無ければ派遣と画面の検査を省く。
5. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` を回す。**commit** は予定の契約、移管の表と予定の対応、全体横断文書の行き先の表と写し、機能一覧、`docs/design/**`、登録した課題、入口文書と課題一覧。

## 6. 課題

この手順で作り直すもの。ADR 索引、構成の文書、入口文書と課題一覧（[入力と時点](regeneration.md)）。

1. 派遣表「乗り換え 要求」で、[詳細仕様から残す決めごと](adopt-requirements.md) の課題下書きを作る。元の詳細仕様、写した要求・RDRA、決定、予定の契約、確定した機能一覧、点検の未確定欄を渡す。
2. `X copyIssues`。続けて `X copyIssues --drafts requirements` と `X copyIssues --drafts cross-cutting` で下書きを登録する。衝突した登録先は別のパスに割り当てられ、対応する一覧も更新される。
3. `H issues`、`H cross-cutting`、`X verifyCopies --phase final --only issues`。課題下書きの一覧、課題ファイルと行き先の表を入力とし、[途中の確定](regeneration.md) の決まりで `A update --step 5` を呼ぶ。確定前に `S capture --kind accepted --receipt <手順 6 の控え> --path <検査した入力のパス> ...` で控える。`--path` には上記の課題下書きの一覧、課題ファイル、行き先の表のパスを個別に渡す。再開時に `S compare` で入力が一致すれば、派遣と写しを省き、この項の検査から続ける。
4. 手順 4 と同じ引数で `genAdrIndex.js`、`genArchitectureDoc.js`、`genDocsReadme.js` を回す。**commit** は課題下書きの一覧、登録と転記した課題、行き先の表の課題パスを途中で確定し、この最後の commit に索引、構成の文書、入口文書と課題一覧を入れる。

## 7. 正本、実行設定と完了済み機能の証拠

この手順で作り直すもの。準備まで・実装ありでは契約の生成物、開発ルール、依存方向の検査設定、実行設定、一括チェックと生成記録、非機能の Markdown、構成の文書、ADR 索引、入口文書と課題一覧。文書だけではなし（[入力と時点](regeneration.md)）。

文書だけは取り込む契約を 0 件とし、この手順の以降の処理を省く。通常の契約のコンパイルは回さない。`A update --step 7` で次へ。

1. 派遣表「乗り換え 契約」で [契約の担当](adopt-contract.md) に、手順 5 の資料、点検が列挙した既存の移行ファイル、既存シナリオとコードを渡す。準備まで・実装ありで既存の移行ファイルが作る DB 表を移す。表が 0 件なら DB 契約を置かず、旧版の DB の入口の版を `contracts/` の YAML・JSON の欄で照合する。実装ありでは完了済み機能が使う HTTP・コマンド・非同期の要素も移す。元に対応が無い箇所は担当が根拠を付ける。ページ 1 で道具の導入を承認した構成では、正本を作る契約に必要な道具が足りないことを再確認し、承認済みの依存一覧と lockfile のパスを渡す。
2. `contracts/planned/transfers.json` の `db_items` を読み、`to` が `docs/adr/` 配下を指す行があれば、同じ決定の担当に渡して受け取る。契約の引き継ぎを処理し、`X copyIssues --drafts cross-cutting` で追加の下書きを登録した後、正本を作った場合は `node <skills>/d2-contract/scripts/compileContracts.js contracts`、`node <skills>/d2-contract/scripts/compileRdbSchema.js contracts` の順に実行する。[受け取りの表](scripts.md#担当の成果の受け取り) の条件に従い、正本と機能対応の検査、`H contracts`、`H cross-cutting`、`X verifyCopies --phase final --only contracts` を回す。契約の検査は ADR への転記が無い場合もこの時点で行う。ADR に転記した場合は、その後で手順 4 と同じ決定の検査・レビュー・承認を通す。レビューで契約や ADR の行き先を直したら、承認の前にこの項の契約の検査も回し直す。再承認の答え待ちもページ 2 として控える。手順 7 の回答待ちから再開したら、この再承認の回答処理から続ける。人の承認でも推奨による承認でも、承認を得たら ADR、非機能の表、対応表、契約担当の成果、登録した課題、決定ログとレビュー記録を承認の入力とする。入力の差分があるか回答待ちを解除する場合は、既に書き出した生成物の差分も名指しでステージする。`git write-tree` の値、承認の入力パスと復旧用タグを今回の再承認の控えに保存し、`A update --step 6 --pending-page null` で確定する。入力の差分も回答待ちも無ければこの更新を省く。
   再開時は同じ復旧用タグの控えを使う。ADR 索引、構成文書、非機能の Markdown を除いた承認の入力パスだけを `git --literal-pathspecs diff --quiet <控えた tree> HEAD -- <入力パス…>` と、HEAD から作業ツリーまでの差分・未追跡の一覧で照合する。一致すれば、契約担当と決定の担当の再派遣を省き、正本と対応の検査を回し直す。照合できないときは、差分とページ 2 の承認から確かめ直す。
3. 正本、移管・機能対応の表、依存一覧と lockfile、ここで登録した課題の変更を契約の入力とする。[途中の確定](regeneration.md) の決まりで `A update --step 6` を呼ぶ。契約の生成物は途中の確定にも含める。受け取り済みの入力は `S capture --kind accepted --receipt <契約の控え> --path <契約の入力のパス> ...` で控える。`--path` には上記の正本と各表、依存一覧と lockfile、登録した課題のうち今回の入力になったパスを個別に渡す。再承認が無い場合も、再開時に `S compare` で入力が一致すれば再派遣を省き、先の契約の検査から続ける。入力の確定後、次を順に回す。 `<sample>` は準備までなら `foundation-sample`、実装ありなら機能一覧で最初の完了済み機能の slug。画面の取り込みは手順 5 で画面を受け取った場合に実行する。正本のカタログが無い場合は `genConfig.js` の `--contracts` とその値、`genArchitectureDoc.js` の `--contracts` とその値、`contracts=contracts` を省く。非機能の表を変更した場合は、手順 4 と同じ `generateNfrGradeMd.js` を回す。

   ```text
   node <skills>/d2-foundation/scripts/genRules.js --adr docs/adr --out docs/rules --cwd .
   node <skills>/d2-foundation/scripts/genArchTests.js --adr docs/adr --out .dependency-cruiser.cjs --cwd .
   node <skills>/d2-foundation/scripts/genConfig.js --adr docs/adr --contracts contracts/contracts.json --out .distillery/config.yaml --cwd . --sample <sample>
   node <skills>/d2-foundation/scripts/genCheck.js --cwd .
   node <skills>/d2-decide/scripts/genAdrIndex.js docs/adr docs/adr/index.md requirements=docs/requirements --cwd .
   node <skills>/d2-decide/scripts/genArchitectureDoc.js docs/adr docs/adr/architecture.md --contracts contracts/contracts.json --rdra docs/requirements/rdra requirements=docs/requirements contracts=contracts --cwd .
   node <skills>/d2-foundation/scripts/importUi.js --from docs/design/storybook-app --cwd .
   ```

   `genConfig.js` の生成が決定と契約の食い違いで落ちたら、理由を添えて決定の担当へ戻して直し、手順 7 の再承認で人に返す。

4. `node <skills>/d2-common/scripts/deliverPr.js mode <repo>` の JSON の `delivery` 欄から取り込み方式を読む。実行設定の `delivery` は承認済み ADR に基づき、`genConfig.js` が生成する。
5. `X tagScenarios` と `X verifyCopies --phase final --only scenarios`。実装ありは `X copyRecords` も回し、`X verifyCopies --phase final --only records` を通す。`node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` を回す。
6. **commit** は契約の正本とその生成物、移管の表、開発ルール、実行設定、一括チェック、hook、`.distillery/distillery2.lock.json`、派生文書、画面の取り込み、タグの差分、旧版の証拠と完了印、入口文書と課題一覧。依存一覧と lockfile を変えた場合も含める。追加の ADR と承認の記録、正本と契約の生成物は上の途中の commit に含める。

## 8. 基盤と実装の記録

この手順で作り直すもの。入口文書と課題一覧（[入力と時点](regeneration.md)）。

文書だけの場合は、下の「指示ファイルの修正と検査」を行い、入口文書と課題一覧を `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` で生成する。**commit** は修正した指示ファイルと生成した文書。基盤の派遣・受理と実装記録の作成を省き、`A update --step 8` で次へ。

1. 手順 8 の最初の派遣の前に、手順 7 の commit ID を `git rev-parse HEAD` で読み、復旧用タグとともに `.distillery/logs/adoption/` に控える。再開時はこの比較元を保持し、下の基盤の受理の控えを照合してから派遣する。派遣表「乗り換え 基盤」で [基盤の担当](adopt-foundation.md) に、派遣直前の commit、`<tag>`、点検の控えと指示ファイル、実行設定・開発ルール・一括チェック、既存のテストと CI、見本の slug を渡す。
   準備までで見本に step 定義が要る場合は、`features/step_definitions/**` のうち復旧用タグに無い通常ファイルを作成・修正してよい。タグにある step 定義は保護対象で、変更が必要なら取りやめる。
2. 下の「指示ファイルの修正と検査」を行う。`node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` で入口文書と課題一覧を更新してから、派遣直前の commit と引き継ぎを渡す [通常の基盤の検査](scripts.md#担当の成果の受け取り) と `X verifyUnchanged --scope <scope>` を回す。基盤の検査の `checks` で `id: sample_steps` の `details.unverified` が真、または `details.loaded` が null なら、[通常の基盤の段の目視確認](../../d2-run/references/stage-foundation.md#手順) の項目 11 を実施する。`details.note` と目視の結果を控える。基盤を受理する前に通常の段の目視確認を済ませる。

   `full_check` だけが失敗し、原因がページ 1 で承認した変更範囲の外だけにある場合は、手順 7 の再承認としてページ 2 で人に返す。`page:decide:approve` の選択肢は「決定で期限付きの扱いを決めて進める」「取りやめる」。原因と検査結果、該当する範囲を示し、派遣の書き込み範囲と保護の検査を通した成果を名指しでステージして、`state.step: 7` の組で答え待ちを控える。

   進める答えは人の決定として記録し、決定の担当が対象・期限・期限後の扱いを ADR に書く。手順 7 と同じ決定の検査・レビューを通し、答え待ちを保持したまま `A update --step 7` で生成の入力を確定する。手順 7 の生成をやり直す。生成物を名指しでステージして `A update --step 7 --pending-page null` で確定し、その commit を新しい比較元に控えて手順 8 を回し直す。中断時は控えた回答と確定済みの入力を照合して手順 7 の生成から続ける。実行設定は一時ファイルに書き切ってから置き換えるため、生成を同じ引数で再実行できる。答え待ちを解除済みなら生成を確定した commit を比較元に使う。取りやめる答えは「ページ 2・3 の回答待ち」の取りやめに従う。

3. 実装の記録に着手する前に、基盤、指示ファイル、基盤の受け取りで登録した課題を入力とし、入口文書と課題一覧も含めて [途中の確定](regeneration.md) の決まりで `A update --step 7` を呼ぶ。呼ぶ前に、復旧用タグ、手順 7 の比較元、確定する `git write-tree` の値、基盤検査の JSON と目視結果を管理外に保存する。入力に差分が無ければ、検査した基盤が HEAD にあることを確かめ、`git rev-parse HEAD^{tree}` の値を受理の控えに使う。
4. 再開時は受理の控えのタグ・比較元を照合し、基盤を確定したツリーが HEAD にあるか確かめる。確定後の差分が実装記録、今回の課題下書き・登録記録と課題ファイル、入口文書と課題一覧だけなら、基盤検査を省き、次の項から続ける。基盤の成果に未 commit の差分がある場合は、最初の比較元で基盤の検査と目視確認を回し直し、受理を確定する。受理の控えが照合できず、実装の記録に着手している場合や、基盤と実装の記録の両方に差分がある場合は、両担当の成果のパスを示して停止する。
5. 実装ありでは、機能一覧の順に、まだ受理していない完了済み機能ごとに、派遣表「乗り換え 実装の記録」で [実装記録の担当](adopt-asbuilt.md) を派遣する。この派遣には `adopted_from.index`、証拠、機能一覧、実行設定、正本の契約、実装、既存シナリオ、レポートを添える。引き継ぎを処理し、[実装記録の受け取り](scripts.md#担当の成果の受け取り) を通す。 担当の報告から直接作った課題下書きの一覧（無ければ空）を受け取り、`<run>/issues/` の今回の差分と照合する。`<run>` は `.distillery/runs/<slug>`。登録済みの下書きは `<run>/events.jsonl` の `feedback_filed` の `issue_path` と `ref` で照合する。未登録の下書きが報告と一致すれば、`node <skills>/d2-common/scripts/feedbackBatch.js file-issues <run>` でまとめて登録する。中断後もこの登録を続け、出力の `filed` と既存の登録記録で報告の全件を確かめる。下書き、`<run>/events.jsonl`、登録先の `docs/feedback/` の課題ファイルを名指しでステージし、次の項で課題一覧を作り直す。受理を終えた機能ごとに `S capture --kind accepted --receipt <機能ごとの控え> --path <受理した成果のパス> ...` で控える。`--path` には受理した実装の記録、エビデンス、引き継ぎ、該当する課題下書きと登録記録・課題ファイルのパスを個別に渡す。基盤のツリー、検査結果、下書きと登録先の対応も管理外に保存する。再開時は基盤のツリーを確認し、`S compare` で一致する機能は再派遣を省く。書きかけや照合できない成果は同じ担当の受け取りから続ける。
6. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .`。**commit** は実装の記録、登録した課題と登録記録、入口文書と課題一覧の残りの差分。基盤の受理の控えに手順 8 の完了 commit ID を併記する。

### 指示ファイルの修正と検査

対象リポに残す `CLAUDE.md`・`AGENTS.md` のうち、ページ 1 で既存設定として承認されたファイルを進行役が直す。準備まで・実装ありでは基盤の担当が返した変更案を使う。文書だけでは進行役が旧版スキル名を含む行と、点検の削除一覧を参照する行を読み、[スキルの役割](../../../README.md#スキル) と手順 3〜6 の成果の置き場に合わせて記述を直す。後継の操作が複数の段にまたがる場合は `d2-run` から該当する通常の流れへ入る手順を書く。移し先のファイルを特定できる参照は、新しいファイルのパスまで書く。削除する記録に後継がなければ、その記録を使う旧版固有の操作の記述を外す。プロジェクト独自の運用は保持する。
修正後に `H instructions` を回す。失敗の `errors` に出たファイルと参照を照合して修正し、再検査する。旧版スキル名のエラーはファイル名までを返すため、該当する行はファイル内で探す。承認の範囲外の修正が要る場合は停止し、対象のパスと理由を示す。対象リポに残す指示ファイルが無い場合は、この修正と検査を省く。

## 9. 検査と結果の確認

この手順で作り直すもの。差し戻しで直した入力に対応する生成物（[入力と時点](regeneration.md)）。

1. 差し戻しで成果を変えた場合は、元の担当と受け取りの手順で修正と検査を行う。[作り直す生成物](regeneration.md) の入力を照合し、変えた入力に対応するコマンドを手順 3〜8 と同じ順で回す。履歴を使う生成器の入力は [途中の確定](regeneration.md) の決まりで `A update --step 8` を呼んで確定する。確定した入力は `S capture --kind accepted --receipt <生成の控え> --path <確定した生成器の入力のパス> ...` で控え、生成対象を管理外に保存する。`--path` は [作り直す生成物](regeneration.md) の表で今回使う入力ファイルごとに渡す。差し戻しの途中から再開したら `S compare` で入力を照合する。入力が確定済みでも生成が残っていれば、対応する生成から再開する。基盤の検査の対象を直した場合は、手順 8 の基盤の検査と目視確認も取り直す。`node <skills>/d2-requirements/scripts/validateRequirements.js docs/requirements/requirements.yaml --json` と、次の表の検査を回す。要求の検査は標準出力の人向け要約に続く JSON を控える。通常の決定、機能一覧、画面、実装の記録のコマンドと出力は [受け取りの節の表](scripts.md#担当の成果の受け取り) のとおり。通常の契約のコンパイルを回す条件も同じ節の表に従う。基盤の受理は手順 8 で行い、ここでは下表の一括チェックを回す。

   | 当てはまる場合 | 回す検査 |
   |---|---|
   | すべて | `X verifyCopies --phase final --only documents,use-cases,contracts,issues`、`X verifyUnchanged --scope <scope>`、`H decisions`、`H contracts`、`H cross-cutting`、`H issues`、通常の決定・非機能・機能一覧の検査 |
   | 画面を取り込んだ | `H screens` と通常の画面の検査 |
   | 対象リポに残す指示ファイルがある | `H instructions` |
   | 準備まで・実装あり | `X verifyCopies --phase final --only scenarios`、`node scripts/check.mjs --mode ci`、テスト結果の比較 |
   | 実装あり | `X verifyCopies --phase final --only records` と完了済み機能ごとの実装記録の検査 |

   テスト結果の比較では、手順 2 で控えた旧版と同じテスト選択を使う。 初回、再開、差し戻し後のどの場合も、今回の保存先 `.distillery/logs/adoption/after/` を空にする。`mkdir -p .distillery/logs/adoption/after` の後、その下にレポートを出し、前と同じ工程名で `.distillery/logs/adoption/after/reports.json` を作る。 `node <skills>/d2-adopt/scripts/testResults.js --repo <repo> --mode compare --reports .distillery/logs/adoption/after/reports.json --before .distillery/logs/adoption/before.json` で比較する。同じ条件で収集された新規テストもレポートに含める。比較は、旧版のテストを名前で照合し、追加分を `added` に返す。

   同名のテストが増えて結果が分かれ、`ambiguous.count` が正なら、旧版の結果を特定できるまで比較を止める。旧版の選択条件を保ったまま、今回足したファイルなどを実行対象から除ける場合は、その条件を控え、保存先を空にして初回の結果から取り直す。除けない場合は `ambiguous` の件数と一覧を人に示して停止する。
   比較の `errors` が空で `retry_required.count` が正なら、その時点の状態で `retry_required.items` のテストを 1 回だけ再実行する。名前で絞れない道具、または TAP の親グループが対象なら、該当する工程全体を回す。再実行のレポートは `.distillery/logs/adoption/after/retry/` に分け、先ほどと同じ工程名・形式で `.distillery/logs/adoption/after/retry/reports.json` を作る。元の前後のレポートを保持し、比較に `--retry-reports .distillery/logs/adoption/after/retry/reports.json` を足す。初回と再実行の間は成果を変更しない。中断または変更を挟んだ場合は、保存先を空にして初回から回し直す。 `errors` が残れば検査の失敗として扱う。比較が通ったら `flaky`、`previously_failed`、`added` の件数と一覧も控える。
2. `X removeLegacy --scope <scope> --dry-run` の一覧とページ 1 の承認範囲を照合する。差し戻し後に新しい成果を足した場合は、その差分を名指しでステージしてから一覧を取る。`git diff --name-only <tag> --` で既存設定の差分、`git diff --name-only --diff-filter=A <tag> --` で追加ファイル、`git status --porcelain=v1 --ignored=matching --untracked-files=all` で残す未追跡ファイルを読む。未 commit の成果も含め、検査の全 JSON、[確かめていないことと追加確認の結果](pages.md#ページ-3-写しと検査の結果)、該当しない検査とその理由を管理外の控えにまとめる。
   基盤受理の JSON と目視結果は、控えの手順 8 の commit と現在の成果を比較し、決定ログと進行記録以外に差分や無視対象外の未追跡ファイルが無い場合に使う。手順 8 の commit 直後に中断してその ID の控えが無い場合は、`detect` が手順 9 を返し、確定済みの基盤のツリーと各実装記録の控えが HEAD の成果と一致することを照合してから、その HEAD を控える。基盤を直した場合は、変更した上流の成果を基盤への再派遣前に確定し、基盤の修正の直前の commit を控えて `--base` にして基盤の検査と目視確認を取り直す。基盤の修正が無い場合は検査する成果を確定した commit を `--base` にする。派遣による書き込み範囲は各派遣の受け取りで検査する。
3. [ページ 3](pages.md#ページ-3-写しと検査の結果) で削除と取り込みの承認を人から得る。`counts.acceptance_without_scenarios` があれば、受入のシナリオが無い受入基準の件数と、後の機能のシナリオの段で不足分を足すことを載せる。回答待ちは上の「ページ 2・3 の回答待ち」のとおり。再開して承認の答えを得た場合は、この手順の検査を回し直して、答えを得たページと成果の差分、削除一覧、表示する結果を照合する。表示内容が変わった場合は、決定ログを名指しでステージして待ちを解除し、新しいページで承認を取り直す。**commit** は決定ログと、回答処理の結果の進行記録（`A update --step 9 --pending-page null`）。差し戻しで直した成果も再検査してから含める。

## 10. 旧版の削除と再検査

この手順で作り直すもの。入口文書と課題一覧（[入力と時点](regeneration.md)）。

1. `X removeLegacy --scope <scope> --dry-run` の削除対象と削除済みを合わせたパスの集合が手順 9 で承認した一覧と一致することを確かめ、`X removeLegacy --scope <scope>`。一覧が異なれば取りやめる。旧版の削除は同じ参照と範囲の控えで再実行できる。
2. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` の後、手順 9 の検査を回し直す。比較に使う旧版の設定や入力は復旧用タグの控えを使い、削除後の初回と再実行のレポートは削除前の控えと分ける（手順 9 の `after/` を `after-removal/` に読み替える）。成功した検査の `counts` の整数と削除件数を、`copies_documents`、`removed_files` のような英小文字と数字と下線の名前（英小文字で始める）で区別する。0 以上の整数を値とする JSON オブジェクトを `.distillery/logs/adoption/counts.json` に控える。
3. **commit** は旧版の削除と入口文書の更新。検査した成果の差分がステージだけにあることを確認し、commit 後の HEAD と件数の控えを結び付ける。ここから中断して照合できないときは、削除後の状態で検査と件数の集計を取り直してから手順 11 へ進む。検査が落ちて直せない場合は削除の途中でも取りやめる。

## 11. 取り込みと通常の流れへの復帰

この手順で作り直すもの。なし（[入力と時点](regeneration.md)）。

1. 手順 10 が commit 済みで、作業ツリーと index に差分や無視対象外の未追跡ファイルが無ければ `A finish --counts <counts.json の内容>`。件数の控えを HEAD と照合できない場合は、手順 10 の削除後の検査と件数の集計を取り直す。**commit** は完了の記録。完了済みの場合は記録の `kind`、`source_tag`、`counts` を使う。
2. 文書だけ、または `deliverPr.js mode` の JSON の `delivery` が `local` の場合は `A integrate`。準備まで・実装ありで `delivery: pr` の場合は `R open` → `R wait` → `R merge`。[通常の PR](../../d2-run/references/pr-delivery.md) の前提と検査結果の扱いに従い、取り込み可能と確認したときに `R merge` を呼ぶ。タイムアウトなら控えた同じ PR の待ちから続ける。作成が途中なら `R open` を再実行する。リモートで取り込み済みの片付けは `R merge`。
3. 取り込みに失敗したら出力を読む。main が進み、既存の取り込みの口で更新できない場合は、ブランチを手で操作せず、開始時の commit と取り込み先を示して停止する。取り込み済みの変更は通常の流れで扱う。
4. 完了報告に復旧用のタグ名と開始 commit、各件数、残った課題、人が片付ける未追跡ファイル、手動の trust 設定を載せる。削除後のテスト結果で不安定としたテストや前だけ落ちたテストがあれば、その件数と一覧を載せる。PR 側の片付けでタグが消えた場合も、開始 commit を復旧の起点として示す。中ハーネスの trust は `python3 <mh>/scripts/trust_status.py .` の結果を載せる。
5. 通常の起動の前提を確認し、名指しを付けずに `node <skills>/d2-common/scripts/nextAction.js <repo>` を回し、返った結果に従う。先に片付ける未処理の課題などが無い場合は、文書だけは基盤の段、準備までは最初の機能、実装ありは次の機能へ進む。

## 取りやめ

開始前は何もしない。開始後は `A abort`。成功したら復旧先の `commit` と `left_untracked` に返ったパスを報告する。復元後の hook 設定は `git config --local --get-all core.hooksPath` で読み、exit 1 で値が空なら未設定と報告する。
取りやめは作業ブランチと復旧用タグを片付ける。人の未確定の変更を自動で捨てる操作は使わない。
もう一度始める前に、人が `left_untracked` に示された未追跡のパスを片付ける。

| `abort` が止まった理由 | 人に示すもの |
|---|---|
| 未 commit の変更や無視対象外の未追跡ファイル | スクリプトが返したパスと、保存・整理後に同じ操作で再開すること |
| リモートに同名ブランチがある | リモート名、ブランチ、照合結果。今回の PR と確認できた場合は人が PR を閉じてリモートの枝を片付け、進行役は `R forget` で控えを片付けてから再開。出所が不明なら持ち主と用途が確定するまで停止 |
| リモートに同名ブランチが無く、PR の控えだけがある | `abort` の `errors` を読む。「取り込みを待っている PR があります」なら、リモートに同名ブランチが無く未取り込みであることを検査する `R forget` を呼ぶ。 `ok: true` なら `A abort` を再実行する。「リモートの main に取り込み済みです」、または `forget` の `reason: adoption_already_merged` なら、手順 11 の片付けへ進む |
| 別の worktree が使っている | 開始場所と使用中の worktree。人に使用を終えてもらい、開始した場所で再開 |
| リモートを読めない、main や復旧用タグが一致しない、すでに取り込み済み | スクリプトの理由と参照を示して停止。リモートが読めるようになった場合は再実行し、取り込み済みなら片付けの判定に従う |
