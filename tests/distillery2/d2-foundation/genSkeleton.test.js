'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const SKILL = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation');
const adrDir = path.join(__dirname, 'fixtures/adr');
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'd2-skel-')); }
function run(script, cwd, args) {
  try { return { code: 0, out: execFileSync(process.execPath, [path.join(SKILL, 'scripts', script), '--cwd', cwd, ...args], { encoding: 'utf8' }) }; }
  catch (e) { return { code: e.status, out: (e.stdout || '') + (e.stderr || '') }; }
}

test('genSkeleton: creates app/package dirs and root files', () => {
  const c = tmp();
  run('genSkeleton.js', c, ['--adr', adrDir]);
  for (const d of ['apps/backend-api/src', 'apps/backend-api/test/contract', 'apps/frontend/src', 'apps/worker/src', 'packages/contracts', 'packages/ui', 'packages/test-support']) {
    assert.ok(fs.existsSync(path.join(c, d)), `missing dir ${d}`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(c, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.workspaces, ['apps/*', 'packages/*']);
  // 各 app に最小 package.json があり、静的ゲートの -w が解決できる
  const appPkg = JSON.parse(fs.readFileSync(path.join(c, 'apps/backend-api/package.json'), 'utf8'));
  for (const s of ['format:check', 'lint', 'typecheck', 'test', 'test:contract']) assert.ok(appPkg.scripts[s], `app script ${s} missing`);
  // scripts は実コマンド (echo プレースホルダではない)
  assert.equal(appPkg.scripts.test, 'vitest run');
  assert.equal(appPkg.scripts.typecheck, 'tsc --noEmit -p .');
  assert.equal(appPkg.scripts.lint, 'biome lint .');
  assert.equal(appPkg.scripts['format:check'], 'biome format .');
  for (const s of Object.values(appPkg.scripts)) assert.ok(!/^echo /.test(s), `placeholder script remains: ${s}`);
  // 各 app に tsconfig.json / vitest.config.ts、ルートに biome.json
  assert.ok(fs.existsSync(path.join(c, 'apps/backend-api/tsconfig.json')), 'app tsconfig.json');
  assert.ok(fs.existsSync(path.join(c, 'apps/backend-api/vitest.config.ts')), 'app vitest.config.ts');
  assert.ok(fs.existsSync(path.join(c, 'biome.json')), 'root biome.json');
  // .qlty/qlty.toml は genQlty.js が作る (genQlty.test.js)
  assert.ok(!fs.existsSync(path.join(c, '.qlty/qlty.toml')), 'genSkeleton は qlty.toml を書かない');
  assert.match(pkg.devDependencies.vitest, /\^4\.1\.11/);
  // biome の版は npm (exact) / biome.json の $schema / qlty のプラグインで同じ
  const biomeVer = pkg.devDependencies['@biomejs/biome'];
  assert.match(biomeVer, /^\d+\.\d+\.\d+$/, 'biome は exact pin');
  assert.ok(fs.readFileSync(path.join(c, 'biome.json'), 'utf8').includes(`/schemas/${biomeVer}/schema.json`));
  // 0.1.10 実走の課題 (③-1 / ③-2 / ④-5): tsconfig の配列は biome と同じ 1 行、空の src/index.ts、単体と契約テストの vitest 設定を分ける
  const tsRaw = fs.readFileSync(path.join(c, 'apps/backend-api/tsconfig.json'), 'utf8');
  assert.ok(tsRaw.includes('"include": ["src", "test"]'), `tsconfig の配列は 1 行 (biome format と一致):\n${tsRaw}`);
  assert.ok(tsRaw.includes('"types": ["node"]'));
  assert.equal(fs.readFileSync(path.join(c, 'apps/backend-api/src/index.ts'), 'utf8').includes('export {};'), true, '空の src/index.ts');
  // 提供側の仮 test-app (契約テストと api ドライバの import 先)。frontend には置かない
  assert.match(fs.readFileSync(path.join(c, 'apps/backend-api/src/test-app.ts'), 'utf8'), /export function createTestApp\(_options\?: \{ fixture\?: string \}\)/);
  assert.match(fs.readFileSync(path.join(c, 'apps/backend-api/src/test-app.ts'), 'utf8'), /export async function closeTestApps\(\): Promise<void> \{\}/, '生成された契約テストが import する後始末の口');
  assert.ok(fs.existsSync(path.join(c, 'apps/worker/src/test-app.ts')));
  assert.ok(!fs.existsSync(path.join(c, 'apps/frontend/src/test-app.ts')));
  assert.ok(pkg.devDependencies['@types/node'], 'types: node のための @types/node');
  const unitCfg = fs.readFileSync(path.join(c, 'apps/backend-api/vitest.config.ts'), 'utf8');
  const contractCfg = fs.readFileSync(path.join(c, 'apps/backend-api/vitest.contract.config.ts'), 'utf8');
  assert.ok(unitCfg.includes("['src/**/*.{test,spec}.{ts,tsx}']") && !unitCfg.includes("'test/"), '単体は src/ だけ');
  assert.ok(contractCfg.includes("['test/contract/**/*.{test,spec}.{ts,tsx}']"), '契約テストは test/contract/ だけ');
  assert.equal(appPkg.scripts['test:contract'], 'vitest run -c vitest.contract.config.ts');
  const biomeCfg = JSON.parse(fs.readFileSync(path.join(c, 'biome.json'), 'utf8'));
  assert.deepEqual(biomeCfg.files.includes, ['**', '!packages/contracts', '!contracts/generated', '!docs', '!**/test/contract', '!scripts/check.mjs', '!.dependency-cruiser.cjs', '!.distillery'], '生成物はルートの整形から外す');
  // biome 2.2.0 以降の useBiomeIgnoreFolder はフォルダ除外の末尾 `/**` を違反にする (0.1.22 の試し運転で ③ が落ちた)
  assert.ok(!biomeCfg.files.includes.some((x) => /^!.*\/\*\*$/.test(x)), 'フォルダの除外に末尾 /** を付けない');
  // frontend tier の tsconfig は jsx を有効化する
  const feTs = JSON.parse(fs.readFileSync(path.join(c, 'apps/frontend/tsconfig.json'), 'utf8'));
  assert.equal(feTs.compilerOptions.jsx, 'react-jsx');
  // root devDependencies に実ゲート用の依存が入る (frontend があるので react も)
  for (const d of ['@biomejs/biome', '@redocly/cli', '@apidevtools/json-schema-ref-parser', 'react', 'react-dom', '@types/react']) {
    assert.ok(pkg.devDependencies[d], `root devDependency ${d} missing`);
  }
  assert.ok(pkg.scripts['test:backend-api'].includes('-w apps/backend-api'));
  assert.ok(fs.existsSync(path.join(c, 'tsconfig.base.json')));
  const gitignore = fs.readFileSync(path.join(c, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('.distillery/runs/*/reports/'));
  assert.ok(!gitignore.includes('traces'), '実行の記録 (traces/) の置き場は無い');
  // attempt-*/ は commit 対象なので除外しない (run-state.md と整合)
  assert.ok(!gitignore.includes('attempt-'), 'attempt-*/ は gitignore しない');
  for (const q of ['.qlty/logs', '.qlty/out', '.qlty/results', '.qlty/plugin_cachedir']) assert.ok(gitignore.split('\n').includes(q), `qlty の作業ディレクトリ ${q} を gitignore`);
  // 0.1.26: 還流の worktree と、symlink の node_modules (スラッシュ無し) も無視する
  assert.match(gitignore, /^\.distillery\/worktrees\/$/m);
  assert.match(gitignore, /^node_modules$/m);
});

test('genSkeleton: 契約テストがあっても app tsconfig で tsc が通り、frontend は jsdom を依存に持つ (Finding 8)', () => {
  const c = tmp();
  run('genSkeleton.js', c, ['--adr', adrDir]);
  // 契約テストを置く。app tsconfig に rootDir が付いていれば TS6059 で失敗する。
  // 契約テストは実装前でも src/test-app を import する (③ の static チェックポイントで typecheck が通る必要がある。Codex 0.1.13 指摘 1)
  // 生成される契約テストと同じ使い方 (supertest の request(app) 相当の厳しい引数型に渡す) で型検査する (Codex 0.1.13 ラウンド 2 指摘 1)
  fs.writeFileSync(path.join(c, 'apps/backend-api/test/contract/x.test.ts'), [
    "import { createTestApp, closeTestApps } from '../../src/test-app';",
    'export async function probeClose() { await closeTestApps(); }',
    "import type { Server } from 'node:http';",
    'function request(_app: Server | ((req: unknown, res: unknown) => void)): { get(p: string): void } { return { get() {} }; }',
    'export async function probe() { const app = await createTestApp(); request(app).get("/x"); }',
    // 契約テストは x-test-requests の fixture を createTestApp({ fixture }) で渡す (0.2.0)
    'export async function probeFixture() { const app = await createTestApp({ fixture: "db-down" }); request(app).get("/x"); }',
  ].join('\n') + '\n');
  const tsc = path.resolve(__dirname, '../../../node_modules/.bin/tsc');
  assert.ok(fs.existsSync(tsc), 'node_modules/.bin/tsc が無い (npm install 済みか)');
  // app tsconfig は types: ['node'] を持つ (対象リポでは devDependencies の @types/node)。ここではリポの node_modules を見せる
  fs.symlinkSync(path.resolve(__dirname, '../../../node_modules'), path.join(c, 'node_modules'));
  const res = spawnSync(tsc, ['--noEmit', '-p', path.join(c, 'apps/backend-api/tsconfig.json')], { encoding: 'utf8' });
  assert.equal(res.status, 0, `tsc failed:\n${res.stdout || ''}${res.stderr || ''}`);
  // frontend ティアがあるので jsdom が root devDependencies に入る
  const pkg = JSON.parse(fs.readFileSync(path.join(c, 'package.json'), 'utf8'));
  assert.ok(pkg.devDependencies.jsdom, 'frontend があるとき jsdom を依存に入れる');
});

test('genSkeleton: 既存リポでは biome.json の $schema を lockfile / package.json の版に合わせる (Codex 0.1.11 指摘 1)', () => {
  // package.json が範囲指定、lockfile が解決済み → lockfile の版
  const c1 = tmp();
  fs.writeFileSync(path.join(c1, 'package.json'), JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.2.0' } }));
  fs.writeFileSync(path.join(c1, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/@biomejs/biome': { version: '2.5.14' } } }));
  run('genSkeleton.js', c1, ['--adr', adrDir, '--migrate']);
  assert.ok(fs.readFileSync(path.join(c1, 'biome.json'), 'utf8').includes('/schemas/2.5.14/'), '新規 biome.json の $schema も既存の版');
  // lockfile 無し → package.json の範囲から版を取る
  const c2 = tmp();
  fs.writeFileSync(path.join(c2, 'package.json'), JSON.stringify({ devDependencies: { '@biomejs/biome': '~2.3.1' } }));
  run('genSkeleton.js', c2, ['--adr', adrDir]);
  assert.ok(fs.readFileSync(path.join(c2, 'biome.json'), 'utf8').includes('/schemas/2.3.1/'));
  // lockfile も devDependency も無く biome.json だけある → その $schema の版
  const c4 = tmp();
  fs.writeFileSync(path.join(c4, 'package.json'), JSON.stringify({ devDependencies: {} }));
  fs.writeFileSync(path.join(c4, 'biome.json'), JSON.stringify({ $schema: 'https://biomejs.dev/schemas/2.4.0/schema.json' }));
  run('genSkeleton.js', c4, ['--adr', adrDir]);
  assert.equal(require(path.join(SKILL, '../d2-common/profiles/typescript/skeleton.js')).existingBiomeVersion(c4), '2.4.0');
  // 既存 biome.json の $schema が lockfile の版と違う → --migrate で $schema だけ揃える。migrate なしは警告のみ
  const c5 = tmp();
  fs.writeFileSync(path.join(c5, 'package.json'), JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.2.0' } }));
  fs.writeFileSync(path.join(c5, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/@biomejs/biome': { version: '2.5.14' } } }));
  fs.writeFileSync(path.join(c5, 'biome.json'), JSON.stringify({ $schema: 'https://biomejs.dev/schemas/2.2.0/schema.json', linter: { enabled: true } }));
  const r5 = spawnSync(process.execPath, [path.join(SKILL, 'scripts/genSkeleton.js'), '--cwd', c5, '--adr', adrDir], { encoding: 'utf8' });
  assert.ok(r5.stderr.includes('warn: biome.json の $schema (2.2.0)'), r5.stderr);
  assert.ok(fs.readFileSync(path.join(c5, 'biome.json'), 'utf8').includes('2.2.0'), 'migrate なしでは既存 biome.json を触らない');
  const r5m = run('genSkeleton.js', c5, ['--adr', adrDir, '--migrate']);
  assert.ok(r5m.out.includes('biome.json: $schema を 2.2.0 → 2.5.14'), r5m.out);
  const b5 = JSON.parse(fs.readFileSync(path.join(c5, 'biome.json'), 'utf8'));
  assert.equal(b5.$schema, 'https://biomejs.dev/schemas/2.5.14/schema.json');
  assert.deepEqual(b5.linter, { enabled: true }, '$schema 以外は保持');
  // biome を使っていない既存リポ → 既定の版
  const c3 = tmp();
  fs.writeFileSync(path.join(c3, 'package.json'), JSON.stringify({ devDependencies: {} }));
  run('genSkeleton.js', c3, ['--adr', adrDir]);
  assert.match(fs.readFileSync(path.join(c3, 'biome.json'), 'utf8'), /\/schemas\/\d+\.\d+\.\d+\//);
});

test('genSkeleton --migrate: 0.1.0 生成物を移行する (Finding 5)', () => {
  const c = tmp();
  // 0.1.0 相当の既存プロジェクトを用意する (echo プレースホルダ / attempt-*/ を含む .gitignore)
  fs.mkdirSync(path.join(c, 'apps/backend-api'), { recursive: true });
  fs.writeFileSync(path.join(c, 'apps/backend-api/package.json'), JSON.stringify({
    name: '@app/backend-api', version: '0.0.0', private: true, type: 'module',
    scripts: {
      'format:check': 'echo "format:check placeholder — d2 で本物に差し替える"',
      lint: 'echo "lint placeholder"',
      typecheck: 'echo "typecheck placeholder"',
      test: 'echo "no unit tests yet"',
      'test:contract': 'echo "no contract tests yet"',
    },
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(c, '.gitignore'), ['node_modules/', 'dist/', '*.log', '', '# distillery2 実行状態', '.distillery/runs/*/reports/', '.distillery/runs/*/traces/', '.distillery/runs/*/attempt-*/', ''].join('\n'));

  const r = run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.equal(r.code, 0, r.out);

  // .gitignore: attempt-*/ と、いまは作らない traces/ を除去し、reports は残す
  const gi = fs.readFileSync(path.join(c, '.gitignore'), 'utf8');
  assert.ok(!gi.includes('attempt-'), 'attempt-*/ を除去する');
  assert.ok(gi.includes('.distillery/runs/*/reports/'), 'reports は残す');
  assert.ok(!gi.includes('traces'), '管理ブロックの traces/ の行を除去する');
  // 0.1.26: 還流の worktree と symlink の node_modules の行が足され、もう一度 migrate しても変わらない
  assert.match(gi, /^\.distillery\/worktrees\/$/m);
  assert.match(gi, /^node_modules$/m);
  run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.equal(fs.readFileSync(path.join(c, '.gitignore'), 'utf8'), gi, 'migrate は冪等');
  // 0.2.0: 0.1.26〜0.1.36 の「還流の worktree」の見出しも管理ブロックとして読み、新しい見出しに置き換える (重ならない)
  fs.writeFileSync(path.join(c, '.gitignore'), gi.replace('# distillery2 の一時の worktree と、worktree に張る node_modules の symlink', '# 還流の worktree と、worktree に張る node_modules の symlink'));
  run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.equal(fs.readFileSync(path.join(c, '.gitignore'), 'utf8'), gi, '古い見出しの .gitignore も同じ形に移る');

  // 既存の app package.json: echo プレースホルダが実コマンドへ差し替わる
  const appPkg = JSON.parse(fs.readFileSync(path.join(c, 'apps/backend-api/package.json'), 'utf8'));
  assert.equal(appPkg.scripts.test, 'vitest run');
  assert.equal(appPkg.scripts.typecheck, 'tsc --noEmit -p .');
  assert.equal(appPkg.scripts.lint, 'biome lint .');
  assert.equal(appPkg.scripts['format:check'], 'biome format .');
  for (const s of Object.values(appPkg.scripts)) assert.ok(!/^echo /.test(s), `echo が残る: ${s}`);

  // 0.1.0 に無かった config は新規作成される (これで静的ゲートが実際に動く)
  assert.ok(fs.existsSync(path.join(c, 'apps/backend-api/tsconfig.json')), 'app tsconfig を作成');
  assert.ok(fs.existsSync(path.join(c, 'apps/backend-api/vitest.config.ts')), 'app vitest.config を作成');
  assert.ok(fs.existsSync(path.join(c, 'biome.json')), 'root biome.json を作成');

  // 変更内容を報告する
  assert.ok(r.out.includes('migrate:'), r.out);
  assert.ok(r.out.includes('.gitignore') && r.out.includes('backend-api'), r.out);
});

test('genSkeleton --migrate: 0.1.12 以前の test:contract (単体と重なる) を契約専用設定へ差し替える', () => {
  const c = tmp();
  run('genSkeleton.js', c, ['--adr', adrDir]);
  const p = path.join(c, 'apps/backend-api/package.json');
  const pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
  pkg.scripts['test:contract'] = 'vitest run test/contract';
  fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + '\n');
  // 旧 vitest.config.ts (単体 + 契約) も置く。生成物と一致すれば単体専用に差し替える
  const legacy = "import { defineConfig } from 'vitest/config';\n\nexport default defineConfig({\n  test: {\n    environment: 'node',\n    include: ['src/**/*.{test,spec}.{ts,tsx}', 'test/**/*.{test,spec}.{ts,tsx}'],\n  },\n});\n";
  fs.writeFileSync(path.join(c, 'apps/backend-api/vitest.config.ts'), legacy);
  // 手編集された設定 (frontend) は触らず報告だけ
  fs.writeFileSync(path.join(c, 'apps/frontend/vitest.config.ts'), legacy.replace("'node'", "'jsdom'") + '// edited\n');
  const r = run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.ok(r.out.includes('test:contract'), r.out);
  assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).scripts['test:contract'], 'vitest run -c vitest.contract.config.ts');
  assert.ok(r.out.includes('apps/backend-api/vitest.config.ts: 単体専用'), r.out);
  assert.ok(!fs.readFileSync(path.join(c, 'apps/backend-api/vitest.config.ts'), 'utf8').includes("'test/**"), '旧設定は単体専用に差し替わる');
  assert.ok(r.out.includes('apps/frontend/vitest.config.ts: 手編集済みのため据え置き'), r.out);
  assert.ok(fs.readFileSync(path.join(c, 'apps/frontend/vitest.config.ts'), 'utf8').endsWith('// edited\n'), '手編集は保持');
});

test('genSkeleton --migrate: 旧 tsconfig (複数行配列・types 無し) / root の @types/node / biome.json の files.includes を移行する (Codex 0.1.13 ラウンド 3 指摘 1, 2)', () => {
  const c = tmp();
  run('genSkeleton.js', c, ['--adr', adrDir]);
  // 0.1.12 以前の形に戻す
  const legacyTs = JSON.stringify({ extends: '../../tsconfig.base.json', compilerOptions: { outDir: 'dist' }, include: ['src', 'test'] }, null, 2) + '\n';
  fs.writeFileSync(path.join(c, 'apps/backend-api/tsconfig.json'), legacyTs);
  fs.writeFileSync(path.join(c, 'apps/worker/tsconfig.json'), legacyTs.replace('"dist"', '"dist"\n    ,"strict": false'));  // 手編集
  const rootP = path.join(c, 'package.json');
  const root = JSON.parse(fs.readFileSync(rootP, 'utf8')); delete root.devDependencies['@types/node']; fs.writeFileSync(rootP, JSON.stringify(root, null, 2) + '\n');
  const biomeP = path.join(c, 'biome.json');
  // 0.1.14 の形 (test/contract の除外が無い) にする → 足りない項目だけ足す
  const biome = JSON.parse(fs.readFileSync(biomeP, 'utf8')); biome.files.includes = ['**', '!!packages/contracts', '!!contracts/generated', '!!docs/design/storybook-app', '!custom/**']; fs.writeFileSync(biomeP, JSON.stringify(biome, null, 2) + '\n');
  const r = run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.ok(r.out.includes('apps/backend-api/tsconfig.json: 配列を 1 行'), r.out);
  assert.ok(fs.readFileSync(path.join(c, 'apps/backend-api/tsconfig.json'), 'utf8').includes('"include": ["src", "test"]'));
  assert.ok(fs.readFileSync(path.join(c, 'apps/backend-api/tsconfig.json'), 'utf8').includes('"types": ["node"]'));
  assert.ok(r.out.includes('apps/worker/tsconfig.json: 手編集済みのため据え置き'), r.out);
  assert.ok(fs.readFileSync(path.join(c, 'apps/worker/tsconfig.json'), 'utf8').includes('"strict": false'), '手編集は保持');
  assert.ok(JSON.parse(fs.readFileSync(rootP, 'utf8')).devDependencies['@types/node'], '@types/node を足す');
  assert.ok(r.out.includes('package.json: devDependencies に @types/node'), r.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(biomeP, 'utf8')).files.includes, ['**', '!packages/contracts', '!contracts/generated', '!docs', '!custom/**', '!**/test/contract', '!scripts/check.mjs', '!.dependency-cruiser.cjs', '!.distillery'], '旧い `!!` を同じ位置で置き換え、手編集を残して足りない分を足す');
  assert.ok(r.out.includes('biome.json: files.includes の旧い除外を置き換え (!!packages/contracts → !packages/contracts, !!contracts/generated → !contracts/generated, !!docs/design/storybook-app → !docs)'), r.out);
  assert.ok(r.out.includes('biome.json: files.includes に生成物の除外を追加 (!**/test/contract, !scripts/check.mjs, !.dependency-cruiser.cjs, !.distillery)'), r.out);
  // もう一度 migrate しても変更なし (冪等)
  const r2 = run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.match(r2.out, /migrate: 1 change\(s\)/, r2.out);  // 残るのは手編集の worker tsconfig の報告だけ
  // 0.1.15〜0.1.22 の形 (末尾 /**) は同じ位置で置き換える
  const b3 = JSON.parse(fs.readFileSync(biomeP, 'utf8')); b3.files.includes = ['**', '!!packages/contracts', '!!contracts/generated', '!!docs/design/storybook-app', '!**/test/contract/**', '!custom/**']; fs.writeFileSync(biomeP, JSON.stringify(b3, null, 2) + '\n');
  const r3 = run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  assert.deepEqual(JSON.parse(fs.readFileSync(biomeP, 'utf8')).files.includes, ['**', '!packages/contracts', '!contracts/generated', '!docs', '!**/test/contract', '!custom/**', '!scripts/check.mjs', '!.dependency-cruiser.cjs', '!.distillery'], '旧い除外を置き換え、手編集は残す');
  assert.ok(r3.out.includes('!**/test/contract/** → !**/test/contract)'), r3.out);
});

test('genSkeleton --migrate: 手編集済み script は触らない (echo でなければ据え置き)', () => {
  const c = tmp();
  fs.mkdirSync(path.join(c, 'apps/backend-api'), { recursive: true });
  fs.writeFileSync(path.join(c, 'apps/backend-api/package.json'), JSON.stringify({
    name: '@app/backend-api', scripts: { test: 'vitest run --coverage', lint: 'echo "lint placeholder"' },
  }, null, 2) + '\n');
  run('genSkeleton.js', c, ['--adr', adrDir, '--migrate']);
  const appPkg = JSON.parse(fs.readFileSync(path.join(c, 'apps/backend-api/package.json'), 'utf8'));
  assert.equal(appPkg.scripts.test, 'vitest run --coverage', '手編集 script は保持');
  assert.equal(appPkg.scripts.lint, 'biome lint .', 'echo プレースホルダだけ差し替える');
});

test('genSkeleton: does not overwrite an existing package.json', () => {
  const c = tmp();
  fs.writeFileSync(path.join(c, 'package.json'), '{"name":"mine"}\n');
  const r = run('genSkeleton.js', c, ['--adr', adrDir]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(c, 'package.json'), 'utf8')).name, 'mine');
  assert.ok(r.out.includes('skip') && r.out.includes('package.json'), r.out);
});

test('genTestSupport: copies templates without overwriting', () => {
  const c = tmp();
  run('genTestSupport.js', c, []);
  assert.ok(!fs.existsSync(path.join(c, 'packages/test-support/src/tracer.ts')), '実行の記録を取る部品は置かない');
  assert.ok(fs.existsSync(path.join(c, 'packages/test-support/src/in-process-fetch.ts')));
  assert.ok(fs.existsSync(path.join(c, 'packages/test-support/src/pglite-harness.ts')));
  assert.ok(fs.existsSync(path.join(c, 'features/support/world.ts')));
  assert.ok(fs.existsSync(path.join(c, 'features/support/drivers/api.ts')));
  assert.ok(fs.existsSync(path.join(c, 'cucumber.js')));
  // 上書きしない
  fs.writeFileSync(path.join(c, 'cucumber.js'), 'CUSTOM');
  const r = run('genTestSupport.js', c, []);
  assert.equal(fs.readFileSync(path.join(c, 'cucumber.js'), 'utf8'), 'CUSTOM');
  assert.ok(r.out.includes('skipped'), r.out);
});

test('genCi: 機械チェックの一括実行 (scripts/check.mjs --mode ci) を回す 1 本の job。permissions は最小・checkout は credential を残さない・qlty は SHA ピンの install (0.3.0)', () => {
  const c = tmp();
  run('genConfig.js', c, ['--adr', adrDir, '--contracts', path.join(__dirname, 'fixtures/contracts.json'), '--out', '.distillery/config.yaml']);
  run('genCi.js', c, ['--config', '.distillery/config.yaml']);
  const ci = fs.readFileSync(path.join(c, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /^jobs:\n  check:\n    runs-on: ubuntu-latest$/m);
  assert.match(ci, /^permissions:\n  contents: read$/m);
  assert.match(ci, /actions\/checkout@v4\n\s+with:\n\s+persist-credentials: false/);
  assert.match(ci, /- run: npm ci\n\s+- uses: qltysh\/qlty-action\/install@[0-9a-f]{40} # v2\.3\.0\n\s+- run: node scripts\/check\.mjs --mode ci\n/);
  assert.match(ci, /^on:\n  push:\n    branches: \[main, 'feature\/\*\*'\]$/m);
  assert.ok(!ci.includes('pull_request'));
});

test('genCi: passWithNoTests は vitest / npm run test にだけ付け、二重に付けない (0.1.26)', () => {
  const { passWithNoTests } = require(path.join(SKILL, 'scripts/genCi.js'));
  assert.equal(passWithNoTests('npm run test -w apps/worker -- --run'), 'npm run test -w apps/worker -- --run --passWithNoTests');
  assert.equal(passWithNoTests('npm run test -w apps/worker'), 'npm run test -w apps/worker -- --passWithNoTests');
  assert.equal(passWithNoTests('npx vitest run'), 'npx vitest run --passWithNoTests');
  assert.equal(passWithNoTests('npx vitest run --passWithNoTests'), 'npx vitest run --passWithNoTests');
  assert.equal(passWithNoTests('pytest -q'), 'pytest -q');
  assert.equal(passWithNoTests('npm run test:contract -w apps/api -- --run'), 'npm run test:contract -w apps/api -- --run --passWithNoTests');
});

test('genCheck: 一括チェックの計画は config のコマンドから組む。{report} と {slug} を残さず、契約テストは提供側だけ、単体と契約は 0 件で落とさず、browser 有効のときだけブラウザ受入 (Finding 6・0.1.26 を genCi から移した)', () => {
  const { buildPlan } = require(path.join(SKILL, 'scripts/genCheck.js'));
  const config = {
    tiers: [{ id: 'api', dir: 'apps/api', provides: ['api'], commands: {
      format_check: 'npm run format:check -w apps/api', lint: 'npm run lint -w apps/api', build: 'npm run build -w apps/api',
      unit: 'npm run test -w apps/api -- --run --reporter=json --outputFile={report}',
      contract: 'npm run test:contract -w apps/api -- --run --reporter=json --outputFile={report}',
    } }, { id: 'web', dir: 'apps/web', commands: { unit: 'npm run test -w apps/web', contract: 'npm run test:contract -w apps/web' } }],
    commands: {
      arch_test: 'npx depcruise apps packages',
      uc_bdd: 'npx cucumber-js --tags "@uc:{slug}" --format json:{report}',
      acceptance_api: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and not @browser" --format json:{report}',
      acceptance_browser: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and @browser" --format json:{report}',
    },
    capabilities: { browser: true },
  };
  const plan = buildPlan(config);
  const text = JSON.stringify(plan);
  assert.ok(!text.includes('{report}') && !text.includes('{slug}'));
  assert.equal(plan.tiers[0].unit, 'npm run test -w apps/api -- --run --passWithNoTests');
  assert.equal(plan.tiers[0].contract, 'npm run test:contract -w apps/api -- --run --passWithNoTests');
  assert.equal(plan.tiers[1].contract, null, '消費側には契約テストが無い');
  assert.equal(plan.scenarios.uc_bdd, 'npx cucumber-js --tags "not @browser"');
  assert.deepEqual(plan.scenarios.acceptance, ['npx cucumber-js --tags "@acceptance and not @browser"', 'npx cucumber-js --tags "@acceptance and @browser"']);
  assert.equal(buildPlan({ ...config, capabilities: { browser: false } }).scenarios.acceptance.length, 1);
});

test('0.3.0: 既存の root package.json にも check と prepare (hook を入れる) を足す。既存の prepare は残す', () => {
  const c = tmp();
  fs.writeFileSync(path.join(c, 'package.json'), JSON.stringify({ name: 'x', scripts: { prepare: 'husky' } }));
  run('genSkeleton.js', c, ['--adr', adrDir]);
  const pkg = JSON.parse(fs.readFileSync(path.join(c, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.check, 'node scripts/check.mjs --mode ci');
  assert.equal(pkg.scripts.prepare, 'husky && (git config core.hooksPath .githooks || true)', '既存の prepare の後に置き、既存の失敗は残す');
  run('genSkeleton.js', c, ['--adr', adrDir]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(c, 'package.json'), 'utf8')).scripts.prepare, 'husky && (git config core.hooksPath .githooks || true)', '2 回回しても重ねない');
});

// ---- 画面の土台 (0.3.0) ----
function adrWithUi(ui) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-skel-adr-'));
  for (const f of fs.readdirSync(adrDir)) fs.copyFileSync(path.join(adrDir, f), path.join(d, f));
  if (ui) fs.writeFileSync(path.join(d, '0009-ui.md'), `---\nid: "0009"\ntitle: ui\nstatus: accepted\nscope: [ui]\nui:\n${ui}\n---\n\n# 決定\n`);
  return d;
}
const SPA_FILES = ['index.html', 'vite.config.ts', 'src/main.tsx', 'src/App.tsx', 'src/routes.tsx', 'src/styles.css', 'src/vite-env.d.ts'];

test('genSkeleton: ADR の ui が React の SPA・Tailwind なら frontend に画面の土台を置き、vite でビルドする', () => {
  const c = tmp();
  const adr = adrWithUi('  framework: react\n  rendering: spa\n  styling: tailwind\n  design_system: true\n  brand:\n    name: "会議室 <予約>"');
  const r = run('genSkeleton.js', c, ['--adr', adr]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /画面の土台: frontend/);
  for (const f of SPA_FILES) assert.ok(fs.existsSync(path.join(c, 'apps/frontend', f)), `missing ${f}`);
  assert.ok(!fs.existsSync(path.join(c, 'apps/frontend/src/index.ts')), '入口は main.tsx なので空のエントリは置かない');
  assert.ok(fs.existsSync(path.join(c, 'apps/backend-api/src/index.ts')), 'frontend 以外は今までどおり');
  assert.ok(!fs.existsSync(path.join(c, 'apps/backend-api/index.html')));
  const pkg = JSON.parse(fs.readFileSync(path.join(c, 'apps/frontend/package.json'), 'utf8'));
  assert.equal(pkg.scripts.build, 'tsc --noEmit -p . && vite build', 'tsc の出力と vite の dist/ をぶつけない');
  for (const d of ['vite', '@vitejs/plugin-react', 'tailwindcss', '@tailwindcss/vite']) assert.ok(pkg.devDependencies[d], `devDependency ${d}`);
  assert.match(fs.readFileSync(path.join(c, 'apps/frontend/index.html'), 'utf8'), /<title>会議室 &lt;予約&gt;<\/title>/);
  const css = fs.readFileSync(path.join(c, 'apps/frontend/src/styles.css'), 'utf8');
  assert.match(css, /^@import "tailwindcss";$/m, 'F5 では Tailwind を直接読む (画面部品の段が飛ばされても build が通る)');
  assert.doesNotMatch(css, /@source|@theme/, 'biome 2.2.5 の lint が落とす Tailwind 固有の at-rule を書かない');
  assert.match(fs.readFileSync(path.join(c, 'apps/frontend/src/routes.tsx'), 'utf8'), /export const routes: Route\[\] = \[\];/);
  // 再実行は何も変えない
  const again = run('genSkeleton.js', c, ['--adr', adr]);
  assert.match(again.out, /genSkeleton: created 0,/);
});

test('genSkeleton: ui が無ければ d2-design と同じ既定 (React の SPA・Tailwind) で土台を置く。SSR・他の styling は置かない', () => {
  const plain = tmp();
  run('genSkeleton.js', plain, ['--adr', adrWithUi(null)]);
  assert.match(fs.readFileSync(path.join(plain, 'apps/frontend/src/styles.css'), 'utf8'), /^@import "tailwindcss";$/m);
  assert.match(fs.readFileSync(path.join(plain, 'apps/frontend/index.html'), 'utf8'), /<title>frontend<\/title>/, 'ブランド名が無ければティアの名前');
  for (const [ui, why] of [['  framework: react\n  rendering: ssr\n  styling: tailwind', /React の SPA・Tailwind だけ \(ADR: react \/ ssr \/ tailwind\)。最初の画面の機能が ADR に従って作る/], ['  styling: css-modules', /\(ADR: react \/ spa \/ css-modules\)/]]) {
    const c = tmp();
    const r = run('genSkeleton.js', c, ['--adr', adrWithUi(ui)]);
    assert.match(r.out, why);
    for (const f of SPA_FILES) assert.ok(!fs.existsSync(path.join(c, 'apps/frontend', f)), `作らない: ${f}`);
    assert.ok(fs.existsSync(path.join(c, 'apps/frontend/src/index.ts')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(c, 'apps/frontend/package.json'), 'utf8')).scripts.build, 'tsc -p .');
  }
});

test('genSkeleton: 既にある frontend の package.json には足りない依存とスクリプトだけ足す (手で変えた build は触らない)', () => {
  const adr = adrWithUi('  framework: react\n  rendering: spa\n  styling: tailwind');
  const c = tmp();
  const p = path.join(c, 'apps/frontend/package.json');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ name: '@app/frontend', scripts: { build: 'tsc -p .' }, dependencies: { vite: '^8.0.0' } }));
  run('genSkeleton.js', c, ['--adr', adr]);
  let pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(pkg.scripts.build, 'tsc --noEmit -p . && vite build', '既定の build は置き換える');
  assert.equal(pkg.scripts.dev, 'vite');
  assert.equal(pkg.dependencies.vite, '^8.0.0');
  assert.ok(!pkg.devDependencies.vite, 'どこかの区分に既にあれば足さない');
  assert.ok(pkg.devDependencies['@tailwindcss/vite']);
  fs.writeFileSync(p, JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, build: 'my-build' } }));
  run('genSkeleton.js', c, ['--adr', adr]);
  pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(pkg.scripts.build, 'my-build');
});

test('collectUi: scope に ui を含む ADR を優先する (d2-design と同じ)', () => {
  const { collectUi } = require(path.join(SKILL, 'scripts/adr.js'));
  const sys = { status: 'accepted', scope: ['system'], ui: { framework: 'vue' } };
  const ui = { status: 'accepted', scope: ['ui'], ui: { framework: 'react' } };
  assert.equal(collectUi([sys, ui]).framework, 'react');
  assert.equal(collectUi([sys]).framework, 'vue', 'scope ui が無ければ ui を持つ最初の 1 本');
  assert.equal(collectUi([{ ...ui, status: 'proposed' }]), null);
});

test('genSkeleton: 既にある root の package.json に React が無ければ、画面のティアに足す。新しいリポでは root が持つので足さない', () => {
  const adr = adrWithUi('  framework: react');
  const fresh = tmp();
  run('genSkeleton.js', fresh, ['--adr', adr]);
  const fe = JSON.parse(fs.readFileSync(path.join(fresh, 'apps/frontend/package.json'), 'utf8'));
  assert.equal(fe.dependencies, undefined, 'root が react を持つ');
  assert.ok(JSON.parse(fs.readFileSync(path.join(fresh, 'package.json'), 'utf8')).devDependencies.react);
  const c = tmp();
  fs.writeFileSync(path.join(c, 'package.json'), JSON.stringify({ name: 'x', private: true, workspaces: ['apps/*', 'packages/*'], devDependencies: { 'react-dom': '^19.0.0' } }));
  run('genSkeleton.js', c, ['--adr', adr]);
  const pkg = JSON.parse(fs.readFileSync(path.join(c, 'apps/frontend/package.json'), 'utf8'));
  assert.equal(pkg.dependencies.react, '^19.2.0');
  assert.ok(!pkg.dependencies['react-dom'], 'root にあるものは足さない');
  assert.equal(pkg.devDependencies['@types/react'], '^19.2.0');
  assert.equal(pkg.devDependencies['@types/react-dom'], '^19.2.0');
});

