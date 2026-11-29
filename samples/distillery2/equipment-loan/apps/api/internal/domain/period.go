package domain

import "time"

// Period は予約の期間 (開始日と終了日の両方を含む日単位。ADR 0010 の値オブジェクト)。
// NewPeriod を通してだけ作り、終了日が開始日より前の期間を作れない。
type Period struct {
	start time.Time
	end   time.Time
}

// NewPeriod は期間を作る。終了日が開始日より前なら、業務のエラー INVALID_PERIOD を返す (ADR 0010)。
// 開始日が今日より前でも制限しない (今日の日付を読まない。ADR 0006)。
func NewPeriod(start, end time.Time) (Period, error) {
	if end.Before(start) {
		return Period{}, NewError(CodeInvalidPeriod)
	}
	return Period{start: start, end: end}, nil
}

// Start は開始日を返す。
func (p Period) Start() time.Time { return p.start }

// End は終了日を返す。
func (p Period) End() time.Time { return p.end }

// Overlaps は、2 つの期間が 1 日でも重なるかを返す。一方の終了日と他方の開始日が同じ日なら重なる (ADR 0010)。
func (p Period) Overlaps(other Period) bool {
	return !p.end.Before(other.start) && !other.end.Before(p.start)
}

// Equal は、開始日と終了日が同じかを返す。
func (p Period) Equal(other Period) bool {
	return p.start.Equal(other.start) && p.end.Equal(other.end)
}
