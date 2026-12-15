package contracttest

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// fixtureMasterData は、契約の x-test-fixtures の master-data を入れる。
// 意味: 社員 3 人と備品 3 点がある。予約は無い (ID と名前は契約の説明の文のとおり)。
func fixtureMasterData(ctx context.Context, pool *pgxpool.Pool) error {
	if _, err := pool.Exec(ctx, `INSERT INTO employees (id, name) VALUES
		('10000000-0000-4000-8000-000000000001', '社員A'),
		('10000000-0000-4000-8000-000000000002', '社員B'),
		('10000000-0000-4000-8000-000000000003', '社員C')`); err != nil {
		return err
	}
	_, err := pool.Exec(ctx, `INSERT INTO equipment (id, name, kind) VALUES
		('20000000-0000-4000-8000-000000000001', 'プロジェクターA', 'プロジェクター'),
		('20000000-0000-4000-8000-000000000002', 'プロジェクターB', 'プロジェクター'),
		('20000000-0000-4000-8000-000000000003', 'カメラB', 'カメラ')`)
	return err
}

// fixtureExistingReservation は、契約の x-test-fixtures の existing-reservation を入れる。
// 意味: master-data に加えて、貸出予約が 1 件だけある (予約 ID・期間・記録した時刻は契約の説明の文のとおり)。
func fixtureExistingReservation(ctx context.Context, pool *pgxpool.Pool) error {
	if err := fixtureMasterData(ctx, pool); err != nil {
		return err
	}
	_, err := pool.Exec(ctx, `INSERT INTO reservations
		(id, equipment_id, employee_id, start_date, end_date, status, created_at) VALUES
		('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
		 '10000000-0000-4000-8000-000000000001', '2030-12-01', '2030-12-03', 'reserved',
		 '2026-11-20T00:00:00Z')`)
	return err
}
