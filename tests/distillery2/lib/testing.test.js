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

test('validateAdr: testing はテスト方針の ADR 1 本だけが宣言でき、表にある値だけを通す', () => {
  const tiersAdr = (tiers) => ({ file: '0001-tiers.md', fm: { id: '0001', status: 'accepted', scope: ['system'], datastore_owner: tiers[0].id, tiers } });
  const testingAdr = (over = {}, file = '0003-testing.md') => ({ file, fm: { id: '0003', status: 'accepted', scope: ['testing'], capabilities: { browser: false }, ...over } });
  const bash = tiersAdr([sh('facade', 'cli')]);
  assert.deepEqual(testingStackErrors([bash, testingAdr()]), [], '書かなければ既定');
  assert.deepEqual(testingStackErrors([bash, testingAdr({ testing: { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' } })]), []);
  assert.deepEqual(testingStackErrors([tiersAdr([ts('api', 'backend')]), testingAdr()]), [], 'TypeScript の構成は testing が無くても通る');
  const unknown = testingStackErrors([bash, testingAdr({ testing: { steps: 'ruby' } })]);
  assert.deepEqual(unknown.map((e) => e.file), ['0003-testing.md']);
  assert.match(unknown[0].message, /testing\.steps に知らない値/);
  assert.match(testingStackErrors([bash, testingAdr({ testing: { drivers: ['http'] } })])[0].message, /http ドライバのひな形/);
  const two = testingStackErrors([bash, testingAdr({ testing: { db: 'none' } }), testingAdr({ id: '0004', testing: { db: 'none' } }, '0004-testing.md')]);
  assert.ok(two.some((e) => /testing を宣言する accepted ADR は 1 つだけ/.test(e.message)), JSON.stringify(two));
  const wrongScope = testingStackErrors([bash, testingAdr(), { file: '0005-app.md', fm: { id: '0005', status: 'accepted', scope: ['app'], testing: { db: 'none' } } }]);
  assert.ok(wrongScope.some((e) => e.file === '0005-app.md' && /scope に testing を含む ADR だけ/.test(e.message)), JSON.stringify(wrongScope));
  // 採用していない ADR の testing は見ない
  assert.deepEqual(testingStackErrors([bash, testingAdr(), { file: '0006.md', fm: { id: '0006', status: 'proposed', scope: ['testing'], testing: { steps: 'ruby' } } }]), []);
  // 同梱のひな形が無い言語の backend でも、testing を書かなければ通る (テストの土台は担当が作る。0.5.0)。書いた値は、ひな形の表で確かめる
  const go = tiersAdr([{ id: 'svc', dir: 'svc', kind: 'backend', lang: 'go' }]);
  assert.deepEqual(testingStackErrors([go, testingAdr()]), []);
  assert.match(testingStackErrors([go, testingAdr({ testing: { drivers: ['http'] } })])[0].message, /http ドライバのひな形/);
  assert.deepEqual(testingStackErrors([go, testingAdr({ testing: { steps: 'javascript', drivers: ['command'], db: 'none' } })]), []);
});

test('validateAdr: front matter に書いた testing (ブロックの YAML) を読んで検査する', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adr-testing-'));
  const common = 'status: accepted\ndate: "2026-11-16"\nbasis: "requirements@abc"\nnfr_refs: []\n';
  const { checksForTiers, checksLine } = require('../checksFixture');
  fs.writeFileSync(path.join(dir, '0001-tiers.md'), `---\nid: "0001"\ntitle: ティア構成\n${common}scope: [system]\ntiers:\n  - { id: facade, dir: facade, kind: cli, lang: bash }\ndatastore_owner: facade\n${checksLine(checksForTiers([{ id: 'facade', lang: 'bash' }]))}\nrules:\n  - scope: common\n    text: "ティアをまたぐ呼び出しは契約を通す。"\n    arch_test: { from: "facade/**", to: "ops/**", effect: forbid, level: tier }\n---\n`);
  const testing = (body) => fs.writeFileSync(path.join(dir, '0002-testing.md'), `---\nid: "0002"\ntitle: テスト方針\n${common}scope: [testing]\ncapabilities: { browser: false }\ntesting:\n${body}rules:\n  - scope: testing\n    text: "機能のシナリオは features/ に書く。"\n---\n`);
  testing('  steps: javascript\n  drivers: [command]\n  db: postgres-temp\n');
  assert.deepEqual(validateAdrDir(dir).errors, []);
  const { loadAdrs } = require(path.join(SKILLS, 'd2-foundation/scripts/adr.js'));
  assert.deepEqual(collectTesting(loadAdrs(dir)), { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' });
  testing('  steps: javascript\n  drivers: [command, http]\n  db: sqlite\n');
  const errors = validateAdrDir(dir).errors.map((e) => `${e.file}: ${e.message}`).join('\n');
  assert.match(errors, /0002-testing\.md: testing\.db に知らない値: "sqlite"/);
});

test('genConfig: TypeScript・HTTP・pglite の構成では testing を書かない。それ以外では解決した方式を書く', () => {
  const { checksForTiers } = require('../checksFixture');
  const build = (tiers, contracts, caps = {}, declared = null) => buildConfig({ tiers, datastore_owner: tiers[0].id }, contracts, caps, [], checksForTiers(tiers), declared);
  // 0.4.0 までの構成: 設定のキーが増えない (DB の契約が無くても、ブラウザがあっても)
  for (const cfg of [build([ts('api', 'backend'), ts('web', 'frontend')], DB), build([ts('api', 'backend')], API), build([ts('api', 'backend')], []), build([ts('api', 'backend')], DB, { browser: true })]) {
    assert.ok(!('testing' in cfg), JSON.stringify(cfg.testing));
    assert.deepEqual(Object.keys(cfg), ['schema_version', 'docs_root', 'delivery', 'tiers', 'datastore_owner', 'contracts', 'commands', 'reports', 'ci', 'capabilities', 'models']);
  }
  // 読む側は testingOf で既定を補う
  assert.deepEqual(T.testingOf(build([ts('api', 'backend')], DB, { browser: true })), { steps: 'typescript', drivers: ['http', 'browser'], db: 'pglite' });
  assert.deepEqual(T.testingOf(build([ts('api', 'backend')], API)), { steps: 'typescript', drivers: ['http'], db: 'none' });
  // bash のコマンドライン型
  assert.deepEqual(build([sh('facade', 'cli'), sh('ops', 'cli')], DB).testing, { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' });
  assert.deepEqual(build([sh('facade', 'cli')], []).testing, { steps: 'javascript', drivers: ['command'], db: 'none' }, '契約の骨格より前 (F5) は none');
  // TypeScript の backend と bash のコマンド
  assert.deepEqual(build([ts('api', 'backend'), sh('ops', 'cli')], DB).testing, { steps: 'typescript', drivers: ['http', 'command'], db: 'pglite' });
  // ADR に既定と違う値を書いた TypeScript の構成
  assert.deepEqual(build([ts('api', 'backend')], API, {}, { db: 'pglite' }).testing, { steps: 'typescript', drivers: ['http'], db: 'pglite' }, '既定 (none) と違うので書く');
  assert.ok(!('testing' in build([ts('api', 'backend')], DB, {}, { steps: 'typescript', drivers: ['http'], db: 'pglite' })), '既定と同じ値を書いただけなら書かない');
  const withTesting = build([sh('facade', 'cli')], DB);
  assert.deepEqual(T.testingOf(withTesting), withTesting.testing);
  assert.deepEqual(Object.keys(withTesting).slice(-2), ['testing', 'models'], 'capabilities の後に置く');
});

test('genConfig: 今の TypeScript の fixture の設定は 0.4.0 と同じ (testing が出ない)。bash の構成の設定は読み直せる', () => {
  const GEN = path.join(SKILLS, 'd2-foundation/scripts/genConfig.js');
  const fx = path.resolve(__dirname, '../d2-foundation/fixtures');
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-config-testing-'));
  spawnSync(process.execPath, [GEN, '--cwd', c, '--adr', path.join(fx, 'adr'), '--contracts', path.join(fx, 'contracts.json'), '--out', 'ts.yaml'], { encoding: 'utf8' });
  const raw = fs.readFileSync(path.join(c, 'ts.yaml'), 'utf8');
  assert.doesNotMatch(raw, /^testing:/m);
  fs.mkdirSync(path.join(c, 'docs/adr'), { recursive: true });
  const { checksForTiers, checksLine } = require('../checksFixture');
  fs.writeFileSync(path.join(c, 'docs/adr/0001-tiers.md'), `---\nid: "0001"\ntitle: ティア構成\nstatus: accepted\nscope: [system]\ntiers:\n  - { id: facade, dir: facade, kind: cli, lang: bash }\ndatastore_owner: facade\n${checksLine(checksForTiers([{ id: 'facade', lang: 'bash' }]))}\n---\n`);
  fs.writeFileSync(path.join(c, 'docs/adr/0002-testing.md'), '---\nid: "0002"\ntitle: テスト方針\nstatus: accepted\nscope: [testing]\ncapabilities: { browser: false }\ntesting:\n  db: postgres-temp\n---\n');
  const r = spawnSync(process.execPath, [GEN, '--cwd', c, '--adr', 'docs/adr', '--out', 'bash.yaml'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const cfg = parseYaml(fs.readFileSync(path.join(c, 'bash.yaml'), 'utf8'));
  assert.deepEqual(cfg.testing, { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' }, 'ADR に書いた db は、契約がまだ無くても使う');
});
