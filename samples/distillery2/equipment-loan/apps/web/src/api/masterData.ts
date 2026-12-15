/**
 * 予約する社員と備品を選ぶための一覧の API (operation listEmployees・listEquipment) を呼ぶ関数と型。
 * 契約: contracts/generated/slices/reserve-equipment/contract-slice.json の GET /api/employees と GET /api/equipment
 */

/** 社員情報 (契約の Employee) */
export interface Employee {
  id: string;
  name: string;
}

/** 備品 (契約の Equipment) */
export interface Equipment {
  id: string;
  name: string;
  kind: string;
}

/** 一覧の API の結果。読めた一覧か、読めなかったこと */
export type ListResult<T> = { kind: 'ok'; items: T[] } | { kind: 'failed' };

/** 社員の一覧を呼ぶ口 (画面に注入する) */
export type ListEmployees = () => Promise<ListResult<Employee>>;

/** 備品の一覧を呼ぶ口 (画面に注入する) */
export type ListEquipment = () => Promise<ListResult<Equipment>>;

/** API のパス。画面と同じ origin の相対パスで呼ぶ (ADR 0001) */
const EMPLOYEES_PATH = '/api/employees';
const EQUIPMENT_PATH = '/api/equipment';

/**
 * 一覧を 1 回だけ取る。200 の配列だけを読めた一覧とし、並び順は API の順のまま返す。
 * 予期しない失敗だけを console.error に出す (ADR 0012)。
 * 出すのはパス・status・固定の理由だけにし、例外と本文は出さない (本文に氏名が入る)
 */
async function fetchList<T>(path: string): Promise<ListResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, { headers: { Accept: 'application/json' } });
  } catch {
    console.error(`一覧の要求を送れなかった (${path})`);
    return { kind: 'failed' };
  }
  if (response.status !== 200) {
    console.error(`一覧を読めなかった (${path} の status ${response.status})`);
    return { kind: 'failed' };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    console.error(`一覧の本文の JSON の解析に失敗した (${path} の status ${response.status})`);
    return { kind: 'failed' };
  }
  if (!Array.isArray(body)) {
    console.error(`一覧の本文が配列でない (${path} の status ${response.status})`);
    return { kind: 'failed' };
  }
  return { kind: 'ok', items: body as T[] };
}

/** 登録されている社員を全員取る (並び順は契約の説明のとおり API が決める) */
export const listEmployees: ListEmployees = () => fetchList<Employee>(EMPLOYEES_PATH);

/** 登録されている備品を全部取る (並び順は契約の説明のとおり API が決める) */
export const listEquipment: ListEquipment = () => fetchList<Equipment>(EQUIPMENT_PATH);
