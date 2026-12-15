---
id: "0011"
title: "エラーはコード付きの Problem の JSON で返し、DB の違反を業務のエラーに変える"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
scope: [app]
confidence: medium
rules:
  - scope: common
    text: "エラーの応答は Content-Type application/problem+json で、type・title・status・detail・code・trace_id の 6 つの項目を必ず持つ。code は大文字の英語の snake_case の業務のエラーのコードにする"
  - scope: common
    text: "エラーのコードと status の対応は次のとおり: VALIDATION_ERROR 400 (必須が無い・形式が違う)、INVALID_PERIOD 422 (終了日が開始日より前)、UNKNOWN_EQUIPMENT 422 (備品がいない)、UNKNOWN_EMPLOYEE 422 (社員がいない)、RESERVATION_OVERLAP 409 (同じ備品で期間が重なる予約がある)、NOT_IMPLEMENTED 501、INTERNAL_ERROR 500"
  - scope: tier:backend
    text: "業務のエラーは domain か usecase で、コード付きの Go の error 型 (domain.Error) として作る。handler が、コードから status と Problem の本文に変える。業務のエラーで 500 を返さない"
  - scope: tier:backend
    text: "予約の判定の順番は、1. 入力の形 (handler)、2. 期間の正しさ (domain の NewPeriod)、3. 備品と社員がいるか (usecase)、4. 同じ内容の送り直しか (usecase)、5. 期間の重なり (usecase の事前の確認と DB の排他の制約) とする。5 で重なる予約を見つけたときも、同じ社員・備品・開始日・終了日なら送り直しとして成立済みの予約を返す (冪等性の決定)"
  - scope: tier:backend
    text: "「いない」の業務のエラー (UNKNOWN_EQUIPMENT・UNKNOWN_EMPLOYEE) は usecase が store の読み出しの結果から作る"
  - scope: tier:backend
    text: "store は PostgreSQL の SQLSTATE を次の業務のエラーに変える: 23P01 (排他の制約の違反) を RESERVATION_OVERLAP、23503 (外部キーの違反) を制約の名前で UNKNOWN_EQUIPMENT か UNKNOWN_EMPLOYEE。ほかの SQLSTATE はシステムのエラーとして包む"
  - scope: tier:backend
    text: "システムのエラーの詳細 (スタック・SQL・DB の文) を応答に出さない。応答は INTERNAL_ERROR と汎用の文と trace_id だけにする。ログには、ログの決定がすべてのログに求める共通の項目 (time・level・msg・trace_id・handler) を必ず入れる。エラーの詳細は、共通の項目に加えて op・err_kind・sqlstate (PostgreSQL が SQLSTATE を返したときだけ) だけを残し、元のエラーの文は残さない"
  - scope: tier:backend
    text: "trace_id は要求ごとに API が作る (要求のヘッダ X-Request-Id があればその値を使う)。応答のヘッダ X-Request-Id とエラーの本文とログに同じ値を入れる"
  - scope: tier:frontend
    text: "画面は、エラーの本文の code で分岐して理由を表示する。RESERVATION_OVERLAP は「重なる予約がある」こと、INVALID_PERIOD は「期間の指定が誤っている」ことを表示する。detail の文をそのまま画面に出さない"
---

# 背景

受入基準は、重なる予約があるときと、期間の指定が誤っているときに、それぞれの理由を画面に表示することを求めている (SPEC-001-01)。
同時に届いた申込みの重なりは、DB の排他の制約で止まる ([データストアの決定](0004-datastore-and-migrations.md))。
制約の違反を正しく業務のエラーに変えないと、重なる予約で 500 が返る。

# 決定

エラーは RFC 9457 の Problem の JSON で返し、業務のエラーのコードを `code` に入れる。

| code | status | いつ |
|---|---|---|
| `VALIDATION_ERROR` | 400 | 必須の項目が無い・日付の形式が違う |
| `INVALID_PERIOD` | 422 | 終了日が開始日より前 |
| `UNKNOWN_EQUIPMENT` | 422 | 指定した備品がいない |
| `UNKNOWN_EMPLOYEE` | 422 | 指定した社員がいない |
| `RESERVATION_OVERLAP` | 409 | 同じ備品で期間が重なる予約がある |
| `NOT_IMPLEMENTED` | 501 | まだ機能が無い入口 |
| `INTERNAL_ERROR` | 500 | DB の失敗など、想定外のこと |

予約の判定は、次の順に行う。

1. 入力の形を確かめる (handler)
2. 期間が正しいかを確かめる (domain)
3. 備品と社員がいるかを確かめる (usecase)
4. 同じ内容の送り直しかを確かめる (usecase。[冪等性の決定](0014-idempotency-and-retry.md))
5. 期間の重なりを確かめ、記録する (usecase と DB の排他の制約)

5 で重なる予約を見つけても、それが同じ社員・備品・開始日・終了日なら、断らずに成立済みの予約を返す。
同じ内容の要求が同時に届いたときに、後の要求が 4 を通った後で先の予約を見つけるためである。

DB の違反は、store が業務のエラーに変える。

| SQLSTATE | 業務のエラー |
|---|---|
| `23P01` (排他の制約の違反) | `RESERVATION_OVERLAP` |
| `23503` (外部キーの違反) | 制約の名前で `UNKNOWN_EQUIPMENT` か `UNKNOWN_EMPLOYEE` |
| そのほか | システムのエラー (`INTERNAL_ERROR`) |

# 却下した案

- 業務のエラーを Go の panic で投げる: 呼ぶ側が扱いを忘れても、コンパイルで気づけない。
- エラーの本文を独自の形にする: 標準の Problem の形なら、通知の側の道具も読みやすい。
- 期間の誤りを 400 にする: 形は正しく、業務のルールに反しているので 422 にする。

# 影響

- 契約の担当は、エラーの例に `code` を書けば、契約テストが `code` まで照合する
- 判定の順番が決まっているので、終了日が開始日より前で、かつ重なる予約もある指定には `INVALID_PERIOD` を返す
- 外部キーの制約の名前は、移行ファイルと store の対応表でそろえる
