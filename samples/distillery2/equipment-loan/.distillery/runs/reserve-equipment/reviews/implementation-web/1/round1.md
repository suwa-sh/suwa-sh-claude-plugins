## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|---|---|---|---|
| P1 | シナリオと契約との縦の整合 | CONCERN | 指摘 2 | 成立・重複・期間逆転・過去日の経路はシナリオと整合する。契約上の入力エラーでは、画面が同じ入力の再送を案内する。 |
| P2 | ルールと ADR | FAIL | 指摘 4, 5 | 共通部品の利用、依存方向、認証を置かない構成を確認した。JSON 解析例外のログと、連続送信時の画面状態に逸脱がある。 |
| P3 | ティアどうしの横の整合 | FAIL | 指摘 1, 3 | API が成立を返した予約を画面が不成立と表示する経路がある。また、DB・API が区別する同名の社員・備品を画面上で識別できない。 |
| P4 | 補った前提 | CONCERN | 指摘 6 | Web 側の前提記録4件を実装と照合した。成立後も入力を保持する前提 A-004 が、成立時の画面見本と一致しない。 |

## (2) 指摘

### 指摘 1

- **perspective**: P3
- **対象**: [reservations.ts:75](<repo>/apps/web/src/api/reservations.ts:75)、[reserveEquipment.ts:40](<repo>/apps/web/src/pages/reserveEquipment.ts:40)
- **severity**: high
- **claim**: HTTP 201 を受け取っても、本文を最後まで読めないと、画面は成立済みの予約に「予約できませんでした」と表示する。
- **evidence**: API は予約処理が成功した後に 201 を書き、その後で本文を出力する。画面側は本文の解析に失敗すると `status: 201` の `problem` を返し、これを `rejected` に変換する。既存ビルドを jsdom で動かし、201 と途中で切れた JSON を返すと、不成立の表示と再送案内が出た。[API の応答処理](<repo>/apps/api/internal/handler/reservations.go:65)・[ヘッダーと本文の書き込み順](<repo>/apps/api/internal/handler/reservations.go:152)
- **why_raised**: 応答の転送中に切断されると、社員は備品を確保できなかったと判断しうる。元の予約は残るため、別の備品を取り直せば両方を確保してしまい、画面からは取り消せない。
- **suggested_fix**: 201 を受信した場合は「予約は成立しましたが、詳細を表示できません」と扱う。ステータスを受け取れなかった場合は「成立を確認できません」とし、同じ内容で再送すれば既存予約を確認できることを案内する。[ADR 0014](<repo>/docs/adr/0014-idempotency-and-retry.md:13)

### 指摘 2

- **perspective**: P1
- **対象**: [reserveEquipment.ts:40](<repo>/apps/web/src/pages/reserveEquipment.ts:40)、[EquipmentReservationPage.tsx:99](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:99)
- **severity**: medium
- **claim**: `400 VALIDATION_ERROR` に対して、入力の修正が必要だと伝えず、「時間をおいて、もう一度『予約する』を押してください」と案内する。
- **evidence**: 契約は日付を4桁年の `YYYY-MM-DD` に限定している。jsdom では `10000-01-01` がフォームの妥当性検査を通り、そのまま送信された。API の日付検査はこの値を拒否する。画面に `VALIDATION_ERROR` を返すと、共通部品の既定の再送案内が表示された。[OpenAPI の日付定義](<repo>/contracts/openapi/openapi.yaml:400)・[API の日付検査](<repo>/apps/api/internal/handler/reservations.go:121)・[エラー表示の分岐](<repo>/packages/ui/components/domain/reservationMessages.ts:40)
- **why_raised**: 日付の年を誤入力した社員が案内どおりに待って再送しても、毎回同じ 400 になり、どの入力を見直せばよいか分からない。
- **suggested_fix**: `VALIDATION_ERROR` には入力の確認を促す文言を用意し、5桁年のように画面で特定できる形式違反は該当欄に示す。既存共通部品の文言変更は、開発ルールに従って基盤側に反映する。

### 指摘 3

- **perspective**: P3
- **対象**: [reserveEquipment.ts:60](<repo>/apps/web/src/pages/reserveEquipment.ts:60)、[EquipmentReservationPage.tsx:95](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:95)
- **severity**: medium
- **claim**: 同姓同名の社員、または同じ種類・同じ名前の備品があると、異なる ID の選択肢が同じ文字で表示される。
- **evidence**: 一覧契約は名前が一致した場合の ID 順を明記している。画面は一覧をそのままフォームに渡し、フォームは ID を選択値、名前を表示文字に使う。異なる ID を2件ずつ渡した jsdom 検証でも、社員欄・備品欄とも同じ表示の選択肢が2つ並んだ。[社員一覧の契約](<repo>/contracts/openapi/openapi.yaml:277)・[備品一覧の契約](<repo>/contracts/openapi/openapi.yaml:316)・[社員の選択肢](<repo>/packages/ui/components/domain/ReservationForm.tsx:83)・[備品の選択肢](<repo>/packages/ui/components/domain/ReservationForm.tsx:38)
- **why_raised**: 契約どおりのマスタデータで起こる。社員は意図した人・現物を識別できず、誤った ID でも有効な予約として記録される。
- **suggested_fix**: 表示が重複する選択肢には、利用者が照合できる識別情報を添える。成立結果でも同じ対象を識別できるようにする。

### 指摘 4

- **perspective**: P2
- **対象**: [masterData.ts:48](<repo>/apps/web/src/api/masterData.ts:48)、[reservations.ts:74](<repo>/apps/web/src/api/reservations.ts:74)
- **severity**: medium
- **claim**: JSON 解析例外をそのまま `console.error` に渡すため、ADR 0012 がログ出力を禁じている社員名や応答本文がコンソールに残りうる。
- **evidence**: `listEmployees` に、氏名の引用符が欠けた短い応答 `[{"name":社員A}]` を渡したところ、捕捉したコンソール出力に `社員A` と応答全文が含まれた。予約の 201 本文の解析失敗でも同じように例外オブジェクトを渡している。[ADR 0012 の共通ルール](<repo>/docs/adr/0012-logging.md:26)
- **why_raised**: 社員一覧の本文が壊れたとき、画面は読み込み失敗を正しく表示する一方で、診断ログには保護対象の値が残る。例外メッセージを出力しなくても、失敗した操作は特定できる。
- **suggested_fix**: コンソールには操作名・HTTP ステータス・「JSON 解析失敗」という固定の理由を記録する。

### 指摘 5

- **perspective**: P2
- **対象**: [EquipmentReservationPage.tsx:64](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:64)
- **severity**: medium
- **claim**: 2件目を送信しても前回の結果が画面に残り、応答待ちの申込みに「予約が成立しました」または前回のエラーが併記される。
- **evidence**: 送信開始時に更新するのは `sending` と `submitting` で、`reserved` と `errorCode` は応答後に更新する。1件目を成立させ、日付を変えた2件目の応答を保留すると、jsdom 上に「予約しています…」と1件目の成立表示が同時に出た。画面状態の正本である `Submitting` の Story に前回結果はない。[画面状態のルール](<repo>/docs/rules/tier-frontend.md:19)・[Submitting の Story](<repo>/packages/ui/stories/EquipmentReservation.stories.tsx:83)
- **why_raised**: 同じ画面から続けて予約した社員が、2件目の応答が届く前に成立したと読み取り、画面を閉じると、実際には競合で拒否されても気づけない。
- **suggested_fix**: 新しい送信の開始時に前回の成立表示とエラーを消す。2回目の応答を保留するテストで、待機中にどちらも表示されないことを確認する。

### 指摘 6

- **perspective**: P4
- **対象**: [EquipmentReservationPage.tsx:68](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:68)、[EquipmentReservationPage.tsx:94](<repo>/apps/web/src/pages/EquipmentReservationPage.tsx:94)
- **severity**: medium
- **claim**: 前提 A-004 は、成立後も社員・備品・日付をすべて保持すると決めている。成立済みの結果と空の入力欄を表示する `Reserved` の Story と食い違う。
- **evidence**: `Reserved` は成立結果だけを渡し、フォームは未指定の4項目を空で初期化する。実装は成立時も同じフォームを保持する。A-004 には入力を残す判断が記録されているが、理由欄で説明しているのは前回の成立表示を消す判断である。[前提 A-004](<repo>/.distillery/runs/reserve-equipment/attempt-1/assumptions.web.yaml:49)・[Reserved の Story](<repo>/packages/ui/stories/EquipmentReservation.stories.tsx:86)・[フォームの初期値](<repo>/packages/ui/components/domain/ReservationForm.tsx:27)
- **why_raised**: 共用端末で成立後の画面を次の社員が使うと、前の社員が選択済みで必須チェックも通る。備品と日付だけを変えて送信すれば、前の社員名義で予約される。
- **suggested_fix**: 成立後は結果を表示したまま入力欄を初期化し、入力を直して再送する必要がある場合は値を保持する。

## (3) below-threshold

- P3 low 契約外の応答 `201 null` と `200 [null]` をそれぞれ `created` と `ok` として受理する。対象APIの通常の応答では発生しない。
- P4 low 一覧が正常に空配列を返した場合、必須の選択肢がないまま予約ボタンが有効になり、候補が登録されていないことを示す案内がない。

Codex session ID: 01a21604-f31e-7530-ac90-6341fd596905
Resume in Codex: codex resume 01a21604-f31e-7530-ac90-6341fd596905
