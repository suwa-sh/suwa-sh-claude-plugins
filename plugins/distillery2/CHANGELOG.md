# Changelog

version の正本は `.claude-plugin/plugin.json`。

## [0.5.0] - 2026-11-23

「ルールと検査を持ち、実装は担当に任せる」形に作り替えた。
0.4.0 までは、TypeScript 向けの生成器が骨格・テストの土台・CI・契約テストを作っていた。言語が混ざる構成 (画面は TypeScript、バックエンドは別の言語) に当てはめると、生成器が無い言語のティアで止まった。
0.5.0 では、distillery2 は決定の記録から開発ルールと実行設定を作り、担当 (サブエージェント) が作ったものを検査で受理する。
0.4.0 までの成果物からの移行の手順は無い (新しい題材で最初から回す)。

確かめた構成と範囲は [README.md](README.md) の「状態」。

### Changed (作りの方針)

- **生成器と言語ごとの既定を外した**: 骨格・テストの土台・CI の定義・qlty の設定・依存の導入・契約テスト・契約からのコード・DB の最初の移行ファイルは、基盤の担当と機能の担当が、決定の記録と開発ルールに従って作る。distillery2 が作り続けるのは、開発ルール・実行設定・一括チェック (`scripts/check.mjs`)・hook・`.gitignore` の管理ブロック・入口の文書・決定の索引と構成図である
- **基盤の受理の検査 (`checkFoundation.js`) を足した**: 担当が作った基盤を、範囲・コマンド・テストのファイル・移行ファイル・hook・CI の定義・ゲート・一括チェック・作業ツリーの汚れで確かめる。満たさなければ担当に差し戻す。機械で見られない項目は `d2-foundation/references/acceptance.md` の「目で確かめる項目」
- **検査のコマンドを決定の記録に全部書く**: ティアごとのビルド・単体テスト・契約テスト、リポ全体の生成・整形・lint・セキュリティ・シナリオ・受入。書き忘れは誤りにする (依存の向きの検査だけは、書かなければ回さない。画面を通す受入は、画面を通す受入を回す構成のときだけ要る)。整形・lint・セキュリティは qlty に寄せた。テストのレポートの形は vitest-json / cucumber-json / junit-xml / tap から選ぶ
- **実行の記録 (計装) を外した**: シナリオの実行を記録する部品と、「全ティアが記録に出る」完了条件をやめた。実装の記録 (`docs/as-built/`) は、結果・証跡・決めたこと・課題・変更ファイルだけにした。入口からの呼び出しと読み書きは、main に取り込んだ後のコードを as-built-atlas (別の道具) で分析して見る
- **main への取り込みを GitHub flow にした**: 機能・基盤・上流の直し・課題だけの取り込みを、どれも PR にし、CI が通ってから merge commit で取り込む。main へ直接 push しない。GitHub の操作は `deliverPr.js` だけが行う。手元で main を早送りする方式は、実行設定の `delivery: local` で残した (既定は `pr`)
- **作業の完了の条件は、PR の CI が通っていること**: CI が落ちたら、進行役は止まらずに直す。人に返すのは、担当には直せない原因 (一時の失敗・人の設定・手がかりなし・直しても同じ理由で落ちる) のときだけ。落ちた手順のログの末尾を `deliverPr.js` が返す
- **進行役は、対象リポに道具を入れない**: 契約をまとめる道具 (OpenAPI か AsyncAPI の契約を持つ構成だけ) は契約の骨格の担当が、ほかの道具は基盤の担当が入れる
- ティアのフォルダ・シナリオと step 定義の置き場・契約テストと移行ファイルの置き場を、実行設定から引く (`apps/`・`features/` の直書きを外した)

### Changed (往復を減らす)

- **基盤の決めごと (`docs/foundation/conventions.md`)**: 基盤の担当が決めた細部のうち、後の段が頼るものをここに記録する。決定へ返すのは、決定の記録どおりには作れない食い違いと、判断が分かれるものだけにした
- **共通の画面部品**: 足りない部品は、画面のティアの担当が機能の中で足せる (足すだけ。既にある部品の変更は基盤へ返す)
- **上流の直しのレビュー**: その直しの差分に関わる指摘だけを扱う。差分に関わらない指摘は後回しにし、次の機能の入口でまとめて直す (重い指摘は後回しにしない)
- **機能の最初の点検**: 受入基準と決定、決定と契約の食い違いを、実装の前に拾う
- **決定の直しの後**: 実行設定に出る欄が変わったら、基盤への課題を機械で作る (`configDrift.js`)。要求の直しの後は、決定の索引を作り直す
- **確認ページ**: 置き場を `.distillery/logs/reviews/` (git の管理外) に決めた。答え待ちの控えを持ち、次の起動は担当を派遣し直さずに、答えの記録から続ける

### Added

- 契約の種類にコマンドの契約 (`cli-command`) を足した
- 受入基準の単位で機能に割り当てられる。受入基準が 0 件の機能は、理由付きで表す
- main が進んだときの載せ直し (`resumeAfterUpstream.js --reason main-advanced`)。機能に掛からない載せ直し (ほかの機能の取り込みで、機能の一覧の別の行が変わっただけ、を含む) は、回数に数えない
- 決定の段で、手元の道具の版を機械で集め、決める版と違うときは理由を書かせる
- `runState.js scaffold-base`・`feedbackBatch.js workaround`・`handoff.js file-drafts --review --root`・`prTrailers.js --feedback-consumed`

### Fixed (実地確認 3 回で見つかったもの。主なもの)

- 依存の向きの検査が、存在しない共有のフォルダを指して落ちる
- 載せ直しが、契約の入口の衝突で行き詰まる。関係の無い main の変更で実装の段まで戻る
- 自動選択 (`nextAction.js`) が、答え待ちの控えより先に別の作業を返す
- 最初の PR の CI が、浅い clone (履歴 1 commit) で必ず落ちる (基盤の受理が、CI が全履歴を取ることを確かめる)
- 一括チェックが、lock の commit と違う版のプラグインで生成物の鮮度を比べる
- 実行設定の step 定義の置き場と、シナリオの道具が読むファイルの食い違いが、基盤の受理を通る (シナリオのレポートが step ごとの定義の場所を持たない形では機械で確かめられないので、目で確かめる項目に回す)
- 画面を持たない製品の UC 一覧に、画面のティアの見込みが付く
- 対話なしの実行の許可の検査で止まる書き方 (コマンドの連結、シェルの変数) が、手順書と決定の記録に残る

### Fixed (4 回目の実地確認 = 画面つきの構成で見つかったもの)

- Markdown と YAML も整形する整形器を選ぶと、整形器ができる前に確定した要求・決定の文書と要望の原文、進行役が書く課題のファイルが、基盤の受理の整形の検査で落ちる (整形と lint から外すパスの決まりに足した。契約の正本と画面部品の見本は対象に残し、落ちたら書いた担当へ戻す)
- commit のときの一括チェックが、整形や lint のコマンドを持たないティアの中のファイルを、リポ全体の整形と lint に渡さない
- 取り込み済みの機能の受入のシナリオが消えても、機能のシナリオのタグが残っていれば一括チェックが通る
- どの UC も担わない共通の画面を、画面の一覧に書けない (`uc_slugs` に空の配列を書けるようにした。入口の文書は「共通の画面」と書く)
- 画面部品の手順書が、端末の根拠に非機能グレード表の対応 OS の項目を指している
- Tailwind 以外の書き方を選んだ構成で、CSS の入口が作られないときの扱いが手順書に無い

### Changed (前の段の直しが止まらない連鎖を断つ。4 回目の実地確認を打ち切った後の直し)

4 回目の実地確認は、機能を 1 つも取り込めないまま約 15 時間で打ち切った。機能のコードは書けていたが、点検とレビューが出す前の段への課題が、決定の直しと基盤の直しを行き来させ続けた (決定の直し 6 回・基盤の直し 6 回。決定の記録は 14 本から 26 本に増えた。外部レビューの指摘 147 件のうち、致命的なものは 0 件)。
連鎖を止める仕組みは 2 つあった (差分に関わらない指摘の後回し・1 つの課題からの直しは 3 段まで) が、どちらも「直さないと作れないか」を問わず、すり抜けられた。

- 前の段 (要求・決定・基盤) への課題に、**直さないと今の段の作業を終えられないか** (`blocking`) を必ず書く。終えられないものだけ、止めて直す。迷ったら止めない
- 止めない課題は、課題の置き場 (`docs/feedback/`) ではなく、エージェントの記憶 `.agents/memory/upstream-notes/` に置く (置いた前提 `assumption` を添える)。次の担当が読み、同じ前提で作る (同じ穴を別の担当がまた課題にしない)
- 記憶に置いた指摘は、機能を 1 つ取り込んだ後の、次の機能の入口でまとめて 1 回の上流の差分で直す。最初の機能は、記憶に置いた指摘で待たせない (今までは、機能へ入るたびに後回しの期限が来て、最初の機能にも入れなかった)
- 上流の直しのレビューで差分に関わらない指摘 (今までの「後回しの課題」) も、同じ置き場に置く。レビューの指摘が前の段へ戻るときも、担当が「終えられない」と書いたものだけを課題にする (`handoff.js file-drafts --review --non-blocking`)

### Added (前提)

- distillery2 は、リポに mid-harness (toolbox プラグイン) の構成があることを前提にする: `AGENTS.md`・`docs/README.md`・エージェントの記憶 `.agents/memory/`・構成の正本 `.agents/harness.yaml`。どの段の担当も、`docs/` と `.agents/memory/` を読める
- 進行役は、起動の最初に前提を確かめる (`d2-common/scripts/prereq.js`): 使うスキル (`human-html-review`・`mid-harness` は必須、`review-refute-loop` は無ければ同じモデルで代わりにレビュー) と、リポの中ハーネス。スキルが無ければ入れ方を示して止まり、中ハーネスが無ければ `mid-harness` の init を回して `chore: mid-harness` で commit してから進む
- 中ハーネスのファイル (`.agents/**`・生成された製品別の設定・`AGENTS.md` など) は、整形と lint から外すパスの決まりに入れた

この節の直しは、5 回目の実地確認 (4 回目と同じ題材) で確かめた: 決定の直しと基盤の直しは 0 回 (4 回目は 6 回ずつ)、前の段への課題 13 件は記憶に置かれて機能を止めず、機能 1 つが main に入った (見本 `samples/distillery2/equipment-loan/`)。記憶に置いた指摘を次の機能の入口でまとめて直す所は、その後に 2 つ目の機能で回して、時期を変えた (下の「Changed (記憶に置いた指摘をまとめて直す時期)」)。

### Fixed (5 回目の実地確認で見つかったもの)

- 一括チェックが、取り込み済みの機能の受入のシナリオを、受入のシナリオの置き場だけで探していた。受入のシナリオを機能のシナリオのファイルに置く構成 (タグ `@acceptance`) では、機能を取り込んだ後の一括チェックが「受入のシナリオが無い」で落ちる。機能のシナリオのファイルも探す (`genCheck.js`。作り直すと `scripts/check.mjs` が変わる)
- 機能の契約の担当が、書いたファイルに整形の検査 (`commands.format`) を回して通してから終える (整形の検査は実装の後のゲートで初めて回るので、契約のファイルで落ちると、実装の後に契約の段まで巻き戻っていた)
- 実装の後の静的検査が契約のファイルで落ちたときの戻り先 (契約の段へ巻き戻す) を、戻り先の表に足した

### Changed (記憶に置いた指摘をまとめて直す時期。2026-12-15 に決めた)

5 回目の実地確認の続きで 2 つ目の機能を回すと、機能の本体に入れないまま 2 時間 40 分を使った。
記憶に置いた指摘を機能の入口でまとめて直すと、その直しのレビューが次の記憶に置く指摘を生み、次の入口でまた直しに入る (15 件 → 9 件 → 2 件と減るが、入口のたびに通る)。
要求の直しで受入基準が増え、取り込み済みの機能が作り直しにもなった。

- 記憶に置いた指摘は、**予定の機能をすべて作り終えた後に、1 回でまとめて直す** (今までは、機能を 1 つ取り込んだ後の、次の機能の入口ごと)。機能の入口では、記憶に置いた指摘で待たせない (`nextAction.js` の `postponed.due` は、人が頼んだときだけ `true`)
- 途中で直したいときは、人が `notes=fix` を付けて起動する (自動選択に `--fix-notes` が付き、次の機能の入口でまとめて直す。機能がもう無ければ、聞かずに直す)
- 引き換えに、指摘は最後までたまり、最後の直しと作り直しは大きくなる。途中の版には、分かっている穴 (置いた前提) が残る
- まとめるのは時期である。指摘の戻し先が要求・決定・基盤に分かれるときは、最後の直しも段ごとの上流の差分になり、確認ページは段ごとに出る

### Added (共通の変更への追随)

- 決定・基盤の直しが共通のもの (共通の画面部品・契約の共通の要素・開発ルール・実行設定) を変えて、取り込み済みの機能のテストが落ちたときは、その機能の実装の担当に、追随だけを直させる (`d2-implement mode=follow`。人に返さない。ふるまい・シナリオ・契約は変えない)。今までは行き先が手順書に無く、確認ページでない所で止まった
- 基盤の直しで、既存の機能の契約が変わったときの検査 (`validateUcIndex.js --keep-from`) の結果を、消えたもの (`removed`) と変わったもの (`changed`) に分けた。直している課題が求めた共通の要素の変更で、変わっただけなら、人に聞かずに受け入れる (今までは、決定が求めた共通のエラーの型の変更でも落ちて、人に返った)

### Fixed (6 回目の実地確認で見つかったもの)

- 別系統のレビューを止めようとした時点でジョブが完了していたら、結果を回収する (今までは回収せず、レビューの道具が workspace のロックを持ったままになり、その題材の以後のレビューがすべて起動できなかった。終わり際の 1 回の状態の読み違いで起きる)。締め切りを過ぎた完了は受理せず、ロックを外すために `round<k>.late.md` へ回収する

- 基盤の受理の検査が、基盤の担当には直せない止める上流の課題 (処理系や標準ライブラリの版への脆弱性の指摘など) だけで落ちたときの道を決めた: 差し戻さず、手元の取り込みなら落ちたままの項目を確認ページに載せて基盤を先に確定し、上流の差分で直す。PR の取り込みなら止まって人に返す (今までは道が無く、進行役が手順書に無い回避をした)
- 基盤の確認ページで取り下げた課題のファイルを、基盤の commit で消す (今までは残り、取り込んだ後の自動選択がその課題の基盤の差分を選んで、1 回空回りした)
- 足場の担当が、自分が書いた step 定義とテストの整形と lint の指摘を直してから終える。ティアの段の static が step 定義の指摘で落ちたときの戻り先 (integrate の担当を、指摘だけを直す派遣で回す) を決めた
- 機能のティアを契約から決めるとき、要求が画面を使わないと決めた機能からは、画面のティアを外す (今までは、画面を持たない API だけの機能に画面のティアが付いた)

### Fixed (5 回目の実地確認の続きで見つかったもの)

- 基盤の受理の検査が、前の段の担当のファイル (契約の骨格・画面部品) の整形だけで落ちたときは、そのファイルの担当に整形だけを直させ、基盤の担当を派遣し直さない (今までは、基盤の段を手順 4 から繰り返した)
- 実装のレビューや検証の指摘を契約へ戻すのは、契約に書かれた内容と両立しないときと、応答・項目・エラーの種類を足すか変えるときだけにした。契約に書かれていない細部は、実装が決めて前提の記録に書く (結合の後に契約へ戻すと、機能の中をもう 1 周する)。契約のレビューの観点に、境界と異常の値を契約が受け止めているかを足した
- 1 回落ちて回し直しで通ったゲートを、不安定として流さない。検証役が、落ちたテストの経路をコードで読み、原因を指摘に書く (本体の同時実行の不具合なら、機能を止める指摘)。人レビューの確認ページにも載せる。人レビューの承認の後のゲートで起きたときは、取り込まずに検証からやり直す
- 実装の記録の担当が書く課題の下書きの戻し先を、中身で選ぶ (今までは「要求への課題」に固定で、要求が変わらないのに要求の承認で止まった)
- 要求の承認の推奨を、レビューの指摘がすべて直し済みか反証済みなら「承認」にする (今までは、レビューの判定に不合格が残ると、伝える直す点が無くても「直す点」になった)
- 別系統のモデルのレビューが途中で失敗したか、締め切りを過ぎたときは、人に返す前に 1 回だけ回し直す

## [0.4.0] - 2026-11-15

会議室の予約の題材で 3 つ目の機能を回したときに見つかった課題を直した。
やり直しが増える手順、手順書に無くて進行役や担当が自分で埋めていた扱い、生成器の不具合の 3 種類である。

### Changed (進め方が変わるもの)

- **検証の順番**: 実装のレビューを先に回し、直しを終えてから検証役を派遣する。同時に回すと、レビューの直しで前提やコードが変わり、検証の結果が古くなって検証役を派遣し直していた
- **決定・基盤の差分でのやり直し**: 上流が変わっただけ (STALE) の機能は、やり直すかを聞かず、完了報告に載せるだけにする。作り直しが要る機能は、差分の担当が引き継ぎファイルの課題に機能を名指しで挙げ、その段から開き直す。これまでは、決定の記録の題を直しただけで完了済みの機能がすべて「やり直す」の推奨になった
- **名指しの起動 (`uc=`)**: 名指しした機能の点検や作業が生んだ上流の直しを、同じ名指しのまま続ける。これまでは「もう一度呼ぶ」と自分が作った上流の直しで `refuse` になった (`nextAction.js`)
- **他の機能への回帰の相手**: 開き直した機能も回帰の相手にする。開き直すと状態が `planned` に戻り、共有のコードを変えても回帰が回らなかった
- **契約のレビューの観点**: 「画面部品との整合」を足した。受入基準が言い分ける結果を契約の例で区別でき、画面がそのまま表示できるかを、実装の前に見る
- **ティアの実装者のゲートのレポートの置き場**: リポの外の一時ファイルをやめ、`.distillery/logs/gate-<slug>-<tier>-<コマンド名>.json` にした (headless では、リポの外のファイルを作ることも消すことも拒まれた)
- ティアの実装者は、依存方向の検査 (`commands.arch_test`) も自分で回す (`gates.md` と `tier-impl.md` の食い違いを揃えた)

### Added (進行役が毎回その場で自作していた補助)

- `runState.js uc-tiers`: 関与ティアを契約から決めて UC 一覧に書き戻す
- `runState.js regression-targets`: 回帰の相手 (完了済みの機能と開き直した機能) を返す
- `runState.js carry-assumptions`: attempt を上げた後、戻さないティアの前提を新しい attempt に複製する
- `runState.js verify-list`: 検証役と実装のレビューに渡す変更ファイルの一覧と、変更前との差分を書く。commit 前の変更も含める (これまでは commit 済みの差分だけで、commit 前の直しが漏れた)
- `decisionLog.js add-handoff`: 引き継ぎファイル 1 つ分の決めたことを 1 回で記録する
- `validateAssumptions.js review`: 人レビューの材料 (回答必須の前提・推奨・根拠の hash・指摘) を 1 回で集める
- `reviewStep.js --targets-file / --prefix`: レビューの対象を一覧のファイルから読む

### Fixed (手順書)

- 巻き戻しの commit に何を含めるかを決めた (その時点の feature の変更をすべて。実装の途中のコードも)
- 実装が既にある状態で足場の段へ戻ったときの扱いを決めた (変わった振る舞いを実装するティアにだけ red を求める。変わった振る舞いが無ければ red を求めない)
- 進行役が自分で回避したことを、決めたことの記録に残す手順を足した
- 決めたことが無い報告は「なし」の 1 行と決め、理由を括弧で添えた行も受理する (`handoff.js`)
- 引き継ぎファイルの `step` の値の表を足した (点検は `precheck`、反証して直す派遣は `refute`)。置き場が `.json` なら JSON で書く
- 課題の書き方の食い違いを揃えた (どの手順書も、引き継ぎファイルの `upstream_issues` に書く)
- 機能の最初の点検で課題を commit する前に、入口の文書を作り直す手順を足した
- `basis.js` のパスを `scripts/lib/basis.js` と書いた
- 決定の差分: 既存の記録だけが検査に落ちるときは直さずに止まる、要約の既存の行に注記を足さない、完了済みの機能への波及を課題に書く
- 画面部品の差分: 見本の一覧と要約を直してよい範囲、状態を足したときの対応表、撮り直しをする条件、ビルドを回す場所
- 検証役: 画面を持つティアは画面部品と対応表を読む、変更前との差分を受け取る、判定の検査の前に前提の検査を回す、時刻の取り方、前の attempt から減った前提と直った指摘の扱い
- 足場: 静的確認のコマンド、保留の step の数え方、テストを緑にしないこと
- headless で確認ページの雛形を読めないときの扱いを troubleshooting に足した

### Fixed (生成器。題材のリポに「プラグインの課題」として残っていた 9 件)

- 契約テスト: 例ごとの要求 (`x-test-requests`) に `query` を足した。URL エンコードして送り、区別できない例の検査にも含める
- 契約テスト: 生成するテストが、例の後に `closeTestApps()` で一時 DB を閉じる (提供側の `src/test-app.ts` が export する。基盤が置く仮の test-app にも足した)
- DB 契約テスト: 一意制約 (主キーと UNIQUE) が 2 件目の行を弾くことを確かめる
- 契約の検査: 同じ status の例が 3 つ以上のとき、code で見分けられる例にまで `expect` を求めていたのを直した
- 計装: `tracedFetch` がシナリオのヘッダを http.out の span の中で付ける。受け側の http.in が http.out の子になる
- 実装の記録: 片付いた課題 (上流の差分で反映か取り下げをした課題と、その機能の段に渡した課題) を未決に数えない
- 実装の記録: 並行に動いた呼び出しを、シーケンス図の `par` で囲む (計装が `seq_end` を残す)
- 実装の記録: 値で返した業務の拒否を、戻りの線に `ok` と描かない (計装が戻り値の種類を `meta.returned` に残す)
- 実装の記録: 失敗して取り消された文を、分岐の表・データの流れ・`tables_rw` の読み書きに数えない
- 実装の記録: 警告扱いで通った検査 (ゲートの job の `advisory`) を、「結果」と「証跡」に検査の名前と終了コード (依存の脆弱性は件数) で出す。警告があるときは「すべて pass」と書かない (0.4.0 の実地確認で見つかった)
- 実装の記録: シナリオが前準備で呼んだ他の機能の操作の読み書きと発行を、その機能の読み書きに数えない。機能自身の操作は `contracts/uc-index.yaml` で決める (0.4.0 の実地確認で見つかった)
- 基盤: 生成物・流用物の除外を `.qlty/qlty.toml` の `exclude_patterns` から末尾の `[[exclude]]` (trufflehog を除くプラグイン) に移した。秘密の検出がリポ全体を見る

### Fixed (契約と実装の記録の手順書)

- 契約: basis の行を誰がいつ書き換えるか、現在時刻で決まる例はテスト用データで時計を固定すること、テスト用データの宣言の置き場を決めた
- 実装の記録: 要約の課題のブロックに載せる行 (未決の課題・major 以上の指摘・要約で見つけた事柄) と、コードではもう直っている課題の書き方を決めた
- 実装の記録: 抽出節 (スクリプトの生成物) が事実と違うときは、要約ブロックに注記して回避とし、機能を止めない (記録の不正確さで機能が本線に入らなかった)

### 注意

- 0.3.x で作ったリポは、提供側の `src/test-app.ts` に `closeTestApps` が無いと、作り直した契約テストの型検査が落ちる。移行の仕組みは無い (手で足す)
- 版を上げると開発ルールの土台が変わり、`docs/rules/` が古いと出ることがある (生成物の鮮度の検査。ゲートでは警告、CI では落ちる)。`genRules.js` を手で回して作り直す
- 秘密の検出の範囲が広がるので、テスト用データなどに偽の鍵があるリポでは、新しい指摘が出ることがある

## [0.3.3] - 2026-11-13

0.3.3 は単独では公開していない (0.4.0 と一緒に公開した)。

スキルの定義 (LLM が読む手順書) を読みやすくした。振る舞いは変えていない。
進行役の本体は約 4 万字あり、1 行が 200 字を超える行が 53 行あった。どのスキルも、何をするスキルかの説明より先に引数や入出力の表が来ていた。

### Changed

- 全スキルの本体 (`SKILL.md`) を、目的 → 呼び出し → 手順 → 決まり → 細目の文書、の順に書き直した。一文に 1 つのことを書き、一文ごとに改行した。版の経緯の注記 (「0.1.31 で移した」など) は本体から外した (経緯はこの CHANGELOG にある)
- 本体の末尾に「細目の文書」の表を置いた。文書ごとに、いつ読むかと、何が書いてあるかを示す
- 進行役 (`d2-run`) の本体を約 9 千字にした。段階ごとの手順は細目の文書に分けた: `startup.md` (起動の細目)、`stage-requirements.md` (① 要求・要求の差分・やり直し)、`stage-decide.md`、`stage-foundation.md`、`stage-uc.md` (④ の段階ごとの手順・ゲートが落ちたとき・関与ティアの決め方)、`review.md` (人レビュー)、`main-merge.md` (main マージ・旧形式の run)、`issues.md` (課題ファイル)
- まれに使う手順を細目の文書に分けた: 画面部品の `mode=feedback` (`d2-design/references/design/feedback.md`)、決定の差分 (`d2-decide/references/feedback.md`)、要求の差分更新 (`d2-requirements/references/diff-update.md`)、UC 一覧のフィールドと編集の決まり (`d2-requirements/references/use-cases.md`)
- 本体から外した細かい挙動と理由を細目の文書に移した: 契約のスクリプトの挙動 (`d2-contract/references/contract-tests.md`)、基盤の phase の順番の理由と画面の土台の CSS (`d2-foundation/references/phases.md`)、決定のスクリプトが検査するもの・描くもの (`d2-decide/references/scripts.md`)
- 検証役の定義 (`agents/d2-verifier.md`) を、手順と決まりの表に書き直した

### 確かめたこと

- 会議室の予約の題材で、3 つ目の機能「予約を取り消す」を書き直した手順書で回し、main に入った (前の段の直し 3 回、写し直し 1 回、巻き戻し 2 回。指す先の無い参照は無し)
- 別系統のモデルのレビュー 3 ラウンド (指摘 5 件 → 1 件 → 0 件)。決まりの変化の指摘は 1 件 (契約の冒頭に元に無い制限を足していた) で、直した

## [0.3.2] - 2026-11-12

### Changed

- 他のスキルの呼び方をコロン無しの名前にした (`distillery2:d2-run` → `d2-run`、`toolbox:human-html-review` → `human-html-review`)。コロンを受け付けないエージェントがあるため。Claude Code の Skill ツールはコロン無しの名前でも解決する。サブエージェントの呼び名 (`distillery2:d2-verifier`) はそのまま

## [0.3.1] - 2026-11-11

書き出す文書を読みやすくした。0.3.0 のサンプル (会議室の予約) を読むと、条件の説明が 1 つのマスに 600 字ほどの 1 段落で入り、開発ルールは見出しが 100 字を超えて ADR へのリンクも無く、画面設計は入口の文書から「画面の確認材料」という名前でしか辿れなかった。

### Added

- 文章の書き方の決まり (`d2-common/references/writing.md`): 結論を先に、一文に 1 つのこと、3 文を超えたら分ける、種類ごとに分ける、同じものは同じ名前、番号だけで指さない、書き足したら全体を整え直す、リンクでたどれるようにする。派遣文 (`subagent-template.md`) がすべての担当に読ませる
- 冪等性と再試行を、必ず決める領域の 15 番目にした (`decision-candidates/idempotency-retry.md`)。同じ要求の見分け方と返し方・判定の順番・最後の砦・再試行する範囲・時間切れを 1 本の ADR で決める。
  これまではエラーハンドリングとメッセージングの 2 つの領域に分かれていて、会議室の予約では「冪等キーを入れない」とだけ決めた ADR を後から直すことになった
- `docs/README.md` に「画面」の節: 画面設計への入口、画面ごとの道筋・UC・状態の見本の数・写真、部品の階層 (画面の見本 → 業務の部品 → 画面の枠 → 土台の部品) を出す。UC の表の画面の列はこの節へ飛ぶ

### Changed

- 開発ルールの文書 (`genRules.js`): 「決定ごとのルール」の先頭に、決定ごとの要点 (ADR の題) と ADR へのリンクの表を置き、細目は ADR ごとの折りたたみ (`<details>`) にした。依存の向きの表の出典も ADR へのリンクにした。実装者が読む量は変わらない (全文が 1 ファイルにある)
- RDRA の図解 (`generateRdraMd.js`): 条件とバリエーションの説明が 2 文以上あるときは、表に 1 文目 (要点) だけを出し、2 文目以降を名前ごとの細目の箇条書きに出す。1 文目が 60 字を超えると不整合チェックが警告する (エラーにはしない)
- ADR の題 (`validateAdr.js`): 有効な ADR (proposed / accepted) の題は 60 字まで。別の ADR の番号から始める題 (「ADR 0018 を引き継ぎ、…」) を止める
- `docs/README.md` の段階の表: 「画面の確認材料」を「画面設計 (流れ・状態・部品の役割)」に変えた。写真の一覧を「distillery2 以外の文書」に出さない

## [0.3.0] - 2026-11-11

作業を捨てない作りにし、往復を減らし、止まる場面を絞った。0.2.0 を経費精算の題材で使うと、上流 (要求・決定・基盤) の不足が見つかるたびに機能の作業ブランチを捨てて作り直す輪が 4 回続き、7 起動で main マージが 0 だった。
この版は会議室の予約の題材で、作業ツリーを `claude --plugin-dir` で読んで直しながら確かめた (`mode=recommend`)。2 つの機能が main に入った。
1 つ目は写し直し 3 回、2 つ目は起動 4 回・写し直し 4 回・巻き戻し 1 回で、2 つ目は写し直しの上限で 1 度人に返した (原因が別々だったので `--override-limit` で続けた)。`mode=auto` と 3 つ目の機能は確かめていない。
0.2.0 までの形の成果物からの移行は扱わない。

### Added

- 写し直し (`d2-common/scripts/resumeAfterUpstream.js`): 上流の課題で止めた機能の作業ブランチを捨てず、上流の差分が main に入った後、新しい main の上に 3 方向の統合で写し直して続きの段から再開する。
  衝突したパスと作り直せる生成物 (表は `d2-common/scripts/lib/generators.js`) は main の側に置き、機能側の差分を `<run>/resume/<n>/` に残して担当に渡す (`check-diffs` が反映を確かめる)。古いブランチは `refs/distillery2/paused/` に控える。写し直しは 3 回まで (超えたら人に返す)
- 自動選択のスクリプト (`d2-common/scripts/nextAction.js`): 起動時に次にすること (片付け・進行中の機能・途中の上流の直し・写し直し待ちの機能・上流の課題・開き直し・次の機能) を決めて返す。上流の差分と写し直しの後は同じ起動で続ける
- 機能の最初の点検 (`d2-implement mode=precheck`): シナリオの前に、ティアごとに受入基準・ADR・開発ルール・画面部品・契約の骨格を読み、要る決定や部品が無ければ上流の課題にする。機能の作業が無いうちに上流を直すので写し直しが要らない
- 前のステップの課題にする線 (`d2-common/references/handoff.md`): 課題にするのは、1 食い違う (すでにある部品・骨格が受入基準どおりに動かない、受入基準やシナリオを書くのに要る業務の値が無い、を含む) / 2 後の機能と食い違う / 3 方式が決まっていない、のどれかに当たるものだけ。
  点検役・実装者・検証役が同じ線を使い、当たらない空白は前提の記録に留める (検証役だけ線が無く、機能を通すたびに課題が増えて写し直しが上限に達していた)
- 前の段の課題を止めずに先に直して報告する: 機能の中で足せる結線 (画面の土台の認証の受け渡しなど) は最初の画面の機能が足し、課題にしない。止まるのは、要求・受入基準の変更、採った ADR の結論を覆すもの、リポの中で回避できないプラグインの不具合だけ
- 連鎖の上限: 課題に `chain` と `chain_depth` を持たせ、上流の直しのレビューから生まれた課題の連鎖が深さ 3 を超えたら人に返す
- 画面の土台: 基盤の段で画面のティアの土台 (React の SPA・Tailwind) を作る
- 機械チェックの一括実行 (`scripts/check.mjs`。`d2-foundation` の `genCheck.js` が作る): generate (生成物の鮮度)・format・lint・build・test・security の 6 観点を `--mode ci|hook` で回す。
  CI はこの 1 本を回す。commit hook (`.githooks/commit-msg`、`core.hooksPath`) は変えたティアの単体テストまで。d2-run 自身の commit は通す
- ADR の決定の領域を 5 つ足した: DDD の戦術設計・イミュータブルデータモデル・エラーハンドリング・ログのルール・機械チェック (`checks`。genConfig がここからコマンドを作る)
- 引き継ぎファイルの `decisions` (担当が決めたことを `D<n>` の ID で報告 → 記録 → 一覧まで運ぶ) と `resume_diffs`、課題の `resume_from`

### Changed

- 上流の差分 (要求・決定・基盤) は一時のブランチ `upstream/<課題の id>` で行い、確定してから main を fast-forward で進める。決定の差分で非機能グレード表と人レビュー用の要約も直す
- `mode=recommend` で人に返すのは、戻り道の上限とプラグインの不具合だけにした。事実が分からない問い・推奨の無い問いは進行役が推奨を作って仮置きし、最後のまとめに載せる
- 課題の起票は引き継ぎファイルだけにした (担当は `<run>/issues/` に直接書かない)。`blocked_on_upstream` は課題ごとの戻し先を持つ。まだ通っていない段への課題は巻き戻さず、その段の派遣文に添える
- 止める前に、処理していないレビューの指摘を下書きにする。下書きの名前に結果の中身の hash を入れた (写し直しで回の番号が 1 に戻り、新しい指摘が古い下書きと同じ名前になって黙って捨てられていた)
- 決めたことの一覧 (`decisionLog.js list`) が、写し直し待ちの機能の記録も読む
- レビュー (`reviewStep.js`): runner のロックで起動できないときは締め切りまで待って再試行する。置き場を `<場所>[-<tier>]/<n>/round<k>.md` にし、`--known` で課題にした指摘を既知として渡す
- static ゲートの `typecheck` を `build` に置き換え、generate と security を足した (security の落ちは依存の脆弱性と同じく advisory)

### Fixed

- 巻き戻しが書く試行の印を字下げ付きにし、`.distillery` を整形の対象から外した (巻き戻しのたびに static ゲートが止まっていた)
- as-built の図と索引: `WITH` で始まる文は表ごとに読み書きを分け、WITH 句の名前を表にしない (予約の保存が Read になっていた)。
  WITH 句と同名の書き込み先は落とさず、文字列・コメント・ドル引用の中の語は書き込みの宛先と読まない
- UC 指定の契約テストの生成で、生成済みの他 UC のテストも作り直す (型を足すと前の UC のテストが古いまま残り、main の鮮度の検査が落ちていた)。作り直すのは生成器の印を持つものだけで、手書きのテストは触らない
- 実装の記録 (as-built) は、推奨案を採った承認を「推奨案で承認」と書く (`assumption_decisions` の `by: human | recommended`)。「人が承認」の誤記で、推奨で進めた機能が止まっていた
- 変更ファイルの一覧に日本語のパスをそのまま載せる (`git diff --name-only -z`)

## [0.2.0] - 2026-11-03

ワークフローを作り直した。経費精算の題材で実際に使い、2 つ目の機能で先へ進めなくなったことから、各ステップの整合の確かめ方と、後のステップで見つけた問題を前のステップへ戻す道を作り直した。
0.1.35 からの方針 (「使える」条件を破る課題だけを直す) と、次の作業の順 (実際の題材で使う → 移植性) は、この版で置き換えた。

### Added

- 引き継ぎファイル: 担当は作業の終わりに、人に聞くこと (`asks`。選び方の問い `choice` / 人しか知らない事実の問い `unknown_fact`、条件の付かない推奨) と前のステップの課題 (`upstream_issues`。戻し先のステップ付き) をファイルで返す。
  進行役は `d2-common/scripts/handoff.js` で検査・振り分け・課題の下書きにする。報告の本文に書かれただけの問いは扱わない (経費精算で、要求の抜けの指摘が報告に書かれただけで消えた)。検証役は findings (schema 2.2) に同じ欄を持つ
- 決めたことの記録 (`d2-common/scripts/decisionLog.js`): 推奨で決めた答えも人が答えたものも、問いと選択肢ごと残す (機能の中は `<run>/decisions.jsonl`、上流は `.distillery/decisions.jsonl`)
- 2 つのモード: 起動の引数 `mode=auto` (既定。推奨で進み、事実が分からない問い・推奨の無い問い・上流への課題・戻り道の上限は人に返す。要求の承認と人レビューは必ず止まる) と `mode=recommend` (推奨で進めて記録し、最後に推奨で決めたものの一覧を 1 枚見せる)。人に返す条件と、確認ページごとの推奨の決め方は `d2-run/references/routing.md` にまとめた
- 縦・横レビュー (`d2-common/scripts/reviewStep.js`、場所と観点は `d2-common/references/review-points.md`): 要求・決定・基盤・シナリオ・契約・実装・as-built の 7 か所で、別系統のモデル (Codex。toolbox の review-refute-loop の runner) に前のステップとの整合 (縦) と同じ成果物の中の整合 (横) を見させ、担当が反証して直す。
  1 ラウンドを基本とし、FAIL の観点か受け入れた high / critical の指摘があるときだけ 2 ラウンド目。Codex が使えないときは、auto は人に返し、recommend は同じモデルで代わりにレビューして記録する
- 前のステップへ戻す道: 課題に戻し先のステップ (`target_step`: requirements / decide / foundation / scenario / contract / implementation) を書く。
  機能の中はその場で巻き戻し (`runState.js rewind`)、main マージ済みの UC はその段から開き直し (`runState.js reopen --from`。承認したシナリオが変わっていなければ前の段の done と承認を引き継ぐ)、上流は機能を止めて上流の差分 (要求・決定・基盤) を回す。
  巻き戻しと開き直しはそれぞれ 3 回まで (超えたら人に返す)。`feedbackBatch.js scan` が `upstream` と `reopen_targets` を返す
- 契約テストの例ごとの条件: operation の `x-test-requests` で、応答の例ごとに URL の値・ヘッダ (本文の無い要求も)・名前付きのテスト用データ (`fixture`。意味は `x-test-fixtures`) を指定できる。
  5xx の例はテスト用データがあるときだけテストにする。status の違う例が同じ要求になると `validateUcIndex.js` が止める (経費精算で、404 と 200、本文の無い GET の 401 / 403 / 404 が区別できず、どう実装しても契約ゲートが通らなかった)

### Removed

- 還流 (課題を直す段): ルールの課題は決定の差分へ、契約・実装の課題は UC の巻き戻しか開き直しへ行き先ができたので廃止した (契約を直すと実装の変更が要る課題を扱えなかった)。
  `d2-contract` の mode=feedback を消した。`feedbackBatch.js` は `file-issues`・`scan`・`hold`・`reclassify`・`status` と、0.1.x の途中で止まったバッチの片付け (`merge` の後始末・`abandon`) だけを残した

## [0.1.36] - 2026-11-03

方針は 0.1.35 と同じ (「使える」条件を破る課題だけを直す)。試し運転 0.1.35 で条件に当たった 2 件を直し、進行役の手順書 (d2-run) を短くした。

### Changed

- 依存の脆弱性 (S1): static の quality (qlty) が依存の脆弱性の指摘 (osv-scanner) だけで落ちたときは、`runGates.js` が通して gates.json の job に `advisory` を残す。
  脆弱性情報の更新で UC と無関係に毎回止まっていた (0.1.33〜0.1.35 の試し運転で毎回)。判定は、exit 1 のときに同じコマンドへ `--level <fail-level> --sarif` を足して回し直し、SARIF の結果がすべて `osv-scanner:` のときだけ。
  検査器そのものの失敗 (exit 3) と他の検査器の指摘は今までどおり止まる。CI は `commands.quality` をそのまま回すので、main の CI では落ちる。`advisory` は人レビューの材料と完了報告に載せる
- as-built の要約役が見つけた課題 (S2): as-built は人レビューの後に作るので、要約役が見つけた課題 (例: 同じ冪等キーの同時要求で 500) が誰にも見せられず、課題ファイルにもならなかった。
  要約ブロック「課題」の行のうち、抽出節「決めたこと」と課題の表に無いものを `<run>/issues/<ts>_asbuilt_<slug>.md` (`kind: requirement`、印 `source: asbuilt`) の下書きにし、main マージ 1 の 3 で課題ファイルにする (要求の差分で人が決める)。
  `checkAsBuilt.js` は ok の行に「課題の行」の数を出し、d2-run は要約役の報告 (下書きにした課題と、下書きにしなかった行) の件数の合計と照合して受理する。課題が無ければ、課題の列を `なし` にした 1 行だけを書く (数えない)。
  `runState.js set-aside-asbuilt-drafts` で、課題ファイルにしていない古い下書きを as-built の派遣の前に `invalidated/` へ移す。asbuilt を含む差し戻し (`invalidate --from`・`return-to-integrate`) も同じく移す
- d2-run の手順書を短くした (振る舞いは変えない): 本文の版・試し運転の注記 (`0.1.xx 実走 X`・`差分レビュー n ラウンド目` など。経緯はこの CHANGELOG と git の履歴にある) を消した。
  「d2-run が直接読み書きするもの」の表を `d2-run/references/direct-io.md` へ移した。旧形式を見分けるための版の番号 (`0.1.25 までの順の run` など) は振る舞いなので残した。
  やり直しの退避は、要求の差分の中なら反映の後の作業ツリーのまま、名指しの起動なら clean な main で回すと書き分けた (S6)
- `d2-run/references/troubleshooting.md` の「手順書に書いていない扱い」に、試し運転 0.1.35 の記録だけの課題 7 件を足した (検証役の指摘は人レビューに載ること、など)

## [0.1.35] - 2026-11-01

方針を変えた: 試し運転の課題をすべて直すのをやめ、「使える」条件 (新しい題材で要求から 3 UC の main マージまで通る / 止まるのは人の判断が要る場面だけ / 黙って何かが失われない) を破る課題だけを直す。
0.1.34 の試し運転の課題と、これまでの版で据え置いた課題 (あわせて 59 件) を仕分け、直す 12 件をこの版に入れた。進行役が自分で処理できていた 32 件は手順書の本文に足さず、`d2-run/references/troubleshooting.md` に事象と扱いを書いた。残り 15 件は閉じた。

### Added

- やり直し (R3): main マージ済みの UC に要求の差分で新しい受入基準が付いても、やり直す経路が無く、仕様が実装されないまま残っていた。
  `feedbackBatch.js scan` の `uncovered_done` (main マージ済みで、シナリオが受入基準を網羅しない UC。`checkScenario.js` の `missing`。受入基準の文面が main マージの時点から変わった UC も `acceptance_changed`) で見つけ、
  要求の差分の確認ページ (名指しの起動でも) で「やり直す / 後で」を聞く。やり直すなら `runState.js reopen` が run を `.distillery/archive/runs/<slug>/<ts>/` へ移し (`reports/`・`traces/` は消す)、`status` を `planned` にする。
  自動選択はやり直し中の UC (`scan` の `reopened`) を先に選ぶ。段ごとの扱い (既存の feature に足す・既存の operation も直してよい・既存の step 定義は残す・red は新しい受入基準のティアだけ) を d2-run と各担当の手順書に書いた。目次の状態列は「やり直し中」
- main マージの done に受入基準の指紋 (`acceptance_sha256`) を残す (`runState.js` が計算する)
- `runState.js uc-status <root> <slug> <status>` (R21): `use-cases.yaml` の status の 1 行だけを書き換える。main マージ 3 の `status: done` はこれで書く (手で編集しない)
- `d2-run/references/troubleshooting.md` に「手順書に書いていない扱い (迷ったら)」(18 行。試し運転で進行役が迷ったが自分で処理できた事象) と「既知の不具合 (未確認)」(5 件)

### Changed

- static の落ち (R1・R2・R12・R13): 「static は回し直さない」を ④ 全体の規則にした。tier・integrate で static が落ちたら、指摘の対象ファイルの書き込み範囲で戻り先を決める (ティア / integrate の担当 / どの派遣の範囲でもなければ main マージ 1 の 2 と同じく止まる)。integrate の完了条件に `runGates.js --only static`
- 再開 (R11): ④ の再開で、未 commit の変更がすべて止まった段の書き込み範囲の中なら、整理を依頼せずその段の受理の検査からやり直す
- 人の修正の後 (R18): `review_approved` に `head` を残す。main マージ 1 の 2 で、承認の後に実装のフォルダの変更があれば (依存の一覧を除く)、全段のゲートを作り直してから verify からやり直す
- テスト記録 (R19): main マージ 1 の 2 は古さを時刻で比べず、常に全段を作り直す (比べても必ず古かった)
- 契約の生成物 (R10・C5): `writeFileDet` は先頭 10 行の `// basis:` 行を除いて比べる。commit した直後から全部が「古い」と出る誤判定と、生成のたびに basis 行だけが書き換わる差分が消える
- 他 UC の回帰: contract の done の `contract_changes` に他の UC にも効く変更があれば、その UC の uc-bdd も回す

## [0.1.34] - 2026-10-27

0.1.33 の試し運転で残った課題 Q1〜Q19 のうち、手順の追記 8 件と判断 5 件 (Q1・Q6・Q8・Q9・Q18。すべて案 A) を直した。据え置き: Q3・Q5・Q10・Q13・Q15。対応不要: Q19。

### Changed

- 用語: 「配送」を「main マージ」に変えた (手順書・スクリプトの出力・目次の状態列「main マージ済み」「実装済み (main マージ待ち)」)。段階の ID (`deliver`)・イベント名・ファイル名は変えない
- Q1 static の落ちと検査の追加 (main マージ 1 の 2): 作り直しの runGates が static で落ちて止まったとき、報告に「落ちた job の検査 (qlty の plugin 名) が UC の変更で `.qlty/qlty.toml` に足されたか」(`git diff <base_head>..HEAD -- .qlty/qlty.toml`) を添える。plugin 名が特定できなければ「判定できない」と書く
- Q6 作り直す前の控え: 古いと判定したら `reports/gates.prev.json` に写してから作り直す (gates.json が無いときは控えを消す)。main マージの完了報告に、控えで落ちていたゲート・job が今回 pass かを書く
- Q8 要求担当は課題の外の論点も決めずに返さない (推奨の案で反映し「仮に決めた反映」に書く。d2-requirements 手順 8・派遣表「① 要求」)。決めずに返した論点があれば d2-run が確認ページの前に差し戻す
- Q9 要求の差分の確認ページ: `design` の項目の推奨 (初期選択) は「対応する」。「無視」の横に影響を書く
- Q18: 変更なし (画面部品の担当の指摘は完了報告に載せる)
- 手順の追記 8 件: 作り直しの runGates が落ちたら unit 以降は 1 回だけ回し直し、static は回し直さない (Q2) / 「要求を直す」のコマンド列で run の下書きはすべて課題ファイルになり、`<issue>` は 1 件目の名前 (Q4) /
  `unfiled_issues` で取りこぼしを確かめ、再開した main マージでは `filed` が空でよい (Q7) / ④ 冒頭の順序 switch → open → `branch_started` → `models_resolved` (git-delivery にも。Q11) /
  派遣文の write-set の行はそのまま貼り、置換部分の値を 1 行で添える (Q12) / checkScenario は受入 dir が無ければ UC の feature だけで判定 (Q14) /
  同じ (slug, tier, attempt, id) の前提は 1 回だけ。決定が違えば並べて人に選ばせる (Q16) / d2-design mode=feedback の報告に「項目の外の変更」、d2-run の受理は変わったファイルが項目・その欄・`screens.yaml` のどれかに入ることを確かめる (Q17)
- run-state.md の `reports/` の注記に `gates.prev.json` と `gates.failed-1.json`
- テスト: docContract (0.1.34 の 3 件と d2-requirements・d2-design の文言)。変異テスト 59 件 (0.1.34 の 7 件を足した)

## [0.1.33] - 2026-10-10

0.1.32 の試し運転で残った課題 P1〜P21 のうち、手順の追記 12 件と判断 4 件 (P1・P4・P6・P16。すべて案 A) を直した。据え置き: P3・P12・P19・P20・P21。

### Changed

- P1 UC と無関係な static の落ち (配送 1 の 2): 作り直しの runGates が落ちたら推測で直さず止まり、報告に落ちたゲート名・job と「指摘の対象ファイルが UC の変更 (`git diff --name-only <base_head>..HEAD`) に含まれるか」を添える (含まれなければ「UC と無関係の可能性」)。
  人は feature の上で直し (依存の更新か `.qlty/qlty.toml` の `[[ignore]]`) `impl(<slug>): <内容>` で commit して配送 1 から再開する。main で直して rebase しない (`base_head` は更新されず、main 側の commit が件名の検査で止まる。通っても squash が畳む)。git-delivery.md に人の修正 commit が件名の検査を通る 1 句
- P4 件名の検査: 変更なし (前置きだけ。P1 の人の修正 commit を弾かない)
- P6 目次の状態列 (`genDocsReadme.js`): `use-cases.yaml` の `status: done` を追跡表より先に見て「配送済み」。追跡表が全段 pass でも done でなければ「実装済み (配送待ち)」。件数行は「配送済み X、配送待ち Y、要求待ち Z」(要求待ちの件数と理由欄も状態列と同じ判定。blocked でも追跡表があれば配送待ち)。配送 6 の README 更新に目的 (状態列が配送済みになる) を書いた。サンプルの目次を再生成 (0.1.27 以降の「未処理の課題」の節も入った)
- P16 `runState.js scenario-approve <run> --feature <path> [--acceptance-dir <dir>]`: scenario の承認を `scenario_approved {feature, feature_sha256, acceptance}` で記録する。feature_sha256 は bytes の sha256、acceptance は `@uc:<slug>` を持つシナリオがある `features/acceptance/*.feature` (人が承認した対象。`checkScenario.js` の `collectTags` と同じ範囲。他 UC だけのファイルは入れない)。進行役は計算しない。正本の「④ の段階の進行・確認ページ」の読むものに feature と acceptance
- 手順の追記 12 件: gates.json は無ければ作り直し・あれば時刻として比べる (P2) / `review_approved` が有効の定義 (P5) / 「要求を直す」のコマンド列 (worktree → `file-issues <run の絶対パス> --cwd <wt>` → `genDocsReadme --cwd <wt>` → commit → fetch → remove → `-D` → push。P7・P8) /
  執筆役は他 UC の振る舞いを含む受入基準を要求の課題 (仕様を UC 単位に分ける) として下書きし、仕組みの変更を提案しない (P9) / `carry_over` は廃止で再生成で消えてよい (d2-requirements SKILL・派遣表「① 要求」の追記欄。P10) /
  design の items は `docs/design/storybook-app/src/<相対パス>` (stories も部品も)。部品は直してよく、import を Story まで辿った「影響する Story」を報告 (d2-design・派遣表・d2-run・d2-requirements。P11) / `basis.js check` の対象は `docs/adr/[0-9]*.md` (P13) /
  troubleshooting に「控えは `.distillery/logs/` に」(P14) / scenario 行に `checkScenario.js` のコマンド例 (P15) / 別名の解決先が分かれば ID で `models_resolved` (P17) / 要求担当が再生成せず `carry_over` が残っていれば確認ページの前に `genUseCases.js` (P18。承認後には再生成しない)
- テスト: runState (scenario-approve: 範囲・bytes・path 昇順・dir 無し・異常系)、genDocsReadme (配送済み / 実装済み (配送待ち) / 実装中)、docContract (0.1.33 の 3 件)、dataflow (正本の reads)。変異テスト 52 件

## [0.1.32] - 2026-10-06

0.1.30・0.1.31 の試し運転で残った課題を直した: 手順の追記 16 件、受入基準の持ち主 (J1)、残った作業の宛先 (J2。UC への持ち越しをやめた)。

### Changed

- J1 受入基準の持ち主: 要求の規則に「仕様 (SPEC) は 1 つの UC で確かめられる単位に分ける」(`usdm-decompose.md` 5 節。受入基準だけ分けても `checkScenario.js` は通らない)。
  ④ scenario で `missing` が他 UC の振る舞いなら、要求の課題にして止まる (課題ファイルを main に入れ、`feedback_filed` と `blocked_on_requirement {stage: scenario}` を記録してから `impl(<slug>): scenario (blocked)` で 1 回の commit)。次の起動の要求の差分が仕様を分け、feature を退避する。
  `scenario_approved` の形 `{feature, feature_sha256, acceptance: {<path>: <sha256>}}` (O14)
- J2 残った作業の宛先: 要求担当の「残った作業」は `design` (画面の見本) と `assumption` (前提の記録を閉じる) の 2 種類に限り、要求の差分で 1 件ずつ「対応する / 無視」を聞く。
  `design` は d2-design `mode=feedback items=<見本>` (派遣表「① 要求の差分 (画面部品)」。③ の全生成はしない) → `validateScreens.js` と storybook build で受理 → `importUi.js` で取り込み直し (前回の一覧にあって消えたファイルは消す) → 配送済み UC の frontend の unit の回帰。
  `assumption` は run に `assumption_resolved {targets: [{tier, attempt, id}], decision, by}` を追記 (`runState.js` が `attempt-<n>/assumptions.<tier>.yaml` で検査。最新でない attempt も可。yaml は変えない)。`extractAsBuilt.js` が最新 attempt の target を読んで処遇「要求の差分で閉じた」にする (as-built 文書の作り直しは次にその UC を回したとき)。
  「仮に決めた反映」(課題に決定が無く要求担当が案を選んだもの) を報告と確認ページに足した (N10・O8)
- UC への持ち越し (0.1.30 L10 の `carry_over`) をやめた: `carryOver.js` とテストを削除、`use-cases.yaml` の `carry_over` (schema・genUseCases の引き継ぎ)、派遣文への追記、done の `carry_over_status`、人レビューの「持ち越す / 無視」、配送の `carryOver.js move` を消した。
  既存の持ち越し (`use-cases.yaml` の `carry_over` の行、0.1.30 形式の `review_approved.carry_over.carry`) は `feedbackBatch.js scan` の `carry_over_pending` と自動選択 3 の 4 で要求の差分に載せ、宛先へ流した後に `carry_over_migrated` を追記し、再生成で行が消える (黙って失わない)
- 手順の追記 16 件: 旧形式の run の自動選択 (`scan` の `legacy_runs`。N7・O7) / 仮に決めた反映の欄 (N10・O8) / scenario で止めた run は再開しない (N13・N14・O6) / 件名の検査を配送 1 の冒頭に (N1) / 止まった後の再開 (N3) / gates.json の新しさは committer 日時で (N5) /
  `broken` は中身が無いときだけ消す (N6) / `applied` で差分なしは止めない (N11) / 遅らせた `models_resolved` の判定 (O1) / `<timestamp>` は `date -u +%Y%m%dT%H%M%SZ` (O3) / 配送 1 を 3 行に (O4) / `scenario_approved` の形 (O14) / 共有の補助を変えたら他 UC の uc-bdd は d2-run が回す (O15) /
  verify の変更ファイル一覧は常にファイルで渡し、簿記のファイルを除く (O16) / `mktemp` が拒まれたら `node -e` (O17) / `runState.js event` / `done` の `--data-file` (O18)
- 正本: `design.feedback` の処理、`run.req-diff` の reads (design) / writes (run-events・ui・reports)、`run.uc.deliver` から carryOver を外した。tier の一時ファイルの文言。派遣表の生成ブロックと golden を更新
- テスト: runState (`--data-file`・`assumption_resolved` の検査)、feedbackBatch (`legacy_runs`・`carry_over_pending`)、importUi (消えたファイル)、extractAsBuilt (`resolvedDecisions`)、checkScenario (SPEC を分けた後)、docContract (J1・J2・追記 16 件)、genUseCases (carry_over を引き継がない)、plugin-layout (carryOver.js が無い)。変異テスト 49 件

## [0.1.31] - 2026-10-06

② 共通化の後半 (todo 2-5〜2-7): 定義の置き場所を 1 つにし、手順書の重複を消し、照合の限界を詰めた。あわせて 0.1.30 の試し運転の小さい課題 4 件 (N2・N4・N8・N12) を直した。

### Changed

- 2-5 定義の集約: `config-schema.md` (d2-run)・`assumption-record.md` (d2-implement)・`adr-inputs.md` (d2-foundation) を `d2-common/references/` へ移した (git mv)。参照 12 か所とスクリプトのコメント 4 か所を付け替えた。
  トラブルシューティングは `d2-common/references/troubleshooting.md` (索引) を置き、各スキルは索引だけを指す。
  d2-common SKILL.md に「参照の向き」: d2-run と d2-common 以外のスキルは他スキルの手順書 (SKILL.md・references/・templates/) を参照しない (他スキルのスクリプトの呼び出しと、派遣文で渡されたパスはよい)。
  d2-verify は「実装者の固定指示」(`tier-impl.md`) のパスを派遣文で受ける (d2-run が渡す。派遣表 ④ verify の追記)。`plugin-layout.test.js` が規則を検査する (相対パス・`<skills>/` 記法・裸の `d2-<他>/references/`)
- 2-6 派遣表の write-set を正本から生成: 正本 (`dataflow.yaml`) の subagent 15 処理に `write_set` (派遣文の文面の断片の配列。注記はパスと同じ断片) を持たせ、派遣表の write-set 列を外して
  「派遣ごとの write-set」の管理ブロック (`<!-- distillery2:dispatch-write-sets:begin/end -->`) を `genDataflow.js` が生成する (`--check` で派遣表も見る)。
  `dataflow.test.js` (d) は `write_set` と `allowed_writes` の両向きの整合・`notes` の包含・生成ブロックの鮮度と、テストの写し `fixtures/allowed-writes.golden.json` (文面・notes・allowed_writes の ID と実パス) との一致を見る (正本の 1 か所だけ変えても止まる)
- 2-7 照合の限界: 使われていない alias 6 件を正本から落とし、「各 alias は手順書のどこかで使われている」テスト (d2) を足した。照合の限界 (バッククォートのパス表記だけ。文章は見ない) を d2-common SKILL.md と正本の冒頭に明記
- 2-4 (version の読み先) はスキルが version を読んでいないので todo から外した
- N2: ④ の冒頭の `models_resolved` は再開時に同じ ID が記録済みなら記録しない / N8: 還流の受理の検査は実行ディレクトリを `<wt>` にして回す (契約のスクリプトに `--cwd` は無い) / N12: 残った作業の追記から scenario を外す (write-set が `features/` と issues だけ)
- N4: `carryOver.js` は内容が変わらないときはファイルを書かない (`changed` を返す)

## [0.1.30] - 2026-10-05

0.1.28 の試し運転で見つかった振る舞いの変わる課題 5 件 (L1・L7・L10・L11・L14。方針は 2026-10-04 のユーザー決定) と、0.1.29 の試し運転の課題 6 件 (M1〜M6) を直した。
M7・M9・M10 は L7・L10・L1 と同じ根で一緒に消える。M8 は据え置き。

### Changed

- 起動時の自動選択 2 (配送済みの feature の片付け) を `uc=<slug>` の名指し起動でも行う。名指しの UC 自身が配送済みなら「配送済み」と報告して終わる (L1・M10)
- 還流 7 の「変えた契約を使う UC」を `FB finalize` / `FB status` の `slices_changed` (main との差分で `contracts/generated/slices/<slug>/**` が変わった UC) のうち `status: done` の UC すべてにした。
  契約の共通部分 (`info` など) を変えると全 UC の slice が変わるので全 UC を回す (L7・M7)。uc-index で operation を照合する文は消した
- 要求の差分で要求担当が write-set の外に残した作業 (「残った作業」) の流れを作った (L10・M9): 要求担当が報告 → 確認ページで 1 件ずつ「次の UC で拾う / 無視」(宛先は見込みだけ示す) →
  承認後に `carryOver.js add` が宛先の UC の行の `carry_over` に書く → ④ の scenario・contract・tier・integrate の派遣文に追記し、担当は項目ごとに「対応した / 対応できない」を報告 → d2-run が done の `carry_over_status` に保存 →
  人レビューで対応できなかった項目ごとに「次の UC に持ち越す / 無視」(`review_approved.carry_over`) → 配送の squash で `carryOver.js move` が次の UC の行へ持ち越す (黙って消さない)。
  宛先は常に「先頭から `status` が `done` でなく、feature が残らない最初の UC」(自動選択 3 の 6 と同じ)。課題ファイルの新しい種類は作らない
- 要求担当は課題ファイルの「決定」に従う。違う反映にするなら報告の「決定と違う反映」に書き、要求の差分の確認ページに載せる (L11)
- d2-run が作るすべての commit に attribution 行 (Co-Authored-By) を trailer で付ける (L14)。`-m` の commit は `-m "<件名>" -m "<attribution 行>"`、本文ファイルは trailer の末尾、squash は `prTrailers --co-author <値>`、還流は `FB start --co-author <値>` (batch に残り全 commit に付く)。
  git-delivery.md「commit の attribution」に「attribution 行」と「attribution の値」(キー無し) を定義した
- 配送 6 の `models_resolved` は「④ の冒頭で遅らせた場合だけ」記録する (M2)
- squash の前に `git log <base_head>..HEAD` の件名がすべて `impl(<slug>): ` か `req(<slug>): ` で始まることを確認し、UC 外の commit が混ざっていれば止まって報告する (M3)。3 の「staged が当該 UC の変更だけ」はこの検査に置き換えた
- 事前に与えられた回答が確認ページの問いで選べないときは、推測で別の回答にせず止まって報告する (原則と還流 8。M4)
- ゲートの回し直し (M5): 記録付きのゲートが落ちたら、コードも commit も変えずに同じコマンドを 1 回だけ回し直してよい。回し直す前に gates.json を `gates.failed-1.json` に写す。2 回目も落ちたら落ちた扱い。
  還流 7 は回し直して通れば `FB record-gate --result pass --retried --detail <1 回目の写し>`、落ちたら `--result fail --detail <gates.json をカンマ区切りで>`
- runGates.js: 落ちた job にレポート JSON (vitest / cucumber) から読んだ `failed_tests` (最大 50 件。超えた分は `failed_tests_truncated`) を付け、標準出力にも出す (M6)。
  `FB record-gate --detail` は gates.json を複数受け取り、落ちた段の落ちた job (exit・failed_tests・output_tail の末尾 20 行) を UC ごとに要約する。headless で出力を保存できない件は troubleshooting に (M1)
- `genUseCases.js` が `carry_over` を uc_id で引き継ぐ。スキーマに `carry_over` と `tiers` を足した

### Added

- `skills/d2-common/scripts/carryOver.js` (`next` / `add` / `move` / `clear`): `use-cases.yaml` の `carry_over` の書き換え。宛先の規則をスクリプトに固定 (`tests/distillery2/lib/carryOver.test.js`)
- `feedbackBatch.js`: `start --co-author <値>`、`finalize` / `status` の `slices_changed`、`record-gate --retried` と複数ファイルの `--detail`
- d2-run SKILL.md ④ の「ゲートの回し直し」、run-state.md の `carry_over_status` と `review_approved.carry_over`、subagent-template.md の「残った作業の追記」

## [0.1.29] - 2026-10-04

② 共通化の前半 (todo 2-1〜2-3): distillery2 を Claude Code 専用にしない。スキルだけを別の場所 (`~/.agents/skills/` の平置きなど) に置いても、共通のスクリプトと手順書の参照が届くようにした。
あわせて 0.1.28 の試し運転で見つかった手順書の文言の穴 8 件 (L2・L3・L5・L6・L8・L9・L12・L13) を直した。

### Changed

- プラグイン直下の `scripts/` (`feedbackBatch.js`・`genDocsReadme.js`・`prTrailers.js`・`runGates.js`・`tokenReport.js` と `lib/` 7 本) を `skills/d2-common/scripts/` に移した (git mv)。
  `feedbackBatch.js` は兄弟スキルのスクリプトを `skills/` からの相対で指す。`resolveDep.js` の探索パスも skills のルートからの相対にした (プラグインのルートが無い配置でも動く)
- スキルのスクリプトの共通ライブラリの require を `../../d2-common/scripts/lib/<x>` に統一した (38 か所。d2-contract の `scripts/lib/` は `../../../d2-common/...`)
- 手順書のパスの書き方を `${CLAUDE_PLUGIN_ROOT}/...` から `<skills>/<skill>/...` (スキル群のディレクトリからの相対) に変えた (18 ファイル 77 か所 + 正本 + 変数無しの言及 11 か所)。
  定義は `d2-common/SKILL.md` の「パスの書き方」に 1 か所 (Claude Code のプラグインでは `<skills>` = `${CLAUDE_PLUGIN_ROOT}/skills`)。各スキルの SKILL.md は冒頭でそこを参照する
- 文言の穴: ④ の冒頭の `models_resolved` は解決済みの ID を流用する (L2) / 配送の done の `squash` はフル sha (L3) / 旧形式の片付けは常に退避してから `-D` (L5) /
  要求の差分の `basis.js check` を具体のコマンドにし、存在するファイルだけ渡す (L6) / `record-gate` は pass のとき `--detail` を付けない (L8) / `--tiers` はカンマ区切り (L9) /
  還流の受理の検査は 1 コマンドずつ (L12) / troubleshooting に `echo $?` と sh の再発 (L13)
- `basis.js` が引用符付きの `basis: "requirements@..."` (ADR・nfr-grade.yaml の front matter の形) も読めるようにした (読めずに `MISSING` と判定していた)

### Added

- `plugin-layout.test.js`: 直下に `scripts/` が無い、skills の外へ上る require が無い、`CLAUDE_PLUGIN_ROOT` は d2-common の 1 か所だけ、`<skills>/<skill>` の名前が実在する、
  プラグイン配置と `skills/*` を平置きした配置の両方で全スクリプトの構文と相対 require・還流の既定コマンドの実在・依存の解決が通る

## [0.1.28] - 2026-10-04

0.1.27 の試し運転で見つかった課題 19 件のうち 13 件を直した (K1・K3〜K10・K14・K16・K17・K19)。還流・配送・要求の差分の流れは変えていない。

### Changed

- 起動時の自動選択: 旧形式の run の課題の移行 (`feedbackBatch.js scan` の `unfiled_runs` → `file-issues`) を、還流の中から「main に切り替えて課題を数える前」(3 の 2) へ移した。
  旧形式の要求の課題が同じ回の要求の差分に乗る (K6)。移行の後に `scan` をやり直す (K15)。`stage=` の直接指定でも行う
- 起動時の自動選択 2: `feature/<slug>` があっても main 上の run に配送の done があれば配送済みとみなし、feature を片付けてから進む (配送の 7〜8 や旧形式の片付けの途中で止まった後の再開。計画の外部レビューの指摘)
- 旧形式の片付け: `impl(<slug>): legacy delivered` の後に feature を `refs/distillery2/legacy/<slug>/<ts>` へ退避してから `git branch -D` (squash merge 済みの feature は `-d` で消せず、残すと自動選択が進行中とみなして毎回戻る。K5)。その後は自動選択の 3 からやり直す
- 要求の差分の後は自動選択の 3 の 2〜5 をやり直し (還流が要れば続ける)、還流が要らなければ報告して終了する。同じ起動で次の UC には進まない (K9)
- 還流で「直す場所がプラグイン側 (生成器・テンプレート・設定ファイルの生成・手順書)」と分かった課題は、止めずに `kind: plugin` (プラグインへ持ち帰る課題) に書き換えて還流の対象から外す (K16)。
  d2-decide / d2-contract の mode=feedback は `blocked` の結果ファイルに `reason_kind` (`plugin` / `scope`) を書く。`FB reclassify <issue> --reason-file <f>` が課題ファイルを書き換えて `feedback(<b>): plugin <issue>` で commit する (trailer `Feedback-Reclassified` / `Feedback-Kind-Original`。止まった印は外す)。
  確認ページには載せるだけで聞かない。課題ファイルは main に残り、プラグインを直した人が消す。`scan` は `plugin` を返し、きっかけにはしない。genDocsReadme の一覧は「プラグインへ持ち帰る課題」の表を分けて出す
- 還流の確認ページの問いを「取り込む / 今回は外す / 取り下げる」の 3 択にした (K17)。`decide --dismiss` を取り込む候補にも許し (原本の commit を cherry-pick せず課題ファイルだけ消す)、候補は `--take`・`--drop`・`--dismiss` で漏れなく覆う。ゲートが落ちたときは外すか取り下げるが 1 件以上なければ拒む
- 配送: `reports/gates.json` が無ければ全段のゲートを 1 回通して記録を作り直してから条件を見る (K1)。課題ファイルにした後に genDocsReadme を回し、`git add -A -- docs .distillery/runs/<slug>` して commit する。課題 0 件なら commit を作らない (K4。`docs/feedback/` が無いときに名指しの `git add` が落ちる)。
  配送の done の commit の stage 対象を明記 (K3)
- 要求の差分の commit は本文ファイルから `git commit -F` で作る (K7)
- `commit-issue` が `already-applied` のとき、派遣が作り直した生成物をスクリプト自身が捨てる (`discarded: true`。K14)
- 取り込みの前に `FB status` を回して記録 (ゲート・回答) を控える。`status` は `cleanup` (取り込み済み。push の拒否の後の再開) でも `gate`・`decision` を返す (K19)
- genUseCases が既存 UC の `tiers` (contract 段階で書き戻した関与ティア) を引き継ぐ。要求の差分のたびに消えていた (K8)
- troubleshooting: 受理の検査を 1 つの sh にまとめても headless の許可で止まる (K10)
- 正本 (dataflow.yaml): 起動時の移行を `run.migrate-issues` と `run.migrate-readme` の 2 処理にし、`run.feedback.batch` から `issues`・`run-events` を外した

### Added

- `feedbackBatch.js reclassify`。統合テスト (u)(u2)(v)(w)(x)(y)(z)

## [0.1.27] - 2026-10-04

課題ファイル (`docs/feedback/`) の循環を閉じた。UC は配送で終わり、溜まった課題は次の UC の前に、要求の差分と還流がまとめて片付けて消す (todo ④ の 2 版目)。

### Changed

- 還流を UC の外の独立した段階にした (`/distillery2:d2-run stage=feedback`、または自動選択)。ルール・契約の課題を worktree 1 つ (`.distillery/worktrees/feedback`) と branch 1 本 (`feedback/<b>`) でまとめて直し、
  ゲート・確認ページ・main への取り込みを 1 回ずつにした。0.1.26 の「2 件目以降の還流が必ず作り直しになる」問題 (試し運転の J1) と、`merge=hold` だと還流に届かない問題 (J8) が消えた
- 還流の git の状態遷移 (切り出し・課題の commit・止める・仕上げ・組み直し・取り込み・再開の判定) を新しいスクリプト `scripts/feedbackBatch.js` にした。d2-run はサブコマンドを呼び、JSON と終了コードで判断する
- 課題の commit には原本 (番号付きの ADR・契約の分割ファイル) だけを入れ、生成物は最後に「ADR の索引」→「ルールと契約の生成物」の 2 commit で作り直す (索引を同じ commit にするとルールの basis が commit 直後から古くなるため)。
  課題を外す・取り下げる・main が進んだときは、main の先端から原本の commit を cherry-pick して組み直す (0.1.26 の「rebase しない」を置き換えた)
- ゲート: 課題ごとの commit の直後に static (run 名 `d2-feedback`)。最後に 1 回 (ルールは static、契約は static と変えた契約を使う UC ごとの全段)。合否は branch の先頭の sha と一緒に記録し、一致しなければ取り込まない。落ちても原因を推測で外さず、確認ページで人に見せる
- 止まった課題は課題ファイルに書き足して残す (`stopped: true`・`stopped_count`・題名の頭に「止まった: 」(J10)・止まった理由と差分の中身)。次の還流で再挑戦し、2 回目以上は確認ページで「取り下げる / 残す」を聞く。止まった課題だけでは還流も要求の差分も始めない
- 要求の課題は、次の UC の前に要求の段階が差分で反映する (一括承認。外す課題は変更を捨ててやり直す)。要求で止まった UC の feature は `refs/distillery2/abandoned/` に退避し、UC は main から新しい run でやり直す
- 取り込んだ記録は commit の trailer (`Feedback-Consumed:` / `Feedback-Dismissed:` / `Feedback-Result:` / `Feedback-Stopped:`)。UC の run のイベントには書かない
- 契約の分割ファイルに差分が無い契約の課題は「取り込み済み」として確認なしで消す (J6)
- 起動時の段階の選び方: 進行中の UC → (main に切り替えて) 未 push の push → 途中の還流 → 要求の差分 → 還流 → 次の UC。要求の差分と還流は進行中の UC があれば止まる (main を進めると UC の配送が ff できなくなるため)
- UC の段階から `feedback` を外した (`runState.js` の `STAGES` の末尾は `deliver`)。配送の squash の前に `feedbackBatch.js file-issues` が UC の課題を課題ファイルにし、`unfiled_issues` が空でないと配送しない
- review で「要求を直す」ときの一時 branch を `feedback-req/<slug>/<issue>` にした (`feedback/` は還流のバッチ専用)
- d2-foundation の `phase=rules` をやめた (還流のルールの作り直しは feedbackBatch が F1・F2 のスクリプトを直接回す)
- genDocsReadme: `docs/README.md` に「未処理の課題」の節 (件数と種類ごとの内訳と一覧へのリンクだけ) を出し、一覧 `docs/feedback/README.md` を生成する (0 件なら消す)。`docs/feedback/` を「distillery2 以外の文書」に並べなくした (J11)
- 手順書のコマンド例を `git -C <dir>` にそろえ、headless の許可で止まる書き方 (`$VAR`・`$?`・`cd <dir> && git`) を troubleshooting に書いた (J9)

### Added

- `scripts/feedbackBatch.js` (サブコマンド: `file-issues` / `scan` / `hold` / `start` / `status` / `commit-issue` / `regen` / `discard` / `record-static` / `stop-issue` / `finalize` / `record-gate` / `decide` / `rebuild` / `merge`) と、使い捨ての git リポジトリでの統合テスト
- `runState.js status` の `unfiled_issues` (課題ファイルにしていない課題。表示にも出す。J5)

### Removed

- 課題ごとの worktree・還流 branch・受理済みの印 (`.ready`)・承認した sha (`.approved`) (J3)。還流の done の書き方の手順 (J4。還流は UC の段階ではなくなった)

### Migration

- 0.1.26 で配送して還流を終えていない run (`merge=hold` で止めた run など) の課題は、還流の最初に `feedbackBatch.js file-issues` で課題ファイルにする (自動)。0.1.26 の run が持つ `feedback.done.yaml` は読まない
- 0.1.26 の手順で作った `docs/feedback/` の課題ファイルはそのまま使える (止まった課題の `stopped: true` も読む)

## [0.1.26] - 2026-09-30

PR / issue (GitHub の `gh`) をやめ、配送と還流を git とファイルだけで完結させた。GitHub 以外のホスト (GitLab など) や remote の無いリポでも同じ手順で最後まで進む。

### Changed

- 段階の順を `asbuilt → deliver → feedback` にした (配送を還流の前へ)。還流は main から切るので、この UC の契約・課題・run ディレクトリがそろっている
  (0.1.24〜0.1.25 の課題の写し・未追跡ファイルの一覧・還流 branch 上の再開の後始末・「開始点に無い契約」の扱いが要らなくなった)
- 配送: squash した commit を main へ `git merge --ff-only` し、main の上で配送の done (`stages/deliver.done.yaml`) を `impl(<slug>): delivered` として commit する。
  remote `origin` があれば main を push (拒否されたら止まる。force push はしない)。PR を作らない。配送済みの正は done ファイル
- 還流: rule / contract は `.distillery/worktrees/<slug>/<issue>` に main から worktree を切り、持ち主のスキルが直す。受理の後に **main を壊さないことのゲート**
  (rule は static、contract は static と変えた契約を使う UC ごとの全段) を回し、確認ページ 1 回で取り込むものを決めて main へ ff merge する。
  ff できなければ rebase せず、最新の main から作り直す (上流の本文が同じなら再確認なし)
- 課題 (要求の穴・止まった還流) は GitHub の issue ではなく、main の `docs/feedback/<issue>.md` にする。止まった還流は理由を並べて書く
- `feedback_filed` は `{kind, ref, issue_path}` (`ref` = main に入った commit の sha か課題ファイル)。`feedback_deferred` は新しくは書かない
- d2-run の引数 `merge=hold`: 配送と還流を main へ取り込む手前で止める (headless 用。引数なしで再開すると取り込みから続く)
- 生成する CI は main と `feature/**` への push で回す (pull_request をやめた)。unit と contract の手順に `--passWithNoTests` を付ける
  (テストの無いティアで main の CI が必ず赤になっていた。ローカルのゲートは変えない)
- `.gitignore` の管理ブロックに `.distillery/worktrees/` と `node_modules` (末尾スラッシュ無し。worktree に張る symlink も無視する) を足した。`genSkeleton.js --migrate` で既存のリポも直る
- UC の squash commit に Feedback trailer を付けない (還流は配送の後)

### Added

- `runState.js`: `mark-legacy-delivered` (0.1.25 までに PR で配送済みの run に配送の done を作る。人が確認ページで答えたときだけ)、status の `legacy_order` と `filed_issues`

### Migration

- 0.1.25 までの run (還流の done があり配送の done が無い) は、再開すると d2-run が「配送済みか」を確認ページで聞く。配送済みなら印を付け、まだなら還流の done を退避して新しい順で配送から続ける
- 既存のリポは `genSkeleton.js --migrate` で `.gitignore` を更新し、CI を作り直す (genCi)。還流は worktree を作る前に `.gitignore` を確かめ、足りなければ止まってこれを求める

## [0.1.25] - 2026-09-28

0.1.24 の試し運転で見つかった穴 (還流の派遣が止まった課題が保留のまま残り、配送を止め続ける) を直した。

### Changed

- 還流 (rule / contract) の派遣が止まった課題は、種類を問わず止まった理由を添えて `gh issue create` し、`feedback_filed` で記録する (保留にしない)。
  理由は止まり方ごとに書き分け (ADR で表せない・この UC 自身の契約の穴・absent だが開始点にあった・検査で落ちた・書き込み範囲の外を変えた・結果ファイルが無い)、重なればすべて並べる
- issue の本文に印の行 `distillery2-feedback: <slug>/<issue>` を入れ、作る前に同じ印の issue を検索する (issue を作った直後・記録の前に中断しても重複しない)
- `feedback_deferred` は、PR / issue を作れない実行と、止まった課題の issue の照合・起票が失敗したときだけにした
- git-delivery の配送の条件と Feedback trailer に、止まった rule / contract の issue を明記した

## [0.1.24] - 2026-09-28

還流 (実装で見つかった上流の穴を PR / issue にする) で、d2-run が ADR・開発ルール・契約を自分で書き換えていた手順をやめ、
持ち主のスキルに派遣するようにした (配送と還流を別スキルに分けるかの判断の結果。分けずに、書き換えだけを寄せた)。

### Changed

- 還流の rule は d2-decide `mode=feedback` (ADR を 1 本足す) → d2-run が ADR を commit → d2-foundation `phase=rules` (開発ルールとアーキテストの作り直し)、
  contract は d2-contract `mode=feedback` (分割ファイルを直し、生成物を全部作り直す)。d2-run は還流 branch・派遣・受理・commit・PR だけを行う
- 還流 branch を `feedback/<slug>/<issue>` (課題ごとに決まる名前) にし、中断からの再開を PR → リモート branch → ローカル branch の順に判定する
- 課題は `.distillery/logs/feedback/<slug>/` に写してから branch を切り替え、`feedback_filed` は feature branch に戻ってから記録する
  (還流 branch には `issues/` も run ディレクトリも無い)
- 受理はファイルで行う: 結果ファイル (`applied` / `absent` / `blocked`) で分岐し、生成物の `--check` 群を commit の前に回す
- 止まったとき (ADR で表せない・検査で落ちた) は差分を残して還流 branch を捨て、`feedback_deferred {kind, issue_path, reason}` にする。
  いま実装中の UC 自身の契約の穴 (開始点の契約に対象が無い) は、`git grep` で確かめてから contract の issue にする

### Added

- genRules.js・genArchTests.js の `--check` (書かずに、生成物が無いか古ければ exit 1)
- 入出力の正本に還流の処理 (派遣 3・受理の検査 5) と、課題の写し・結果ファイル・止まったときの差分を足した。整合性テストが d2-run の還流節と d2-decide / d2-contract の還流の読む / 書くを照合する

### Known issues

- 契約の生成物 (契約テスト等) の basis は、生成物を契約と一緒に commit した直後から古いと判定される (④ contract 段にもある既存の挙動。還流も同じ順にそろえた)

## [0.1.23] - 2026-09-27

0.1.22 の試し運転で見つかった課題 (いずれも 0.1.22 以前から) を直した。

### Fixed

- 新規の ③ でチェックポイント (F9) の quality が必ず落ちる: genSkeleton が biome.json に書くフォルダ除外を `!**/test/contract/**` から `!**/test/contract` にした
  (biome 2.2.0 以降の既定の規則 `useBiomeIgnoreFolder` が末尾 `/**` を違反にする。0.1.15 から)。`genSkeleton.js --migrate` は旧い形を同じ位置で置き換える
- as-built から integrate へ戻すときの記録と退避が手順に無かった: `runState.js return-to-integrate` の 1 操作で、同じ attempt の findings を
  `invalidated/<ts>_attempt-<n>_findings.<tier>.yaml` へ移し (先に移すので途中で止まっても古い findings が残らない。何度戻っても上書きしない)、
  integrate 以降の done をまとめて退避し、イベント `returned_to_integrate` を記録する。attempt は上げない (計装の結線は integrate の担当)。verify と review もやり直す。
  退避先 `<run>/invalidated/**` を正本と d2-run の書き込み先に載せた
- genDocsReadme が gitignore のパス (`docs/design/storybook-app/node_modules/**` など) の README を載せ、commit ではリンク切れになっていた。git が無視するパスと `node_modules` を飛ばす (入口の選び方、中身がすべて無視されたディレクトリ、既知の文書へのリンクも含む。必須のリンクが無視されたファイルを指したらリンク切れとして exit 1)
- F3 が作る `tsx-register.js` (cucumber.js が読む ESM ローダ) が正本・phase 表・派遣表の write-set に無かった
- ③ で仕上げが作る config・C4 図・画面部品の取り込み記録の basis が空 (契約と画面部品が未 commit): 仕上げの派遣の前に d2-run が契約の骨格と画面部品を commit する。F8 の C4 図は `contracts=contracts` で契約も basis に記録する

### Added

- `runState.js` の `invalidateFrom` (CLI `invalidate ... --from`) と `returnToIntegrate` (CLI `return-to-integrate`)

## [0.1.22] - 2026-09-27

d2-run が直接回していた作業を、段階の持ち主のスキルに移した。d2-run に残すのは派遣・受理時の検査・確認ページ・genDocsReadme・git だけ。

### Changed

- ③ 基盤: npm install・genQlty --refresh・config / CI / C4 図の再生成・画面部品の取り込み・骨格分の契約テスト・チェックポイントを d2-foundation に移した
  - d2-foundation の phase を追加: F7 依存の導入、F8 契約込みの再生成、F9 チェックポイント。F4 は「骨格分の契約テストの生成」になった
  - `phase=all` = F1→F2→F3→F5→F7、新しい `phase=finish` = F8→F6→F7→F4→F9。F6 は d2-run が渡す `ui=true|false` (今回の design が部品を生成したか。skip なら false) で決め、前の実行の `docs/design/` が残っていても取り込まない
  - d2-run の ③ は「基盤 → 契約の骨格 → design → 基盤の仕上げ → 確認ページ」。design は config も契約も読まないので、仕上げの前に動かした (仕上げを 1 回の派遣にまとめるため)
  - d2-run は仕上げを `.distillery/runs/bootstrap/reports/gates.json` で受理する (派遣前に消し、前回の結果で受理しない。`gates` 配列の static が pass)。static は契約テストの生成を見ないので、`genContractTests.js --check` (読むだけ) も受理の条件にする。design の完了報告 (生成か skip か) が届くまで仕上げに進まない
  - lockfile の書き手は ③ では d2-foundation だけ (単一 writer は変わらない)
- ④ asbuilt: depcruise・extractAsBuilt・checkAsBuilt を d2-asbuilt が通しで回す。d2-run は受理時の検査 (checkAsBuilt と集計ファイル) だけ
  - extractAsBuilt が集計 `<run>/reports/asbuilt.json` (slug・attempt・generated_at・計装なしのティア) を書く (一時ファイルから rename)
  - 計装なし / 正常系に部品なしなら integrate へ戻す判断は d2-run に残し、要約役の報告文ではなく集計ファイルで判断する。d2-run は派遣前に集計を消し、slug と attempt を照合する。抽出は前回の要約を残すので、as-built だけは要約役の完了報告も受理の条件にする
- 派遣文の git 禁止に例外を明記: スクリプト内部の git の読み取りと、genQlty.js の一時的な `git add -N` (index は書き戻す)
- 派遣表の基盤の行に `npm install` が作る `node_modules/**` (gitignore) を例外として明記
- npm 10 の回避策を d2-run から d2-foundation の troubleshooting に移した
- DFD: 派遣単位の図が上限 (箱 9・矢印 12) を超えるサブエージェントは、内訳ごとに描く。正本に kind `llm` (サブエージェントの中の LLM の作業) を追加

## [0.1.21] - 2026-09-26

### Changed

- DFD (`skills/d2-common/references/dataflow.md`) の図を分けた。0.1.20 は全体図が箱 50・矢印 143、③ と ④ の d2-run が箱 35〜38 で読めなかった
  - 全体図は 3 枚 (① 〜 ④ / ④ 実装まで / ④ 検証と as-built)。段階を箱、受け渡しを矢印にし、ラベルにファイル群の名前を書く。
    前向きの受け渡しだけを描き、後の段階が書き戻す後ろ向きの受け渡しは表に分けた。文書の入口の更新と検査 (広く読むだけ) の読みは全体図に描かない
  - 処理ごとに 1 枚 (d2-run が回すスクリプトも 1 枚ずつ)。ファイルが 8 を超える処理はファイル群にまとめ、正確なパスは図の下の表に出す
  - `dataflow.yaml` に `store_groups` と各 store の `group` を追加
- 各図が箱 9 以下・矢印 12 以下であることをテストで固定

## [0.1.20] - 2026-09-26

スキル群の整合性を保つため、処理と入出力の正本を共通スキルに置き、手順書との食い違いをテストで検出する。

### Added

- 共通スキル `skills/d2-common/`。`references/dataflow.yaml` (処理・ファイル・段階の正本。`writes` / `allowed_writes` / `notes` / `origin` など) と、
  `scripts/genDataflow.js` で生成する DFD `references/dataflow.md` (全体図・段階ごとの詳細図・ファイルの一覧)。各スキルの SKILL.md から相対パスで参照する
- `tests/distillery2/integration/dataflow.test.js`: 正本と手順書 (派遣表の write-set、各スキルの読む / 書く、基盤の phase 表、d2-run の表) の照合、
  並列の処理が同じファイルに書かないこと、書き手・読み手のいないファイル、図の鮮度、Agent Skills 仕様 (name・frontmatter)
- d2-run SKILL に「d2-run が直接読み書きするもの」の表 (ゲートの実行が読むファイルを含む)

### Changed

- 全スキルの `name` を Agent Skills 仕様に合わせてディレクトリ名 (`d2-run` など) にした。Claude Code での呼び出し名 (`/distillery2:d2-run`) は変わらない
- 基盤の phase 表を、パスだけの列と表の外の説明に分けた (F4 は委譲と明記、F5 の説明は表の下へ)

### Fixed (正本を起こして見つかった食い違い)

- 並列のティア実装者が同じ `issues/` に同じ形の名前で書いていた。ティアの課題は `<ts>_<tier>_<slug>.md` にする
- 派遣表の write-set: 基盤に `cucumber.js`・`.qlty/qlty.toml` が無かった / 画面部品の担当に `packages/ui/**` を許していた (取り込みは d2-run の F6) /
  要約役に `docs/as-built/_system/**` を許していた (スクリプトの生成物)
- 読む / 書くの記述がパスになっていなかった箇所 (Verifier の前提ファイル、ティアの test ファイル、scaffold の test-support、scaffold / integrate が完了条件で書く reports / traces)

## [0.1.19] - 2026-09-26

実走 (0.1.10 / 0.1.13 / 0.1.16) で手順が止まった箇所と、記録・報告が見えなかった箇所を直す。

### Fixed

- ティアの実装者が記録付きのゲートを回せなかった (オーケストレータが代行していた)。runGates は `gates.json` をゲート名単位で置き換えるため、
  並列の実装者に回させると互いの記録を消す。実装者は runGates を使わず commands を直接回し (`{report}` は OS の一時ファイル)、
  記録付きの `runGates --upto unit` は全ティアの受理後に d2-run が 1 回だけ回す。単独の段 (scaffold / integrate) の write-set に reports / traces を追加
- scaffold がテストの import する入口ファイルを置けず、動的 import で回避されていた。新規ファイルに限り最小の入口スタブ (型に合う中立の値を返す) を許可し、
  既存の非テストファイルの変更・削除を受理時に検査する
- push / PR ができない実行で feedback 段を終えられなかった (3 回連続)。`feedback_deferred {kind, issue_path, reason}` を追加し、feedback は「全 issue が起票済みか保留」で done。
  保留は deliver の前に起票して commit してから squash する。`runState.js` に `pendingFeedback` を追加し、`status` に `pending_feedback` を出す
  (0.1.18 以前の「url が空の `feedback_filed`」も保留として数える)。人レビューの「要求を直す」もその場で起票か保留にして停止する
- リモートが無いリポで branch の開始条件 (upstream と HEAD が一致) を判定できなかった。upstream が無ければ飛ばして報告に書く

### Added

- `skills/d2-contract/scripts/classifyContractChanges.js`: 変わった契約の生成物を own / other_uc / shared に分ける (同じ operation を使う他 UC を併記)。
  d2-run が contract 段の done (`contract_changes`) に記録し、他の UC にも効く変更を人レビューに載せる
- d2-verify の観点 1 に「他 UC への波及」(`kind: cross_uc_change`、major)。d2-run が追跡表から初期候補を渡し、Verifier が import 元を辿って候補を足す。read-set に例外を追加
- asbuilt の要約役に extractAsBuilt の標準出力 1 行を渡す
- 差し戻し後の integrate も必ず派遣し、結線の変更が不要なら完了条件を満たした報告で done (`wiring_changed: false`)

## [0.1.18] - 2026-09-26

### Changed

- トラブルシューティングを agent skills の形式に合わせ、スキルごとの `references/troubleshooting.md` に分割
  (`d2-run`: npm 10 / headless の許可 / 補助スクリプト、`d2-foundation`: qlty / biome、`d2-contract`: 契約テスト)。プラグイン直下の `TROUBLESHOOTING.md` は削除
- 実走の課題一覧 (`samples/distillery2/findings-*.md`) を git 管理から外す (作業メモは git 管理外の `tmp/` に置く)

## [0.1.17] - 2026-09-26

### Changed

- TROUBLESHOOTING.md に 0.1.16 の再実走 (返却 UC) で分かった 4 件を追記: `"type": "module"` のリポでは補助スクリプトを `.cjs` に、
  記録コマンドをパイプでつながない、headless の `shasum` は node の crypto で、旧 test-app のヘッダ補完の外し方
- サンプルを 2 UC 分 (貸出 + 返却) に更新。`findings-0.1.16.md` (再実走の結果と新しい気づき 8 件)

## [0.1.16] - 2026-09-26

0.1.13 の再実走の持ち越し (ユーザー判断: 小さな修正 5 件 + 品質に効く 3 件。検証役は同じモデルでも進める。npm の件はトラブルシューティングにためる)。

### Added

- **契約テストの要求ヘッダ**: 文書直下 / operation の `x-test-headers` (既定) と request example の `x-headers` (上書き。`null` で送らない) を `.set()` で送る。
  `'{uuid}'` は毎回新しい UUID (Idempotency-Key 用)。生成される契約テストが認証情報を送れず、提供側にテスト専用のヘッダ補完が要った (0.1.10 ④-3 / 0.1.13 ④-3)
- `extractAsBuilt.js --dry-run`: 何も書かずに計装の集計だけ返す (integrate 担当が docs/as-built を書いて write-set の外に出ていた。0.1.13 ④-5)
- `TROUBLESHOOTING.md`: 実走で踏んだ環境依存の問題と回避策 (npm 10 の `edgesOut`、qlty init の拒否、osv-scanner の欠落、biome の版差、headless の `$VAR`、index.lock)

### Changed

- **検証役 (Verifier) のモデル**: 独立検証の条件は「別のサブエージェント (文脈が新しい) で、実装役と同等以上のモデル」。同じモデル ID に解決されても止めない (記録だけ残す)。
  別名 `opus` の解決先は Claude Code 側で変わる (0.1.10 は claude-opus-4-7、0.1.13 は claude-opus-5-5)
- `captureStories.js`: 静的ビルドをローカル http で配信して撮る (file:// では ES modules が読めず全 Story が白紙だった。0.1.10 ③-4)
- d2-run ③: 契約の後に `genArchitectureDoc.js` も再生成する (C4 図に契約の矢印が無かった。0.1.13 ③-4)

### Fixed

- `genApiClient.js --check` を単体で流すと所有タグの有無が genContractTests の出力と食い違い stale になった (0.1.13 ④-4)。同じヘッダにする
- `genUseCases.js` が既存の `no_spec_reason` (blocked の理由) を引き継がず、再生成で validateUseCases が落ちた (0.1.13 ①)
- genSkeleton の `.gitignore` に qlty の作業ディレクトリ (`.qlty/logs` `out` `results` `plugin_cachedir` `sources`) を足す。`--migrate` も更新する (0.1.13 ③-5)

## [0.1.15] - 2026-09-26

0.1.13 のフル再実走 (`samples/distillery2/findings-0.1.13.md`) で分かったこと。

### Fixed

- 生成した契約テストの `biome-ignore-all format` は **biome 2.2.5 では効かない** (2.5.14 では効く)。ルート `biome.json` の `files.includes` に
  `!**/test/contract/**` を足して版に依らず外す (`!!` は 2.2.5 では `**` 入りを受け付けない)。`--migrate` は includes に足りない項目だけ足す
- d2-run ④: 全段の証跡を揃える `runGates.js` は `--tiers <関与ティア>` 付きで回す (省くと UC に関与しないティアの unit がテスト 0 件で落ちる)

## [0.1.14] - 2026-09-26

### Added

- **`genQlty.js --refresh`**: 既存の `.qlty/qlty.toml` に、いまの qlty の提案で増えたプラグインだけを足す (減らさない。上乗せと手編集は保持、冪等)。
  提案はその時点でリポにあるファイル種別で決まる (0.1.13 の実走では genQlty が npm install の前に走り lockfile が無く osv-scanner が抜けた)。
  d2-run は ③ の npm install の後と、④ の各 UC の integrate で全ゲートを回す前に回す (増えた plugins の指摘は static に出て、verify / review / as-built の前に直す) (ユーザー方針: 骨格を広げてから導入 + 実装後に提案を追加する段)

### Changed

- d2-run ③: design (packages/ui の取り込み) の後に `npm install` をもう一度 (workspace が増え lockfile を更新する。0.1.13 の実走で必要だった)

## [0.1.13] - 2026-09-26

0.1.10 フル再実走の課題 (`samples/distillery2/findings-0.1.10.md`) のうち、ゲートを止める 7 件と小さな修正 5 件。

### Fixed

- **基盤③**
  - genSkeleton: tsconfig の配列を biome の整形 (短い配列は 1 行) と同じ形で書く (③-1)。空の `src/index.ts` (`export {};`) を置き、
    `types: ["node"]` と `@types/node` を入れる (③-2)
  - d2-run ③ の順序を「骨格 → npm install → 契約の骨格 → 契約込みで genConfig / genCi を再生成 → design → 契約テスト」にする (③-3 / ③-5)
- **縦切り④**
  - runGates: contract ゲートは契約の提供側ティアだけに回す (消費側はテスト 0 件で vitest が exit 1 になっていた。④-1)
  - 生成する .ts (契約テスト・codegen・DB 契約テスト) の先頭に `biome-ignore-all format / lint` を置き、biome の整形・lint を丸ごと抑止する
    (埋め込み JSON を biome が展開して format_check が落ちた。④-2)。ルートの biome.json も生成物ディレクトリを `!!` で外す
  - genSkeleton: 単体 (`vitest.config.ts` = src/) と契約テスト (`vitest.contract.config.ts` = test/contract/) の設定を分ける (④-5)。
    `--migrate` が旧 `test:contract` を差し替える
  - scaffold.md: dry-run は `-p dryrun` プロファイルで (④-4)
  - prTrailers: `Basis-*` は base branch との merge-base から遡る (squash で消える branch 上の commit を指していた。④-6)。
    `--base <ref>` で起点指定、UC branch で変えた上流は `Basis-Changed` に出す。`--co-author` で Co-Authored-By を付ける (④-7)
  - d2-contract: 課題ドラフトは `issues/<ts>_<slug>.md` + front matter (`kind: contract`, `title`) (④-11)
  - models_resolved はモデル ID だけ。Verifier は報告 1 行目に `model: <ID>` を書き、d2-run が記録し直す。extractAsBuilt は注記が混ざっても最初の語だけ使う (④-12)
  - genSkeleton --migrate: .gitignore の管理ブロック更新が `.distillery/logs/` を取りこぼして毎回書き換わっていたのを直す
- **Codex レビュー (3 ラウンド、指摘 13 件) で直したもの**
  - 提供側ティアに仮の `src/test-app.ts` (`createTestApp(): never`) を置く (契約テストと api ドライバの import 先。③ の static チェックポイントで typecheck が通る)
  - runGates: 提供側が 1 つも無い config では contract ゲートを pass (検査対象なし)。provider の無い / tiers に無い契約エントリと空の `--tiers` は設定エラー
  - genCi の contract job も提供側だけ
  - prTrailers: `Basis-Changed` は index と base の差 (squash 手順の reset --soft の後でも出る)、`--base` の解決失敗はエラー、`Basis-Base` trailer (--strict で必須)。配送手順は `--base <base_head>` を渡す
  - `--migrate` が旧 vitest.config.ts / tsconfig / root の @types/node / biome.json の files.includes も移行する (手編集は据え置いて報告)

## [0.1.12] - 2026-09-25

### Changed

- **qlty のプラグイン選定を qlty 自身の提案優先にする** (ユーザー指摘: 固定リストではなく qlty の suggest を優先したい)
  - 新規 `genQlty.js` (F5 の最後): `qlty init --yes --dry-run` の出力を土台に distillery2 の上乗せ (biome 版固定・生成物の除外・
    `**/db/**` `**/config/**` は除外しない・lockfile 非除外・`features/**` を test・radarlint-* を low)。同じ入力に 2 回当てても同じ結果
  - qlty init は git 追跡済みファイルしか見ない (実測: 未追跡だと trufflehog しか提案されない) ので、未追跡ファイルを `git add -N` で
    一時的に index に載せて提案を取り、保存しておいた index ファイルをそのまま書き戻す (利用者の staged 変更を壊さない)。
    qlty CLI が無い / git 外 / dry-run や add -N が失敗なら固定リストにフォールバック (`--fallback` で強制)
  - `genSkeleton.js` は `.qlty/qlty.toml` を書かない (biome.json の $schema の版決めは共有: `existingBiomeVersion`)
  - 実測 (0.1.10 実走リポのコピー): 提案 9 plugins (actionlint / bandit / biome / osv-scanner / radarlint-python / ripgrep / ruff / trufflehog / zizmor)、
    上乗せ後のゲートで biome の指摘 0 件 (版固定前は 65 件)

## [0.1.11] - 2026-09-25

### Added

- **qlty を基盤に入れる** (ユーザー指摘: v1 同様 fmt / lint / test / SAST は qlty で。pkm の idea-implement のナレッジを移植)
  - `genSkeleton.js` が `.qlty/qlty.toml` を生成 (plugins: biome / radarlint-js / actionlint / zizmor / trufflehog / osv-scanner。
    生成物・vendored は `exclude_patterns`、コードスメルは `[[triage]]` で low)
  - `.distillery/config.yaml` に `commands.quality` (`qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium`)。
    `runGates.js` の static ゲートがリポ全体で 1 回回す (config に無ければ skipped)。`genCi.js` は `qltysh/qlty-action/install` (SHA ピン) の後に同じコマンド
  - 規則を `docs/rules/common.md` と test-infra.md に焼き込む: `qlty check --fix` は使わない、整形は `qlty fmt --all`、無視は `[[ignore]]` / `[[triage]]`

### Changed

- `genCi.js`: zizmor の指摘に従い `permissions: contents: read` と checkout の `persist-credentials: false` を付ける
- 生成物・テンプレートが biome を通るように修正: `genContractTests.js` / `genRdbDdl.js` の補間の無いテンプレートリテラル、
  hooks.ts の非 null アサーション、world.ts の不要なコンストラクタ、tracer.ts の文字列連結と optional chain
- 既存リポ (package.json あり) では qlty の biome プラグインの版を lockfile / package.json の版に合わせる (Codex 指摘: 新規既定の 2.2.5 と食い違う)
- vitest を `^4.1.11` に (それ未満は CVE-2026-84373 (@vitest/mocker) が未修正で osv-scanner が止める)

## [0.1.10] - 2026-09-25

### Added

- **どのモデルで実行したかを残す** (ユーザー要望)。d2-run は run を開いた直後に `models_resolved` イベント
  (`{session, implementer, verifier}` の解決済みモデル名) を記録し、as-built の付録「生成情報」に
  「モデル: 実装 … / 検証 … / オーケストレータ …」を転記する。イベントが無い旧 run は config の設定値を
  「実行時の解決名は未記録」と明示して出す。セッション単位のモデルは `tokenReport.js` が transcript から集計する

## [0.1.9] - 2026-09-25

### Changed

- `docs/adr/architecture.md` のシステムコンテキスト図とコンテナ図を Mermaid の `graph` で描く (ユーザー指摘: C4Context / C4Container 記法はレンダラで崩れて読みづらい)。
  アクターは丸端の箱 (社外は「(社外)」を添える)、システムは subgraph、ティアは箱 (kind / lang と役割)、データストアは円筒、
  契約は consumer → provider のラベル付き辺。色は classDef (actor / system / tier / store / external)。内容と向きは変えない
- サンプルの `architecture.md` を再生成

## [0.1.8] - 2026-09-25

### Changed

- 辿りやすさの指摘 4 件 (ユーザー)
  - `docs/README.md` の「② 決定」: `adr/architecture.md` (C4 図) が無ければ「C4 図: 未生成 (d2-decide の genArchitectureDoc.js で生成)」と明示する (決めることに挙げた文書はリンクか未生成かを必ず書く)
  - `docs/rules/index.md`: 「ファイル | 対象」表を実在する (生成する) ファイルへのリンクにする (雛形の `tier-<kind>.md` ではなく `tier-backend.md` など)。`genRules.js` が `<!-- rules:files -->` を置き換える
  - as-built のデータフロー図の辺ラベルを `Read` / `Write` / `Read/Write` / `Publish` にする (旧: 読 / 書 / 読/書 / 発行)
  - `docs/as-built/_system/index.md`: 見出しを「実装の記録 (UC ごと)」にし、UC 名そのものをリンクにする (slug 列と「index」リンクをやめる)
- サンプル: `docs/adr/architecture.md` (C4 図) を 0.1.3 の `genArchitectureDoc.js` で生成、rules / as-built / README を再生成

## [0.1.7] - 2026-09-25

### Added

- **`docs/README.md` の生成** `scripts/genDocsReadme.js` (ユーザー要望: どこに何があるか覚えないと仕様を辿れない)。
  読者の問い 3 つ (どこに何があるか / この UC は上流のどれから来てどこまでできたか / 決めたことは何か) に、
  段階の表・UC 一覧 (業務 → UC の 1 行に 要求 → シナリオ → 契約 → 画面 → as-built) ・ADR / 非機能 / ルール / 契約 / 横断 で答える。
  既存の正本 (use-cases.yaml、requirements.yaml、features の @uc タグ、uc-index.yaml、screens.yaml、traceability-index、ADR の front matter) から
  決定論生成。d2-run が各段階の commit 前に実行する
  - 書くのは `<!-- distillery2:begin/end -->` の管理ブロックだけ。人が書いた部分は触らない。印の無い既存 README には末尾に足す
  - docs/ 直下の知らないディレクトリ・ファイルは「distillery2 以外の文書」に名前と入口だけ列挙 (消さない・要約しない)。
    知っているディレクトリの中で参照しなかった md も列挙
  - 実在するものだけ載せ、ブロック内のリンク切れは exit 1。`--check` で生成結果との一致 (ドリフト) を検査
- as-built の「入口」に上流へのリンク (要求 / シナリオ / 契約 slice) を追加。下流から上流へも辿れる

## [0.1.6] - 2026-09-25

### Changed

- **as-built の長い文をなくす** (ユーザー指摘: 長い文章の認知負荷が高い。テクニカルライティング、リストや表で伝える)
  - AssumptionRecord と findings に `title` (30 字以内・1 行) を必須にし、`validateAssumptions.js` が字数を検査する。
    as-built の「決めたこと」の表と「Verifier の指摘」の箇条書きには title だけを載せ、全文 (`assumption` / `claim`) は折りたたみに置く。
    `schema_version: "2.1"` で title 必須、`"2.0"` (0.1.5 以前の記録) は title 任意 (as-built は全文で代用)
  - 要約ブロック 3 つ (概要 / 整合性 / 課題) は**表で書く**ことに固定 (列と行を asbuilt-format.md に規定)。
    `checkAsBuilt.js` を追加し、空 / 表なし / セル 40 字超 (見出し行も) / 表の外の文 (長さを問わず) / 見出し を機械で検査する (d2-asbuilt の完了条件、d2-run の asbuilt 段階のゲート)
  - 抽出側: 受入基準は Given / When / Then を 3 行に分ける、「計装の範囲」はティアごとに 1 行。再抽出時に引き継いだ要約が
    書式違反なら標準出力で知らせる (旧形式の文章は d2-asbuilt が表に書き直す)
  - issues の `title` は 40 字以内 (課題の表に載る)
- サンプル: 前提 20 件・findings 22 件に title を追記 (hash 対象外なので sha256 は不変)、要約 3 ブロックを表に書き直して再抽出

## [0.1.5] - 2026-09-24

### Changed

- **as-built を読者の問いの順に組み替え** (ユーザー指摘: 認知負荷が高い)。`index.md` は 概要 (要約) → 結果 → 入口 → どう動くか →
  何を守るか (要約) → 決めたこと → 課題 (抽出 + 要約) → 証跡 → 付録。メタ情報・変更ファイルの全列挙・シナリオ表は
  付録の `<details>` へ、内部 ID (`spec_absent` / `auto_confirmed` / category / issue kind) は日本語へ、sha は 7 桁へ、
  シナリオ名の `slug#` は外す。前提は処遇 (人が承認 / 自動承認 / 却下) でグループ化し、Verifier の判定を「検証」列に統合
  (5 節のヒント・8 節の表・9 節の指摘の三重化を解消)。`coverage.md` は「証跡」に統合して廃止。要約ブロックは
  名前付き (`<!-- 要約:begin 概要|整合性|課題 -->`) にし、旧形式の名前無しブロックは順序で引き継ぐ
- **シーケンス図を e2e の入れ子で描く**: tracer v2 (`seq` / `parent` / `ts_end`) と `traceTree.js` で
  画面 → API → ユースケース → リポジトリ → DB の呼び出しの木を復元し、要求受信を DB クエリより前に描く
  (旧: 応答完了時に記録していたため順序が逆だった)。参加者は読める名前 (アクターは use-cases.yaml の actors、
  部品は component 名)、ティアが複数あれば `box` で囲む、連続する SELECT は 1 本にまとめる。index.md には正常系 1 本と
  分岐表だけを載せ、全シナリオは sequence.md
- **計装を部品ごとのティア・レイヤに**: `traced(name, obj, {tier, layer})` / `tracedFn` / `tracePg` / `tracePublisher` /
  `tracedFetch` が placement を受け、同一プロセスで複数ティアを動かす in-process 実行に対応。`expressScenarioMiddleware` は
  `x-scenario-span` ヘッダで HTTP 越しの親子を運ぶ。api ドライバに `asFetch(placement)` を追加し、step が frontend の
  画面ロジックを経由して backend を叩けるようにした (integrate.md: 入口は UC の最前のティアから、レイヤ境界は全部 `traced()` で包む)
- **計装の範囲を検出**: UC の `tiers` のうちトレースに現れないティアを「計装なし」として結果の表・標準出力・
  traceability-index の `instrumentation_gaps` に出す。d2-run の asbuilt 行はこれを integrate の結線漏れとして扱う

### Added

- **データフロー図** `renderDataFlow.js`: UC の全シナリオを合算した flowchart (アクター → ティアごとの部品 → テーブル / メッセージ。
  読み = 点線、書き = 太線) を index.md の「どう動くか」に、UC × テーブルの読み書き表と UC → テーブルの図を
  `_system/data-flow.md` に出す (traceability-index に `tables_rw`)
- tracer の実行テスト (`tracerSpans.test.js`: transpile して span の親子・開始順・ヘッダ伝播・エラー記録を実測)

## [0.1.4] - 2026-09-24

### Changed

- 実行記録 (headless 実行のプロンプト・起動スクリプト・完了報告ログ) の置き場を `.distillery/logs/` と定め、
  生成する `.gitignore` の管理ブロックで git 管理外にする。リポ直下に独自ディレクトリを作らない (run-state.md)

## [0.1.3] - 2026-09-24

### Added

- **C4 図 (決めたもの)**: `genArchitectureDoc.js` を追加。accepted な ADR (ティア構成 ADR の `tiers[]` /
  `datastore_owner` / 任意の `contexts[]`)・`contracts/contracts.json`・RDRA (`アクター.tsv` / `外部システム.tsv`)
  から `docs/adr/architecture.md` を決定論的に生成する。システムコンテキスト図 (Mermaid `C4Context`)・コンテナ図
  (`C4Container`、契約を consumer→provider のラベル付き辺 (C4 の uses は利用側→提供側) にし datastore_owner を明示)・コンテキストマップ
  (flowchart。`contexts[]` があるときだけ) を描く。d2-decide 手順 3 で `genAdrIndex` の前に走らせ、`index.md` から
  `architecture.md` へリンクする。決定領域に「コンテキストの境界」(任意の 9 番目) を追加。
- **C4 図 (実態)**: as-built 段階で `depcruise --output-type json` を撮り、`extractAsBuilt.js` の `dependency-graph.md`
  を「実態 (dependency-cruiser)」として描く。JSON が無いときは `.distillery/config.yaml` のティア・契約から
  「決定からの図」(契約の consumer→provider) を描き、実態か決定かを本文に明記する (ファイルを空にしない)。
- **ブランド方針**: ADR の `ui.brand` (`name` / `colors` / `typography` / `tone` / `source` / `confidence`) を追加。
  d2-decide は `brand` スキルがあれば走らせて (`source: brand skill`)、無ければ RDRA から推論 (`source: inferred`・
  `confidence: low`) して埋める。d2-design のトークンは `ui.brand` を起点にする (再推論しない)。`_review-summary.md`
  にブランドの由来を載せる。
- **アセット生成の復活**: `references/design/design-assets.md` を追加 (ロゴ SVG / ファビコン / アイコンセットの方針)。
  d2-design 手順 3.5 で `docs/design/storybook-app/src/assets/` に書き、F6 の `importUi.js` が `packages/ui/assets/`
  に取り込む (`src/` を丸ごとコピーするため設定変更不要)。
- **目視の証跡**: `captureStories.js` を追加。Storybook を静的ビルドし、`playwright` が対象リポで解決できれば
  headless chromium で各 Story を撮って `docs/design/screenshots/<StoryId>.png` と `index.md` を書く (exit 0)。
  playwright 無し / ビルド失敗 / Story 0 件 / chromium 起動・撮影失敗は exit 2 (目視未実施) を明示する。
  再撮影時は現行 Story ID に無い古い PNG を除いて証跡を実行履歴に依存させない。d2-design 手順 4 の目視確認で使う。

### Changed

- ADR スキーマ (`schema-adr.json`) に `contexts[]` と `ui.brand` / `ui.rendering` 等の型を追加。
- d2-run / d2-asbuilt の as-built 手順に depcruise JSON の生成を追記。

## [0.1.2] - 2026-09-24

### Changed

- `docs/rules/*.md` の生成構造を改善。ADR 由来のルールを平坦な箇条書きで並べるのをやめ、
  依存の向き (arch_test) は「アーキテストが強制する表」に、それ以外は「ADR 番号 + 題名の見出し」の下にまとめる。
  目次 (index.md) に各ファイルの読み方 (節ごとの読み方) を追記

## [0.1.1] - 2026-09-24

初回サンプル実走 (register-loan) で見つかった不具合の修正。

### Fixed

- **genSkeleton / importUi**: apps/*/package.json の scripts を実コマンド化 (`vitest run` / `tsc --noEmit -p .` / `biome lint .` / `biome format .`)。echo プレースホルダで静的ゲートが偽の pass になる問題を解消。root devDependencies に biome / @redocly/cli / json-schema-ref-parser を追加、frontend ティア時は react 系も追加。各 app に tsconfig.json / vitest.config.ts、root に biome.json を生成。importUi が packages/ui/package.json (@repo/ui) を書き npm workspace で解決可能に。
- **.gitignore**: `reports/` と `traces/` のみ除外し `attempt-*/` は追跡する (run-state.md と整合)。
- **cucumber 設定**: ESM の default export を既定プロファイルそのものにする (`{ default: {...} }` の二重包みを解消)。実装アプリ未生成でも `--dry-run` できる `dryrun` プロファイルを追加。
- **tracer**: sanitizeScenarioId に sha256 8 桁を接尾し、日本語シナリオ名が同一ファイルへ衝突する問題を解消。
- **消費側 API クライアント生成**: genApiClient.js を追加し、OpenAPI から types.ts / client.ts / server.ts を生成する (v1 の openapi-generator codegen の置き換え)。
- **genApiClient の型変換**: JSON Schema → TypeScript の境界ケースを正しく変換する。名前付き・インライン object の `allOf` を交差型 (`A & B & { ... }`) として保持し、既知プロパティと衝突する `additionalProperties` は index signature ではなく `{ ... } & Record<string, T>` にして TS2411 を回避。ハイフン等の識別子にできない path/query パラメータ名は `args["book-id"]` でアクセスし、`args.["book-id"]` の構文エラーを解消。
- **genSkeleton の app tsconfig**: `rootDir` を外し、契約テスト (`test/contract/*.test.ts`) 生成後も `tsc --noEmit -p .` が TS6059 を出さないようにする。frontend ティアがある場合は `jsdom` を root devDependencies へ追加 (frontend の vitest は `environment: 'jsdom'`)。
- **importUi の冪等化**: 既存の `packages/ui/package.json` は管理キー (`name` / `type` / `main`) だけ更新し、手編集した `exports` 等を保持する。`.imported.yaml` に `content_sha256` を持たせ、取り込み内容が同じなら `imported_at` を据え置いて再実行をバイト一致させる。
- **as-built**: 前提の処遇を tier + id で引き、別ティアの同 id が上書きする問題を解消。
- **prTrailers**: url が無い還流を `Feedback: rule:null` として出さない。
- **config**: verifier 既定を有効な model 別名 `opus` にする (`claude-opus-5` は model パラメータとして無効)。
- **d2-run ドキュメント**: サブエージェント報告の捏造禁止、clean-tree 判定の範囲、implementer/verifier のモデル解決を明記。
- **決定候補 / d2-design**: 単一 frontend を既定にし、d2-design が ADR の `ui:` ヒント (framework / SPA vs SSR) に従うようにする。

### 移行手順 (0.1.0 → 0.1.1)

0.1.0 で生成済みのプロジェクトは、リポジトリのルートで移行コマンドを 1 回実行する。

```bash
node <plugin>/skills/d2-foundation/scripts/genSkeleton.js --adr docs/adr --migrate
```

`--migrate` は次を行う。既存ファイルは書き換え対象を限定し、手編集は保持する。

- **不足ファイルの生成**: 0.1.0 に無かった各 app の `tsconfig.json` / `vitest.config.ts` と root の `biome.json` を新規作成する (既存は上書きしない)。
- **`.gitignore` の管理ブロック更新**: `# distillery2 実行状態` から始まる管理ブロックを最新化し、`.distillery/runs/*/attempt-*/` の除外を外す (attempt は成果物として追跡する)。
- **app package.json の実コマンド化**: `apps/*/package.json` の scripts が 0.1.0 の echo プレースホルダと完全一致する場合だけ、実コマンド (`vitest run` / `tsc --noEmit -p .` / `biome lint .` / `biome format .`) へ差し替える。手編集済みの script は触らない。
- **変更の報告**: 変更したファイルと内容を標準出力へ列挙する。

移行後は `npm install` で追加依存 (frontend では `jsdom`) を取得する。

## [0.1.0] - 2026-09-23

初版。distillery + distillery-impl の再設計。UC 1 つの縦切りが通る範囲を対象にする。

### Added

- 共有ライブラリ `scripts/lib/` (yaml / canonicalJson / schemaValidate / basis / gherkin / resolveDep / runState)
- `scripts/runGates.js` (5 ゲートを安い順に実行)、`scripts/prTrailers.js`、`scripts/tokenReport.js`
- `d2-run`: オーケストレータ (段階の振り分け、派遣テンプレート、実行状態、git 配送、還流の分類)
- `d2-requirements`: v1 dist-requirements を移植。events/latest を廃止し `docs/requirements/` に直接書く。`use-cases.yaml` を新設
- `d2-decide`: v1 dist-quality-attributes を移植。ADR (機械可読 `rules[]`、`tiers[]`) と決定候補カタログを新設。設計 yaml は書かない
- `d2-foundation`: rules 生成、依存方向のアーキテスト、テスト基盤 (計装 tracer、pglite、Cucumber support)、config、CI、骨格、Storybook 取り込み
- `d2-design`: v1 dist-design-system を移植。`screens.yaml` に集約
- `d2-contract`: v1 dist-spec の契約部分を移植。`uc-index.yaml`、契約テストと DB migration の生成、examples 必須
- `d2-implement`: scenario / scaffold / tier / integrate の 4 mode。AssumptionRecord と検証器を v1 から移植
- `d2-verify`: 2 観点 (UC の意図、前提の整合) に縮小。テストを再実行しない
- `d2-asbuilt`: 実装からの文書抽出 (抽出 / 要約の分離、追跡表、シーケンス図)
- `agents/d2-verifier.md`

### 未対応 (今後の版で)

harvest、リリース後の 3 入口、ドリフト検知、`@browser` の既定 on、プロセスをまたぐトレース、KVS 契約
