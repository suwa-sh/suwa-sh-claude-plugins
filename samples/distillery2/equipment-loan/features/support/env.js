// シナリオの土台の共通の値 (ADR 0006)
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** シナリオが起こす API の port と、画面のプレビューの port */
export const API_PORT = 18080;
export const WEB_PORT = 14173;
export const apiBase = `http://127.0.0.1:${API_PORT}`;
export const webBase = `http://127.0.0.1:${WEB_PORT}`;

/** テスト用の DB の接続先。無ければ飛ばさずに落とす */
export function databaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new Error('DATABASE_URL が無い (テスト用の DB の接続先を渡す。.distillery/config.yaml の test_db.env)');
  return url;
}
