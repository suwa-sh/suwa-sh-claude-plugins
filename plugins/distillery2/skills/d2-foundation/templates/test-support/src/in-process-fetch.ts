/**
 * in-process-fetch.ts — 同じプロセスの中のアプリを fetch の形で呼ぶ (d2-foundation テンプレート)
 *
 * 画面のロジックが使う API クライアント (`packages/contracts/<id>/client.ts`) の `options.fetch` に渡し、
 * ブラウザもサーバも起こさずに、テスト用の入口 (supertest など) へ要求を流す。api ドライバの `asFetch` はこれで作る。
 */

/** fetch の (input, init) から method / url / headers / body を取り出す。Request が渡されたときはその値を既定にする。 */
export function normalizeFetchInput(
  input: RequestInfo | URL,
  init?: RequestInit,
): { method: string; url: string; headers: Headers; body: BodyInit | null | undefined } {
  const isReq = typeof Request !== 'undefined' && input instanceof Request;
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  const method = (
    init?.method ??
    (isReq ? (input as Request).method : undefined) ??
    'GET'
  ).toUpperCase();
  const headers = new Headers(init?.headers ?? (isReq ? (input as Request).headers : undefined));
  const body = init?.body !== undefined ? init.body : undefined;
  return { method, url, headers, body };
}

/** 本文を持てないステータス (Response のコンストラクタが拒否する)。 */
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/**
 * in-process の送信関数 (supertest 等) を fetch の形に包む。
 * Request 入力の method / headers / body も読み、本文を持てないステータスは空の Response にする。
 * 本文はテキスト (JSON なら parse) として扱う。生成クライアントは JSON しか送らないので、バイナリ (Blob / ArrayBuffer) の
 * 本文はそのままの byte 列にならない (対象外)。応答は content-type が JSON でない文字列本文をそのまま返す。
 */
export function inProcessFetch(
  send: (req: {
    method: string;
    path: string;
    body?: unknown;
    headers: Record<string, string>;
  }) => Promise<{ status: number; body: unknown; headers?: Record<string, string> }>,
): typeof fetch {
  return async (input, init) => {
    const req = normalizeFetchInput(input, init);
    const u = new URL(req.url, 'http://in-process');
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => {
      headers[k] = v;
    });
    let body: unknown;
    if (init && init.body === null)
      body = undefined; // 明示的な null は「本文なし」(Request の本文も使わない)
    else if (req.body != null)
      body = parseJsonIfPossible(
        typeof req.body === 'string' ? req.body : await new Response(req.body).text(),
      );
    else if (
      typeof Request !== 'undefined' &&
      input instanceof Request &&
      input.method !== 'GET' &&
      input.method !== 'HEAD'
    ) {
      const text = await input.clone().text();
      if (text) body = parseJsonIfPossible(text);
    }
    const res = await send({ method: req.method, path: u.pathname + u.search, body, headers });
    const resHeaders: Record<string, string> = { ...(res.headers || {}) };
    if (NULL_BODY_STATUS.has(res.status))
      return new Response(null, { status: res.status, headers: resHeaders });
    const ctKey = Object.keys(resHeaders).find((k) => k.toLowerCase() === 'content-type');
    const isJson = ctKey ? /json/i.test(resHeaders[ctKey]) : typeof res.body !== 'string';
    if (!ctKey) resHeaders['content-type'] = isJson ? 'application/json' : 'text/plain';
    const text =
      res.body === undefined ? null : isJson ? JSON.stringify(res.body) : String(res.body);
    return new Response(text, { status: res.status, headers: resHeaders });
  };
}

function parseJsonIfPossible(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
