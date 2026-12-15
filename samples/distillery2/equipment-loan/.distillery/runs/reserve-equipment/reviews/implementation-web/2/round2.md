## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|---|---|---|---|
| P1 | シナリオと契約との縦の整合 | CONCERN | 指摘 2, 3 | 本文が途切れた 409 では重複理由を表示できた。入力誤りの 400 と、`code` が空文字の 409 では、どちらも同じ内容の再送を案内する。 |
| P2 | ルールと ADR | PASS | — | 共通 UI 部品の利用、依存の向き、認証・自動再送を置かない実装を確認した。前回指摘の 500 では、予約操作と追跡 ID が `console.error` に出る。 |
| P3 | ティアどうしの横の整合 | FAIL | 指摘 1 | 半角空白だけ異なる同名候補には ID が付くようになった。DB 記録後に応答が失われた場合は、画面が依然として不成立を表示する。 |
| P4 | 補った前提 | CONCERN | 指摘 4 | 更新後の前提 A-005 は、201 の必須項目がそろっていても、予約期間として使えない値が返る場合を取りこぼす。 |

## (2) 指摘

### 指摘 1

- **perspective**: P3
- **対象**: [reservations.ts:125](<repo>/apps/web/src/api/reservations.ts:125)、[reserveEquipment.ts:49](<repo>/apps/web/src/pages/reserveEquipment.ts:49)
- **severity**: high
- **claim**: 前回指摘 1 は上流の対応待ちで、利用者への影響が残っている。DB への記録後に応答だけが失われても、画面は「予約できませんでした」と断定する。
- **evidence**: API は予約処理の成功後に 201 を書き出す。修正後の画面で `fetch` の失敗を模すと、不成立の文言と再送案内が表示された。反証が挙げた同一内容の再送は、社員・備品・開始日・終了日のすべてが一致した場合に成立済みの予約を返す。[API の応答順序](<repo>/apps/api/internal/handler/reservations.go:64)・[ADR 0014 の再送条件](<repo>/docs/adr/0014-idempotency-and-retry.md:44)
- **why_raised**: 不成立と読んだ社員が別の備品に切り替えると、最初の予約と次の予約が両方残りうる。社員が画面から取り消す手段もない。[ADR 0005](<repo>/docs/adr/0005-immutable-reservations.md:24)
- **suggested_fix**: 既存の上流課題で、通信失敗を「成立したか確認できませんでした」と表示し、同じ内容で再送すると結果を確認できることを案内する。[記録済みの上流課題](<repo>/.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md:19)

### 指摘 2

- **perspective**: P1
- **対象**: [EquipmentReservationPage.test.tsx:143](<repo>/apps/web/src/pages/EquipmentReservationPage.test.tsx:143)、[EquipmentReservationPage.tsx:105](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:105)
- **severity**: medium
- **claim**: 前回指摘 2 も上流の対応待ちで、`400 VALIDATION_ERROR` を受けた社員に入力の修正を案内していない。
- **evidence**: 修正後のフォームを jsdom で操作すると、`10000-01-01` は入力欄の検証を通り、そのまま送信された。契約どおりの 400 を返すと「時間をおいて、もう一度『予約する』を押してください」と表示された。今回追加したテストは、通常の年を入力して 400 を模し、汎用の見出しと開始日の保持を確認している。[年の契約](<repo>/contracts/openapi/openapi.yaml:461)・[表示文](<repo>/packages/ui/components/domain/reservationMessages.ts:40)
- **why_raised**: 通常のフォーム操作から到達でき、社員が表示どおりに待って再送しても、5 桁の年が保持されて同じ 400 になる。
- **suggested_fix**: 共通フォームの日付欄に契約上の上限を反映し、400 の表示では入力の修正を促す。画面テストには、5 桁の年を指定した場合を含める。

### 指摘 3

- **perspective**: P1
- **対象**: [reservations.ts:76](<repo>/apps/web/src/api/reservations.ts:76)、[reservations.ts:145](<repo>/apps/web/src/api/reservations.ts:145)
- **severity**: medium
- **claim**: 前回指摘 3 の修正は、409 の本文を解析できても `code` が空文字の場合に効かない。ステータスから特定できる重複理由が失われる。
- **evidence**: 同じ画面で 409 の本文を途中で切ると「重なる予約があります」、`{"code":""}` を返すと「時間をおいて、もう一度『予約する』を押してください」と表示された。空文字は `??` による 409 の補完を通り抜け、その後 `||` で `INTERNAL_ERROR` に変わる。この操作の 409 が示す理由は `RESERVATION_OVERLAP` の一つである。[画面への変換](<repo>/apps/web/src/pages/reserveEquipment.ts:49)・[409 の契約](<repo>/contracts/openapi/openapi.yaml:259)
- **why_raised**: 409 は届き、本文のコードだけが壊れた場合、社員には備品か期間を選び直すための情報がある。それでも画面は、同じ重複を繰り返す再送を勧める。
- **suggested_fix**: 空文字を有効なコードとして採用せず、409 の補完を使う。本文が途切れる例と空コードの例で、同じ重複理由が表示されることを確認する。

### 指摘 4

- **perspective**: P4
- **対象**: [reservations.ts:95](<repo>/apps/web/src/api/reservations.ts:95)、[reserveEquipment.ts:43](<repo>/apps/web/src/pages/reserveEquipment.ts:43)
- **severity**: medium
- **claim**: 前回指摘 6 の修正後も、201 の開始日・終了日が空文字だと、送信値による代替表示に移らず、期間が空欄の成立結果を表示する。
- **evidence**: `2026-12-01`～`2026-12-03` を送信し、ほかの項目が正常で両日付だけが `""` の 201 を返した。画面には備品名・社員名・「予約済み」が表示され、開始日と終了日の表示値はともに空だった。更新後の A-005 と型判定は日付に文字列を要求するだけだが、契約は実在する `YYYY-MM-DD` を要求する。[前提 A-005](<repo>/.distillery/runs/reserve-equipment/attempt-2/assumptions.web.yaml:62)・[日付の契約](<repo>/contracts/openapi/openapi.yaml:461)
- **why_raised**: 201 の本文がこの形で壊れると、社員は成立した予約の期間を確認できず、成功処理で入力欄も消去される。画面は代替表示に使える正しい送信値をこの時点で保持している。
- **suggested_fix**: 表示に使う日付を契約形式で確認し、復元できない場合は既存の `createdUnreadable` 分岐で送信時の期間を表示する。

## (3) below-threshold

- P4 low `displayKey` の `trim()` は前後の全角空白も除くため、A-006 で区別するとした「田中」と「田中　」にも ID が付く。選択・送信する ID は正しい。[reserveEquipment.ts:62](<repo>/apps/web/src/pages/reserveEquipment.ts:62)
- P4 low A-008 は追跡 ID を取得できない場合に「不明」と記録するとしているが、通信失敗時のログには操作名だけが残る。[reservations.ts:126](<repo>/apps/web/src/api/reservations.ts:126)
- P3 low 今回追加した `displayKey` は、一覧の項目に `name` や `kind` が欠けると例外になり、画面が読み込み中のままになる。現行 API が返す契約どおりの一覧では発生しない。[reserveEquipment.ts:62](<repo>/apps/web/src/pages/reserveEquipment.ts:62)

Codex session ID: 01a21647-a490-7410-b279-929dda642cee
Resume in Codex: codex resume 01a21647-a490-7410-b279-929dda642cee
