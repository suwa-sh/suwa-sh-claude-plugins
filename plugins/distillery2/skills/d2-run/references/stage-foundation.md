# ③ 基盤

言語に依存しないものを distillery2 のスクリプトで作り、契約の骨格と画面部品を作り、基盤の担当に土台を作らせ、検査して受理する。

| 作るもの | 作る人 |
|---|---|
| 開発ルール、依存の向きの検査の設定、実行設定、一括チェックと hook、`.gitignore` の管理ブロック、構成図、入口の文書 | 進行役 (distillery2 のスクリプトを回す) |
| 契約の骨格 | 契約の担当 (sub `d2-contract mode=skeleton`) |
| 画面部品 (画面のティアがあるとき) | 画面部品の担当 (sub `d2-design`)。`packages/ui/` への取り込みは進行役 |
| ティアの骨格、テストの土台、qlty の設定、CI の定義、hook の導入、契約テスト、最初の移行ファイル、道具の導入 | 基盤の担当 (sub `d2-foundation`) |
| 基盤の決めごとの文書 (`docs/foundation/conventions.md`。決定の記録に無い細部を決めて作ったことのうち、後の段が頼るもの) | 基盤の担当 (同じ派遣の中で書く) |
| 受理 | 進行役 (受理の検査 `checkFoundation.js` と、目で確かめる項目) |

スクリプトの読むもの・書くものは `<skills>/d2-foundation/references/scripts.md`、受理の検査の項目は `<skills>/d2-foundation/references/acceptance.md` にある。
どのスクリプトも派遣も、再実行して安全である (中断したら同じ手順から再開する)。

## 手順

| 順 | すること |
|---|---|
| 1 | 進行役がスクリプトで、開発ルール・実行設定・一括チェックを作る |
| 2 | 契約の骨格を作る |
| 3 | 画面部品を作る (画面のティアがあるとき) |
| 4 | 契約の骨格と画面部品を、先に commit する |
| 5 | 進行役がスクリプトで契約込みに作り直して commit し、基盤の担当を派遣し、受理の検査をする |
| 6 | 引き継ぎファイルを処理し、目で確かめ、基盤のレビューを回し、確認して commit する |

1. 進行役が、対象リポのルートで順に回す (1 コマンドずつ)。この時点の genConfig は `contracts: []` の警告付きでよい。
   ```
   node <skills>/d2-foundation/scripts/genRules.js --adr docs/adr --out docs/rules --cwd .
   node <skills>/d2-foundation/scripts/genArchTests.js --adr docs/adr --out .dependency-cruiser.cjs --cwd .
   node <skills>/d2-foundation/scripts/genConfig.js --adr docs/adr --contracts contracts/contracts.json --out .distillery/config.yaml --cwd .
   node <skills>/d2-foundation/scripts/genCheck.js --cwd .
   node <skills>/d2-foundation/scripts/genGitignore.js --cwd .
   ```
   進行役は、対象リポに道具や依存を入れない。契約のまとめの道具 (OpenAPI か AsyncAPI の契約を持つ構成だけ) は、2 の契約の骨格の担当が入れる。ほかの道具は、5 の基盤の担当が入れる
2. sub `d2-contract mode=skeleton`。担当が契約のまとめの道具を入れたとき (依存の一覧と lockfile が作業ツリーに増えたとき) は、受理の後すぐに、その 2 つだけを commit する: `git add package.json package-lock.json` → `git commit -m "foundation: contract bundle tools" -m "<attribution 行>"`
   (次の担当の受理で、前の担当の変更が範囲の外の変更に見えないようにする。`delivery: pr` のときは、pr-delivery.md のとおり、この commit の前に `git switch -c foundation/bootstrap`)
3. 画面のティアと移した画面の検査結果で分ける。

   | 条件 | すること |
   |---|---|
   | 画面のティアが無い | `ui=false`。画面担当の派遣と完了報告の待機を省き、手順 4 へ進む |
   | 画面のティアがあり、検査済みの移した画面がある | 元の名前と経路のある `docs/design/screens.yaml` と `docs/design/storybook-app` が `validateScreens.js` を通る場合。画面を再利用し、`ui=true`。画面担当の派遣と完了報告の待機を省き、手順 4 へ進む |
   | 画面のティアがあり、検査済みの移した画面が無い | sub `d2-design`。完了報告が届くまで待ち、部品の生成を報告したら `ui=true`、画面を持たないため skip と報告したら `ui=false` |

4. 契約の骨格と画面部品だけを先に commit する: `git add contracts docs/design` → `git commit -m "foundation: contracts and design" -m "<attribution 行>"`
   (`docs/design` が無ければ `contracts` だけ。変更が無ければ飛ばす)
5. 進行役が、契約込みで作り直してから、基盤の担当を派遣する。
   1. スクリプトを順に回す (1 コマンドずつ)。画面部品の取り込み (最後の行) は `ui=true` のときだけ。
      ```
      node <skills>/d2-foundation/scripts/genConfig.js --adr docs/adr --contracts contracts/contracts.json --out .distillery/config.yaml --cwd .
      node <skills>/d2-foundation/scripts/genCheck.js --cwd .
      node <skills>/d2-decide/scripts/genArchitectureDoc.js docs/adr docs/adr/architecture.md --contracts contracts/contracts.json --rdra docs/requirements/rdra requirements=docs/requirements contracts=contracts --cwd .
      node <skills>/d2-foundation/scripts/importUi.js --from docs/design/storybook-app --cwd .
      ```
   2. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` → `git add -A` → `git commit -m "foundation: rules and config" -m "<attribution 行>"`。
      この commit の ID を控える (`git rev-parse HEAD`)。担当の変更の範囲を、この commit からの差で確かめる
   3. sub `d2-foundation`。派遣文に `受理の検査の --base: <2 の commit の ID>` を添える。担当は commit しない
   4. 受理の検査をする (下の「受理の検査 (手順 5)」)。満たさなければ、結果を添えて担当に差し戻す。3 回続けて満たさなければ、報告を添えて人に見せ、先へ進まない。
      前の段の担当のファイルが整形か lint で落ちたときは、下の「前の段の担当のファイルが整形で落ちたとき」と「lint で落ちたとき」で直す。
      落ちたのが `full_check` だけで、担当が原因を止める課題として返したときは、差し戻さずに、下の「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」に従う
6. 実際に派遣した担当の引き継ぎファイルだけを処理する。目で確かめる項目 (`<skills>/d2-foundation/references/acceptance.md`) を確かめ、基盤のレビュー (`--point foundation`) を回す。
   レビュー後に契約や画面部品を直すときは、下の「契約・画面を直した後の手順」に従う。受理と当てはまる目視の項目を確かめてから、レビューの残りと確認へ進む。基盤の担当が直したものは手順 6 の commit にまとめる。
   `.distillery/config.yaml` の tiers / contracts / commands / capabilities と、受理の検査の結果を確認ページに載せ (モードの規則で人に返す問いがあるときだけ止まり、無ければ推奨で承認して記録。置き場と、止まるときの控えは routing.md「確認ページの置き場と、止まった後の再開」。次の起動は、担当を派遣し直さずに、受理の検査の結果の確認から続ける)、
   承認後に `node <skills>/d2-common/scripts/genDocsReadme.js` で `docs/README.md` を更新し、`git add -A` → `git commit -m "foundation: skeleton, tests, ci" -m "<attribution 行>"`
   (契約や画面だけの修正では、手順 4 から繰り返さない)

上流への課題 (基盤の担当・契約の骨格の担当・基盤のレビューが返した、戻し先が決定か要求の課題) が残っているときの順:

| 順 | すること |
|---|---|
| 1 | 課題は、手順 6 の引き継ぎファイルの処理で課題ファイルにする (`docs/feedback/`。基盤の commit に入る) |
| 2 | 確認ページ 1 枚に、基盤の承認の問い (`page:foundation:approve`) と、課題ごとの問い (`page:upstream:<課題>`) を並べる。止まるときの控え (`page-open`) には、承認の問いも課題の問いも入れる (routing.md「確認ページの置き場と、止まった後の再開」) |
| 3 | **基盤を先に確定する。** 基盤が承認されたら、上流への課題が残っていても、手順 6 の commit をして、`delivery: pr` なら基盤の PR を取り込む。基盤の取り込みを、決定の直しで待たせない (課題は基盤の成果物を壊すものではなく、決定の記録の直しである。基盤の branch の上では、決定の差分を回さない) |
| 4 | 取り込んだ後の自動選択が、上流の差分 (決定の差分・要求の差分) を選ぶ。決定の直しが実行設定を変えたら、同じ branch のまま基盤の差分が続く (routing.md「上流の差分」) |

確認ページで「取り下げる」と答えた課題と、受理の検査で解消を確かめた課題 (下の「lint で落ちたとき」) のファイルは、手順 6 の `genDocsReadme.js` の前に消し (この段で作った、まだ commit していないファイルは `rm`。commit 済みのファイルは `git rm`)、commit の本文に `Feedback-Dismissed: docs/feedback/<issue>.md` を足す (残すと、取り込んだ後の自動選択が、その課題の上流の差分を選ぶ)。

この順は、受理の検査が通った基盤に当てはまる (検査が通らない基盤は、確認ページへ進まない)。
例外は 1 つである (下の「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」)。

順序の理由:

- 実行設定と一括チェックは契約 (`contracts/contracts.json`) を読むので、契約の骨格の後にもう一度作る。
- 基盤の担当は、契約 (契約テストと最初の移行ファイルの元) と実行設定 (動かすコマンド) を読むので、手順 5 の 2 の後に派遣する。
- 手順 4 で先に commit するのは、手順 5 が作る実行設定・構成図・画面部品の取り込み記録が、入力を最後に commit した commit を basis に記録するためである。未 commit のままだと basis が空になり、契約や画面が変わっても古さを検出できない。
- 手順 5 の 2 で commit するのは、担当の変更と、distillery2 が作ったファイルを、git の上で分けるためである。

取り込み方 (`node <skills>/d2-common/scripts/deliverPr.js mode .` の `delivery`。手順 1 が実行設定を作った後に見る) で、commit の置き場が変わる。

| `delivery` | commit の置き場 |
|---|---|
| `pr` (既定) | 最初の commit (手順 2 の契約のまとめの道具の commit。無ければ手順 4 の commit) の前に `git switch -c foundation/bootstrap` (既にあれば `git switch foundation/bootstrap`)。手順 6 の commit の後に、基盤を PR で取り込む ([pr-delivery.md](pr-delivery.md)「上流の直し・基盤・課題だけの取り込み」)。① と ② の commit は手元の main にあり、基盤の PR が一緒に運ぶ。基盤の PR の CI が通って取り込まれたら、基盤は完了 |
| `local` | main に commit する |

## 受理の検査 (手順 5)

1. `node <skills>/d2-common/scripts/genDocsReadme.js --cwd .` で、入口の文書を作り直す (担当が見本のシナリオを置くと古くなる。古いままだと、一括チェックの生成物の鮮度の検査で落ちる)
2. `node <skills>/d2-foundation/scripts/checkFoundation.js --base <比較元の commit の ID> --handoff <基盤の担当の引き継ぎファイル> --cwd .` が exit 0。比較元は手順 5 の 2 の commit。契約・画面を直したときは「契約・画面を直した後の手順」で更新した値を使う

検査は、次を 1 本で確かめ、項目ごとの合否と理由を JSON で出す (同じものが `.distillery/runs/foundation-sample/reports/foundation.json` に残る)。

| 確かめること | 落ちたときの戻し先 |
|---|---|
| 担当の変更が、distillery2 が作るファイル (決定の記録・要求・契約・開発ルール・実行設定・一括チェックと hook) に及んでいない | 基盤の担当 |
| 基盤の決めごとの文書 (`docs/foundation/conventions.md`) があり、形が合う。担当が決めたこと (引き継ぎファイルの `decisions`) のうち後の段が頼るものが、文書に載っている | 基盤の担当 |
| `.gitignore` の管理ブロックが最新 | 進行役が `genGitignore.js` で直す |
| 実行設定に、ゲートが回すコマンドがそろっている | 決定 (前のステップの課題) |
| 単体テスト・契約テスト・移行ファイルが、決めた置き場にある | 基盤の担当 |
| commit のときの hook が入っている | 進行役が `genCheck.js` で直す |
| CI の定義が PR で起動し、リポを全履歴で取り出して、一括チェックを絞らずに呼ぶ (履歴の一部だけの取り方では、生成物の鮮度の検査が CI で必ず落ちる)。`delivery: pr` なら `deliverPr.js check --require-ci` も通る (GitHub の CLI と認証・GitHub のリポ・merge commit の許可・`origin` の main) | 基盤の担当。`deliverPr.js` の exit 3 と 4 は人に返す (pr-delivery.md「前提」) |
| ゲートが、基盤の受理の厳しさで通る (`runGates.js --uc foundation-sample --contract-elements all --contract-tests present`。契約の全部の要素に保留でもテストがあり、表の契約テストは通り、見本のシナリオが 1 本以上回る) | 基盤の担当 |
| 見本の step 定義のファイルが、実行設定の step 定義の置き場にあり、シナリオの道具がそれを読んでいる (実行設定の置き場と、道具の設定が読むファイルの形が食い違っていない) | 基盤の担当。置き場そのものを変えるなら決定 (`testing.scenarios.steps`) |
| 一括チェックが、絞らずに回して通る (`node scripts/check.mjs --mode ci`) | 基盤の担当 |
| 検査の後で、作業ツリーに新しい変更が出ていない (無視の規則が足りている) | 基盤の担当 |

本番のコードにテスト用の分岐が無いことなど、機械で確かめにくい条件は、手順 6 の「目で確かめる項目」で確かめる。

### 基盤の担当には直せない原因で、一括チェックだけが落ちたとき

受理の検査の落ちが `full_check` だけで、基盤の担当が、その原因を止める課題 (`blocking: true`。戻し先が決定か要求) として返したときに当てはまる (一括チェックの依存の脆弱性の検査が、言語の処理系や標準ライブラリの版への指摘で落ち、リポの依存の版を変えても消えない、など)。
安全の検査を止めない扱いにするかは決定が決める。進行役も基盤の担当も、検査の設定を弱めない。基盤の担当には差し戻さない (担当には直せない)。

| `delivery` | すること |
|---|---|
| `local` | 手順 6 へ進み、確認ページに、落ちたままの項目 (`full_check`) と原因の課題を載せる。基盤が承認され、原因の課題の答えが「上流を直す」なら、検査が落ちたまま手順 6 の commit をする (受理の検査の exit 0 を求めない、ただ 1 つの場合)。取り込んだ後の自動選択が選ぶ、その課題の上流の差分は、branch を main へ確定する直前に `node scripts/check.mjs --mode ci` を回す (決定の差分だけで終わるなら、最後の commit と生成物の作り直しの後。基盤の差分が続くなら、その受理の検査が同じものを回すので足さない)。exit 0 でなければ、main へ確定せずに止まって、出力を報告する (ゲートの static は、依存の脆弱性だけの落ちを止めないので、この確かめの代わりにならない)。原因の課題の答えが「取り下げる」なら、commit せずに止まって報告する (落ちた検査を直す道が無くなる) |
| `pr` | 人に返す: 確認ページに、落ちた項目・検査の出力・原因の課題を載せて止まる (基盤の PR の CI が同じ検査で落ちるので、基盤を取り込めない。人が、処理系の版を上げるか、検査の扱いを決めてから再開する)。`mode=recommend` でも止まる (推奨で進める道が無い。routing.md「人に返すとき」)。このページは対応の方針を聞くもので、基盤の承認の問い (`page:foundation:approve`) は載せない。次の起動は、手順 5 の 4 の受理の検査からやり直し、通ってから手順 6 へ進む (確認ページの次から続ける決まりの例外) |

### 前の段の担当のファイルが整形で落ちたとき

整形の設定は、基盤の担当が作る。契約の骨格と画面部品は、その前に書かれるので、受理の検査で初めて整形の検査を受ける。
受理の検査の `gates` か `full_check` で整形の検査 (`format`・`format_check`) が落ち、対象が、契約の骨格 (`contracts/**`)・画面の見本の部品 (`docs/design/storybook-app/src/**`)・そこから取り込んだ画面部品 (`packages/ui/**`) だけのときに当てはまる (画面の担当が直しで書けるのは、見本の `src/` の下である)。
基盤の担当には差し戻さない (担当は、そのファイルを書けない)。手順 4 からも繰り返さない (基盤の担当を派遣し直さない。担当の変更は、未 commit のまま作業ツリーに残す)。lint も落ちたら、整形分を直したうえで次の「lint で落ちたとき」に従う。

| 順 | すること |
|---|---|
| 1 | そのファイルを書いた担当を、整形だけを直す派遣で回す。契約の骨格は sub `d2-contract mode=skeleton`、画面は sub `d2-design mode=feedback items=<落ちた見本のファイルと「整形の検査が通るように整形する」を 1 行ずつ>` (`packages/ui/<相対パス>` で落ちたファイルは、見本 `docs/design/storybook-app/src/<相対パス>` に読み替える。見本に元のファイルが無いもの (取り込みのスクリプトが作る `packages/ui/package.json`・`entry.css`) は、この節で扱わない: routing.md「プラグインの不具合」)。派遣文に `整形の検査のコマンド: <実行設定の commands.format>。落ちたファイル: <一覧>。整形器が書き換える所だけを直す (中身を変えない)` を添える |
| 2 | 「契約・画面を直した後の手順」に従い、件名 `foundation: format contracts and design` で確定し、受理の検査を回し直す |

### lint で落ちたとき

`gates` の `lint` (ティアごと) か `quality` (リポ全体で 1 回)、または `full_check` の `[lint]` が落ちたら、失敗したコマンドと規則・ファイル・行を出力から確かめる。複数のファイルが落ちたときは戻し先ごとに分ける。

| 原因 | 戻し先 |
|---|---|
| 契約の骨格や画面の見本の内容 | 書いた担当に、落ちたコマンド・規則・対象ファイルを指定して差し戻す。取り込んだ画面部品は見本の元ファイルを直す。下の「契約・画面を直した後の手順」に従い、件名 `foundation: fix contracts and design lint` で確定し、受理の検査を回し直す |
| 基盤の担当が作った骨格、テスト、検査の設定 | 基盤の担当に、落ちたコマンドと原因の箇所を添えて差し戻す |
| 決定の記録にある規則と成果物を両立できない | 原因を決定への課題として扱う。一括チェックだけが落ち、基盤の担当に直せないなら「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」に従う |

整形・lint の再検査で該当の失敗が解消し、同じ修正を求める課題に未対応の内容が残っていなければ、手順 6 でその課題を終了扱いにする。元の引き継ぎファイルと通った検査を根拠として報告に残し、該当の課題を確認ページにも `page-open` の問いにも入れない。すでに課題ファイルにしたものは手順 6 のファイルの削除と `Feedback-Dismissed` の記録を行う。

### 契約・画面を直した後の手順

1. 担当には直すパスと内容を指定する。派遣前後の差から今回直したファイルを確認し、進行役が `git add -- <直したファイル>` → `git commit --only -m "<件名>" -m "<attribution 行>" -- <同じファイル>` で確定する。ファイルを名指しして、基盤の未確定の変更はステージ済みでも基盤の最後の commit まで残す。レビュー後は件名を `foundation: fix reviewed contracts and design` とする。
2. 手順 5 の 1〜2 の生成スクリプトで、この修正を入力に使う生成物を作り直す。画面の見本を直したら `importUi.js` も回す。変わった生成物だけを 1 と同じ方法・件名で commit する。最後の commit の ID を比較元として控える。以後の受理の検査の `--base` に使い、基盤の担当を再派遣するときも派遣文の `受理の検査の --base` にこの ID を渡す。
3. 内容を変えたときは、影響を受ける契約テスト・移行ファイル・見本を基盤の担当に更新させる。整形だけで内容が同じなら、この更新と目視のやり直しは省ける。
4. 更新した比較元で受理の検査を回し直す。内容を変えたときは、検査が通ってから `d2-foundation/references/acceptance.md` の当てはまる目視の項目もやり直す。

基盤の担当が決定の記録に無い細部を決めたことは、決定への課題にしない (担当が基盤の決めごとの文書に記録する)。決定への課題になるのは、決定の記録と食い違うものと、判断が分かれるものだけである (`<skills>/d2-common/references/handoff.md`「基盤の担当が決定へ返す線」)。
壊して確かめる項目は、対象リポではなく写しで行う。

基盤の差分の手順は、routing.md「上流の差分」にある。
