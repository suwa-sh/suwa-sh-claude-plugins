package handler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"time"
)

// HeaderRequestID は、呼ぶ側が付ける追跡の ID と、応答で返す trace_id のヘッダ (契約の RequestId)。
const HeaderRequestID = "X-Request-Id"

type ctxKey int

const (
	keyTraceID ctxKey = iota
	keyLogger
)

// TraceID は要求の trace_id を返す。WithRequest の外では空文字を返す。
func TraceID(ctx context.Context) string {
	id, _ := ctx.Value(keyTraceID).(string)
	return id
}

// LoggerFrom は、要求の trace_id と handler (経路の型) を付けた logger を返す (ADR 0012 の共通の項目)。
// WithRequest の外では、既定の logger に空の項目を付けて返す。
func LoggerFrom(ctx context.Context) *slog.Logger {
	if l, ok := ctx.Value(keyLogger).(*slog.Logger); ok {
		return l
	}
	return slog.Default().With("trace_id", "", "handler", "")
}

// WithRequest は、要求ごとに trace_id を決め、応答のヘッダに入れ、始まりと終わりを info で出す包み (ADR 0011・0012)。
// trace_id は要求のヘッダ X-Request-Id があればその値、無ければ新しく作る。
func WithRequest(logger *slog.Logger, mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		traceID := r.Header.Get(HeaderRequestID)
		if traceID == "" {
			traceID = newTraceID()
		}
		_, pattern := mux.Handler(r)
		if pattern == "" {
			pattern = "unmatched"
		}
		l := logger.With("trace_id", traceID, "handler", pattern)
		ctx := context.WithValue(context.WithValue(r.Context(), keyTraceID, traceID), keyLogger, l)
		w.Header().Set(HeaderRequestID, traceID)
		l.Info("request started", "method", r.Method, "path", r.URL.Path)
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		mux.ServeHTTP(rec, r.WithContext(ctx))
		l.Info("request finished", "method", r.Method, "path", r.URL.Path, "status", rec.status,
			"duration_ms", time.Since(started).Milliseconds())
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

func newTraceID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
