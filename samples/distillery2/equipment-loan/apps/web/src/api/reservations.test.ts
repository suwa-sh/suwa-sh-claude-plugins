import { afterEach, describe, expect, it, vi } from 'vitest';
import { NETWORK_FAILURE_STATUS, createReservation } from './reservations';
import type { Reservation, ReservationRequest } from './reservations';

const request: ReservationRequest = {
  employee_id: '10000000-0000-4000-8000-000000000001',
  equipment_id: '20000000-0000-4000-8000-000000000001',
  start_date: '2030-12-01',
  end_date: '2030-12-03',
};

const reservation: Reservation = {
  id: '30000000-0000-4000-8000-0000000000aa',
  ...request,
  status: 'reserved',
  created_at: '2026-11-26T01:00:00Z',
};

function jsonResponse(status: number, body: unknown, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createReservation', () => {
  it('createReservation_呼んだ場合_POSTで要求の本文をJSONにして/api/reservationsに1回送ること', async () => {
    // Arrange
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(201, reservation));
    vi.stubGlobal('fetch', fetchMock);

    // Act
    await createReservation(request);

    // Assert
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe('/api/reservations');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(request);
  });

  it('createReservation_201が返った場合_成立した予約を返すこと', async () => {
    // Arrange
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(201, reservation)));

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'created', reservation });
  });

  it('createReservation_エラーの本文が返った場合_statusとcodeを返すこと', async () => {
    // Arrange
    const problem = {
      type: 'about:blank',
      title: '重なる予約がある',
      status: 409,
      detail: '同じ備品で期間が重なる予約がある',
      code: 'RESERVATION_OVERLAP',
      trace_id: 'trace-example',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(409, problem, 'application/problem+json')),
    );

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' });
  });

  it('createReservation_エラーの本文がJSONでない場合_codeをnullで返すこと', async () => {
    // Arrange
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('Bad Gateway', { status: 502 })));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 502, code: null });
  });

  it('createReservation_届かなかった場合_送り直さずに通信の失敗を返すこと', async () => {
    // Arrange
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: NETWORK_FAILURE_STATUS, code: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('createReservation_201の本文を読めなかった場合_不成立にせず成立を返すこと', async () => {
    // Arrange: 201 のあと本文が途中で切れた
    const broken = '{"id":"30000000-0000-4000-8000-0000000000aa","employee_id":"社員の名';
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(broken, { status: 201 })));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'createdUnreadable' });
  });

  it('createReservation_本文を読めなかった場合_例外と本文をログに出さないこと', async () => {
    // Arrange
    const broken = '{"employee_id":社員A';
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(broken, { status: 201 })));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    await createReservation(request);

    // Assert
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = errorSpy.mock.calls[0].map(String).join(' ');
    expect(errorSpy.mock.calls[0]).toHaveLength(1);
    expect(logged).not.toContain('社員A');
    expect(logged).toContain('201');
  });

  it.each([
    ['空のオブジェクト', {}],
    ['null', null],
    ['状態が reserved でない', { ...reservation, status: 'cancelled' }],
    ['必須の項目が欠けた', { ...reservation, end_date: undefined }],
  ])('createReservation_201の本文が予約の形でない(%s)場合_不成立にせず成立を返すこと', async (_label, body) => {
    // Arrange
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(201, body)));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'createdUnreadable' });
  });

  it('createReservation_409の本文が途中で切れた場合_契約の409のcodeであるRESERVATION_OVERLAPを返すこと', async () => {
    // Arrange
    const broken = '{"type":"about:blank","title":"重なる予約';
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(broken, { status: 409, headers: { 'Content-Type': 'application/problem+json' } }),
        ),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' });
  });

  it('createReservation_422の本文が途中で切れた場合_statusだけでcodeを決めずnullを返すこと', async () => {
    // Arrange
    const broken = '{"type":"about:blank","title":"期間の';
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(broken, { status: 422 })));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 422, code: null });
  });

  it('createReservation_409の本文のcodeが空文字の場合_契約の409のcodeであるRESERVATION_OVERLAPを返すこと', async () => {
    // Arrange
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(409, { code: '' }, 'application/problem+json')),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 409, code: 'RESERVATION_OVERLAP' });
  });

  it('createReservation_422の本文のcodeが空文字の場合_statusだけでcodeを決めずnullを返すこと', async () => {
    // Arrange
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(422, { code: '' }, 'application/problem+json')),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 422, code: null });
  });

  it.each([
    ['開始日と終了日が空文字', { start_date: '', end_date: '' }],
    ['開始日が日付の形でない', { start_date: '2030/12/01' }],
    ['終了日の年が5桁', { end_date: '10000-01-01' }],
    ['開始日が暦に無い日', { start_date: '2030-02-30' }],
    ['終了日の月が13', { end_date: '2030-13-01' }],
  ])(
    'createReservation_201の期間が契約の日付でない(%s)場合_成立したが読めなかったと返すこと',
    async (_label, dates) => {
      // Arrange
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(201, { ...reservation, ...dates })));
      vi.spyOn(console, 'error').mockImplementation(() => {});

      // Act
      const result = await createReservation(request);

      // Assert
      expect(result).toEqual({ kind: 'createdUnreadable' });
    },
  );

  it('createReservation_201の期間がうるう年の2月29日の場合_成立した予約を返すこと', async () => {
    // Arrange
    const leapDay = { ...reservation, start_date: '2028-02-29', end_date: '2028-02-29' };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(201, leapDay)));

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'created', reservation: leapDay });
  });

  it('createReservation_500が返った場合_操作とstatusとtrace_idだけをconsole.errorに出すこと', async () => {
    // Arrange
    const problem = {
      type: 'about:blank',
      title: '想定外のこと',
      status: 500,
      detail: '社員 鈴木 太郎 の予約で失敗',
      code: 'INTERNAL_ERROR',
      trace_id: 'trace-500',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify(problem), {
          status: 500,
          headers: { 'Content-Type': 'application/problem+json', 'X-Request-Id': 'trace-500' },
        }),
      ),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    const result = await createReservation(request);

    // Assert
    expect(result).toEqual({ kind: 'problem', status: 500, code: 'INTERNAL_ERROR' });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]).toHaveLength(1);
    const logged = String(errorSpy.mock.calls[0][0]);
    expect(logged).toContain('POST /api/reservations');
    expect(logged).toContain('500');
    expect(logged).toContain('trace-500');
    expect(logged).not.toContain('鈴木');
    expect(logged).not.toContain('想定外のこと');
  });

  it('createReservation_ヘッダに追跡のIDが無い場合_本文のtrace_idをconsole.errorに出すこと', async () => {
    // Arrange
    const problem = {
      type: 'about:blank',
      title: 't',
      status: 500,
      detail: 'd',
      code: 'INTERNAL_ERROR',
      trace_id: 'body-trace',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(500, problem, 'application/problem+json')),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    await createReservation(request);

    // Assert
    expect(String(errorSpy.mock.calls[0][0])).toContain('body-trace');
  });

  it('createReservation_契約どおりの理由のエラーが返った場合_console.errorに出さないこと', async () => {
    // Arrange
    const problem = {
      type: 'about:blank',
      title: 't',
      status: 422,
      detail: 'd',
      code: 'INVALID_PERIOD',
      trace_id: 'x',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(422, problem, 'application/problem+json')),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Act
    await createReservation(request);

    // Assert
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
