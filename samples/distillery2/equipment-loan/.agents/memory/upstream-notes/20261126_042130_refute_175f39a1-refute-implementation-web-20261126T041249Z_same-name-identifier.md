---
kind: requirement
title: 同じ名前の社員と備品を見分ける項目が要求に無い
target_step: requirements
source: "handoff:refute"
type: Upstream Note
postponed: true
from_uc: reserve-equipment
status: open
created: "2026-11-26T04:21:30Z"
---

社員と備品は、名前が重なりうる。一覧の契約が、同じ名前のときの並び順を決めている。社員情報と備品の項目には、利用者が照らし合わせられる見分けの項目 (社員番号・管理番号) が無い。画面では ID を添えるしかない。

## 根拠

契約の listEmployees と listEquipment の説明 (同じ名前は ID の順)。docs/requirements/requirements.yaml の SPEC-001-01 と RDRA の情報に、見分けの項目が無い。レビューの指摘 3

## 推奨の直し方

備品に管理番号、社員に社員番号を持たせるかを要求で決める。持たせるなら、情報と契約に項目を足し、画面は名前と一緒に出す

## 置いた前提

同じ氏名の社員と、同じ種類で同じ名前の備品だけ、名前の後ろに「(ID <ID>)」を添えて出す (前提 A-006)
