---
kind: contract
title: 要求のメディアタイプと本文の上限が契約に無い
target_step: contract
source: "handoff:refute"
---

契約は要求の本文を application/json と宣言する。違うメディアタイプと大きすぎる本文に返すコードと status は、契約に無い。API は本文を 64 KiB までにし、超えたら VALIDATION_ERROR の 400 にする。メディアタイプは確かめずに受ける。どちらも呼び出し側から読み取れない。

## 根拠

contracts/generated/slices/reserve-equipment/contract-slice.json の paths./api/reservations.post の requestBody と description。前提の記録 A-003 と A-004 (attempt-1/assumptions.api.yaml)。レビューの指摘 5。

## 推奨の直し方

createReservation の VALIDATION_ERROR にする範囲に、本文が 64 KiB を超えるときと、Content-Type が application/json でないときを足す。それぞれの例を 1 件ずつ足す。
