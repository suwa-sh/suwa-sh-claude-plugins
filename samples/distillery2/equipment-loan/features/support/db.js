// step から DB を読み書きする部品 (ADR 0006)。接続先は DATABASE_URL (無ければ飛ばさずに落とす)。
// シナリオの前提のデータ (備品・社員・登録済みの貸出予約) は insertRows で入れ、対象の UC を経由して作らない。
import pg from 'pg';
import { databaseUrl } from './env.js';

// date 型は 'YYYY-MM-DD' の文字列のまま返す (契約の日付の形と同じ。時差でずれない)
pg.types.setTypeParser(1082, (v) => v);

/** 1 回の読み書きごとに接続を開いて閉じる (シナリオごとに DB を作り直すので、接続を持ち越さない) */
async function withClient(fn) {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;

/**
 * 表に行を入れる。列は各行のキーから取る (書かない列は DB の既定値になる)。
 * @param {string} table 表の名前
 * @param {Array<Record<string, unknown>>} rows 入れる行
 * @returns {Promise<Array<Record<string, unknown>>>} 入れた行 (既定値を含む)
 */
export async function insertRows(table, rows) {
  if (!rows.length) return [];
  return withClient(async (client) => {
    const out = [];
    for (const row of rows) {
      const cols = Object.keys(row);
      const sql = cols.length
        ? `INSERT INTO ${ident(table)} (${cols.map(ident).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`
        : `INSERT INTO ${ident(table)} DEFAULT VALUES RETURNING *`;
      const r = await client.query(
        sql,
        cols.map((c) => row[c]),
      );
      out.push(r.rows[0]);
    }
    return out;
  });
}

/**
 * SQL を流して行を読む (プレースホルダは $1, $2 …)。
 * @param {string} sql
 * @param {unknown[]} [params]
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
export async function queryRows(sql, params = []) {
  return withClient(async (client) => (await client.query(sql, params)).rows);
}
