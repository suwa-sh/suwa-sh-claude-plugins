package contracttest

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pgTypeOf は、契約の列の型から PostgreSQL の型への対応 (ADR 0004 の決まり。テストに持ってよい写しはこの対応だけ)。
// 契約のまとめは記録した時刻の型を datetime と書くので、ADR の date-time と同じ扱いにする。
var pgTypeOf = map[string]string{
	"uuid":      "uuid",
	"date":      "date",
	"text":      "text",
	"integer":   "integer",
	"datetime":  "timestamp with time zone",
	"date-time": "timestamp with time zone",
}

// describedFacts は、表の契約の形に欄が無く、表と列の説明に決まった言い方で書いた値
// (既定値・排他の制約・外部キーの名前。記憶に置いた前の段への指摘「表の契約に既定値と排他の制約の欄が無い」)。
// テストに写さず、実行のたびに契約のまとめの説明の文から読む (ADR 0006「期待する値を書き写さない」)。
type describedFacts struct {
	defaults   map[string]string // 列 → 既定値の式
	exclusions map[string]string // 制約の名前 → 定義
	fkNames    map[string]string // 外部キーの列 (カンマ区切り) → 制約の名前
}

// 説明の文の決まった言い方。
//
//	列: 「既定値は <関数の呼び出し>。」か「既定値は持たず」
//	表: 「排他の制約: 名前は <名前> で、<EXCLUDE の定義> とする」「外部キーの名前は <名前> と <名前> とする」
//
// 外部キーの名前は PostgreSQL の既定の付け方 (<表>_<列>_fkey) にし、名前から列を決める。
var (
	defaultRe   = regexp.MustCompile(`既定値は ([A-Za-z_][A-Za-z0-9_]*\([^()]*\))。`)
	exclusionRe = regexp.MustCompile(`排他の制約: 名前は ([a-z0-9_]+) で、(EXCLUDE .+?) とする`)
	fkSentence  = regexp.MustCompile(`外部キーの名前は (.+?) とする`)
	fkNameRe    = regexp.MustCompile(`[a-z0-9_]+_fkey`)
)

// factsFromContract は、表と列の説明の文から、既定値・排他の制約・外部キーの名前を読む。
// 「指定が無い」と「指定はあるが決まった言い方で読めない」を分け、後者は落とす
// (言い方が崩れたときに、照合が黙って抜けないように)。
func factsFromContract(t *testing.T, tbl RDBTable) describedFacts {
	t.Helper()
	f := describedFacts{defaults: map[string]string{}, exclusions: map[string]string{}, fkNames: map[string]string{}}
	for _, c := range tbl.Columns {
		if m := defaultRe.FindStringSubmatch(c.Description); m != nil {
			f.defaults[c.Name] = m[1]
		} else if strings.Contains(c.Description, "既定値") && !strings.Contains(c.Description, "既定値は持たず") {
			t.Errorf("列 %s.%s の説明の既定値を読めない (「既定値は <関数>()。」か「既定値は持たず」と書く): %s", tbl.Name, c.Name, c.Description)
		}
	}
	matches := exclusionRe.FindAllStringSubmatch(tbl.Description, -1)
	for _, m := range matches {
		f.exclusions[m[1]] = m[2]
	}
	if n := strings.Count(tbl.Description, "排他"); n != len(matches) {
		t.Errorf("表 %s の説明に「排他」が %d か所あるが、決まった言い方で読めた排他の制約は %d 個 (「排他の制約: 名前は <名前> で、<EXCLUDE の定義> とする」と書く)", tbl.Name, n, len(matches))
	}
	described := map[string]bool{}
	for _, m := range fkSentence.FindAllStringSubmatch(tbl.Description, -1) {
		for _, name := range fkNameRe.FindAllString(m[1], -1) {
			described[name] = true
		}
	}
	for _, fk := range tbl.ForeignKeys {
		key := strings.Join(fk.Columns, ",")
		name := tbl.Name + "_" + strings.Join(fk.Columns, "_") + "_fkey"
		if !described[name] {
			t.Errorf("外部キー %s%v の名前 %s が、表の説明の「外部キーの名前は … とする」に無い", tbl.Name, fk.Columns, name)
			continue
		}
		f.fkNames[key] = name
	}
	if len(described) != len(f.fkNames) {
		t.Errorf("表 %s の説明の外部キーの名前 %d 個のうち、契約の外部キーに当たるのは %d 個 (名前は <表>_<列>_fkey にする)", tbl.Name, len(described), len(f.fkNames))
	}
	return f
}

// TestRDBSchema は、DATABASE_URL の DB を、DB の契約のまとめの表ごとに照合する (ADR 0006)。
// DB を起こさない・移行を流さない (ゲートが、空の DB を用意する → 移行を流す → このテスト、の順で回す)。
func TestRDBSchema(t *testing.T) {
	pool := openPool(t)
	bundle := loadRDBBundle(t)
	for _, tbl := range bundle.Tables {
		t.Run(tbl.Name, func(t *testing.T) {
			checkTable(t, pool, tbl)
		})
	}
}

type dbColumn struct {
	name, dataType, isNullable string
	def                        *string
}

type dbConstraint struct {
	name, kind, def string
	cols            []string
	refTable        string
	refCols         []string
}

func checkTable(t *testing.T, pool *pgxpool.Pool, tbl RDBTable) {
	ctx := context.Background()
	facts := factsFromContract(t, tbl)

	cols := queryColumns(t, ctx, pool, tbl.Name)
	if len(cols) == 0 {
		t.Fatalf("表 %s が DB に無い", tbl.Name)
	}
	checkColumns(t, tbl, cols, facts)
	checkPrimaryKey(t, ctx, pool, tbl)
	checkConstraints(t, ctx, pool, tbl, queryConstraints(t, ctx, pool, tbl.Name), facts)
	checkNoExtraUniqueIndex(t, ctx, pool, tbl.Name)
}

func queryColumns(t *testing.T, ctx context.Context, pool *pgxpool.Pool, table string) map[string]dbColumn {
	t.Helper()
	rows, err := pool.Query(ctx, `SELECT column_name, data_type, is_nullable, column_default
		FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, table)
	if err != nil {
		t.Fatalf("列を読めない: %v", err)
	}
	defer rows.Close()
	out := map[string]dbColumn{}
	for rows.Next() {
		var c dbColumn
		if err := rows.Scan(&c.name, &c.dataType, &c.isNullable, &c.def); err != nil {
			t.Fatalf("列を読めない: %v", err)
		}
		out[c.name] = c
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("列を読めない: %v", err)
	}
	return out
}

func checkColumns(t *testing.T, tbl RDBTable, cols map[string]dbColumn, facts describedFacts) {
	t.Helper()
	inContract := map[string]bool{}
	for _, c := range tbl.Columns {
		inContract[c.Name] = true
		got, ok := cols[c.Name]
		if !ok {
			t.Errorf("列 %s.%s が DB に無い", tbl.Name, c.Name)
			continue
		}
		want, ok := pgTypeOf[c.Type]
		if !ok {
			t.Errorf("列 %s.%s の契約の型 %q に、DB の型の対応が無い (ADR 0004)", tbl.Name, c.Name, c.Type)
		} else if got.dataType != want {
			t.Errorf("列 %s.%s の型 = %s, 契約 %s は %s", tbl.Name, c.Name, got.dataType, c.Type, want)
		}
		if wantNull := map[bool]string{true: "YES", false: "NO"}[c.Nullable]; got.isNullable != wantNull {
			t.Errorf("列 %s.%s の NULL 可否 = %s, want %s", tbl.Name, c.Name, got.isNullable, wantNull)
		}
		wantDef, hasDef := facts.defaults[c.Name]
		switch {
		case hasDef && (got.def == nil || *got.def != wantDef):
			t.Errorf("列 %s.%s の既定値 = %v, want %s", tbl.Name, c.Name, deref(got.def), wantDef)
		case !hasDef && got.def != nil:
			t.Errorf("列 %s.%s に契約に無い既定値 %s がある", tbl.Name, c.Name, *got.def)
		}
	}
	for name := range cols {
		if !inContract[name] {
			t.Errorf("列 %s.%s が契約に無い", tbl.Name, name)
		}
	}
}

func deref(s *string) string {
	if s == nil {
		return "(なし)"
	}
	return *s
}

func checkPrimaryKey(t *testing.T, ctx context.Context, pool *pgxpool.Pool, tbl RDBTable) {
	t.Helper()
	var got []string
	err := pool.QueryRow(ctx, `SELECT COALESCE(ARRAY(
			SELECT a.attname FROM pg_index i
			JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
			WHERE i.indrelid = to_regclass('public.' || quote_ident($1)) AND i.indisprimary
			ORDER BY array_position(i.indkey::int2[], a.attnum)), '{}')`, tbl.Name).Scan(&got)
	if err != nil {
		t.Fatalf("主キーを読めない: %v", err)
	}
	if !slices.Equal(got, tbl.PrimaryKey) {
		t.Errorf("主キー %s = %v, want %v", tbl.Name, got, tbl.PrimaryKey)
	}
}

func queryConstraints(t *testing.T, ctx context.Context, pool *pgxpool.Pool, table string) []dbConstraint {
	t.Helper()
	rows, err := pool.Query(ctx, `SELECT c.conname, c.contype::text, pg_get_constraintdef(c.oid),
			COALESCE(ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY k(n, o)
				JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.o), '{}'),
			COALESCE(cf.relname::text, ''),
			COALESCE(ARRAY(SELECT a.attname FROM unnest(c.confkey) WITH ORDINALITY k(n, o)
				JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.o), '{}')
		FROM pg_constraint c LEFT JOIN pg_class cf ON cf.oid = c.confrelid
		WHERE c.conrelid = to_regclass('public.' || quote_ident($1))`, table)
	if err != nil {
		t.Fatalf("制約を読めない: %v", err)
	}
	defer rows.Close()
	var out []dbConstraint
	for rows.Next() {
		var c dbConstraint
		if err := rows.Scan(&c.name, &c.kind, &c.def, &c.cols, &c.refTable, &c.refCols); err != nil {
			t.Fatalf("制約を読めない: %v", err)
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("制約を読めない: %v", err)
	}
	return out
}

var literalRe = regexp.MustCompile(`'([^']*)'`)

// enumCheckShape は、列挙値の CHECK 制約の定義 (normalizeDef の後) の形。
// CHECK (col IN ('a')) は PostgreSQL が CHECK ((col = 'a'::text)) に、
// CHECK (col IN ('a', 'b')) は CHECK ((col = ANY (ARRAY['a'::text, 'b'::text]))) に直して返す。
// 列に関数をかけた形 (lower(col) など) や、否定の形は当たらない。
func enumCheckShape(col string) *regexp.Regexp {
	c := regexp.QuoteMeta(col)
	lit := `'[^']*'`
	return regexp.MustCompile(`^CHECK \(\(` + c + ` = (?:` + lit + `|ANY \(ARRAY\[` + lit + `(?:, ` + lit + `)*\]\))\)\)$`)
}

// normalizeDef は、制約の定義の文を比べられる形にする (型の明示 ::text などと、空白の違いを消す)。
func normalizeDef(s string) string {
	s = regexp.MustCompile(`::[a-z_ ]+?(\[\])?([,)\s]|$)`).ReplaceAllString(s, "$2")
	return strings.Join(strings.Fields(s), " ")
}

func checkConstraints(t *testing.T, ctx context.Context, pool *pgxpool.Pool, tbl RDBTable, cons []dbConstraint, facts describedFacts) {
	t.Helper()
	enumOf := map[string][]string{}
	typeOf := map[string]string{}
	for _, c := range tbl.Columns {
		if len(c.Enum) > 0 {
			enumOf[c.Name] = c.Enum
		}
		typeOf[c.Name] = pgTypeOf[c.Type]
	}
	checkedEnum := map[string]bool{}
	fkSeen := map[string]bool{}
	exSeen := map[string]bool{}
	for _, c := range cons {
		switch c.kind {
		case "p":
			// 主キーは checkPrimaryKey が見る
		case "c":
			if len(c.cols) != 1 || enumOf[c.cols[0]] == nil {
				t.Errorf("契約に無い CHECK 制約 %s: %s", c.name, c.def)
				continue
			}
			var got []string
			for _, m := range literalRe.FindAllStringSubmatch(c.def, -1) {
				got = append(got, m[1])
			}
			want := slices.Clone(enumOf[c.cols[0]])
			sort.Strings(got)
			sort.Strings(want)
			if !slices.Equal(got, want) {
				t.Errorf("列 %s.%s の列挙値 = %v, want %v (%s)", tbl.Name, c.cols[0], got, want, c.def)
			}
			if !enumCheckShape(c.cols[0]).MatchString(normalizeDef(c.def)) {
				t.Errorf("列 %s.%s の CHECK 制約が、列そのものと列挙値を比べる形でない (%s。移行は CHECK (%s IN (...)) と書く)", tbl.Name, c.cols[0], c.def, c.cols[0])
			}
			probeEnumCheck(t, ctx, pool, tbl.Name, c.cols[0], typeOf[c.cols[0]], c.def, enumOf[c.cols[0]])
			checkedEnum[c.cols[0]] = true
		case "f":
			fk, ok := findForeignKey(tbl, c.cols)
			if !ok {
				t.Errorf("契約に無い外部キー %s: %s", c.name, c.def)
				continue
			}
			if c.refTable != fk.References.Table || !slices.Equal(c.refCols, fk.References.Columns) {
				t.Errorf("外部キー %s の参照先 = %s%v, want %s%v", c.name, c.refTable, c.refCols, fk.References.Table, fk.References.Columns)
			}
			if want := facts.fkNames[strings.Join(c.cols, ",")]; c.name != want {
				t.Errorf("外部キー %v の名前 = %s, want %s", c.cols, c.name, want)
			}
			fkSeen[strings.Join(c.cols, ",")] = true
		case "x":
			want, ok := facts.exclusions[c.name]
			if !ok {
				t.Errorf("契約に無い排他の制約 %s: %s", c.name, c.def)
				continue
			}
			if normalizeDef(c.def) != normalizeDef(want) {
				t.Errorf("排他の制約 %s = %s, want %s", c.name, c.def, want)
			}
			exSeen[c.name] = true
		default:
			t.Errorf("契約に無い制約 %s (種類 %s): %s", c.name, c.kind, c.def)
		}
	}
	for col := range enumOf {
		if !checkedEnum[col] {
			t.Errorf("列 %s.%s の列挙値の CHECK 制約が DB に無い", tbl.Name, col)
		}
	}
	for _, fk := range tbl.ForeignKeys {
		if !fkSeen[strings.Join(fk.Columns, ",")] {
			t.Errorf("外部キー %s%v → %s%v が DB に無い", tbl.Name, fk.Columns, fk.References.Table, fk.References.Columns)
		}
	}
	for name := range facts.exclusions {
		if !exSeen[name] {
			t.Errorf("排他の制約 %s が DB に無い", name)
		}
	}
}

func findForeignKey(tbl RDBTable, cols []string) (RDBForeignKey, bool) {
	for _, fk := range tbl.ForeignKeys {
		if slices.Equal(fk.Columns, cols) {
			return fk, true
		}
	}
	return RDBForeignKey{}, false
}

// probeEnumCheck は、列挙値の CHECK 制約が、契約の列挙値を全部通し、契約に無い値を断ることを確かめる
// (式の中の文字列を比べるだけでは、IN と <> のような向きの違いを見分けられない)。
// 同じ名前と型の列だけを持つ一時の表に DB の制約の定義をそのまま付けて試し、取引ごと戻す (DB は変えない)。
func probeEnumCheck(t *testing.T, ctx context.Context, pool *pgxpool.Pool, table, col, pgType, def string, values []string) {
	t.Helper()
	if pgType == "" {
		return // 型の対応が無い列は checkColumns が落とす
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("列挙値の制約を試す取引を始められない: %v", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	ident := pgx.Identifier{col}.Sanitize()
	if _, err := tx.Exec(ctx, "CREATE TEMP TABLE enum_probe ("+ident+" "+pgType+")"); err != nil {
		t.Fatalf("列挙値の制約を試す表を作れない: %v", err)
	}
	if _, err := tx.Exec(ctx, "ALTER TABLE enum_probe ADD CONSTRAINT enum_probe_check "+def); err != nil {
		t.Fatalf("列 %s.%s の制約 %s を試せない: %v", table, col, def, err)
	}
	insert := "INSERT INTO enum_probe (" + ident + ") VALUES ($1)"
	for _, v := range values {
		if _, err := tx.Exec(ctx, insert, v); err != nil {
			t.Errorf("列 %s.%s の CHECK 制約が、契約の列挙値 %q を断る (%s): %v", table, col, v, def, err)
			return
		}
	}
	// 契約に無い値: 見本の 1 つと、列挙値の表記違い (大文字・前後の空白)
	outside := []string{"__not_in_contract__"}
	for _, v := range values {
		outside = append(outside, strings.ToUpper(v), " "+v, v+" ")
	}
	for _, v := range outside {
		if slices.Contains(values, v) {
			continue
		}
		// 断られると取引が止まるので、1 件ごとに savepoint へ戻す
		if _, err := tx.Exec(ctx, "SAVEPOINT probe"); err != nil {
			t.Fatalf("savepoint を置けない: %v", err)
		}
		if _, err := tx.Exec(ctx, insert, v); err == nil {
			t.Errorf("列 %s.%s の CHECK 制約が、契約に無い値 %q を通す (%s)", table, col, v, def)
		} else if pgErr := (*pgconn.PgError)(nil); !errors.As(err, &pgErr) || pgErr.Code != "23514" {
			t.Errorf("列 %s.%s に契約に無い値 %q を入れたときの失敗が CHECK 違反でない: %v", table, col, v, err)
		}
		if _, err := tx.Exec(ctx, "ROLLBACK TO SAVEPOINT probe"); err != nil {
			t.Fatalf("savepoint へ戻せない: %v", err)
		}
	}
}

// checkNoExtraUniqueIndex は、制約に属さない一意の索引 (条件付きの一意の索引など) が無いことを確かめる (ADR 0004)。
func checkNoExtraUniqueIndex(t *testing.T, ctx context.Context, pool *pgxpool.Pool, table string) {
	t.Helper()
	var n int
	err := pool.QueryRow(ctx, `SELECT count(*) FROM pg_index i
		WHERE i.indrelid = to_regclass('public.' || quote_ident($1)) AND i.indisunique
		AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid)`, table).Scan(&n)
	if err != nil {
		t.Fatalf("索引を読めない: %v", err)
	}
	if n > 0 {
		t.Errorf("表 %s に、契約に無い一意の索引が %d 個ある", table, n)
	}
}
