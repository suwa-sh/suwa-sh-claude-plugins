import type {
  EmployeeOption,
  EquipmentOption,
  ReservationErrorCode,
  ReservationFormValues,
  ReservedReservation,
} from '@repo/ui';
import type { ListEmployees, ListEquipment } from '../api/masterData';
import type { CreateReservation, Reservation } from '../api/reservations';

/** 成立した予約のうち、画面に出すのに使う項目 */
export type ReservedFields = Pick<Reservation, 'employee_id' | 'equipment_id' | 'start_date' | 'end_date' | 'status'>;

/** 「予約する」を押した結果。成立した予約か、成立しなかった理由のコード */
export type SubmitReservationOutcome =
  | { kind: 'reserved'; reservation: ReservedFields }
  | { kind: 'rejected'; errorCode: ReservationErrorCode };

/**
 * エラーの本文の code を読めなかった失敗 (届かなかった・エラーの本文が読めない) に当てる理由のコード。
 * 契約の ErrorCode の「想定外のこと」(INTERNAL_ERROR) と同じ扱いにし、画面は「予約できませんでした」を出す
 */
export const UNREADABLE_FAILURE_CODE: ReservationErrorCode = 'INTERNAL_ERROR';

/**
 * 予約の画面の「予約する」の操作 (描画と切り離した、ブラウザ無しで呼べる入口関数)。
 * 欄に入れた値を予約の要求にして API に 1 回だけ送り、結果を画面に出す形に変える。
 * 期間の正しさは API が確かめる (画面では確かめない)。
 * 201 の本文を読めなかったときも成立として返す。
 * 201 の予約は、送り直しのときも要求と同じ社員・備品・開始日・終了日を持つので、送った値で出す
 */
export async function submitReservation(
  values: ReservationFormValues,
  createReservation: CreateReservation,
): Promise<SubmitReservationOutcome> {
  const request = {
    employee_id: values.employeeId,
    equipment_id: values.equipmentId,
    start_date: values.startDate,
    end_date: values.endDate,
  };
  const result = await createReservation(request);
  if (result.kind === 'created') {
    return { kind: 'reserved', reservation: result.reservation };
  }
  if (result.kind === 'createdUnreadable') {
    return { kind: 'reserved', reservation: { ...request, status: 'reserved' } };
  }
  return { kind: 'rejected', errorCode: result.code || UNREADABLE_FAILURE_CODE };
}

/** 社員と備品の一覧を読んだ結果。選ぶための一覧か、読めなかったこと */
export type LoadReservationOptionsOutcome =
  | { kind: 'loaded'; employees: EmployeeOption[]; equipment: EquipmentOption[] }
  | { kind: 'failed' };

/**
 * 選択肢に出るときの見え方で比べるための文字列にする。
 * 選択肢の表示は、前後の空白を落とし、続く空白を 1 つにまとめる (HTML の option の label と同じ)
 */
function displayKey(text: string): string {
  return text.replace(/[\t\n\f\r ]+/g, ' ').trim();
}

/**
 * 表示の名前が同じに見える項目だけ、名前の後ろに ID を添える。
 * 名前が重ならない項目と、並び順は変えない
 */
function distinguishByName<T extends { id: string; name: string }>(items: T[], keyOf: (item: T) => string): T[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  }
  return items.map((item) =>
    (counts.get(keyOf(item)) ?? 0) > 1 ? { ...item, name: `${item.name} (ID ${item.id})` } : item,
  );
}

/** 同姓同名の社員を見分けられるようにする */
export function distinguishEmployees(employees: EmployeeOption[]): EmployeeOption[] {
  return distinguishByName(employees, (e) => displayKey(e.name));
}

/** 同じ種類で同じ名前の備品を見分けられるようにする (種類が違えば、種類の見出しで見分けられる) */
export function distinguishEquipment(equipment: EquipmentOption[]): EquipmentOption[] {
  return distinguishByName(equipment, (e) => JSON.stringify([displayKey(e.kind), displayKey(e.name)]));
}

/**
 * 予約の画面を開いたときの操作 (ブラウザ無しで呼べる入口関数)。
 * 社員と備品の一覧を両方読む。どちらかが読めなければ読めなかったことを返す。
 * 表示の名前が重なる社員と備品には、見分けるための ID を名前に添える
 */
export async function loadReservationOptions(
  listEmployees: ListEmployees,
  listEquipment: ListEquipment,
): Promise<LoadReservationOptionsOutcome> {
  const [employees, equipment] = await Promise.all([listEmployees(), listEquipment()]);
  if (employees.kind !== 'ok' || equipment.kind !== 'ok') {
    return { kind: 'failed' };
  }
  return {
    kind: 'loaded',
    employees: distinguishEmployees(employees.items),
    equipment: distinguishEquipment(equipment.items),
  };
}

/**
 * 成立した予約を、画面に出す形 (備品名・社員の氏名) に変える。
 * 契約 (createReservation の 201 の説明) のとおり、equipment_id を listEquipment の id と、
 * employee_id を listEmployees の id と照合して、それぞれの name を使う。一覧に無ければ ID をそのまま出す
 */
export function toReservedReservation(
  reservation: ReservedFields,
  employees: EmployeeOption[],
  equipment: EquipmentOption[],
): ReservedReservation {
  const employee = employees.find((e) => e.id === reservation.employee_id);
  const item = equipment.find((e) => e.id === reservation.equipment_id);
  return {
    equipmentName: item?.name ?? reservation.equipment_id,
    equipmentKind: item?.kind,
    employeeName: employee?.name ?? reservation.employee_id,
    startDate: reservation.start_date,
    endDate: reservation.end_date,
    status: reservation.status,
  };
}
