---
id: "0004"
title: "データは PostgreSQL に持ち、移行は素の SQL を psql で流す"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["A.4.1.1", "C.1.2.1", "D.4.1.1"]
scope: [data]
confidence: medium
rules:
  - scope: common
    text: "データの置き場は PostgreSQL 14 以上の 1 つだけにする。PostgreSQL 14 に無い機能を使わない"
  - scope: common
    text: "移行ファイルは apps/api/migrations/<4 桁の連番>_<小文字とアンダースコアの名前>.sql に置く。移行は追記だけにする。main に入った移行ファイルは書き換えない・消さない・名前を変えない"
  - scope: common
    text: "移行を流すコマンドは bash scripts/db/migrate.sh。DATABASE_URL の DB に、まだ流していない移行ファイルを名前の順に psql で流す。1 つのファイルを 1 つの取引で流し、失敗したら 0 以外で終わる。何度流しても結果は同じ"
  - scope: common
    text: "流した移行の記録は、同じ DB の public.schema_migrations 表 (version の列にファイル名) に残す。この表は移行の道具だけが書き、DB の契約には載せない"
  - scope: common
    text: "テスト用の DB は bash scripts/db/test-db.sh prepare で空にして用意し、bash scripts/db/test-db.sh stop で止める。接続先は DATABASE_URL=postgresql://equipment@127.0.0.1:54329/equipment_test で、手元と CI で同じ値にする。DB は PATH かよく知られた置き場の initdb と pg_ctl で起こし、docker を使わない"
  - scope: common
    text: "表の ID の列は uuid 型で、既定値を gen_random_uuid() にする。日付の列は date 型にする"
  - scope: common
    text: "状態を表す列は text 型にし、値は小文字の英語の snake_case にする。とりうる値は CHECK 制約で縛る。貸出予約の状態の「予約済み」は reserved にする"
  - scope: common
    text: "同じ備品で期間が重なる貸出予約は、PostgreSQL の排他の制約 (EXCLUDE USING gist と、備品の ID の等号と daterange(開始日, 終了日, '[]') の重なり) で止める。最初の移行ファイルで btree_gist の拡張を CREATE EXTENSION IF NOT EXISTS で入れる"
  - scope: common
    text: "条件付きの一意の索引は使わない。重複を止めるのは主キー・外部キー・排他の制約だけにする"
  - scope: common
    text: "備品と社員のデータは、このシステムでは登録しない。開発で使う初期データは scripts/db/seed-dev.sql に置き、移行ファイルに入れない"
  - scope: common
    text: "リポが出すのは、移行ファイルと、移行を流すコマンドまで。本番の DB にいつ流すかは、このリポでは決めない"
  - scope: common
    text: "契約の列の型と DB の型は、string (format uuid) を uuid、string (format date) を date、string を text、integer を integer、date-time を timestamptz に対応させる"
---

# 背景

要望は、データを RDB (PostgreSQL) に持つと定めている (SPEC-003-03)。
情報は「貸出予約」「備品」「社員情報」の 3 つで、貸出予約が備品と社員情報を参照する。
同じ備品で期間が重なる予約を、同時の申込みでも 1 件しか成立させない (SPEC-001-01)。
手元の DB は PostgreSQL 14 (Homebrew) で、docker を前提にしない。

# 決定

データは PostgreSQL 14 以上に持つ。

| 情報 | 分類 | 表の持ち方 |
|---|---|---|
| 貸出予約 | 起きた事実 (登録した後に変えない) | 追記だけ。備品の ID・社員の ID・開始日・終了日・状態・記録した時刻 |
| 備品 | マスタ (このシステムでは変えない) | 備品の ID・備品名・備品の種類 |
| 社員情報 | マスタ (このシステムでは変えない) | 社員の ID・氏名 |

重なりの最後の砦は、DB の排他の制約にする。

- 同じ備品で、開始日と終了日の両方を含む期間 (`daterange(開始日, 終了日, '[]')`) が重なる行を、DB が受け付けない
- 同時に届いた申込みも、DB が 1 件だけを通す。登録済みの予約と重なる申込みは、すべて止まる
- 期間の重なりを `[]` (両端を含む) で比べるので、前の予約の終了日に始まる予約も重なる

移行は、素の SQL のファイルを番号順に psql で流す。

| 決めごと | 中身 |
|---|---|
| 置き場と名前 | `apps/api/migrations/0001_create_tables.sql` の形 |
| 流すコマンド | `bash scripts/db/migrate.sh` (接続先は `DATABASE_URL`) |
| 流した記録 | `public.schema_migrations` |
| テスト用の DB | `bash scripts/db/test-db.sh prepare` / `stop`。`postgresql://equipment@127.0.0.1:54329/equipment_test` |

# 却下した案

- 移行の道具 (dbmate・flyway など) を入れる: 手元に無く、グローバルに入れられない。psql はどの環境にもある。
- アプリが起動のたびに表を作る: 流した記録が残らず、本番とテストで表がずれる。
- 重なりをアプリの事前の確認だけで止める: 同時に届いた 2 件が両方とも確認を通り、両方とも記録される。
- 取引の分離の水準を SERIALIZABLE にして止める: 失敗した取引のやり直しが要る。排他の制約なら、DB が待たせて 2 件目を落とす。
- テスト用の DB を docker で起こす: 手元の psql 14 と pg_ctl で足り、docker の起動を前提にしなくて済む。

# 影響

- 重なりの判定の正本が DB の制約になる。usecase の事前の確認は、利用者に返す理由を作るためのものになる
- 排他の制約の違反 (SQLSTATE 23P01) を、業務のエラー「重なる予約がある」に変える必要がある ([エラーハンドリングの決定](0011-error-handling.md))
- 備品と社員のデータは、本番では配備の側が入れる。開発とテストでは、初期データとシナリオの前提で入れる
- 復旧の水準は前日のバックアップまで (非機能グレード A.4.1.1) にする。そのため、バックアップは日に 1 回取る (週に 1 回のフルと日ごとの差分。非機能グレード C.1.2.1)
- バックアップを取るのは配備の側で、このリポでは仕組みを作らない
