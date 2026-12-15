package usecase

import (
	"context"
	"errors"
	"testing"
	"time"

	"equipment/api/internal/domain"
)

const (
	projectorA = domain.EquipmentID("20000000-0000-4000-8000-000000000001")
	employeeA  = domain.EmployeeID("10000000-0000-4000-8000-000000000001")
	employeeB  = domain.EmployeeID("10000000-0000-4000-8000-000000000002")
)

func day(s string) time.Time {
	d, err := time.Parse(time.DateOnly, s)
	if err != nil {
		panic(err)
	}
	return d
}

func period(t *testing.T, start, end string) domain.Period {
	t.Helper()
	p, err := domain.NewPeriod(day(start), day(end))
	if err != nil {
		t.Fatalf("期間を作れない: %v", err)
	}
	return p
}

// fakeStore は、usecase の読み書きの口のテスト用の実装。記録は手元の配列に持つ。
type fakeStore struct {
	equipment    map[domain.EquipmentID]bool
	employees    map[domain.EmployeeID]bool
	reservations []domain.Reservation
	// insertRace は、記録の直前に別の要求が記録した予約 (同時に届いた要求を表す)。あれば排他の制約の違反で落とす
	insertRace *domain.Reservation
	failWith   error
	calls      []string
}

func newFakeStore(existing ...domain.Reservation) *fakeStore {
	return &fakeStore{
		equipment:    map[domain.EquipmentID]bool{projectorA: true},
		employees:    map[domain.EmployeeID]bool{employeeA: true, employeeB: true},
		reservations: existing,
	}
}

func (f *fakeStore) EquipmentExists(_ context.Context, id domain.EquipmentID) (bool, error) {
	f.calls = append(f.calls, "EquipmentExists")
	if f.failWith != nil {
		return false, f.failWith
	}
	return f.equipment[id], nil
}

func (f *fakeStore) EmployeeExists(_ context.Context, id domain.EmployeeID) (bool, error) {
	f.calls = append(f.calls, "EmployeeExists")
	return f.employees[id], nil
}

func (f *fakeStore) ListReservationsInPeriod(_ context.Context, id domain.EquipmentID, p domain.Period) ([]domain.Reservation, error) {
	f.calls = append(f.calls, "ListReservationsInPeriod")
	var out []domain.Reservation
	for _, r := range f.reservations {
		if r.EquipmentID == id && r.Period.Overlaps(p) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (f *fakeStore) InsertReservation(_ context.Context, eq domain.EquipmentID, em domain.EmployeeID, p domain.Period) (domain.Reservation, error) {
	f.calls = append(f.calls, "InsertReservation")
	if f.insertRace != nil {
		f.reservations = append(f.reservations, *f.insertRace)
		f.insertRace = nil
		return domain.Reservation{}, domain.NewError(domain.CodeReservationOverlap)
	}
	r := domain.Reservation{ID: "30000000-0000-4000-8000-0000000000aa", EquipmentID: eq, EmployeeID: em, Period: p, Status: domain.StatusReserved}
	f.reservations = append(f.reservations, r)
	return r, nil
}

func existingA(t *testing.T) domain.Reservation {
	return domain.Reservation{
		ID: "30000000-0000-4000-8000-000000000001", EquipmentID: projectorA, EmployeeID: employeeA,
		Period: period(t, "2026-12-01", "2026-12-03"), Status: domain.StatusReserved,
		CreatedAt: time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC),
	}
}

func TestReserveEquipment_開始日が実行日の前日の場合_予約が成立すること(t *testing.T) {
	// Arrange (開始日はテストの実行日の前日、終了日は翌日。ADR 0006)
	today := time.Now().UTC().Truncate(24 * time.Hour)
	st := newFakeStore()
	u := &ReserveEquipment{Store: st}
	in := ReserveEquipmentInput{EquipmentID: projectorA, EmployeeID: employeeA, StartDate: today.AddDate(0, 0, -1), EndDate: today.AddDate(0, 0, 1)}

	// Act
	got, err := u.Reserve(context.Background(), in)

	// Assert
	if err != nil {
		t.Fatalf("err = %v, want nil", err)
	}
	if !got.Period.Start().Equal(in.StartDate) || got.Status != domain.StatusReserved {
		t.Fatalf("予約 = %+v", got)
	}
}

func TestReserveEquipment_判定の結果(t *testing.T) {
	tests := []struct {
		name        string
		equipmentID domain.EquipmentID
		employeeID  domain.EmployeeID
		start, end  string
		wantCode    string
		wantID      domain.ReservationID
		wantCount   int
	}{
		{name: "予約が無い期間の場合_新しく記録すること", equipmentID: projectorA, employeeID: employeeB, start: "2026-12-04", end: "2026-12-05", wantID: "30000000-0000-4000-8000-0000000000aa", wantCount: 2},
		{name: "登録済みの予約の終了日に始まる場合_RESERVATION_OVERLAPを返すこと", equipmentID: projectorA, employeeID: employeeB, start: "2026-12-03", end: "2026-12-05", wantCode: domain.CodeReservationOverlap, wantCount: 1},
		{name: "同じ社員の同じ内容の送り直しの場合_成立済みの予約を返し記録しないこと", equipmentID: projectorA, employeeID: employeeA, start: "2026-12-01", end: "2026-12-03", wantID: "30000000-0000-4000-8000-000000000001", wantCount: 1},
		{name: "同じ社員で期間だけ違い重なる場合_RESERVATION_OVERLAPを返すこと", equipmentID: projectorA, employeeID: employeeA, start: "2026-12-02", end: "2026-12-03", wantCode: domain.CodeReservationOverlap, wantCount: 1},
		{name: "終了日が開始日より前で重なる場合_重なりより先にINVALID_PERIODを返すこと", equipmentID: projectorA, employeeID: employeeB, start: "2026-12-03", end: "2026-12-02", wantCode: domain.CodeInvalidPeriod, wantCount: 1},
		{name: "備品がいない場合_UNKNOWN_EQUIPMENTを返すこと", equipmentID: "20000000-0000-4000-8000-000000000099", employeeID: employeeB, start: "2026-12-04", end: "2026-12-05", wantCode: domain.CodeUnknownEquipment, wantCount: 1},
		{name: "社員がいない場合_UNKNOWN_EMPLOYEEを返すこと", equipmentID: projectorA, employeeID: "10000000-0000-4000-8000-000000000099", start: "2026-12-04", end: "2026-12-05", wantCode: domain.CodeUnknownEmployee, wantCount: 1},
		{name: "期間が誤りで備品もいない場合_INVALID_PERIODを先に返すこと", equipmentID: "20000000-0000-4000-8000-000000000099", employeeID: employeeB, start: "2026-12-05", end: "2026-12-04", wantCode: domain.CodeInvalidPeriod, wantCount: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			st := newFakeStore(existingA(t))
			u := &ReserveEquipment{Store: st}
			in := ReserveEquipmentInput{EquipmentID: tt.equipmentID, EmployeeID: tt.employeeID, StartDate: day(tt.start), EndDate: day(tt.end)}

			// Act
			got, err := u.Reserve(context.Background(), in)

			// Assert
			if code := domain.ErrorCode(err); code != tt.wantCode {
				t.Fatalf("コード = %q (err %v), want %q", code, err, tt.wantCode)
			}
			if tt.wantCode == "" && got.ID != tt.wantID {
				t.Fatalf("予約ID = %q, want %q", got.ID, tt.wantID)
			}
			if len(st.reservations) != tt.wantCount {
				t.Fatalf("記録されている予約 = %d 件, want %d 件", len(st.reservations), tt.wantCount)
			}
		})
	}
}

func TestReserveEquipment_同時に届いた要求(t *testing.T) {
	tests := []struct {
		name       string
		raceBy     domain.EmployeeID
		wantCode   string
		wantResend bool
	}{
		{name: "先に記録された予約が同じ内容の場合_成立済みの予約を返すこと", raceBy: employeeA, wantResend: true},
		{name: "先に記録された予約が別の社員の場合_RESERVATION_OVERLAPを返すこと", raceBy: employeeB, wantCode: domain.CodeReservationOverlap},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange (事前の確認では重ならず、記録が排他の制約の違反で落ちる)
			st := newFakeStore()
			race := domain.Reservation{ID: "30000000-0000-4000-8000-0000000000bb", EquipmentID: projectorA, EmployeeID: tt.raceBy, Period: period(t, "2026-12-01", "2026-12-03"), Status: domain.StatusReserved}
			st.insertRace = &race
			u := &ReserveEquipment{Store: st}
			in := ReserveEquipmentInput{EquipmentID: projectorA, EmployeeID: employeeA, StartDate: day("2026-12-01"), EndDate: day("2026-12-03")}

			// Act
			got, err := u.Reserve(context.Background(), in)

			// Assert
			if code := domain.ErrorCode(err); code != tt.wantCode {
				t.Fatalf("コード = %q (err %v), want %q", code, err, tt.wantCode)
			}
			if tt.wantResend && got.ID != race.ID {
				t.Fatalf("予約ID = %q, want 先に記録された %q", got.ID, race.ID)
			}
		})
	}
}

func TestReserveEquipment_読み出しの失敗(t *testing.T) {
	tests := []struct {
		name string
	}{
		{name: "storeがシステムのエラーを返す場合_そのまま返し記録しないこと"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			st := newFakeStore()
			st.failWith = &domain.SystemError{Op: "store.EquipmentExists", Kind: domain.ErrKindDBTimeout}
			u := &ReserveEquipment{Store: st}
			in := ReserveEquipmentInput{EquipmentID: projectorA, EmployeeID: employeeA, StartDate: day("2026-12-01"), EndDate: day("2026-12-03")}

			// Act
			_, err := u.Reserve(context.Background(), in)

			// Assert
			var se *domain.SystemError
			if !errors.As(err, &se) || len(st.reservations) != 0 {
				t.Fatalf("err = %v, 記録 %d 件", err, len(st.reservations))
			}
		})
	}
}
