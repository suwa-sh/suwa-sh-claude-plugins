package contracttest

import "testing"

// testCreateReservation は operation createReservation (POST /api/reservations) の契約テスト。
// 応答の例ごとに、同名の要求の例と x-test-requests の fixture で要求を送り、契約のまとめと照合する。
func testCreateReservation(t *testing.T) {
	runOperationExamples(t, "createReservation")
}
