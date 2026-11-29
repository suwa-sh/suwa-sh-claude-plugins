// シナリオの hook (ADR 0006)。
//   BeforeAll: API (go -C apps/api build -o dist/api ./cmd/api) をビルドする
//   Before (@browser の最初の 1 本だけ): 画面 (npm run build -w apps/web) をビルドする
//   Before: テスト用の DB を用意して移行を流し (実行設定の test_db の prepare と migrate)、API を起こす
//   Before (@browser): vite preview を起こす (/api を API へ渡す)
//   After: 画面と API を止める
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { After, AfterAll, Before, BeforeAll } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { closeBrowser, closePages } from './browser.js';
import { API_PORT, WEB_PORT, apiBase, databaseUrl, repoRoot, webBase } from './env.js';

const logDir = path.join(repoRoot, '.distillery', 'logs', 'scenarios');
const apiBin = path.join(repoRoot, 'apps', 'api', 'dist', 'api');

function run(cmd, args, what) {
  const r = spawnSync(cmd, args, { cwd: repoRoot, encoding: 'utf8', env: process.env });
  if (r.status !== 0)
    throw new Error(`${what}に失敗した (exit ${r.status})\n${(r.stdout ?? '') + (r.stderr ?? '')}`.slice(-4000));
}

function runShell(cmd, what) {
  const r = spawnSync(cmd, { cwd: repoRoot, shell: true, encoding: 'utf8', env: process.env });
  if (r.status !== 0)
    throw new Error(`${what}に失敗した (exit ${r.status})\n${(r.stdout ?? '') + (r.stderr ?? '')}`.slice(-4000));
}

/** 実行設定 (.distillery/config.yaml) の test_db のコマンド。シナリオの側に、DB の作り直しの SQL を持たない */
function testDb() {
  const config = parse(fs.readFileSync(path.join(repoRoot, '.distillery', 'config.yaml'), 'utf8'));
  const db = config.test_db;
  if (!db || !db.prepare || !db.migrate)
    throw new Error('.distillery/config.yaml に test_db の prepare と migrate が無い');
  return db;
}

async function waitFor(url, what, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`${what}が起動の途中で終わった (exit ${child.exitCode}。${logDir} のログを見る)`);
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error(`${what}が 30 秒のうちに応えない (${url})`);
}

function startProcess(cmd, args, { cwd, env, log }) {
  fs.mkdirSync(logDir, { recursive: true });
  const out = fs.openSync(path.join(logDir, log), 'a');
  return spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
  await exited;
  clearTimeout(timer);
}

let api = null;
let preview = null;

BeforeAll(function () {
  run('go', ['-C', 'apps/api', 'build', '-o', 'dist/api', './cmd/api'], 'API のビルド');
});

// 画面のビルドは、その実行で最初の @browser のシナリオの前に 1 回だけ回す。
// API だけの受入 (not @browser) は、画面のビルドに頼らない
let webBuilt = false;
Before({ tags: '@browser', timeout: 180_000 }, function () {
  if (webBuilt) return;
  run('npm', ['run', 'build', '-w', 'apps/web'], '画面のビルド');
  webBuilt = true;
});

Before(async function () {
  const db = testDb();
  runShell(db.prepare, 'テスト用の DB の用意');
  runShell(db.migrate, '移行');
  api = startProcess(apiBin, [], {
    cwd: repoRoot,
    env: { PORT: String(API_PORT), DATABASE_URL: databaseUrl() },
    log: 'api.log',
  });
  await waitFor(`${apiBase}/api/`, 'API', api);
});

Before({ tags: '@browser' }, async function () {
  const vite = path.join(repoRoot, 'node_modules', '.bin', 'vite');
  preview = startProcess(vite, ['preview', '--host', '127.0.0.1', '--port', String(WEB_PORT), '--strictPort'], {
    cwd: path.join(repoRoot, 'apps', 'web'),
    env: { API_PROXY_TARGET: apiBase },
    log: 'web-preview.log',
  });
  await waitFor(`${webBase}/`, '画面のプレビュー', preview);
});

After(async function () {
  await closePages();
  await stopProcess(preview);
  preview = null;
  await stopProcess(api);
  api = null;
});

AfterAll(async function () {
  await closeBrowser();
});
