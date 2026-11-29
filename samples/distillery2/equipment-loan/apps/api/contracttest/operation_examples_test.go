package contracttest

// operation の契約テストの共通の手順 (contract-tests.md の「HTTP の operation のテスト用の例」)。
// 応答の例ごとに、同名の要求の例を送り、status・本文の schema・code・expect の項目を、契約のまとめと照合する。

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
)

// httpMethods は、path item の中で operation を表すキー。
var httpMethods = []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"}

// testRequestKeys は、x-test-requests の値に書けるキー (contract-tests.md)。
var testRequestKeys = map[string]bool{"path": true, "query": true, "headers": true, "fixture": true, "expect": true}

// normalizedOpenAPI は、HTTP の契約のまとめを読み、JSON と同じ形 (数は float64) にそろえて返す。
// 応答の本文 (JSON) と、契約の例を同じ型で比べるため。
func normalizedOpenAPI(t *testing.T) map[string]any {
	t.Helper()
	raw := loadOpenAPIBundle(t)
	b, err := json.Marshal(raw)
	if err != nil {
		t.Fatalf("契約のまとめを JSON にできない: %v", err)
	}
	var doc map[string]any
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatalf("契約のまとめを読み直せない: %v", err)
	}
	return doc
}

// foundOperation は、operationId で見つけた operation。
type foundOperation struct {
	method string
	path   string
	op     map[string]any
}

// findOperation は、operationId の operation を契約のまとめから探す。無ければ落とす。
func findOperation(t *testing.T, doc map[string]any, operationID string) foundOperation {
	t.Helper()
	paths, _ := doc["paths"].(map[string]any)
	for p, item := range paths {
		ops, _ := item.(map[string]any)
		for _, m := range httpMethods {
			op, ok := ops[m].(map[string]any)
			if ok && op["operationId"] == operationID {
				return foundOperation{method: strings.ToUpper(m), path: p, op: op}
			}
		}
	}
	t.Fatalf("契約のまとめに operation %s が無い", operationID)
	return foundOperation{}
}

// derefRef は、#/ で始まる $ref を契約のまとめの中で解く (解いた先がまた $ref なら続けて解く)。
func derefRef(t *testing.T, doc map[string]any, v any) map[string]any {
	t.Helper()
	m, _ := v.(map[string]any)
	for i := 0; m != nil && i < 16; i++ {
		ref, ok := m["$ref"].(string)
		if !ok {
			return m
		}
		m = resolvePointer(t, doc, ref)
	}
	return m
}

// resolvePointer は、#/a/b の形の JSON Pointer を解く。解けなければ落とす。
func resolvePointer(t *testing.T, doc map[string]any, ref string) map[string]any {
	t.Helper()
	if !strings.HasPrefix(ref, "#/") {
		t.Fatalf("知らない $ref の形: %q (#/ で始まる文書の中の参照だけを扱う)", ref)
	}
	var cur any = doc
	for _, part := range strings.Split(strings.TrimPrefix(ref, "#/"), "/") {
		part = strings.ReplaceAll(strings.ReplaceAll(part, "~1", "/"), "~0", "~")
		m, ok := cur.(map[string]any)
		if !ok {
			t.Fatalf("$ref %q を解けない", ref)
		}
		cur = m[part]
	}
	m, ok := cur.(map[string]any)
	if !ok {
		t.Fatalf("$ref %q の先が object でない", ref)
	}
	return m
}

// namedExample は、media の examples の 1 件。
type namedExample struct {
	value   any
	headers map[string]any
}

// mediaExamples は、media (content の 1 件) の example と examples を名前ごとに返す。
func mediaExamples(t *testing.T, doc map[string]any, media map[string]any) map[string]namedExample {
	t.Helper()
	out := map[string]namedExample{}
	if v, ok := media["example"]; ok {
		out["example"] = namedExample{value: v}
	}
	exs, _ := media["examples"].(map[string]any)
	for name, raw := range exs {
		ex := derefRef(t, doc, raw)
		if ex == nil {
			t.Fatalf("例 %s が object でない", name)
		}
		value, ok := ex["value"]
		if !ok {
			t.Fatalf("例 %s に value が無い (externalValue は扱わない)", name)
		}
		headers, _ := ex["x-headers"].(map[string]any)
		out[name] = namedExample{value: value, headers: headers}
	}
	return out
}

// singleMedia は、content の 1 件を返す。content が無ければ空。2 件以上は扱わない (落とす)。
func singleMedia(t *testing.T, holder map[string]any) (string, map[string]any) {
	t.Helper()
	content, _ := holder["content"].(map[string]any)
	if len(content) == 0 {
		return "", nil
	}
	if len(content) > 1 {
		t.Fatalf("content に media type が 2 つ以上ある。契約テストは 1 つだけを扱う")
	}
	for mt, m := range content {
		media, _ := m.(map[string]any)
		return mt, media
	}
	return "", nil
}

// exampleCase は、応答の例 1 件ごとの契約テストの計画。
type exampleCase struct {
	status     int
	name       string
	mediaType  string
	schema     map[string]any
	response   any
	hasBody    bool
	reqBody    any
	hasReqBody bool
	reqMedia   string
	headers    map[string]string
	url        string
	fixture    string
	expect     []string
	resHeaders map[string]any
}

// runOperationExamples は、operation の応答の例ごとに要求を送り、契約のまとめと照合する。
func runOperationExamples(t *testing.T, operationID string) {
	t.Helper()
	doc := normalizedOpenAPI(t)
	found := findOperation(t, doc, operationID)
	cases := planCases(t, doc, found)
	if len(cases) == 0 {
		t.Fatalf("operation %s に、契約テストにできる応答の例が無い (契約に例を足す)", operationID)
	}
	pool := openPool(t)
	srv := newServer(t, pool)
	for _, c := range cases {
		t.Run(fmt.Sprintf("%d_%s", c.status, c.name), func(t *testing.T) {
			truncateAppTables(t, pool)
			if c.fixture != "" {
				loadFixture(t, pool, c.fixture)
			}
			checkExample(t, doc, srv.Client(), srv.URL, found.method, c)
		})
	}
}

// planCases は、応答の例ごとに、送る要求と期待する結果を決める (contractGraph.js の contractTestCases と同じ決まり)。
func planCases(t *testing.T, doc map[string]any, found foundOperation) []exampleCase {
	t.Helper()
	op := found.op
	testReqs, _ := op["x-test-requests"].(map[string]any)

	reqBodyHolder := derefRef(t, doc, op["requestBody"])
	reqMedia, reqMediaObj := "", map[string]any(nil)
	if reqBodyHolder != nil {
		reqMedia, reqMediaObj = singleMedia(t, reqBodyHolder)
	}
	hasReqBody := reqMediaObj != nil
	reqExamples := map[string]namedExample{}
	if hasReqBody {
		reqExamples = mediaExamples(t, doc, reqMediaObj)
		if len(reqExamples) == 0 {
			t.Fatalf("operation %s の requestBody に例が無い (契約に例を足す)", op["operationId"])
		}
	}

	responses, _ := op["responses"].(map[string]any)
	statuses := make([]string, 0, len(responses))
	for s := range responses {
		statuses = append(statuses, s)
	}
	sort.Strings(statuses)

	known := map[string]bool{}
	var cases []exampleCase
	for _, s := range statuses {
		status, err := strconv.Atoi(s)
		if err != nil {
			t.Fatalf("応答の status %q が数でない (default などは扱わない)", s)
		}
		if status < 200 || (status >= 300 && status < 400) || status >= 600 {
			continue
		}
		server := status >= 500
		resp := derefRef(t, doc, responses[s])
		mediaType, media := singleMedia(t, resp)
		resHeaders, _ := resp["headers"].(map[string]any)
		var names []string
		var examples map[string]namedExample
		if media != nil {
			examples = mediaExamples(t, doc, media)
			if len(examples) == 0 {
				if !server {
					t.Errorf("応答 %s に例が無い (契約に例を足す)", s)
				}
				continue
			}
			for n := range examples {
				names = append(names, n)
			}
			sort.Strings(names)
		} else {
			names = []string{s}
		}
		for _, name := range names {
			known[name] = true
			testReq := testRequest(t, testReqs, name)
			fixture, _ := testReq["fixture"].(string)
			if server && fixture == "" {
				continue // 失敗を起こすテスト用データが契約に無い 5xx は扱わない
			}
			c := exampleCase{status: status, name: name, mediaType: mediaType, fixture: fixture, resHeaders: resHeaders, reqMedia: reqMedia}
			if media != nil {
				c.hasBody = true
				c.response = examples[name].value
				c.schema, _ = media["schema"].(map[string]any)
			}
			var reqEx namedExample
			if hasReqBody {
				ex, ok := reqExamples[name]
				if !ok && status < 300 {
					ex, ok = reqExamples["example"]
				}
				if !ok {
					t.Errorf("応答の例 %s %s に、同名の要求の例が無い (契約に例を足す)", s, name)
					continue
				}
				reqEx = ex
				c.hasReqBody = true
				c.reqBody = ex.value
			}
			c.headers = testHeaders(t, doc, op, reqEx.headers, testReq)
			c.url = testURL(t, found.path, testReq)
			c.expect = expectFields(t, testReq)
			cases = append(cases, c)
		}
	}
	for k := range testReqs {
		if !known[k] {
			t.Errorf("x-test-requests の %q が、どの応答の例にも当たらない", k)
		}
	}
	return cases
}

// testRequest は、x-test-requests の名前の値を返す。知らないキーがあれば落とす。
func testRequest(t *testing.T, all map[string]any, name string) map[string]any {
	t.Helper()
	raw, ok := all[name]
	if !ok {
		return map[string]any{}
	}
	m, ok := raw.(map[string]any)
	if !ok {
		t.Fatalf("x-test-requests の %s が object でない", name)
	}
	for k := range m {
		if !testRequestKeys[k] {
			t.Fatalf("x-test-requests の %s に知らない項目 %q がある", name, k)
		}
	}
	return m
}

// expectFields は、x-test-requests の expect (確かめる応答の項目名) を返す。
func expectFields(t *testing.T, testReq map[string]any) []string {
	t.Helper()
	raw, ok := testReq["expect"]
	if !ok {
		return nil
	}
	list, ok := raw.([]any)
	if !ok {
		t.Fatalf("x-test-requests の expect が配列でない")
	}
	out := make([]string, 0, len(list))
	for _, v := range list {
		s, ok := v.(string)
		if !ok {
			t.Fatalf("x-test-requests の expect の値が文字列でない: %v", v)
		}
		out = append(out, s)
	}
	return out
}

// testHeaders は、文書直下 → operation の x-test-headers → 要求の例の x-headers → x-test-requests の headers の順に重ねる。
// 値 null はそのヘッダを送らない。"{uuid}" は毎回新しい UUID にする。
func testHeaders(t *testing.T, doc, op, exHeaders, testReq map[string]any) map[string]string {
	t.Helper()
	merged := map[string][2]any{}
	reqHeaders, _ := testReq["headers"].(map[string]any)
	docHeaders, _ := doc["x-test-headers"].(map[string]any)
	opHeaders, _ := op["x-test-headers"].(map[string]any)
	for _, src := range []map[string]any{docHeaders, opHeaders, exHeaders, reqHeaders} {
		for k, v := range src {
			merged[strings.ToLower(k)] = [2]any{k, v}
		}
	}
	out := map[string]string{}
	for _, kv := range merged {
		if kv[1] == nil {
			continue
		}
		s, ok := kv[1].(string)
		if !ok {
			t.Fatalf("テスト用のヘッダ %v の値が文字列でない", kv[0])
		}
		if s == "{uuid}" {
			s = newUUID(t)
		}
		out[kv[0].(string)] = s
	}
	return out
}

// testURL は、経路の引数を x-test-requests の path (無ければ test-<引数名>) で埋め、query を引数名の順に付ける。
func testURL(t *testing.T, pathTemplate string, testReq map[string]any) string {
	t.Helper()
	pathValues, _ := testReq["path"].(map[string]any)
	var b strings.Builder
	rest := pathTemplate
	for {
		i := strings.IndexByte(rest, '{')
		if i < 0 {
			b.WriteString(rest)
			break
		}
		j := strings.IndexByte(rest[i:], '}')
		if j < 0 {
			t.Fatalf("経路 %q の { が閉じていない", pathTemplate)
		}
		b.WriteString(rest[:i])
		name := rest[i+1 : i+j]
		v := "test-" + name
		if pv, ok := pathValues[name]; ok && pv != nil {
			v = fmt.Sprint(pv)
		}
		b.WriteString(url.PathEscape(v))
		rest = rest[i+j+1:]
	}
	query, _ := testReq["query"].(map[string]any)
	if len(query) == 0 {
		return b.String()
	}
	names := make([]string, 0, len(query))
	for k := range query {
		names = append(names, k)
	}
	sort.Strings(names)
	var pairs []string
	for _, k := range names {
		values, ok := query[k].([]any)
		if !ok {
			values = []any{query[k]}
		}
		for _, v := range values {
			pairs = append(pairs, url.QueryEscape(k)+"="+url.QueryEscape(fmt.Sprint(v)))
		}
	}
	return b.String() + "?" + strings.Join(pairs, "&")
}

// newUUID は、UUID (version 4) を作る。
func newUUID(t *testing.T) string {
	t.Helper()
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		t.Fatalf("UUID を作れない: %v", err)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// checkExample は、例 1 件の要求を送り、応答を契約のまとめと照合する。
func checkExample(t *testing.T, doc map[string]any, client *http.Client, base, method string, c exampleCase) {
	t.Helper()
	var body io.Reader
	if c.hasReqBody {
		b, err := json.Marshal(c.reqBody)
		if err != nil {
			t.Fatalf("要求の例を JSON にできない: %v", err)
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, base+c.url, body)
	if err != nil {
		t.Fatal(err)
	}
	if c.hasReqBody {
		req.Header.Set("Content-Type", c.reqMedia)
	}
	for k, v := range c.headers {
		req.Header.Set(k, v)
	}
	client.Timeout = 10 * time.Second
	res, err := client.Do(req)
	if err != nil {
		t.Fatalf("API に要求を送れない: %v", err)
	}
	defer func() { _ = res.Body.Close() }()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatalf("応答の本文を読めない: %v", err)
	}

	if res.StatusCode != c.status {
		t.Fatalf("status = %d, want %d (例 %s)。本文: %s", res.StatusCode, c.status, c.name, raw)
	}
	checkResponseHeaders(t, doc, res.Header, c.resHeaders)
	if !c.hasBody {
		return
	}
	mt, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil || mt != c.mediaType {
		t.Fatalf("Content-Type = %q, want %s", res.Header.Get("Content-Type"), c.mediaType)
	}
	var got any
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("応答の本文が JSON でない: %v", err)
	}
	if c.schema == nil {
		t.Fatalf("応答 %d に schema が無い", c.status)
	}
	if errs := validateSchema(t, doc, c.schema, got, "$"); len(errs) > 0 {
		t.Fatalf("応答の本文が契約の schema に合わない:\n%s\n本文: %s", strings.Join(errs, "\n"), raw)
	}
	checkBodyValues(t, c, got)
}

// checkBodyValues は、応答の本文の値を例と照合する。
// 4xx と 5xx は、例の本文に code があれば code を照合する。expect があれば、その項目を例の値と照合する。
// 2xx で expect が無ければ、本文の全体を例の値と照合する。
func checkBodyValues(t *testing.T, c exampleCase, got any) {
	t.Helper()
	want, _ := c.response.(map[string]any)
	gotObj, _ := got.(map[string]any)
	if c.status >= 400 {
		if code, ok := want["code"].(string); ok && gotObj["code"] != code {
			t.Errorf("応答の code = %v, want %s", gotObj["code"], code)
		}
	}
	if len(c.expect) > 0 {
		if want == nil || gotObj == nil {
			t.Fatalf("expect は object の本文だけに使える (例 %s)", c.name)
		}
		for _, f := range c.expect {
			if _, ok := want[f]; !ok {
				t.Fatalf("expect の項目 %s が、応答の例に無い", f)
			}
			if !reflect.DeepEqual(gotObj[f], want[f]) {
				t.Errorf("応答の %s = %v, want %v", f, gotObj[f], want[f])
			}
		}
		return
	}
	if c.status < 300 && !reflect.DeepEqual(got, c.response) {
		gotJSON, _ := json.Marshal(got)
		wantJSON, _ := json.Marshal(c.response)
		t.Errorf("応答の本文が例と違う\n got: %s\nwant: %s", gotJSON, wantJSON)
	}
}

// checkResponseHeaders は、契約の応答に required と書いたヘッダが、schema に合う値で返ることを確かめる。
func checkResponseHeaders(t *testing.T, doc map[string]any, got http.Header, declared map[string]any) {
	t.Helper()
	for name, raw := range declared {
		h := derefRef(t, doc, raw)
		if h == nil {
			t.Fatalf("応答のヘッダ %s の定義が object でない", name)
		}
		v := got.Get(name)
		if v == "" {
			if req, _ := h["required"].(bool); req {
				t.Errorf("応答のヘッダ %s が無い", name)
			}
			continue
		}
		if schema, ok := h["schema"].(map[string]any); ok {
			if errs := validateSchema(t, doc, schema, v, "header "+name); len(errs) > 0 {
				t.Errorf("応答のヘッダ %s が契約に合わない: %s", name, strings.Join(errs, "; "))
			}
		}
	}
}
