'use strict';
// 0.3.0: 機械チェックの一括実行 (genCheck.js が生成する scripts/check.mjs と .githooks/commit-msg)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const GC = require(path.join(SKILLS, 'd2-foundation/scripts/genCheck'));
const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks'));
const { stringifyYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }

/**
 * 使い捨てのリポ。ティアのコマンドは「マーカーのファイルがあれば落ちる」代役 (ログに名前を追記する)。
 * fail: { '<名前>': true } で、その名前のコマンドを落とす
 */
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  const cmd = (name) => `node -e "require('fs').appendFileSync('check.log','${name}\\n'); process.exit(require('fs').existsSync('fail-${name}') ? 1 : 0)"`;
  const tier = (id) => ({ id, dir: `apps/${id}`, commands: { format_check: cmd(`format-${id}`), lint: cmd(`lint-${id}`), build: cmd(`build-${id}`), unit: cmd(`unit-${id}`), contract: cmd(`contract-${id}`), security: cmd(`security-${id}`) } });
  const config = {
    tiers: [{ ...tier('backend-api'), provides: ['api'] }, tier('frontend')],
    contracts: [{ id: 'api', provider: 'backend-api', consumers: ['frontend'] }],
    commands: { format: cmd('format-repo'), quality: cmd('lint-repo'), secrets: cmd('secrets'), arch_test: cmd('arch'), uc_bdd: cmd('uc-bdd'), acceptance_api: cmd('acceptance') },
    capabilities: { browser: false },
  };
  w(root, '.distillery/config.yaml', stringifyYaml(config));
  w(root, '.gitignore', 'check.log\nfail-*\n.distillery/logs/\n');
  w(root, 'apps/backend-api/src/a.ts', 'export const a = 1;\n');
  w(root, 'apps/frontend/src/b.ts', 'export const b = 1;\n');
  w(root, 'docs/notes.md', '# notes\n');
  const r = GC.run({ cwd: root, config: '.distillery/config.yaml' });
  assert.equal(r.code, 0);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'base');
  return root;
}
const log = (root) => (fs.existsSync(path.join(root, 'check.log')) ? fs.readFileSync(path.join(root, 'check.log'), 'utf8').trim().split('\n') : []);
const check = (root, args, env = {}) => spawnSync(process.execPath, ['scripts/check.mjs', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root, ...env } });

test('生成物: check.mjs は構文が正しく、依存なしで動く。hook が入り (core.hooksPath)、--check は最新なら 0、config が変われば 1', () => {
  const root = repo();
  assert.equal(spawnSync(process.execPath, ['--check', path.join(root, 'scripts/check.mjs')]).status, 0);
  assert.equal(g(root, 'config', 'core.hooksPath'), '.githooks');
  assert.ok(fs.statSync(path.join(root, '.githooks/commit-msg')).mode & 0o100, '実行できる');
  assert.equal(GC.run({ cwd: root, config: '.distillery/config.yaml', check: true }).code, 0);
  fs.appendFileSync(path.join(root, '.distillery/config.yaml'), '\n# x\n');
  assert.equal(GC.run({ cwd: root, config: '.distillery/config.yaml', check: true }).code, 0, 'コメントだけなら同じ');
  w(root, '.distillery/config.yaml', fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8').replace('format-repo', 'format-repo2'));
  assert.deepEqual(GC.run({ cwd: root, config: '.distillery/config.yaml', check: true }).stale, ['scripts/check.mjs']);
});

test('ci モード: 6 観点の順 (generate → format → lint → build → test → security) で全ティア・全テスト・ティアごとの security を回す。落ちたものを最後にまとめて exit 1', () => {
  const root = repo();
  w(root, 'fail-build-frontend', '');
  const r = check(root, ['--mode', 'ci']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(log(root), ['format-repo', 'format-backend-api', 'format-frontend', 'lint-repo', 'arch', 'lint-backend-api', 'lint-frontend', 'build-backend-api', 'build-frontend',
    'unit-backend-api', 'unit-frontend', 'contract-backend-api', 'uc-bdd', 'acceptance', 'secrets', 'security-backend-api', 'security-frontend']);
  assert.match(r.stdout, /FAIL \[build\] frontend/);
  assert.match(r.stdout, /\[generate\] contracts: FAIL|\[generate\] [a-z-]+: FAIL/, 'ci で distillery2 のスクリプトが無ければ generate は落ちる');
});

test('generate: distillery2 のスクリプトで生成物の鮮度を確かめる (古い README は落ち、作り直せば通る。一括チェック自身も確かめる)', () => {
  const root = repo();
  const r1 = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r1.status, 1, r1.stdout);
  assert.match(r1.stdout, /FAIL \[generate\] docs-readme/);
  assert.doesNotMatch(r1.stdout, /FAIL \[generate\] check-script/, '一括チェック自身は最新');
  assert.match(r1.stdout, /\[generate\] check-script: /);
  assert.doesNotMatch(r1.stdout, /\[generate\] contracts/, '契約が無ければ回さない');
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  const r2 = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
});

test('ci モード --only: 1 つの観点だけ回す', () => {
  const root = repo();
  const r = check(root, ['--mode', 'ci', '--only', 'build']);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(log(root), ['build-backend-api', 'build-frontend']);
});

test('hook モード: 変えたティアだけ format・lint・build・単体テスト。文書類はコミットするファイルだけ。契約・シナリオ・ティアの security は回さない', () => {
  const root = repo();
  w(root, 'apps/frontend/src/b.ts', 'export const b = 2;\n');
  g(root, 'add', 'apps/frontend/src/b.ts');
  const r = check(root, ['--mode', 'hook']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log(root), ['format-frontend', 'arch', 'lint-frontend', 'build-frontend', 'unit-frontend', 'secrets']);
  assert.match(r.stdout, /\[format\] repo: skip/);
  assert.match(r.stdout, /\[secrets\]|secrets/);
});

test('hook モード: 共有パッケージやルートの設定を変えたら全ティア。distillery2 のスクリプトが無ければ generate は「確かめられない」で通す', () => {
  const root = repo();
  w(root, 'package.json', '{}\n');
  g(root, 'add', 'package.json');
  const r = check(root, ['--mode', 'hook']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(log(root).includes('unit-backend-api') && log(root).includes('unit-frontend'));
});

test('commit-msg の hook: 人の red の commit は止め、d2-run の commit (scaffold の red を含む・main マージの squash) は通す', () => {
  const root = repo();
  w(root, 'fail-unit-backend-api', '');
  w(root, 'apps/backend-api/src/a.test.ts', 'red\n');
  g(root, 'add', 'apps/backend-api/src/a.test.ts');
  const human = spawnSync('git', ['commit', '-q', '-m', 'wip: テストを足した'], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root } });
  assert.notEqual(human.status, 0, '人の red の commit は止まる');
  assert.match(human.stdout + human.stderr, /FAIL \[test\] backend-api unit/);
  const d2 = spawnSync('git', ['commit', '-q', '-m', 'impl(book-room): scaffold'], { cwd: root, encoding: 'utf8' });
  assert.equal(d2.status, 0, d2.stderr);
  w(root, 'apps/backend-api/src/a.ts', 'export const a = 3;\n');
  g(root, 'add', '-A');
  const human2 = spawnSync('git', ['commit', '-q', '-m', 'docs: update', '-m', 'UC-Slug: book-room'], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root } });
  assert.notEqual(human2.status, 0, 'trailer の UC-Slug: だけでは通さない (人の commit)');
  const squash = spawnSync('git', ['commit', '-q', '-m', 'feat: 会議室を予約する', '-m', 'UC-Slug: book-room\nGates: static=pass'], { cwd: root, encoding: 'utf8' });
  assert.equal(squash.status, 0, squash.stderr);
  for (const s of GC.D2_SUBJECTS) assert.match(GC.renderHook(), new RegExp(`"${s.replace(/[()]/g, '\\$&')}"\\*`));
});

test('hook モード: ステージした内容と作業ツリーが違うファイル (部分ステージ) があれば止める。文書類の format はコミットするファイルだけ', () => {
  const root = repo();
  w(root, 'docs/notes.md', '# staged\n');
  g(root, 'add', 'docs/notes.md');
  w(root, 'docs/notes.md', '# worktree\n');
  const r = check(root, ['--mode', 'hook']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /ステージした内容と作業ツリーの内容が違うファイルがある[^\n]*docs\/notes\.md/);
  g(root, 'add', 'docs/notes.md');
  const cfg = fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8');
  w(root, '.distillery/config.yaml', cfg.replace(/format: [^\n]*format-repo[^\n]*/, 'format: echo FORMAT .'));
  GC.run({ cwd: root, config: '.distillery/config.yaml' });
  g(root, 'add', 'docs/notes.md');
  const r2 = check(root, ['--mode', 'hook', '--only', 'format']);
  assert.match(r2.stdout, /\[format\] repo: echo FORMAT --no-errors-on-unmatched --files-ignore-unknown=true [^\n]*'docs\/notes\.md'/);
});

test('hook モード: 独自の format のコマンドは {files} にコミットするファイルが入る。{files} が無ければ飛ばす。ci は {files} に . が入る', () => {
  const root = repo();
  const cfg = fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8');
  w(root, '.distillery/config.yaml', cfg.replace(/format: [^\n]*format-repo[^\n]*/, 'format: echo CUSTOM {files}'));
  GC.run({ cwd: root, config: '.distillery/config.yaml' });
  w(root, 'docs/notes.md', '# x\n');
  g(root, 'add', 'docs/notes.md');
  assert.match(check(root, ['--mode', 'hook', '--only', 'format']).stdout, /\[format\] repo: echo CUSTOM 'docs\/notes\.md'/);
  assert.match(check(root, ['--mode', 'ci', '--only', 'format']).stdout, /\[format\] repo: echo CUSTOM \./);
  w(root, '.distillery/config.yaml', cfg.replace(/format: [^\n]*format-repo[^\n]*/, 'format: echo CUSTOM'));
  GC.run({ cwd: root, config: '.distillery/config.yaml' });
  g(root, 'add', 'docs/notes.md');
  assert.match(check(root, ['--mode', 'hook', '--only', 'format']).stdout, /\[format\] repo: skip \(format のコマンドにファイルを渡せない/);
});

test('hook モード: 実行設定 (.distillery/config.yaml) の変更は全ティア。config が無いと generate は一括チェックの鮮度を確かめられず落ちる', () => {
  const root = repo();
  fs.appendFileSync(path.join(root, '.distillery/config.yaml'), '\n# x\n');
  g(root, 'add', '.distillery/config.yaml');
  check(root, ['--mode', 'hook', '--only', 'build']);
  assert.deepEqual(log(root), ['build-backend-api', 'build-frontend']);
  fs.rmSync(path.join(root, '.distillery/config.yaml'));
  const r = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /\[generate\] check-script: FAIL \(\.distillery\/config\.yaml が無い\)/);
});

test('commit-msg の hook: 本文の途中に UC-Slug: と Gates: の行があるだけの人の feat: commit は通さない (trailer として解析する)', () => {
  const root = repo();
  w(root, 'fail-unit-backend-api', '');
  w(root, 'apps/backend-api/src/c.ts', 'x\n');
  g(root, 'add', 'apps/backend-api/src/c.ts');
  const msg = path.join(root, '.git', 'MSG');
  fs.writeFileSync(msg, 'feat: human\n\nUC-Slug: book-room\nGates: static=pass\n\n本文の続き\n');
  const r = spawnSync('git', ['commit', '-q', '-F', msg], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root } });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
});


// ---- 0.5.0: 生成のコマンド・テスト用の DB・担当が書くファイルを生成物として比べない ----

const { parseYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));
/** 使い捨てのリポの実行設定を書き換えて、一括チェックを作り直し、commit する */
function reconfigure(root, edit) {
  const p = path.join(root, '.distillery/config.yaml');
  const cfg = parseYaml(fs.readFileSync(p, 'utf8'));
  edit(cfg);
  fs.writeFileSync(p, stringifyYaml(cfg));
  assert.equal(GC.run({ cwd: root, config: '.distillery/config.yaml' }).code, 0);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'reconfigure');
}

test('0.5.0 generate: 一括チェックが作り直して比べるのは distillery2 が作るものだけ。契約テスト・移行ファイル・契約からのコードの生成器は回さない', () => {
  const plan = GC.buildPlan({ tiers: [{ id: 'tool', dir: 'tool', commands: {} }], contracts: [{ id: 'db', type: 'rdb-schema', provider: 'tool' }], commands: {} });
  assert.deepEqual(plan.generators.map((x) => x.id), ['contracts', 'rules', 'arch-tests', 'adr-index', 'check-script', 'docs-readme']);
  const scripts = plan.generators.flatMap((x) => x.check.map((c) => path.basename(c[0])));
  assert.ok(!scripts.includes('genContractTests.js') && !scripts.includes('genRdbDdl.js'), scripts.join(', '));
  const contracts = plan.generators.find((x) => x.id === 'contracts');
  assert.deepEqual(contracts.outputs, ['^contracts\\/generated\\/'], '契約の生成物は、まとめと切り出しだけ');
  // 担当が書いた契約テストと移行ファイルを置いても、generate は落ちない (0.4.0 までは「古い生成物」として落ちた)
  const root = repo();
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  w(root, 'apps/backend-api/test/contract/createLoan.test.mjs', '// 担当が書いた契約テスト\n');
  w(root, 'apps/backend-api/migrations/0001_create_loans.sql', 'create table loans (id uuid primary key);\n');
  w(root, 'packages/contracts/api/client.ts', '// 担当が組み込んだ生成器の出力\n');
  const r = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('0.5.0 generate: 決定の記録の生成のコマンド (commands.generate) を ci で回し、作業ツリーに差分が出たら落とす。hook と --no-codegen では回さない', () => {
  const root = repo();
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  w(root, 'gen.js', "require('fs').mkdirSync('gen', { recursive: true }); require('fs').writeFileSync('gen/code.txt', 'v1\\n'); require('fs').appendFileSync('check.log', 'codegen\\n');\n");
  reconfigure(root, (cfg) => { cfg.commands.generate = 'node gen.js'; });
  // 生成物がコミットされていない → 差分が出て落ちる
  const stale = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(stale.status, 1, stale.stdout);
  assert.match(stale.stdout, /\[generate\] codegen: FAIL \(生成のコマンドで差分が出た: gen\/code\.txt\)/);
  // コミットすれば通る (回しても差分が出ない)
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'generated');
  const fresh = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /\[generate\] codegen: node gen\.js/);
  // 生成のコマンドが古い中身を直す場合も差分 (追跡済みのファイルの変更)
  w(root, 'gen/code.txt', 'old\n');
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'stale');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS }).status, 1);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'regenerated');
  // 生成のコマンドそのものが落ちれば落ちる
  w(root, 'gen.js', 'process.exit(3);\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS }).status, 1);
  g(root, 'checkout', '-q', '--', 'gen.js');
  // --no-codegen (ゲートが自分で回すとき) と hook では回さない
  fs.rmSync(path.join(root, 'check.log'), { force: true });
  const skipped = check(root, ['--mode', 'ci', '--only', 'generate', '--no-codegen'], { D2_SKILLS: SKILLS });
  assert.equal(skipped.status, 0, skipped.stdout);
  assert.ok(!log(root).includes('codegen'));
  w(root, 'docs/notes.md', '# hook\n');
  g(root, 'add', 'docs/notes.md');
  const hook = check(root, ['--mode', 'hook', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.match(hook.stdout, /\[generate\] codegen: skip \(生成のコマンドは ci とゲートで確かめる\)/);
  assert.ok(!log(root).includes('codegen'));
});

test('0.5.0 テスト用の DB: ci では、DB の契約のまとめがあれば 用意 → 移行 → 契約テストとシナリオ → 停止 の順で回し、同じ接続先の環境変数を渡す', () => {
  const root = repo();
  const probe = (name) => `node -e "require('fs').appendFileSync('check.log','${name}:'+(process.env.DATABASE_URL||'-')+'\\n'); process.exit(require('fs').existsSync('fail-${name}') ? 1 : 0)"`;
  reconfigure(root, (cfg) => {
    cfg.test_db = { prepare: probe('db-prepare'), migrate: probe('db-migrate'), stop: probe('db-stop'), env: { DATABASE_URL: 'postgresql://127.0.0.1:54329/t' }, migrations: ['apps/backend-api/migrations/**'] };
    cfg.tiers[0].commands.contract = probe('contract');
    cfg.tiers[0].commands.unit = probe('unit');
    cfg.commands.uc_bdd = probe('uc-bdd');
    cfg.commands.acceptance_api = probe('acceptance');
  });
  // DB の契約のまとめが無い (表が無い) 間は、用意と移行を回さない。接続先の変数は渡す
  check(root, ['--mode', 'ci', '--only', 'test']);
  assert.deepEqual(log(root).filter((l) => !l.startsWith('unit-')), ['unit:-', 'contract:postgresql://127.0.0.1:54329/t', 'uc-bdd:postgresql://127.0.0.1:54329/t', 'acceptance:postgresql://127.0.0.1:54329/t']);
  // まとめがあれば、用意 → 移行 → テスト → 停止
  fs.rmSync(path.join(root, 'check.log'));
  w(root, 'contracts/generated/rdb-schema.bundle.yaml', 'tables:\n  - name: loans\n');
  const r = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const url = 'postgresql://127.0.0.1:54329/t';
  assert.deepEqual(log(root).filter((l) => !l.startsWith('unit-')), ['unit:-', `db-prepare:${url}`, `db-migrate:${url}`, `contract:${url}`, `uc-bdd:${url}`, `acceptance:${url}`, `db-stop:${url}`], '単体テストには接続先を渡さない');
  // 移行が落ちたら、契約テストとシナリオは回さずに落とす (停止は回す)
  fs.rmSync(path.join(root, 'check.log'));
  w(root, 'fail-db-migrate', '');
  const bad = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL \[test\] test-db migrate/);
  assert.deepEqual(log(root).filter((l) => !l.startsWith('unit')), [`db-prepare:${url}`, `db-migrate:${url}`, `db-stop:${url}`]);
  // hook では DB を触らない
  fs.rmSync(path.join(root, 'check.log'));
  fs.rmSync(path.join(root, 'fail-db-migrate'));
  w(root, 'apps/backend-api/src/a.ts', 'export const a = 2;\n');
  g(root, 'add', 'apps/backend-api/src/a.ts');
  check(root, ['--mode', 'hook', '--only', 'test']);
  assert.deepEqual(log(root), ['unit:-']);
});

test('0.5.0 format: qlty の整形の検査は、hook では --all を外して (か {files} に) コミットするファイルを渡す。ci は全体。lint の {files} も同じ決まりで置き換える', () => {
  const root = repo();
  // qlty の代役: 受け取った引数を記録するだけ
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-bin-'));
  fs.writeFileSync(path.join(bin, 'qlty'), '#!/bin/sh\necho "qlty $*" >> check.log\n');
  fs.chmodSync(path.join(bin, 'qlty'), 0o755);
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const set = (format) => reconfigure(root, (cfg) => { cfg.commands.format = format; cfg.commands.quality = 'echo LINT {files}'; });
  const touch = (text) => { w(root, 'docs/notes.md', text); w(root, 'docs/a b.md', text); g(root, 'add', 'docs'); fs.rmSync(path.join(root, 'check.log'), { force: true }); };
  // --all 付き: hook は --all を外してファイルを渡し、ci はそのまま
  set('qlty check --all --no-fix --filter shfmt --fail-level fmt');
  touch('# 1\n');
  check(root, ['--mode', 'hook', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --no-fix --filter shfmt --fail-level fmt docs/a b.md docs/notes.md']);
  fs.rmSync(path.join(root, 'check.log'));
  check(root, ['--mode', 'ci', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --all --no-fix --filter shfmt --fail-level fmt']);
  // {files} 付き: hook はファイル、ci は全体を表す .
  set('qlty check --no-fix --filter shfmt --fail-level fmt {files}');
  touch('# 2\n');
  check(root, ['--mode', 'hook', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --no-fix --filter shfmt --fail-level fmt docs/a b.md docs/notes.md']);
  fs.rmSync(path.join(root, 'check.log'));
  check(root, ['--mode', 'ci', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --no-fix --filter shfmt --fail-level fmt .']);
  // lint の {files}
  assert.match(check(root, ['--mode', 'hook', '--only', 'lint'], env).stdout, /\[lint\] repo: echo LINT 'docs\/a b\.md' 'docs\/notes\.md'/);
  assert.match(check(root, ['--mode', 'ci', '--only', 'lint'], env).stdout, /\[lint\] repo: echo LINT \./);
});
