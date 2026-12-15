---
id: "0002"
title: "API は Go の標準ライブラリ、画面は React と Vite で作る"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["B.2.1.1", "F.1.1.1"]
scope: [system, app]
confidence: medium
rules:
  - scope: tier:backend
    text: "API は Go 1.26 以上で書く (go.mod の go の行は 1.26)。コンパイルして 1 つの実行ファイルにする。入口は apps/api/cmd/api/main.go"
  - scope: tier:backend
    text: "HTTP の受付は標準ライブラリの net/http の ServeMux (メソッドとパスの型を持つ書き方) で書く。HTTP の枠組みのライブラリを足さない"
  - scope: tier:backend
    text: "DB には github.com/jackc/pgx/v5 (pgxpool) でつなぐ。ORM と SQL を作る道具を使わず、SQL はプレースホルダ付きの文字列で書く"
  - scope: tier:backend
    text: "ログは標準ライブラリの log/slog の JSON の出力で出す"
  - scope: tier:backend
    text: "Go の開発の道具 (gotestsum など) は go.mod の tool の行で版を固定し、go tool で回す。go install で利用者のフォルダに入れない"
  - scope: tier:frontend
    text: "画面は TypeScript 5 系と React 19 系で書き、Vite でビルドする (ブラウザだけで動く SPA。サーバ側の描画はしない)"
  - scope: tier:frontend
    text: "画面の TypeScript は ES モジュールで書き、読み込み文に拡張子を書かない (moduleResolution は bundler)。型の検査は tsc --noEmit で行う"
  - scope: common
    text: "Node.js は 22 系、npm は 10 系を使う。JavaScript の依存は、リポのルートの package.json の npm workspaces (apps/web と packages/ui) でまとめて入れる"
  - scope: common
    text: "リポのルートの package.json は type: module にする。シナリオの step 定義と support も ES モジュールの JavaScript で書く"
---

# 背景

要望は、画面を TypeScript で、API を Go で作ると定めている (SPEC-003-01、SPEC-003-02)。
枠組みとライブラリは要望に無いので、ここで決める。
手元の道具は go 1.26.4・node 22・npm 10 で、入れ替えられない。

# 決定

| ティア | 言語と版 | 動かし方 | 主な枠組み・ライブラリ |
|---|---|---|---|
| api | Go 1.26 以上 | コンパイルして実行ファイルにする | net/http の ServeMux・pgx v5・log/slog |
| web | TypeScript 5 系 | Vite でビルドし、ブラウザが読む | React 19 系・Vite |

- Node.js は 22 系、npm は 10 系とする
- JavaScript の依存は、ルートの npm workspaces でまとめる
- ルートの package.json は ES モジュール (`type: module`) にする
- 画面の読み込み文には拡張子を書かない
- Go の開発の道具は、go.mod の `tool` の行で固定する

版はどれも手元の版を含む範囲にした。
手元と違う版を決めた道具は無い。

# 却下した案

- API に HTTP の枠組み (Gin・Echo など) を使う: Go 1.22 からの標準の ServeMux でメソッドとパスを書け、入口が 4 つほどで足りる。
- ORM を使う: 期間の重なりは DB の排他の制約で守るので、SQL を直接書く方が意図を読みやすい。
- 画面をサーバ側で描画する (SSR): 社内だけで使い、検索エンジンやモバイルの要求が無い。
- Go の道具を go install で入れる: 手元の道具をグローバルに入れられない。

# 影響

- Go の依存は pgx と、テストの道具 (gotestsum・YAML の読み込み・JSON Schema の検証) だけになる
- 標準の ServeMux には中間処理の仕組みが無いので、相関 ID の付与やログは、自前の小さな関数で包む
- 画面の配信の道具 (Vite) の proxy で、開発とテストのときに `/api` を API へ渡せる
