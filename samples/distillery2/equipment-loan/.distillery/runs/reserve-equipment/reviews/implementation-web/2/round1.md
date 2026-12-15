## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|---|---|---|---|
| P1 | シナリオと契約との縦の整合 | CONCERN | 指摘 2, 3 | 成立・重複・期間逆転の通常応答はシナリオと一致する。入力形式を誤った場合と、409 の本文が途切れた場合は、画面の案内に従っても解決しない。 |
| P2 | ルールと ADR | CONCERN | 指摘 4 | 共通部品の利用、依存の向き、認証・自動再送を置かない方針は整合する。予約 API の想定外の失敗を画面側で追跡する経路に欠落がある。 |
| P3 | ティアどうしの横の整合 | FAIL | 指摘 1, 5 | DB への記録後に応答が失われると、画面が不成立を表示する。また、API が別人として返した社員を画面で区別できない入力例がある。 |
| P4 | 補った前提 | CONCERN | 指摘 6 | 実装者が記録した前提 6 件を照合した。201 の本文から予約を復元できない場合、本文の壊れ方によって前提 A-005 と異なる結果になる。 |

## (2) 指摘

### 指摘 1

- **perspective**: P3
- **対象**: [reservations.ts:73](<repo>/apps/web/src/api/reservations.ts:73)、[reserveEquipment.ts:49](<repo>/apps/web/src/pages/reserveEquipment.ts:49)
- **severity**: high
- **claim**: 予約が DB に記録され、応答だけが失われた場合にも、社員には「予約できませんでした」と表示される。
- **evidence**: API は予約処理が成功した後に 201 を送る。画面は `fetch` の失敗をすべて `rejected` に変換する。記録後の応答喪失を模した画面確認でも、不成立の文言と再送案内が表示された。この問題は上流にも記録済みである。[API の応答順序](<repo>/apps/api/internal/handler/reservations.go:64)・[上流の課題](<repo>/.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md:13)
- **why_raised**: 社員が表示を信じて別の備品を予約すると、元の予約も残り、両方の備品が押さえられる。予約は追記専用で、社員が画面から取り消す手段はない。
- **suggested_fix**: 応答を受け取れなかった場合は「予約が成立したか確認できませんでした」と表示し、入力を保持する。同じ内容を利用者が再送すると成立済みの予約を確認できることを案内する。[ADR 0014](<repo>/docs/adr/0014-idempotency-and-retry.md:44)

### 指摘 2

- **perspective**: P1
- **対象**: [reserveEquipment.ts:49](<repo>/apps/web/src/pages/reserveEquipment.ts:49)、[EquipmentReservationPage.tsx:105](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:105)
- **severity**: medium
- **claim**: API が入力形式の誤りを `400 VALIDATION_ERROR` で知らせても、画面は入力の修正を促さず「時間をおいて、もう一度『予約する』を押してください」と案内する。
- **evidence**: 契約で受け付ける年は `0001`～`9999`。jsdom で実際のフォームに `10000-01-01` を入力すると送信でき、契約どおりの 400 を返したときに上記の文言が表示された。共通部品に `VALIDATION_ERROR` 専用の分岐がないことは、上流にも記録済みである。[日付の契約](<repo>/contracts/openapi/openapi.yaml:461)・[表示文の分岐](<repo>/packages/ui/components/domain/reservationMessages.ts:40)
- **why_raised**: 入力を変えなければ、社員が案内どおりに待って再送しても同じ 400 になる。通常のフォーム操作から到達できる。
- **suggested_fix**: 基盤側の共通部品で入力の修正を案内し、日付欄にも契約上の上限を反映する。画面テストでは 400 応答後の案内を確認する。

### 指摘 3

- **perspective**: P1
- **対象**: [reservations.ts:86](<repo>/apps/web/src/api/reservations.ts:86)、[reserveEquipment.ts:49](<repo>/apps/web/src/pages/reserveEquipment.ts:49)
- **severity**: medium
- **claim**: 409 を受信しても、本文が途中で切れると、シナリオが求める「重なる予約がある」という理由が消える。
- **evidence**: この操作で 409 に対応するコードは `RESERVATION_OVERLAP` だけである。途切れた本文を持つ 409 を API クライアントに渡すと、クライアントは `status: 409` を保持したが、`submitReservation` は `INTERNAL_ERROR` を返した。[409 の契約](<repo>/contracts/openapi/openapi.yaml:259)・[重複時のシナリオ](<repo>/features/uc/reserve-equipment.feature:29)
- **why_raised**: この場合は予約の拒否も理由も判明している。それでも社員には同じ内容での再送が案内され、備品か期間を選び直す判断ができない。
- **suggested_fix**: 本文の `code` を優先し、読めなかった場合に限り、この操作の 409 から重複を復元する。複数の理由を持つ 422 はステータスだけで判定しない。

### 指摘 4

- **perspective**: P2
- **対象**: [reservations.ts:46](<repo>/apps/web/src/api/reservations.ts:46)、[reservations.ts:86](<repo>/apps/web/src/api/reservations.ts:86)
- **severity**: medium
- **claim**: 予約 API が `500 INTERNAL_ERROR` を返したとき、画面のエラー表示と API ログを結ぶ追跡 ID が画面側に残らない。
- **evidence**: `readProblemCode` が取り出すのは `code` だけである。本文と `X-Request-Id` ヘッダに同じ追跡 ID を付けた 500 を画面に返すと、表示は汎用の失敗文で、アプリからの `console.error` 呼び出しは 0 回だった。ADR 0012 は想定外の失敗を `console.error` に出し、画面のエラーと API ログを `trace_id` で結びつけるとしている。[ADR 0012 の画面ルール](<repo>/docs/adr/0012-logging.md:28)・[追跡の目的](<repo>/docs/adr/0012-logging.md:71)
- **why_raised**: 同じ時間帯に複数の予約が失敗すると、運用者は社員の画面に出たエラーを、どの API リクエストの障害として調べるか特定しにくい。
- **suggested_fix**: 500 などの想定外の失敗に限って、操作名・HTTP ステータス・追跡 ID を `console.error` に出す。氏名や応答本文を含めないこともテストで確認する。

### 指摘 5

- **perspective**: P3
- **対象**: [reserveEquipment.ts:61](<repo>/apps/web/src/pages/reserveEquipment.ts:61)
- **severity**: medium
- **claim**: 空白の違いだけで氏名が異なる社員は、別の ID を持つにもかかわらず、画面上では同じ選択肢に見える。
- **evidence**: 重複判定は API の `name` の文字列をそのまま比較する。異なる ID に「鈴木 太郎」と末尾に半角空白を足した氏名を与え、実際の予約画面を jsdom で描画すると、両方の `option.label` が「鈴木 太郎」となり、どちらにも ID は付かなかった。DB の氏名列は `text NOT NULL` で、この組み合わせを許す。[DB の定義](<repo>/apps/api/migrations/0001_create_tables.sql:6)・[選択肢の描画](<repo>/packages/ui/components/ui/Select.tsx:67)
- **why_raised**: 社員は表示から本人を判別できず、誤った方を選ぶと、その ID が予約者として記録される。認証はなく、画面の選択が予約者を決定する。
- **suggested_fix**: 選択肢に表示される文字列に合わせて空白を正規化し、表示名が一致する候補に ID を添える。送信する ID と API の並び順は保持する。

### 指摘 6

- **perspective**: P4
- **対象**: [reservations.ts:79](<repo>/apps/web/src/api/reservations.ts:79)、[EquipmentReservationPage.tsx:73](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:73)
- **severity**: medium
- **claim**: 前提 A-005 が定める「201 の本文を読めなければ、送った値で成立を表示する」という処理は、JSON として読めても予約として読めない本文に適用されない。
- **evidence**: 実装は JSON の解析結果を `as Reservation` で扱う。201 の本文を `{}` にすると画面には「予約が成立しました」と項目名だけが表示され、`null` にすると `toReservedReservation` が `TypeError` になった。既存テストが確認するのは JSON 自体が途中で切れた場合である。[前提 A-005](<repo>/.distillery/runs/reserve-equipment/attempt-2/assumptions.web.yaml:59)・[既存テスト](<repo>/apps/web/src/api/reservations.test.ts:103)
- **why_raised**: API から成立を示す 201 が届いているのに、社員がどの備品をいつ予約したか確認できない。前提 A-005 は、まさにこの状況で使える代替表示を定めている。
- **suggested_fix**: 201 の JSON に表示用の社員 ID・備品 ID・開始日・終了日・`reserved` 状態があることを確認し、復元できなければ既存の `createdUnreadable` 分岐を使う。

## (3) below-threshold

- P3 low 契約どおり一覧が空配列の場合、候補がなくても予約ボタンは有効になる。必須欄が送信を止めるため、誤登録は起きない。
- P4 low 一覧が契約外の `[null]` だった場合、配列チェックを通過して名前の参照で例外になり、読み込み失敗の表示に移らない。現行の Go ハンドラはこの形を生成しない。

Codex session ID: 01a21638-893e-79e1-83c8-f574a9cd1ff0
Resume in Codex: codex resume 01a21638-893e-79e1-83c8-f574a9cd1ff0
