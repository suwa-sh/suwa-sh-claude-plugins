import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ListEmployees, ListEquipment } from '../api/masterData';
import type { CreateReservation, CreateReservationResult, Reservation } from '../api/reservations';
import { EquipmentReservationPage } from './EquipmentReservationPage';
import type { EquipmentReservationApi } from './EquipmentReservationPage';

afterEach(cleanup);

const employees = [
  { id: '10000000-0000-4000-8000-000000000001', name: '社員A' },
  { id: '10000000-0000-4000-8000-000000000002', name: '社員B' },
];
const equipment = [
  { id: '20000000-0000-4000-8000-000000000003', name: 'カメラB', kind: 'カメラ' },
  { id: '20000000-0000-4000-8000-000000000001', name: 'プロジェクターA', kind: 'プロジェクター' },
];

const reservation: Reservation = {
  id: '30000000-0000-4000-8000-0000000000aa',
  employee_id: employees[0].id,
  equipment_id: equipment[1].id,
  start_date: '2026-12-01',
  end_date: '2026-12-03',
  status: 'reserved',
  created_at: '2026-11-26T01:00:00Z',
};

function makeApi(createReservation: CreateReservation): EquipmentReservationApi {
  return {
    listEmployees: vi.fn<ListEmployees>().mockResolvedValue({ kind: 'ok', items: employees }),
    listEquipment: vi.fn<ListEquipment>().mockResolvedValue({ kind: 'ok', items: equipment }),
    createReservation,
  };
}

/** 一覧が読み込まれるのを待ってから、欄を埋めて「予約する」を押す */
async function fillAndSubmit(startDate: string, endDate: string) {
  await screen.findByRole('option', { name: '社員A' });
  fireEvent.change(screen.getByLabelText('予約する社員'), { target: { value: employees[0].id } });
  fireEvent.change(screen.getByLabelText('備品'), { target: { value: equipment[1].id } });
  fireEvent.change(screen.getByLabelText('開始日'), { target: { value: startDate } });
  fireEvent.change(screen.getByLabelText('終了日'), { target: { value: endDate } });
  fireEvent.click(screen.getByRole('button', { name: '予約する' }));
}

describe('EquipmentReservationPage', () => {
  it('EquipmentReservationPage_開いた場合_社員と備品の一覧を選べるようにすること', async () => {
    // Arrange
    const api = makeApi(vi.fn<CreateReservation>());

    // Act
    render(<EquipmentReservationPage api={api} />);

    // Assert
    expect(await screen.findByRole('option', { name: '社員B' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'プロジェクターA' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '予約する' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('EquipmentReservationPage_一覧を読めなかった場合_読み込めなかったことを表示して予約を押せなくすること', async () => {
    // Arrange
    const api: EquipmentReservationApi = {
      listEmployees: vi.fn<ListEmployees>().mockResolvedValue({ kind: 'failed' }),
      listEquipment: vi.fn<ListEquipment>().mockResolvedValue({ kind: 'ok', items: equipment }),
      createReservation: vi.fn<CreateReservation>(),
    };

    // Act
    render(<EquipmentReservationPage api={api} />);

    // Assert
    expect(await screen.findByText('社員と備品の一覧を読み込めませんでした')).toBeTruthy();
    expect((screen.getByRole('button', { name: '予約する' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('EquipmentReservationPage_予約が成立した場合_成立した予約の備品と社員と期間を表示すること', async () => {
    // Arrange
    const create = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'created', reservation });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-01', '2026-12-03');

    // Assert
    const result = await screen.findByRole('status', { name: '予約が成立しました' });
    expect(result.textContent).toContain('プロジェクターA');
    expect(result.textContent).toContain('社員A');
    expect(result.textContent).toContain('2026-12-01');
    expect(result.textContent).toContain('2026-12-03');
    expect(result.textContent).toContain('予約済み');
    expect(create).toHaveBeenCalledWith({
      employee_id: employees[0].id,
      equipment_id: equipment[1].id,
      start_date: '2026-12-01',
      end_date: '2026-12-03',
    });
  });

  it('EquipmentReservationPage_重なる予約があると返った場合_重なる予約があることを表示すること', async () => {
    // Arrange
    const create = vi
      .fn<CreateReservation>()
      .mockResolvedValue({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-03', '2026-12-05');

    // Assert
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('重なる予約があります');
  });

  it('EquipmentReservationPage_期間の指定の誤りが返った場合_期間の指定が誤っていることを表示すること', async () => {
    // Arrange
    const create = vi
      .fn<CreateReservation>()
      .mockResolvedValue({ kind: 'problem', status: 422, code: 'INVALID_PERIOD' });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-03', '2026-12-01');

    // Assert
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('期間の指定が誤っています');
  });

  it('EquipmentReservationPage_codeを読めない失敗の場合_予約できなかったことを表示すること', async () => {
    // Arrange
    const create = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'problem', status: 0, code: null });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-01', '2026-12-03');

    // Assert
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('予約できませんでした');
  });

  it('EquipmentReservationPage_入力の形の誤りが返った場合_共通部品の既定の文を出して欄の値を残すこと', async () => {
    // Arrange: VALIDATION_ERROR の文は共通部品の既定の文のまま (記憶に置いた指摘の前提)
    const create = vi
      .fn<CreateReservation>()
      .mockResolvedValue({ kind: 'problem', status: 400, code: 'VALIDATION_ERROR' });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-01', '2026-12-03');

    // Assert
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('予約できませんでした');
    expect((screen.getByLabelText('開始日') as HTMLInputElement).value).toBe('2026-12-01');
  });

  it('EquipmentReservationPage_送っている間に重ねて押した場合_要求を1つだけ送ること', async () => {
    // Arrange
    // 応答がまだ返らない (送っている間のまま)
    const create = vi.fn<CreateReservation>().mockReturnValue(new Promise<CreateReservationResult>(() => {}));
    render(<EquipmentReservationPage api={makeApi(create)} />);
    await fillAndSubmit('2026-12-01', '2026-12-03');

    // Act
    fireEvent.click(screen.getByRole('button', { name: '予約しています…' }));

    // Assert
    expect(create).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: '予約しています…' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('EquipmentReservationPage_201の本文を読めなかった場合_送った値で成立を表示すること', async () => {
    // Arrange
    const create = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'createdUnreadable' });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-01', '2026-12-03');

    // Assert
    const result = await screen.findByRole('status', { name: '予約が成立しました' });
    expect(result.textContent).toContain('プロジェクターA');
    expect(result.textContent).toContain('社員A');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('EquipmentReservationPage_成立した場合_予約の欄を空にすること', async () => {
    // Arrange
    const create = vi.fn<CreateReservation>().mockResolvedValue({ kind: 'created', reservation });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-01', '2026-12-03');
    await screen.findByRole('status', { name: '予約が成立しました' });

    // Assert
    expect((screen.getByLabelText('予約する社員') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('備品') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('開始日') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('終了日') as HTMLInputElement).value).toBe('');
  });

  it('EquipmentReservationPage_成立しなかった場合_予約の欄の値を残すこと', async () => {
    // Arrange
    const create = vi
      .fn<CreateReservation>()
      .mockResolvedValue({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' });
    render(<EquipmentReservationPage api={makeApi(create)} />);

    // Act
    await fillAndSubmit('2026-12-03', '2026-12-05');
    await screen.findByRole('alert');

    // Assert
    expect((screen.getByLabelText('予約する社員') as HTMLSelectElement).value).toBe(employees[0].id);
    expect((screen.getByLabelText('開始日') as HTMLInputElement).value).toBe('2026-12-03');
  });

  it('EquipmentReservationPage_続けて送って応答を待っている場合_前の成立とエラーを表示しないこと', async () => {
    // Arrange: 1 件目は成立、2 件目は応答が返らない
    const create = vi
      .fn<CreateReservation>()
      .mockResolvedValueOnce({ kind: 'created', reservation })
      .mockReturnValueOnce(new Promise<CreateReservationResult>(() => {}));
    render(<EquipmentReservationPage api={makeApi(create)} />);
    await fillAndSubmit('2026-12-01', '2026-12-03');
    await screen.findByRole('status', { name: '予約が成立しました' });

    // Act
    await fillAndSubmit('2026-12-10', '2026-12-11');

    // Assert
    expect(await screen.findByRole('button', { name: '予約しています…' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: '予約が成立しました' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('EquipmentReservationPage_続けて送って応答を待っている場合_前のエラーを表示しないこと', async () => {
    // Arrange: 1 件目は重なりで不成立、2 件目は応答が返らない
    const create = vi
      .fn<CreateReservation>()
      .mockResolvedValueOnce({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' })
      .mockReturnValueOnce(new Promise<CreateReservationResult>(() => {}));
    render(<EquipmentReservationPage api={makeApi(create)} />);
    await fillAndSubmit('2026-12-03', '2026-12-05');
    await screen.findByRole('alert');

    // Act
    await fillAndSubmit('2026-12-10', '2026-12-11');

    // Assert
    expect(await screen.findByRole('button', { name: '予約しています…' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('EquipmentReservationPage_同姓同名の社員と同じ名前の備品がある場合_選択肢を見分けられるように出すこと', async () => {
    // Arrange
    const sameEmployees = [
      { id: '10000000-0000-4000-8000-000000000001', name: '社員A' },
      { id: '10000000-0000-4000-8000-000000000002', name: '社員A' },
    ];
    const sameEquipment = [
      { id: '20000000-0000-4000-8000-000000000001', name: 'ノートPC', kind: 'PC' },
      { id: '20000000-0000-4000-8000-000000000002', name: 'ノートPC', kind: 'PC' },
    ];
    const api: EquipmentReservationApi = {
      listEmployees: vi.fn<ListEmployees>().mockResolvedValue({ kind: 'ok', items: sameEmployees }),
      listEquipment: vi.fn<ListEquipment>().mockResolvedValue({ kind: 'ok', items: sameEquipment }),
      createReservation: vi.fn<CreateReservation>(),
    };

    // Act
    render(<EquipmentReservationPage api={api} />);

    // Assert
    expect(await screen.findByRole('option', { name: `社員A (ID ${sameEmployees[0].id})` })).toBeTruthy();
    expect(screen.getByRole('option', { name: `社員A (ID ${sameEmployees[1].id})` })).toBeTruthy();
    expect(screen.getByRole('option', { name: `ノートPC (ID ${sameEquipment[0].id})` })).toBeTruthy();
    expect(screen.getByRole('option', { name: `ノートPC (ID ${sameEquipment[1].id})` })).toBeTruthy();
  });
});
