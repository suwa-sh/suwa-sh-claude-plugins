'use strict';
// 足場の段 (scaffold) の受理の検査: 既にあるファイルのうち、変えてよいもの (単体テスト・step 定義・契約の生成物) 以外が変わっていないこと。
// 単体テストのファイル名とティアのフォルダは言語と決定の記録で変わるので、拡張子を手順書に直書きせず、このスクリプトで判定する (0.5.0)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const script = path.join(SCRIPTS, 'checkScaffoldChanges.js');
const { check, unitTestGlobs } = require(script);

const TS = { tiers: [{ id: 'backend-api', dir: 'apps/backend-api', lang: 'typescript', commands: { unit: 'x' } }, { id: 'frontend', dir: 'apps/frontend', lang: 'typescript', commands: { unit: 'x' } }] };
const BASH = { tiers: [{ id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash', commands: { unit: 'bats' } }, { id: 'ops', dir: 'ops', kind: 'cli', lang: 'sh', commands: { unit: 'bats' } }], testing: { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' } };

test('0.5.0 checkScaffoldChanges: TypeScript のティアは、単体テスト (src の下の *.test.ts / *.test.tsx) と契約テストだけ変えてよい', () => {
  const ok = ['apps/backend-api/src/usecase/register-loan.test.ts', 'apps/frontend/src/screens/Loan.test.tsx', 'apps/backend-api/test/contract/api.createLoan.test.ts', 'features/step_definitions/register-loan.steps.ts', 'docs/README.md'];
  assert.deepEqual(check(ok, TS).violations, []);
  const r = check([...ok, 'apps/backend-api/src/usecase/register-loan.ts', 'apps/backend-api/src/test-app.ts', 'apps/frontend/package.json', 'apps/backend-api/test/helper.test.ts'], TS);
  assert.deepEqual(r.violations, ['apps/backend-api/src/test-app.ts', 'apps/backend-api/src/usecase/register-loan.ts', 'apps/backend-api/test/helper.test.ts', 'apps/frontend/package.json']);
  assert.equal(r.checked, 7, 'ティアのフォルダの外 (features・docs) は数えない');
});

test('0.5.0 checkScaffoldChanges: bash のティア (リポ直下) は、test の下の *.bats と *.bash を変えてよい。src の下の *.sh は変えられない', () => {
  const ok = ['facade/test/usecase/check.bats', 'facade/test/test_helper.bash', 'ops/test/domain/slot.bats', 'facade/test/contract/cli.check.test.mjs', 'features/step_definitions/check.steps.js', 'features/support/world.js'];
  assert.deepEqual(check(ok, BASH).violations, []);
  assert.deepEqual(check([...ok, 'facade/src/usecase/check.sh', 'facade/bin/relay-gate', 'ops/src/domain/slot.test.ts'], BASH).violations, ['facade/bin/relay-gate', 'facade/src/usecase/check.sh', 'ops/src/domain/slot.test.ts']);
});

test('0.5.0 checkScaffoldChanges: 組が無い言語は実行設定の tiers[].unit_tests を使う。無ければ決まっていないティアとして返す。単体テストを回さないティアは glob が無くてよい', () => {
  const go = (extra) => ({ tiers: [{ id: 'svc', dir: 'services/svc', lang: 'go', commands: { unit: 'go test ./services/svc/...' }, ...extra }] });
  const withGlobs = go({ unit_tests: ['**/*_test.go'] });
  assert.deepEqual(unitTestGlobs(withGlobs), { globs: { svc: ['**/*_test.go'] }, missing: [] });
  assert.deepEqual(check(['services/svc/internal/loan/loan_test.go', 'services/svc/loan_test.go'], withGlobs).violations, []);
  assert.deepEqual(check(['services/svc/internal/loan/loan.go'], withGlobs).violations, ['services/svc/internal/loan/loan.go']);
  assert.deepEqual(check([], go({})).missing, ['svc']);
  assert.deepEqual(check([], { tiers: [{ id: 'svc', dir: 'services/svc', lang: 'go', commands: {} }] }).missing, []);
  // 組がある言語でも、設定の unit_tests が優先する
  const custom = { tiers: [{ ...BASH.tiers[0], unit_tests: ['spec/**/*.bats'] }] };
  assert.deepEqual(check(['facade/spec/a.bats', 'facade/test/a.bats'], custom).violations, ['facade/test/a.bats']);
});

test('0.5.0 checkScaffoldChanges: step 定義をティアのフォルダの下に置く構成では、その置き場も変えてよい。設定が無ければ apps/<名前>/ を TypeScript として見る', () => {
  const inTier = { ...BASH, testing: { ...BASH.testing, scenarios: { steps: 'facade/features/steps/<slug>.steps.js', support: ['facade/features/support/**'] } } };
  assert.deepEqual(check(['facade/features/steps/check.steps.js', 'facade/features/support/world.js'], inTier).violations, []);
  assert.deepEqual(check(['facade/features/steps/check.steps.js'], BASH).violations, ['facade/features/steps/check.steps.js']);
  assert.deepEqual(check(['apps/x/src/a.test.ts', 'apps/x/src/a.ts', 'facade/src/a.sh'], null).violations, ['apps/x/src/a.ts']);
});

function repo(configYaml) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scaffold-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  const write = (rel, body = 'x\n') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  if (configYaml) write('.distillery/config.yaml', configYaml);
  return { root, git, write };
}
const run = (root, args = [], input) => spawnSync(process.execPath, [script, '--cwd', root, ...args], { encoding: 'utf8', input });

test('0.5.0 checkScaffoldChanges (CLI): git から変更・削除された既存のファイルを取る。新しいファイル (入口のスタブ) は数えない。違反はファイルを出して exit 1', () => {
  const { root, git, write } = repo('tiers:\n  - id: facade\n    dir: facade\n    kind: cli\n    lang: bash\n    commands:\n      unit: bats -r facade/test\n');
  write('facade/src/usecase/check.sh');
  write('facade/src/usecase/old.sh');
  write('facade/test/usecase/check.bats');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  write('facade/test/usecase/check.bats', 'changed\n');
  write('facade/src/usecase/new-entry.sh');
  write('features/step_definitions/check.steps.js');
  const ok = run(root);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^ok: 変更・削除された既存のファイル 1 件 \(ティアのフォルダの下 1 件\)/);
  write('facade/src/usecase/check.sh', 'changed\n');
  fs.rmSync(path.join(root, 'facade/src/usecase/old.sh'));
  const ng = run(root);
  assert.equal(ng.status, 1, ng.stdout + ng.stderr);
  assert.deepEqual(ng.stdout.trim().split('\n'), ['facade/src/usecase/check.sh', 'facade/src/usecase/old.sh']);
  assert.match(ng.stderr, /足場の段で変えてよいファイル \(単体テスト・step 定義・契約の生成物\) 以外が 2 件変わっている/);
  // 一覧を渡す (標準入力とファイル)
  assert.equal(run(root, ['--files-from', '-'], 'facade/test/usecase/check.bats\n').status, 0);
  write('.distillery/logs/changed.txt', 'facade/src/usecase/check.sh\n');
  const fromFile = run(root, ['--files-from', '.distillery/logs/changed.txt']);
  assert.equal(fromFile.status, 1);
  assert.equal(fromFile.stdout.trim(), 'facade/src/usecase/check.sh');
});

test('0.5.0 checkScaffoldChanges (CLI): 既存のファイルの名前の付け替え (git mv) は、元のファイルの削除として数える (付け替えで検査をすり抜けない)', () => {
  const { root, git, write } = repo('tiers:\n  - id: facade\n    dir: facade\n    kind: cli\n    lang: bash\n    commands:\n      unit: bats -r facade/test\n');
  write('facade/src/usecase/check.sh', 'check_main() {\n  echo "a long enough body so that git detects the rename"\n  return 0\n}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('mv', 'facade/src/usecase/check.sh', 'facade/src/usecase/renamed.sh');
  const r = run(root);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), ['facade/src/usecase/check.sh']);
});

test('0.5.0 checkScaffoldChanges (CLI): 単体テストの glob が決まらないティアがあれば exit 2 (黙って通さない)。引数の誤りも exit 2', () => {
  const { root } = repo('tiers:\n  - id: svc\n    dir: services/svc\n    lang: go\n    commands:\n      unit: go test ./services/svc/...\n');
  const r = run(root, ['--files-from', '-'], '');
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /単体テストのファイルの glob が決まっていないティア: svc/);
  assert.equal(run(root, ['--nope']).status, 2);
  assert.equal(run(root, ['--files-from', 'no-such-file.txt']).status, 2);
});

test('0.5.0 checkScaffoldChanges --globs: ティアごとのフォルダと単体テストの glob を 1 行ずつ出す (派遣文の <tier-dir> と <unit-tests> の値)。設定にティアが無ければ exit 2', () => {
  const { root } = repo('tiers:\n  - id: backend-api\n    lang: typescript\n  - id: facade\n    dir: facade\n    kind: cli\n    lang: bash\n  - id: svc\n    dir: services/svc\n    lang: go\n    unit_tests:\n      - "**/*_test.go"\n    commands:\n      unit: go test\n  - id: docs-only\n    dir: tools/docs\n    lang: go\n    commands: {}\n');
  const r = run(root, ['--globs']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    'backend-api: <tier-dir> = apps/backend-api、<unit-tests> = src/**/*.test.ts, src/**/*.test.tsx',
    'facade: <tier-dir> = facade、<unit-tests> = test/**/*.bats, test/**/*.bash',
    'svc: <tier-dir> = services/svc、<unit-tests> = **/*_test.go',
    'docs-only: <tier-dir> = tools/docs、<unit-tests> = (単体テストなし)',
  ]);
  const none = repo(null);
  assert.equal(run(none.root, ['--globs']).status, 2);
  const missing = repo('tiers:\n  - id: svc\n    dir: services/svc\n    lang: go\n    commands:\n      unit: go test\n');
  const m = run(missing.root, ['--globs']);
  assert.equal(m.status, 2);
  assert.match(m.stderr, /単体テストのファイルの glob が決まっていないティア: svc/);
});
