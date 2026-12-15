package handler

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"equipment/api/internal/domain"
)

// validReservationBody は、形の正しい予約の要求の本文。
const validReservationBody = `{"employee_id":"10000000-0000-4000-8000-000000000001","equipment_id":"20000000-0000-4000-8000-000000000001","start_date":"2030-12-01","end_date":"2030-12-03"}`

// serveReservationWith は、Content-Type を指定して予約の要求を送る。contentType が空なら Content-Type を付けない。
func serveReservationWith(u Reserver, contentType, body string) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	mux.Handle("POST /api/reservations", CreateReservation(u))
	h := WithRequest(slog.New(slog.NewJSONHandler(io.Discard, nil)), mux)
	req := httptest.NewRequest(http.MethodPost, "/api/reservations", strings.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// reservedResult は、usecase が返す成立した予約。
func reservedResult() domain.Reservation {
	p, _ := domain.NewPeriod(time.Date(2030, 12, 1, 0, 0, 0, 0, time.UTC), time.Date(2030, 12, 3, 0, 0, 0, 0, time.UTC))
	return domain.Reservation{
		ID: "30000000-0000-4000-8000-000000000001", EquipmentID: "20000000-0000-4000-8000-000000000001",
		EmployeeID: "10000000-0000-4000-8000-000000000001", Period: p, Status: domain.StatusReserved,
		CreatedAt: time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC),
	}
}

// padBody は、形の正しい本文の後ろに空白を足して、全体を size バイトにする (JSON として正しいまま大きさだけを変える)。
func padBody(size int) string {
	return validReservationBody + strings.Repeat(" ", size-len(validReservationBody))
}

func TestCreateReservation_メディアタイプ(t *testing.T) {
	tests := []struct {
		name        string
		contentType string
		wantStatus  int
	}{
		{name: "Content-Typeがtext/plainの場合_VALIDATION_ERRORを返すこと", contentType: "text/plain", wantStatus: http.StatusBadRequest},
		{name: "Content-Typeが無い場合_VALIDATION_ERRORを返すこと", contentType: "", wantStatus: http.StatusBadRequest},
		{name: "Content-Typeがapplication/problem+jsonの場合_VALIDATION_ERRORを返すこと", contentType: "application/problem+json", wantStatus: http.StatusBadRequest},
		{name: "Content-Typeにcharsetが付いている場合_受けて201を返すこと", contentType: "application/json; charset=utf-8", wantStatus: http.StatusCreated},
		{name: "Content-Typeが大文字の場合_受けて201を返すこと", contentType: "Application/JSON", wantStatus: http.StatusCreated},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			u := &fakeReserver{result: reservedResult()}

			// Act
			rec := serveReservationWith(u, tt.contentType, validReservationBody)

			// Assert
			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d, 本文 = %s", rec.Code, tt.wantStatus, rec.Body.String())
			}
			if tt.wantStatus != http.StatusBadRequest {
				return
			}
			var p Problem
			_ = json.Unmarshal(rec.Body.Bytes(), &p)
			if p.Code != domain.CodeValidationError || p.Title != "要求の形が正しくない" {
				t.Fatalf("本文 = %s", rec.Body.String())
			}
			if u.got != nil {
				t.Fatal("メディアタイプの誤りなのに usecase を呼んだ")
			}
		})
	}
}

func TestCreateReservation_本文の大きさ(t *testing.T) {
	tests := []struct {
		name       string
		size       int
		wantStatus int
	}{
		{name: "本文がちょうど65536バイトの場合_受けて201を返すこと", size: 65536, wantStatus: http.StatusCreated},
		{name: "本文が65537バイトの場合_VALIDATION_ERRORを返すこと", size: 65537, wantStatus: http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			u := &fakeReserver{result: reservedResult()}
			body := padBody(tt.size)

			// Act
			rec := serveReservationWith(u, "application/json", body)

			// Assert
			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d, 本文 = %s", rec.Code, tt.wantStatus, rec.Body.String())
			}
			if tt.wantStatus == http.StatusBadRequest && u.got != nil {
				t.Fatal("本文が上限を超えたのに usecase を呼んだ")
			}
		})
	}
}
