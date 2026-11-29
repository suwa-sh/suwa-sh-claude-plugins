---
kind: rule
title: 表の契約に既定値と排他の制約の欄が無い
target_step: decide
source: "handoff:contract-skeleton"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T00:06:37Z"
---

表の契約の形に既定値と排他の制約の欄が無く、テスト方針の決定の 2 つの決まりを同時には守れない。1 つ目の決まりは、表の契約テストに既定値と排他の制約の照合を求める。2 つ目の決まりは、期待する値を書き写さず、契約のまとめを読んで照合せよと定める。

## 根拠

docs/adr/0006-testing-strategy.md の rules (DB の契約テストは既定値・排他の制約を確かめる、期待する値を書き写さない)。表に書けるキーは contract-registry.md の「表の書き方」の 6 つだけで、列に既定値の欄が無い。

## 推奨の直し方

テスト方針の決定に例外を 1 つ足す。既定値と排他の制約だけは、契約の表と列の説明に書いた値を、契約テストが固定の写しとして持ってよいとする。

## 置いた前提

表と列の説明に、決まった言い方で書いた。排他の制約の名前は reservations_no_overlap で、定義は EXCLUDE USING gist (equipment_id WITH =, daterange(start_date, end_date, '[]') WITH &&)。外部キーの名前は reservations_equipment_id_fkey と reservations_employee_id_fkey。既定値は各表の id が gen_random_uuid()、reservations.created_at が now()。DB の契約テストは、この 3 種類だけをテストの中に写して照合する。ほかの項目 (列・型・NULL 可否・主キー・列挙値・外部キー) は契約のまとめを読んで照合する。
