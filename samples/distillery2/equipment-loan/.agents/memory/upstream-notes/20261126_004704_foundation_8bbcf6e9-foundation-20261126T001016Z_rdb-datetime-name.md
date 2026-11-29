---
kind: rule
title: 記録した時刻の型の名前が決定と契約で違う
target_step: decide
source: "handoff:foundation"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T00:47:04Z"
---

データストアの決定は、契約の型 date-time を timestamptz に対応させると書く。契約のまとめは、記録した時刻の列 (reservations.created_at) の型を datetime と書く。

## 根拠

docs/adr/0004-datastore-and-migrations.md の最後の決まりと、contracts/generated/rdb-schema.bundle.yaml の created_at。

## 推奨の直し方

データストアの決定の型の対応に、datetime を timestamptz に対応させる 1 語を足す。

## 置いた前提

表の契約テストは、datetime と date-time の両方を timestamp with time zone に対応させる (docs/foundation/conventions.md の F4)。
