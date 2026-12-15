package usecase

import (
	"context"
	"io"
	"log/slog"
	"time"

	"equipment/api/internal/domain"
)

// ReservationStore は、備品の貸出を予約する UC が使う読み書きの口。store が満たす (ADR 0003)。
// 貸出予約に更新と削除のメソッドを持たない (ADR 0005)。
type ReservationStore interface {
	// EquipmentExists は、備品がいるかを返す。
	EquipmentExists(ctx context.Context, id domain.EquipmentID) (bool, error)
	// EmployeeExists は、社員がいるかを返す。
	EmployeeExists(ctx context.Context, id domain.EmployeeID) (bool, error)
	// ListReservationsInPeriod は、備品の貸出予約のうち、期間と日付が交わりうるものを返す。
	ListReservationsInPeriod(ctx context.Context, equipmentID domain.EquipmentID, period domain.Period) ([]domain.Reservation, error)
	// InsertReservation は、予約済みの貸出予約を 1 件記録し、記録した予約を返す。
	// 排他の制約の違反は RESERVATION_OVERLAP、外部キーの違反は UNKNOWN_EQUIPMENT か UNKNOWN_EMPLOYEE の業務のエラーで返す (ADR 0011)。
	InsertReservation(ctx context.Context, equipmentID domain.EquipmentID, employeeID domain.EmployeeID, period domain.Period) (domain.Reservation, error)
}

// LoggerFunc は、要求ごとの logger (trace_id と handler を付けたもの) を返す (ADR 0012)。
type LoggerFunc func(ctx context.Context) *slog.Logger

// ReserveEquipmentInput は、備品の貸出を予約する要求 (形は handler が確かめた後)。
type ReserveEquipmentInput struct {
	EquipmentID domain.EquipmentID
	EmployeeID  domain.EmployeeID
	StartDate   time.Time
	EndDate     time.Time
}

// ReserveEquipment は、UC「備品の貸出を予約する」の手順。
type ReserveEquipment struct {
	Store  ReservationStore
	Logger LoggerFunc
}

// Reserve は、備品の貸出を予約する。成立した予約 (送り直しなら成立済みの予約) を返す。
// 判定の順番 (ADR 0011・0014): 2. 期間の正しさ、3. 備品と社員がいるか、4. 同じ内容の送り直しか、5. 期間の重なり。
// 1. 入力の形は handler が確かめる。
func (u *ReserveEquipment) Reserve(ctx context.Context, in ReserveEquipmentInput) (domain.Reservation, error) {
	log := u.logger(ctx)

	// 2. 期間の正しさ
	period, err := domain.NewPeriod(in.StartDate, in.EndDate)
	if err != nil {
		log.Info("reservation rejected", "reason", domain.CodeInvalidPeriod,
			"equipment_id", string(in.EquipmentID), "employee_id", string(in.EmployeeID),
			"start_date", in.StartDate.Format(time.DateOnly), "end_date", in.EndDate.Format(time.DateOnly))
		return domain.Reservation{}, err
	}

	// 3. 備品と社員がいるか (UNKNOWN_EQUIPMENT・UNKNOWN_EMPLOYEE は store の読み出しの結果から作る)
	ok, err := u.Store.EquipmentExists(ctx, in.EquipmentID)
	if err != nil {
		return domain.Reservation{}, err
	}
	if !ok {
		return domain.Reservation{}, domain.NewError(domain.CodeUnknownEquipment)
	}
	ok, err = u.Store.EmployeeExists(ctx, in.EmployeeID)
	if err != nil {
		return domain.Reservation{}, err
	}
	if !ok {
		return domain.Reservation{}, domain.NewError(domain.CodeUnknownEmployee)
	}

	// 4. 同じ内容の送り直しか、5. 期間の重なり (事前の確認)
	found, err := u.decideByExisting(ctx, in, period)
	if err != nil || found != nil {
		return u.finish(ctx, in, period, found, err)
	}

	// 記録する。重複の最後の砦は DB の排他の制約 (ADR 0014)
	r, err := u.Store.InsertReservation(ctx, in.EquipmentID, in.EmployeeID, period)
	if domain.ErrorCode(err) == domain.CodeReservationOverlap {
		// 同時に届いた要求に先を越された。重なる予約を読み直し、事前の確認と同じ基準で返し方を決める
		found, err = u.decideByExisting(ctx, in, period)
		if err == nil && found == nil {
			err = domain.NewError(domain.CodeReservationOverlap)
		}
		return u.finish(ctx, in, period, found, err)
	}
	if err != nil {
		return domain.Reservation{}, err
	}
	log.Info("reservation created", "reservation_id", string(r.ID),
		"equipment_id", string(r.EquipmentID), "employee_id", string(r.EmployeeID),
		"start_date", r.Period.Start().Format(time.DateOnly), "end_date", r.Period.End().Format(time.DateOnly))
	return r, nil
}

// decideByExisting は、重なる予約を読み、返し方を決める (ADR 0014 の同じ基準)。
// 同じ内容の予約があればそれを返す。違う予約と重なれば RESERVATION_OVERLAP を返す。重ならなければ (nil, nil)。
func (u *ReserveEquipment) decideByExisting(ctx context.Context, in ReserveEquipmentInput, period domain.Period) (*domain.Reservation, error) {
	existing, err := u.Store.ListReservationsInPeriod(ctx, in.EquipmentID, period)
	if err != nil {
		return nil, err
	}
	overlapped := false
	for i := range existing {
		if !existing[i].Period.Overlaps(period) {
			continue
		}
		if existing[i].IsSameRequest(in.EquipmentID, in.EmployeeID, period) {
			return &existing[i], nil
		}
		overlapped = true
	}
	if overlapped {
		return nil, domain.NewError(domain.CodeReservationOverlap)
	}
	return nil, nil
}

// finish は、既にある予約で返し方が決まったときの戻り値とログを作る。
func (u *ReserveEquipment) finish(ctx context.Context, in ReserveEquipmentInput, period domain.Period, found *domain.Reservation, err error) (domain.Reservation, error) {
	if err != nil {
		if domain.ErrorCode(err) == domain.CodeReservationOverlap {
			u.logger(ctx).Info("reservation rejected", "reason", domain.CodeReservationOverlap,
				"equipment_id", string(in.EquipmentID), "employee_id", string(in.EmployeeID),
				"start_date", period.Start().Format(time.DateOnly), "end_date", period.End().Format(time.DateOnly))
		}
		return domain.Reservation{}, err
	}
	return *found, nil
}

func (u *ReserveEquipment) logger(ctx context.Context) *slog.Logger {
	if u.Logger != nil {
		if l := u.Logger(ctx); l != nil {
			return l
		}
	}
	return slog.New(slog.NewJSONHandler(io.Discard, nil))
}
