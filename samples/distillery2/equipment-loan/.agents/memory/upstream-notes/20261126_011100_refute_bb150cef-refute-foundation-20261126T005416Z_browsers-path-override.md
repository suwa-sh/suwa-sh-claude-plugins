---
kind: rule
title: ブラウザの置き場を外から渡せることが決定と違う
target_step: decide
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T01:11:00Z"
---

テスト方針と機械チェックの決定は、chromium をリポの node_modules の下に入れると決めている。基盤の部品は、PLAYWRIGHT_BROWSERS_PATH が外から渡されたときはその置き場を使う。この実行環境は外の置き場の chromium を使い、リポの node_modules の下には chromium が無いので、置き場を固定すると画面の受入を回せない。入れるときと動かすときで変数の値が違うと、入れた chromium を起動できない。

## 根拠

docs/adr/0006-testing-strategy.md の 38 行と docs/adr/0013-machine-checks.md の 91 行。scripts/setup-browsers.mjs の 10 行と features/support/browser.js の 7 行。node_modules/playwright-core/.local-browsers が無い。

## 推奨の直し方

決定に「PLAYWRIGHT_BROWSERS_PATH が渡された実行環境では、その置き場に入れて、その置き場から起動する。入れるときと動かすときは同じ値で回す」を足す。

## 置いた前提

PLAYWRIGHT_BROWSERS_PATH が無いときだけ 0 (リポの node_modules の下) にする。入れるときと動かすときは同じ値で回す (docs/foundation/conventions.md の F8)。
