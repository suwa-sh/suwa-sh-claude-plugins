package contracttest

import "testing"

// testListEmployees は operation listEmployees (GET /api/employees) の契約テスト。
// 応答の例ごとに、x-test-requests の fixture で要求を送り、契約のまとめと照合する。
func testListEmployees(t *testing.T) {
	runOperationExamples(t, "listEmployees")
}
