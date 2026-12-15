# Git の手順 (UC ごとの branch / squash / main への取り込み / 上流の差分 / 開き直し)

v1 (dist-impl-run「UCのsquash・push・PR作成」) を次の点で簡素化した:
lease と review HTML の追跡除外を廃止 (`.distillery/runs/*/reports` は .gitignore)、trailer で系譜を残す。
main への取り込み方は、実行設定の `delivery` で決まる (0.5.0。GitHub flow):

| `delivery` | 取り込み方 |
|---|---|
| `pr` (既定) | UC は squash して、PR で main に取り込む (CI が通ってから merge commit で)。上流の差分・基盤・課題だけの取り込みも PR にする。main へ直接 push しない。手順は [pr-delivery.md](pr-delivery.md) |
| `local` | UC は squash して main へ ff merge する (この文書の「手順 (main への取り込み)」)。remote の無いリポや GitHub 以外のホストで使う |

この文書は、どちらにも共通の約束と、`local` の取り込みの手順を書く。「main へ ff merge する」「main の上で commit する」「push する」と書いた所は、`pr` のときは pr-delivery.md の「`pr` と `local` で分かれるところ」のとおりに読み替える。
issue は使わない: 課題は `docs/feedback/` のファイルにする。課題は戻し先 (`target_step`) で振り分け、上流の差分 (要求・決定・基盤) か開き直した UC の main マージが反映して消す (0.2.0。0.1.27〜0.1.36 の還流は廃止)。
**git 操作はオーケストレータ (d2-run) だけが行う** (単一コミッタ)。サブエージェントには git 禁止を必ず伝える。GitHub に依存する操作は `deliverPr.js` だけが行う。

## commit の attribution (0.1.30)

用語を 2 つ分ける:

- **attribution 行** = ハーネスが指定する trailer 1 行 (例 `Co-Authored-By: <モデル名> <noreply@anthropic.com>`)
- **attribution の値** = その行のキー `Co-Authored-By: ` を除いた部分 (例 `<モデル名> <noreply@anthropic.com>`)。`prTrailers.js --co-author` はこちらを受け取り、スクリプトがキーを付ける (行を渡すとキーが二重になる)

d2-run が作る**すべての commit** (簿記の commit `impl(<slug>): <stage>`・`legacy delivered`・`issues to feedback`・`delivered`・`reorder stages`、`req: initial requirements`・`decide: ...`・`foundation: ...`・`req(<slug>): scenarios` を含む) に attribution 行を trailer で付ける (0.1.28 実走 L14):

| commit の作り方 | 付け方 |
|---|---|
| `git commit -m "<件名>"` | `git commit -m "<件名>" -m "<attribution 行>"` (2 つ目の `-m` が最後の段落になり、git が trailer として扱う) |
| 本文ファイル (`git commit -F`。`req: feedback`) | trailer の末尾に attribution 行を書く |
| squash (`prTrailers.js`) | `--co-author "<attribution の値>"` (今のまま) |
| プラグインへ持ち帰る書き換え (`FB reclassify`。スクリプトが commit する) | `--co-author "<attribution の値>"` |

## UC branch の開始と再開

1. 開始条件: 作業ツリーが clean (`implPaths.js dirty` の `clean` が `true`。startup.md「手順 5: 作業ツリーの clean 判定」)、detached HEAD でない、`feature/*` 上でない、
   upstream と HEAD が一致。満たさなければ勝手に stash / commit せず、整理を依頼して停止する。
   upstream が設定されていなければ (リモート無し・base を未 push。`git rev-parse --abbrev-ref @{upstream}` が失敗する)
   upstream 一致の条件は飛ばし、報告に「upstream なし」と書く (0.1.16 実走)
2. `use-cases.yaml` の `slug` で `node <skills>/d2-common/scripts/startFeature.js . <slug>` を回す。スクリプトが分岐前の HEAD を読み、その commit から `feature/<slug>` を作り、run を開いて `branch_started {base_branch, base_head, feature_branch}` を記録する。
   起点の ID を手で書かない。成功後に `models_resolved` を記録する (stage-uc.md「始めるとき」)。branch の作成後に記録が作れなかった場合は、その状態で新しい作業を始めず止まって報告する。
3. 再開時 (main マージの done が無い) は `branch_started` の `feature_branch` と現在 branch が一致することを確認する。違う branch なら
   clean のときだけ switch。`base_head` (`runState.js status` の `base_head`。写し直した後は写し直した先の main) が HEAD の祖先でなければ停止する。
   main マージ 1 の 2 で止まった後に人が feature に足した commit (UC と無関係な static の落ちの修正。main-merge.md「手順 1: 3 つの作業」) も件名は `impl(<slug>): ` なので件名の検査を通り、squash で UC の 1 commit に入る (0.1.32 実走 P1)
4. main マージの done がある UC は終わっている (feature は main マージの最後に消す。残っていれば起動時の自動選択の `cleanup` が片付ける)。push 失敗から再開するときと、完了時の点検ログは main-merge.md「取り込み後の片付け」に従う。remote `origin` があり `origin/main..main` に commit があれば、
   自動選択の `push` が `git push origin main` をやり直す (main マージ・上流の差分のどれの後でも同じ。`delivery: local` のときだけ。`pr` のときは main へ push せず、自動選択は取り込み待ちの PR を `pr` で返す)

## 段階ごとの commit

段階の done を書いたら、その段階の write-set を `impl(<slug>): <stage>` で commit する
(例 `impl(register-loan): scaffold`)。`.distillery/runs/<slug>/` の events / done / attempt は含める。
reports は .gitignore 済みで含めない。シナリオ承認は `req(<slug>): scenarios` で commit する。
main マージの done は main の上で commit する (`impl(<slug>): delivered`。`delivery: pr` のときは feature の上で commit し、PR が main に運ぶ)。UC の課題は main マージの squash の前に feature の上で課題ファイルにして commit する (`impl(<slug>): issues to feedback`)。
上流の差分の commit (`req: feedback`・`decide: feedback`・`foundation: feedback`) は一時の branch `upstream/<課題の名前>` で作って main へ ff する (下の「要求の差分」)。開き直しの commit (`impl(<slug>): reopen`) は main の上で作る (下の「開き直しと上流で止めるとき」)。

## squash と main への取り込みの条件

次をすべて満たすときだけ実行する。1 つでも欠ければ禁止。

- 最新のレビュー証跡に対する人の承認 (`review_approved`) が有効で、要回答の前提がすべて回答済み
- `reports/gates.json` の `result: pass`、findings の open blocker が 0
- 現在 branch が `feature_branch`、working tree と index が clean、`base_head` が HEAD の祖先
- remote `origin` があれば、`git fetch origin` の後に `origin/main` が `main` の祖先か同じ (`delivery: pr` のときは、満たさなければ載せ直してから。pr-delivery.md「main が進んだとき」)

- UC の課題がすべて課題ファイルになっている (`runState.js status` の `unfiled_issues` が空。`feedbackBatch.js file-issues <run>` が作る)

課題の反映は条件に入れない (課題は戻し先で振り分ける。保留 `feedback_deferred` は新しくは書かない)。

## 手順 (squash)

1. 作業ツリーが clean (`implPaths.js dirty` の `clean` が `true`。対象の外の未追跡 (`ignored`) は数えず、squash にも入らない)、`git diff --quiet`、`git diff --cached --quiet`、
   `git merge-base --is-ancestor <base_head> HEAD`、`git log <base_head>..HEAD` に merge commit が無いことを確認。
   件名の検査 (`git log <base_head>..HEAD --format=%s` の件名がすべて `impl(<slug>): ` か `req(<slug>): ` で始まる。段階ごとの commit の規則。d2-run 以外が足した commit はこの形にならない) は
   **main マージ 1 の冒頭で検査済み** (main-merge.md「手順 1: 3 つの作業」。gates.json の作り直しや課題ファイルの commit より前に見る。0.1.32 N1)。
   そうでなければ (UC 外の commit が混ざっている) squash せず止まって報告する (混ざった commit の一覧を添える。整理は人が決める。0.1.29 実走 M3)。
   変更の中身が UC の範囲に収まることは各段階の受理 (write-set の逸脱検査) が commit の前に止めているので、ここでは件名だけを見る。
   止まった後の再開 (0.1.32 N3): 人が混入した commit を落とす (rebase)。残りは段階の commit なので、再開は main マージ 1 から (gates.json は常に作り直す)。`base_head` が HEAD の祖先であることは再開の判定 (上の「UC branch の開始と再開」3) で確かめる
2. 復旧用 ref `refs/distillery2/pre-squash/<slug>/<timestamp>` を `git update-ref` で現在 HEAD に作る。作れなければ squash しない。`<timestamp>` は `date -u +%Y%m%dT%H%M%SZ` (UTC。固定値を書かない。0.1.32 O3。要求の差分の `abandoned/`・旧形式の `legacy/` の `<ts>` も同じ)
3. `git reset --soft <base_head>`。`use-cases.yaml` の該当行を `status: done` にして stage する (0.1.30〜0.1.31 の `carry_over` の持ち越しは 0.1.32 でやめた。`review_approved` に残る `carry_over.carry` は読まず、main マージ後の起動の自動選択 3 が要求の差分に載せる)
4. `<skills>/d2-common/scripts/prTrailers.js --run .distillery/runs/<slug> --strict --base <base_head> --commit-message "feat: <UC 名>" --co-author "<attribution の値>"` で本文を作り
   (`--base` には 3 で使った `<base_head>` をそのまま渡す。省略時の自動選択 (origin/HEAD → main → master) は UC の開始ブランチと違うことがある。必須 trailer が
   欠けていれば exit 1 で止まる)、`git commit -F <本文ファイル>` で
   exactly 1 commit を作る。件名は `feat: <UC 名 (日本語)>`。`git rev-list --count <base_head>..HEAD` が 1 でなければ取り込まない。
   失敗したら `git reset --soft <復旧用 ref>` で戻す。本文ファイルは `<run>/reports/` (gitignore) に置く
5. 引数が `merge=hold` なら、ここで止めて報告する

## 手順 (main への取り込み)

`delivery: local` の手順である。`pr` のときは、feature の上で main マージの done を commit し、PR を作り、CI を待って取り込む (pr-delivery.md「機能の取り込み」。main と控えの ref は push しない)。

1. `git switch main` → `git merge --ff-only feature/<slug>`。ff できなければ (main が `base_head` から進んでいる) 止まって報告する (rebase は人が判断)
2. main の上で main マージの done (`runState.js done <run> deliver '{"squash":"<フル sha>","base_head":"<base_head>"}'`。sha は短縮しない) と、④ の冒頭で遅らせた場合だけの `models_resolved` (遅らせた = run の events に解決済み ID の `models_resolved` が無い。冒頭で記録済みなら無いことはないので記録しない。0.1.29 実走 M2・0.1.32 O1) と README を
   `impl(<slug>): delivered` で commit する。**main マージ済みの正は main にある `stages/deliver.done.yaml`** (GitHub の PR の状態ではない。`pr` のときも、PR が取り込まれてこのファイルが main に入ったときが完了)
3. remote `origin` があれば `git push origin main` → `git push origin 'refs/distillery2/*:refs/distillery2/*'`。拒否されたら止まって報告する (保護された main など。force push はしない)
4. `git branch -d feature/<slug>`
5. 次の UC は main から新しい run で始める (自動では続けない)

main マージの done の commit と 4 の間で止まると、feature が残る。次の起動の自動選択 (`cleanup`) が「main の run に main マージの done がある feature」を main マージ済みとみなす。main-merge.md「取り込み後の片付け」に従う。

## 旧形式の片付け (0.1.25 までに PR で main マージした run)

手順の正本は main-merge.md の「旧形式の run」。git の約束だけを書く。

- 人が「main マージ済み」と答えたら main の上で `runState.js mark-legacy-delivered` → `impl(<slug>): legacy delivered` で commit する
- 残っている `feature/<slug>` は `git update-ref refs/distillery2/legacy/<slug>/<ts> feature/<slug>` で退避してから `git branch -D feature/<slug>`。squash merge で入れた feature は main の祖先でないことがあり `-d` では消せないので、常に退避してから `-D` (0.1.28 の試し運転では祖先だった)。

## commit trailer

`<skills>/d2-common/scripts/prTrailers.js` が run state から作る。`git interpret-trailers` 互換の `Key: value` 行。

| trailer | 値 |
|---|---|
| UC | `<業務>/<BUC>/<UC>` |
| UC-Slug | slug |
| Basis-Requirements / Basis-Adr / Basis-Contracts | 各上流ディレクトリの最終 commit sha (basis.js stamp)。**base branch との merge-base から遡る** (UC branch 上の commit は squash で消えるため。`--base` で起点を指定できる) |
| Basis-Base | Basis-* の起点 (base branch との merge-base の sha)。`--strict` では必須 (解決できなければ `--base` を渡す) |
| Basis-Changed | base 以降に UC branch で変えた上流 (`requirements adr contracts` のうち該当)。この squash commit 自身が差分を含む印 (無ければ省略) |
| Co-Authored-By | `--co-author` で渡した attribution の値 (キー無し。複数可) |
| Gates | `static=pass unit=pass contract=pass uc-bdd=pass acceptance=pass` (gates.json から。受入が対象なしのときは `acceptance=not_applicable`) |
| Assumptions | `confirmed=<n> auto=<n> rejected=<n>` (review_approved の decisions から) |
| As-Built | `docs/as-built/<業務>/<UC>/index.md` |

課題ファイルを消す commit の trailer は次のとおり (取り込んだ記録はこの trailer だけ。UC の run のイベントには書かない):

| trailer | どの commit | 値 |
|---|---|---|
| Feedback-Consumed | 上流の差分の commit (`req: feedback`・`decide: feedback`・`foundation: feedback`)、開き直した UC の squash commit | `docs/feedback/<issue>.md` (反映して消した課題ファイル。1 件 1 行) |
| Feedback-Dismissed | 上流の差分の commit | `docs/feedback/<issue>.md` (確認ページで取り下げて消した課題ファイル) |
| Feedback-Reclassified / Feedback-Kind-Original | プラグインへ持ち帰る書き換えの commit (`FB reclassify`) | `docs/feedback/<issue>.md` (`kind: plugin` に書き換えた課題ファイル) / 元の `kind` |

0.1.27〜0.1.36 の還流の commit には `Feedback-Kind`・`Feedback-From-UC`・`Feedback-Result`・`Feedback-Stopped` もある (読むだけ。0.2.0 は書かない)。

## 要求の差分

手順の正本は stage-requirements.md の「要求の差分」。ここには git の約束だけを書く。

- 一時の branch `upstream/<課題の名前>` で行い、確定してから `git merge --ff-only` で main を進める (進行中の UC が無いときだけ。決定の差分・基盤の差分も同じ。routing.md「上流の差分の branch」。`delivery: pr` のときは、その branch を PR で取り込む)。段ごとの commit は squash しない (basis が commit の ID を使う。PR も merge commit で取り込むので ID は変わらない)。途中で止まっても main は汚れず、自動選択の `continue-upstream` が同じ branch で続ける
- 反映した課題ファイルと取り下げた課題ファイルを `git rm` し、要求の変更と同じ commit (`req: feedback`) にする。trailer は `Feedback-Consumed:` / `Feedback-Dismissed:`。
  本文は `.distillery/logs/` の本文ファイルに書いて `git commit -F` で作る (main マージの squash と同じ書き方)
- main マージ済みなのに課題ファイルにしていない run の課題 (移行) は、起動時の自動選択 (`migrate`) で `feedbackBatch.js file-issues` が課題ファイルにし、`impl(<slug>): issues to feedback` で main に commit する (要求の差分より前)
- 上流で止めた UC の feature は消さない。止めた課題がすべて main から消えたら、下の「写し直し」で新しい main の上へ運ぶ (0.2.0 までは `refs/distillery2/abandoned/` へ退避して捨てていた)

## 開き直しと上流で止めるとき

手順の正本は d2-run の [routing.md](routing.md)。ここには git の約束だけを書く。

- 開き直し (`runState.js reopen --from <段>`) は main の上で行い、`impl(<slug>): reopen` で commit する。その UC は main から新しい feature で始まる。きっかけの課題ファイルは、その UC の main マージで `git rm` して squash の 1 commit に入れる (`Feedback-Consumed:`)
- 機能の中の巻き戻し (`runState.js rewind`) は feature の上で行い、`impl(<slug>): rewind <段>` で commit する (main は動かさない)
- 上流で止めるとき、課題ファイルは main に commit する。feature の上にいるので、一時の worktree (`.distillery/worktrees/<slug>/<issue>`、branch `feedback-req/<slug>/<issue>`) で commit し、
  `git fetch . feedback-req/<slug>/<issue>:main` で main を ff する (main を checkout しない。`delivery: pr` のときは、その branch を PR で取り込む)
- `delivery: pr` のとき、main の上で作る commit (開き直し・移行など) は `main-work/<短い名前>` の branch で作り、PR で取り込む (pr-delivery.md「main の上で作る commit」)
- 0.1.x の途中で止まった還流のバッチは、取り込み済みなら `FB merge` で後始末、そうでなければ `FB abandon` で branch・worktree・状態を消す (課題ファイルは main に残る)

## 写し直し (上流で止めた機能を新しい main の上へ運ぶ)

手順の正本は d2-run の [routing.md](routing.md)「写し直し」。git の操作は `resumeAfterUpstream.js run` がすべて行う (進行役は手で組まない)。ここには git の約束だけを書く。

- merge commit も rebase も使わない。`git merge-tree --write-tree --merge-base <有効な base_head> <main> feature/<slug>` の tree を、main の先端を親とする 1 つの commit (`impl(<slug>): resume after upstream`) にし、`git update-ref` で feature を付け替える。
  feature には merge commit が入らず、`<新しい base_head>..HEAD` の件名はすべて `impl(<slug>): ` のままなので、main マージ 1 の件名の検査と squash がそのまま通る
- 有効な base_head は `runState.js status` の `base_head`: 最後の `resumed_after_upstream` の `base_head` (写し直した先の main)、無ければ `branch_started` の `base_head`。件名の検査・squash の `reset --soft`・`prTrailers.js --base`・verify の変更ファイル・契約のレビューの対象はすべてこれを使う
- 付け替える前の feature は `refs/distillery2/paused/<slug>/<ts>` に控える (消さない)
- remote `origin` があれば、main を push するたびに続けて `git push origin 'refs/distillery2/*:refs/distillery2/*'` で控えの ref (`paused/`・`pre-squash/`・`legacy/`) も push する (既定の push に乗らず、手元にしか残らないため。`delivery: local` のときだけ。`pr` のときは main も控えの ref も push しない)
- 入口は 2 つ: 上流で止めた機能 (止めた課題がすべて main から消えた) と、main が進んだ機能 (`--reason main-advanced`。`delivery: pr` で、取り込む前にほかの取り込みで main が進んだとき。止めた課題が無くても回せる)。処理の中身は同じで、`resumed_after_upstream` に `reason: main_advanced` が残る。
  main が進んだだけで、衝突も古くなった生成物も無ければ、続きの段は `deliver` (main マージの done だけを退避する。載せ直すと commit の ID が変わるので、main マージをやり直して作り直す)。
  古くなった生成物は、基準 (basis) の上流のフォルダの内容が、載せ直しの前後で変わったものだけである (載せ直すと機能の変更が 1 commit にまとまり、commit の ID は必ず変わるので、ID だけでは比べない)。
  古くなった生成物があれば、実装の記録だけでも続きの段は `tier` (基にした上流の内容が変わったので、実装が合うかを確かめ直す。人レビューの承認も退避する)。
  衝突しなくても、機能が変えたファイルを main も変えていたら、続きの段は `verify` より後にならない (検証と人レビューをやり直す)。
  衝突も古くなった生成物も無く、機能が変えたファイルを main が変えていない載せ直しは、写し直しの回数に数えない (`resumed_after_upstream` に `counted: false` が残る)
- 上流の段の決めたことの記録 (`.distillery/decisions.jsonl`。追記だけ) を両方が足していたら、衝突に数えず、main の行の後に機能の側の行を残す (担当の書き込み範囲に無いので、差分を渡さない)
- 統合できなかったファイルは main の側を採り、機能側の差分を `<run>/resume/<n>/` に残す (担当が反映するか、理由を付けて取り下げる)。機能の run の記録 (`.distillery/runs/<slug>/`) が衝突したら写し直さずに止まる
- 写し直しの途中で main が進んだら、付け替えの前なら新しい main で作り直し、付け替えの後なら止まる (人が main に commit したときだけ起きる)
- 処理の記録は `.distillery/logs/resume-<slug>.json` (git 管理外)。途中で止まったら同じコマンドで続きから終わる (付け替えの後に人が直してよいのは、処理の記録の `conflicts` のファイルだけ。続きの commit に入る)。写し直しは 1 つの機能で 3 回まで (超えたら exit 3。人に返す)
