---
kind: plugin
title: 撮影の一覧の文書が整形の対象外の一覧に無い
source: "handoff:foundation"
workaround: true
from_uc: null
status: open
created: "2026-11-26T00:47:04Z"
---

画面部品の撮影のスクリプト (captureStories.js) が書く docs/design/screenshots/index.md が、整形の検査 (prettier) で落ちる。distillery2 が作るファイルなのに、整形と lint の対象から外すファイルの一覧 (generated-files.md) に無い。

## 根拠

skills/d2-design/scripts/captureStories.js の 118〜123 行が index.md を書く。受理の検査の gates (static) の format が、このファイル 1 件だけで落ちた。

## 推奨の直し方

generated-files.md の一覧に docs/design/screenshots/index.md を足すか、captureStories.js が prettier の書式で書く。

## リポの中での回避

.qlty/qlty.toml の生成物の [[exclude]] (整形器と lint の検査器だけ) の file_patterns に docs/design/screenshots/index.md を足した。秘密情報の検出からは外していない。
