/** 社員情報 (選ぶための最小の項目) */
export interface EmployeeOption {
  id: string;
  name: string;
}

/** 備品 (種類で見分けて選ぶ) */
export interface EquipmentOption {
  id: string;
  name: string;
  /** 備品の種類 (あらかじめある備品のデータに従う) */
  kind: string;
}

/** 予約の欄に入れた値。日付は YYYY-MM-DD */
export interface ReservationFormValues {
  employeeId: string;
  equipmentId: string;
  startDate: string;
  endDate: string;
}

/** 貸出予約の状態。今回は「予約済み」だけを持つ */
export type ReservationStatus = 'reserved';

/** 成立した予約の表示に使う項目 */
export interface ReservedReservation {
  equipmentName: string;
  equipmentKind?: string;
  employeeName: string;
  startDate: string;
  endDate: string;
  status: ReservationStatus;
}

/**
 * 予約が成立しなかった理由のコード (API のエラーの本文の code)。
 * 知らないコードも受け取れるように string を許す
 */
export type ReservationErrorCode =
  | 'RESERVATION_OVERLAP'
  | 'INVALID_PERIOD'
  | 'UNKNOWN_EQUIPMENT'
  | 'UNKNOWN_EMPLOYEE'
  | (string & {});
