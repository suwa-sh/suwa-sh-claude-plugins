package handler

import (
	"context"
	"net/http"

	"equipment/api/internal/domain"
)

// ChoiceLister は、予約する社員と備品を選ぶための一覧の usecase の口。
type ChoiceLister interface {
	Employees(ctx context.Context) ([]domain.Employee, error)
	Equipment(ctx context.Context) ([]domain.Equipment, error)
}

// employeeJSON は、契約の Employee の本文。
type employeeJSON struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// equipmentJSON は、契約の Equipment の本文。
type equipmentJSON struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

// ListEmployees は operation listEmployees (GET /api/employees) の入口。200 と社員の配列を返す (いなければ空の配列)。
func ListEmployees(u ChoiceLister) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), dbWait)
		defer cancel()
		list, err := u.Employees(ctx)
		if err != nil {
			WriteError(w, r, err)
			return
		}
		out := make([]employeeJSON, 0, len(list))
		for _, e := range list {
			out = append(out, employeeJSON{ID: string(e.ID), Name: e.Name})
		}
		writeJSON(w, http.StatusOK, out)
	})
}

// ListEquipment は operation listEquipment (GET /api/equipment) の入口。200 と備品の配列を返す (無ければ空の配列)。
func ListEquipment(u ChoiceLister) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), dbWait)
		defer cancel()
		list, err := u.Equipment(ctx)
		if err != nil {
			WriteError(w, r, err)
			return
		}
		out := make([]equipmentJSON, 0, len(list))
		for _, e := range list {
			out = append(out, equipmentJSON{ID: string(e.ID), Name: e.Name, Kind: e.Kind})
		}
		writeJSON(w, http.StatusOK, out)
	})
}
