## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | シナリオ・決定との縦の整合 | FAIL | 指摘 1、2 | 期間の境界、同時申込み、業務エラーの判定順はシナリオと整合する。未実装時の 501 と、再送時に元の本文を返す決定の照合に欠落がある。 |
| P2 | 例どうしの横の整合 | PASS | — | 全10組の例を照合した。本文が同じ新規予約と再送は既存予約の有無で、同じ 422 の3例は日付または指定 ID で区別できる。原本・bundle・slice の操作定義も一致した。 |
| P3 | 他の UC の契約 | PASS | — | `main` の UC 索引は `ucs: []`、OpenAPI は `paths: {}`。`main` にある共有型・ヘッダ・エラー応答の定義はすべて保持されている。 |
| P4 | RDRA の情報との整合 | PASS | — | RDRA の「貸出予約」「備品」「社員情報」の属性を API と DB の3表に照合した。予約からの参照先、両端を含む期間、`reserved` の状態、値を限定しない備品の種類が一致する。 |
| P5 | 画面部品との整合 | PASS | — | 重なり・期間誤り・備品不明・社員不明の4コードは、画面部品の別々の文言に対応する。成立時の備品名と氏名は、画面が選択用に取得した一覧から解決できる。 |

## (2) 指摘

### 指摘 1

- **perspective**: P1
- **対象**: 3操作の `responses` と共通応答 `NotImplemented`。[予約作成](<repo>/contracts/openapi/openapi.yaml:254)、[社員一覧](<repo>/contracts/openapi/openapi.yaml:291)、[備品一覧](<repo>/contracts/openapi/openapi.yaml:331)
- **severity**: medium
- **claim**: 契約に掲載した3操作に、各ハンドラーの実装前に基盤が返す `501 NOT_IMPLEMENTED` が宣言されていない。
- **evidence**: F1 は「契約にあって入口がまだ無い経路」の応答を 501 と定めている。OpenAPI には対応する共通応答があるが、3操作とも参照しておらず、UC の slice に残る共通応答は `InternalError` だけである。[基盤の決めごと F1](<repo>/docs/foundation/conventions.md:7)、[共通応答の定義](<repo>/contracts/openapi/openapi.yaml:537)、[生成された slice](<repo>/contracts/generated/slices/reserve-equipment/contract-slice.json:31)
- **why_raised**: ハンドラーを順次追加する間、未実装の操作を呼ぶ結合テストやクライアントは、基盤どおりの 501 を契約外の応答として扱う。
- **suggested_fix**: 3操作の `responses` から既存の `NotImplemented` を参照し、適用条件を「その操作のハンドラーが未実装の間」と明記して再生成する。

### 指摘 2

- **perspective**: P1
- **対象**: `createReservation` の `x-test-requests.resend.expect`。[OpenAPI 原本](<repo>/contracts/openapi/openapi.yaml:106)、[bundle](<repo>/contracts/generated/openapi.bundle.yaml:532)、[UC の slice](<repo>/contracts/generated/slices/reserve-equipment/contract-slice.json:691)
- **severity**: medium
- **claim**: 再送時に元の予約と一致すべき7項目のうち、`created_at` だけが照合対象から漏れている。
- **evidence**: ADR 0014 は、成立済みの予約を「最初と同じ 201 と本文」で返すと定めている。既存予約の fixture と再送の応答例は、ともに `created_at` を `2026-11-20T00:00:00Z` としている。一方、`resend.expect` は `id` から `status` までの6項目だけを列挙する。[ADR 0014](<repo>/docs/adr/0014-idempotency-and-retry.md:13)、[fixture](<repo>/contracts/openapi/openapi.yaml:98)、[再送の応答例](<repo>/contracts/openapi/openapi.yaml:142)
- **why_raised**: API が再送のたびに応答の `created_at` を現在時刻で作り直しても、指定された6項目の照合は通る。呼び出し側には、同じ予約 ID に対して最初と異なる記録時刻が返る。
- **suggested_fix**: `resend.expect` に `created_at` を追加し、既存予約の固定値と照合する。

## (3) below-threshold

- P1 low　エラー応答6例の `trace_id` は `trace-example` で、対応する要求例には `X-Request-Id` の指定がない。例の本文を固定値まで再現するには、同じ値を要求ヘッダに指定する必要がある。[要求例](<repo>/contracts/openapi/openapi.yaml:109)、[ヘッダの決まり](<repo>/docs/foundation/conventions.md:18)
- P5 low　201 本文を `ReservationResult` に直接渡すには備品名と氏名が足りない。契約作成時の決定には、画面が取得済みの2一覧を応答の ID で引く手順があり、追加の API 呼び出しは不要である。[表示用の型](<repo>/packages/ui/components/domain/types.ts:27)、[契約の決定 D2](<repo>/.distillery/runs/reserve-equipment/handoff/contract-20261126T014349Z.yaml:11)

Codex session ID: 01a2158b-076c-72a3-bd97-27839cf78e24
Resume in Codex: codex resume 01a2158b-076c-72a3-bd97-27839cf78e24
