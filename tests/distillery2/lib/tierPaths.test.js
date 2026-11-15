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

test('0.5.0 生成物の表: ティアのフォルダが直下でも、契約テストと移行ファイルを生成物と見分ける。設定なしの表は 0.4.0 までと同じ', () => {
  const table = generatorsFor(ROOT_TIERS);
  assert.ok(isOutput('ops/migrations/0001_schema.sql', table));
  assert.ok(isOutput('facade/test/contract/validate-config.test.mjs', table));
  assert.ok(!isOutput('facade/test/domain/job_map.bats', table));
  assert.ok(!isOutput('apps/backend-api/test/contract/x.test.ts', table), '設定に無いフォルダは生成物にしない');
  assert.ok(isOutput('apps/backend-api/test/contract/x.test.ts', GENERATORS));
  assert.ok(isOutput('apps/backend-api/migrations/0001_schema.sql', GENERATORS));
  assert.ok(isOutput('contracts/generated/openapi.bundle.yaml', table));
});

test('0.5.0 写し直し: パスの段の判定が、直下のティアでも同じ', () => {
  assert.equal(stageOfPath('ops/migrations/0002_add.sql', ROOT_TIERS), 'contract');
  assert.equal(stageOfPath('facade/test/contract/a.test.mjs', ROOT_TIERS), 'contract');
  assert.equal(stageOfPath('facade/src/domain/x.sh', ROOT_TIERS), 'tier');
  assert.equal(stageOfPath('apps/backend-api/migrations/0002.sql'), 'contract', '設定なしは apps/ の下');
  assert.equal(stageOfPath('features/uc/a.feature', ROOT_TIERS), 'scenario');
});

test('0.5.0 契約の変更の分類: 直下のティアの契約テストを、機能ごとに分類する', () => {
  const { classify } = require(classifyPath);
  const ucIndex = { ucs: [{ slug: 'define-slot-job-maps', operations: ['validate-config'] }, { slug: 'other', operations: ['housekeep'] }] };
  const r = classify({ slug: 'define-slot-job-maps', ucIndex, tiers: ROOT_TIERS, files: ['facade/test/contract/validate-config.test.mjs', 'ops/test/contract/housekeep.test.mjs', 'ops/migrations/0001_schema.sql', 'facade/src/domain/x.sh'] });
  assert.deepEqual(r.own.map((o) => o.file), ['facade/test/contract/validate-config.test.mjs']);
  assert.deepEqual(r.other_uc.map((o) => o.file), ['ops/test/contract/housekeep.test.mjs']);
  assert.deepEqual(r.shared, ['ops/migrations/0001_schema.sql']);
  assert.equal(r.ignored, 1);
});
