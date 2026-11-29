## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|---|---|---|---|
| P1 | シナリオ・決定との縦の整合 | CONCERN | 指摘 1 | 予約成立、期間の境界、同時申込み、送り直しは契約で表せる。ADR が定めた DB 待ち打切り時の応答条件が抜けている。 |
| P2 | 例どうしの横の整合 | PASS | — | 全13件の応答例をメソッド、URL、本文、ヘッダ、fixture で照合した。新規と再送は fixture、成功とメディアタイプ不正は `Content-Type` で区別でき、同じ条件に異なる結果を割り当てた例はない。 |
| P3 | 他の UC の契約 | PASS | — | `main` の UC 索引は `ucs: []`、OpenAPI は `paths: {}`。共有型も比較し、変更の影響を受けるマージ済みの業務 UC はなかった。 |
| P4 | RDRA の情報との整合 | PASS | — | RDRA の「貸出予約」「備品」「社員情報」の属性と関連が、API の型、DB の3表、2本の外部キーに対応する。予約状態は `reserved`、重なり判定の単位は備品 ID で一致する。 |
| P5 | 画面部品との整合 | CONCERN | 指摘 2 | 重複、期間逆転、備品不在、社員不在の4つのコードは画面の別々の文言に対応する。日付形式の 400 だけは、入力を直す必要があるのに再送を案内する。 |

## (2) 指摘

### 指摘 1

- **perspective**: P1
- **対象**: [contracts/openapi/openapi.yaml:327](<repo>/contracts/openapi/openapi.yaml:327) の `createReservation` の 500 応答と、[同ファイル:610](<repo>/contracts/openapi/openapi.yaml:610) の `InternalError`
- **severity**: medium
- **claim**: 予約要求の DB 待ちを5秒で打ち切った場合に `500 / INTERNAL_ERROR` を返す条件が、契約に記載されていない。
- **evidence**: ADR 0014 とバックエンド開発ルールは、要求ごとの DB 待ちを5秒で打ち切り、`INTERNAL_ERROR` を返すと明記する。OpenAPI の 500 応答は「DB の失敗など、想定外のこと」とだけ説明し、bundle と UC スライスにも打切り条件はない。[ADR 0014:23](<repo>/docs/adr/0014-idempotency-and-retry.md:23)・[バックエンド開発ルール:129](<repo>/docs/rules/tier-backend.md:129)
- **why_raised**: 同時申込みで DB のロック待ちが続いたとき、契約だけを使う実装者やテスト担当者は、5秒で 500 を返す実装と、待ち続けて後から 201 や 409 を返す実装を区別できない。
- **suggested_fix**: `createReservation` の説明に「1要求の DB 待ちは5秒で打ち切り、打切り時は `500 / INTERNAL_ERROR` を返す」と追記し、bundle と UC スライスに反映する。

### 指摘 2

- **perspective**: P5
- **対象**: [contracts/openapi/openapi.yaml:222](<repo>/contracts/openapi/openapi.yaml:222) の `validation_bad_date` と、[reservationMessages.ts:40](<repo>/packages/ui/components/domain/reservationMessages.ts:40) の既定メッセージ
- **severity**: medium
- **claim**: 日付の形式や年の範囲で予約を拒否したとき、画面は「時間をおいて、もう一度『予約する』を押してください」と案内する。同じ入力を再送しても、この 400 は解消しない。
- **evidence**: 契約は年を `0001`～`9999` に限定し、範囲外を `400 / VALIDATION_ERROR` とする。予約フォームの日付欄には `max` がなく、`reservationErrorMessage` には `VALIDATION_ERROR` の分岐がない。この組み合わせは基盤の保留課題にも記録されている。[日付の契約:460](<repo>/contracts/openapi/openapi.yaml:460)・[予約フォーム:99](<repo>/packages/ui/components/domain/ReservationForm.tsx:99)・[保留課題:13](<repo>/.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md:13)
- **why_raised**: たとえば社員が5桁の年を送った場合、案内どおりに待って押し直しても予約できず、日付を直せば進めることが伝わらない。
- **suggested_fix**: 共通部品で `VALIDATION_ERROR` を受けたときは入力の確認を案内し、日付欄にも契約と同じ年の上限を設定する。既存のエラーコードで対応できる。

## (3) below-threshold

- P2 low 本文上限の例は社員 ID も UUID 形式に違反するため、他の要求例とは区別できるが、容量超過だけを理由に 400 になることは確かめられない。[openapi.yaml:89](<repo>/contracts/openapi/openapi.yaml:89)
- P5 low 201 本文単体には備品名と氏名がないため、成立表示には取得済み一覧との ID 照合が要る。照合方法は契約に明記されている。[openapi.yaml:164](<repo>/contracts/openapi/openapi.yaml:164)

Codex session ID: 01a21621-78cd-7d13-a23a-b5eab5f2a7eb
Resume in Codex: codex resume 01a21621-78cd-7d13-a23a-b5eab5f2a7eb
