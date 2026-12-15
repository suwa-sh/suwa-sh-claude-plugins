/**
 * 予約の API (operation createReservation) を呼ぶ関数と型。
 * 契約: contracts/generated/slices/reserve-equipment/contract-slice.json の POST /api/reservations
 */

/** 予約の要求の本文 (契約の ReservationRequest) */
export interface ReservationRequest {
  employee_id: string;
  equipment_id: string;
  start_date: string;
  end_date: string;
}

/** 成立した貸出予約 (契約の Reservation) */
export interface Reservation {
  id: string;
  equipment_id: string;
  employee_id: string;
  start_date: string;
  end_date: string;
  status: 'reserved';
  created_at: string;
}

/**
 * 予約の API の結果。
 * - created: 201 で、成立した予約の本文を読めた
 * - createdUnreadable: 201 だが、本文を予約として読めなかった (予約は成立している)
 * - problem: 201 以外。エラーの本文の code (読めなければ、status だけで決まる契約の code。決まらなければ null)
 */
export type CreateReservationResult =
  | { kind: 'created'; reservation: Reservation }
  | { kind: 'createdUnreadable' }
  | { kind: 'problem'; status: number; code: string | null };

/** 予約の API を呼ぶ口 (画面の入口関数に注入する) */
export type CreateReservation = (request: ReservationRequest) => Promise<CreateReservationResult>;

/** 届かなかった (通信の失敗) ときの status。HTTP の status には無い値 */
export const NETWORK_FAILURE_STATUS = 0;

/** API のパス。画面と同じ origin の相対パスで呼ぶ (ADR 0001) */
const RESERVATIONS_PATH = '/api/reservations';

/** ログに出す操作の名前 */
const OPERATION = 'POST /api/reservations';

/**
 * この操作で、status だけで code が 1 つに決まるもの (契約の応答の schema の code の const)。
 * 409 は RESERVATION_OVERLAP、400 は VALIDATION_ERROR だけを返す。
 * 422 は code が 3 つあるので、status だけでは決めない
 */
const CODE_BY_STATUS: Readonly<Record<number, string>> = {
  400: 'VALIDATION_ERROR',
  409: 'RESERVATION_OVERLAP',
};

/** 契約が理由を言い分ける status (これ以外の status は予期しない失敗) */
const EXPECTED_PROBLEM_STATUSES: ReadonlySet<number> = new Set([400, 409, 422]);

/** エラーの本文 (application/problem+json) から読んだ項目。読めなければ null */
interface ProblemFields {
  code: string | null;
  traceId: string | null;
}

/** エラーの本文から code と trace_id を読む (本文は 1 回しか読めないので、まとめて読む) */
async function readProblem(response: Response): Promise<ProblemFields> {
  try {
    const body: unknown = await response.json();
    if (body === null || typeof body !== 'object') {
      return { code: null, traceId: null };
    }
    const fields = body as Record<string, unknown>;
    return {
      // 空の code は理由を表さないので、読めなかったものとして扱う (status で決まる code に移る)
      code: typeof fields.code === 'string' && fields.code !== '' ? fields.code : null,
      traceId: typeof fields.trace_id === 'string' ? fields.trace_id : null,
    };
  } catch {
    return { code: null, traceId: null };
  }
}

/** API のログと結ぶ trace_id。応答のヘッダ (X-Request-Id) を先に使い、無ければ本文の trace_id を使う */
function traceIdOf(response: Response, fromBody: string | null = null): string {
  return response.headers.get('X-Request-Id') ?? fromBody ?? '不明';
}

/** 契約の日付 (Date) の形。年は 0001〜9999 の 4 桁 */
const CONTRACT_DATE_PATTERN = /^(000[1-9]|00[1-9]\d|0[1-9]\d{2}|[1-9]\d{3})-(\d{2})-(\d{2})$/;

/** 契約の日付の形 (YYYY-MM-DD) で、暦に実在する日かを確かめる */
function isContractDate(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const matched = CONTRACT_DATE_PATTERN.exec(value);
  if (!matched) {
    return false;
  }
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth[month - 1];
}

/**
 * 201 の本文が、契約の Reservation の必須の項目をすべて持つかを確かめる。
 * 画面に出す開始日と終了日は、契約の日付の形で実在する日かまで確かめる
 */
function isReservation(body: unknown): body is Reservation {
  if (body === null || typeof body !== 'object') {
    return false;
  }
  const fields = body as Record<string, unknown>;
  const textFields = ['id', 'equipment_id', 'employee_id', 'created_at'];
  return (
    textFields.every((key) => typeof fields[key] === 'string') &&
    isContractDate(fields.start_date) &&
    isContractDate(fields.end_date) &&
    fields.status === 'reserved'
  );
}

/** 201 の本文を読む。JSON でないときと、予約の形でないときは null */
async function readReservation(response: Response): Promise<Reservation | null> {
  try {
    const body: unknown = await response.json();
    return isReservation(body) ? body : null;
  } catch {
    return null;
  }
}

/**
 * 予約の要求を 1 回だけ送る。自動で送り直さない (ADR 0014)。
 * 201 なら成立した予約を、それ以外は status とエラーの本文の code を返す。
 * 201 の本文を予約として読めなくても、予約は成立しているので createdUnreadable を返す (不成立にしない)。
 * エラーの本文の code を読めないときは、status だけで code が決まるもの (409 と 400) だけ、契約の code にする。
 * 予期しない失敗だけを console.error に出す (ADR 0012)。
 * 出すのは操作・status・trace_id・固定の理由だけにし、例外と本文は出さない
 */
export const createReservation: CreateReservation = async (request) => {
  let response: Response;
  try {
    response = await fetch(RESERVATIONS_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, application/problem+json' },
      body: JSON.stringify(request),
    });
  } catch {
    console.error(`予約の要求を送れなかった (${OPERATION}、trace_id 不明)`);
    return { kind: 'problem', status: NETWORK_FAILURE_STATUS, code: null };
  }
  if (response.status === 201) {
    const reservation = await readReservation(response);
    if (reservation) {
      return { kind: 'created', reservation };
    }
    console.error(
      `成立した予約の本文を予約として読めなかった (${OPERATION} の status 201、trace_id ${traceIdOf(response)})`,
    );
    return { kind: 'createdUnreadable' };
  }
  const problem = await readProblem(response);
  if (problem.code === null || !EXPECTED_PROBLEM_STATUSES.has(response.status)) {
    console.error(
      `予約の要求が予期しない失敗で終わった (${OPERATION} の status ${response.status}、trace_id ${traceIdOf(response, problem.traceId)})`,
    );
  }
  return { kind: 'problem', status: response.status, code: problem.code ?? CODE_BY_STATUS[response.status] ?? null };
};
