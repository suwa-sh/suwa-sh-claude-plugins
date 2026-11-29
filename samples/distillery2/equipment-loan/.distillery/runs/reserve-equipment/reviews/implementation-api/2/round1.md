## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|------|---------|
| P1 | シナリオと契約との縦の整合 | CONCERN | 指摘 2 | 期間の両端、同時申込み、再送の判定を照合した。既存のBDD記録は18例すべて成功だが、201応答は記録時刻の秒未満を失う。今回は静的レビューで、テストは再実行していない。 |
| P2 | ルールと ADR | FAIL | 指摘 1, 3 | 層の依存方向、認証なし、予約の追記を確認した。契約テストでは、書き込み先の制限と、実行ごとの契約照合を保証できていない。 |
| P3 | ティアどうしの横の整合 | CONCERN | 指摘 2 | 画面とAPIの社員・備品ID、エラーコード、`reserved` は一致する。DBとAPIの `created_at` は同じ時刻を表さない場合がある。 |
| P4 | 補った前提 | CONCERN | 指摘 4 | 時刻精度、UUID正規化、エラーの優先順を前提記録と照合した。DB接続失敗のログ分類に、記録した前提と異なる分岐がある。 |

## (2) 指摘

### 指摘 1

- **perspective**: P2
- **対象**: [apps/api/contracttest/support.go:124](<repo>/apps/api/contracttest/support.go:124)、[同ファイルの `truncateAppTables`:245](<repo>/apps/api/contracttest/support.go:245)
- **severity**: high
- **claim**: 契約テストは接続先を一度だけ検査し、その後の `TRUNCATE` を別の接続でも実行できる。使い捨てDBだけを書き換えるという制限が、実際に表を空にする接続に掛かっていない。
- **evidence**: `checkTestDB` は `pool.QueryRow` でDB名・アドレス・データディレクトリを検査する。各契約例は、その後で同じプールの `Exec` を使って `TRUNCATE ... CASCADE` を実行する。基盤のF9と前提A-013は、書き込み先をリポジトリ配下のテスト用クラスタに限定している。[基盤のF9](<repo>/docs/foundation/conventions.md:98)・[前提A-013](<repo>/.distillery/runs/reserve-equipment/attempt-2/assumptions.api.yaml:108)
- **why_raised**: 複数の接続先を指定して契約テストを直接実行し、検査後の再接続で別クラスタへ切り替わると、そこに同名テーブルと実行権限があれば、社員・備品・予約の既存データを消去し得る。
- **suggested_fix**: `pgxpool.Config.AfterConnect` で新しい接続ごとに接続先を検査し、条件を満たした接続だけをプールに入れる。

### 指摘 2

- **perspective**: P3
- **対象**: [apps/api/internal/handler/reservations.go:171](<repo>/apps/api/internal/handler/reservations.go:171)
- **severity**: medium
- **claim**: 201応答の `created_at` は、DBに保存された記録時刻の秒未満を切り捨てる。秒単位にする前提A-001は記録されているが、OpenAPIは再送時に成立済み予約の時刻をそのまま返すと定めている。
- **evidence**: DB列は `timestamptz DEFAULT now()` で、ハンドラは `time.RFC3339` で秒までを出力する。単体テストも、UTC換算で `00:00:00.123Z` の入力に対して `00:00:00Z` を期待している。[DB定義](<repo>/apps/api/migrations/0001_create_tables.sql:28)・[単体テスト](<repo>/apps/api/internal/handler/reservations_test.go:102)・[OpenAPI](<repo>/contracts/openapi/openapi.yaml:521)・[前提A-001](<repo>/.distillery/runs/reserve-equipment/attempt-2/assumptions.api.yaml:13)
- **why_raised**: 秒未満を持つ予約では、初回と再送の応答同士は一致しても、API利用者が受け取る時刻と予約行の記録時刻は一致しない。
- **suggested_fix**: UTCへの変換後もDBの精度を保持する。秒未満を持つ予約を再送し、応答の `created_at` とDB値が同じ時刻を表すことをテストする。

### 指摘 3

- **perspective**: P2
- **対象**: [apps/api/contracttest/support.go:79](<repo>/apps/api/contracttest/support.go:79)、[契約ゲートの実行設定](<repo>/.distillery/config.yaml:32)
- **severity**: medium
- **claim**: 標準の契約ゲートは、契約bundleだけを変更した場合に以前の成功を再利用できる。ADR 0006が求める「実行のたびに契約を読んで照合する」条件を満たさない。上流に記録済みの未解決事項である。
- **evidence**: bundleはGoモジュール `apps/api` の外にあり、ゲートのコマンドには `-count=1` がない。直近のゲートではDBの再作成・移行後に `contracttest (cached)`、22テスト・実行時間0秒が記録されている。[ADR 0006](<repo>/docs/adr/0006-testing-strategy.md:54)・[ゲート実績](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:195)・[上流への記録](<repo>/.agents/memory/upstream-notes/20261126_042458_refute_a6d9fdab-refute-implementation-api-20261126T041249Z_contract-bundle-cache.md:13)
- **why_raised**: 契約担当者が応答例や必須項目だけを変更した場合、実装が旧契約のままでも、取り込み担当者には契約ゲートが成功と表示され得る。
- **suggested_fix**: 契約ゲートの正本でGoテストに `-count=1` を指定し、生成される実行設定にも反映する。

### 指摘 4

- **perspective**: P4
- **対象**: [apps/api/internal/store/store.go:220](<repo>/apps/api/internal/store/store.go:220)
- **severity**: medium
- **claim**: PostgreSQLが接続時にSQLSTATEを返して拒否した場合、`err_kind` は前提A-009の `db_unavailable` ではなく `db_error` になる。
- **evidence**: pgxは接続時の `PgError` を `ConnectError` で包む。`wrap` は `errors.As(err, &pg)` を先に判定し、その分岐ではSQLSTATEだけを設定して初期値 `db_error` を返す。A-009は接続失敗を `db_unavailable` とすると明記している。[pgxの接続処理](<harness>/gopath/pkg/mod/github.com/jackc/pgx/v5@v5.13.0/pgconn/pgconn.go:168)・[前提A-009](<repo>/.distillery/runs/reserve-equipment/attempt-2/assumptions.api.yaml:75)
- **why_raised**: DBのパスワード不一致や接続先DB名の誤りが起きたとき、運用者が `db_unavailable` で接続障害を抽出すると、該当する要求のログが漏れる。
- **suggested_fix**: SQLSTATEの抽出と `err_kind` の判定を分ける。接続拒否では `db_unavailable` と、サーバーが返したSQLSTATEの両方を残す。

## (3) below-threshold

- P2 low `Period` は時刻まで比較するため、同じ暦日でも時刻付きの値を直接渡すと逆転扱いになり得る。現行のHTTP・DB経路は日付を渡している。[period.go:15](<repo>/apps/api/internal/domain/period.go:15)
- P4 low 予約JSONに同じ項目名が複数あると最後の値が採用される。この扱いは前提記録になく、現行画面が生成する要求には重複がない。[reservations.go:90](<repo>/apps/api/internal/handler/reservations.go:90)

Codex session ID: 01a21634-35e2-7362-8387-449fdd46eb89
Resume in Codex: codex resume 01a21634-35e2-7362-8387-449fdd46eb89
