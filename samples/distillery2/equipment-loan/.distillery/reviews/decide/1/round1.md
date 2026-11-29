## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | 要求との縦の整合 | FAIL | 指摘 1〜4 | 社員30人・備品50点に対する2ティア構成と認証なしの方針は要望に合う。受入基準20件と決定を照合すると、一覧の再取得、重複申込み、過去日の検証、障害時の復旧で食い違いがある。 |
| P2 | ADR どうしの横の整合 | FAIL | 指摘 5〜8 | ADR 14件の本文と rules を照合した。特にテスト用のビルドコマンドは、別の ADR が定める API の起動パッケージをビルドできない。 |
| P3 | 決めずに残した点 | CONCERN | 指摘 9〜11 | 再送・ブラウザ・暗号化などは問いとして返されている。切替時の既存予約、通知に必要な稼働時間、復旧時間と災害対策には確認が残る。 |

`contracts/`、`features/`、`docs/foundation/conventions.md` はこの時点のリポジトリに存在しないため、照合には要望原文、要求・RDRA、決定記録、引き継ぎの質問と回答を使用した。

## (2) 指摘

### 指摘 1

- **perspective**: P1
- **対象**: [ADR 0014:25](<repo>/docs/adr/0014-idempotency-and-retry.md:25)、[SPEC-003-02 の受入基準:93](<repo>/docs/requirements/requirements.yaml:93)
- **severity**: high
- **claim**: 同じ日付の一覧を「何度呼んでも結果は変わらない」とする rule は、画面で成立した予約を次の照会に反映する受入基準と両立しない。
- **evidence**: SPEC-002-01 は対象日が開始日の予約がなければ空一覧を返す。SPEC-003-02 は、画面で予約した後に同じ開始日で照会すると、その予約が一覧に含まれることを求める。同じ日付でも、予約の成立を挟めば期待する結果は空から1件に変わる。[SPEC-002-01:60](<repo>/docs/requirements/requirements.yaml:60)
- **why_raised**: 通知側が朝に空一覧を取得し、その後の予約成立時に再照会した場合、結果の不変性を保証すると当日の予約が通知から漏れる。
- **suggested_fix**: 「取得は予約データを変更せず、再試行できる。各回の応答には、その照会時点で成立済みの予約を含める」と書く。

### 指摘 2

- **perspective**: P1
- **対象**: [ADR 0014:13](<repo>/docs/adr/0014-idempotency-and-retry.md:13)、[RDRA の重なり判定:2](<repo>/docs/requirements/rdra/条件.tsv:2)
- **severity**: medium
- **claim**: 同じ社員・備品・期間の申込みに対して、要求は重複の表示を、ADR は成功の表示を導く。差が出るのは保存件数ではなく、社員に返す結果である。
- **evidence**: RDRA は登録済み予約と重なれば拒否して画面に理由を表示すると定める。ADR は4項目の一致だけで成立済み予約を `201` で返す。再送を成功にする回答は決定記録にあり、受入基準への反映待ちも記録されている。[決定記録:25](<repo>/.distillery/decisions.jsonl:25)・[確認材料:98](<repo>/docs/adr/_review-summary.md:98)
- **why_raised**: 同じ内容をもう一度送った社員に対し、要求を使う受入担当は重複表示を、ADR を使う実装担当は成功表示を期待する。どちらも DB の件数は1件のため、件数の検査だけでは差を発見できない。
- **suggested_fix**: 記録済みの回答を重なり判定の例外に反映し、「同じ4項目なら元の予約を返して1件のまま」「別の社員なら重複として拒否」の受入例を対にする。

### 指摘 3

- **perspective**: P1
- **対象**: [ADR 0006:40](<repo>/docs/adr/0006-testing-strategy.md:40)、[SPEC-001-01 の受入基準:22](<repo>/docs/requirements/requirements.yaml:22)
- **severity**: medium
- **claim**: 過去日予約の受入で「今日は 2026-12-02」を説明だけとして扱うと、実行日によっては過去日を一度も試さずに合格する。
- **evidence**: 受入基準は今日を12月2日、申込みの開始日を12月1日と指定する。上流では「実行日によらず確かめる」ためにこの Given を追加した。ADR は時計を固定する仕組みを作らないと定める。[上流の変更理由:16](<repo>/.distillery/handoff/refute-requirements-20261125T230519Z.yaml:16)
- **why_raised**: 12月1日以前にこのシナリオを実行すると、過去の開始日を誤って拒否する画面や API でも合格しうる。
- **suggested_fix**: テスト環境で基準日を固定するか、要求側と合意して「実行日の前日」を送る受入例に変える。いずれも、送った開始日が基準日より前であることを検査する。

### 指摘 4

- **perspective**: P1
- **対象**: [NFR C.1.2.1:411](<repo>/docs/nfr/nfr-grade.yaml:411)、[ADR 0004:84](<repo>/docs/adr/0004-datastore-and-migrations.md:84)
- **severity**: high
- **claim**: 記載された週次フルバックアップだけでは、決定済みの「前日まで復旧」を満たせない。
- **evidence**: A.4.1.1 と ADR 0004 は前日のバックアップまでの復旧を定める。引き継ぎでも日に1回の取得を前提にこの案が選ばれた。バックアップ方式 C.1.2.1 に記載があるのは週次フルだけである。[NFR A.4.1.1:170](<repo>/docs/nfr/nfr-grade.yaml:170)・[引き継ぎ:39](<repo>/.distillery/handoff/decide-20261125T231409Z.yaml:39)
- **why_raised**: 日曜のバックアップ後に金曜に障害が起きると、記載された方式で戻せるのは日曜時点までになる。月曜から木曜に成立した予約も消え、復旧後に同じ備品・期間を再び予約できてしまう。
- **suggested_fix**: 日次バックアップ、または週次フルと日次差分の組み合わせなど、前日分まで復元できる方式を C.1.2.1 に明記する。

### 指摘 5

- **perspective**: P2
- **対象**: [ADR 0006:36](<repo>/docs/adr/0006-testing-strategy.md:36)、[ADR 0002:14](<repo>/docs/adr/0002-languages-and-frameworks.md:14)
- **severity**: high
- **claim**: シナリオ開始時の `go -C apps/api build` は、ADR 0002 が定める API の実行ファイルを生成しない。
- **evidence**: API の `main.go` の置き場は `apps/api/cmd/api/` である。Go の `-C apps/api` は作業ディレクトリを `apps/api` に変更し、パッケージ指定を省いた `go build` はそのディレクトリを対象にする。`cmd/api` は対象に含まれない。
- **why_raised**: 両 ADR の指定どおりに基盤を作ると、`BeforeAll` で API を用意できず、予約画面と通知 API の受入シナリオがともに開始できない。
- **suggested_fix**: `go -C apps/api build -o <テスト用の出力先> ./cmd/api` のように起動パッケージと出力先を指定し、hook がそのファイルを起動するようそろえる。

### 指摘 6

- **perspective**: P2
- **対象**: [ADR 0008:20](<repo>/docs/adr/0008-no-authentication.md:20)、[ADR 0014:49](<repo>/docs/adr/0014-idempotency-and-retry.md:49)
- **severity**: medium
- **claim**: 認可を設けない決定を「社員や備品で応答を出し分けない」と書いたため、業務上必要な応答の違いまで禁止する rule になっている。
- **evidence**: ADR 0014 は同じ備品・期間でも、指定社員が既存予約と同じなら成功、別の社員なら重複として拒否すると定める。ADR 0004 も備品 ID が同じ場合に限って期間の重なりを禁止する。[ADR 0004:28](<repo>/docs/adr/0004-datastore-and-migrations.md:28)
- **why_raised**: 同じ日程でプロジェクターを予約すると競合し、空いているカメラなら成功するのが正しい。認証担当と予約担当がそれぞれの rule を文字どおりに適用すると、この正常な応答差がレビューで違反になる。
- **suggested_fix**: 「呼出者の身元・権限による利用制限や一覧の絞り込みを行わない」とし、予約対象の社員・備品を使う業務判定を許容する。

### 指摘 7

- **perspective**: P2
- **対象**: [ADR 0011:19](<repo>/docs/adr/0011-error-handling.md:19)、[ADR 0014:17](<repo>/docs/adr/0014-idempotency-and-retry.md:17)
- **severity**: medium
- **claim**: 同じ内容の要求が並行したとき、事前の重なり照会で見つかった予約を再送として扱う手順が抜けている。
- **evidence**: 判定順は「同じ内容かを照会」「期間の重なりを事前照会」「DB に記録」である。同じ内容を読み直す rule が指定するのは、記録が DB の排他制約違反になった場合だけである。
- **why_raised**: 2件目が最初の照会を終えた直後に1件目がコミットすると、2件目は事前の重なり照会で既存予約を発見しうる。そこで `409` を返すと DB への記録には進まず、同じ内容には `201` を返す決定を満たせない。
- **suggested_fix**: 事前照会で重なる行を得たときにも4項目を比較し、DB の制約違反後と同じ基準で `201` と `409` を選ぶ。

### 指摘 8

- **perspective**: P2
- **対象**: [ADR 0012:20](<repo>/docs/adr/0012-logging.md:20)、[同 ADR:24](<repo>/docs/adr/0012-logging.md:24)
- **severity**: medium
- **claim**: システムエラーの元の文をログに入れる rule と、DB 接続文字列や氏名をログに出さない rule は、元の文にそれらが含まれる場合に両立しない。
- **evidence**: 前者は `err` に元のエラー文を入れるよう指定し、後者はログ全体について接続文字列・氏名・要求応答の本文全体を禁止している。`err` の編集条件は定めていない。
- **why_raised**: 配備先の接続エラーに接続文字列が含まれる場合、そのまま記録すると、ログの閲覧者に接続情報が渡る。
- **suggested_fix**: `err` に記録できる情報を決め、DB の失敗には操作名・SQLSTATE・trace ID などを使う。元の文を残す場合は、禁止項目を除去した値に限る。

### 指摘 9

- **perspective**: P3
- **対象**: [NFR D.2.1.1:639](<repo>/docs/nfr/nfr-grade.yaml:639)、[確認事項:73](<repo>/docs/adr/_review-summary.md:73)
- **severity**: medium
- **claim**: 共有表から切り替える日に、すでに約束した将来の予約をどう扱うかが確認事項にない。
- **evidence**: 要望原文では共有表に貸出予約を記入している。NFR は「表計算シートからの予約の移行は要求に無い」として一括移行を置き、移行リハーサルも「移行が無いため」としている。確認事項7件に、切替日に残る予約の扱いは含まれていない。[要望原文:3](<repo>/docs/input/要望-20261126.md:3)・[NFR D.5.1.1:709](<repo>/docs/nfr/nfr-grade.yaml:709)
- **why_raised**: 切替後の貸出予定が共有表に1件でも残る場合、新システムはその枠を空きと判定する。すでに予約した社員と新たに予約した社員が、当日に同じ備品を必要とする。
- **suggested_fix**: 「切替日以降の予約が共有表に残るか。残る場合は誰が初期登録するか」を業務担当に返す。手入力で足りるかもこの回答で決められる。

### 指摘 10

- **perspective**: P3
- **対象**: [NFR A.1.1.1:21](<repo>/docs/nfr/nfr-grade.yaml:21)、[確認材料:31](<repo>/docs/adr/_review-summary.md:31)
- **severity**: medium
- **claim**: API の運用時間を9〜17時とする判断に、もう一方の利用者である部署チャット通知の呼出時刻が反映されていない。
- **evidence**: 運用時間の根拠は社員が業務時間に予約することである。外部システムの定義は、通知の仕組みがその日に始まる予約を API で取得すると定め、呼出時刻は指定していない。決定の確認事項にも呼出時刻の問いはない。[外部システムの定義:2](<repo>/docs/requirements/rdra/外部システム.tsv:2)
- **why_raised**: 既存の通知ツールが始業前に当日分を取得する運用なら、その時刻の API 利用は運用時間外となり、社員が当日の通知を受け取れない。
- **suggested_fix**: 通知担当に最初の照会時刻と再試行時間帯を確認し、必要な時間を API の運用時間に含める。

### 指摘 11

- **perspective**: P3
- **対象**: [確認材料:85](<repo>/docs/adr/_review-summary.md:85)、[復旧に関する引き継ぎの問い:36](<repo>/.distillery/handoff/decide-20261125T231409Z.yaml:36)
- **severity**: medium
- **claim**: 「何日前のデータまで戻すか」は回答できるが、「何時間止めてよいか」と「災害時も復旧対象か」は個別に回答できる問いになっていない。
- **evidence**: NFR は災害対策なし、復旧時間1営業日以内の両方を確信度 `low` としている。確認材料では両方を復旧地点の推奨案に併記しているが、引き継ぎの選択肢と記録済みの回答が扱うのは復旧地点だけである。[災害対策:147](<repo>/docs/nfr/nfr-grade.yaml:147)・[復旧時間:178](<repo>/docs/nfr/nfr-grade.yaml:178)・[回答:26](<repo>/.distillery/decisions.jsonl:26)
- **why_raised**: 業務担当が「前日分まで戻ればよいが、貸出開始前に2時間で再開してほしい」と考えていても、現在の回答記録からはその条件を識別できない。
- **suggested_fix**: 許容停止時間と災害時の復旧要否を、復旧地点とは独立に回答できるようにする。

## (3) below-threshold

- P1 low [NFR B.2.2.1:291](<repo>/docs/nfr/nfr-grade.yaml:291) は、対象バッチがないと明記しながら「翌営業日開始まで」という達成期限を付けている。
- P1 low [NFR F.1.2.1:1043](<repo>/docs/nfr/nfr-grade.yaml:1043) は通信プロトコルについて「要求にも手掛かりが無い」とするが、SPEC-003-02 は HTTP を明示している。

Codex session ID: 01a2150d-504e-7511-9be5-6943c7a86971
Resume in Codex: codex resume 01a2150d-504e-7511-9be5-6943c7a86971
