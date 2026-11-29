---
id: "0010"
title: "DDD は軽量に使い、期間を値オブジェクトにする"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
scope: [app]
confidence: medium
rules:
  - scope: tier:backend
    text: "予約の期間は domain の値オブジェクト Period にする。NewPeriod(開始日, 終了日) は、終了日が開始日より前なら業務のエラー INVALID_PERIOD を返し、不正な期間を作れない"
  - scope: tier:backend
    text: "期間の重なりは Period.Overlaps(other) で判定する。開始日と終了日の両方を含めて比べ、一方の終了日と他方の開始日が同じ日なら重なるとする"
  - scope: tier:backend
    text: "貸出予約は domain の Reservation (予約の ID・備品の ID・社員の ID・Period・状態) で表す。状態は reserved だけを持つ"
  - scope: tier:backend
    text: "備品の ID・社員の ID・予約の ID は、domain の別々の型 (EquipmentID・EmployeeID・ReservationID) にし、取り違えをコンパイルで止める"
  - scope: tier:backend
    text: "貸出予約は備品と社員を ID で参照し、1 つの取引で備品や社員を更新しない"
  - scope: tier:backend
    text: "ドメインイベントは出さない。予約の成立は usecase が戻り値で返す"
---

# 背景

業務のルールは「予約期間の重なり判定」と「貸出開始日の一致判定」の 2 つである (条件.tsv)。
状態は「予約済み」だけである。
期間の扱い (両端を含む・終了日が開始日より前なら誤り) は、画面と API と DB で食い違うと受入基準を外す。

# 決定

DDD は軽量に使う (値オブジェクトと集約だけ)。

| 型 | 種類 | 守ること |
|---|---|---|
| `Period` | 値オブジェクト | 終了日は開始日より前にならない。両端を含めて重なりを判定する |
| `Reservation` | 集約 | 備品・社員・期間・状態 (`reserved`) を持つ |
| `EquipmentID` / `EmployeeID` / `ReservationID` | 識別子の値 | ほかの ID と取り違えない |

- 同じ備品の予約どうしの重なりは、集約をまたぐ決まりである。最後の砦は DB の排他の制約にする ([データストアの決定](0004-datastore-and-migrations.md))
- ドメインイベントは出さない

# 却下した案

- 集約・ドメインイベント・リポジトリをすべて使う (フル): 状態が 1 つで、購読する後続の処理も無い。
- トランザクションスクリプト (使わない): 期間の検証が handler・usecase・SQL に散らばる。
- 備品を集約にして、その中に予約を持たせる: 備品ごとに予約を全部読み込むことになり、同時の申込みの扱いは DB の制約の方が確かである。

# 影響

- 期間の検証と重なりの判定は、DB なしの単体テストで確かめられる
- 重なりの判定は domain と DB の制約の 2 か所にあるので、両方の決まり (両端を含む) をそろえる
