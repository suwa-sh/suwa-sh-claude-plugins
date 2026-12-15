import { describe, expect, it, vi } from 'vitest';
import type { ListEmployees, ListEquipment } from '../api/masterData';
import type { CreateReservation, Reservation } from '../api/reservations';
import {
  UNREADABLE_FAILURE_CODE,
  distinguishEmployees,
  distinguishEquipment,
  loadReservationOptions,
  submitReservation,
  toReservedReservation,
} from './reserveEquipment';

const values = {
  employeeId: '10000000-0000-4000-8000-000000000002',
  equipmentId: '20000000-0000-4000-8000-000000000001',
  startDate: '2026-12-04',
  endDate: '2026-12-05',
};

const reservation: Reservation = {
  id: '30000000-0000-4000-8000-0000000000aa',
  equipment_id: values.equipmentId,
  employee_id: values.employeeId,
  start_date: values.startDate,
  end_date: values.endDate,
  status: 'reserved',
  created_at: '2026-11-26T01:00:00Z',
};

describe('submitReservation', () => {
  it('submitReservation_予約を押した場合_欄の値を予約の要求にしてAPIに送ること', async () => {
    // Arrange
    const api = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'created', reservation });

    // Act
    await submitReservation(values, api);

    // Assert
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith({
      employee_id: values.employeeId,
      equipment_id: values.equipmentId,
      start_date: values.startDate,
      end_date: values.endDate,
    });
  });

  it('submitReservation_APIが予約の成立を返した場合_成立した予約を返すこと', async () => {
    // Arrange
    const api = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'created', reservation });

    // Act
    const outcome = await submitReservation(values, api);

    // Assert
    expect(outcome).toEqual({ kind: 'reserved', reservation });
  });

  it('submitReservation_APIが重なる予約があると返した場合_RESERVATION_OVERLAPの理由を返すこと', async () => {
    // Arrange
    const api = vi
      .fn<CreateReservation>()
      .mockResolvedValue({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' });

    // Act
    const outcome = await submitReservation(values, api);

    // Assert
    expect(outcome).toEqual({ kind: 'rejected', errorCode: 'RESERVATION_OVERLAP' });
  });

  it('submitReservation_APIが期間の指定の誤りを返した場合_INVALID_PERIODの理由を返すこと', async () => {
    // Arrange
    const api = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'problem', status: 422, code: 'INVALID_PERIOD' });

    // Act
    const outcome = await submitReservation({ ...values, startDate: '2026-12-03', endDate: '2026-12-01' }, api);

    // Assert
    expect(outcome).toEqual({ kind: 'rejected', errorCode: 'INVALID_PERIOD' });
  });

  it('submitReservation_エラーの本文のcodeを読めなかった場合_想定外の失敗の理由を返すこと', async () => {
    // Arrange
    const api = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'problem', status: 0, code: null });

    // Act
    const outcome = await submitReservation(values, api);

    // Assert
    expect(outcome).toEqual({ kind: 'rejected', errorCode: UNREADABLE_FAILURE_CODE });
  });

  it('submitReservation_201の本文を読めなかった場合_送った値で成立した予約を返すこと', async () => {
    // Arrange
    const api = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'createdUnreadable' });

    // Act
    const outcome = await submitReservation(values, api);

    // Assert
    expect(outcome).toEqual({
      kind: 'reserved',
      reservation: {
        employee_id: values.employeeId,
        equipment_id: values.equipmentId,
        start_date: values.startDate,
        end_date: values.endDate,
        status: 'reserved',
      },
    });
  });
});

describe('distinguishEmployees', () => {
  it('distinguishEmployees_同姓同名の社員がいる場合_その社員だけ名前にIDを添えること', () => {
    // Arrange
    const items = [
      { id: '10000000-0000-4000-8000-000000000001', name: '社員A' },
      { id: '10000000-0000-4000-8000-000000000002', name: '社員A' },
      { id: '10000000-0000-4000-8000-000000000003', name: '社員B' },
    ];

    // Act
    const shown = distinguishEmployees(items);

    // Assert
    expect(shown.map((e) => e.name)).toEqual([
      '社員A (ID 10000000-0000-4000-8000-000000000001)',
      '社員A (ID 10000000-0000-4000-8000-000000000002)',
      '社員B',
    ]);
    expect(shown.map((e) => e.id)).toEqual(items.map((e) => e.id));
  });

  it('distinguishEmployees_空白の違いだけで氏名が違う社員がいる場合_同じに見えるので名前にIDを添えること', () => {
    // Arrange: 選択肢の表示は前後の空白を落とし、続く空白を 1 つにまとめる
    const items = [
      { id: '10000000-0000-4000-8000-000000000001', name: '鈴木 太郎' },
      { id: '10000000-0000-4000-8000-000000000002', name: '鈴木 太郎 ' },
      { id: '10000000-0000-4000-8000-000000000003', name: '鈴木  太郎' },
      { id: '10000000-0000-4000-8000-000000000004', name: '鈴木 次郎' },
    ];

    // Act
    const shown = distinguishEmployees(items);

    // Assert
    expect(shown.map((e) => e.name)).toEqual([
      '鈴木 太郎 (ID 10000000-0000-4000-8000-000000000001)',
      '鈴木 太郎  (ID 10000000-0000-4000-8000-000000000002)',
      '鈴木  太郎 (ID 10000000-0000-4000-8000-000000000003)',
      '鈴木 次郎',
    ]);
    expect(shown.map((e) => e.id)).toEqual(items.map((e) => e.id));
  });
});

describe('distinguishEquipment', () => {
  it('distinguishEquipment_同じ種類で同じ名前の備品がある場合_その備品だけ名前にIDを添えること', () => {
    // Arrange: 種類が違う同じ名前は、種類の見出しで見分けられるのでそのまま
    const items = [
      { id: '20000000-0000-4000-8000-000000000001', name: 'ノートPC', kind: 'PC' },
      { id: '20000000-0000-4000-8000-000000000002', name: 'ノートPC', kind: 'PC' },
      { id: '20000000-0000-4000-8000-000000000003', name: 'ノートPC', kind: '貸出用PC' },
    ];

    // Act
    const shown = distinguishEquipment(items);

    // Assert
    expect(shown.map((e) => e.name)).toEqual([
      'ノートPC (ID 20000000-0000-4000-8000-000000000001)',
      'ノートPC (ID 20000000-0000-4000-8000-000000000002)',
      'ノートPC',
    ]);
  });

  it('distinguishEquipment_空白の違いだけで種類と名前が違う備品がある場合_同じに見えるので名前にIDを添えること', () => {
    // Arrange
    const items = [
      { id: '20000000-0000-4000-8000-000000000001', name: 'ノートPC', kind: 'PC' },
      { id: '20000000-0000-4000-8000-000000000002', name: ' ノートPC', kind: 'PC ' },
    ];

    // Act
    const shown = distinguishEquipment(items);

    // Assert
    expect(shown.map((e) => e.name)).toEqual([
      'ノートPC (ID 20000000-0000-4000-8000-000000000001)',
      ' ノートPC (ID 20000000-0000-4000-8000-000000000002)',
    ]);
  });
});

const employees = [
  { id: '10000000-0000-4000-8000-000000000001', name: '社員A' },
  { id: values.employeeId, name: '社員B' },
];
const equipment = [{ id: values.equipmentId, name: 'プロジェクターA', kind: 'プロジェクター' }];

describe('loadReservationOptions', () => {
  it('loadReservationOptions_両方の一覧を読めた場合_社員と備品の一覧を返すこと', async () => {
    // Arrange
    const listEmployees = vi.fn<ListEmployees>().mockResolvedValue({ kind: 'ok', items: employees });
    const listEquipment = vi.fn<ListEquipment>().mockResolvedValue({ kind: 'ok', items: equipment });

    // Act
    const outcome = await loadReservationOptions(listEmployees, listEquipment);

    // Assert
    expect(outcome).toEqual({ kind: 'loaded', employees, equipment });
  });

  it('loadReservationOptions_片方の一覧を読めなかった場合_読めなかったことを返すこと', async () => {
    // Arrange
    const listEmployees = vi.fn<ListEmployees>().mockResolvedValue({ kind: 'ok', items: employees });
    const listEquipment = vi.fn<ListEquipment>().mockResolvedValue({ kind: 'failed' });

    // Act
    const outcome = await loadReservationOptions(listEmployees, listEquipment);

    // Assert
    expect(outcome).toEqual({ kind: 'failed' });
  });
});

describe('toReservedReservation', () => {
  it('toReservedReservation_一覧に社員と備品がある場合_名前と期間と状態を返すこと', () => {
    // Arrange: 上の reservation と一覧

    // Act
    const shown = toReservedReservation(reservation, employees, equipment);

    // Assert
    expect(shown).toEqual({
      equipmentName: 'プロジェクターA',
      equipmentKind: 'プロジェクター',
      employeeName: '社員B',
      startDate: values.startDate,
      endDate: values.endDate,
      status: 'reserved',
    });
  });

  it('toReservedReservation_一覧に無いIDの場合_IDをそのまま返すこと', () => {
    // Arrange: 空の一覧

    // Act
    const shown = toReservedReservation(reservation, [], []);

    // Assert
    expect(shown.equipmentName).toBe(values.equipmentId);
    expect(shown.employeeName).toBe(values.employeeId);
  });
});
