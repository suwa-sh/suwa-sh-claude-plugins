package domain

import "time"

// EquipmentID は備品ID。社員ID・予約ID と取り違えないよう別の型にする (ADR 0010)。
type EquipmentID string

// EmployeeID は社員ID。
type EmployeeID string

// ReservationID は予約ID。
type ReservationID string

// ReservationStatus は貸出予約の状態。今回は予約済み (reserved) だけを持つ (ADR 0004・0010)。
type ReservationStatus string

// StatusReserved は貸出予約の状態「予約済み」。
const StatusReserved ReservationStatus = "reserved"

// Reservation は貸出予約。備品と社員を ID で参照する (ADR 0010)。
// CreatedAt は記録した時刻 (DB の既定値 now() で付く。ADR 0005)。業務の日付 (Period) とは別に持つ。
type Reservation struct {
	ID          ReservationID
	EquipmentID EquipmentID
	EmployeeID  EmployeeID
	Period      Period
	Status      ReservationStatus
	CreatedAt   time.Time
}

// IsSameRequest は、この予約が、同じ社員・同じ備品・同じ開始日・同じ終了日の要求と同じ内容かを返す。
// 同じなら、送り直しとして成立済みの予約を返す (ADR 0014)。
func (r Reservation) IsSameRequest(equipmentID EquipmentID, employeeID EmployeeID, period Period) bool {
	return r.EquipmentID == equipmentID && r.EmployeeID == employeeID && r.Period.Equal(period)
}

// Employee は社員情報 (予約する社員を選ぶための項目)。
type Employee struct {
	ID   EmployeeID
	Name string
}

// Equipment は備品。
type Equipment struct {
	ID   EquipmentID
	Name string
	Kind string
}
