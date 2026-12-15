---
id: "0003"
title: "API は 4 層、画面は 3 つのフォルダに分け、依存を内向きにする"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
scope: [app]
confidence: medium
rules:
  - scope: tier:backend
    text: "API のコードは apps/api/internal/ の handler (HTTP の受付)・usecase (UC の手順)・domain (業務のルール)・store (DB の読み書き) に置く。組み立ては internal/app、入口は cmd/api に置く"
  - scope: tier:backend
    text: "domain は、handler・usecase・store・app を読み込まない。domain は標準ライブラリだけを使う"
    arch_test:
      from: "apps/api/internal/domain/**"
      to: "apps/api/internal/{handler,usecase,store,app}/**"
      effect: forbid
      level: layer
  - scope: tier:backend
    text: "handler は store を読み込まない。DB の読み書きは usecase を通す"
    arch_test:
      from: "apps/api/internal/handler/**"
      to: "apps/api/internal/store/**"
      effect: forbid
      level: layer
  - scope: tier:backend
    text: "usecase は handler と store を読み込まない。usecase が使う読み書きの口は usecase の中に interface で書き、store がそれを満たす"
    arch_test:
      from: "apps/api/internal/usecase/**"
      to: "apps/api/internal/{handler,store}/**"
      effect: forbid
      level: layer
  - scope: tier:backend
    text: "store は handler と usecase を読み込まない。store は domain の型を返す"
    arch_test:
      from: "apps/api/internal/store/**"
      to: "apps/api/internal/{handler,usecase}/**"
      effect: forbid
      level: layer
  - scope: tier:frontend
    text: "画面のコードは apps/web/src/ の pages (画面 1 枚ごと)・components (表示の部品)・api (API を呼ぶ関数と型) に置く。共通の部品は packages/ui から読み込む"
  - scope: tier:frontend
    text: "components は api を読み込まない。API を呼ぶのは pages だけにする"
    arch_test:
      from: "apps/web/src/components/**"
      to: "apps/web/src/api/**"
      effect: forbid
      level: layer
  - scope: tier:frontend
    text: "api は pages と components を読み込まない"
    arch_test:
      from: "apps/web/src/api/**"
      to: "apps/web/src/{pages,components}/**"
      effect: forbid
      level: layer
  - scope: tier:frontend
    text: "画面のコードは fetch を apps/web/src/api/ の中だけで呼ぶ"
  - scope: common
    text: "web (TypeScript) の依存の向きの決まりは dependency-cruiser が検査する"
  - scope: common
    text: "api (Go) の依存の向きの決まりは go -C apps/api run ./tools/archcheck が検査する。archcheck は、この ADR とティア構成の ADR の arch_test のうち from が apps/api で始まる行を、go list の読み込みの一覧と照らす"
---

# 背景

UC は 2 つで、業務のルールは「予約期間の重なり判定」と「貸出開始日の一致判定」の 2 つである。
状態は「予約済み」だけで、5 層にするほど業務のルールは濃くない。
一方で、期間の重なりの決まりは、HTTP や DB の都合から切り離して確かめたい。

# 決定

API は 4 層にする。

| 層 | フォルダ (`apps/api/internal/`) | 役割 | 読み込んでよい層 |
|---|---|---|---|
| handler | `handler/` | HTTP の要求を読み、応答とエラーの型に変える | usecase・domain |
| usecase | `usecase/` | UC の手順と判定の順番 | domain |
| domain | `domain/` | 期間・予約などの業務の型と検証 | (なし) |
| store | `store/` | SQL で DB を読み書きする | domain |

- 組み立ては `internal/app`、入口は `cmd/api` に置く
- usecase は読み書きの口を interface で持ち、store がそれを満たす (Go の暗黙の interface を使う)

画面は 3 つのフォルダに分ける。

| フォルダ (`apps/web/src/`) | 役割 | 読み込んでよいもの |
|---|---|---|
| `pages/` | 画面 1 枚ごとの組み立てと、API の呼び出し | components・api・packages/ui |
| `components/` | 表示の部品 | packages/ui |
| `api/` | API を呼ぶ関数と、要求と応答の型 | (なし) |

依存の向きは、言語ごとに別の道具で検査する。

| ティア | 検査の道具 |
|---|---|
| web | dependency-cruiser |
| api | `apps/api/tools/archcheck` (基盤の担当が作る Go のプログラム) |

# 却下した案

- API を 5 層 (gateway を分ける) にする: 外部へ呼び出すものが無い。
- API を 2 層 (handler と store だけ) にする: 期間の重なりと判定の順番を、HTTP と切り離して単体テストできない。
- usecase と store の間に別の port のパッケージを置く: 口が 2〜3 個しかなく、Go の暗黙の interface で足りる。
- 画面に状態管理の層を置く: 画面が 1 枚で、状態は画面の中だけで足りる。

# 影響

- 期間の検証と重なりの判定の順番は、DB なしの単体テストで確かめられる
- Go の依存の向きは dependency-cruiser では読めないので、基盤の担当が archcheck を作る
- 画面の部品は API を知らないので、Storybook で単独に表示できる
