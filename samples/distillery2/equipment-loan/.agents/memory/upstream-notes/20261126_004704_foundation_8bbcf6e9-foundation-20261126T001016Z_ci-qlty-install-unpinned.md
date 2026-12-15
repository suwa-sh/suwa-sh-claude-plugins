---
kind: rule
title: CI の qlty の入れ方が版とハッシュを固定しない
target_step: decide
source: "handoff:foundation"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T00:47:04Z"
---

機械チェックの決定の CI の準備は、qlty を curl でその時点の最新版を取って入れる。基盤の決まりは、外から取る実行ファイルの版を固定し、ハッシュを確かめることを求める。決定に版の欄が無いので、CI の定義は決定の手順をそのまま並べた。

## 根拠

docs/adr/0013-machine-checks.md の checks.ci.setup の「qlty を入れる」(curl -fsSL https://qlty.sh | bash)。決定の影響の節も、手元の 0.618.0 と挙動が違うときは版を固定すると書いている。

## 推奨の直し方

CI の準備の qlty の手順を、版 (0.618.0) を指定して入れ、取ったファイルのハッシュを確かめる手順に書き換える。

## 置いた前提

CI の定義は、決定の CI の準備の手順を、文字を変えずに順に並べた。CI は GitHub に置くまで動かないので、版の違いは手元の一括チェックで代える。
