---
kind: plugin
title: Scenario Outline の例が、名前で 1 本にまとめられる
from_uc: reserve-equipment
status: open
created: "2026-11-29T00:34:15Z"
workaround: true
---

抽出はシナリオを feature と名前で 1 本にまとめる。Scenario Outline の例 (同じ名前) も 1 本になり、結果の表は 14 本、付録は 14 行になる。UC のゲートが実行したのは 18 件で、例ごとの成否を付録から照らせない。

## 根拠

extractAsBuilt.js の mergeScenarios (257 行の key が feature と name)。reports/uc-bdd.json の要素は 18 件。gates.json の 261 行の 18 scenarios (18 passed)。features/uc/reserve-equipment.feature の 83 行と 103 行の Examples

## 推奨の直し方

まとめる鍵に、シナリオの行 (例の行) を足す。結果の表は「定義 n 本、例に展開して m 件」の形で出す

## リポの中での回避

要約ブロック「課題」の 8 行目 (シナリオ 14 本は、名前でまとめた数である) に、定義 14 本と例に展開した 18 件と、すべて pass であることを書いた
