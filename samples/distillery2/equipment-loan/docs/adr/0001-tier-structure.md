---
id: "0001"
title: "画面のティアと API のティアを 1 つずつ置く"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["B.1.1.1", "B.3.1.1", "E.10.1.1"]
scope: [system]
confidence: high
delivery: local
tiers:
  - id: web
    dir: apps/web
    kind: frontend
    lang: typescript
    provides: []
    consumes: []
  - id: api
    dir: apps/api
    kind: backend
    lang: go
    provides: []
    consumes: []
datastore_owner: api
rules:
  - scope: common
    text: "画面 (apps/web) は API (apps/api) のコードを読み込まない。API とは HTTP の契約だけでつながる"
    arch_test:
      from: "apps/web/**"
      to: "apps/api/**"
      effect: forbid
      level: tier
  - scope: common
    text: "画面も部署チャット通知も、同じ 1 つの API を呼ぶ。画面だけのための API や、通知だけのための API を別に作らない"
  - scope: common
    text: "API の入口のパスは /api/ から始め、資源の名前は小文字の英語の複数形 (kebab-case) にする。例: /api/reservations、/api/employees、/api/equipment (数えられない名詞はそのまま)"
  - scope: common
    text: "作成が成立した要求には 201 を返し、本文に作成した資源を入れる。一覧の取得は 200 と配列を返し、該当が無ければ空の配列を返す"
  - scope: common
    text: "要求と応答の JSON の項目名は snake_case にする。日付は時刻を持たない YYYY-MM-DD の文字列で受け渡す"
  - scope: tier:frontend
    text: "画面は API を同じ origin の相対パス /api で呼ぶ。開発とテストでは、画面の配信の道具の proxy が /api を API のティアへ渡す。API の宛先を画面のコードに書き込まない"
  - scope: tier:backend
    text: "API は待ち受けの port を環境変数 PORT (無ければ 8080) で、DB の接続先を環境変数 DATABASE_URL で受け取る。ほかの起動の設定を足すときも環境変数で受け取る"
  - scope: common
    text: "main への取り込みは手元で行う (取り込みの方式は local)。GitHub に置かないので PR は作らない"
---

# 背景

要望の構成の前提が、画面のティア 1 つ (TypeScript) と HTTP の API のティア 1 つ (Go) を求めている (SPEC-003-01、SPEC-003-02)。
画面も部署チャット通知も、同じ API を呼ぶ。
利用者は社内の社員 30 人ほどで、外部システムは社内の部署チャット通知の 1 つだけである (非機能グレード B.1.1.1・E.10.1.1)。

# 決定

ティアを 2 つ置く。

| ティア | フォルダ | 種類 | 言語 | 役割 |
|---|---|---|---|---|
| web | `apps/web` | frontend | TypeScript | 社員が備品の貸出を予約する画面 |
| api | `apps/api` | backend | Go | 予約の受付と、貸出開始の予約一覧の取得。DB の移行ファイルも持つ |

- API は 1 つのプロセスのモノリスにする。業務が 1 つで UC も 2 つしかない
- 画面は、同じ origin の `/api` を呼ぶ。開発とテストでは、画面の配信の道具の proxy が API へ渡す
- 部署チャット通知は、API の `/api/...` を直接呼ぶ。通知の側の接続先の設定は、このリポの外で行う
- API Gateway・IdP・worker は置かない
- main への取り込みは手元で行う (`delivery: local`)

# 却下した案

- 通知のための API を別のティアにする: 要求が「同じ API を呼ぶ」と定めている (SPEC-003-02)。
- worker を置いて通知を送る: 通知を送るのは部署チャット通知の側で、このシステムは一覧を返すだけである。
- API Gateway を置く: 社内だけ・画面 1 つで、置く条件 (社外の利用者・複数の画面・IP 制限) に当たらない。
- 画面に API の URL を環境変数で埋め込む: 環境ごとに画面を作り直すことになる。同じ origin の相対パスなら作り直しが要らない。

# 影響

- 画面のティアと API のティアの間は、HTTP の契約だけになる。依存の向きの検査が、画面から API のコードの読み込みを止める
- 本番で画面と API を同じ origin に並べる配備の仕組みは、このリポの外 (配備の側) に要る
- PR の CI が無いので、取り込む前の検査は手元の一括チェックで回す
