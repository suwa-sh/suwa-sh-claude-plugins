// Package contracttest は API の契約テストと、その部品 (契約のまとめの読み込み・pending・loadFixture・newServer) を持つ (ADR 0006)。
// アプリのコードからは読み込まない。期待する値は、実行のたびに契約のまとめ (contracts/generated/) を読んで作る。
package contracttest

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"gopkg.in/yaml.v3"

	"equipment/api/internal/app"
)

// RDBBundle は DB の契約のまとめ (contracts/generated/rdb-schema.bundle.yaml)。
type RDBBundle struct {
	Datastore string     `yaml:"datastore"`
	Version   string     `yaml:"version"`
	Tables    []RDBTable `yaml:"tables"`
}

// RDBTable は契約の表 1 つ。
type RDBTable struct {
	Name        string          `yaml:"name"`
	Description string          `yaml:"description"`
	Columns     []RDBColumn     `yaml:"columns"`
	PrimaryKey  []string        `yaml:"primary_key"`
	ForeignKeys []RDBForeignKey `yaml:"foreign_keys"`
}

// RDBColumn は契約の列 1 つ。
type RDBColumn struct {
	Name        string   `yaml:"name"`
	Type        string   `yaml:"type"`
	Nullable    bool     `yaml:"nullable"`
	Enum        []string `yaml:"enum"`
	Description string   `yaml:"description"`
}

// RDBForeignKey は契約の外部キー 1 つ。
type RDBForeignKey struct {
	Columns    []string `yaml:"columns"`
	References struct {
		Table   string   `yaml:"table"`
		Columns []string `yaml:"columns"`
	} `yaml:"references"`
}

// repoRoot は、作業フォルダから上へたどって contracts/generated を持つフォルダを返す。
func repoRoot(t testing.TB) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatalf("作業フォルダを読めない: %v", err)
	}
	for {
		if st, err := os.Stat(filepath.Join(dir, "contracts", "generated")); err == nil && st.IsDir() {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("contracts/generated を持つリポのルートが見つからない")
		}
		dir = parent
	}
}

// readBundle は契約のまとめを YAML として読む (out は構造体か map)。
func readBundle(t testing.TB, name string, out any) {
	t.Helper()
	path := filepath.Join(repoRoot(t), "contracts", "generated", name)
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("契約のまとめを読めない (%s): %v", path, err)
	}
	if err := yaml.Unmarshal(b, out); err != nil {
		t.Fatalf("契約のまとめが YAML でない (%s): %v", path, err)
	}
}

// loadRDBBundle は DB の契約のまとめを読む。
func loadRDBBundle(t testing.TB) RDBBundle {
	t.Helper()
	var b RDBBundle
	readBundle(t, "rdb-schema.bundle.yaml", &b)
	if len(b.Tables) == 0 {
		t.Fatal("DB の契約のまとめに表が無い")
	}
	return b
}

// loadOpenAPIBundle は HTTP の契約のまとめを読む (OpenAPI 3.1 の文書をそのまま map で返す)。
func loadOpenAPIBundle(t testing.TB) map[string]any {
	t.Helper()
	var doc map[string]any
	readBundle(t, "openapi.bundle.yaml", &doc)
	return doc
}

// openPool は DATABASE_URL の DB につなぐ。DB を起こさない・移行を流さない。接続先が無ければ、飛ばさずに落とす。
func openPool(t testing.TB) *pgxpool.Pool {
	t.Helper()
	readMigrations(t)
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Fatal("DATABASE_URL が無い (テスト用の DB の接続先を渡す。.distillery/config.yaml の test_db.env)")
	}
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatalf("DB の接続の設定が読めない: %v", errKind(err))
	}
	// 接続先の確かめは、プールが新しくつなぐたびに行う (AfterConnect)。確かめに落ちた接続はプールに入らない。
	// 最初の 1 本だけを確かめると、つなぎ直した接続が別の DB に向いたとき、そこの表を空にしうる。
	wantDataDir := filepath.Join(repoRoot(t), ".tmp", "test-db", "data")
	cfg.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
		return checkTestDB(ctx, conn, wantDataDir)
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatalf("DB の接続の設定が読めない: %v", errKind(err))
	}
	if err := pool.Ping(context.Background()); err != nil {
		pool.Close()
		var nt *notTestDBError
		if errors.As(err, &nt) {
			t.Fatalf("接続先がテスト用の DB でないので、表を空にせずに止めた: %s", nt.reason)
		}
		t.Fatalf("DB につながらない: %v", errKind(err))
	}
	t.Cleanup(pool.Close)
	return pool
}

// notTestDBError は、接続先が使い捨てのテスト用の DB でないことを表す。理由の文に接続先の文字列を入れない。
type notTestDBError struct{ reason string }

func (e *notTestDBError) Error() string { return e.reason }

// checkTestDB は、接続先が使い捨てのテスト用の DB かを、書き込む前に確かめる (scripts/db/test-db.sh と同じ基準)。
// 1. DB の名前が _test で終わる。2. 接続先が手元の loopback。3. DB の置き場が、準備のスクリプトが作ったクラスタ (wantDataDir)。
// 置き場は、シンボリックリンクを解いた実体のパスでも比べる (macOS の /tmp と /private/tmp)。接続先の文字列は出さない。
func checkTestDB(ctx context.Context, conn *pgx.Conn, wantDataDir string) error {
	var name, dataDir string
	var loopback bool
	err := conn.QueryRow(ctx, `SELECT current_database(),
		current_setting('data_directory'),
		COALESCE(inet_server_addr() <<= '127.0.0.0/8'::inet OR inet_server_addr() = '::1'::inet, false)`).Scan(&name, &dataDir, &loopback)
	switch {
	case err != nil:
		return &notTestDBError{reason: "接続先を確かめられない: " + errKind(err)}
	case !strings.HasSuffix(name, "_test"):
		return &notTestDBError{reason: "DB の名前が _test で終わらない"}
	case !loopback:
		return &notTestDBError{reason: "接続先が 127.0.0.1 か ::1 でない"}
	case !sameDir(dataDir, wantDataDir):
		return &notTestDBError{reason: "DB の置き場が " + wantDataDir + " のクラスタでない"}
	}
	return nil
}

// sameDir は、2 つのパスが同じフォルダかを、書いたままのパスと実体のパスの両方で比べる。
func sameDir(a, b string) bool {
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	ra, errA := filepath.EvalSymlinks(a)
	rb, errB := filepath.EvalSymlinks(b)
	return errA == nil && errB == nil && ra == rb
}

// readMigrations は、移行ファイル (apps/api/migrations/) の一覧と中身を読む。
// DB の中身は移行ファイルから決まるが、go test の結果の再利用 (テストのキャッシュ) は DB を見ない。
// テストの中で読んだファイルはキャッシュの鍵に入るので、ここで読むと、移行ファイルだけを変えたときに前の成功を再利用しない。
func readMigrations(t testing.TB) {
	t.Helper()
	dir := filepath.Join(repoRoot(t), "apps", "api", "migrations")
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("移行ファイルの置き場を読めない (%s): %v", dir, err)
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if _, err := os.ReadFile(filepath.Join(dir, e.Name())); err != nil {
			t.Fatalf("移行ファイルを読めない (%s): %v", e.Name(), err)
		}
	}
}

// errKind は、接続先を含みうる元の文を出さずに、失敗の種類だけを返す。
func errKind(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "timeout"
	}
	return fmt.Sprintf("%T", err)
}

// newServer は本番と同じ組み立て (app.NewHandler) の API を httptest で起こす (ADR 0006)。
func newServer(t testing.TB, pool *pgxpool.Pool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(app.NewHandler(app.Deps{DB: pool, Logger: slog.New(slog.NewJSONHandler(io.Discard, nil))}))
	t.Cleanup(srv.Close)
	return srv
}

// pending は、まだ実装が無い要素の契約テストを保留にする。要素の t.Run の最初の行で呼び、その下にテストの中身を全部書く。
// 機能の担当は、実装の後でこの 1 行を消す (ADR 0006)。
//
//nolint:unused // 機能の契約テストが使う (基盤の時点では、実装の無い要素が無い)
func pending(t *testing.T, reason string) {
	t.Helper()
	t.Skip("保留: " + reason)
}

// fixtures は、契約の例の fixture の名前 (x-test-fixtures) ごとに、データを DB に直接入れる関数。
// 機能の担当が、契約に足した fixture の名前をここに足す。
//
//nolint:unused // 機能の契約テストが使う (基盤の時点では、fixture を持つ例が無い)
var fixtures = map[string]func(ctx context.Context, pool *pgxpool.Pool) error{
	"master-data":          fixtureMasterData,
	"existing-reservation": fixtureExistingReservation,
}

// loadFixture は、名前の fixture のデータを DB に直接入れる。知らない名前は落とす (ADR 0006)。
//
//nolint:unused // 機能の契約テストが使う (基盤の時点では、fixture を持つ例が無い)
func loadFixture(t *testing.T, pool *pgxpool.Pool, name string) {
	t.Helper()
	f, ok := fixtures[name]
	if !ok {
		t.Fatalf("知らない fixture の名前: %q (contracttest の fixtures に足す)", name)
	}
	if err := f(context.Background(), pool); err != nil {
		t.Fatalf("fixture %q を入れられない: %v", name, err)
	}
}

// truncateAppTables は、契約の表 (アプリの表) を全部空にする。契約の例ごとに、最初に呼ぶ (ADR 0006)。
// 流した移行の記録 (schema_migrations) は契約に無いので消さない。
//
//nolint:unused // 機能の契約テストが使う (基盤の時点では、例を持つ operation が無い)
func truncateAppTables(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	b := loadRDBBundle(t)
	names := make([]string, 0, len(b.Tables))
	for _, tbl := range b.Tables {
		names = append(names, `"`+tbl.Name+`"`)
	}
	if _, err := pool.Exec(context.Background(), "TRUNCATE "+strings.Join(names, ", ")+" CASCADE"); err != nil {
		t.Fatalf("アプリの表を空にできない: %v", err)
	}
}
