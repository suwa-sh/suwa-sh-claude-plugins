---
id: "0003"
title: テスト方針
status: accepted
scope: [testing]
nfr_refs: []
capabilities: { browser: false }
testing: { steps: typescript }
rules:
  - scope: testing
    text: "I/O 境界は pglite の実体で検証する。"
---

# テスト方針

受入はブラウザ off (API ドライバ)。DB は pglite。
