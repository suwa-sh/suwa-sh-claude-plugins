package contracttest

// 応答の本文を、契約の schema (OpenAPI 3.1 = JSON Schema 2020-12 の部分集合) で確かめる小さな検証器。
// 契約のまとめが使う書き方だけを扱い、知らない書き方は黙って通さずに誤りにする (contract-tests.md の「知らない書き方」)。
// go.mod に検証のライブラリを足さないため、契約テストの部品としてここに置く。

import (
	"fmt"
	"math"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"testing"
	"time"
)

// annotationKeywords は、検証に効かない注記のキーワード。
var annotationKeywords = map[string]bool{
	"description": true, "title": true, "summary": true, "examples": true, "example": true,
	"default": true, "deprecated": true, "readOnly": true, "writeOnly": true, "$comment": true,
}

// checkedKeywords は、この検証器が確かめるキーワード。
var checkedKeywords = map[string]bool{
	"$ref": true, "allOf": true, "anyOf": true, "oneOf": true, "type": true, "enum": true, "const": true,
	"properties": true, "required": true, "additionalProperties": true, "items": true,
	"minItems": true, "maxItems": true, "minLength": true, "maxLength": true, "pattern": true,
	"minimum": true, "maximum": true, "format": true,
}

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// validateSchema は、値 v が schema に合うかを確かめ、合わない理由を返す (合えば空)。
func validateSchema(t *testing.T, doc map[string]any, schema map[string]any, v any, at string) []string {
	t.Helper()
	keys := make([]string, 0, len(schema))
	for k := range schema {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var errs []string
	for _, k := range keys {
		if !annotationKeywords[k] && !checkedKeywords[k] && !strings.HasPrefix(k, "x-") {
			t.Fatalf("%s: schema に、契約テストが知らないキーワード %q がある (検証器に足す)", at, k)
		}
	}
	if ref, ok := schema["$ref"].(string); ok {
		errs = append(errs, validateSchema(t, doc, resolvePointer(t, doc, ref), v, at)...)
	}
	for _, sub := range schemaList(t, schema, "allOf", at) {
		errs = append(errs, validateSchema(t, doc, sub, v, at)...)
	}
	if subs := schemaList(t, schema, "anyOf", at); len(subs) > 0 {
		if countMatches(t, doc, subs, v, at) == 0 {
			errs = append(errs, at+": anyOf のどれにも合わない")
		}
	}
	if subs := schemaList(t, schema, "oneOf", at); len(subs) > 0 {
		if n := countMatches(t, doc, subs, v, at); n != 1 {
			errs = append(errs, fmt.Sprintf("%s: oneOf にちょうど 1 つではなく %d 個が合う", at, n))
		}
	}
	if typ, ok := schema["type"]; ok && !matchesType(typ, v) {
		errs = append(errs, fmt.Sprintf("%s: 型が %v でない (値 %v)", at, typ, v))
		return errs
	}
	if c, ok := schema["const"]; ok && !reflect.DeepEqual(c, v) {
		errs = append(errs, fmt.Sprintf("%s: 値 %v が const %v でない", at, v, c))
	}
	if e, ok := schema["enum"].([]any); ok && !containsValue(e, v) {
		errs = append(errs, fmt.Sprintf("%s: 値 %v が enum %v にない", at, v, e))
	}
	switch x := v.(type) {
	case string:
		errs = append(errs, validateString(t, schema, x, at)...)
	case float64:
		if min, ok := number(schema["minimum"]); ok && x < min {
			errs = append(errs, fmt.Sprintf("%s: %v が minimum %v より小さい", at, x, min))
		}
		if max, ok := number(schema["maximum"]); ok && x > max {
			errs = append(errs, fmt.Sprintf("%s: %v が maximum %v より大きい", at, x, max))
		}
	case []any:
		errs = append(errs, validateArray(t, doc, schema, x, at)...)
	case map[string]any:
		errs = append(errs, validateObject(t, doc, schema, x, at)...)
	}
	return errs
}

// schemaList は、allOf などの schema の配列を返す。
func schemaList(t *testing.T, schema map[string]any, key, at string) []map[string]any {
	t.Helper()
	raw, ok := schema[key]
	if !ok {
		return nil
	}
	list, ok := raw.([]any)
	if !ok {
		t.Fatalf("%s: %s が配列でない", at, key)
	}
	out := make([]map[string]any, 0, len(list))
	for _, s := range list {
		m, ok := s.(map[string]any)
		if !ok {
			t.Fatalf("%s: %s の要素が object でない", at, key)
		}
		out = append(out, m)
	}
	return out
}

func countMatches(t *testing.T, doc map[string]any, subs []map[string]any, v any, at string) int {
	t.Helper()
	n := 0
	for _, s := range subs {
		if len(validateSchema(t, doc, s, v, at)) == 0 {
			n++
		}
	}
	return n
}

// matchesType は、JSON の値 v が type (文字列か、その配列) に合うかを返す。
func matchesType(typ any, v any) bool {
	names := []string{}
	switch x := typ.(type) {
	case string:
		names = append(names, x)
	case []any:
		for _, n := range x {
			if s, ok := n.(string); ok {
				names = append(names, s)
			}
		}
	}
	for _, n := range names {
		switch n {
		case "string":
			if _, ok := v.(string); ok {
				return true
			}
		case "integer":
			if f, ok := v.(float64); ok && f == math.Trunc(f) {
				return true
			}
		case "number":
			if _, ok := v.(float64); ok {
				return true
			}
		case "boolean":
			if _, ok := v.(bool); ok {
				return true
			}
		case "array":
			if _, ok := v.([]any); ok {
				return true
			}
		case "object":
			if _, ok := v.(map[string]any); ok {
				return true
			}
		case "null":
			if v == nil {
				return true
			}
		}
	}
	return false
}

func containsValue(list []any, v any) bool {
	for _, x := range list {
		if reflect.DeepEqual(x, v) {
			return true
		}
	}
	return false
}

func number(v any) (float64, bool) {
	f, ok := v.(float64)
	return f, ok
}

func validateString(t *testing.T, schema map[string]any, s, at string) []string {
	t.Helper()
	var errs []string
	n := float64(len([]rune(s)))
	if min, ok := number(schema["minLength"]); ok && n < min {
		errs = append(errs, fmt.Sprintf("%s: 文字数 %v が minLength %v より少ない", at, n, min))
	}
	if max, ok := number(schema["maxLength"]); ok && n > max {
		errs = append(errs, fmt.Sprintf("%s: 文字数 %v が maxLength %v より多い", at, n, max))
	}
	if p, ok := schema["pattern"].(string); ok {
		re, err := regexp.Compile(p)
		if err != nil {
			t.Fatalf("%s: pattern %q を読めない: %v", at, p, err)
		}
		if !re.MatchString(s) {
			errs = append(errs, fmt.Sprintf("%s: %q が pattern %s に合わない", at, s, p))
		}
	}
	if f, ok := schema["format"].(string); ok {
		switch f {
		case "uuid":
			if !uuidPattern.MatchString(s) {
				errs = append(errs, fmt.Sprintf("%s: %q が uuid の形でない", at, s))
			}
		case "date":
			if _, err := time.Parse("2006-01-02", s); err != nil {
				errs = append(errs, fmt.Sprintf("%s: %q が date (YYYY-MM-DD の暦にある日) でない", at, s))
			}
		case "date-time":
			if _, err := time.Parse(time.RFC3339, s); err != nil {
				errs = append(errs, fmt.Sprintf("%s: %q が date-time (RFC 3339) でない", at, s))
			}
		default:
			t.Fatalf("%s: 契約テストが知らない format %q (検証器に足す)", at, f)
		}
	}
	return errs
}

func validateArray(t *testing.T, doc map[string]any, schema map[string]any, list []any, at string) []string {
	t.Helper()
	var errs []string
	n := float64(len(list))
	if min, ok := number(schema["minItems"]); ok && n < min {
		errs = append(errs, fmt.Sprintf("%s: 要素の数 %v が minItems %v より少ない", at, n, min))
	}
	if max, ok := number(schema["maxItems"]); ok && n > max {
		errs = append(errs, fmt.Sprintf("%s: 要素の数 %v が maxItems %v より多い", at, n, max))
	}
	if raw, ok := schema["items"]; ok {
		items, ok := raw.(map[string]any)
		if !ok {
			t.Fatalf("%s: items が object でない", at)
		}
		for i, x := range list {
			errs = append(errs, validateSchema(t, doc, items, x, fmt.Sprintf("%s[%d]", at, i))...)
		}
	}
	return errs
}

func validateObject(t *testing.T, doc map[string]any, schema map[string]any, obj map[string]any, at string) []string {
	t.Helper()
	var errs []string
	props, _ := schema["properties"].(map[string]any)
	if req, ok := schema["required"].([]any); ok {
		for _, r := range req {
			name, _ := r.(string)
			if _, ok := obj[name]; !ok {
				errs = append(errs, fmt.Sprintf("%s: 必須の項目 %s が無い", at, name))
			}
		}
	}
	names := make([]string, 0, len(obj))
	for k := range obj {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		if p, ok := props[k].(map[string]any); ok {
			errs = append(errs, validateSchema(t, doc, p, obj[k], at+"."+k)...)
			continue
		}
		switch ap := schema["additionalProperties"].(type) {
		case bool:
			if !ap {
				errs = append(errs, fmt.Sprintf("%s: 契約に無い項目 %s がある", at, k))
			}
		case map[string]any:
			errs = append(errs, validateSchema(t, doc, ap, obj[k], at+"."+k)...)
		}
	}
	return errs
}
