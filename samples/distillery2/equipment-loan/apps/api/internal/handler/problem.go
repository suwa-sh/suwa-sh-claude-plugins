// Package handler は HTTP の受付の層。要求を読み、usecase を呼び、応答とエラーの型に変える (ADR 0003)。
package handler

import (
	"encoding/json"
	"net/http"
)

// 業務のエラーのコード (ADR 0011 と契約の ErrorCode)。
const (
	CodeNotImplemented = "NOT_IMPLEMENTED"
	CodeInternalError  = "INTERNAL_ERROR"
)

// Problem はエラーの応答の本文 (RFC 9457。契約の components.schemas.Problem)。
type Problem struct {
	Type    string `json:"type"`
	Title   string `json:"title"`
	Status  int    `json:"status"`
	Detail  string `json:"detail"`
	Code    string `json:"code"`
	TraceID string `json:"trace_id"`
}

// WriteProblem は Problem の本文を application/problem+json で書く。trace_id は要求の context から取る。
func WriteProblem(w http.ResponseWriter, r *http.Request, status int, code, title, detail string) {
	p := Problem{
		Type:    "about:blank",
		Title:   title,
		Status:  status,
		Detail:  detail,
		Code:    code,
		TraceID: TraceID(r.Context()),
	}
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(p)
}

// NotImplemented は、まだ機能が無い入口の応答 (501 と NOT_IMPLEMENTED。ADR 0006)。
func NotImplemented() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		WriteProblem(w, r, http.StatusNotImplemented, CodeNotImplemented,
			"まだ機能が無い入口", "この入口の機能は、まだ作られていない")
	})
}
