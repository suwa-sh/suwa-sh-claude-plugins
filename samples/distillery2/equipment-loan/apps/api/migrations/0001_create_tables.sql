-- 最初の移行: DB の契約 (contracts/db/) の表を作る (ADR 0004)。
-- 期間の重なりを止める排他の制約に、btree_gist の拡張を使う。
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 社員情報 (このシステムでは読むだけ)
CREATE TABLE employees (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    CONSTRAINT employees_pkey PRIMARY KEY (id)
);

-- 備品 (このシステムでは読むだけ)
CREATE TABLE equipment (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    kind text NOT NULL,
    CONSTRAINT equipment_pkey PRIMARY KEY (id)
);

-- 貸出予約 (追記だけ。ADR 0005)
CREATE TABLE reservations (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    equipment_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT reservations_pkey PRIMARY KEY (id),
    CONSTRAINT reservations_status_check CHECK (status IN ('reserved')),
    CONSTRAINT reservations_equipment_id_fkey FOREIGN KEY (equipment_id) REFERENCES equipment (id),
    CONSTRAINT reservations_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees (id),
    CONSTRAINT reservations_no_overlap EXCLUDE USING gist (
        equipment_id WITH =,
        daterange(start_date, end_date, '[]') WITH &&
    )
);
