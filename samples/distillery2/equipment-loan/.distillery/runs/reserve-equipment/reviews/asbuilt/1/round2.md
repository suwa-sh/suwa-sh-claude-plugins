## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | 実装との縦の整合 | CONCERN | 指摘 2 | 最終ゲートではAPI契約22件とAPI単体92件の両方がキャッシュを使った。修正後のUC記録で再利用を明示したのは契約22件だけ。 |
| P2 | 要求との整合 | CONCERN | 指摘 1 | 未割当の受入基準4件、再送の例外、同名候補の識別は課題欄に追記された。入力誤りの `400` に対する暫定手順は、上流の引継ぎと食い違う。 |
| P3 | システム全体との横の整合 | PASS | — | UC記録と全体索引・APIインベントリ・追跡表で、ゲート判定、API 3操作、受入基準8件の対応、変更ファイル124件の集合が一致した。 |

## (2) 指摘

### 指摘 1

- **perspective**: P2
- **対象**: [UC記録「課題」144行](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:144)
- **severity**: medium
- **claim**: 応答が届かなかった場合と入力誤りの `400` を同じ行で扱い、両方の対処を「同じ内容の送り直しで確かめる」としている。前回指摘1のうち、`400` では入力を直す必要があることが、引継ぎ手順に反映されていない。
- **evidence**: 上流の引継ぎは、5桁の年などで `VALIDATION_ERROR` が返った場合、同じ入力を再送しても `400` が続くと明記している。APIも入力形式の検証で処理を終了し、予約処理を呼ばない。[上流課題](<repo>/.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md:13)・[予約ハンドラ](<repo>/apps/api/internal/handler/reservations.go:57)
- **why_raised**: たとえば年を5桁で入力した社員から問い合わせを受けたとき、担当者が課題表どおりに再送を案内すると、社員は同じエラーを繰り返し、予約を完了できない。
- **suggested_fix**: 対処欄に「`400` は入力を修正して再送する」「応答不明で予約を続ける場合は同じ内容で再送する」と書き分ける。後者は、初回に成立していれば既存予約を返し、初回の要求が届かず備品が空いていれば再送で予約が成立する。[予約処理](<repo>/apps/api/internal/usecase/reserve_equipment.go:74)

### 指摘 2

- **perspective**: P1
- **対象**: [UC記録「証跡」API単体92/92](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:160)
- **severity**: medium
- **claim**: 前回指摘6への修正は契約テストの再利用を記録したが、API単体92件も最終ゲートで前回の成功結果を再利用したことが証跡に残っていない。
- **evidence**: 最終ゲートは `domain`、`usecase`、`store`、`handler` の4パッケージすべてを `(cached)` と記録し、合計を `92 tests` としている。UC記録のキャッシュ注記は契約テスト `22/22` を対象にしている。[単体ゲートの出力](<repo>/.distillery/runs/reserve-equipment/reports/gates.json:139)・[UC記録の注記](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:148)
- **why_raised**: 最終ゲートで実際に何を再検証したかを確認する担当者が、92件すべてをその場で実行したと読める。たとえば実行当日から前日・翌日を算出するAPI単体テストについて、この `92/92` を最終ゲート当日の日付で動かした証跡には使えない。[該当する単体テスト](<repo>/apps/api/internal/usecase/reserve_equipment_test.go:98)
- **suggested_fix**: 証跡のAPI単体欄に「92/92（最終ゲートは全件キャッシュ）」と付記する。

## (3) below-threshold

- P1 low 再送時に省略するのは予約処理の業務ログで、HTTP要求の開始・終了ログは両方出る。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:131)・[HTTPハンドラ](<repo>/apps/api/internal/handler/request.go:53)
- P1 low テストDBの接続条件は、前提全文ではIPv4を `127.0.0.1` としているが、実装が許可する範囲は `127.0.0.0/8`。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:78)・[接続先判定](<repo>/apps/api/contracttest/support.go:156)
- P1 low 検証役が見つけた未申告の判断2件はともに自動承認済みだが、UC記録の該当表に処遇がない。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:127)・[承認記録](<repo>/.distillery/runs/reserve-equipment/events.jsonl:31)
- P2 low 未割当の `SPEC-003-07` の要約は「社員30人と備品50点を選べる」までで、同じ受入基準が求める「空いている期間で予約が成立する」が抜けている。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:145)・[要求原文](<repo>/docs/requirements/requirements.yaml:133)
- P2 low 過去日予約の対応表には要求の固定日付だけが載り、実行時は開始日を前日、終了日を翌日に置き換えたことが読み取れない。[UC記録](<repo>/docs/as-built/備品貸出管理/備品の貸出を予約する/index.md:172)・[実行シナリオ](<repo>/features/uc/reserve-equipment.feature:63)

Codex session ID: 01a21667-d9c9-7af2-a7f5-07df56db5f56
Resume in Codex: codex resume 01a21667-d9c9-7af2-a7f5-07df56db5f56
