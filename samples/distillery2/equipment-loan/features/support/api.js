// step から API を呼ぶ部品 (ADR 0006)。
// 使い方: this.response = await apiRequest('POST', '/api/reservations', { body: {...} })
import { apiBase } from './env.js';

/**
 * シナリオが起こした API に要求を送る。
 * @param {string} method HTTP のメソッド
 * @param {string} path /api/ から始まるパス
 * @param {{ body?: unknown, query?: Record<string, string|number|boolean|Array<string|number|boolean>>, headers?: Record<string, string> }} [options]
 * @returns {Promise<{ status: number, body: any, headers: Headers }>} body は JSON を読んだもの (JSON でない応答と本文の無い応答は null)
 */
export async function apiRequest(method, path, { body, query, headers } = {}) {
  const url = new URL(path, apiBase);
  for (const [k, v] of Object.entries(query ?? {})) {
    for (const one of Array.isArray(v) ? v : [v]) url.searchParams.append(k, String(one));
  }
  const init = { method, headers: { ...(headers ?? {}) } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const type = res.headers.get('content-type') ?? '';
  const parsed = text && type.includes('json') ? JSON.parse(text) : null;
  return { status: res.status, body: parsed, headers: res.headers };
}
