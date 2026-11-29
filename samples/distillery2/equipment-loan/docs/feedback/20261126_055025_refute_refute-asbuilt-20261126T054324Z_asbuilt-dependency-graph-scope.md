---
kind: plugin
title: 全体の依存図が、載せた範囲と Go の検査を示さない
from_uc: reserve-equipment
status: open
created: "2026-11-29T00:34:15Z"
workaround: true
---

archGraph.js は dependency-cruiser の結果だけを図にする。Go の api の依存は図に無く、図の説明にも載せた範囲が無い。Go の向きは archcheck が検査しているが、依存図から辿れない。

## 根拠

docs/as-built/_system/dependency-graph.md の 5 行。gates.json の 98 行に「archcheck: 4 件の決まりで、8 個のパッケージに違反なし」。docs/adr/0003-layers.md の 63 行。レビューの指摘 7

## 推奨の直し方

依存図の説明に「dependency-cruiser が読んだ範囲 (Web 側の import)」と書く。決定の記録が別の言語の検査コマンドを持つときは、そのコマンドと最終ゲートの結果を同じページに出す

## リポの中での回避

要約ブロック「課題」の 9 行目 (全体の依存図は、Web の import だけを載せる) に、Go の向きは archcheck が検査し違反なしだったことを書いた
