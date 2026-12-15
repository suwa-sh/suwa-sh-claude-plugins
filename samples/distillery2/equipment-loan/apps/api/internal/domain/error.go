package domain

import "errors"

// 業務のエラーのコード (ADR 0011 と契約の ErrorCode)。status と Problem の本文への変換は handler が行う。
const (
	CodeValidationError    = "VALIDATION_ERROR"
	CodeInvalidPeriod      = "INVALID_PERIOD"
	CodeUnknownEquipment   = "UNKNOWN_EQUIPMENT"
	CodeUnknownEmployee    = "UNKNOWN_EMPLOYEE"
	CodeReservationOverlap = "RESERVATION_OVERLAP"
)

// Error は業務のエラー。コード (契約の ErrorCode) を持ち、handler がコードから status と Problem の本文に変える (ADR 0011)。
type Error struct {
	Code string
}

// NewError は、コードの業務のエラーを作る。
func NewError(code string) *Error { return &Error{Code: code} }

// Error は error の文としてコードを返す。
func (e *Error) Error() string { return e.Code }

// ErrorCode は、err が業務のエラーならそのコードを、違えば空文字を返す。
func ErrorCode(err error) string {
	var de *Error
	if errors.As(err, &de) {
		return de.Code
	}
	return ""
}

// システムのエラーの種類 (ADR 0012 の err_kind)。
const (
	ErrKindDBTimeout     = "db_timeout"
	ErrKindDBUnavailable = "db_unavailable"
	ErrKindDBError       = "db_error"
	ErrKindUnexpected    = "unexpected"
)

// SystemError は、業務のエラーでない失敗 (DB の失敗など)。応答は INTERNAL_ERROR にする (ADR 0011)。
// ログに出す項目 (op・err_kind・sqlstate) だけを持ち、元のエラーの文はログに出さない (ADR 0012)。
type SystemError struct {
	Op       string // 失敗した操作の名前 (例 store.InsertReservation)
	Kind     string // ErrKind* のどれか
	SQLState string // PostgreSQL が SQLSTATE を返したときだけ
	Err      error  // 元のエラー (errors.Is で種類を見るためだけに持つ。文はログに出さない)
}

// Error は、元のエラーの文を含めずに、操作の名前と種類だけを返す。
func (e *SystemError) Error() string { return e.Op + ": " + e.Kind }

// Unwrap は元のエラーを返す。
func (e *SystemError) Unwrap() error { return e.Err }
