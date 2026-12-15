import { afterEach, describe, expect, it, vi } from 'vitest';
import { listEmployees, listEquipment } from './masterData';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('listEmployees', () => {
  it('listEmployees_200の配列が返った場合_APIの並び順のまま社員の一覧を返すこと', async () => {
    // Arrange
    const items = [
      { id: '10000000-0000-4000-8000-000000000001', name: '社員A' },
      { id: '10000000-0000-4000-8000-000000000002', name: '社員B' },
    ];
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, items));
    vi.stubGlobal('fetch', fetchMock);

    // Act
    const result = await listEmployees();

    // Assert
    expect(result).toEqual({ kind: 'ok', items });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/employees');
  });

  it('listEmployees_500が返った場合_読めなかったことを返すこと', async () => {
    // Arrange
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(500, { code: 'INTERNAL_ERROR' })));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await listEmployees();

    // Assert
    expect(result).toEqual({ kind: 'failed' });
  });

  it('listEmployees_本文がJSONとして壊れていた場合_氏名と本文をログに出さずに読めなかったことを返すこと', async () => {
    // Arrange: 氏名の引用符が欠けた本文
    const broken = '[{"name":社員A}]';
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(broken, { status: 200 })));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await listEmployees();

    // Assert
    expect(result).toEqual({ kind: 'failed' });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]).toHaveLength(1);
    const logged = String(errorSpy.mock.calls[0][0]);
    expect(logged).not.toContain('社員A');
    expect(logged).toContain('/api/employees');
  });
});

describe('listEquipment', () => {
  it('listEquipment_200の配列が返った場合_APIの並び順のまま備品の一覧を返すこと', async () => {
    // Arrange
    const items = [
      { id: '20000000-0000-4000-8000-000000000003', name: 'カメラB', kind: 'カメラ' },
      { id: '20000000-0000-4000-8000-000000000001', name: 'プロジェクターA', kind: 'プロジェクター' },
    ];
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, items));
    vi.stubGlobal('fetch', fetchMock);

    // Act
    const result = await listEquipment();

    // Assert
    expect(result).toEqual({ kind: 'ok', items });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/equipment');
  });

  it('listEquipment_届かなかった場合_読めなかったことを返すこと', async () => {
    // Arrange
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await listEquipment();

    // Assert
    expect(result).toEqual({ kind: 'failed' });
  });
});
