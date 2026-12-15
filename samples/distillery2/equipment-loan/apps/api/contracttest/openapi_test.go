package contracttest

import (
	"net/http"
	"strings"
	"testing"
)

// TestOpenAPIBundle は、HTTP の契約のまとめを読めることと、本番と同じ組み立ての API を起こせることを確かめる見本。
// 契約の operation のテストは、operation ごとに TestOperations の t.Run (名前は operationId) を足して書く。
func TestOpenAPIBundle(t *testing.T) {
	doc := loadOpenAPIBundle(t)
	if v, _ := doc["openapi"].(string); !strings.HasPrefix(v, "3.1") {
		t.Fatalf("契約のまとめの openapi の版 = %q, want 3.1 系", v)
	}
	components, _ := doc["components"].(map[string]any)
	schemas, _ := components["schemas"].(map[string]any)
	if _, ok := schemas["Problem"]; !ok {
		t.Fatal("契約のまとめに、エラーの本文の型 (components.schemas.Problem) が無い")
	}
	paths, ok := doc["paths"].(map[string]any)
	if !ok {
		t.Fatal("契約のまとめに paths が無い")
	}
	for p, item := range paths {
		ops, _ := item.(map[string]any)
		for method, op := range ops {
			if m, _ := op.(map[string]any); m != nil && method != "parameters" {
				if id, _ := m["operationId"].(string); id == "" {
					t.Errorf("%s %s に operationId が無い", strings.ToUpper(method), p)
				}
			}
		}
	}

	// 本番と同じ組み立て (app.NewHandler) が、契約の RequestId のとおりに X-Request-Id を返す
	srv := newServer(t, openPool(t))
	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Request-Id", "contract-sample")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("API に要求を送れない: %v", err)
	}
	defer func() { _ = res.Body.Close() }()
	if got := res.Header.Get("X-Request-Id"); got != "contract-sample" {
		t.Fatalf("応答のヘッダ X-Request-Id = %q, want contract-sample", got)
	}
}

// TestOperations は operation ごとの契約テスト。operation ごとに t.Run("<operationId>", ...) を足す
// (docs/foundation/conventions.md の F3)。中身は operation ごとのファイル (<operationId>_test.go) にある。
func TestOperations(t *testing.T) {
	t.Run("createReservation", testCreateReservation)
	t.Run("listEmployees", testListEmployees)
	t.Run("listEquipment", testListEquipment)
}
