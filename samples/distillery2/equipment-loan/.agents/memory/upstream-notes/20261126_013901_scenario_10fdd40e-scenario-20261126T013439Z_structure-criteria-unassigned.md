---
kind: requirement
title: 構成の前提の受入基準が、どの UC にも割り当てられていない
target_step: requirements
source: "handoff:scenario"
type: Upstream Note
postponed: true
from_uc: reserve-equipment
status: open
created: "2026-11-26T01:39:01Z"
---

画面の操作で確かめる構成の前提の受入基準が、どの UC の spec_ids にも入っていない。そのため、どの UC のシナリオもこれらの受入基準を覆わない。該当するのは次の 4 件である。SPEC-003-02 の 3 件目 (画面で成立した予約が通知の仕組みの一覧に含まれる)。SPEC-003-04 (登録の操作をせずに備品と社員を選べる)。SPEC-003-05 (ログインを求められずに予約できる)。SPEC-003-07 (社員 30 人と備品 50 点のどれも選べる)。

## 根拠

docs/requirements/use-cases.yaml の reserve-equipment の spec_ids は SPEC-001-01 だけで、SPEC-003 の仕様はどの UC の spec_ids にも無い。docs/requirements/requirements.yaml の SPEC-003-02・SPEC-003-04・SPEC-003-05・SPEC-003-07 の acceptance_criteria。

## 推奨の直し方

SPEC-003-04・SPEC-003-05・SPEC-003-07 を reserve-equipment の spec_ids に足す。SPEC-003-02 の 3 件目は、2 つの UC をまたぐ受入基準として、features/acceptance/SPEC-003-02.feature に両方の UC のタグを付けて置けるように、2 つの UC に割り当てる。

## 置いた前提

この UC のシナリオは SPEC-001-01 の受入基準 8 件だけを覆う。構成の前提の受入基準 4 件には、この UC のシナリオで @acceptance のタグを付けない。
