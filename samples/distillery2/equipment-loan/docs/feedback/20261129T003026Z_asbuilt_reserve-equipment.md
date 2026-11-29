---
kind: requirement
title: API 単体 92/92 も前の成功の再利用である
from_uc: reserve-equipment
status: open
created: "2026-11-29T00:34:15Z"
target_step: requirements
---

## 背景

最終ゲートの API 単体テストは、4 つのパッケージ (domain・usecase・store・handler) がすべて (cached) だった。
記録の証跡の 92/92 は、前の成功の再利用であることを示さない。
記憶の指摘で `-count=1` を足すとしたのは、契約テストのコマンドだけである。

## 今の実装

- 単体のコマンドに `-count=1` が無い
- 前日と翌日を使う単体テストは、実行日で日付を決める
- go test のキャッシュは、実行日が違っても再実行しない

## 対処の案

- 決定の記録の単体のコマンドに `-count=1` を足し、実行設定と一括チェックを作り直す
- それまでは、92/92 を最終ゲートの日の確かめに使わない

## 根拠

- .distillery/config.yaml:31
- apps/api/internal/usecase/reserve_equipment_test.go:100
- .distillery/runs/reserve-equipment/reports/gates.json:139
