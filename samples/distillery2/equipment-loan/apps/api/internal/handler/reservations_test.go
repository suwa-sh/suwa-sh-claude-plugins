package handler

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"equipment/api/internal/domain"
	"equipment/api/internal/usecase"
)

// fakeReserver は、予約の usecase のテスト用の実装。受け取った要求を覚え、決めた結果を返す。
type fakeReserver struct {
	got    *usecase.ReserveEquipmentInput
	result domain.Reservation
	err    error
}

func (f *fakeReserver) Reserve(_ context.Context, in usecase.ReserveEquipmentInput) (domain.Reservation, error) {
	f.got = &in
	return f.result, f.err
}

func serveReservation(u Reserver, body string) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	mux.Handle("POST /api/reservations", CreateReservation(u))
	h := WithRequest(slog.New(slog.NewJSONHandler(io.Discard, nil)), mux)
	req := httptest.NewRequest(http.MethodPost, "/api/reservations", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestCreateReservation_本文の形(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{name: "本文がJSONでない場合_VALIDATION_ERRORを返すこと", body: `{`},
		{name: "本文が配列の場合_VALIDATION_ERRORを返すこと", body: `[]`},
		{name: "本文がnullの場合_VALIDATION_ERRORを返すこと", body: `null`},
		{name: "終了日が無い場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01"}`},
		{name: "項目がnullの場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":null,"equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03"}`},
		{name: "項目が文字列でない場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":1,"equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03"}`},
		{name: "IDがUUIDの形でない場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"abc","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03"}`},
		{name: "日付がYYYY-MM-DDの形でない場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030/12/01","end_date":"2030-12-03"}`},
		{name: "日付が暦に無い日の場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2026-02-30","end_date":"2030-12-03"}`},
		{name: "日付の年が0000の場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"0000-01-01","end_date":"0000-01-01"}`},
		{name: "知らない項目がある場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03","note":"x"}`},
		{name: "objectの後に続きがある場合_VALIDATION_ERRORを返すこと", body: `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03"} {}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			u := &fakeReserver{}

			// Act
			rec := serveReservation(u, tt.body)

			// Assert
			var p Problem
			_ = json.Unmarshal(rec.Body.Bytes(), &p)
			if rec.Code != http.StatusBadRequest || p.Code != domain.CodeValidationError || p.Title != "要求の形が正しくない" {
				t.Fatalf("status = %d, 本文 = %s", rec.Code, rec.Body.String())
			}
			if u.got != nil {
				t.Fatal("形の誤りなのに usecase を呼んだ")
			}
		})
	}
}

func TestCreateReservation_成立した場合(t *testing.T) {
	tests := []struct {
		name          string
		body          string
		wantEquipment domain.EquipmentID
		createdAt     time.Time
		wantCreatedAt string
	}{
		{
			name:          "大文字のUUIDの場合_小文字にそろえて渡し201と予約の本文を返すこと",
			body:          `{"employee_id":"10000000-0000-4000-8000-00000000000A","equipment_id":"20000000-0000-4000-8000-00000000000B","start_date":"2030-12-01","end_date":"2030-12-03"}`,
			wantEquipment: "20000000-0000-4000-8000-00000000000b",
			createdAt:     time.Date(2026, 11, 20, 9, 0, 0, 0, time.FixedZone("JST", 9*60*60)),
			wantCreatedAt: "2026-11-20T00:00:00Z",
		},
		{
			name:          "記録した時刻が秒より細かい桁を持つ場合_UTCにしてDBの桁のまま返すこと",
			body:          `{"employee_id":"10000000-0000-4000-8000-00000000000a","equipment_id":"20000000-0000-4000-8000-00000000000b","start_date":"2030-12-01","end_date":"2030-12-03"}`,
			wantEquipment: "20000000-0000-4000-8000-00000000000b",
			createdAt:     time.Date(2026, 11, 20, 9, 0, 0, 123456000, time.FixedZone("JST", 9*60*60)),
			wantCreatedAt: "2026-11-20T00:00:00.123456Z",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			p, _ := domain.NewPeriod(time.Date(2030, 12, 1, 0, 0, 0, 0, time.UTC), time.Date(2030, 12, 3, 0, 0, 0, 0, time.UTC))
			u := &fakeReserver{result: domain.Reservation{
				ID: "30000000-0000-4000-8000-000000000001", EquipmentID: "20000000-0000-4000-8000-00000000000b",
				EmployeeID: "10000000-0000-4000-8000-00000000000a", Period: p, Status: domain.StatusReserved,
				CreatedAt: tt.createdAt,
			}}

			// Act
			rec := serveReservation(u, tt.body)

			// Assert
			if rec.Code != http.StatusCreated {
				t.Fatalf("status = %d, 本文 = %s", rec.Code, rec.Body.String())
			}
			var got reservationJSON
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("本文が JSON でない: %v", err)
			}
			if u.got.EquipmentID != tt.wantEquipment || got.CreatedAt != tt.wantCreatedAt || got.StartDate != "2030-12-01" || got.Status != "reserved" {
				t.Fatalf("渡した要求 = %+v, 本文 = %+v", *u.got, got)
			}
		})
	}
}

func TestCreateReservation_エラーの応答(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
		wantCode   string
		wantTitle  string
	}{
		{name: "INVALID_PERIODの場合_422を返すこと", err: domain.NewError(domain.CodeInvalidPeriod), wantStatus: 422, wantCode: "INVALID_PERIOD", wantTitle: "期間の指定が誤っている"},
		{name: "UNKNOWN_EQUIPMENTの場合_422を返すこと", err: domain.NewError(domain.CodeUnknownEquipment), wantStatus: 422, wantCode: "UNKNOWN_EQUIPMENT", wantTitle: "備品が見つからない"},
		{name: "UNKNOWN_EMPLOYEEの場合_422を返すこと", err: domain.NewError(domain.CodeUnknownEmployee), wantStatus: 422, wantCode: "UNKNOWN_EMPLOYEE", wantTitle: "社員が見つからない"},
		{name: "RESERVATION_OVERLAPの場合_409を返すこと", err: domain.NewError(domain.CodeReservationOverlap), wantStatus: 409, wantCode: "RESERVATION_OVERLAP", wantTitle: "重なる予約がある"},
		{name: "システムのエラーの場合_500とINTERNAL_ERRORを返すこと", err: &domain.SystemError{Op: "store.InsertReservation", Kind: domain.ErrKindDBError, SQLState: "42P01"}, wantStatus: 500, wantCode: "INTERNAL_ERROR", wantTitle: internalErrorTitle},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			u := &fakeReserver{err: tt.err}
			body := `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03"}`

			// Act
			rec := serveReservation(u, body)

			// Assert
			var p Problem
			if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
				t.Fatalf("本文が JSON でない: %v", err)
			}
			if rec.Code != tt.wantStatus || p.Code != tt.wantCode || p.Status != tt.wantStatus || p.Title != tt.wantTitle || p.TraceID == "" {
				t.Fatalf("status = %d, 本文 = %+v", rec.Code, p)
			}
			if strings.Contains(rec.Body.String(), "42P01") {
				t.Fatal("システムのエラーの詳細を応答に出した")
			}
		})
	}
}
