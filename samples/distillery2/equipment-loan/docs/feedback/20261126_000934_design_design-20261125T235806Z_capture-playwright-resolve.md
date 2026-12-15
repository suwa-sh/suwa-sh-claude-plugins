---
kind: plugin
title: 撮影のスクリプトが部品一式の playwright を見つけない
source: "handoff:design"
workaround: true
from_uc: null
status: open
created: "2026-11-26T00:09:34Z"
---

captureStories.js は playwright をリポのルートと git のルートからだけ探す。手順書は docs/design の中だけに道具を入れるよう求めるので、docs/design/storybook-app に入れた playwright が --cwd . では見つからない

## 根拠

skills/d2-common/scripts/lib/resolveDep.js の探索先が cwd・git のルート・プラグインだけで、--storybook-dir を含まない

## 推奨の直し方

captureStories.js が playwright を探す先に --storybook-dir を足す

## リポの中での回避

先に --cwd . --build-only でビルドし、次に --cwd docs/design/storybook-app --storybook-dir . --build-dir ../../../.distillery/logs/storybook-static --out ../screenshots で撮影を回す (今回は、この後でブラウザの実体が無く撮影できず、目視未実施)
