---
id: "0007"
title: "画面は React の SPA にし、共通の部品を packages/ui に持つ"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["F.1.1.2", "F.1.1.3", "E.10.2.1"]
scope: [ui]
confidence: low
ui:
  framework: react
  rendering: spa
  styling: tailwind
  design_system: true
  component_lib: true
  brand:
    name: "備品貸出予約システム"
    tagline: "備品の予約の重なりを、その場で知らせる"
    colors:
      primary: "#0F766E"
      secondary: "#0369A1"
      accent: "#D97706"
      neutral: "#475569"
    typography:
      heading: "Noto Sans JP"
      body: "Noto Sans JP"
    tone: ["簡潔", "落ち着いた", "業務向け"]
    source: "inferred"
    confidence: low
rules:
  - scope: tier:frontend
    text: "共通の UI 部品とデザイントークンは packages/ui から読み込み、画面の側で同じ部品を作り直さない"
  - scope: tier:frontend
    text: "書体は Noto Sans JP を第一にし、無い環境では OS の日本語の sans-serif に落とす。書体のファイルを外部の CDN から読み込まない"
  - scope: tier:frontend
    text: "利用者の入力と API の応答を表示するときは React の通常の描画を使い、dangerouslySetInnerHTML を使わない"
  - scope: tier:frontend
    text: "入力の欄には見える label を付け、エラーの文は role=alert で知らせる (受入のシナリオが役割と見える文字で画面を探す)"
  - scope: tier:frontend
    text: "画面は PC のブラウザを対象にする。スマートフォン向けの配置は作らない"
---

# 背景

画面は、社員が予約する社員・備品・開始日・終了日を選んで予約する「備品貸出予約画面」の 1 枚である (BUC: 備品貸出予約フロー)。
利用者は社内の社員だけで、検索エンジンやモバイルの要求は無い (非機能グレード F.1.1.3)。
ブランドの資料は無く、brand スキルの入力になるブランドの指針の文書もリポに無い。

# 決定

- 画面は React の SPA にし、Tailwind CSS で見た目を付ける
- 共通の部品とデザイントークンは `packages/ui` に持つ (画面部品の段が Storybook で作る)
- ブランドは要求から推し量った仮の値にする (`source: inferred`、確信度は低い)

| 項目 | 値 | 理由 |
|---|---|---|
| 主の色 | `#0F766E` (落ち着いた青緑) | 社内の業務の道具で、長く見ても疲れにくい |
| 副の色 | `#0369A1` (青) | 主の色と並べて、選んだ状態を見分ける |
| 強調の色 | `#D97706` (琥珀) | 「重なる予約がある」の注意に使う |
| 中立の色 | `#475569` (灰) | 文字と枠線 |
| 書体 | Noto Sans JP | 画面の文字がすべて日本語である |

# 却下した案

- 共通の部品を持たず、画面に直接書く: 画面は 1 枚だが、画面部品の段が Storybook で部品を作り、画面の担当が同じ部品を使う流れに乗せる。
- SSR の枠組み (Next.js など) を使う: 社内だけで使い、サーバ側の描画が要る理由が無い。
- brand スキルでブランドを作る: スキルはリポの `docs/brand-guidelines.md` を正本にして読み書きするが、その文書が無く、決定の段の書き込み範囲の外である。

# 影響

- 色と書体は仮の値なので、人の確認で変わりうる。変わっても、デザイントークンの値の差し替えで済む
- Noto Sans JP が入っていない端末では OS の日本語の書体で表示される
