// Package app は API の組み立て。本番の入口 (cmd/api) と契約テストが、同じ NewHandler を使う (ADR 0006)。
package app

import (
	"log/slog"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"equipment/api/internal/handler"
	"equipment/api/internal/store"
	"equipment/api/internal/usecase"
)

// Deps は API が使う外の資源。
type Deps struct {
	DB     *pgxpool.Pool
	Logger *slog.Logger
}

// NewHandler は API の http.Handler を組み立てる。
// 機能の入口は、契約の経路 (メソッドとパスの型) で mux に足す。例: mux.Handle("POST /api/reservations", ...)。
// 経路の無い /api/ の下の要求は、まだ機能が無い入口として 501 と NOT_IMPLEMENTED を返す。
func NewHandler(d Deps) http.Handler {
	logger := d.Logger
	if logger == nil {
		logger = slog.Default()
	}
	st := store.New(d.DB)
	reserve := &usecase.ReserveEquipment{Store: st, Logger: handler.LoggerFrom}
	choices := &usecase.ListChoices{Store: st}

	mux := http.NewServeMux()
	mux.Handle("POST /api/reservations", handler.CreateReservation(reserve))
	mux.Handle("GET /api/employees", handler.ListEmployees(choices))
	mux.Handle("GET /api/equipment", handler.ListEquipment(choices))
	mux.Handle("/api/", handler.NotImplemented())
	return handler.WithRequest(logger, mux)
}
