# 乗り換えの手順

対象リポのルート `<repo>` を作業ディレクトリにする。仕様の置き場と実装リポが別なら、実装リポで `d2-run source=<仕様の置き場>` を起動する。
`detect` が返す仕様の実体を `<source>` とし、下の `--source <source>` に毎回渡す。 `source.root` が対象リポの外なら、そのルートを渡してスクリプトに `source.prefix` を再解決させる。対象リポの中なら `source.root` と `source.prefix` を結合して渡す。再開時は進行記録の `source` から同じ値を得る。
別の仕様リポは読み取り専用とし、削除の対象も実装リポに限る。文書だけなら仕様リポを対象リポにする。
`<tag>` は `begin` が返す `state.source_tag`。写しと検査はタグの時点を読む。

以下の略記は、引数を一つずつ渡して実行する。値やファイルの一覧をシェルの式として展開しない。

| 表記 | 実行するコマンド |
|---|---|
| `A <操作> <引数>` | `node <skills>/d2-adopt/scripts/adoptionState.js <操作> --repo <repo> <引数>` |
| `X <ファイル> <引数>` | `node <skills>/d2-adopt/scripts/<ファイル>.js --repo <repo> --source <source> --ref <tag> <引数>` |
| `H <検査>` | `node <skills>/d2-adopt/scripts/checkHandoff.js <検査> --repo <repo> --source <source> --ref <tag>` |
| `R <操作> <引数>` | `node <skills>/d2-common/scripts/deliverPr.js <操作> <repo> --branch adopt/legacy <引数>` |
| `D <操作> <引数>` | `node <skills>/d2-common/scripts/decisionLog.js <操作> --root <repo> <引数>` |

手順 2〜10 の完了時は、手順で指定した成果のうち今回の差分だけを `git add -A -- <該当ファイル…>` で名指しし、`A update --step <番号>` を呼ぶ。成果が 0 件の手順も進行を記録する。手順 11 は `A finish` を使う。
進行記録はスクリプトに任せる。確認ページ、点検の控え、生の検査結果、引き継ぎファイルは管理外に置き、通常の段が追跡する決定ログと記憶の変更は該当手順に含める。
派遣は [派遣のテンプレート](../../d2-run/references/subagent-template.md) の乗り換えの行を使い、同じ手順の担当も順に派遣する。派遣前後の変更パスを照合し、`node <skills>/d2-common/scripts/handoff.js validate <引き継ぎ>` を通す。課題下書きの引き継ぎは `node <skills>/d2-common/scripts/handoff.js file-drafts <引き継ぎ> --root <repo>` で処理する。課題の確定が手順 6 まで待つものは、そこでまとめる。
範囲外の変更、未追跡ファイルまたは検査の失敗があれば、成果と出力を担当に返してその手順で直す。担当が直せない、または同じ受け取りが 3 回失敗したら [取りやめ](#取りやめ)。
保護対象の変更が必要と判明した時点で作業を止め、変更理由を示して [取りやめ](#取りやめ)。

## 1. 点検と範囲の確認

1. `git branch --show-current` で今のブランチを読む。`main` 以外（空欄を含む）なら停止する。`node <skills>/d2-adopt/scripts/inspect.js --repo <repo> --source <source>` を回す。失敗したら `errors`、`old_shape`、`dirty` の該当項目を示して停止する。YAML ライブラリが見つからない場合は、[導入方法](scripts.md)を示して、再起動を待つ。
2. `node <skills>/d2-common/scripts/prereq.js <repo>` でスキルの前提を読む。中ハーネスの未展開は手順 2 に回す。スキルが足りないときは [起動の前提](../../d2-run/references/startup.md#手順-0-前提の確認) に従って止まる。
3. 点検結果と旧版の CI、設定、文書を読む。既存ファイルから、手順 2・7・8 が編集する設定をパスごとに列挙する。生成器で更新する `docs/README.md`・`docs/feedback/README.md` が既存ファイルなら、変更するパスに含める。既存の指示ファイルの扱いと全体横断文書の行き先案もここで示す。保護対象に当たるパスは設定に含めない。旧版の `design/latest/design-event.yaml` に画面があれば、画面一覧と Storybook のソースの置き場も控える。
4. [ページ 1](pages.md#ページ-1-乗り換えの範囲) を提示する。プロジェクトを読み取り専用に保つため、まだ管理外のレビュー置き場が無ければリポ外の作業用ディレクトリに出す。承認の ID は `page:adopt-scope:approve`。答えは人に求める。範囲変更なら点検とページ提示を繰り返す。取りやめなら終了する。承認まで commit はない。

## 2. 開始と前提の展開

1. 承認された設定一覧で `node <skills>/d2-adopt/scripts/inspect.js --repo <repo> --source <source> --write-scope <scope> --allow-setting <パス> ...` を回す。`--allow-setting` は承認済みの既存ファイルごとに 1 回。空なら付けない。`<scope>` は対象リポと仕様の置き場の外にある今回専用の絶対パスで、再開できるようページの控えに残す。点検結果が承認した範囲と異なれば手順 1 に戻る。
2. ページ 1 の問い・承認の答え・範囲の控えのパスを、今回のリポ外の作業用ディレクトリに控えてから `A begin --source <source>` を呼ぶ。読み取れるリモートに同名ブランチがあると停止する。リモートが読めない状態で開始できた場合は PR の送信時に照合される。`state.start_commit` と控えの `commit` が異なれば取りやめる。開始が済んでいれば同じ `begin` の結果に従う。
3. 準備まで・実装ありでは、旧版の CI と同じコマンドと選択条件で旧版のテストを回す。コマンド、工程名、作業ディレクトリ、タグなどの選択条件を値まで控え、削除後も同じ条件を渡せるようにする。 `mkdir -p .distillery/logs/adoption/before` を実行し、工程ごとにテスト名と結果を含むレポートをその下へ出す。旧版の CI の条件で実行対象が空の工程は、理由を控えて前後ともレポートの一覧から除く。[一覧の形式](scripts.md#起動と進行の記録)で `.distillery/logs/adoption/before/reports.json` を作る。 `node <skills>/d2-adopt/scripts/testResults.js --repo <repo> --mode capture --reports .distillery/logs/adoption/before/reports.json` の JSON を `.distillery/logs/adoption/before.json` に控える。結果を確定できない、コマンドが選択条件を再現できない場合は取りやめる。文書だけではこの処理を省く。
4. ページ 1 の前提の確認で `harness.applied: false` なら、作業ブランチで中ハーネスを展開する。信頼済みの `<mh>` の解決、Python と PyYAML の確認は [中ハーネスの展開](../../d2-run/references/startup.md#中ハーネスの展開) のとおり。 `mkdir -p .distillery/logs/mid-harness` の後、`python3 <mh>/scripts/inventory.py . --out .distillery/logs/mid-harness/inventory.json` を実行してページ 1 の配置と照合する。 `python3 <mh>/scripts/scaffold.py . --targets claude-code,codex`、`python3 <mh>/scripts/gen_adapters.py .`、`python3 <mh>/scripts/check_drift.py .` の順に回す。既存の指示は承認された配置を使い、対象外の資産を保持する。手書きの agent や既存の adapter と衝突し、生成が止まった場合はパスを示して取りやめる。通常の main 用の branch 判定と単独 commit に代えて、作業ブランチで今回の `update` に含める。 `harness.applied: true` なら既存の構成を使う。
5. `node <skills>/d2-foundation/scripts/genGitignore.js --cwd .` でログを管理外にし、控えと検査結果を `.distillery/logs/adoption/` に置く。中ハーネスのファイルが無視対象になっていないことを確かめる。ページ 1 の答えを `D add --page page:adopt-scope:approve --question <問い> --answer <回答> --by human` で記録する。再開時は `D list --format json` で同じ問いと答えが記録済みかを確かめ、記録済みならその行を使う。
6. **commit** は中ハーネス、承認済みの既存設定の差分、`.gitignore`、決定ログ。

再開で手順 2 が未完了なら、同じ範囲の控えと `before.json` を読み、保存済みの結果があれば取得を繰り返さない。旧版以降の設定変更があり、変更前のテストの結果が残っていない場合は取りやめる。

## 3. 要求と機能一覧の写し

写しを始める前に `node <skills>/d2-common/scripts/prereq.js <repo>` が exit 0 であることを確かめる。失敗したら `harness` と不足する前提を示して止まる。手順 2 の commit の直後から再開した場合もこの検査を行う。

1. `X copyDocuments`、`X copyUseCases`。前者の `regenerate` が返した各配列の先頭のスクリプトを `<skills>` 基準で解決し、残りを引数として `node` で回す。
2. `X verifyCopies --phase copied --only documents,use-cases`。元の機能一覧が無い場合は手順 5 の生成を待つ。転記直後の未確定欄はここで機械が許した範囲に限る。
3. **commit** は `docs/requirements/**`、`docs/nfr/**` の写しと派生文書。

## 4. 決定

1. 派遣表「乗り換え 決定」で [決定の担当](adopt-decide.md) を派遣する。`<tag>` と `<source>`、点検の全体横断文書、要求・RDRA・非機能の表、旧版の実装設定とテストコマンド、シナリオの置き場（後三者はある場合）を渡す。準備まで・実装ありは、既存の運用に合う `delivery` も ADR に記録する。
2. `H decisions` と [通常の決定・非機能の検査](scripts.md#担当の成果の受け取り) を回し、引き継ぎを処理する。[通常の決定のレビュー](../../d2-run/references/stage-decide.md) と [縦・横レビュー](../../d2-run/references/routing.md#縦横レビュー) に従い、`node <skills>/d2-common/scripts/reviewStep.js run --point decide --target docs/adr --target docs/nfr` から始める。外部レビューはこの場所で行う。直しは対応表と元の証拠を保持して再検査する。
3. [ページ 2](pages.md#ページ-2-決定の承認) を確認に使う。通常の決定の規則が推奨で承認するときは推奨の答えを記録して進む。人に返す場合は次の「ページ 2・3 の回答待ち」に従う。答えが成果を変えるなら同じ担当に戻し、検査と承認を取り直す。
4. `node <skills>/d2-decide/scripts/generateNfrGradeMd.js docs/nfr/nfr-grade.yaml`、`node <skills>/d2-decide/scripts/genArchitectureDoc.js docs/adr docs/adr/architecture.md --rdra docs/requirements/rdra requirements=docs/requirements --cwd .`、`node <skills>/d2-decide/scripts/genAdrIndex.js docs/adr docs/adr/index.md requirements=docs/requirements --cwd .`、`node <skills>/d2-common/scripts/genDocsReadme.js --cwd .`。**commit** は ADR、対応表、非機能の表、派生文書、決定ログ、レビューの正規記録、記憶の変更。答え待ちから進むときは `A update --step 4 --pending-page null`。

### ページ 2・3 の回答待ち

通常の [確認ページの置き場と再開](../../d2-run/references/routing.md#確認ページの置き場と止まった後の再開) に沿って、`D page-open --stage <decide または adopt-result> --file <確認ページ> --ask <問いの ID> ...` を使う。ページ 2 は段が `decide` で承認が `page:decide:approve`、ページ 3 は段が `adopt-result` で承認が `page:adopt-result:approve`。
この手順の成果をステージし、`A update --pending-page <待ちの JSON>` で答え待ちと成果を一緒に commit する。待ちの JSON は `{"number":2,"url":"https://…"}` の形で、ページ 3 なら `number` は 3。この時点では `--step` を進めない。
取りやめの答えは作業ブランチへ記録せず、回答待ちを残したまま、その場で `A abort` を呼ぶ。呼ぶ前に中断したら、次の起動は `await-page` に戻る。同じページを示し、人にもう一度答えてもらう。取りやめの印ができた後の中断は `next: abort` から再開する。
承認または差し戻しは、通常の決まりに従って答えを `D add` で記録し、`D page-close --co-author <attribution の値>` で閉じる。再開では `D page-status` で問いと記録済みの答えを読み、未回答があれば同じ URL とローカルパスを示す。閉じた直後に中断したときは、控えたページの問いと決定ログの答えを照合して同じ回答処理から続ける。通常の控えだけが残ったときは、同じページを使って乗り換えの答え待ちの記録を確定する。差し戻しでは `A update --pending-page null` で答えを確定して待ちを解除し、同じ手順をやり直す。承認では手順を完了する `A update` と一緒に待ちを解除する。

## 5. 予定の契約、機能の名前と画面

1. `X copyContracts` と `X verifyCopies --phase copied --only contracts`。元に機能一覧が無い場合は `node <skills>/d2-requirements/scripts/genUseCases.js docs/requirements/requirements.yaml docs/requirements/rdra/BUC.tsv docs/requirements/use-cases.yaml` で候補を生成し、旧版の仕様イベントに機能一覧があれば元の業務・BUC・機能との一致を確かめる。
2. 派遣表「乗り換え 要求」で [要求の担当](adopt-requirements.md) の機能名確定を行う。旧版の仕様、要求・RDRA、ADR、点検の未確定欄、予定の契約、機能一覧を渡す。確定した機能の英語名と slug を受け取り、[機能一覧の検査](scripts.md#担当の成果の受け取り) を通す。画面の対応づけと課題の登録はこの後に行う。
3. 派遣表「乗り換え 契約」で [全体横断文書](adopt-contract.md#全体横断文書) の行き先の表を受け取る。点検の一覧と承認済みの行き先、`copyContracts.js` の結果、予定の契約、ADR 対応表、機能一覧を渡す。登録済み課題を参照する行があれば手順 6 の登録後に `H cross-cutting`、無ければここで回す。文書だけでは同じ派遣で、契約の移管の表と予定の対応も受け取る。すべての契約を予定の状態に留め、正本に移す処理は次回の基盤へ渡す。
4. 点検に旧版の画面があれば、派遣表「乗り換え 画面」で [画面の担当](adopt-design.md) に旧版の画面と Storybook、確定済みの機能一覧、要求と ADR を渡す。`H screens` と [通常の画面の検査](scripts.md#担当の成果の受け取り) を回す。旧版に画面が無ければ派遣と画面の検査を省く。
5. **commit** は予定の契約、移管の表と予定の対応、全体横断文書の行き先の表と写し、機能一覧、`docs/design/**`。

## 6. 課題

1. 派遣表「乗り換え 要求」で、[詳細仕様から残す決めごと](adopt-requirements.md) の課題下書きを作る。元の詳細仕様、写した要求・RDRA、決定、予定の契約、確定した機能一覧、点検の未確定欄を渡す。
2. `X copyIssues`。要求の担当と全体横断文書の担当の下書きは、[課題の手順](adopt-requirements.md) の根拠と確定済みの slug を使って `docs/feedback/` の通常の課題に登録する。旧版から写した課題のパスと衝突する下書きは新しい課題パスに割り当て、行き先の表も同じパスにそろえる。
3. `H issues`、`H cross-cutting`、`X verifyCopies --phase final --only issues`。**commit** は課題下書きの一覧、登録と転記した課題、行き先の表の課題パス。

## 7. 正本、実行設定と完了済み機能の証拠

文書だけは取り込む契約を 0 件とし、通常の契約のコンパイルは回さない。`A update --step 7` で次へ。

1. 派遣表「乗り換え 契約」で [契約の担当](adopt-contract.md) に、手順 5 の資料、点検が列挙した既存の移行ファイル、既存シナリオとコードを渡す。準備まで・実装ありで既存の移行ファイルが作る DB 表を移す。表が 0 件なら DB 契約を置かない。実装ありでは完了済み機能が使う HTTP・コマンド・非同期の要素も移す。元に対応が無い箇所は担当が根拠を付ける。
2. `contracts/planned/transfers.json` の `db_items` を読み、`to` が `docs/adr/` 配下を指す行があれば、同じ決定の担当に渡す。転記後、手順 4 と同じ決定の検査・レビュー・承認を通す。再承認の答え待ちもページ 2 として控える。手順 7 の回答待ちから再開したら、この再承認の回答処理から続ける。
   正本をこの手順で作った場合は、`node <skills>/d2-contract/scripts/compileContracts.js contracts`、`node <skills>/d2-contract/scripts/compileRdbSchema.js contracts` の順に実行し、生成物を書き出す。その後、[受け取りの表](scripts.md#担当の成果の受け取り) の条件に従い、正本と機能対応の検査、`H contracts`、`H cross-cutting` を回す。
3. 契約を確定した後で、次を順に回す。 `<sample>` は準備までなら `foundation-sample`、実装ありなら機能一覧で最初の完了済み機能の slug。画面の取り込みは手順 5 で画面を受け取った場合に実行する。

   ```text
   node <skills>/d2-foundation/scripts/genRules.js --adr docs/adr --out docs/rules --cwd .
   node <skills>/d2-foundation/scripts/genArchTests.js --adr docs/adr --out .dependency-cruiser.cjs --cwd .
   node <skills>/d2-foundation/scripts/genConfig.js --adr docs/adr --contracts contracts/contracts.json --out .distillery/config.yaml --cwd . --sample <sample>
   node <skills>/d2-foundation/scripts/genCheck.js --cwd .
   node <skills>/d2-decide/scripts/genArchitectureDoc.js docs/adr docs/adr/architecture.md --contracts contracts/contracts.json --rdra docs/requirements/rdra requirements=docs/requirements contracts=contracts --cwd .
   node <skills>/d2-foundation/scripts/importUi.js --from docs/design/storybook-app --cwd .
   ```

4. `node <skills>/d2-common/scripts/deliverPr.js mode <repo>` で取り込み方式を読む。実行設定の `delivery` は承認済み ADR に基づき、`genConfig.js` が生成する。
5. `X tagScenarios` と `X verifyCopies --phase final --only scenarios`。実装ありは `X copyRecords` も回し、`X verifyCopies --phase final --only records` を通す。ページ 2 の待ちから戻った場合は、手順の完了と一緒に `--pending-page null` を渡す。
6. **commit** は契約の正本とその生成物、移管の表、開発ルール、実行設定、一括チェック、hook、派生文書、画面の取り込み、タグの差分、旧版の証拠と完了印。追加の ADR と承認の記録も含める。

## 8. 基盤と実装の記録

文書だけの場合は、下の「指示ファイルの修正と検査」を行い、入口文書と課題一覧を `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` で生成する。**commit** は修正した指示ファイルと生成した文書。基盤の派遣・受理と実装記録の作成を省き、`A update --step 8` で次へ。

1. 手順 7 の commit ID を `git rev-parse HEAD` で読み、`.distillery/logs/adoption/` に控える。再開では同じ値を使う。派遣表「乗り換え 基盤」で [基盤の担当](adopt-foundation.md) に、派遣直前の commit、`<tag>`、点検の控えと指示ファイル、実行設定・開発ルール・一括チェック、既存のテストと CI、見本の slug を渡す。
   準備までで見本に step 定義が要る場合は、`features/step_definitions/**` に新規ファイルだけを追加してよい。既存の step 定義は保護対象で、変更が必要なら取りやめる。
2. 下の「指示ファイルの修正と検査」を行う。`node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` で入口文書と課題一覧を更新してから、派遣直前の commit と引き継ぎを渡す [通常の基盤の検査](scripts.md#担当の成果の受け取り) と `X verifyUnchanged --scope <scope>` を回す。
3. 実装ありでは、完了済み機能ごとに派遣表「乗り換え 実装の記録」で [実装記録の担当](adopt-asbuilt.md) に、`adopted_from.index`、証拠、機能一覧、実行設定、正本の契約、実装、既存シナリオ、レポートを渡す。引き継ぎを処理し、[実装記録の受け取り](scripts.md#担当の成果の受け取り) を通す。
4. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .`。**commit** は受理した基盤、指示ファイル、実装の記録、登録した課題、入口文書と課題一覧。

### 指示ファイルの修正と検査

対象リポに残す `CLAUDE.md`・`AGENTS.md` のうち、ページ 1 で既存設定として承認されたファイルを進行役が直す。準備まで・実装ありでは基盤の担当が返した変更案を使う。文書だけでは進行役が旧版スキル名を含む行と、点検の削除一覧を参照する行を読み、[スキルの役割](../../../README.md#スキル) と手順 3〜6 の成果の置き場に合わせて記述を直す。後継の操作が複数の段にまたがる場合は `d2-run` から該当する通常の流れへ入る手順を書く。移し先のファイルを特定できる参照は、新しいファイルのパスまで書く。削除する記録に後継がなければ、その記録を使う旧版固有の操作の記述を外す。プロジェクト独自の運用は保持する。
修正後に `H instructions` を回す。失敗の `errors` に出たファイルと参照を照合して修正し、再検査する。旧版スキル名のエラーはファイル名までを返すため、該当する行はファイル内で探す。承認の範囲外の修正が要る場合は停止し、対象のパスと理由を示す。対象リポに残す指示ファイルが無い場合は、この修正と検査を省く。

## 9. 検査と結果の確認

1. 差し戻しで入口文書や課題一覧の元になる成果が変わった場合は、`node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` で更新する。`node <skills>/d2-requirements/scripts/validateRequirements.js docs/requirements/requirements.yaml --json` と、次の表の検査を回す。要求の検査は標準出力の人向け要約に続く JSON を控える。通常の決定、機能一覧、画面、実装の記録のコマンドと出力は [受け取りの節の表](scripts.md#担当の成果の受け取り) のとおり。通常の契約のコンパイルを回す条件も同じ節の表に従う。基盤の受理は手順 8 で行い、ここでは下表の一括チェックを回す。

   | 当てはまる場合 | 回す検査 |
   |---|---|
   | すべて | `X verifyCopies --phase final --only documents,use-cases,contracts,issues`、`H decisions`、`H contracts`、`H cross-cutting`、`H issues`、通常の決定・非機能・機能一覧の検査 |
   | 画面を取り込んだ | `H screens` と通常の画面の検査 |
   | 対象リポに残す指示ファイルがある | `H instructions` |
   | 準備まで・実装あり | `X verifyCopies --phase final --only scenarios`、`X verifyUnchanged --scope <scope>`、`node scripts/check.mjs --mode ci`、テスト結果の比較 |
   | 実装あり | `X verifyCopies --phase final --only records` と完了済み機能ごとの実装記録の検査 |

   テスト結果の比較では、手順 2 で控えた旧版と同じテスト選択を使う。 `mkdir -p .distillery/logs/adoption/after` の後、その下にレポートを出し、前と同じ工程名で `.distillery/logs/adoption/after/reports.json` を作る。 `node <skills>/d2-adopt/scripts/testResults.js --repo <repo> --mode compare --reports .distillery/logs/adoption/after/reports.json --before .distillery/logs/adoption/before.json` で比較する。新しく足したテストは一括チェックで実行し、旧版の結果との比較には混ぜない。

   比較の `errors` が空で `retry_required.count` が正なら、その時点の状態で `retry_required.items` のテストを 1 回だけ再実行する。名前で絞れない道具、または TAP の親グループが対象なら、該当する工程全体を回す。再実行のレポートは `.distillery/logs/adoption/after/retry/` に分け、先ほどと同じ工程名・形式で `.distillery/logs/adoption/after/retry/reports.json` を作る。元の前後のレポートを保持し、比較に `--retry-reports .distillery/logs/adoption/after/retry/reports.json` を足す。再開時にこの再実行の結果がそろっていれば、その結果を使う。 `errors` が残れば検査の失敗として扱う。比較が通ったら `flaky` と `previously_failed` の件数と一覧も控える。
2. `X removeLegacy --scope <scope> --dry-run` の一覧とページ 1 の承認範囲を照合する。差し戻し後に新しい成果を足した場合は、その差分を名指しでステージしてから一覧を取る。`git diff --name-only <tag> --` で既存設定の差分、`git diff --name-only --diff-filter=A <tag> --` で追加ファイル、`git status --porcelain=v1 --ignored=matching --untracked-files=all` で残す未追跡ファイルを読む。未 commit の成果も含め、検査の全 JSON、当てはまった検査と該当しない理由を管理外の控えにまとめる。
3. [ページ 3](pages.md#ページ-3-写しと検査の結果) で削除と取り込みの承認を人から得る。回答待ちは上の「ページ 2・3 の回答待ち」のとおり。**commit** は決定ログと、回答処理の結果の進行記録（`A update --step 9 --pending-page null`）。差し戻しで直した成果も再検査してから含める。

## 10. 旧版の削除と再検査

1. `X removeLegacy --scope <scope> --dry-run` の削除対象と削除済みを合わせたパスの集合が手順 9 で承認した一覧と一致することを確かめ、`X removeLegacy --scope <scope>`。一覧が異なれば取りやめる。旧版の削除は同じ参照と範囲の控えで再実行できる。
2. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` の後、手順 9 の検査を回し直す。比較に使う旧版の設定や入力は復旧用タグの控えを使い、削除後の初回と再実行のレポートは削除前の控えと分ける（手順 9 の `after/` を `after-removal/` に読み替える）。成功した検査の `counts` の整数と削除件数を、`copies_documents`、`removed_files` のような英小文字と数字と下線の名前（英小文字で始める）で区別する。0 以上の整数を値とする JSON オブジェクトを `.distillery/logs/adoption/counts.json` に控える。
3. **commit** は旧版の削除と入口文書の更新。ここから中断した場合は検査の控えから手順 11 へ進む。検査が落ちて直せない場合は削除の途中でも取りやめる。

## 11. 取り込みと通常の流れへの復帰

1. 手順 10 が commit 済みなら `A finish --counts <counts.json の内容>`。**commit** は完了の記録。完了済みの場合は記録の `kind`、`source_tag`、`counts` を使う。
2. 文書だけ、または `deliverPr.js mode` が `local` を返す場合は `A integrate`。準備まで・実装ありで `pr` の場合は `R open` → `R wait` → `R merge`。[通常の PR](../../d2-run/references/pr-delivery.md) の前提と検査結果の扱いに従い、取り込み可能と確認したときに `R merge` を呼ぶ。タイムアウトなら控えた同じ PR の待ちから続ける。作成が途中なら `R open` を再実行する。リモートで取り込み済みの片付けは `R merge`。
3. 取り込みに失敗したら出力を読む。main が進み、既存の取り込みの口で更新できない場合は、ブランチを手で操作せず、開始時の commit と取り込み先を示して停止する。取り込み済みの変更は通常の流れで扱う。
4. 完了報告に復旧用のタグ名と開始 commit、各件数、残った課題、人が片付ける未追跡ファイル、手動の trust 設定を載せる。削除後のテスト結果で不安定としたテストや前だけ落ちたテストがあれば、その件数と一覧を載せる。PR 側の片付けでタグが消えた場合も、開始 commit を復旧の起点として示す。中ハーネスの trust は `python3 <mh>/scripts/trust_status.py .` の結果を載せる。
5. 通常の起動の前提を確認し、名指しを付けずに `node <skills>/d2-common/scripts/nextAction.js <repo>` を回し、返った結果に従う。先に片付ける未処理の課題などが無い場合は、文書だけは基盤の段、準備までは最初の機能、実装ありは次の機能へ進む。

## 取りやめ

開始前は何もしない。開始後は `A abort`。成功したら復旧先の `commit` と `left_untracked` に返ったパスを報告する。復元後の hook 設定は `git config --local --get-all core.hooksPath` で読み、exit 1 で値が空なら未設定と報告する。
取りやめは作業ブランチと復旧用タグを片付ける。人の未確定の変更を自動で捨てる操作は使わない。

| `abort` が止まった理由 | 人に示すもの |
|---|---|
| 未 commit の変更や無視対象外の未追跡ファイル | スクリプトが返したパスと、保存・整理後に同じ操作で再開すること |
| リモートに同名ブランチがある | リモート名、ブランチ、照合結果。今回の PR と確認できた場合は人が PR を閉じてリモートの枝を片付け、進行役は `R forget` で控えを片付けてから再開。出所が不明なら持ち主と用途が確定するまで停止 |
| リモートに同名ブランチが無く、PR の控えだけがある | `abort` の `errors` を読む。「取り込みを待っている PR があります」なら、リモートに同名ブランチが無く未取り込みであることを検査する `R forget` を呼ぶ。 `ok: true` なら `A abort` を再実行する。「リモートの main に取り込み済みです」、または `forget` の `reason: adoption_already_merged` なら、手順 11 の片付けへ進む |
| 別の worktree が使っている | 開始場所と使用中の worktree。人に使用を終えてもらい、開始した場所で再開 |
| リモートを読めない、main や復旧用タグが一致しない、すでに取り込み済み | スクリプトの理由と参照を示して停止。リモートが読めるようになった場合は再実行し、取り込み済みなら片付けの判定に従う |
