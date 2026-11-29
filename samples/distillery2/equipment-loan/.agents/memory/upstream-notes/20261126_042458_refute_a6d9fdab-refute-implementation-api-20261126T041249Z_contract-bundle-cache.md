---
kind: rule
title: 契約のまとめの変更でも契約テストが前の成功を再利用する
target_step: decide
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: reserve-equipment
status: open
created: "2026-11-26T04:24:58Z"
---

契約のまとめだけを変えても、契約テストは前の成功を再利用する。契約のまとめ (contracts/generated/) は Go のモジュール (apps/api) の外にあり、go test は結果の再利用の判定で、モジュールの外のファイルを確かめ直さない。記憶の指摘「契約テストのコマンドが前の成功を再利用する」は、契約のまとめを変えると再実行されると前提に書くが、この前提は成り立たない。直し方は記憶の指摘と同じである。

## 根拠

レビューの指摘 3 (reviews/implementation-api/1/round1.md)。Go の test.go の結果の再利用の判定 (https://github.com/golang/go/blob/go1.26.0/src/cmd/go/internal/test/test.go#L1878-L1885)。.distillery/runs/reserve-equipment/reports/gates.json の 190 行の contracttest (cached)。記憶の指摘 .agents/memory/upstream-notes/20261126_011059_refute_bb150cef-refute-foundation-20261126T005416Z_contract-test-cache.md。

## 推奨の直し方

決定の記録 (docs/adr/0013-machine-checks.md) の api の契約テストのコマンドに -count=1 を付け、実行設定と一括チェックを作り直す。

## 置いた前提

契約のまとめだけを変えたときは、契約テストが前の成功を再利用する。契約のまとめを変えた後の確かめは、試し回しの前に Go のテストのキャッシュを消すか、-count=1 を付けて回す。移行ファイル (apps/api/migrations/) を変えたときは、モジュールの中なので再実行される。
