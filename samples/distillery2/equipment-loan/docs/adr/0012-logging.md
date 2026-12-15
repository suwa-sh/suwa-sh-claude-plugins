---
id: "0012"
title: "ログは JSON の 1 行で出し、氏名と要求の本文を出さない"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["C.6.1.1", "E.6.1.1", "E.7.1.1"]
scope: [app]
confidence: medium
rules:
  - scope: tier:backend
    text: "ログは log/slog の JSON の 1 行で標準出力に出す。time・level・msg・trace_id・handler の項目を必ず持つ"
  - scope: tier:backend
    text: "handler の包みが、要求ごとに始まりと終わりを info で出す (method・path・status・所要時間の ms)"
  - scope: tier:backend
    text: "予約の成立は usecase が info で出す (reservation_id・equipment_id・employee_id・start_date・end_date)。重なりと期間の誤りで断ったときも info で出す"
  - scope: tier:backend
    text: "システムのエラー (INTERNAL_ERROR) は error で出す。共通の項目 (time・level・msg・trace_id・handler) に加えて、失敗の中身を op (失敗した操作の名前。例 store.InsertReservation)・err_kind (db_timeout・db_unavailable・db_error・unexpected のどれか)・sqlstate (PostgreSQL のエラーのときだけ。PgError の Code) の項目で示す。trace_id は応答のエラーの本文と同じ値にする"
  - scope: tier:backend
    text: "元のエラーの文 (err.Error() や DB の道具のメッセージ) は、ログにそのまま出さない。接続の失敗の文には接続先やユーザ名が入りうるためである"
  - scope: tier:backend
    text: "domain はログを出さない。store は DB の失敗をエラーで返し、自分ではログを出さない"
  - scope: common
    text: "社員の氏名・要求と応答の本文の全体・DB の接続先の文字列 (パスワードを含みうる) をログに出さない。社員は employee_id で示す"
  - scope: tier:frontend
    text: "画面はログを集めない。予期しない失敗だけを console.error に出す"
---

# 背景

ログインが無いので、だれが予約したかは予約の記録の社員 ID でしか追えない (非機能グレード E.7.1.1)。
社員情報には氏名がある (情報.tsv)。
ログの保管の期間は 3 か月を仮置きしており、保管そのものは配備の側が行う (非機能グレード C.6.1.1)。

# 決定

- API のログは、log/slog の JSON の 1 行で標準出力に出す
- 必ず持つ項目は `time`・`level`・`msg`・`trace_id`・`handler` とする
- 層ごとに出すものを分ける

| 層 | 出すもの | レベル |
|---|---|---|
| handler の包み | 要求の始まりと終わり・status・所要時間 | info |
| usecase | 予約の成立・断った理由 (重なり・期間の誤り) | info |
| handler (エラーの変換) | システムのエラー | error |
| domain・store | 出さない | — |

- 氏名・本文の全体・接続先の文字列は出さない。社員は `employee_id` で示す

システムのエラーは、共通の項目に加えて次の項目で示す。
元のエラーの文は出さない。

| 項目 | 中身 |
|---|---|
| `op` | 失敗した操作の名前 (例 `store.InsertReservation`) |
| `err_kind` | `db_timeout`・`db_unavailable`・`db_error`・`unexpected` のどれか |
| `sqlstate` | PostgreSQL のエラーのときだけ、その SQLSTATE |

元のエラーの文は、接続の失敗のときに接続先やユーザ名を含みうるので出さない。

# 却下した案

- テキストのログ: 保管の側で検索や集計がしにくい。
- 元のエラーの文から接続先などを取り除いて残す: 取り除く対象の漏れを検査で見つけにくい。
- 監査用のログを別の表に残す: ログインが無く、操作した人を確かめられない。予約の記録そのものが社員 ID を持つ。

# 影響

- trace_id で、画面のエラーの表示と API のログを結びつけられる
- ログの保管と検索の仕組みは、このリポの外 (配備の側) に要る
