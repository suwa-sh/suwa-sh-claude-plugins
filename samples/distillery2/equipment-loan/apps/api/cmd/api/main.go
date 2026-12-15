// API の入口 (ADR 0002)。待ち受けの port を PORT (無ければ 8080)、DB の接続先を DATABASE_URL で受け取る (ADR 0001)。
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"equipment/api/internal/app"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(logger); err != nil {
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	// 要求の外のログにも、共通の項目 (trace_id・handler) を持たせる (ADR 0012)
	boot := logger.With("trace_id", "-", "handler", "main")
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		boot.Error("DATABASE_URL is not set", "op", "main.config", "err_kind", "unexpected")
		return errors.New("DATABASE_URL is not set")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// 接続先の文字列はログに出さない (ADR 0012)
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		boot.Error("db pool config failed", "op", "main.pgxpool", "err_kind", "db_error")
		return err
	}
	defer pool.Close()

	srv := &http.Server{
		Addr:              net.JoinHostPort("", port),
		Handler:           app.NewHandler(app.Deps{DB: pool, Logger: logger}),
		ReadHeaderTimeout: 10 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() {
		boot.Info("api listening", "port", port)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		boot.Error("listen failed", "op", "main.listen", "err_kind", "unexpected")
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}
