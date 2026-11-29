package handler

import (
	"errors"
	"net/http"

	"equipment/api/internal/domain"
)

// problemText は、業務のエラーのコードごとの status と、利用者に見せる title と detail (契約の createReservation の応答の例の文言)。
var problemText = map[string]struct {
	status int
	title  string
	detail string
}{
	domain.CodeValidationError:    {http.StatusBadRequest, "要求の形が正しくない", "要求の本文の形が正しくない"},
	domain.CodeInvalidPeriod:      {http.StatusUnprocessableEntity, "期間の指定が誤っている", "終了日が開始日より前になっている"},
	domain.CodeUnknownEquipment:   {http.StatusUnprocessableEntity, "備品が見つからない", "指定した備品がいない"},
	domain.CodeUnknownEmployee:    {http.StatusUnprocessableEntity, "社員が見つからない", "指定した社員がいない"},
	domain.CodeReservationOverlap: {http.StatusConflict, "重なる予約がある", "同じ備品で期間が重なる予約がある"},
}

// 契約に例の文言が無い INTERNAL_ERROR の文。システムのエラーの詳細を入れない汎用の文にする (ADR 0011)。
const (
	internalErrorTitle  = "システムの中で失敗した"
	internalErrorDetail = "要求を処理できなかった。時間をおいてやり直す"
)

// WriteError は、usecase が返したエラーを Problem の本文で書く (ADR 0011)。
// 業務のエラーはコードから status と文言に変える。それ以外は INTERNAL_ERROR にして、error のログを出す (ADR 0012)。
func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	if t, ok := problemText[domain.ErrorCode(err)]; ok {
		WriteProblem(w, r, t.status, domain.ErrorCode(err), t.title, t.detail)
		return
	}
	attrs := []any{"op", "unknown", "err_kind", domain.ErrKindUnexpected}
	var se *domain.SystemError
	if errors.As(err, &se) {
		attrs = []any{"op", se.Op, "err_kind", se.Kind}
		if se.SQLState != "" {
			attrs = append(attrs, "sqlstate", se.SQLState)
		}
	}
	// 元のエラーの文は、接続先やユーザ名を含みうるので出さない (ADR 0012)
	LoggerFrom(r.Context()).Error("internal error", attrs...)
	WriteProblem(w, r, http.StatusInternalServerError, CodeInternalError, internalErrorTitle, internalErrorDetail)
}

// writeValidationError は、本文の形の誤り (VALIDATION_ERROR) を書く。
func writeValidationError(w http.ResponseWriter, r *http.Request) {
	WriteError(w, r, domain.NewError(domain.CodeValidationError))
}
