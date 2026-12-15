package domain

import (
	"errors"
	"testing"
	"time"
)

func day(s string) time.Time {
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		panic(err)
	}
	return d
}

func TestNewPeriod_期間の正しさ(t *testing.T) {
	tests := []struct {
		name     string
		start    string
		end      string
		wantCode string
	}{
		{name: "終了日が開始日より前の場合_INVALID_PERIODの業務のエラーを返すこと", start: "2026-12-03", end: "2026-12-01", wantCode: "INVALID_PERIOD"},
		{name: "終了日が開始日の前日の場合_INVALID_PERIODの業務のエラーを返すこと", start: "2026-12-03", end: "2026-12-02", wantCode: "INVALID_PERIOD"},
		{name: "開始日と終了日が同じ日の場合_1日の期間を作ること", start: "2026-12-04", end: "2026-12-04"},
		{name: "終了日が開始日より後の場合_開始日と終了日を持つ期間を作ること", start: "2026-12-01", end: "2026-12-03"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			start, end := day(tt.start), day(tt.end)

			// Act
			p, err := NewPeriod(start, end)

			// Assert
			if tt.wantCode != "" {
				var de *Error
				if !errors.As(err, &de) {
					t.Fatalf("err = %v, want 業務のエラー %s", err, tt.wantCode)
				}
				if de.Code != tt.wantCode {
					t.Fatalf("コード = %q, want %q", de.Code, tt.wantCode)
				}
				return
			}
			if err != nil {
				t.Fatalf("err = %v, want nil", err)
			}
			if !p.Start().Equal(start) || !p.End().Equal(end) {
				t.Fatalf("期間 = %s〜%s, want %s〜%s", p.Start().Format(time.DateOnly), p.End().Format(time.DateOnly), tt.start, tt.end)
			}
		})
	}
}

func TestPeriod_Overlaps(t *testing.T) {
	// 登録済みの予約の期間は 2026-12-01 から 2026-12-03 (シナリオと同じ)
	tests := []struct {
		name  string
		start string
		end   string
		want  bool
	}{
		{name: "登録済みの期間の終了日に始まる場合_重なること", start: "2026-12-03", end: "2026-12-05", want: true},
		{name: "登録済みの期間の開始日に終わる場合_重なること", start: "2026-11-29", end: "2026-12-01", want: true},
		{name: "登録済みの期間の中に収まる場合_重なること", start: "2026-12-02", end: "2026-12-02", want: true},
		{name: "登録済みの期間を含む場合_重なること", start: "2026-11-30", end: "2026-12-05", want: true},
		{name: "登録済みの期間と同じ場合_重なること", start: "2026-12-01", end: "2026-12-03", want: true},
		{name: "登録済みの期間の終了日の翌日に始まる場合_重ならないこと", start: "2026-12-04", end: "2026-12-05", want: false},
		{name: "登録済みの期間の開始日の前日に終わる場合_重ならないこと", start: "2026-11-29", end: "2026-11-30", want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			existing, err := NewPeriod(day("2026-12-01"), day("2026-12-03"))
			if err != nil {
				t.Fatalf("登録済みの期間を作れない: %v", err)
			}
			requested, err := NewPeriod(day(tt.start), day(tt.end))
			if err != nil {
				t.Fatalf("申込みの期間を作れない: %v", err)
			}

			// Act
			got := requested.Overlaps(existing)

			// Assert
			if got != tt.want {
				t.Fatalf("Overlaps = %v, want %v", got, tt.want)
			}
		})
	}
}
