## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | シナリオ・決定との縦の整合 | CONCERN | 指摘 1 | 予約成立、期間境界、同時申込み、判定順と状態コードは整合する。400 の応答例には、入力のどこを直せばよいかが表れていない。 |
| P2 | 例どうしの横の整合 | PASS | — | 原本・bundle・UC slice の操作定義を照合した。全10例は経路・本文・fixture で区別できる。同じ本文の201の2例も、既存予約の有無が異なる。 |
| P3 | 他の UC の契約 | PASS | — | `main` の `uc-index.yaml` は `ucs: []`、OpenAPI は `paths: {}`。共有する操作・型・エラーの互換性に影響する、マージ済みの業務UCはなかった。 |
| P4 | RDRA の情報との整合 | PASS | — | RDRA の「貸出予約」「備品」「社員情報」の属性は、API と対象3表に対応する。予約からの外部キー2本、状態 `reserved`、備品の種類を限定しない点も一致した。 |
| P5 | 画面部品との整合 | CONCERN | 指摘 2 | 重複、期間逆転、備品不明、社員不明は `code` から各表示に分岐できる。成立時の備品名と氏名は、201の応答だけでは表示できない。 |

## (2) 指摘

### 指摘 1

- **perspective**: P1
- **対象**: `createReservation` の400応答例。[openapi.yaml:177](<repo>/contracts/openapi/openapi.yaml:177)
- **severity**: medium
- **claim**: 終了日の欠落と開始日の書式違反のどちらにも、修正する項目や方法を示さない同じ文を返す例になっている。
- **evidence**: 2例を区別する説明は OpenAPI の `summary` にある。実際の応答本文に当たる `value` は6項目すべてが同じで、`detail` はいずれも「要求の本文の形が正しくない」。共通開発ルールは「利用者が直せる言葉」でエラーを返すことを推奨している。[400の応答例](<repo>/contracts/openapi/openapi.yaml:177) · [共通開発ルール:31](<repo>/docs/rules/common.md:31)
- **why_raised**: API 呼び出し側が400を受けたとき、応答からは `end_date` を補うべきか、`start_date` の書式を直すべきか判断できない。契約例どおりに実装すると、原因を調べるために呼び出し側で入力検査をやり直すことになる。
- **suggested_fix**: `400 / VALIDATION_ERROR` は共通のまま、各例の `detail` に「`end_date` は必須です」「`start_date` は YYYY-MM-DD で指定してください」と記載する。

### 指摘 2

- **perspective**: P5
- **対象**: `createReservation` の201応答と `ReservationResult`。[openapi.yaml:141](<repo>/contracts/openapi/openapi.yaml:141) · [contract-slice.json:523](<repo>/contracts/generated/slices/reserve-equipment/contract-slice.json:523)
- **severity**: medium
- **claim**: 成立応答が返す備品・社員の情報は ID だけで、結果部品が必須とする備品名と氏名を応答から直接渡せない。
- **evidence**: 受入シナリオは「プロジェクターA」「社員A」の表示を確認する。`ReservationResult` は `equipmentName` と `employeeName` を描画する。一方、201の `Reservation` には `equipment_id` と `employee_id` があり、名称の項目はなく、追加プロパティも禁止されている。[受入シナリオ:26](<repo>/features/uc/reserve-equipment.feature:26) · [表示部品:11](<repo>/packages/ui/components/domain/ReservationResult.tsx:11) · [応答スキーマ:424](<repo>/contracts/openapi/openapi.yaml:424)
- **why_raised**: 予約が成立しても、201を受け取った画面は、日付の項目名を変換するだけでは結果欄を埋められない。表示には、選択時に取得した2つの一覧から応答の ID に対応する名称を引く処理が必要になる。
- **suggested_fix**: 現行の応答を保つなら、201の説明に、返却された ID を `listEquipment`・`listEmployees` の `id` と照合して各 `name` を表示する手順を明記する。201単独で表示する設計なら、成功スキーマと例に `equipment_name`・`employee_name` を加える。

## (3) below-threshold

- P1 low DB待ちを5秒で打ち切った場合は既存の `500 / INTERNAL_ERROR` で表せるが、500の説明にはこの発生条件が明記されていない。[ADR 0014:23](<repo>/docs/adr/0014-idempotency-and-retry.md:23) · [openapi.yaml:547](<repo>/contracts/openapi/openapi.yaml:547)

Codex session ID: 01a215ab-b470-7211-bc54-fec2f6e11b47
Resume in Codex: codex resume 01a215ab-b470-7211-bc54-fec2f6e11b47
