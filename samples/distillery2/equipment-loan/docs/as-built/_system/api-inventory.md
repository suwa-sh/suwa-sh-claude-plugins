# API インベントリ (抽出)

「使う UC」は、契約と機能の対応表 (`contracts/uc-index.yaml`) が宣言した対応である (実行して観測したものではない)。
「実装済み」は、使う UC のどれかが完了している (完了の記録がある。いま記録を作っている UC を含む) ことを指す。

| operationId | method path | provider | 使う UC | 状態 |
|---|---|---|---|---|
| createReservation | POST /api/reservations | api | reserve-equipment | 実装済み |
| listEmployees | GET /api/employees | api | reserve-equipment | 実装済み |
| listEquipment | GET /api/equipment | api | reserve-equipment | 実装済み |
