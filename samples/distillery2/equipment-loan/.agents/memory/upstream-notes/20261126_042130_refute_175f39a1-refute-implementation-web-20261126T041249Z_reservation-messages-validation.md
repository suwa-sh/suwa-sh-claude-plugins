---
kind: foundation
title: 予約の知らせに、入力の誤りと結果不明の文が無い
target_step: foundation
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: reserve-equipment
status: open
created: "2026-11-26T04:21:30Z"
---

予約の知らせの共通部品は、VALIDATION_ERROR と届かなかった失敗に、既定の「予約できませんでした」を出す。既定の文は「時間をおいて、もう一度押す」と案内する。VALIDATION_ERROR は入力を直さない限り、送り直しても同じ 400 になる。届かなかった失敗は、予約が成立したかどうかが分からない。

## 根拠

packages/ui/components/domain/reservationMessages.ts の default の分岐。契約の VALIDATION_ERROR の範囲 (日付が YYYY-MM-DD の形でない。例 10000-01-01)。予約の欄 (packages/ui/components/domain/ReservationForm.tsx) は日付の欄に上限を付けず、5 桁の年をそのまま送る。レビューの指摘 1 と 2 (.distillery/runs/reserve-equipment/reviews/implementation-web/1/round1.md)

## 推奨の直し方

reservationMessages.ts に 2 つの文を足す。VALIDATION_ERROR には「入力を確かめて直してください」と出す。届かなかった失敗には「予約が成立したか確かめられませんでした。同じ内容でもう一度押すと確かめられます」と出す。予約の欄の開始日と終了日に、4 桁の年に収まる上限を付ける

## 置いた前提

VALIDATION_ERROR と届かなかった失敗には、今の共通部品の既定の文をそのまま出す。届かなかった失敗では、欄の値を残すので、同じ内容で送り直せる。送り直しは成立済みの予約を返すので、成立したかを確かめられる
