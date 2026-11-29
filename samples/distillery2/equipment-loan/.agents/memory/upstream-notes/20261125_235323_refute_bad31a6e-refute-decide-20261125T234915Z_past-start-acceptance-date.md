---
kind: requirement
title: 過去日の受入基準が固定の日付で、実行日により未来になる
target_step: requirements
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-25T23:53:23Z"
---

SPEC-001-01 の受入基準「今日は 2026-12-02 … 開始日が今日より前の日でも予約が成立する」は、固定の日付で書かれている。2026-12-02 より前に受入を回すと、開始日 2026-12-01 は未来の日になる。今日の日付で断る誤った画面や API でも、この受入基準を通ってしまう

## 根拠

docs/requirements/requirements.yaml の SPEC-001-01 の 7 番目の受入基準。今日は 2026-11-26 で、開始日 2026-12-01 は未来の日である

## 推奨の直し方

受入基準の Given を「開始日は実行日の前日、終了日は実行日の翌日」に書き換える。受入基準に ID を付け、決定の受入のシナリオ (@acceptance:<ID>) から指せるようにする

## 置いた前提

受入基準の「今日は 2026-12-02」は、開始日を実行日の前日・終了日を実行日の翌日に置き換えて確かめる。画面から予約する @browser のシナリオ 1 本を、この受入基準の受入のシナリオ (@acceptance) にする (0006-testing-strategy.md)
