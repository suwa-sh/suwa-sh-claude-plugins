package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"equipment/api/internal/domain"
)

// PostgreSQL の SQLSTATE と制約の名前 (ADR 0011。制約の名前は DB の契約の reservations の説明)。
const (
	sqlStateExclusionViolation  = "23P01"
	sqlStateForeignKeyViolation = "23503"
	sqlStateDeadlockDetected    = "40P01"
	constraintEquipmentFK       = "reservations_equipment_id_fkey"
	constraintEmployeeFK        = "reservations_employee_id_fkey"
)

// Store は PostgreSQL の読み書き。usecase の読み書きの口 (ReservationStore・ChoiceStore) を満たす。
// 貸出予約に更新と削除のメソッドを持たない。備品と社員は読むだけにする (ADR 0005)。
type Store struct {
	Pool *pgxpool.Pool
}

// New は Store を作る。
func New(pool *pgxpool.Pool) *Store { return &Store{Pool: pool} }

// EquipmentExists は、備品がいるかを返す。
func (s *Store) EquipmentExists(ctx context.Context, id domain.EquipmentID) (bool, error) {
	var ok bool
	err := s.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM equipment WHERE id = $1::uuid)`, string(id)).Scan(&ok)
	if err != nil {
		return false, wrap("store.EquipmentExists", err)
	}
	return ok, nil
}

// EmployeeExists は、社員がいるかを返す。
func (s *Store) EmployeeExists(ctx context.Context, id domain.EmployeeID) (bool, error) {
	var ok bool
	err := s.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM employees WHERE id = $1::uuid)`, string(id)).Scan(&ok)
	if err != nil {
		return false, wrap("store.EmployeeExists", err)
	}
	return ok, nil
}

// ListReservationsInPeriod は、備品の貸出予約のうち、開始日と終了日が期間と交わるものを返す。
// 重なりの判定そのものは usecase が domain の Period.Overlaps で行う。ここでは読む行を絞るだけにする。
// 予約の判定に CURRENT_DATE を使わない (ADR 0006)。
func (s *Store) ListReservationsInPeriod(ctx context.Context, equipmentID domain.EquipmentID, period domain.Period) ([]domain.Reservation, error) {
	const op = "store.ListReservationsInPeriod"
	rows, err := s.Pool.Query(ctx, `SELECT id::text, equipment_id::text, employee_id::text, start_date, end_date, status, created_at
		FROM reservations
		WHERE equipment_id = $1::uuid AND start_date <= $3::date AND end_date >= $2::date
		ORDER BY created_at, id`,
		string(equipmentID), dateParam(period.Start()), dateParam(period.End()))
	if err != nil {
		return nil, wrap(op, err)
	}
	defer rows.Close()
	var out []domain.Reservation
	for rows.Next() {
		r, err := scanReservation(rows)
		if err != nil {
			return nil, wrap(op, err)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, wrap(op, err)
	}
	return out, nil
}

// InsertReservation は、予約済みの貸出予約を 1 件記録する。予約ID と記録した時刻は DB の既定値で付ける (ADR 0004・0005)。
// 同時に届いた 2 つの記録が排他の制約を確かめ合うと、DB がデッドロックを検出して一方を打ち切る (40P01)。
// 打ち切られた側は記録を数回まで出し直す。出し直した記録は、先に記録した側の確定を待って
// 排他の制約の違反 (23P01) か成立になるので、usecase が送り直しか重なりかを決められる。
func (s *Store) InsertReservation(ctx context.Context, equipmentID domain.EquipmentID, employeeID domain.EmployeeID, period domain.Period) (domain.Reservation, error) {
	var r domain.Reservation
	err := retryOnDeadlock(ctx, insertAttempts, func() error {
		row := s.Pool.QueryRow(ctx, `INSERT INTO reservations (equipment_id, employee_id, start_date, end_date, status)
		VALUES ($1::uuid, $2::uuid, $3::date, $4::date, $5)
		RETURNING id::text, equipment_id::text, employee_id::text, start_date, end_date, status, created_at`,
			string(equipmentID), string(employeeID), dateParam(period.Start()), dateParam(period.End()), string(domain.StatusReserved))
		var err error
		r, err = scanReservation(row)
		return err
	})
	if err != nil {
		return domain.Reservation{}, mapInsertError(err)
	}
	return r, nil
}

// insertAttempts は、デッドロックで打ち切られた記録を出し直す回数の上限 (最初の 1 回を含む)。
// DB がデッドロックを検出するまでの待ち (既定 1 秒) を重ねても、1 つの要求の DB の待ちの上限 (5 秒) に収まる回数にする。
const insertAttempts = 3

// retryOnDeadlock は、fn がデッドロック (40P01) で失敗したときだけ、attempts 回まで fn を回す。
// ほかの失敗と成功は、そのまま返す。回数を使い切ったら、最後の失敗を返す。待ちを打ち切ったら、その時点で止める。
func retryOnDeadlock(ctx context.Context, attempts int, fn func() error) error {
	var err error
	for i := 0; i < attempts; i++ {
		err = fn()
		if !isDeadlock(err) || ctx.Err() != nil {
			return err
		}
	}
	return err
}

// isDeadlock は、DB がデッドロックを検出して打ち切った失敗 (40P01) かを返す。
func isDeadlock(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == sqlStateDeadlockDetected
}

// ListEmployees は社員を全員返す。並び順は氏名の文字のコードの順 (照合順序 C)、同じ氏名は社員 ID の順 (契約 listEmployees)。
func (s *Store) ListEmployees(ctx context.Context) ([]domain.Employee, error) {
	const op = "store.ListEmployees"
	rows, err := s.Pool.Query(ctx, `SELECT id::text, name FROM employees ORDER BY name COLLATE "C", id`)
	if err != nil {
		return nil, wrap(op, err)
	}
	defer rows.Close()
	out := []domain.Employee{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, wrap(op, err)
		}
		out = append(out, domain.Employee{ID: domain.EmployeeID(id), Name: name})
	}
	if err := rows.Err(); err != nil {
		return nil, wrap(op, err)
	}
	return out, nil
}

// ListEquipment は備品を全部返す。並び順は備品の種類、備品名の順に文字のコードの順 (照合順序 C)、同じなら備品 ID の順 (契約 listEquipment)。
func (s *Store) ListEquipment(ctx context.Context) ([]domain.Equipment, error) {
	const op = "store.ListEquipment"
	rows, err := s.Pool.Query(ctx, `SELECT id::text, name, kind FROM equipment ORDER BY kind COLLATE "C", name COLLATE "C", id`)
	if err != nil {
		return nil, wrap(op, err)
	}
	defer rows.Close()
	out := []domain.Equipment{}
	for rows.Next() {
		var id, name, kind string
		if err := rows.Scan(&id, &name, &kind); err != nil {
			return nil, wrap(op, err)
		}
		out = append(out, domain.Equipment{ID: domain.EquipmentID(id), Name: name, Kind: kind})
	}
	if err := rows.Err(); err != nil {
		return nil, wrap(op, err)
	}
	return out, nil
}

// scanReservation は、貸出予約の 1 行を domain の Reservation にする。
func scanReservation(row pgx.Row) (domain.Reservation, error) {
	var (
		id, equipmentID, employeeID, status string
		start, end, createdAt               time.Time
	)
	if err := row.Scan(&id, &equipmentID, &employeeID, &start, &end, &status, &createdAt); err != nil {
		return domain.Reservation{}, err
	}
	period, err := domain.NewPeriod(start, end)
	if err != nil {
		return domain.Reservation{}, err
	}
	return domain.Reservation{
		ID:          domain.ReservationID(id),
		EquipmentID: domain.EquipmentID(equipmentID),
		EmployeeID:  domain.EmployeeID(employeeID),
		Period:      period,
		Status:      domain.ReservationStatus(status),
		CreatedAt:   createdAt,
	}, nil
}

// dateParam は、日付を DB に渡す YYYY-MM-DD の文字列にする。
func dateParam(t time.Time) string { return t.Format(time.DateOnly) }

// mapInsertError は、記録の失敗を業務のエラーかシステムのエラーに変える (ADR 0011)。
// 23P01 (排他の制約の違反) は RESERVATION_OVERLAP、23503 (外部キーの違反) は制約の名前で UNKNOWN_EQUIPMENT か UNKNOWN_EMPLOYEE。
func mapInsertError(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		switch {
		case pg.Code == sqlStateExclusionViolation:
			return domain.NewError(domain.CodeReservationOverlap)
		case pg.Code == sqlStateForeignKeyViolation && pg.ConstraintName == constraintEquipmentFK:
			return domain.NewError(domain.CodeUnknownEquipment)
		case pg.Code == sqlStateForeignKeyViolation && pg.ConstraintName == constraintEmployeeFK:
			return domain.NewError(domain.CodeUnknownEmployee)
		}
	}
	return wrap("store.InsertReservation", err)
}

// wrap は、DB の失敗をシステムのエラーとして包む。store は自分ではログを出さない (ADR 0012)。
// 失敗の種類と SQLSTATE は別々に決める。接続の失敗は、DB が SQLSTATE を返して断ったとき
// (パスワードの不一致など。pgx は PgError を ConnectError で包む) も db_unavailable にし、SQLSTATE も残す。
func wrap(op string, err error) error {
	se := &domain.SystemError{Op: op, Kind: domain.ErrKindDBError, Err: err}
	var connectErr *pgconn.ConnectError
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		se.Kind = domain.ErrKindDBTimeout
	case errors.As(err, &connectErr):
		se.Kind = domain.ErrKindDBUnavailable
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		se.SQLState = pg.Code
	}
	return se
}
