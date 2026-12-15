package handler

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"equipment/api/internal/domain"
)

type fakeChoices struct {
	employees []domain.Employee
	equipment []domain.Equipment
}

func (f *fakeChoices) Employees(context.Context) ([]domain.Employee, error)  { return f.employees, nil }
func (f *fakeChoices) Equipment(context.Context) ([]domain.Equipment, error) { return f.equipment, nil }

func TestListChoices_一覧の応答(t *testing.T) {
	tests := []struct {
		name     string
		path     string
		u        *fakeChoices
		wantBody string
	}{
		{name: "社員がいない場合_空の配列を返すこと", path: "/api/employees", u: &fakeChoices{}, wantBody: "[]"},
		{name: "備品が無い場合_空の配列を返すこと", path: "/api/equipment", u: &fakeChoices{}, wantBody: "[]"},
		{name: "社員がいる場合_idとnameの配列を返すこと", path: "/api/employees", u: &fakeChoices{employees: []domain.Employee{{ID: "e1", Name: "社員A"}}}, wantBody: `[{"id":"e1","name":"社員A"}]`},
		{name: "備品がある場合_idとnameとkindの配列を返すこと", path: "/api/equipment", u: &fakeChoices{equipment: []domain.Equipment{{ID: "q1", Name: "カメラB", Kind: "カメラ"}}}, wantBody: `[{"id":"q1","name":"カメラB","kind":"カメラ"}]`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			mux := http.NewServeMux()
			mux.Handle("GET /api/employees", ListEmployees(tt.u))
			mux.Handle("GET /api/equipment", ListEquipment(tt.u))
			h := WithRequest(slog.New(slog.NewJSONHandler(io.Discard, nil)), mux)
			rec := httptest.NewRecorder()

			// Act
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tt.path, nil))

			// Assert
			if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != tt.wantBody {
				t.Fatalf("status = %d, 本文 = %s", rec.Code, rec.Body.String())
			}
		})
	}
}
