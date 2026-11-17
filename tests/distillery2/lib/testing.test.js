'use strict';
// テストの土台の方式 (step の言語・ドライバ・テスト用の DB) の表と既定 (0.5.0)。
// 欄はテスト方針の ADR の testing。検査は validateAdr、設定への出力は genConfig。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const T = require(path.join(SKILLS, 'd2-common/scripts/lib/testing.js'));
const { testingStackErrors, validateAdrDir } = require(path.join(SKILLS, 'd2-decide/scripts/validateAdr.js'));
const { buildConfig } = require(path.join(SKILLS, 'd2-foundation/scripts/genConfig.js'));
const { collectTesting } = require(path.join(SKILLS, 'd2-foundation/scripts/adr.js'));
const { parseYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml.js'));

const ts = (id, kind) => ({ id, dir: `apps/${id}`, kind, lang: 'typescript' });
const sh = (id, kind) => ({ id, dir: id, kind, lang: 'bash' });
const DB = [{ id: 'db', type: 'rdb-schema' }];
const API = [{ id: 'api', type: 'openapi' }];

test('既定: step の言語は、TypeScript のティアが 1 つでもあれば typescript、無ければ javascript', () => {
  assert.equal(T.defaultTesting({ tiers: [ts('api', 'backend')] }).steps, 'typescript');
  assert.equal(T.defaultTesting({ tiers: [sh('facade', 'cli'), ts('api', 'backend')] }).steps, 'typescript');
  assert.equal(T.defaultTesting({ tiers: [{ id: 'web', dir: 'web', kind: 'frontend', lang: 'tsx' }, sh('ops', 'cli')] }).steps, 'typescript', '言語の別の書き方も TypeScript の組');
  assert.equal(T.defaultTesting({ tiers: [sh('facade', 'cli')] }).steps, 'javascript');
  assert.equal(T.defaultTesting({ tiers: [{ id: 'svc', dir: 'svc', kind: 'backend', lang: 'go' }] }).steps, 'javascript', '同梱の組が無い言語');
  assert.equal(T.defaultTesting({ tiers: [] }).steps, 'typescript', 'ティアが分からないときは 0.4.0 までと同じ');
});

test('既定: ドライバは、backend があれば http、cli があれば command、capabilities.browser が true なら browser。どれにも当たらなければ http', () => {
  const d = (tiers, browser = false) => T.defaultTesting({ tiers, browser }).drivers;
  assert.deepEqual(d([ts('api', 'backend'), ts('web', 'frontend')]), ['http']);
  assert.deepEqual(d([sh('facade', 'cli'), sh('ops', 'cli')]), ['command']);
  assert.deepEqual(d([ts('api', 'backend'), sh('ops', 'cli')]), ['http', 'command']);
  assert.deepEqual(d([ts('api', 'backend')], true), ['http', 'browser']);
  assert.deepEqual(d([ts('job', 'worker')]), ['http'], '0.4.0 までと同じ');
  assert.deepEqual(d([ts('web', 'frontend')], true), ['http', 'browser'], 'ブラウザだけにはしない');
  assert.deepEqual(d([]), ['http']);
});

test('既定: DB は、契約が無ければ none、あれば移行ファイルを持つティアの組で決まる (TypeScript は pglite、ほかは postgres-temp)', () => {
  const db = (ctx) => T.defaultTesting(ctx).db;
  assert.equal(db({ tiers: [ts('api', 'backend')], datastore_owner: 'api', contracts: DB }), 'pglite');
  assert.equal(db({ tiers: [ts('api', 'backend')], datastore_owner: 'api', contracts: API }), 'none');
  assert.equal(db({ tiers: [ts('api', 'backend')], datastore_owner: 'api', contracts: [] }), 'none');
  assert.equal(db({ tiers: [sh('facade', 'cli')], datastore_owner: 'facade', contracts: DB }), 'postgres-temp');
  assert.equal(db({ tiers: [sh('facade', 'cli'), ts('api', 'backend')], datastore_owner: 'facade', contracts: DB }), 'postgres-temp', '移行ファイルを持つティアが bash');
  assert.equal(db({ tiers: [sh('facade', 'cli'), ts('api', 'backend')], datastore_owner: 'api', contracts: DB }), 'pglite');
  // 契約がまだ分からない (基盤の F3・決定の検査) ときは、DB の契約があるものとして決める
  assert.equal(db({ tiers: [sh('facade', 'cli')], datastore_owner: 'facade', contracts: null }), 'postgres-temp');
  assert.equal(db({ tiers: [], contracts: null }), 'pglite');
  // step の言語を javascript にすると、pglite のひな形が無いので postgres-temp
  assert.equal(T.resolveTesting({ steps: 'javascript', drivers: ['command'] }, { tiers: [ts('api', 'backend')], datastore_owner: 'api', contracts: DB }).db, 'postgres-temp');
});

test('書いた欄は既定より優先し、ドライバは表の順に並ぶ', () => {
  const ctx = { tiers: [ts('api', 'backend'), sh('ops', 'cli')], datastore_owner: 'api', contracts: DB };
  assert.deepEqual(T.resolveTesting({ drivers: ['command', 'http'], db: 'none' }, ctx), { steps: 'typescript', drivers: ['http', 'command'], db: 'none' });
  assert.deepEqual(T.resolveTesting(null, ctx), { steps: 'typescript', drivers: ['http', 'command'], db: 'pglite' });
});

test('欄の検査: 知らない欄・知らない値・ひな形が無い組み合わせ・browser の食い違いは誤り', () => {
  const ctx = { tiers: [sh('facade', 'cli')], datastore_owner: 'facade', browser: false, contracts: null };
  assert.deepEqual(T.validateTesting(undefined, ctx), []);
  assert.deepEqual(T.validateTesting({ steps: 'javascript', drivers: ['command'], db: 'postgres-temp' }, ctx), []);
  assert.deepEqual(T.validateTesting({ db: 'none' }, ctx), []);
  assert.match(T.validateTesting({ step: 'javascript' }, ctx).join('\n'), /testing に知らない欄: step/);
  assert.match(T.validateTesting({ steps: 'python' }, ctx).join('\n'), /testing\.steps に知らない値: "python" \(typescript \/ javascript\)/);
  assert.match(T.validateTesting({ drivers: ['grpc'] }, ctx).join('\n'), /testing\.drivers に知らない値: "grpc" \(http \/ command \/ browser\)/);
  assert.match(T.validateTesting({ drivers: [] }, ctx).join('\n'), /testing\.drivers は 1 つ以上の配列/);
  assert.match(T.validateTesting({ drivers: 'command' }, ctx).join('\n'), /testing\.drivers は 1 つ以上の配列/);
  assert.match(T.validateTesting({ db: 'docker' }, ctx).join('\n'), /testing\.db に知らない値: "docker" \(pglite \/ postgres-temp \/ none\)/);
  assert.match(T.validateTesting([], ctx).join('\n'), /\{steps, drivers, db, scenarios\} の形/);
  assert.match(T.validateTesting({ drivers: ['http'] }, ctx).join('\n'), /http ドライバのひな形は steps: typescript にだけある \(いまは steps: javascript\)/);
  assert.match(T.validateTesting({ db: 'pglite' }, ctx).join('\n'), /db: pglite のひな形は steps: typescript にだけある/);
  assert.match(T.validateTesting({ steps: 'typescript', drivers: ['command', 'browser'] }, ctx).join('\n'), /testing\.drivers に browser があるが、capabilities\.browser が false/);
  assert.match(T.validateTesting({ steps: 'typescript', drivers: ['command'] }, { ...ctx, browser: true }).join('\n'), /capabilities\.browser が true なのに、testing\.drivers に browser が無い/);
  // testing を書かなくても、既定で決まった組み合わせにひな形が無ければ誤り (同梱の組が無い言語の backend)
  const go = T.validateTesting(undefined, { tiers: [{ id: 'svc', dir: 'svc', kind: 'backend', lang: 'go' }], datastore_owner: 'svc', contracts: null });
  assert.match(go.join('\n'), /http ドライバのひな形は steps: typescript にだけある .*テスト方針の ADR に testing が無く、ティアの構成から決めた既定/);
});
