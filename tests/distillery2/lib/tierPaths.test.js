'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const TP = require(path.join(SKILLS, 'd2-common/scripts/lib/tierPaths'));
const { generatorsFor, GENERATORS, isOutput } = require(path.join(SKILLS, 'd2-common/scripts/lib/generators'));
const { stageOfPath } = require(path.join(SKILLS, 'd2-common/scripts/resumeAfterUpstream'));
const classifyPath = path.join(SKILLS, 'd2-contract/scripts/classifyContractChanges.js');

const ROOT_TIERS = [{ id: 'tier-facade', dir: 'facade' }, { id: 'tier-ops', dir: 'ops' }, { id: 'api', dir: 'services/api' }, { id: 'api-admin', dir: 'services/api-admin' }];

test('0.5.0 tierPaths: パスからティアを引く。フォルダは設定の dir (直下でも、深い場所でもよい)', () => {
  assert.equal(TP.tierOfPath('facade/src/domain/x.sh', ROOT_TIERS), 'tier-facade');
  assert.equal(TP.tierOfPath('services/api-admin/src/a.ts', ROOT_TIERS), 'api-admin', '前方一致で取り違えない');
  assert.equal(TP.tierOfPath('services/api/src/a.ts', ROOT_TIERS), 'api');
  assert.equal(TP.tierOfPath('docs/adr/0001.md', ROOT_TIERS), null);
  assert.equal(TP.tierOfPath('facade-old/x.sh', ROOT_TIERS), null, 'フォルダ名の前方一致では拾わない');
  assert.equal(TP.relToTier('ops/migrations/0001_schema.sql', ROOT_TIERS), 'migrations/0001_schema.sql');
  assert.deepEqual(TP.tierTopDirs(ROOT_TIERS).sort(), ['facade', 'ops', 'services']);
  // 設定が無いとき (null) は apps/<名前>/ (0.4.0 までと同じ)
  assert.equal(TP.tierOfPath('apps/backend-api/src/a.ts', null), 'backend-api');
  assert.equal(TP.relToTier('apps/backend-api/test/contract/x.test.ts', null), 'test/contract/x.test.ts');
  assert.deepEqual(TP.tierTopDirs(null), ['apps']);
});

test('0.5.0 tierPaths: 設定のファイルからティアを読む。設定が無ければ null', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-tierpaths-'));
  assert.equal(TP.loadTiers(root), null);
  fs.mkdirSync(path.join(root, '.distillery'));
  fs.writeFileSync(path.join(root, '.distillery/config.yaml'), 'tiers:\n  - id: tier-facade\n    dir: facade/\n  - id: worker\n');
  assert.deepEqual(TP.loadTiers(root), [{ id: 'tier-facade', dir: 'facade' }, { id: 'worker', dir: 'apps/worker' }]);
});

test('0.5.0 生成物の表: ティアのフォルダの下 (契約テスト・移行ファイル) は、どの置き場でも生成物に数えない (担当が書くファイル)。契約のまとめは生成物', () => {
  for (const table of [generatorsFor(ROOT_TIERS), GENERATORS]) {
    for (const p of ['ops/migrations/0001_schema.sql', 'facade/test/contract/validate-config.test.mjs', 'facade/test/domain/job_map.bats',
      'apps/backend-api/test/contract/x.test.ts', 'apps/backend-api/migrations/0001_schema.sql', 'packages/contracts/api/client.ts']) assert.ok(!isOutput(p, table), p);
    assert.ok(isOutput('contracts/generated/openapi.bundle.yaml', table));
    assert.ok(isOutput('contracts/generated/slices/book-room/contract-slice.json', table));
  }
});

test('0.5.0 写し直し: パスの段の判定が、直下のティアでも同じ', () => {
  const { contractPathsOf } = require(path.join(SKILLS, 'd2-common/scripts/lib/contractPaths'));
  const CP = contractPathsOf({ tiers: ROOT_TIERS.map((t) => ({ ...t, contract_tests: ['test/contract/**'] })), test_db: { migrations: ['ops/migrations/**'] } });
  assert.equal(stageOfPath('ops/migrations/0002_add.sql', ROOT_TIERS, null, CP), 'contract');
  assert.equal(stageOfPath('facade/test/contract/a.test.mjs', ROOT_TIERS, null, CP), 'contract');
  assert.equal(stageOfPath('facade/src/domain/x.sh', ROOT_TIERS, null, CP), 'tier');
  assert.equal(stageOfPath('ops/migrations/0002_add.sql', ROOT_TIERS), 'tier', '置き場の判定を渡さなければ、既定の置き場で補わない');
  assert.equal(stageOfPath('features/uc/a.feature', ROOT_TIERS), 'scenario');
});

test('0.5.0 契約の変更の分類: 直下のティアの契約テストを、機能ごとに分類する', () => {
  const { classify } = require(classifyPath);
  const ucIndex = { ucs: [{ slug: 'define-slot-job-maps', operations: ['validate-config'] }, { slug: 'other', operations: ['housekeep'] }] };
  const config = { tiers: ROOT_TIERS.map((t) => ({ ...t, contract_tests: ['test/contract/**'] })), test_db: { migrations: ['ops/migrations/**'] } };
  const r = classify({ slug: 'define-slot-job-maps', ucIndex, config, files: ['facade/test/contract/validate-config.test.mjs', 'ops/test/contract/housekeep.test.mjs', 'ops/migrations/0001_schema.sql', 'facade/src/domain/x.sh'] });
  assert.deepEqual(r.own.map((o) => o.file), ['facade/test/contract/validate-config.test.mjs']);
  assert.deepEqual(r.other_uc.map((o) => o.file), ['ops/test/contract/housekeep.test.mjs']);
  assert.deepEqual(r.shared, ['ops/migrations/0001_schema.sql']);
  assert.equal(r.ignored, 1);
});
