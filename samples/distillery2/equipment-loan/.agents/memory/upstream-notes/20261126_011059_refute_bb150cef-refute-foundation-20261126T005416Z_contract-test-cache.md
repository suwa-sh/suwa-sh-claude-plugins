---
kind: rule
title: 契約テストのコマンドが前の成功を再利用する
target_step: decide
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T01:10:59Z"
---

契約テストのコマンドは、go test の結果の再利用 (キャッシュ) を止めない。キャッシュの鍵は、テストの中で開いたファイルと読んだ環境変数で、DB の中身は鍵に入らない。基盤では、契約テストが移行ファイルも読むようにした。写しで、移行ファイルか契約のまとめを変えると再実行されることを確かめた。DB を手で変えたときは、まだ前の成功を再利用する。

## 根拠

docs/adr/0013-machine-checks.md の checks.tiers.api.contract.cmd。.distillery/logs/checkFoundation-2.json の一括チェックの記録に、空の DB の用意と移行の後で contracttest (cached) が出ている。go help test の「-count=1 がキャッシュを止める慣用の書き方」。

## 推奨の直し方

契約テストのコマンドを go -C {dir} tool gotestsum --junitfile {report} -- -count=1 ./contracttest/... にし、実行設定と一括チェックを作り直す。

## 置いた前提

契約テストは、開くと鍵に入るように、移行ファイル (apps/api/migrations/) の一覧と中身を毎回読む (contracttest の openPool)。移行ファイルか契約のまとめを変えたときは再利用しない。
