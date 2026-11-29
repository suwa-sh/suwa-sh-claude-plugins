## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | 実装との縦の整合 | CONCERN | 指摘 5, 6 | 5段のゲートはすべて pass。UC記録では、シナリオ定義14本と実行18件の違い、API契約テストのキャッシュ利用が読み取れない。 |
| P2 | 要求との整合 | FAIL | 指摘 1, 2, 3, 4 | 「未決の課題なし」とあるが、予約結果の誤表示、未割当の受入基準、再送と同名候補の扱いは、上流で対応待ちになっている。 |
| P3 | システム全体との横の整合 | CONCERN | 指摘 7 | API 3操作、受入基準8件、変更ファイル124件はUC記録と横断記録で一致する。依存図ではGo側の収録範囲と検査結果を確認できない。 |

## (2) 指摘

### 指摘 1

- **perspective**: P2
- **対象**: [UC記録「課題」136行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:136)
- **severity**: high
- **claim**: 予約の応答を受け取れなかった場合に、画面が「予約できませんでした」と表示する既知の課題が落ちている。入力誤りの `400` にも、同じ内容で再送するよう案内する。
- **evidence**: 基盤への引継ぎは両方の表示を `status: open` としている。最終の反証記録も、既存課題の前提を維持するとしている。現在の共通部品は両方に同じ見出しと再送案内を返す。[上流課題](<repo>/.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md:9)・[最終の反証記録](<repo>/.distillery/runs/reserve-equipment/handoff/refute-implementation-web-20261126T052002Z.yaml:6)・[表示文言](<repo>/packages/ui/components/domain/reservationMessages.ts:40)
- **why_raised**: DBへの記録後に応答だけが失われると、社員が不成立と受け取り、別の備品を予約して両方の予約が残りうる。今回のシステムには取消操作がない。入力誤りでは、案内どおり再送しても同じ `400` が続く。[ADR 0005](<repo>/docs/adr/0005-immutable-reservations.md:24)
- **suggested_fix**: 「基盤で対応待ち」として既存課題をリンクし、通信失敗時は同一内容の再送で結果を確認できること、入力誤り時は値の修正が必要なことを記載する。

### 指摘 2

- **perspective**: P2
- **対象**: [UC記録「結果」26行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:26)
- **severity**: high
- **claim**: 「受入基準 8 / 8」の分母は `SPEC-001-01` に割り当てた8件に限られる。予約画面に関係する別の受入基準4件がどのUCにも割り当てられていないことを、結果にも課題にも記載していない。
- **evidence**: シナリオ段は、画面で成立した予約を通知APIで取得する `SPEC-003-02` の第3基準、事前登録済みの候補を選ぶ `003-04`、ログインなしで予約する `003-05`、社員30人・備品50点から選ぶ `003-07` を明記している。UCの `spec_ids` は `SPEC-001-01` のみである。[シナリオ段の引継ぎ](<repo>/.distillery/runs/reserve-equipment/handoff/scenario-20261126T013439Z.yaml:5)・[UCへの割当](<repo>/docs/requirements/use-cases.yaml:9)
- **why_raised**: 受入担当者が「8 / 8」「未決なし」で引継ぎを完了すると、とくに画面で作った予約を通知APIから取得する試験は、次のUCでも担当が決まらないまま残る。
- **suggested_fix**: 「`SPEC-001-01` は8件中8件」と明記し、未割当4件のIDと引継ぎ先を課題欄に残す。

### 指摘 3

- **perspective**: P2
- **対象**: [UC記録「何を守るか」59行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:59)
- **severity**: medium
- **claim**: 同一内容の再送に `201` を返す動作は正しく記載されているが、要求の重複禁止にこの例外を反映する課題が残っていることを示していない。
- **evidence**: RDRAの条件は、同じ備品で期間が重なる予約を断ると定める。ADR 0014は、同じ社員・備品・両日付なら既存予約を返すと決め、要求の受入基準に例外がないことも明記している。シナリオ段はそれを理由に再送例を保留した。[RDRAの条件](<repo>/docs/requirements/rdra/条件.tsv:2)・[ADR 0014](<repo>/docs/adr/0014-idempotency-and-retry.md:62)・[保留の記録](<repo>/.distillery/runs/reserve-equipment/handoff/scenario-20261126T013439Z.yaml:28)
- **why_raised**: 応答喪失後の再送を受入担当者が要求から判定すると、重複として断る場合と、成立済みとして返す場合で期待結果が逆になる。
- **suggested_fix**: 現行の期待結果「同一内容なら `201`、予約件数は増えない」と、要求・受入基準への反映待ちを併記する。

### 指摘 4

- **perspective**: P2
- **対象**: [UC記録「名前が重なる社員と備品」121行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:121)
- **severity**: medium
- **claim**: 同名候補にIDを添える現在の表示だけが記録され、社員が実物や本人と照合できる識別項目を要求で決める課題が抜けている。
- **evidence**: 要求への引継ぎは、社員番号・管理番号を持たせるかを未決とし、現時点では内部IDを添えると記録している。この上流課題は `open` のままである。[同名候補の上流課題](<repo>/.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_same-name-identifier.md:13)
- **why_raised**: 同姓同名の社員や同種・同名の備品がある場合、選択肢には異なるIDが出る。利用者の手元にそのIDとの対応がなければ、どちらを予約すべきか判断できない。
- **suggested_fix**: 現在のID表示は維持し、業務で使う識別項目の決定待ちを課題欄にリンクする。

### 指摘 5

- **perspective**: P1
- **対象**: [UC記録「結果」27行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:27)・[「シナリオの実行結果」304行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:304)
- **severity**: medium
- **claim**: 「14本中14本 pass」はシナリオ名でまとめた件数である。UCゲートで実際に実行して成功した件数は18件で、付録にも境界値の例ごとの結果が残っていない。
- **evidence**: 最終ゲートは `18 scenarios (18 passed)`、`177 steps (177 passed)`。期間が重なる `Scenario Outline` は4例、重ならないものは2例あり、付録では各1行に集約されている。受入8件のうちブラウザ実行は6件である。[ゲート実績](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:261)・[重なる4例](<repo>/features/uc/reserve-equipment.feature:83)・[重ならない2例](<repo>/features/uc/reserve-equipment.feature:103)
- **why_raised**: 予約期間の境界条件を再確認する担当者は、付録から個々の例の成否を照合できず、ゲートとの4件差が実行漏れか集約による差か判断できない。
- **suggested_fix**: 「定義14本、Examples展開後18件、18件すべてpass」と記載し、付録から例単位の実行記録を参照できるようにする。

### 指摘 6

- **perspective**: P1
- **対象**: [UC記録「証跡」153行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:153)
- **severity**: medium
- **claim**: APIの単体 `92/92` と契約 `22/22` はゲートの集計値と一致するが、最終ゲートで前回の成功結果を再利用したことが証跡から抜けている。契約テストについては、既知の持越し事項でもある。
- **evidence**: 最終ゲートはAPI単体の各テスト対象パッケージを `(cached)`、契約テストを `contracttest (cached)` と記録した。契約の変更だけでは再実行されない件について、人は「次の機能の入口でまとめて直す」と回答している。[単体ゲート](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:139)・[契約ゲート](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:195)・[人の決定](<repo>/.distillery/runs/reserve-equipment/decisions.jsonl:65)
- **why_raised**: 契約だけを変更した際、引継ぎ担当者が `22/22` を今回の契約とDBを再照合した証跡として使うと、古い成功結果で変更を承認しうる。
- **suggested_fix**: pass件数に「最終ゲートはキャッシュ利用」と付記し、契約テストの対応時期を既存課題にリンクする。

### 指摘 7

- **perspective**: P3
- **対象**: [システム依存図「実態」5行](<repo>/docs/as-built/_system/dependency-graph.md:5)
- **severity**: medium
- **claim**: UC記録とAPIインベントリが示すGo APIについて、システム依存図にはGoのimport依存も、別途実施した検査への参照もない。図の説明からは、どこまでを抽出したか判別できない。
- **evidence**: インベントリは3操作の提供元を `api` とし、実装の `app` は `handler`・`store`・`usecase` をimportする。依存図には `apps/api` が登場しない。ADRはWeb用とGo用の検査を分けており、最終ゲートにはGoの「4件の決まりで、8個のパッケージに違反なし」が残っている。[APIインベントリ](<repo>/docs/as-built/_system/api-inventory.md:8)・[Goのimport](<repo>/apps/api/internal/app/app.go:10)・[ADR 0003](<repo>/docs/adr/0003-layers.md:61)・[検査結果](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:98)
- **why_raised**: 予約処理の変更前にシステム依存図を開いた保守担当者は、Go側を検査したか、どの記録を見ればよいか判断できない。構成を定めたADRも、実装の実態を確認する先としてこの図を案内している。[構成図の案内](<repo>/docs/adr/architecture.md:7)
- **suggested_fix**: 図に「Web側の静的import依存」と明記し、同じページからGoの `archcheck` の対象と結果を参照できるようにする。

## (3) below-threshold

- P1 low 再送時に省略するのはusecaseの業務ログで、HTTP要求の開始・終了ログは再送時も出る。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:131)・[共通ハンドラ](<repo>/apps/api/internal/handler/request.go:53)
- P1 low テストDBのIPv4接続条件は、前提全文の `127.0.0.1` より広い `127.0.0.0/8`。DB名とデータディレクトリの照合も行っている。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:78)・[接続判定](<repo>/apps/api/contracttest/support.go:156)
- P1 low 検証役が追加した未申告の判断2件は承認イベントで両方とも `auto_confirmed` だが、UC記録の該当表には処遇がない。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:127)・[承認イベント](<repo>/.distillery/runs/reserve-equipment/events.jsonl:31)
- P2 low 過去日予約の証跡には要求の固定日付だけが載り、実行では前日・翌日に置き換えたことが読み取れない。シナリオ自体は決定どおりである。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:165)・[実行シナリオ](<repo>/features/uc/reserve-equipment.feature:63)

Codex session ID: 01a2165c-9c8a-7372-921e-bb99de097ff0
Resume in Codex: codex resume 01a2165c-9c8a-7372-921e-bb99de097ff0
