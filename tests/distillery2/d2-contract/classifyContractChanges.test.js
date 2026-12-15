'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SCRIPTS } = require('./support');

const SCRIPT = path.join(SCRIPTS, 'classifyContractChanges.js');
const { classify, pathsOfPorcelain } = require(SCRIPT);

const ucIndex = {
  schema_version: 'distillery2.uc-index/v1',
  ucs: [
    { slug: 'register-loan', operations: ['registerLoan', 'getBook'], messages: [], tables: [] },
    { slug: 'register-return', operations: ['registerReturn', 'getBook'], messages: [], tables: [] },
  ],
};

// 置き場は実行設定から引く (契約テストは tiers[].contract_tests、移行ファイルは test_db.migrations)
const config = {
  tiers: [
    { id: 'backend-api', dir: 'apps/backend-api', contract_tests: ['test/contract/**'] },
    { id: 'worker', dir: 'apps/worker', contract_tests: ['test/contract/**'] },
  ],
  test_db: { migrations: ['apps/backend-api/migrations/**'] },
};
const CONFIG_YAML = [
  'tiers:',
  '  - id: backend-api',
  '    dir: apps/backend-api',
  '    contract_tests:',
  '      - "test/contract/**"',
  'test_db:',
  '  migrations:',
  '    - "apps/backend-api/migrations/**"',
  '',
].join('\n');
const putConfig = (root) => { fs.mkdirSync(path.join(root, '.distillery'), { recursive: true }); fs.writeFileSync(path.join(root, '.distillery/config.yaml'), CONFIG_YAML); };

test('契約の生成物を own / other_uc / shared に分ける', () => {
  const r = classify({
    slug: 'register-return',
    ucIndex,
    config,
    files: [
      'apps/backend-api/test/contract/registerReturn.test.ts', // 自 UC だけの operation
      'apps/backend-api/test/contract/getBook.test.ts', // 他 UC と共有する operation
      'apps/backend-api/test/contract/registerLoan.test.ts', // 他 UC だけの operation
      'apps/backend-api/test/contract/renamedOp.test.ts', // uc-index に無い operation
      'apps/worker/test/contract/messages.test.ts', // AsyncAPI の共有テスト
      'apps/backend-api/test/contract/db-schema.test.ts', // DB の共有テスト
      'apps/backend-api/migrations/0001_schema.sql', // DDL
      'packages/contracts/library-api/types.ts', // 契約から作るコード (置き場は決定の記録が決める。分類の対象にしない)
      'contracts/generated/openapi.bundle.yaml', // bundle
      'contracts/generated/slices/register-return/contract-slice.json', // 自 UC の slice
      'contracts/generated/slices/register-loan/contract-slice.json', // 他 UC の slice
      'contracts/openapi/paths/returns.yaml', // 分割ファイル (生成物でない)
      'apps/backend-api/src/usecase/registerReturn.ts', // 実装 (生成物でない)
      '',
    ],
  });
  assert.deepEqual(r.own, [
    { file: 'apps/backend-api/test/contract/registerReturn.test.ts', operation: 'registerReturn', also_used_by: [] },
    { file: 'apps/backend-api/test/contract/getBook.test.ts', operation: 'getBook', also_used_by: ['register-loan'] },
    { file: 'contracts/generated/slices/register-return/contract-slice.json', slice: 'register-return', also_used_by: [] },
  ]);
  assert.deepEqual(r.other_uc, [
    { file: 'apps/backend-api/test/contract/registerLoan.test.ts', operation: 'registerLoan', used_by: ['register-loan'] },
    { file: 'contracts/generated/slices/register-loan/contract-slice.json', slice: 'register-loan', used_by: ['register-loan'] },
  ]);
  assert.deepEqual(r.shared, [
    'apps/backend-api/test/contract/renamedOp.test.ts', // 要素の ID が名前に無い契約テストは、UC で分けられない
    'apps/worker/test/contract/messages.test.ts',
    'apps/backend-api/test/contract/db-schema.test.ts',
    'apps/backend-api/migrations/0001_schema.sql',
    'contracts/generated/openapi.bundle.yaml',
  ]);
  assert.equal(r.ignored, 3);
});

test('契約テストと移行ファイルの置き場は実行設定から引く (決定の記録が決めた置き場・ファイル名でも分類する)', () => {
  const cfg = {
    tiers: [{ id: 'api', dir: 'service/api', contract_tests: ['tests/contracts/**'] }, { id: 'cli', dir: 'cli', contract_tests: ['spec/**/*_contract_test.py'] }],
    test_db: { migrations: ['service/api/db/migrations/**'] },
  };
  const index = { ucs: [{ slug: 'create-book', operations: ['createBook'], commands: ['get-book'] }, { slug: 'list-books', operations: ['listBooks'], commands: ['get-book-list'] }] };
  const r = classify({ slug: 'create-book', ucIndex: index, config: cfg, files: [
    'service/api/tests/contracts/createBook.test.js',
    'service/api/tests/contracts/test_listBooks.py',
    'service/api/db/migrations/001.sql',
    'cli/spec/books/get-book-list_contract_test.py',
    'cli/spec/books/get-book_contract_test.py',
    'cli/spec/books/helper.py', // glob に当たらない
    'service/api/test/contract/createBook.test.js', // 設定に無い置き場
    'service/api/migrations/001.sql', // 設定に無い置き場
  ] });
  assert.deepEqual(r.own, [
    { file: 'service/api/tests/contracts/createBook.test.js', operation: 'createBook', also_used_by: [] },
    { file: 'cli/spec/books/get-book_contract_test.py', operation: 'get-book', also_used_by: [] },
  ]);
  assert.deepEqual(r.other_uc, [
    { file: 'service/api/tests/contracts/test_listBooks.py', operation: 'listBooks', used_by: ['list-books'] },
    { file: 'cli/spec/books/get-book-list_contract_test.py', operation: 'get-book-list', used_by: ['list-books'] },
  ]);
  assert.deepEqual(r.shared, ['service/api/db/migrations/001.sql']);
  assert.equal(r.ignored, 3);
});

test('実行設定に置き場が無ければ、既定の置き場で補わない (契約テストも移行ファイルも無いものとして扱う)', () => {
  const files = ['apps/backend-api/test/contract/registerReturn.test.ts', 'apps/backend-api/migrations/0001_schema.sql', 'packages/contracts/api/types.ts', 'contracts/generated/openapi.bundle.yaml'];
  for (const cfg of [null, {}, { tiers: [{ id: 'backend-api', dir: 'apps/backend-api' }] }]) {
    const r = classify({ slug: 'register-return', ucIndex, files, config: cfg });
    assert.deepEqual([r.own, r.other_uc, r.shared, r.ignored], [[], [], ['contracts/generated/openapi.bundle.yaml'], 3]);
  }
});

test('porcelain の行からパスを取る (rename は旧・新の両方、引用符を外す)', () => {
  assert.deepEqual(pathsOfPorcelain(' M apps/a/test/contract/x.test.ts'), ['apps/a/test/contract/x.test.ts']);
  assert.deepEqual(pathsOfPorcelain('?? packages/contracts/api/types.ts'), ['packages/contracts/api/types.ts']);
  assert.deepEqual(pathsOfPorcelain('R  apps/a/test/contract/registerLoan.test.ts -> apps/a/test/contract/createLoan.test.ts'),
    ['apps/a/test/contract/registerLoan.test.ts', 'apps/a/test/contract/createLoan.test.ts']);
  assert.deepEqual(pathsOfPorcelain('R  "old dir/x.test.ts" -> "contracts/generated/slices/貸出/x.json"'),
    ['old dir/x.test.ts', 'contracts/generated/slices/貸出/x.json']);
  assert.deepEqual(pathsOfPorcelain(''), []);
});

test('CLI: staged の rename は旧テストも分類に残る', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-classify-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(root, 'contracts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'contracts', 'uc-index.yaml'), 'schema_version: distillery2.uc-index/v1\nucs:\n  - slug: register-loan\n    operations: [registerLoan]\n    messages: []\n    tables: []\n  - slug: register-return\n    operations: [registerReturn]\n    messages: []\n    tables: []\n');
  const dir = path.join(root, 'apps/backend-api/test/contract');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'registerLoan.test.ts'), 'same content\n');
  putConfig(root);
  git('add', '.'); git('commit', '-q', '-m', 'init');
  git('mv', 'apps/backend-api/test/contract/registerLoan.test.ts', 'apps/backend-api/test/contract/renamedLoan.test.ts');
  const json = JSON.parse(execFileSync('node', [SCRIPT, '--uc', 'register-return', '--cwd', root, '--json'], { encoding: 'utf8' }));
  assert.deepEqual(json.other_uc.map(o => [o.operation, o.used_by]), [['registerLoan', ['register-loan']]]);
  assert.deepEqual(json.shared, ['apps/backend-api/test/contract/renamedLoan.test.ts'], '付け替えた先は、要素の ID が名前に無いので共有');
});

test('CLI: git status から分類し、他 UC に効く変更を表示する', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-classify-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  fs.mkdirSync(path.join(root, 'contracts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'contracts', 'uc-index.yaml'), [
    'schema_version: distillery2.uc-index/v1',
    'ucs:',
    '  - slug: register-loan',
    '    operations: [registerLoan, getBook]',
    '    messages: []',
    '    tables: []',
    '  - slug: register-return',
    '    operations: [registerReturn, getBook]',
    '    messages: []',
    '    tables: []',
    '',
  ].join('\n'));
  const put = (rel) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), 'x\n'); };
  put('apps/backend-api/test/contract/registerReturn.test.ts');
  put('apps/backend-api/test/contract/getBook.test.ts');
  put('apps/backend-api/test/contract/registerLoan.test.ts');
  put('apps/backend-api/migrations/0001_schema.sql');
  putConfig(root);
  const json = JSON.parse(execFileSync('node', [SCRIPT, '--uc', 'register-return', '--cwd', root, '--json'], { encoding: 'utf8' }));
  assert.deepEqual(json.own.map(o => o.operation), ['getBook', 'registerReturn']);
  assert.deepEqual(json.other_uc.map(o => o.operation), ['registerLoan']);
  assert.deepEqual(json.shared, ['apps/backend-api/migrations/0001_schema.sql']);
  assert.equal(json.ignored, 2, 'contracts/uc-index.yaml と実行設定は生成物でない');

  const text = execFileSync('node', [SCRIPT, '--uc', 'register-return', '--cwd', root], { encoding: 'utf8' });
  assert.match(text, /own=2 \(他 UC と共有 1\) other_uc=1 shared=1/);
  assert.match(text, /getBook\.test\.ts {2}\(also used by: register-loan\)/);
});

test('CLI: slug の形式違いと uc-index 不在は exit 2', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-classify-'));
  const run = (args) => { try { execFileSync('node', [SCRIPT, ...args], { stdio: 'pipe' }); return 0; } catch (e) { return e.status; } };
  assert.equal(run(['--uc', 'Bad_Slug', '--cwd', root]), 2);
  assert.equal(run(['--uc', 'register-return', '--cwd', root]), 2);
});

test('CLI --base: commit 済みの変更も数える (写し直しの後は機能の契約の変更が commit 済み。0.3.0 の実地確認)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-classify-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(root, 'contracts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'contracts', 'uc-index.yaml'), 'schema_version: distillery2.uc-index/v1\nucs:\n  - slug: register-return\n    operations: [registerReturn]\n    messages: []\n    tables: []\n');
  putConfig(root);
  git('add', '.'); git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  const dir = path.join(root, 'apps/backend-api/test/contract');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'registerReturn.test.ts'), 'x\n');
  git('add', '.'); git('commit', '-q', '-m', 'resume');
  const cli = (extra) => JSON.parse(execFileSync('node', [SCRIPT, '--uc', 'register-return', '--cwd', root, ...extra, '--json'], { encoding: 'utf8' }));
  assert.deepEqual(cli([]).own, [], 'git status だけでは commit 済みの変更が見えない');
  assert.deepEqual(cli(['--base', base]).own.map((o) => o.operation), ['registerReturn']);
});

test('DB の正本とまとめは共有に、変更された DB の切り出しは各 UC に分類する', () => {
  const shared = ['contracts/db/rdb-schema.yaml', 'contracts/db/domains/loans.yaml', 'contracts/generated/rdb-schema.bundle.yaml'];
  const own = 'contracts/generated/slices/register-loan/rdb-slice.yaml';
  const other = 'contracts/generated/slices/register-return/rdb-slice.yaml';
  const r = classify({ slug: 'register-loan', ucIndex, files: [...shared, own, other, 'contracts/db/notes.md'] });
  assert.deepEqual(r.shared, shared);
  assert.equal(r.own[0].file, own);
  assert.equal(r.other_uc[0].file, other);
  assert.equal(r.ignored, 1);
});
