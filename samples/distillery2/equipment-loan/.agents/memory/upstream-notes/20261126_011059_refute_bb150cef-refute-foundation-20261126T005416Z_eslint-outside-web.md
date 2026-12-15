---
kind: rule
title: ESLint の設定が画面のフォルダの中だけを見る
target_step: decide
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T01:10:59Z"
---

機械チェックの決定は、lint を qlty でリポ全体に回すと決め、同時に ESLint の設定の置き場を apps/web/eslint.config.js に決めている。この設定は画面のフォルダの外のファイルを読まないので、シナリオの step と support (features/)、補助のスクリプト (scripts/*.mjs) と cucumber.js が lint されない。どこに Node.js 用の設定を置くかは決定の記録に無く、置き場を変えると決定の決まりと食い違う。

## 根拠

docs/adr/0013-machine-checks.md の rules (整形・lint はリポ全体に対して回す / eslint は apps/web/eslint.config.js で設定する)。.qlty/qlty.toml の eslint の prefix = "apps/web"。

## 推奨の直し方

ESLint の設定をリポのルートの eslint.config.js に置き、apps/web の TypeScript (ブラウザ) と features/・scripts/・cucumber.js (Node.js) の 2 つの設定を持たせ、qlty の eslint の prefix を外す。機械チェックの決定の決まりを、その置き場に書き換える。

## 置いた前提

ESLint は apps/web の中だけに回す。features/ の step と support は、シナリオを回して誤りを見つける。
