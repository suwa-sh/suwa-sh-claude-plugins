---
id: "0001"
title: ティア構成
status: accepted
scope: [system]
nfr_refs: []
tiers:
  - { id: backend-api, dir: apps/backend-api, kind: backend, lang: typescript, provides: [api], consumes: [db] }
  - { id: frontend, dir: apps/frontend, kind: frontend, lang: typescript, provides: [], consumes: [api] }
  - { id: worker, dir: apps/worker, kind: worker, lang: typescript, provides: [], consumes: [events, db] }
datastore_owner: backend-api
# 検査のコマンド (0.5.0: 言語ごとの既定は無いので、明示で書く。0.4.0 までの TypeScript の既定と同じコマンド)
checks: {"repo":{"generate":"none","format":{"cmd":"npx biome format ."},"lint":"qlty","security":["secrets"],"arch":"dependency-cruiser","uc_bdd":"cucumber-js","acceptance_api":"cucumber-js","acceptance_browser":"cucumber-js"},"tiers":{"*":{"format":{"cmd":"npm run format:check -w {dir}"},"lint":{"cmd":"npm run lint -w {dir}"},"build":{"cmd":"npm run build -w {dir}"},"test":{"cmd":"npm run test -w {dir} -- --run --reporter=json --outputFile={report}","report":"vitest-json","files":["src/**/*.test.ts","src/**/*.test.tsx"]},"contract":{"cmd":"npm run test:contract -w {dir} -- --run --reporter=json --outputFile={report}","report":"vitest-json","files":["test/contract/**"]},"security":[{"cmd":"npm audit -w {dir} --audit-level=high --omit=dev"},"sast"]}},"test_db":"none","ci":{"setup":[]}}
rules:
  - scope: common
    text: "全ティアは契約型 (packages/contracts) を直接編集しない。"
---

# ティア構成

backend-api / frontend / worker の 3 ティア。datastore_owner は backend-api。
