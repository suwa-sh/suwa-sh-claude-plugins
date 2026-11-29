// シナリオが使うブラウザ (Playwright の chromium) を入れる (ADR 0006・0013)。npm run setup:browsers で回す。
// 既定の置き場は、リポの node_modules の下 (Playwright の公式の文書の PLAYWRIGHT_BROWSERS_PATH=0 の入れ方)。
// 利用者のフォルダ全体には入れない。PLAYWRIGHT_BROWSERS_PATH を外から渡したときだけ、その置き場に入れる
// (シナリオの features/support/browser.js も、同じ決まりで置き場を選ぶ)。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || '0' };
const cli = path.join(root, 'node_modules', '.bin', 'playwright');
const r = spawnSync(cli, ['install', 'chromium'], { cwd: root, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
