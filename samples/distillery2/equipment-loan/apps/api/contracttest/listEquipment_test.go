package contracttest

import "testing"

// testListEquipment は operation listEquipment (GET /api/equipment) の契約テスト。
// 応答の例ごとに、x-test-requests の fixture で要求を送り、契約のまとめと照合する。
func testListEquipment(t *testing.T) {
	runOperationExamples(t, "listEquipment")
}
