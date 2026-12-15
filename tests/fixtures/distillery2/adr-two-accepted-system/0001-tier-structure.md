---
id: "0001"
title: "ティアは frontend / backend-api の 2 構成とする"
status: accepted
date: 2026-09-23
supersedes: []
superseded_by: null
basis: requirements@abc1234
nfr_refs: ["A.1.1"]
scope: [system, app]
confidence: high
tiers:
  - id: frontend
    dir: apps/frontend
    kind: frontend
    lang: typescript
    provides: []
    consumes: [api]
  - id: backend-api
    dir: apps/backend-api
    kind: backend
    lang: typescript
    provides: [api]
    consumes: [db]
datastore_owner: backend-api
# 検査のコマンド (言語ごとの既定は無いので、明示で書く)
checks: {"repo":{"generate":"none","format":{"cmd":"npx biome format ."},"lint":"qlty","security":["secrets"],"arch":"dependency-cruiser","uc_bdd":"cucumber-js","acceptance_api":"cucumber-js"},"tiers":{"*":{"format":{"cmd":"npm run format:check -w {dir}"},"lint":{"cmd":"npm run lint -w {dir}"},"build":{"cmd":"npm run build -w {dir}"},"test":{"cmd":"npm run test -w {dir} -- --run --reporter=json --outputFile={report}","report":"vitest-json","files":["src/**/*.test.ts","src/**/*.test.tsx"]},"contract":{"cmd":"npm run test:contract -w {dir} -- --run --reporter=json --outputFile={report}","report":"vitest-json","files":["test/contract/**"]},"security":[{"cmd":"npm audit -w {dir} --audit-level=high --omit=dev"},"sast"]}},"test_db":"none","ci":{"setup":[]}}
rules:
  - scope: common
    text: "ティアは frontend / backend-api の 2 つに分ける"
  - scope: common
    text: "frontend は backend-api の内部実装へ直接依存してはならない (API 経由で呼ぶ)"
    arch_test:
      from: "apps/frontend/**"
      to: "apps/backend-api/src/**"
      effect: forbid
      level: tier
  - scope: tier:backend
    text: "backend-api の domain 層は infrastructure 層へ依存してはならない"
    arch_test:
      from: "apps/backend-api/src/domain/**"
      to: "apps/backend-api/src/infrastructure/**"
      effect: forbid
      level: layer
---

# 背景

画面操作と API 処理がある。

# 決定

frontend / backend-api の 2 ティアに分ける。

# 却下した案

- モノリシック 1 ティア: 画面配信と API の運用要件が異なる。

# 影響

モノレポで domain / repository を共有する。
