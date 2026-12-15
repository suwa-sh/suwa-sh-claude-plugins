---
kind: rule
title: 契約に無い経路と画面の一覧に無い route の扱い
target_step: decide
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: null
status: open
created: "2026-11-26T01:11:00Z"
---

テスト方針の決定は、まだ機能が無い入口に 501 と NOT_IMPLEMENTED、まだ無い画面に「準備中」を出すと決めている。契約に無い経路・メソッドと、画面の一覧に無い route に何を返すかは決めていない。エラーの決定のコードにも「見つからない」が無い。利用者 (部署のチャットの通知・社員) に見える応答と表示なので、基盤では決めない。

## 根拠

docs/adr/0006-testing-strategy.md の 64 行。docs/adr/0011-error-handling.md の 42〜50 行 (コードの一覧に 404 と 405 が無い)。apps/api/internal/app/app.go の 28 行 (/api/ の下を全部受ける)。apps/web/src/App.tsx の 12 行。

## 推奨の直し方

エラーの決定に、契約に無い経路は 404 と NOT_FOUND、契約にある経路の契約に無いメソッドは 405 と METHOD_NOT_ALLOWED を返すと足す。UI の決定に、画面の一覧に無い route は「ページが見つからない」を表示すると足す。

## 置いた前提

契約に無い経路とメソッドにも今は 501 と NOT_IMPLEMENTED を返し、画面の一覧に無い route も準備中を表示する。後の段は、このふるまいをテストの期待に書かない (docs/foundation/conventions.md の F1 と F7)。
