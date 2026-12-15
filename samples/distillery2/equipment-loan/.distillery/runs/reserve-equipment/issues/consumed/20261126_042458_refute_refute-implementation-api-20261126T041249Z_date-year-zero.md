---
kind: contract
title: 年 0000 の日付を受けるかが契約に無い
target_step: contract
source: "handoff:refute"
---

契約の Date は format date だけで、年 0000 を受けるかを決めていない。VALIDATION_ERROR にする範囲は「YYYY-MM-DD の形でないか暦に無い日」とだけ書く。記録する PostgreSQL の date は年 0000 を受け付けない。API は年 0000 を暦に無い日として 400 にした。画面が同じ基準で検査するかは、契約が決めないとそろわない。

## 根拠

contracts/generated/slices/reserve-equipment/contract-slice.json の components.schemas.Date と paths./api/reservations.post.description。レビューの指摘 4 (reviews/implementation-api/1/round1.md)。

## 推奨の直し方

createReservation の VALIDATION_ERROR にする範囲に「年が 0001 から 9999 の外の日付」を足す。Date の説明にも同じ範囲を書く。
