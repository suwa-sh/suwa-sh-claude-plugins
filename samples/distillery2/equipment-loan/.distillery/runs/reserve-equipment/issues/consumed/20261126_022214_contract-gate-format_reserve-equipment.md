---
kind: contract
target_step: contract
title: 契約の段が書いた openapi.yaml が整形の検査で落ちる
source: "gate:static"
from_uc: reserve-equipment
status: open
created: "2026-11-26T02:22:14Z"
---

tier の段の後のゲート (static の format) が、`contracts/openapi/openapi.yaml` 1 件だけで落ちた。指摘は prettier の `Incorrect formatting`。

## 根拠

- `runGates.js --uc reserve-equipment --tiers web,api --upto unit` の static の format の出力 (`.distillery/runs/reserve-equipment/reports/gates.json`)
- このファイルを base 以降に変えた commit は `impl(reserve-equipment): contract` だけである (基盤の受理では一括チェックを絞らずに通していた)

## 直し方の案

契約の担当が、実行設定の `commands.format` を自分が変えたファイルに回して exit 0 にする (中身は変えずに整形だけを直す)。
