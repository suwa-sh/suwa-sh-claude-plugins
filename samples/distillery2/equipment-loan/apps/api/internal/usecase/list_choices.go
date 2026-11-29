package usecase

import (
	"context"

	"equipment/api/internal/domain"
)

// ChoiceStore は、予約する社員と備品を選ぶための一覧を読む口。store が満たす (ADR 0003)。
// 備品と社員は読むメソッドだけを持つ (ADR 0005)。
type ChoiceStore interface {
	// ListEmployees は、社員を全員返す (氏名の文字のコードの順、同じ氏名は社員 ID の順)。
	ListEmployees(ctx context.Context) ([]domain.Employee, error)
	// ListEquipment は、備品を全部返す (備品の種類、備品名の順に文字のコードの順、同じなら備品 ID の順)。
	ListEquipment(ctx context.Context) ([]domain.Equipment, error)
}

// ListChoices は、予約する社員と備品を選ぶための一覧を返す手順。
type ListChoices struct {
	Store ChoiceStore
}

// Employees は社員の一覧を返す。社員がいなければ空の一覧を返す。
func (u *ListChoices) Employees(ctx context.Context) ([]domain.Employee, error) {
	list, err := u.Store.ListEmployees(ctx)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []domain.Employee{}
	}
	return list, nil
}

// Equipment は備品の一覧を返す。備品が無ければ空の一覧を返す。
func (u *ListChoices) Equipment(ctx context.Context) ([]domain.Equipment, error) {
	list, err := u.Store.ListEquipment(ctx)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []domain.Equipment{}
	}
	return list, nil
}
