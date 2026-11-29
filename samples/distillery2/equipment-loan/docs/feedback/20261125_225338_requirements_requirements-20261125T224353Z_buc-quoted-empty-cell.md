---
kind: plugin
title: RDRA の空のマスの書き方が UC 一覧と食い違う
source: "handoff:requirements"
workaround: true
from_uc: null
status: open
created: "2026-11-25T22:53:38Z"
---

phase4 の BUC 生成と状態生成の手順は、空のマスに文字の "" を入れるよう指示する。genUseCases.js は空文字の UC だけを除くので、UC が "" の行を UC として拾い、UC 一覧に名前が "" の UC が 2 件できた

## 根拠

docs/requirements/use-cases.yaml の初回の生成で、uc が "\"\"" の UC が 2 件出た (BUC.tsv の UC 欄が "" のアクティビティ行から)

## 推奨の直し方

phase4 の手順書で空のマスを空文字にするか、genUseCases.js と各スクリプトがマス全体の "" を空として扱う

## リポの中での回避

BUC.tsv と状態.tsv のマス全体が "" のものを空文字に置き換えてから、関連データ・ZeroOne・図解・UC 一覧を作り直した
