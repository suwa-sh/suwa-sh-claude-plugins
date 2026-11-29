package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"time"

	"equipment/api/internal/domain"
	"equipment/api/internal/usecase"
)

// dbWait は、1 つの要求の DB の待ちの上限 (ADR 0014)。打ち切ったら INTERNAL_ERROR を返す。
const dbWait = 5 * time.Second

// maxRequestBody は、受ける要求の本文の上限 (契約 createReservation の 64 KiB = 65536 バイト)。
const maxRequestBody = 64 << 10

// requestMediaType は、受ける要求の本文のメディアタイプ (契約 createReservation の requestBody)。
const requestMediaType = "application/json"

// 契約の ReservationRequest の 4 つの項目。
var reservationRequestFields = []string{"employee_id", "equipment_id", "start_date", "end_date"}

var (
	uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	datePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// Reserver は、備品の貸出を予約する usecase の口。
type Reserver interface {
	Reserve(ctx context.Context, in usecase.ReserveEquipmentInput) (domain.Reservation, error)
}

// reservationJSON は、契約の Reservation の本文。
type reservationJSON struct {
	ID          string `json:"id"`
	EquipmentID string `json:"equipment_id"`
	EmployeeID  string `json:"employee_id"`
	StartDate   string `json:"start_date"`
	EndDate     string `json:"end_date"`
	Status      string `json:"status"`
	CreatedAt   string `json:"created_at"`
}

// CreateReservation は operation createReservation (POST /api/reservations) の入口。
// 1. 本文の形を確かめ (VALIDATION_ERROR)、残りの判定は usecase に任せる (ADR 0011)。
// 成立したとき・同じ内容の送り直しのときは、どちらも 201 と予約の本文を返す (ADR 0014)。
func CreateReservation(u Reserver) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		in, ok := parseReservationRequest(r)
		if !ok {
			writeValidationError(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), dbWait)
		defer cancel()
		res, err := u.Reserve(ctx, in)
		if err != nil {
			WriteError(w, r, err)
			return
		}
		writeJSON(w, http.StatusCreated, toReservationJSON(res))
	})
}

// parseReservationRequest は、要求の本文を契約の ReservationRequest として読む。形が違えば false を返す。
// 形の誤り: Content-Type が application/json でないか無い、本文が 64 KiB を超える、JSON の object でない、
// 4 つの項目のどれかが無いか null、文字列でない、ID が UUID の形でない、
// 日付が YYYY-MM-DD の形でないか暦に無い日、年が 0001 から 9999 の外、知らない項目がある (契約 createReservation の説明)。
func parseReservationRequest(r *http.Request) (usecase.ReserveEquipmentInput, bool) {
	var in usecase.ReserveEquipmentInput
	if !acceptsJSON(r.Header.Get("Content-Type")) {
		return in, false
	}
	if r.ContentLength > maxRequestBody {
		return in, false // 宣言された大きさが上限を超えるので、中身を読まない
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxRequestBody+1))
	if err != nil || len(body) > maxRequestBody {
		return in, false
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	var raw map[string]json.RawMessage
	if err := dec.Decode(&raw); err != nil || raw == nil {
		return in, false
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return in, false // object の後に続きがある
	}
	if len(raw) != len(reservationRequestFields) {
		return in, false
	}
	values := map[string]string{}
	for _, name := range reservationRequestFields {
		v, ok := raw[name]
		if !ok || bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return in, false
		}
		var s string
		if err := json.Unmarshal(v, &s); err != nil {
			return in, false
		}
		values[name] = s
	}
	if !uuidPattern.MatchString(values["equipment_id"]) || !uuidPattern.MatchString(values["employee_id"]) {
		return in, false
	}
	start, ok := parseDate(values["start_date"])
	if !ok {
		return in, false
	}
	end, ok := parseDate(values["end_date"])
	if !ok {
		return in, false
	}
	// UUID は小文字にそろえる (DB が返す形と同じにし、送り直しの判定で比べられるようにする)
	in.EquipmentID = domain.EquipmentID(strings.ToLower(values["equipment_id"]))
	in.EmployeeID = domain.EmployeeID(strings.ToLower(values["employee_id"]))
	in.StartDate = start
	in.EndDate = end
	return in, true
}

// acceptsJSON は、Content-Type のメディアタイプが application/json かを返す。
// 大文字と小文字は区別せず、charset などの引数を許す (契約 createReservation の説明)。
// 無いときと、ヘッダとして読めないときは受けない。
func acceptsJSON(contentType string) bool {
	if contentType == "" {
		return false
	}
	mt, _, err := mime.ParseMediaType(contentType)
	return err == nil && mt == requestMediaType
}

// parseDate は、YYYY-MM-DD の日付を読む。暦に無い日 (例 2026-02-30) は false を返す。
// 年は 0001 から 9999 までを受け、年 0000 は false を返す (契約の Date)。
func parseDate(s string) (time.Time, bool) {
	if !datePattern.MatchString(s) {
		return time.Time{}, false
	}
	t, err := time.Parse(time.DateOnly, s)
	if err != nil || t.Year() < 1 {
		return time.Time{}, false
	}
	return t, true
}

// toReservationJSON は、予約を契約の Reservation の本文にする。
func toReservationJSON(r domain.Reservation) reservationJSON {
	return reservationJSON{
		ID:          string(r.ID),
		EquipmentID: string(r.EquipmentID),
		EmployeeID:  string(r.EmployeeID),
		StartDate:   r.Period.Start().Format(time.DateOnly),
		EndDate:     r.Period.End().Format(time.DateOnly),
		Status:      string(r.Status),
		CreatedAt:   formatCreatedAt(r.CreatedAt),
	}
}

// formatCreatedAt は、記録した時刻を応答の形にする。UTC にして末尾に Z を付ける (契約の Reservation.created_at)。
// 秒より細かい桁は、DB が持つ桁 (マイクロ秒まで) のまま返し、末尾の 0 は付けない (送り直しでも記録した時刻をそのまま返す)。
// 画面と通知が同じ形で受け取れるよう、時刻の形はこの 1 か所で決める。
func formatCreatedAt(t time.Time) string {
	return t.UTC().Format(time.RFC3339Nano)
}

// writeJSON は、本文を application/json で書く。
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
