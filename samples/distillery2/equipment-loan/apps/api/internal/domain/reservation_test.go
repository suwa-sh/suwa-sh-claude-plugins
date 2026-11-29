package domain

import "testing"

func TestReservation_IsSameRequest(t *testing.T) {
	tests := []struct {
		name        string
		equipmentID EquipmentID
		employeeID  EmployeeID
		start, end  string
		want        bool
	}{
		{name: "社員と備品と期間が同じ場合_同じ内容とすること", equipmentID: "q1", employeeID: "e1", start: "2026-12-01", end: "2026-12-03", want: true},
		{name: "社員が違う場合_同じ内容としないこと", equipmentID: "q1", employeeID: "e2", start: "2026-12-01", end: "2026-12-03", want: false},
		{name: "備品が違う場合_同じ内容としないこと", equipmentID: "q2", employeeID: "e1", start: "2026-12-01", end: "2026-12-03", want: false},
		{name: "終了日が違う場合_同じ内容としないこと", equipmentID: "q1", employeeID: "e1", start: "2026-12-01", end: "2026-12-04", want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			p, _ := NewPeriod(day("2026-12-01"), day("2026-12-03"))
			r := Reservation{ID: "r1", EquipmentID: "q1", EmployeeID: "e1", Period: p, Status: StatusReserved}
			requested, _ := NewPeriod(day(tt.start), day(tt.end))

			// Act
			got := r.IsSameRequest(tt.equipmentID, tt.employeeID, requested)

			// Assert
			if got != tt.want {
				t.Fatalf("IsSameRequest = %v, want %v", got, tt.want)
			}
		})
	}
}
