package store

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"equipment/api/internal/domain"
)

func TestRetryOnDeadlock_デッドロックの出し直し(t *testing.T) {
	deadlock := &pgconn.PgError{Code: "40P01"}
	overlap := &pgconn.PgError{Code: "23P01", ConstraintName: "reservations_no_overlap"}
	tests := []struct {
		name      string
		results   []error
		wantCalls int
		wantErr   error
	}{
		{name: "デッドロックの後に成立した場合_成功を返すこと", results: []error{deadlock, nil}, wantCalls: 2, wantErr: nil},
		{name: "デッドロックの後に排他の制約の違反になった場合_その違反を返すこと", results: []error{deadlock, overlap}, wantCalls: 2, wantErr: overlap},
		{name: "デッドロックが続いた場合_上限の回数で止めて最後の失敗を返すこと", results: []error{deadlock, deadlock, deadlock, nil}, wantCalls: 3, wantErr: deadlock},
		{name: "デッドロックでない失敗の場合_出し直さずに返すこと", results: []error{overlap, nil}, wantCalls: 1, wantErr: overlap},
		{name: "最初に成立した場合_1回だけ回すこと", results: []error{nil}, wantCalls: 1, wantErr: nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			calls := 0
			fn := func() error {
				err := tt.results[calls]
				calls++
				return err
			}

			// Act
			err := retryOnDeadlock(context.Background(), insertAttempts, fn)

			// Assert
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
			if calls != tt.wantCalls {
				t.Fatalf("回した回数 = %d, want %d", calls, tt.wantCalls)
			}
		})
	}
}

func TestRetryOnDeadlock_待ちを打ち切った場合_出し直さないこと(t *testing.T) {
	// Arrange
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	calls := 0
	fn := func() error {
		calls++
		return &pgconn.PgError{Code: "40P01"}
	}

	// Act
	err := retryOnDeadlock(ctx, insertAttempts, fn)

	// Assert
	if !isDeadlock(err) || calls != 1 {
		t.Fatalf("err = %v, 回した回数 = %d, want デッドロックで 1 回", err, calls)
	}
}

func TestMapInsertError_SQLSTATEの変換(t *testing.T) {
	tests := []struct {
		name         string
		err          error
		wantCode     string
		wantKind     string
		wantSQLState string
	}{
		{name: "排他の制約の違反の場合_RESERVATION_OVERLAPにすること", err: &pgconn.PgError{Code: "23P01", ConstraintName: "reservations_no_overlap"}, wantCode: domain.CodeReservationOverlap},
		{name: "備品の外部キーの違反の場合_UNKNOWN_EQUIPMENTにすること", err: &pgconn.PgError{Code: "23503", ConstraintName: "reservations_equipment_id_fkey"}, wantCode: domain.CodeUnknownEquipment},
		{name: "社員の外部キーの違反の場合_UNKNOWN_EMPLOYEEにすること", err: &pgconn.PgError{Code: "23503", ConstraintName: "reservations_employee_id_fkey"}, wantCode: domain.CodeUnknownEmployee},
		{name: "ほかのSQLSTATEの場合_sqlstateを持つシステムのエラーにすること", err: &pgconn.PgError{Code: "42P01"}, wantKind: domain.ErrKindDBError, wantSQLState: "42P01"},
		{name: "DBの待ちを打ち切った場合_db_timeoutのシステムのエラーにすること", err: fmt.Errorf("query: %w", context.DeadlineExceeded), wantKind: domain.ErrKindDBTimeout},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			in := tt.err

			// Act
			got := mapInsertError(in)

			// Assert
			if tt.wantCode != "" {
				if code := domain.ErrorCode(got); code != tt.wantCode {
					t.Fatalf("コード = %q, want %q", code, tt.wantCode)
				}
				return
			}
			var se *domain.SystemError
			if !errors.As(got, &se) {
				t.Fatalf("err = %v, want システムのエラー", got)
			}
			if se.Op != "store.InsertReservation" || se.Kind != tt.wantKind || se.SQLState != tt.wantSQLState {
				t.Fatalf("システムのエラー = %+v", se)
			}
		})
	}
}

func TestWrap_失敗の種類とSQLSTATE(t *testing.T) {
	tests := []struct {
		name         string
		err          error
		wantKind     string
		wantSQLState string
	}{
		{name: "接続に失敗した場合_db_unavailableにすること", err: &pgconn.ConnectError{}, wantKind: domain.ErrKindDBUnavailable},
		// pgx は、接続のときに DB が返した PgError を ConnectError で包む。同じ連なりに両方がある形を errors.Join で作る
		{name: "接続をDBがSQLSTATEを返して断った場合_db_unavailableにしてSQLSTATEも残すこと", err: errors.Join(&pgconn.ConnectError{}, &pgconn.PgError{Code: "28P01"}), wantKind: domain.ErrKindDBUnavailable, wantSQLState: "28P01"},
		{name: "接続の後に文が失敗した場合_db_errorにしてSQLSTATEを残すこと", err: &pgconn.PgError{Code: "42P01"}, wantKind: domain.ErrKindDBError, wantSQLState: "42P01"},
		{name: "DBの待ちを打ち切った場合_db_timeoutにすること", err: fmt.Errorf("query: %w", context.DeadlineExceeded), wantKind: domain.ErrKindDBTimeout},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Arrange
			in := tt.err

			// Act
			got := wrap("store.EquipmentExists", in)

			// Assert
			var se *domain.SystemError
			if !errors.As(got, &se) {
				t.Fatalf("err = %T, want システムのエラー", got)
			}
			if se.Op != "store.EquipmentExists" || se.Kind != tt.wantKind || se.SQLState != tt.wantSQLState {
				t.Fatalf("種類 = %q, SQLSTATE = %q, want %q, %q", se.Kind, se.SQLState, tt.wantKind, tt.wantSQLState)
			}
		})
	}
}
