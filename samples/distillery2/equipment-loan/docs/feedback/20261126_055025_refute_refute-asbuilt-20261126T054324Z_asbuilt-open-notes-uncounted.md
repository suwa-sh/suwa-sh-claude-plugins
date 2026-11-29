---
kind: plugin
title: 記憶に置いた指摘が、未決の課題に数えられない
from_uc: reserve-equipment
status: open
created: "2026-11-29T00:34:15Z"
workaround: true
---

抽出は run の issues だけで未決の課題を数える。この UC から記憶に置いた指摘 (upstream-notes) が open のままでも、結果の表は「未決の課題 なし」と出し、課題の表にも載らない。

## 根拠

extractAsBuilt.js の 595 行と 723 行は ctx.issues だけを見る。.agents/memory/upstream-notes/ に from_uc: reserve-equipment で status: open の指摘が 4 件ある。レビューの指摘 1 から 4 (reviews/asbuilt/1/round1.md)

## 推奨の直し方

抽出が .agents/memory/upstream-notes/ の status: open の指摘を読み、結果の表の「未決の課題」と課題の表に、記憶の指摘として件数と題名を出す

## リポの中での回避

要約ブロック「課題」の 3 行目から 7 行目 (予約できませんでした・受入基準 4 件・送り直しの例外・同じ名前・契約テストの再利用) に、記憶の指摘と根拠の位置を書いた
