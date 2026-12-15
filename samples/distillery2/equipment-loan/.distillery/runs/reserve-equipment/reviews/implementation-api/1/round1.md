## (1) 観点サマリ表

指定24ファイルを静的に確認し、既存のシナリオ実行記録と照合した。テストの再実行とファイル変更は行っていない。

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | シナリオと契約との縦の整合 | FAIL | 指摘 1 | 同時予約で一方が `500` になり、もう一人に重複を知らせる受入シナリオが実際に失敗している。 |
| P2 | ルールと ADR | FAIL | 指摘 2, 3 | 層の依存方向、認証なし、予約の追記、ログ項目は決定と整合する。契約テストでは、接続先の隔離と毎回の契約照合に抜けがある。 |
| P3 | ティアどうしの横の整合 | CONCERN | 指摘 4 | 画面とAPIの項目名・業務エラーは一致する。年 `0000` の日付はAPIの検証を通り、DBで失敗する。 |
| P4 | 補った前提 | CONCERN | 指摘 5 | 本文サイズとメディアタイプの前提は記録されているが、契約に列挙された入力エラーの範囲を異なる基準で解釈している。 |

## (2) 指摘

### 指摘 1

- **perspective**: P1
- **対象**: [store.go:82](<repo>/apps/api/internal/store/store.go:82)、[reserve_equipment.go:82](<repo>/apps/api/internal/usecase/reserve_equipment.go:82)
- **severity**: high
- **claim**: 同じ備品への同時予約でDBの排他制約を確認中にデッドロックが起きると、一方に `500 INTERNAL_ERROR` が返る。別社員の重複予約に必要な `409 RESERVATION_OVERLAP` が返らない。
- **evidence**: 実装が競合として読み直すのは SQLSTATE `23P01` の場合だけである。既存の実行では、同時に届いた2件のうち一方が `40P01` で `500`、もう一方が `201` となり、画面の「重なる予約があります」を待つステップが失敗した。[APIログ:978](<repo>/.distillery/logs/scenarios/api.log:978)、[DBログ:461](<repo>/.tmp/test-db/postgres.log:461)、[失敗したシナリオの記録:265](<repo>/.distillery/runs/reserve-equipment/reports/gates.failed-1.json:265)
- **why_raised**: 社員2人が空いている備品を同時に選ぶ場面は、要望の中心にある受入条件である。予約は1件に保たれても、成立しなかった社員には別の期間を選ぶための理由が表示されない。[受入シナリオ:48](<repo>/features/uc/reserve-equipment.feature:48)
- **suggested_fix**: `ON CONFLICT ON CONSTRAINT reservations_no_overlap DO NOTHING` を使い、`RETURNING` が0件なら成立済みの予約を別の文で読み直す。既存の判定を使えば、同一内容の再送は `201`、別の予約との重複は `409` にできる。[PostgreSQL 14 の INSERT](https://www.postgresql.org/docs/14/sql-insert.html)

### 指摘 2

- **perspective**: P2
- **対象**: [operation_examples_test.go:182](<repo>/apps/api/contracttest/operation_examples_test.go:182)、[support.go:207](<repo>/apps/api/contracttest/support.go:207)
- **severity**: high
- **claim**: 契約テストを直接実行すると、`DATABASE_URL` が指すDBが使い捨てのテストDBかを確認せず、社員・備品・予約の全表を空にする。
- **evidence**: `openPool` が確認するのは接続設定と疎通で、各契約例の先頭で `TRUNCATE ... CASCADE` を実行する。準備スクリプトには接続先・DB名・クラスタの検査があるが、Goテストの直接実行はこのスクリプトを経由しない。テスト規約は使い捨てDBの使用を指定している。[接続処理:109](<repo>/apps/api/contracttest/support.go:109)、[準備スクリプト:36](<repo>/scripts/db/test-db.sh:36)、[テスト規約:45](<repo>/docs/rules/testing.md:45)
- **why_raised**: 開発者が常用の開発DBを指す環境で `go test ./...` を実行し、接続ロールに `TRUNCATE` 権限があると、テストの最初の例で既存データを失う。
- **suggested_fix**: 表を空にする前に、実際の接続先のDB名とクラスタが準備スクリプトの作ったものと一致することを検査し、不一致なら書き込み前にテストを終了する。

### 指摘 3

- **perspective**: P2
- **対象**: [support.go:77](<repo>/apps/api/contracttest/support.go:77)、[operation_examples_test.go:172](<repo>/apps/api/contracttest/operation_examples_test.go:172)
- **severity**: medium
- **claim**: OpenAPIの契約だけを変更したとき、契約テストが以前の成功結果を再利用できる。「実行のたびに契約のまとめを読んで照合する」というルールを保証できない。
- **evidence**: 契約ファイル `contracts/generated/openapi.bundle.yaml` はGoモジュール `apps/api` の外にある。Goのテストキャッシュはモジュール外で開いたファイルを再検査しない。契約ゲートのコマンドには `-count=1` がなく、既存の実行記録にも `contracttest (cached)`、19件・0.000秒とある。[テスト規約:30](<repo>/docs/rules/testing.md:30)、[ゲート記録:190](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:190)、[Goのキャッシュ判定](https://github.com/golang/go/blob/go1.26.0/src/cmd/go/internal/test/test.go#L1878-L1885)
- **why_raised**: 契約担当が必須項目や応答例だけを変えた場合、APIが古い応答を返し続けても、取り込みを判断する人には契約ゲートの成功が表示されうる。
- **suggested_fix**: ADR 0013 の契約テストコマンドに `-count=1` を指定し、実行設定を再生成する。

### 指摘 4

- **perspective**: P3
- **対象**: [reservations.go:125](<repo>/apps/api/internal/handler/reservations.go:125)、[store.go:59](<repo>/apps/api/internal/store/store.go:59)
- **severity**: medium
- **claim**: 年 `0000` を含む日付はハンドラーの検証を通るが、storeが同じ日付を文字列でPostgreSQLに渡すと変換に失敗し、`500` になる。
- **evidence**: `parseDate` が使うGoの `time.Parse` は年 `0000` を受理する。storeは日付を `YYYY-MM-DD` に戻して `$2::date` などに渡す。PostgreSQLはこの表記の年ゼロを拒否し、storeは照会時の失敗をシステムエラーとして返す。[日付の文字列化:161](<repo>/apps/api/internal/store/store.go:161)、[Goの time.Parse](https://pkg.go.dev/time#Parse)、[PostgreSQLの日付検証](https://github.com/postgres/postgres/blob/REL_14_STABLE/src/backend/utils/adt/datetime.c#L2380-L2385)
- **why_raised**: 登録済みの社員・備品に対し、開始日と終了日をともに `0000-01-01` としたAPI利用者には、同じ入力で繰り返しサーバー障害が返る。応答からは日付を直せばよいと判断できない。
- **suggested_fix**: 年 `0000` の扱いを `Date` 契約で確定する。対象外ならDB照会前に `400 VALIDATION_ERROR` を返し、対象ならDBに同じ日を渡せる日付型を使う。

### 指摘 5

- **perspective**: P4
- **対象**: [reservations.go:72](<repo>/apps/api/internal/handler/reservations.go:72)
- **severity**: medium
- **claim**: 実装は契約にない64 KiB上限を `400` の条件に加える一方、メディアタイプについては「契約にある `400` の範囲にない」ことを理由に検査を省いている。予約を受け付ける条件が公開契約から読み取れない。
- **evidence**: OpenAPIは要求本文に `application/json` を宣言し、`VALIDATION_ERROR` の対象に本文サイズを挙げていない。前提記録 A-003 はサイズ超過を `400` とし、A-004 は `Content-Type` を問わず受け付けると定めている。ハンドラーもこの2つの前提どおりに動く。[OpenAPI:26](<repo>/contracts/openapi/openapi.yaml:26)、[前提記録 A-003・A-004](<repo>/.distillery/runs/reserve-equipment/attempt-1/assumptions.api.yaml:31)
- **why_raised**: 同じ有効な4項目でも、空白を含めて64 KiBを超えた `application/json` は拒否される一方、短い `text/plain` は、ほかの成立条件を満たすと予約として記録される。呼び出し側に見える違いは永続化の有無に及ぶ。
- **suggested_fix**: 受け付けるメディアタイプ、本文サイズの上限、それぞれに違反した際の応答を契約で決め、ハンドラーと契約テストをそろえる。

## (3) below-threshold

- P2 low `Period` は暦日を表すが、`NewPeriod` と `Overlaps` は時刻まで比較する。現在のHTTP・DB経路はともにUTCの午前0時を渡すため、通常の予約では表面化しない。[period.go:14](<repo>/apps/api/internal/domain/period.go:14)
- P3 low `created_at` はDBの秒未満を切り捨てて返す。前提 A-001 に記録され、初回と再送の表示値は一致するが、DBの記録時刻とは最大1秒未満の差が出る。[reservations.go:147](<repo>/apps/api/internal/handler/reservations.go:147)

Codex session ID: 01a21609-37f9-7e63-b3f6-f49a84be3569
Resume in Codex: codex resume 01a21609-37f9-7e63-b3f6-f49a84be3569
