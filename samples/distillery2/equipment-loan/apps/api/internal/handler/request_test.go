package handler

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWithRequest_RequestID(t *testing.T) {
	tests := []struct {
		name      string
		requestID string
		wantSame  bool
	}{
		{name: "要求のヘッダがある場合_同じ値を返すこと", requestID: "trace-123", wantSame: true},
		{name: "要求のヘッダが無い場合_新しい値を返すこと", requestID: "", wantSame: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			mux := http.NewServeMux()
			mux.Handle("/api/", NotImplemented())
			h := WithRequest(slog.New(slog.NewJSONHandler(io.Discard, nil)), mux)
			req := httptest.NewRequest(http.MethodGet, "/api/anything", nil)
			if tt.requestID != "" {
				req.Header.Set(HeaderRequestID, tt.requestID)
			}
			rec := httptest.NewRecorder()

			// Act
			h.ServeHTTP(rec, req)

			// Assert
			got := rec.Header().Get(HeaderRequestID)
			if got == "" {
				t.Fatalf("応答のヘッダ %s が無い", HeaderRequestID)
			}
			if tt.wantSame && got != tt.requestID {
				t.Fatalf("応答のヘッダ %s = %q, want %q", HeaderRequestID, got, tt.requestID)
			}
		})
	}
}

func TestNotImplemented_Problem(t *testing.T) {
	tests := []struct {
		name       string
		wantStatus int
		wantCode   string
	}{
		{name: "呼んだ場合_501とNOT_IMPLEMENTEDを返すこと", wantStatus: http.StatusNotImplemented, wantCode: CodeNotImplemented},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			mux := http.NewServeMux()
			mux.Handle("/api/", NotImplemented())
			h := WithRequest(slog.New(slog.NewJSONHandler(io.Discard, nil)), mux)
			req := httptest.NewRequest(http.MethodGet, "/api/anything", nil)
			req.Header.Set(HeaderRequestID, "trace-1")
			rec := httptest.NewRecorder()

			// Act
			h.ServeHTTP(rec, req)

			// Assert
			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
				t.Fatalf("Content-Type = %q", ct)
			}
			var p Problem
			if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
				t.Fatalf("本文が JSON でない: %v", err)
			}
			if p.Code != tt.wantCode || p.Status != tt.wantStatus || p.TraceID != "trace-1" {
				t.Fatalf("本文 = %+v", p)
			}
		})
	}
}
