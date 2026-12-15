'use strict';
// 足場の段 (scaffold) の受理の検査: 既にあるファイルのうち、変えてよいもの (単体テスト・step 定義・契約の生成物) 以外が変わっていないこと。
// 単体テストのファイル名とティアのフォルダは言語と決定の記録で変わるので、拡張子を手順書に直書きせず、このスクリプトで判定する (0.5.0)。
// テストのファイルの glob は、実行設定の tiers[].unit_tests / contract_tests (決定の記録の checks.tiers.<id> の files) だけを見る。言語ごとの既定は無い
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const script = path.join(SCRIPTS, 'checkScaffoldChanges.js');
const { check, unitTestGlobs, configErrors } = require(script);

const TS_UNIT = ['src/**/*.test.ts', 'src/**/*.test.tsx'];
const BASH_UNIT = ['test/**/*.bats', 'test/**/*.bash'];
const CONTRACT = ['test/contract/**'];
const TS = { tiers: [
  { id: 'backend-api', dir: 'apps/backend-api', lang: 'typescript', commands: { unit: 'x', contract: 'x' }, unit_tests: TS_UNIT, contract_tests: CONTRACT },
  { id: 'frontend', dir: 'apps/frontend', lang: 'typescript', commands: { unit: 'x' }, unit_tests: TS_UNIT },
] };
const BASH = { tiers: [
  { id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash', commands: { unit: 'bats', contract: 'node --test' }, unit_tests: BASH_UNIT, contract_tests: CONTRACT },
  { id: 'ops', dir: 'ops', kind: 'cli', lang: 'sh', commands: { unit: 'bats' }, unit_tests: BASH_UNIT },
], testing: { steps: 'javascript' } };

test('0.5.0 checkScaffoldChanges: 単体テスト (実行設定の unit_tests の glob。ここでは src の下の *.test.ts / *.test.tsx) と契約テストだけ変えてよい', () => {
  const ok = ['apps/backend-api/src/usecase/register-loan.test.ts', 'apps/frontend/src/screens/Loan.test.tsx', 'apps/backend-api/test/contract/api.createLoan.test.ts', 'features/step_definitions/register-loan.steps.ts', 'docs/README.md'];
  assert.deepEqual(check(ok, TS).violations, []);
  const r = check([...ok, 'apps/backend-api/src/usecase/register-loan.ts', 'apps/backend-api/src/test-app.ts', 'apps/frontend/package.json', 'apps/backend-api/test/helper.test.ts'], TS);
  assert.deepEqual(r.violations, ['apps/backend-api/src/test-app.ts', 'apps/backend-api/src/usecase/register-loan.ts', 'apps/backend-api/test/helper.test.ts', 'apps/frontend/package.json']);
  assert.equal(r.checked, 7, 'ティアのフォルダの外 (features・docs) は数えない');
});

test('0.5.0 checkScaffoldChanges: リポ直下のティアで、glob が test の下の *.bats と *.bash なら、それを変えてよい。src の下の *.sh は変えられない', () => {
  const ok = ['facade/test/usecase/check.bats', 'facade/test/test_helper.bash', 'ops/test/domain/slot.bats', 'facade/test/contract/cli.check.test.mjs', 'features/step_definitions/check.steps.js', 'features/support/world.js'];
  assert.deepEqual(check(ok, BASH).violations, []);
  assert.deepEqual(check([...ok, 'facade/src/usecase/check.sh', 'facade/bin/relay-gate', 'ops/src/domain/slot.test.ts'], BASH).violations, ['facade/bin/relay-gate', 'facade/src/usecase/check.sh', 'ops/src/domain/slot.test.ts']);
});

test('0.5.0 checkScaffoldChanges: テストのファイルの glob は実行設定の tiers[].unit_tests だけを見る (ティアの言語から決めない)。回すのに glob が無ければ誤り。回さないティアは無くてよい', () => {
  const go = (extra) => ({ tiers: [{ id: 'svc', dir: 'services/svc', lang: 'go', commands: { unit: 'go test ./services/svc/...' }, ...extra }] });
  const withGlobs = go({ unit_tests: ['**/*_test.go'] });
  assert.deepEqual(unitTestGlobs(withGlobs), { globs: { svc: ['**/*_test.go'] }, missing: [] });
  assert.deepEqual(check(['services/svc/internal/loan/loan_test.go', 'services/svc/loan_test.go'], withGlobs).violations, []);
  assert.deepEqual(check(['services/svc/internal/loan/loan.go'], withGlobs).violations, ['services/svc/internal/loan/loan.go']);
  assert.deepEqual(unitTestGlobs(go({})).missing, ['svc']);
  assert.match(check([], go({})).errors.join('\n'), /単体テストのファイルの glob が決まっていないティア: svc \(機械チェックの ADR の checks\.tiers\.<id>\.test に files: \["<ティアのフォルダからの glob>"\] を書き、実行設定を作り直す\)/);
  assert.deepEqual(check([], { tiers: [{ id: 'svc', dir: 'services/svc', lang: 'go', commands: {} }] }).errors, []);
  // 言語が typescript や bash でも、glob を書いていなければ誤り (既定の glob で補わない)
  for (const lang of ['typescript', 'bash']) {
    const r = check(['apps/x/src/a.ts'], { tiers: [{ id: 'x', dir: 'apps/x', lang, commands: { unit: 'x' } }] });
    assert.match(r.errors.join('\n'), /単体テストのファイルの glob が決まっていないティア: x/, lang);
    assert.deepEqual(r.violations, [], '誤りのときは検査しない');
  }
  // 契約テストを回すティアも同じ
  assert.match(configErrors({ tiers: [{ id: 'x', dir: 'x', commands: { unit: 'u', contract: 'c' }, unit_tests: ['t/**'] }] }).join('\n'), /契約テストのファイルの glob が決まっていないティア: x \(機械チェックの ADR の checks\.tiers\.<id>\.contract に files/);
  // 設定の glob がそのまま効く
  const custom = { tiers: [{ ...BASH.tiers[0], unit_tests: ['spec/**/*.bats'] }] };
  assert.deepEqual(check(['facade/spec/a.bats', 'facade/test/a.bats'], custom).violations, ['facade/test/a.bats']);
});

test('0.5.0 checkScaffoldChanges: step 定義をティアのフォルダの下に置く構成では、その置き場も変えてよい。設定が無い・ティアが無いときは誤り (言語を決め打ちしない)', () => {
  const inTier = { ...BASH, testing: { ...BASH.testing, scenarios: { steps: 'facade/features/steps/<slug>.steps.js', support: ['facade/features/support/**'] } } };
  assert.deepEqual(check(['facade/features/steps/check.steps.js', 'facade/features/support/world.js'], inTier).violations, []);
  assert.deepEqual(check(['facade/features/steps/check.steps.js'], BASH).violations, ['facade/features/steps/check.steps.js']);
  for (const cfg of [null, {}, { tiers: [] }]) {
    const r = check(['apps/x/src/a.test.ts', 'apps/x/src/a.ts'], cfg);
    assert.match(r.errors.join('\n'), /実行設定 \(\.distillery\/config\.yaml\) にティアが無い/);
    assert.deepEqual(r.violations, []);
  }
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
  const { root, git, write } = repo('tiers:\n  - id: facade\n    dir: facade\n    kind: cli\n    lang: bash\n    commands:\n      unit: bats -r facade/test\n    unit_tests:\n      - "test/**/*.bats"\n');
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
  assert.match(ng.stderr, /足場の段で変えてよいファイル \(単体テスト・step 定義・契約テスト\) 以外が 2 件変わっている/);
  // 一覧を渡す (標準入力とファイル)
  assert.equal(run(root, ['--files-from', '-'], 'facade/test/usecase/check.bats\n').status, 0);
  write('.distillery/logs/changed.txt', 'facade/src/usecase/check.sh\n');
  const fromFile = run(root, ['--files-from', '.distillery/logs/changed.txt']);
  assert.equal(fromFile.status, 1);
  assert.equal(fromFile.stdout.trim(), 'facade/src/usecase/check.sh');
});

test('0.5.0 checkScaffoldChanges (CLI): 既存のファイルの名前の付け替え (git mv) は、元のファイルの削除として数える (付け替えで検査をすり抜けない)', () => {
  const { root, git, write } = repo('tiers:\n  - id: facade\n    dir: facade\n    kind: cli\n    lang: bash\n    commands:\n      unit: bats -r facade/test\n    unit_tests:\n      - "test/**/*.bats"\n');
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
  // 実行設定が無い・ティアが無いリポも exit 2
  const none = repo(null);
  const n = run(none.root, ['--files-from', '-'], 'apps/x/src/a.ts\n');
  assert.equal(n.status, 2, n.stdout + n.stderr);
  assert.match(n.stderr, /実行設定 \(\.distillery\/config\.yaml\) にティアが無い/);
});

test('0.5.0 checkScaffoldChanges --globs: ティアごとのフォルダと単体テスト・契約テストの glob を 1 行ずつ、最後に移行ファイルの glob を出す (派遣文の置き換えの値)。設定にティアが無ければ exit 2', () => {
  const { root } = repo('tiers:\n  - id: backend-api\n    lang: typescript\n    unit_tests:\n      - "src/**/*.test.ts"\n      - "src/**/*.test.tsx"\n  - id: facade\n    dir: facade\n    kind: cli\n    lang: bash\n  - id: svc\n    dir: services/svc\n    lang: go\n    unit_tests:\n      - "**/*_test.go"\n    commands:\n      unit: go test\n  - id: docs-only\n    dir: tools/docs\n    lang: go\n    commands: {}\n');
  const r = run(root, ['--globs']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    'backend-api: <tier-dir> = apps/backend-api、<unit-tests> = src/**/*.test.ts, src/**/*.test.tsx、<contract-tests> = (契約テストなし)',
    'facade: <tier-dir> = facade、<unit-tests> = (単体テストなし)、<contract-tests> = (契約テストなし)',
    'svc: <tier-dir> = services/svc、<unit-tests> = **/*_test.go、<contract-tests> = (契約テストなし)',
    'docs-only: <tier-dir> = tools/docs、<unit-tests> = (単体テストなし)、<contract-tests> = (契約テストなし)',
    '<migrations> = (移行ファイルなし)',
  ]);
  // 契約テストと移行ファイルの glob は、実行設定に書いた値をそのまま出す
  const full = repo('tiers:\n  - id: api\n    dir: service/api\n    unit_tests:\n      - "**/*_test.go"\n    contract_tests:\n      - "tests/contracts/**"\ntest_db:\n  migrations:\n    - "service/api/db/migrations/**"\n');
  assert.deepEqual(run(full.root, ['--globs']).stdout.trim().split('\n'), [
    'api: <tier-dir> = service/api、<unit-tests> = **/*_test.go、<contract-tests> = tests/contracts/**',
    '<migrations> = service/api/db/migrations/**',
  ]);
  const none = repo(null);
  assert.equal(run(none.root, ['--globs']).status, 2);
  const missing = repo('tiers:\n  - id: svc\n    dir: services/svc\n    lang: go\n    commands:\n      unit: go test\n');
  const m = run(missing.root, ['--globs']);
  assert.equal(m.status, 2);
  assert.match(m.stderr, /単体テストのファイルの glob が決まっていないティア: svc/);
});

// ---- 0.5.0: 契約テストは担当が書くファイル。移行ファイルは足すだけ ----

const { contractTestGlobs, migrationGlobs, checkMigrations } = require(script);

test('0.5.0 checkScaffoldChanges: 契約テストの置き場は実行設定の tiers[].contract_tests (決定の記録の checks.tiers.<id>.contract の files) だけ。決まった置き場 (test/contract/) では補わない', () => {
  const cfg = { tiers: [
    { id: 'tool', dir: 'tool', commands: { unit: 'bats' }, unit_tests: ['test/unit/**/*.bats'], contract_tests: ['spec/contract/**/*.test.mjs'] },
    { id: 'api', dir: 'services/api', commands: { unit: 'go test' }, unit_tests: ['**/*_test.go'] },
  ] };
  assert.deepEqual(contractTestGlobs(cfg), { globs: { tool: ['spec/contract/**/*.test.mjs'], api: [] }, missing: [] });
  assert.deepEqual(contractTestGlobs(null), { globs: {}, missing: [] });
  const r = check(['tool/spec/contract/stock-receive.test.mjs', 'tool/test/contract/old-place.test.mjs', 'services/api/test/contract/createLoan.test.mjs', 'tool/test/unit/quantity.bats'], cfg);
  assert.deepEqual(r.violations, ['services/api/test/contract/createLoan.test.mjs', 'tool/test/contract/old-place.test.mjs'], '決定の記録に書いた置き場だけが契約テスト');
});

test('0.5.0 checkScaffoldChanges: 移行ファイルは、足場の段で変えてよいファイルに入らない (0.4.0 までは生成物として作り直しを認めていた)', () => {
  const r = check(['apps/backend-api/migrations/0001_schema.sql', 'facade/migrations/0001_create_stock_movements.sql'], { tiers: [...TS.tiers, ...BASH.tiers] });
  assert.deepEqual(r.violations, ['apps/backend-api/migrations/0001_schema.sql', 'facade/migrations/0001_create_stock_movements.sql']);
});

test('0.5.0 checkScaffoldChanges --migrations: 土台の commit にあった移行ファイルを変えた・消した・名前を変えたら exit 1。足すだけなら通る。同じ機能の中で足したファイルの直しは数えない', () => {
  const { root, git, write } = repo('tiers:\n  - id: tool\n    dir: tool\n    kind: cli\n    lang: bash\n    commands:\n      unit: bats\n    unit_tests:\n      - test/unit/**/*.bats\ntest_db:\n  prepare: "true"\n  migrate: "true"\n  env:\n    DATABASE_URL: x\n  migrations:\n    - tool/migrations/**\n');
  assert.deepEqual(migrationGlobs({ test_db: { migrations: ['./tool/migrations/**'] } }), ['tool/migrations/**']);
  assert.deepEqual(migrationGlobs({}), []);
  write('tool/migrations/0001_create_stock_movements.sql', 'create table stock_movements (id uuid primary key);\n');
  write('tool/migrations/0002_add_note.sql', 'alter table stock_movements add column note text;\n');
  write('tool/src/domain/quantity.sh', 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'main');
  const base = git('rev-parse', 'HEAD').trim();
  const migrations = (extra = []) => run(root, ['--migrations', '--base', base, ...extra]);
  // 足すだけ (commit 済みと、未 commit の新しいファイル) と、移行ファイルでないファイルの変更は通る
  write('tool/migrations/0003_add_index.sql', 'create index on stock_movements (id);\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feature: add migration');
  write('tool/migrations/0003_add_index.sql', 'create index stock_movements_id on stock_movements (id);\n');
  write('tool/migrations/0004_more.sql', 'select 1;\n');
  write('tool/src/domain/quantity.sh', 'changed\n');
  const ok = migrations();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^ok: 既にある移行ファイル \(tool\/migrations\/\*\*\) は変わっていない/);
  // 既にある移行ファイルの書き換え (commit 済み) と、名前の付け替え (未 commit)
  write('tool/migrations/0001_create_stock_movements.sql', 'create table stock_movements (id uuid primary key, qty integer);\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feature: rewrite');
  git('mv', 'tool/migrations/0002_add_note.sql', 'tool/migrations/0002_add_memo.sql');
  const ng = migrations();
  assert.equal(ng.status, 1, ng.stdout + ng.stderr);
  assert.deepEqual(ng.stdout.trim().split('\n'), ['tool/migrations/0001_create_stock_movements.sql', 'tool/migrations/0002_add_note.sql']);
  assert.match(ng.stderr, /既にある移行ファイルが 2 件、変わったか消えている。移行は足すだけにする/);
  // 一覧を渡す形と、--base の忘れ
  assert.equal(run(root, ['--migrations', '--files-from', '-'], 'tool/src/domain/quantity.sh\n').status, 0);
  assert.equal(run(root, ['--migrations', '--files-from', '-'], 'tool/migrations/0001_create_stock_movements.sql\n').status, 1);
  assert.equal(run(root, ['--migrations']).status, 2);
  assert.deepEqual(checkMigrations(['tool/migrations/0001_a.sql', 'tool/src/a.sh'], { test_db: { migrations: ['tool/migrations/**'] } }).violations, ['tool/migrations/0001_a.sql']);
  // テスト用の DB を使わない構成 (移行ファイルの glob が無い) は、確かめるものが無い
  const none = repo('tiers:\n  - id: tool\n    dir: tool\n    commands:\n      unit: bats\n    unit_tests:\n      - test/**/*.bats\n');
  none.write('a.txt');
  none.git('add', '-A');
  none.git('commit', '-q', '-m', 'main');
  const r = run(none.root, ['--migrations', '--base', 'HEAD']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /移行ファイルの glob が実行設定に無い/);
});

test('--ui: 機能の差分のうち共通の画面部品の置き場の下は、追加だけ。既にあるファイル (取り込んだ部品・取り込みの一覧・入口) を変えた・消した・名前を変えたら exit 1', () => {
  const { root, git, write } = repo('tiers:\n  - id: frontend\n    dir: apps/frontend\n    kind: frontend\n    commands:\n      unit: vitest\n    unit_tests:\n      - src/**/*.test.tsx\n');
  write('packages/ui/.imported.yaml', 'files:\n  - path: components/Button.tsx\n');
  write('packages/ui/package.json', '{"name":"@repo/ui"}\n');
  write('packages/ui/index.ts', "export * from './components/Button';\n");
  write('packages/ui/components/Button.tsx', 'export const Button = () => null;\n');
  write('apps/frontend/src/App.tsx', 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'main');
  const base = git('rev-parse', 'HEAD').trim();
  const ui = (extra = []) => run(root, ['--ui', '--base', base, ...extra]);
  // 足すだけ (commit 済みと未 commit) と、置き場の外の変更は通る。同じ機能の中で足したファイルの直しも数えない
  write('packages/ui/components/DateRange.tsx', 'export const DateRange = () => null;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feature: add component');
  write('packages/ui/components/DateRange.tsx', 'export const DateRange = () => 1;\n');
  write('packages/ui/stories/DateRange.stories.tsx', 'export default {};\n');
  write('apps/frontend/src/App.tsx', 'changed\n');
  const ok = ui();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^ok: 共通の画面部品の置き場 \(packages\/ui\) の既にあるファイルは変わっていない/);
  // 既にある部品の書き換え (commit 済み)・入口への追記 (未 commit)・名前の付け替え
  write('packages/ui/components/Button.tsx', 'export const Button = () => 2;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feature: change existing');
  write('packages/ui/index.ts', "export * from './components/Button';\nexport * from './components/DateRange';\n");
  git('mv', 'packages/ui/package.json', 'packages/ui/package.old.json');
  const ng = ui();
  assert.equal(ng.status, 1, ng.stdout + ng.stderr);
  assert.deepEqual(ng.stdout.trim().split('\n'), ['packages/ui/components/Button.tsx', 'packages/ui/index.ts', 'packages/ui/package.json']);
  assert.match(ng.stderr, /共通の画面部品の置き場の既にあるファイルが 3 件、変わったか消えている。機能の中では、新しいファイルを足すだけにする/);
  assert.equal(run(root, ['--ui']).status, 2, '--base が要る');
  // 画面部品を持たないリポは、確かめるものが無い
  const none = repo('tiers:\n  - id: tool\n    dir: tool\n    commands:\n      unit: bats\n    unit_tests:\n      - test/**/*.bats\n');
  none.write('a.txt');
  none.git('add', '-A');
  none.git('commit', '-q', '-m', 'main');
  const r = run(none.root, ['--ui', '--base', 'HEAD']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /共通の画面部品の置き場が無い/);
});

test('--ui: 既にあるファイルを symlink に替える (種類の変更) のも、足したファイルが symlink なのも違反 (commit 済みでも、未追跡でも)', () => {
  const { root, git, write } = repo('tiers:\n  - id: frontend\n    dir: apps/frontend\n    kind: frontend\n    commands:\n      unit: vitest\n    unit_tests:\n      - src/**/*.test.tsx\n');
  write('packages/ui/.imported.yaml', 'files:\n  - path: components/Button.tsx\n');
  write('packages/ui/components/Button.tsx', 'export const Button = () => null;\n');
  write('secret.env', 'TOKEN=abc\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'main');
  const base = git('rev-parse', 'HEAD').trim();
  // 取り込んだ部品を symlink に替える
  fs.rmSync(path.join(root, 'packages/ui/components/Button.tsx'));
  fs.symlinkSync('../../../secret.env', path.join(root, 'packages/ui/components/Button.tsx'));
  const t = run(root, ['--ui', '--base', base]);
  assert.equal(t.status, 1, t.stdout + t.stderr);
  assert.deepEqual(t.stdout.trim().split('\n'), ['packages/ui/components/Button.tsx']);
  git('checkout', '--', 'packages/ui/components/Button.tsx');
  // 足したファイルが symlink (未追跡 → commit 済み)
  fs.symlinkSync('../../../secret.env', path.join(root, 'packages/ui/components/Leak.tsx'));
  write('packages/ui/components/Ok.tsx', 'export const Ok = 1;\n');
  const u = run(root, ['--ui', '--base', base]);
  assert.equal(u.status, 1, u.stdout + u.stderr);
  assert.deepEqual(u.stdout.trim().split('\n'), ['packages/ui/components/Leak.tsx']);
  assert.match(u.stderr, /symlink/);
  git('add', '-A');
  git('commit', '-q', '-m', 'feature: add link');
  assert.deepEqual(run(root, ['--ui', '--base', base]).stdout.trim().split('\n'), ['packages/ui/components/Leak.tsx']);
});

test('--migrations と足場の検査も、種類の変更 (通常のファイル → symlink) を見逃さない。足した移行ファイルが symlink なら違反', () => {
  const { root, git, write } = repo('tiers:\n  - id: tool\n    dir: tool\n    kind: cli\n    commands:\n      unit: bats\n    unit_tests:\n      - test/unit/**/*.bats\ntest_db:\n  prepare: "true"\n  migrate: "true"\n  env:\n    DATABASE_URL: x\n  migrations:\n    - tool/migrations/**\n');
  write('tool/migrations/0001_a.sql', 'select 1;\n');
  write('tool/src/main.sh', 'x\n');
  write('other.sql', 'drop table x;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'main');
  const base = git('rev-parse', 'HEAD').trim();
  fs.rmSync(path.join(root, 'tool/migrations/0001_a.sql'));
  fs.symlinkSync('../../other.sql', path.join(root, 'tool/migrations/0001_a.sql'));
  fs.rmSync(path.join(root, 'tool/src/main.sh'));
  fs.symlinkSync('../../other.sql', path.join(root, 'tool/src/main.sh'));
  const m = run(root, ['--migrations', '--base', base]);
  assert.equal(m.status, 1, m.stdout + m.stderr);
  assert.deepEqual(m.stdout.trim().split('\n'), ['tool/migrations/0001_a.sql']);
  const s = run(root, []);
  assert.equal(s.status, 1, s.stdout + s.stderr);
  assert.deepEqual(s.stdout.trim().split('\n'), ['tool/migrations/0001_a.sql', 'tool/src/main.sh']);
  git('checkout', '--', 'tool');
  fs.symlinkSync('../../other.sql', path.join(root, 'tool/migrations/0002_link.sql'));
  const a = run(root, ['--migrations', '--base', base]);
  assert.equal(a.status, 1, a.stdout + a.stderr);
  assert.deepEqual(a.stdout.trim().split('\n'), ['tool/migrations/0002_link.sql']);
});

test('--ui: 共通の画面部品の置き場を丸ごと消しても通らない (置き場が無いことを「画面部品を持たない構成」と取り違えない)', () => {
  const { root, git, write } = repo('tiers:\n  - id: frontend\n    dir: apps/frontend\n    kind: frontend\n    commands:\n      unit: vitest\n    unit_tests:\n      - src/**/*.test.tsx\n');
  write('packages/ui/.imported.yaml', 'files:\n  - path: components/Button.tsx\n');
  write('packages/ui/components/Button.tsx', 'export const Button = () => null;\n');
  write('apps/frontend/src/App.tsx', 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'main');
  const base = git('rev-parse', 'HEAD').trim();
  // 未 commit の削除
  fs.rmSync(path.join(root, 'packages/ui'), { recursive: true, force: true });
  const a = run(root, ['--ui', '--base', base]);
  assert.equal(a.status, 1, a.stdout + a.stderr);
  assert.deepEqual(a.stdout.trim().split('\n'), ['packages/ui/.imported.yaml', 'packages/ui/components/Button.tsx']);
  // commit 済みの削除
  git('add', '-A');
  git('commit', '-q', '-m', 'feature: remove ui');
  const b = run(root, ['--ui', '--base', base]);
  assert.equal(b.status, 1, b.stdout + b.stderr);
  assert.match(b.stderr, /既にあるファイルが 2 件、変わったか消えている/);
});
