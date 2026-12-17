'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { planGate, selectGates, GATES, duplicateElementIds, redactEnv } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');

const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/runGates.js');

function makeRepo(config) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-gates-'));
  fs.mkdirSync(path.join(repo, '.distillery'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.distillery/config.yaml'), config);
  return repo;
}

function run(repo, args) {
  try { return { code: 0, out: execFileSync(process.execPath, [script, '--cwd', repo, ...args], { encoding: 'utf8' }) }; }
  catch (e) { return { code: e.status, out: e.stdout + e.stderr }; }
}

const CONFIG = [
  'schema_version: "2.0"',
  'tiers:',
  '  - id: api',
  '    dir: apps/api',
  '    kind: backend',
  '    provides: [api]',  // 提供側だけ contract ゲートが回る (0.1.10 実走 ④-1)
  '    commands:',
  '      lint: node -e "process.exit(0)"',
  '      unit: node -e "require(\'fs\').writeFileSync(process.argv[1], \'{}\'); process.exit(0)" {report}',
  '      contract: node -e "process.exit(3)"',
  '  - id: web',
  '    dir: apps/web',
  '    kind: frontend',
  '    commands:',
  '      unit: node -e "process.exit(0)"',
  'commands:',
  '  arch_test: node -e "process.exit(0)"',
  '  uc_bdd: node -e "require(\'fs\').writeFileSync(process.argv[1], JSON.stringify({numTotalTests: 1, numFailedTests: 0}))" {report} {slug}',
  '  acceptance_api: node -e "require(\'fs\').writeFileSync(process.argv[1], JSON.stringify({numTotalTests: 1, numFailedTests: 0}))" {report}',
  '  acceptance_browser: node -e "process.exit(1)"',
  'capabilities:',
  '  browser: false',
].join('\n');
const API_CONTRACT = '\ncontracts:\n  - {id: api, type: openapi, provider: api}\n';

test('selectGates honours --upto / --from / --only', () => {
  assert.deepEqual(selectGates({}), GATES);
  assert.deepEqual(selectGates({ upto: 'unit' }), ['static', 'unit']);
  assert.deepEqual(selectGates({ from: 'contract' }), ['contract', 'uc-bdd', 'acceptance']);
  assert.deepEqual(selectGates({ only: 'uc-bdd' }), ['uc-bdd']);
});

test('contradictory ranges and expect-red outside the range are argument errors', () => {
  const repo = makeRepo(CONFIG);
  const a = run(repo, ['--uc', 'loan', '--from', 'unit', '--upto', 'static']);
  assert.equal(a.code, 2); assert.match(a.out, /empty gate range/);
  const b = run(repo, ['--uc', 'loan', '--only', 'static', '--expect-red', 'unit']);
  assert.equal(b.code, 2); assert.match(b.out, /outside the selected gates/);
});

test('a tier without a unit command fails the unit gate instead of passing silently', () => {
  const repo = makeRepo(CONFIG.replace(/    commands:\n      unit: node -e "process\.exit\(0\)"\n/, ''));
  const r = run(repo, ['--uc', 'loan', '--only', 'unit']);
  assert.equal(r.code, 1);
  assert.match(r.out, /required job\(s\) skipped.*web:unit/);
  // contract is required only for providers: web provides nothing → skipped is fine
  const c = run(repo, ['--uc', 'loan', '--only', 'contract', '--tiers', 'web']);
  assert.equal(c.code, 0, c.out);
});

test('契約の提供側が 1 つも無い config では contract ゲートは pass (検査対象なし) で、main マージの strict を止めない (Codex 0.1.13 指摘 2)', () => {
  const repo = makeRepo(CONFIG.replace('    provides: [api]\n', ''));
  const r = run(repo, ['--uc', 'loan', '--only', 'contract']);
  assert.equal(r.code, 0, r.out);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  const contract = summary.gates.find(g => g.name === 'contract');
  assert.equal(contract.status, 'pass');
  assert.match(contract.note, /no provider tiers/);
  assert.ok(contract.jobs.every(j => j.status === 'skipped' && j.reason === 'not a provider'));
});

test('contracts[].provider が tiers に無ければ設定エラー (contract ゲートが緑にならない) (Codex 0.1.13 ラウンド 2 指摘 3)', () => {
  const repo = makeRepo(CONFIG.replace('    provides: [api]\n', '') + '\ncontracts:\n  - id: api-spec\n    provider: missing-api\n');
  const r = run(repo, ['--uc', 'loan', '--only', 'contract']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /contract provider not in tiers: api-spec→missing-api/);
});

test('provider の無い契約エントリは設定エラー。空の --tiers は引数エラー。消費側だけに絞った contract は pass にしない (Codex 0.1.13 ラウンド 3 指摘 3, 4)', () => {
  const noProv = makeRepo(CONFIG + '\ncontracts:\n  - id: api\n    type: openapi\n    source: contracts/openapi/openapi.yaml\n');
  const a = run(noProv, ['--uc', 'loan', '--only', 'contract']);
  assert.equal(a.code, 2, a.out);
  assert.match(a.out, /contract without provider: api/);
  const repo = makeRepo(CONFIG + API_CONTRACT);
  const b = run(repo, ['--uc', 'loan', '--only', 'contract', '--tiers', '']);
  assert.equal(b.code, 2, b.out);
  assert.match(b.out, /--tiers is empty/);
  // 提供側 (api) がある config で消費側 (web) だけに絞る → 検査対象なしの pass にはならない (skipped)
  const c = run(repo, ['--uc', 'loan', '--only', 'contract', '--tiers', 'web']);
  assert.equal(c.code, 0, c.out);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.equal(summary.gates.find(g => g.name === 'contract').status, 'skipped');
});

test('planGate substitutes slug and report paths and skips undefined commands', () => {
  const config = { tiers: [{ id: 'api', commands: { unit: 'x {report}' } }], commands: { uc_bdd: 'cuke {slug} {report}' }, capabilities: { browser: true } };
  const ctx = { slug: 'loan', reportsDir: '/r' };
  const unit = planGate('unit', config, ctx);
  assert.equal(unit.jobs[0].cmd, 'x /r/unit.api.json');
  const bdd = planGate('uc-bdd', config, ctx);
  assert.equal(bdd.jobs[0].cmd, 'cuke loan /r/uc-bdd.json');
  const acc = planGate('acceptance', config, ctx);
  assert.deepEqual(acc.jobs.map(j => j.skipped === true), [true, true]);
});

test('static gate runs commands.quality (qlty) once for the repo, and skips it when undefined', () => {
  const ctx = { slug: 'loan', reportsDir: '/r' };
  const withQ = planGate('static', { tiers: [{ id: 'api', commands: { lint: 'l' } }], commands: { arch_test: 'a', quality: 'qlty check --all --no-fix' } }, ctx);
  const q = withQ.jobs.find(j => j.name === 'quality');
  assert.equal(q.cmd, 'qlty check --all --no-fix');
  assert.equal(q.tier, undefined, 'quality はティア単位ではなくリポ全体');
  const withoutQ = planGate('static', { tiers: [{ id: 'api', commands: { lint: 'l' } }], commands: { arch_test: 'a' } }, ctx);
  assert.equal(withoutQ.jobs.find(j => j.name === 'quality').skipped, true);
});

test('runs gates in order, stops at first failure, writes gates.json', () => {
  const repo = makeRepo(CONFIG + API_CONTRACT);
  const r = run(repo, ['--uc', 'loan']);
  assert.equal(r.code, 1);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.deepEqual(summary.gates.map(g => [g.name, g.status]), [['static', 'pass'], ['unit', 'pass'], ['contract', 'fail'], ['uc-bdd', 'missing'], ['acceptance', 'missing']]);
  assert.equal(summary.result, 'fail');
  assert.equal(summary.all_recorded, false);
  assert.ok(fs.existsSync(path.join(repo, '.distillery/runs/loan/reports/unit.api.json')), 'report path substituted');
  const contract = summary.gates[2];
  assert.equal(contract.jobs.find(j => j.tier === 'api').exit, 3);
  assert.equal(contract.jobs.find(j => j.tier === 'web').status, 'skipped');
});

test('--upto stops early; partial runs merge into gates.json instead of overwriting', () => {
  const repo = makeRepo(CONFIG);
  assert.equal(run(repo, ['--uc', 'loan', '--upto', 'unit']).code, 0);
  let summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.deepEqual(summary.gates.map(g => [g.name, g.status]), [['static', 'pass'], ['unit', 'pass'], ['contract', 'missing'], ['uc-bdd', 'missing'], ['acceptance', 'missing']]);
  assert.equal(summary.all_recorded, false);
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'uc-bdd']).code, 0);
  summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.deepEqual(summary.gates.map(g => [g.name, g.status]), [['static', 'pass'], ['unit', 'pass'], ['contract', 'missing'], ['uc-bdd', 'pass'], ['acceptance', 'missing']]);
  assert.deepEqual(summary.run_gates, ['uc-bdd']);
});

test('--expect-red accepts only assertion failures recorded in the report', () => {
  // unit passes → red expected but green → fail
  let repo = makeRepo(CONFIG);
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'unit', '--expect-red', 'unit']).code, 1);
  // contract fails without {report} → cannot distinguish setup error → fail
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'contract', '--expect-red', 'contract']).code, 1);
  // every job skipped (no uc_bdd command) → fail
  repo = makeRepo(CONFIG.replace(/  uc_bdd: .*\n/, ''));
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'uc-bdd', '--expect-red', 'uc-bdd']).code, 1);
  // api unit writes a vitest-style report with failures and exits 1, but web unit passes → not every tier is red → fail
  const red = CONFIG.replace("unit: node -e \"require('fs').writeFileSync(process.argv[1], '{}'); process.exit(0)\" {report}", "unit: node -e \"require('fs').writeFileSync(process.argv[1], JSON.stringify({numFailedTests: 2})); process.exit(1)\" {report}");
  repo = makeRepo(red);
  let r = run(repo, ['--uc', 'loan', '--only', 'unit', '--expect-red', 'unit']);
  assert.equal(r.code, 1);
  assert.match(r.out, /passed: web/);
  // restrict to the UC's tier → red confirmed
  r = run(repo, ['--uc', 'loan', '--only', 'unit', '--expect-red', 'unit', '--tiers', 'api']);
  assert.equal(r.code, 0, r.out);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.match(summary.gates[1].note, /red baseline confirmed/);
  assert.equal(summary.gates[1].jobs.length, 1, 'web job filtered out by --tiers');
  // unknown tier → exit 2
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'unit', '--tiers', 'nope']).code, 2);
  // report written but 0 failures although exit 1 → not red
  const zero = red.replace('{numFailedTests: 2}', '{numFailedTests: 0}');
  repo = makeRepo(zero);
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'unit', '--expect-red', 'unit', '--tiers', 'api']).code, 1);
});

test('a stale report from a previous run is not reused as red evidence', () => {
  // first run: api unit writes a failing report
  const red = CONFIG.replace("unit: node -e \"require('fs').writeFileSync(process.argv[1], '{}'); process.exit(0)\" {report}", "unit: node -e \"require('fs').writeFileSync(process.argv[1], JSON.stringify({numFailedTests: 2})); process.exit(1)\" {report}");
  const repo = makeRepo(red);
  assert.equal(run(repo, ['--uc', 'loan', '--only', 'unit', '--expect-red', 'unit', '--tiers', 'api']).code, 0);
  const report = path.join(repo, '.distillery/runs/loan/reports/unit.api.json');
  assert.ok(fs.existsSync(report));
  // second run: command now crashes before writing a report (setup error) → the old report must not count
  fs.writeFileSync(path.join(repo, '.distillery/config.yaml'), red.replace("unit: node -e \"require('fs').writeFileSync(process.argv[1], JSON.stringify({numFailedTests: 2})); process.exit(1)\" {report}", 'unit: node -e "process.exit(1)" {report}'));
  const r = run(repo, ['--uc', 'loan', '--only', 'unit', '--expect-red', 'unit', '--tiers', 'api']);
  assert.equal(r.code, 1);
  assert.match(r.out, /no report written/);
  assert.equal(fs.existsSync(report), false, 'stale report deleted before the run');
});

test('acceptance runs browser command only when capabilities.browser is true', () => {
  const repo = makeRepo(CONFIG.replace('browser: false', 'browser: true'));
  const r = run(repo, ['--uc', 'loan', '--only', 'acceptance']);
  assert.equal(r.code, 1);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.deepEqual(summary.gates.find(g => g.name === 'acceptance').jobs.map(j => [j.name, j.status]), [['acceptance_api', 'pass'], ['acceptance_browser', 'fail']]);
});

test('0.1.30 M6: 落ちた job に failed_tests (vitest のレポート) が付き、標準出力にも出る。通った job には付かない', () => {
  const { failedTestNames } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');
  const vitest = { numFailedTests: 2, testResults: [{ assertionResults: [
    { status: 'failed', fullName: 'register-return > 409 when already returned' },
    { status: 'passed', fullName: 'register-return > 200' },
    { status: 'failed', ancestorTitles: ['loan', 'limit'], title: 'rejects 6th book' },
  ] }] };
  assert.deepEqual(failedTestNames(vitest), ['register-return > 409 when already returned', 'loan > limit > rejects 6th book']);
  const cmd = `unit: node -e "require('fs').writeFileSync(process.argv[1], JSON.stringify(${JSON.stringify(vitest).replace(/"/g, '\\"')})); process.exit(1)" {report}`;
  const repo = makeRepo(CONFIG.replace("unit: node -e \"require('fs').writeFileSync(process.argv[1], '{}'); process.exit(0)\" {report}", cmd));
  const r = run(repo, ['--uc', 'loan', '--only', 'unit', '--tiers', 'api']);
  assert.equal(r.code, 1);
  assert.match(r.out, /failed: register-return > 409 when already returned, loan > limit > rejects 6th book/);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  const job = summary.gates[1].jobs.find(j => j.tier === 'api');
  assert.deepEqual(job.failed_tests, ['register-return > 409 when already returned', 'loan > limit > rejects 6th book']);
  assert.ok(!('failed_tests_truncated' in job));
  // 通った job には付かない
  const okRepo = makeRepo(CONFIG);
  const ok = run(okRepo, ['--uc', 'loan', '--upto', 'unit']);
  assert.equal(ok.code, 0);
  const s2 = JSON.parse(fs.readFileSync(path.join(okRepo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  assert.ok(s2.gates.slice(0, 2).every(g => g.jobs.every(j => !('failed_tests' in j))));
});

test('0.1.30 M6: cucumber のレポート (ルートが feature の配列) からは "<feature> > <scenario>"。レポートが無い・読めない job には failed_tests を付けない', () => {
  const { failedTestNames } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');
  // 試し運転の register-return/reports/uc-bdd.json と同じ形を縮めたもの
  const cucumber = [{ name: '返却を登録する', elements: [
    { name: '延滞なしの返却', steps: [{ result: { status: 'passed' } }] },
    { name: '返却済みの本を再び返却する', steps: [{ result: { status: 'passed' } }, { result: { status: 'failed' } }] },
  ] }, { name: '受入', elements: [{ name: 'API で返却', steps: [{ result: { status: 'failed' } }] }] }];
  assert.deepEqual(failedTestNames(cucumber), ['返却を登録する > 返却済みの本を再び返却する', '受入 > API で返却']);
  assert.deepEqual(failedTestNames({ unknown: true }), []);
  assert.deepEqual(failedTestNames(null), []);
  // {report} の無い contract (exit 3) は failed_tests を持たない
  const repo = makeRepo(CONFIG + API_CONTRACT);
  const r = run(repo, ['--uc', 'loan']);
  assert.equal(r.code, 1);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  const contract = summary.gates[2].jobs.find(j => j.tier === 'api');
  assert.equal(contract.status, 'fail');
  assert.ok(!('failed_tests' in contract));
  assert.doesNotMatch(r.out, /failed:/);
});

test('0.1.30 M6: failed_tests は 50 件で切り、総数を failed_tests_truncated に残す', () => {
  const { failedTestNames } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');
  const many = { testResults: [{ assertionResults: Array.from({ length: 60 }, (_, i) => ({ status: 'failed', fullName: `t${i}` })) }] };
  assert.equal(failedTestNames(many).length, 60, '関数は全件返し、切るのは runGate 側');
  const cmd = `unit: node -e "require('fs').writeFileSync(process.argv[1], JSON.stringify(${JSON.stringify(many).replace(/"/g, '\\"')})); process.exit(1)" {report}`;
  const repo = makeRepo(CONFIG.replace("unit: node -e \"require('fs').writeFileSync(process.argv[1], '{}'); process.exit(0)\" {report}", cmd));
  const r = run(repo, ['--uc', 'loan', '--only', 'unit', '--tiers', 'api']);
  assert.match(r.out, /\(他 10 件\)/);
  const job = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8')).gates[1].jobs[0];
  assert.equal(job.failed_tests.length, 50);
  assert.equal(job.failed_tests_truncated, 60);
});

// ---- 0.1.36: 依存の脆弱性の指摘 (osv-scanner) だけで落ちた quality は通し、advisory を残す ----
const SARIF_DIR = path.join(__dirname, 'fixtures/qlty-sarif');
const FAKE_QLTY = path.join(SARIF_DIR, 'fake-qlty.js');

function qualityRepo(args) {
  const cmd = `node ${JSON.stringify(FAKE_QLTY)} --sarif-unfiltered ${JSON.stringify(path.join(SARIF_DIR, 'osv-and-note-unfiltered.sarif'))} ${args}`;
  return makeRepo(CONFIG.replace('  arch_test: node -e "process.exit(0)"', `  arch_test: node -e "process.exit(0)"\n  quality: '${cmd.replace(/'/g, "''")}'`));
}

function qualityJob(repo) {
  const s = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  return { gate: s.gates[0], job: s.gates[0].jobs.find(j => j.name === 'quality') };
}

test('0.1.36: advisoryFromSarif は結果がすべて osv-scanner のときだけ advisory を返す', () => {
  const { advisoryFromSarif } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');
  const only = JSON.parse(fs.readFileSync(path.join(SARIF_DIR, 'osv-only.sarif'), 'utf8'));
  assert.deepEqual(advisoryFromSarif(only), { plugin: 'osv-scanner', count: 2, rules: ['osv-scanner:CVE-2026-112949', 'osv-scanner:CVE-2026-112950'], files: ['package-lock.json'] });
  assert.equal(advisoryFromSarif(JSON.parse(fs.readFileSync(path.join(SARIF_DIR, 'osv-and-lint.sarif'), 'utf8'))), null, '他の検査器の指摘が 1 件でもあれば通さない');
  assert.equal(advisoryFromSarif({ runs: [{ results: [] }] }), null, '結果が無い (落ちた理由が SARIF に無い) なら通さない');
  assert.equal(advisoryFromSarif(JSON.parse(fs.readFileSync(path.join(SARIF_DIR, 'osv-and-note-unfiltered.sarif'), 'utf8'))), null, '--level で絞らないと note (ripgrep) も入るので通さない (回し直しに --level が要る)');
  assert.equal(advisoryFromSarif(null), null);
  assert.equal(advisoryFromSarif({ runs: [{ results: [{ level: 'warning' }] }] }), null, 'ruleId の無い結果は通さない');
});

test('0.1.36: quality が osv-scanner の指摘だけで exit 1 なら static は pass で advisory を残す', () => {
  const repo = qualityRepo(`--first 1 --second 1 --sarif-file ${JSON.stringify(path.join(SARIF_DIR, 'osv-only.sarif'))} --fail-level medium`);
  const r = run(repo, ['--uc', 'loan', '--only', 'static']);
  assert.equal(r.code, 0, r.out);
  const { gate, job } = qualityJob(repo);
  assert.equal(gate.status, 'pass');
  assert.equal(job.status, 'pass');
  assert.equal(job.exit, 1, '元の終了コードは残す');
  assert.equal(job.advisory.count, 2);
  assert.match(r.out, /依存の脆弱性の指摘 2 件 \(osv-scanner。止めずに報告\)/);
  // 引用符付きの --fail-level も読む (シェルでは同じ引数)
  for (const q of ['--fail-level "medium"', "--fail-level='medium'", '--fail-level=medium']) {
    const repoQ = qualityRepo(`--first 1 --second 1 --sarif-file ${JSON.stringify(path.join(SARIF_DIR, 'osv-only.sarif'))} ${q}`);
    const rq = run(repoQ, ['--uc', 'loan', '--only', 'static']);
    assert.equal(rq.code, 0, `${q}: ${rq.out}`);
    assert.equal(qualityJob(repoQ).job.advisory.count, 2, q);
  }
});

test('0.1.36: osv 以外の指摘が混ざる・検査器の失敗 (exit 3)・SARIF が読めない・--fail-level が無いときは今までどおり fail', () => {
  const cases = [
    ['osv 以外の指摘がある', `--first 1 --second 1 --sarif-file ${JSON.stringify(path.join(SARIF_DIR, 'osv-and-lint.sarif'))} --fail-level medium`],
    ['最初が検査器の失敗 (exit 3)', `--first 3 --second 1 --sarif-file ${JSON.stringify(path.join(SARIF_DIR, 'osv-only.sarif'))} --fail-level medium`],
    ['回し直しが検査器の失敗 (exit 3)', `--first 1 --second 3 --sarif-file ${JSON.stringify(path.join(SARIF_DIR, 'osv-only.sarif'))} --fail-level medium`],
    ['SARIF が読めない', '--first 1 --second 1 --sarif-file broken --fail-level medium'],
    ['--fail-level が無い', `--first 1 --second 1 --sarif-file ${JSON.stringify(path.join(SARIF_DIR, 'osv-only.sarif'))}`],
  ];
  for (const [name, args] of cases) {
    const repo = qualityRepo(args);
    const r = run(repo, ['--uc', 'loan', '--only', 'static']);
    assert.equal(r.code, 1, name);
    const { gate, job } = qualityJob(repo);
    assert.equal(gate.status, 'fail', name);
    assert.equal(job.status, 'fail', name);
    assert.ok(!('advisory' in job), name);
  }
});

test('0.3.0: ティアの security が落ちても static は advisory で通り、表示で落ちずに gates.json を書く。build があれば typecheck の代わりに回す', () => {
  const cfg = ['schema_version: "2.0"', 'tiers:', '  - id: api', '    dir: apps/api', '    commands:', '      format_check: "true"', '      lint: "true"', '      build: "true"', '      typecheck: "false"', '      security: "false"', 'commands:', '  arch_test: "true"', ''].join('\n');
  const repo = makeRepo(cfg);
  const r = run(repo, ['--uc', 'loan', '--only', 'static']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /api:security: 落ちた \(exit 1。ティアの security。止めずに報告/);
  const summary = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs/loan/reports/gates.json'), 'utf8'));
  const jobs = summary.gates[0].jobs;
  assert.ok(jobs.some((j) => j.name === 'build') && !jobs.some((j) => j.name === 'typecheck'));
  assert.deepEqual(jobs.find((j) => j.name === 'security').advisory, { kind: 'security', exit: 1 });
});


// ---- 0.5.0: 任せる形のゲート (生成のコマンド・テスト用の DB・契約の要素の照合・シナリオ 0 本) ----

const { nameHasId, matchContractElements } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');
const { stringifyYaml, parseYaml } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/yaml');

function put(repo, rel, text) { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
const gatesOf = (repo, slug) => JSON.parse(fs.readFileSync(path.join(repo, '.distillery/runs', slug, 'reports/gates.json'), 'utf8'));
const gateOf = (repo, slug, name) => gatesOf(repo, slug).gates.find((g) => g.name === name);
const logOf = (repo) => (fs.existsSync(path.join(repo, 'gates.log')) ? fs.readFileSync(path.join(repo, 'gates.log'), 'utf8').trim().split('\n') : []);

/**
 * 任せる形のリポ: bash のコマンドライン型 1 ティア、コマンドの契約と DB の契約 (表 1 つ)、テスト用の DB の代役。
 * 代役のコマンド (tools/probe.js) は、名前と接続先の環境変数を gates.log に書き、fail-<名前> があれば落ちる。
 * 契約テストの代役 (tools/tap.js) は、contract.tap の中身を {report} に書く
 */
function delegatedRepo({ tables = ['stock_movements'], testDb = true, uc = { tables: ['stock_movements'], commands: ['stock-receive'] } } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-gates-delegated-'));
  put(repo, 'tools/probe.js', "const fs=require('fs');const n=process.argv[2];fs.appendFileSync('gates.log',n+':'+(process.env.DATABASE_URL||'-')+'\\n');process.exit(fs.existsSync('fail-'+n)?1:0);\n");
  put(repo, 'tools/tap.js', "const fs=require('fs');fs.appendFileSync('gates.log','contract:'+(process.env.DATABASE_URL||'-')+'\\n');fs.writeFileSync(process.argv[2],fs.readFileSync('contract.tap','utf8'));\n");
  put(repo, 'tools/scenarios.js', "const fs=require('fs');fs.appendFileSync('gates.log',process.argv[2]+':'+(process.env.DATABASE_URL||'-')+'\\n');fs.writeFileSync(process.argv[3],fs.readFileSync(process.argv[2]+'.json','utf8'));\n");
  const config = {
    schema_version: '2.0',
    tiers: [{ id: 'tool', dir: 'tool', kind: 'cli', lang: 'bash', provides: ['cli', 'db'], commands: { unit: 'node tools/probe.js unit', contract: 'node tools/tap.js {report}' }, reports: { contract: 'tap' } }],
    contracts: [{ id: 'cli', type: 'cli-command', provider: 'tool', consumers: [] }, { id: 'db', type: 'rdb-schema', provider: 'tool', consumers: [] }],
    commands: { uc_bdd: 'node tools/scenarios.js uc-bdd {report}', acceptance_api: 'node tools/scenarios.js acceptance {report}' },
    reports: { uc_bdd: 'cucumber-json', acceptance_api: 'cucumber-json' },
    ...(testDb ? { test_db: { prepare: 'node tools/probe.js db-prepare', migrate: 'node tools/probe.js db-migrate', stop: 'node tools/probe.js db-stop', env: { DATABASE_URL: 'postgresql://127.0.0.1:54329/t' }, migrations: ['tool/migrations/**'] } } : {}),
    capabilities: { browser: false },
  };
  put(repo, '.distillery/config.yaml', stringifyYaml(config));
  put(repo, 'contracts/contracts.json', '{}\n');
  if (tables.length) put(repo, 'contracts/generated/rdb-schema.bundle.yaml', `tables:\n${tables.map((t) => `  - name: ${t}\n`).join('')}`);
  put(repo, 'contracts/generated/cli-command.bundle.yaml', 'commands:\n  - name: stock-receive\n  - name: stock-issue\n');
  const ucLines = Object.entries(uc).flatMap(([k, ids]) => [`    ${k}:`, ...ids.map((id) => `      - ${id}`)]);
  put(repo, 'contracts/uc-index.yaml', ['schema_version: distillery2.uc-index/v1', 'ucs:', '  - slug: record-receipt', ...ucLines, ''].join('\n'));
  // 表の契約テストは通り、コマンドの契約テストは中身を書いて保留 (外側のまとまりに # TODO。基盤の時点の形)
  put(repo, 'contract.tap', ['TAP version 13', '# Subtest: stock_movements', '    ok 1 - stock_movements: 列 quantity は integer で NOT NULL', '    1..1', 'ok 1 - stock_movements',
    '# Subtest: stock-receive', '    not ok 1 - stock-receive: 例 ok', '    1..1', 'ok 2 - stock-receive # TODO 実装の後で外す', '1..2', ''].join('\n'));
  put(repo, 'uc-bdd.json', JSON.stringify([{ name: '入庫を記録する', elements: [{ name: '入庫を記録できる', steps: [{ result: { status: 'passed' } }] }] }]));
  put(repo, 'acceptance.json', JSON.stringify([{ name: '入庫を記録する', elements: [{ name: '受入', steps: [{ result: { status: 'passed' } }] }] }]));
  return repo;
}
const DB_URL = 'postgresql://127.0.0.1:54329/t';

test('0.5.0: コマンドの {files} は、ゲートでは全体を表す . に置き換える (一括チェックの ci と同じ。0.4.0 までは置き換えずに qlty に渡って落ちた)', () => {
  const cfg = { tiers: [], commands: { format: 'qlty check --no-fix --filter shfmt --fail-level fmt {files}', quality: 'qlty check --no-fix --no-formatters --fail-level medium {files}', secrets: 'echo S {files}' } };
  const jobs = Object.fromEntries(planGate('static', cfg, { slug: 'x', reportsDir: '/r' }).jobs.map((j) => [j.name, j]));
  assert.equal(jobs.format.cmd, 'qlty check --no-fix --filter shfmt --fail-level fmt .');
  assert.equal(jobs.quality.cmd, 'qlty check --no-fix --no-formatters --fail-level medium .');
  assert.equal(jobs.secrets.cmd, 'echo S .');
});

test('0.5.0 生成のコマンド: static の最初に 1 つだけで回し、作業ツリーに差分が出たら落とす (生成物が古い)。差分が出なければ通る', () => {
  const repo = makeRepo(['schema_version: "2.0"', 'tiers: []', 'commands:', '  generate: node gen.js', '  quality: node -e "require(\'fs\').appendFileSync(\'order.log\',\'quality\\n\')"'].join('\n'));
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 't');
  put(repo, '.gitignore', '.distillery/runs/\norder.log\n');
  put(repo, 'gen.js', "const fs=require('fs');fs.appendFileSync('order.log','codegen\\n');fs.mkdirSync('gen',{recursive:true});fs.writeFileSync('gen/code.txt','v1\\n');\n");
  git('add', '-A'); git('commit', '-q', '-m', 'base');
  const plan = planGate('static', { tiers: [], commands: { generate: 'node gen.js' } }, { slug: 'x', reportsDir: '/r' });
  assert.deepEqual(plan.before.map((j) => [j.name, j.cmd, j.no_diff]), [['codegen', 'node gen.js', true]]);
  // 生成物がコミットされていない: 差分が出て落ち、ほかの検査は回さない
  const stale = run(repo, ['--uc', 'x', '--only', 'static']);
  assert.equal(stale.code, 1, stale.out);
  assert.match(stale.out, /codegen exit=0 — 生成のコマンドで作業ツリーに差分が出た \(生成物が古い。作り直した結果をコミットする\): gen\/code\.txt/);
  const job = gateOf(repo, 'x', 'static').jobs.find((j) => j.name === 'codegen');
  assert.deepEqual(job.changed_files, ['gen/code.txt']);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'order.log'), 'utf8').trim().split('\n'), ['codegen']);
  // コミットすれば、回しても差分が出ないので通り、ほかの検査へ進む
  git('add', '-A'); git('commit', '-q', '-m', 'generated');
  fs.rmSync(path.join(repo, 'order.log'));
  const fresh = run(repo, ['--uc', 'x', '--only', 'static']);
  assert.equal(fresh.code, 0, fresh.out);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'order.log'), 'utf8').trim().split('\n'), ['codegen', 'quality'], '生成が先');
  // 機能の途中の変更 (未コミット) があっても、生成のコマンドの前後で変わらなければ通る
  put(repo, 'notes.txt', '作業中\n');
  assert.equal(run(repo, ['--uc', 'x', '--only', 'static']).code, 0);
  // 生成のコマンドが落ちれば落ちる
  put(repo, 'gen.js', 'process.exit(4);\n');
  assert.equal(run(repo, ['--uc', 'x', '--only', 'static']).code, 1);
  // 一括チェックの generate (distillery2 の生成物の鮮度) は、生成のコマンドを二重に回さない
  put(repo, 'scripts/check.mjs', '');
  const withCheck = planGate('static', { tiers: [], commands: { generate: 'node gen.js' } }, { slug: 'x', reportsDir: '/r', cwd: repo });
  assert.match(withCheck.jobs.find((j) => j.name === 'generate').cmd, /node scripts\/check\.mjs --mode ci --only generate --no-codegen$/);
});

test('0.5.0 テスト用の DB: DB の契約に表がある構成では、契約ゲートを 用意 → 移行 → 契約テスト → 停止 の順で回し、同じ接続先の環境変数を渡す (条件 C8)', () => {
  const repo = delegatedRepo();
  const r = run(repo, ['--uc', 'record-receipt', '--only', 'contract', '--contract-tests', 'present']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(logOf(repo), [`db-prepare:${DB_URL}`, `db-migrate:${DB_URL}`, `contract:${DB_URL}`, `db-stop:${DB_URL}`]);
  const gate = gateOf(repo, 'record-receipt', 'contract');
  assert.deepEqual(gate.jobs.map((j) => [j.name, j.status]), [['test_db_prepare', 'pass'], ['test_db_migrate', 'pass'], ['contract', 'pass'], ['test_db_stop', 'pass']]);
  assert.deepEqual(gate.jobs[2].env, ['DATABASE_URL'], '記録には変数の名前だけを残す (接続先の値は残さない)');
  assert.ok(!JSON.stringify(gate).includes('54329'));
  // 単体テストには接続先を渡さず、DB も用意しない
  fs.rmSync(path.join(repo, 'gates.log'));
  assert.equal(run(repo, ['--uc', 'record-receipt', '--only', 'unit']).code, 0);
  assert.deepEqual(logOf(repo), ['unit:-']);
  // 移行が落ちたら、契約テストは回さずに落とす。停止は回す
  fs.rmSync(path.join(repo, 'gates.log'));
  put(repo, 'fail-db-migrate', '');
  const bad = run(repo, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(bad.code, 1);
  assert.deepEqual(logOf(repo), [`db-prepare:${DB_URL}`, `db-migrate:${DB_URL}`, `db-stop:${DB_URL}`]);
  assert.match(bad.out, /test_db_migrate exit=1/);
  fs.rmSync(path.join(repo, 'fail-db-migrate'));
  // 停止が落ちても、テストの結果は変えない (記録に残す)
  fs.rmSync(path.join(repo, 'gates.log'));
  put(repo, 'fail-db-stop', '');
  const stopFailed = run(repo, ['--uc', 'record-receipt', '--only', 'contract', '--contract-tests', 'present']);
  assert.equal(stopFailed.code, 0, stopFailed.out);
  assert.match(stopFailed.out, /test_db_stop: 落ちた \(exit 1。テスト用の DB の停止。止めずに報告\)/);
  // 停止の失敗は、ゲートは落とさないが、記録 (gates.json) に見える形で残る (外部レビュー 指摘 6 は直さない。残ることだけ確かめる)
  const stopJob = gateOf(repo, 'record-receipt', 'contract').jobs.find((j) => j.name === 'test_db_stop');
  assert.deepEqual({ status: stopJob.status, exit: stopJob.exit, advisory: stopJob.advisory }, { status: 'pass', exit: 1, advisory: { kind: 'test_db_stop', exit: 1 } });
});

test('0.5.0 テスト用の DB: 表が無い間は用意と移行を回さない。表があるのに設定に test_db が無ければ、何も回さずに契約ゲートを落とす。シナリオのゲートも同じ手順', () => {
  // DB の契約のまとめが無い (表が 0 件): 用意と移行は回さず、接続先だけ渡す
  const noTables = delegatedRepo({ tables: [], uc: { commands: ['stock-receive'] } });
  assert.equal(run(noTables, ['--uc', 'record-receipt', '--only', 'contract', '--contract-tests', 'present']).code, 0);
  assert.deepEqual(logOf(noTables), [`contract:${DB_URL}`]);
  // 表があるのに test_db が無い
  const noDb = delegatedRepo({ testDb: false });
  const r = run(noDb, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(r.code, 1);
  assert.match(r.out, /FAIL contract .* — DB の契約に表が 1 件あるのに、設定に test_db .* が無い/);
  assert.deepEqual(logOf(noDb), [], '契約テストを回さない');
  // 機能のシナリオと受入のゲートも、用意 → 移行 → シナリオ → 停止 で、同じ接続先を渡す
  const repo = delegatedRepo();
  const s = run(repo, ['--uc', 'record-receipt', '--from', 'uc-bdd']);
  assert.equal(s.code, 0, s.out);
  assert.deepEqual(logOf(repo), [`db-prepare:${DB_URL}`, `db-migrate:${DB_URL}`, `uc-bdd:${DB_URL}`, `db-stop:${DB_URL}`, `db-prepare:${DB_URL}`, `db-migrate:${DB_URL}`, `acceptance:${DB_URL}`, `db-stop:${DB_URL}`]);
});

test('0.5.0 契約の要素の照合: 要素の ID を名前に持つテストを探す。ID の前後が英数字・_・- のものは別の ID として数えない', () => {
  assert.ok(nameHasId('stock_movements > stock_movements: 列 quantity は integer', 'stock_movements'));
  assert.ok(nameHasId('POST /loans (createLoan) 201', 'createLoan'));
  assert.ok(nameHasId('greet.sh: 例 ok', 'greet.sh'));
  assert.ok(!nameHasId('stock_movements: 列', 'stock'), 'stock は stock_movements に含まれるが、別の ID');
  assert.ok(!nameHasId('stock-receive-all: 例', 'stock-receive'));
  assert.ok(!nameHasId('createLoanDraft 201', 'createLoan'));
  assert.ok(!nameHasId('greetXsh', 'greet.sh'), '. は任意の 1 文字として扱わない');
  const els = [{ type: 'rdb-schema', id: 'stock_movements' }, { type: 'cli-command', id: 'stock-receive' }, { type: 'cli-command', id: 'stock-issue' }];
  const tests = [{ name: 'stock_movements > 列', status: 'passed' }, { name: 'stock-receive > 例 ok', status: 'skipped' }, { name: 'stock-receive > 例 2', status: 'failed' }];
  assert.deepEqual(matchContractElements(els, tests, 'passed'), { required: 3, missing: [{ type: 'cli-command', id: 'stock-receive' }, { type: 'cli-command', id: 'stock-issue' }], on_hold: [{ type: 'cli-command', id: 'stock-receive' }] });
  assert.deepEqual(matchContractElements(els, tests, 'present').missing, [{ type: 'cli-command', id: 'stock-issue' }], '保留でもテストがあればよい');
});

test('0.5.0 契約の要素の照合: 機能の受理 (既定) は、機能が使う要素ごとに通った契約テストを求める。保留のままなら落ちる。基盤の受理は、全要素に保留でもテストがあることまで', () => {
  const repo = delegatedRepo();
  // 機能の受理: コマンドの契約テストが保留のまま (外し忘れ) → 落ちる
  const held = run(repo, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(held.code, 1, held.out);
  assert.match(held.out, /FAIL contract .* — 通った契約テストが無い契約の要素: stock-receive \(契約テストの名前に要素の ID を入れる。保留 \(# TODO \/ # SKIP\) と飛ばしたテストは数えない\)/);
  assert.deepEqual(gateOf(repo, 'record-receipt', 'contract').contract_elements, {
    scope: 'uc', level: 'passed', checked: true, required: 2, missing: [{ type: 'cli-command', id: 'stock-receive' }], on_hold: [{ type: 'cli-command', id: 'stock-receive' }],
  });
  // 保留を外して通れば、機能の受理も通る
  put(repo, 'contract.tap', ['# Subtest: stock_movements', '    ok 1 - stock_movements: 列', '    1..1', 'ok 1 - stock_movements', '# Subtest: stock-receive', '    ok 1 - stock-receive: 例 ok', '    1..1', 'ok 2 - stock-receive', '1..2', ''].join('\n'));
  assert.equal(run(repo, ['--uc', 'record-receipt', '--only', 'contract']).code, 0);
  assert.deepEqual(gateOf(repo, 'record-receipt', 'contract').contract_elements.missing, []);
  // 中のテストにだけ保留を付けても、外側のまとまりが「通った」ことにはならない (試行で見つかった穴)
  put(repo, 'contract.tap', ['# Subtest: stock_movements', '    ok 1 - stock_movements: 列', '    1..1', 'ok 1 - stock_movements', '# Subtest: stock-receive', '    not ok 1 - 例 ok # TODO', '    1..1', 'ok 2 - stock-receive', '1..2', ''].join('\n'));
  assert.equal(run(repo, ['--uc', 'record-receipt', '--only', 'contract']).code, 1);
  // 基盤の受理: 契約のまとめの全要素 (stock-issue も) に、保留でもテストがあること
  const all = run(repo, ['--uc', 'bootstrap', '--only', 'contract', '--contract-elements', 'all', '--contract-tests', 'present']);
  assert.equal(all.code, 1, all.out);
  assert.match(all.out, /契約テストが無い契約の要素: stock-issue .*保留のテストは数える/);
  const ce = gateOf(repo, 'bootstrap', 'contract').contract_elements;
  assert.deepEqual([ce.scope, ce.level, ce.required], ['all', 'present', 3]);
  assert.deepEqual(ce.missing, [{ type: 'cli-command', id: 'stock-issue' }]);
  assert.deepEqual(ce.on_hold, [{ type: 'cli-command', id: 'stock-receive' }]);
  put(repo, 'contract.tap', ['# Subtest: stock_movements', '    ok 1 - 列', '    1..1', 'ok 1 - stock_movements', '# Subtest: stock-receive', '    not ok 1 - 例', '    1..1', 'ok 2 - stock-receive # TODO', '# Subtest: stock-issue', '    not ok 1 - 例', '    1..1', 'ok 3 - stock-issue # TODO', '1..3', ''].join('\n'));
  assert.equal(run(repo, ['--uc', 'bootstrap', '--only', 'contract', '--contract-elements', 'all', '--contract-tests', 'present']).code, 0);
  // 対応表に無い機能は、照合する要素が無い
  assert.equal(run(repo, ['--uc', 'other-uc', '--only', 'contract']).code, 0);
  assert.equal(gateOf(repo, 'other-uc', 'contract').contract_elements.required, 0);
  // 引数の誤り
  assert.equal(run(repo, ['--uc', 'x', '--contract-elements', 'some']).code, 2);
  assert.equal(run(repo, ['--uc', 'x', '--contract-tests', 'exists']).code, 2);
});

test('0.5.0 シナリオのゲート: タグに当たるシナリオが 0 本なら落とす (cucumber-js は 0 本でも exit 0 でレポートは [])。受入は api とブラウザの合計で数える', () => {
  const repo = delegatedRepo({ tables: [] });
  put(repo, 'uc-bdd.json', '[]');
  const zero = run(repo, ['--uc', 'record-receipt', '--only', 'uc-bdd']);
  assert.equal(zero.code, 1, zero.out);
  assert.match(zero.out, /FAIL uc-bdd .* — タグに当たるシナリオが 0 本 \(機能の slug record-receipt のタグ @uc:record-receipt が付いたシナリオが無いか、タグの打ち間違い\)/);
  put(repo, 'acceptance.json', '[]');
  assert.equal(run(repo, ['--uc', 'record-receipt', '--only', 'acceptance']).code, 1);
  // レポートが書かれなければ、数えられないので落とす
  put(repo, 'tools/scenarios.js', 'process.exit(0);\n');
  const none = run(repo, ['--uc', 'record-receipt', '--only', 'uc-bdd']);
  assert.equal(none.code, 1);
  assert.match(none.out, /シナリオのレポートが読めない \(uc_bdd: レポートが書かれていないか読めない\)/);
  const configPath = path.join(repo, '.distillery/config.yaml');
  put(repo, '.distillery/config.yaml', fs.readFileSync(configPath, 'utf8').replaceAll(' {report}', ''));
  for (const gate of ['uc-bdd', 'acceptance']) {
    const noOutputPath = run(repo, ['--uc', 'record-receipt', '--only', gate]);
    assert.equal(noOutputPath.code, 1);
    assert.match(noOutputPath.out, /シナリオのレポートが読めない/);
  }
  // ブラウザの受入がある構成: api が 0 本でも、ブラウザに 1 本あれば通る
  const both = makeRepo(['schema_version: "2.0"', 'tiers: []', 'commands:',
    '  acceptance_api: node -e "require(\'fs\').writeFileSync(process.argv[1], \'[]\')" {report}',
    '  acceptance_browser: node -e "require(\'fs\').writeFileSync(process.argv[1], JSON.stringify([{name:\'f\',elements:[{name:\'s\',steps:[{result:{status:\'passed\'}}]}]}]))" {report}',
    'capabilities:', '  browser: true'].join('\n'));
  assert.equal(run(both, ['--uc', 'x', '--only', 'acceptance']).code, 0);
});

test('機能と受入のゲートは、Cucumber JSON と TAP で通ったシナリオを数える', () => {
  const repo = delegatedRepo({ tables: [] });
  put(repo, 'tools/scenarios.js', "require('node:fs').copyFileSync('scenario.report', process.argv[3]);\n");
  const configPath = path.join(repo, '.distillery/config.yaml');
  const original = fs.readFileSync(configPath, 'utf8');
  for (const [format, report, code] of [
    ['cucumber-json', JSON.stringify([{ elements: [{ type: 'scenario', steps: [{ result: { status: 'skipped' } }] }] }]), 1],
    ['cucumber-json', JSON.stringify([{ elements: [{ type: 'background', steps: [{ result: { status: 'passed' } }] }, { type: 'scenario', steps: [] }] }]), 1],
    ['cucumber-json', JSON.stringify([{ elements: [{ type: 'scenario', steps: [{ result: { status: 'passed' } }] }] }]), 0],
    ['tap', 'TAP version 13\nok 1 - 保留 # SKIP\nnot ok 2 - 未着手 # TODO\n1..2\n', 1],
    ['tap', 'TAP version 13\nok 1 - 予約できる\n1..1\n', 0],
  ]) {
    put(repo, '.distillery/config.yaml', original.replaceAll('cucumber-json', format));
    put(repo, 'scenario.report', report);
    for (const gate of ['uc-bdd', 'acceptance']) {
      const result = run(repo, ['--uc', 'record-receipt', '--only', gate]);
      assert.equal(result.code, code, result.out);
      if (code) assert.match(result.out, /通ったシナリオが 0 本/);
    }
  }
});

test('0.5.0 --expect-red: テスト用の DB の用意と移行は「通ったティア」に数えない。用意が落ちたら red と認めない', () => {
  const repo = delegatedRepo();
  put(repo, 'contract.tap', ['# Subtest: stock_movements', '    not ok 1 - stock_movements: 列', '    1..1', 'not ok 1 - stock_movements', '1..1', ''].join('\n'));
  put(repo, 'tools/tap.js', "const fs=require('fs');fs.writeFileSync(process.argv[2],fs.readFileSync('contract.tap','utf8'));process.exit(1);\n");
  const red = run(repo, ['--uc', 'record-receipt', '--only', 'contract', '--expect-red', 'contract']);
  assert.equal(red.code, 0, red.out);
  assert.match(red.out, /red baseline confirmed \(tool: 1 failing test\(s\)\)/);
  put(repo, 'fail-db-prepare', '');
  const broken = run(repo, ['--uc', 'record-receipt', '--only', 'contract', '--expect-red', 'contract']);
  assert.equal(broken.code, 1);
  assert.match(broken.out, /red baseline needs the setup to pass, but failed: test_db_prepare/);
});

const TAP_ALL_OK = ['# Subtest: stock_movements', '    ok 1 - stock_movements: 列', '    1..1', 'ok 1 - stock_movements', '# Subtest: stock-receive', '    ok 1 - stock-receive: 例 ok', '    1..1', 'ok 2 - stock-receive', '1..2', ''].join('\n');

test('0.5.0 契約の要素の照合: 種類の違う要素で ID が重なっていたら、取り違えるので契約ゲートを落とす (外部レビュー 指摘 4)', () => {
  // 照合する要素どうしの重なり
  assert.deepEqual(duplicateElementIds([{ type: 'openapi', id: 'create' }, { type: 'cli-command', id: 'create' }, { type: 'rdb-schema', id: 'orders' }]), [{ id: 'create', types: ['cli-command', 'openapi'] }]);
  // 照合しない要素 (契約のまとめにあるが、その機能は使わない) との重なりも取り違える
  assert.deepEqual(duplicateElementIds([{ type: 'openapi', id: 'create' }], [{ type: 'cli-command', id: 'create' }, { type: 'cli-command', id: 'list' }]), [{ id: 'create', types: ['cli-command', 'openapi'] }]);
  assert.deepEqual(duplicateElementIds([{ type: 'openapi', id: 'create' }], [{ type: 'openapi', id: 'create' }, { type: 'cli-command', id: 'list' }]), [], '同じ種類の同じ要素は重なりではない');
  // 表とコマンドが同じ ID (stock-receive)。テストは 1 件だけで、両方に当たってしまう
  const repo = delegatedRepo({ tables: ['stock_movements', 'stock-receive'], uc: { tables: ['stock_movements'], commands: ['stock-receive'] } });
  put(repo, 'contract.tap', TAP_ALL_OK);
  const r = run(repo, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAIL contract .* — 種類の違う契約の要素で ID が重なっている: stock-receive \(cli-command と rdb-schema\)/);
  const ce = gateOf(repo, 'record-receipt', 'contract').contract_elements;
  assert.deepEqual(ce.duplicate_ids, [{ id: 'stock-receive', types: ['cli-command', 'rdb-schema'] }]);
  assert.deepEqual(ce.missing, [], 'テストは両方に当たるので、足りない要素には出ない (だから別に落とす)');
  // 基盤の受理 (全要素) でも同じ
  const all = run(repo, ['--uc', 'bootstrap', '--only', 'contract', '--contract-elements', 'all', '--contract-tests', 'present']);
  assert.equal(all.code, 1, all.out);
  assert.match(all.out, /ID が重なっている: stock-receive/);
  // 重なりが無ければ通り、記録に duplicate_ids を出さない
  const ok = delegatedRepo();
  put(ok, 'contract.tap', TAP_ALL_OK);
  assert.equal(run(ok, ['--uc', 'record-receipt', '--only', 'contract']).code, 0);
  assert.equal('duplicate_ids' in gateOf(ok, 'record-receipt', 'contract').contract_elements, false);
});

test('0.5.0 契約の要素の照合: 契約テストを回したのに照合できない (対応表・契約のまとめ・contracts/ が読めない) ときは通さない。契約を提供するティアが無い構成は今までどおり通す (外部レビュー 指摘 5)', () => {
  // 対応表が無い: 契約テストは通っているが、どの要素を確かめたか分からないので落とす
  const noIndex = delegatedRepo();
  put(noIndex, 'contract.tap', TAP_ALL_OK);
  fs.rmSync(path.join(noIndex, 'contracts/uc-index.yaml'));
  const a = run(noIndex, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(a.code, 1, a.out);
  assert.match(a.out, /FAIL contract .* — 契約の要素と契約テストを照合できない \(contracts\/uc-index\.yaml が無いか読めない\)/);
  assert.deepEqual(gateOf(noIndex, 'record-receipt', 'contract').contract_elements, { scope: 'uc', level: 'passed', checked: false, reason: 'contracts/uc-index.yaml が無いか読めない' });
  // 対応表が壊れている (版の欄が違う) ときも同じ
  const badIndex = delegatedRepo();
  put(badIndex, 'contract.tap', TAP_ALL_OK);
  put(badIndex, 'contracts/uc-index.yaml', 'schema_version: x\nucs: []\n');
  assert.equal(run(badIndex, ['--uc', 'record-receipt', '--only', 'contract']).code, 1);
  // 基盤の受理 (全要素): 実行設定にある契約の種類のまとめが無ければ、「要素 0 件」として通さない
  const noBundle = delegatedRepo();
  put(noBundle, 'contract.tap', ['# Subtest: stock_movements', '    ok 1 - 列', '    1..1', 'ok 1 - stock_movements', '1..1', ''].join('\n'));
  fs.rmSync(path.join(noBundle, 'contracts/generated/cli-command.bundle.yaml'));
  const b = run(noBundle, ['--uc', 'bootstrap', '--only', 'contract', '--contract-elements', 'all', '--contract-tests', 'present']);
  assert.equal(b.code, 1, b.out);
  assert.match(b.out, /照合できない \(契約のまとめが無いか読めない: contracts\/generated\/cli-command\.bundle\.yaml\)/);
  assert.equal(gateOf(noBundle, 'bootstrap', 'contract').contract_elements.checked, false);
  // contracts/ が丸ごと無い (DB の表も読めないので、テスト用の DB は用意しない)
  const noDir = delegatedRepo();
  put(noDir, 'contract.tap', TAP_ALL_OK);
  fs.rmSync(path.join(noDir, 'contracts'), { recursive: true });
  const c = run(noDir, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(c.code, 1, c.out);
  assert.match(c.out, /照合できない \(contracts\/ が無い\)/);
  // 契約を提供するティアが無い構成 (契約テストを回さない): 照合の対象が無いので、今までどおり通す
  const noProvider = makeRepo(['schema_version: "2.0"', 'tiers:', '  - id: tool', '    dir: tool', '    kind: cli', '    commands:', '      unit: node -e "process.exit(0)"', ''].join('\n'));
  const d = run(noProvider, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(d.code, 0, d.out);
  assert.deepEqual(gateOf(noProvider, 'record-receipt', 'contract').contract_elements, { scope: 'uc', level: 'passed', checked: false, reason: 'contracts/ が無い' });
  // 使う側のティアだけに絞った実行 (契約テストを回さない) も、落とさない (skipped のまま)
  const consumer = delegatedRepo();
  const cfg = path.join(consumer, '.distillery/config.yaml');
  fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/^tiers:\n/m, 'tiers:\n  - id: web\n    dir: web\n    kind: frontend\n    commands:\n      unit: node tools/probe.js unit\n'));
  fs.rmSync(path.join(consumer, 'contracts/uc-index.yaml'));
  run(consumer, ['--uc', 'record-receipt', '--only', 'contract', '--tiers', 'web']);
  assert.equal(gateOf(consumer, 'record-receipt', 'contract').status, 'skipped');
});

test('0.5.0 記録に残す出力から、ゲートが渡した環境変数 (テスト用の DB の接続先) の値を伏せる。4 文字未満の値は置き換えない (外部レビュー 指摘 7)', () => {
  assert.equal(redactEnv('connect postgresql://u:pw@db/t failed', { DATABASE_URL: 'postgresql://u:pw@db/t' }), 'connect <DATABASE_URL> failed');
  assert.equal(redactEnv('port 5432 / ssl y / yes', { PGPORT: '5432', PGSSL: 'y', A: 'yes' }), 'port <PGPORT> / ssl y / yes', '4 文字未満の値は、出力のあちこちに当たるので置き換えない');
  assert.equal(redactEnv('secret-long と secret', { SHORT: 'secret', LONG: 'secret-long' }), '<LONG> と <SHORT>', '長い値から置き換える');
  assert.equal(redactEnv('そのまま', null), 'そのまま');
  // 道具 (用意・契約テスト) が接続先を出力し、落ちたテストの名前にも入っている
  const repo = delegatedRepo();
  put(repo, 'tools/probe.js', "const fs=require('fs');const n=process.argv[2];console.log('connecting to '+process.env.DATABASE_URL);console.error('ERR '+process.env.DATABASE_URL);process.exit(fs.existsSync('fail-'+n)?1:0);\n");
  put(repo, 'tools/tap.js', "const fs=require('fs');console.log('using '+process.env.DATABASE_URL);fs.writeFileSync(process.argv[2],fs.readFileSync('contract.tap','utf8'));process.exit(1);\n");
  put(repo, 'contract.tap', ['TAP version 13', `not ok 1 - stock_movements: ${DB_URL} に接続できない`, 'ok 2 - stock-receive', '1..2', ''].join('\n'));
  const r = run(repo, ['--uc', 'record-receipt', '--only', 'contract']);
  assert.equal(r.code, 1, r.out);
  const gate = gateOf(repo, 'record-receipt', 'contract');
  const text = JSON.stringify(gate);
  assert.ok(!text.includes(DB_URL) && !text.includes('54329'), '記録 (gates.json) に接続先の値が残らない');
  assert.ok(!r.out.includes('54329'), '画面の出力にも残らない');
  assert.match(gate.jobs.find((j) => j.name === 'test_db_prepare').output_tail, /connecting to <DATABASE_URL>\nERR <DATABASE_URL>|ERR <DATABASE_URL>\nconnecting to <DATABASE_URL>/);
  const contract = gate.jobs.find((j) => j.name === 'contract');
  assert.match(contract.output_tail, /using <DATABASE_URL>/);
  assert.deepEqual(contract.failed_tests, ['stock_movements: <DATABASE_URL> に接続できない']);
  // 直して書くレポート (<名前>.json) にも、値を残さない (外部レビュー 2 回目 指摘 2)。元のレポート (コマンドが書いた .tap) はそのまま
  const reports = path.join(repo, '.distillery/runs/record-receipt/reports');
  const normalized = fs.readFileSync(path.join(reports, 'contract.tool.json'), 'utf8');
  assert.ok(!normalized.includes('54329'), normalized);
  assert.match(normalized, /stock_movements: <DATABASE_URL> に接続できない/);
  assert.ok(fs.readFileSync(path.join(reports, 'contract.tool.tap'), 'utf8').includes(DB_URL));
});

test('--trial: 記録を残さない試し回し。テスト用の DB の用意・接続先・停止は同じに回し、機能の実行の記録 (gates.json) には書かない', () => {
  const repo = delegatedRepo();
  // 先に、進行役の記録付きのゲート (単体) の証跡を作る
  assert.equal(run(repo, ['--uc', 'record-receipt', '--only', 'unit']).code, 0);
  const recorded = path.join(repo, '.distillery/runs/record-receipt/reports/gates.json');
  const before = fs.readFileSync(recorded, 'utf8');
  fs.rmSync(path.join(repo, 'gates.log'));
  // 担当の試し回し: 契約のゲートだけ、自ティアだけ
  const r = run(repo, ['--uc', 'record-receipt', '--tiers', 'tool', '--only', 'contract', '--contract-tests', 'present', '--trial']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /trial: 記録を残さない試し回し \(結果は \.distillery\/logs\/gate-trial-record-receipt-tool\/gates\.json\)/);
  assert.deepEqual(logOf(repo), [`db-prepare:${DB_URL}`, `db-migrate:${DB_URL}`, `contract:${DB_URL}`, `db-stop:${DB_URL}`], '用意 → 移行 → 契約テスト → 停止。接続先の環境変数はスクリプトが渡す');
  assert.equal(fs.readFileSync(recorded, 'utf8'), before, '記録付きのゲートの証跡を変えない');
  assert.ok(!fs.existsSync(path.join(repo, '.distillery/runs/record-receipt/reports/contract.tool.json')), 'レポートも記録の置き場に書かない');
  const trial = JSON.parse(fs.readFileSync(path.join(repo, '.distillery/logs/gate-trial-record-receipt-tool/gates.json'), 'utf8'));
  assert.equal(trial.trial, true);
  assert.equal(trial.gates.find((g) => g.name === 'contract').status, 'pass');
  assert.ok(fs.existsSync(path.join(repo, '.distillery/logs/gate-trial-record-receipt-tool/contract.tool.json')));
  // 落ちたときも、記録には残さない (終了コードと試し回しの gates.json で読む)
  put(repo, 'fail-db-migrate', '');
  assert.equal(run(repo, ['--uc', 'record-receipt', '--tiers', 'tool', '--only', 'contract', '--trial']).code, 1);
  assert.equal(fs.readFileSync(recorded, 'utf8'), before);
});

test('--trial --tiers: 契約の要素の照合も、そのティアが提供する分に絞る (提供するティアが複数ある機能でも、自ティアの試し回しが通る)。記録付きのゲートは --tiers を付けても絞らない', () => {
  const repo = delegatedRepo();
  // 提供するティアを 2 つにする: 表は tool、コマンド stock-receive は facade (コマンドの tier)
  const cfgPath = path.join(repo, '.distillery/config.yaml');
  const cfg = parseYaml(fs.readFileSync(cfgPath, 'utf8'));
  put(repo, 'tools/tap2.js', "const fs=require('fs');fs.appendFileSync('gates.log','contract-'+process.argv[3]+'\\n');fs.writeFileSync(process.argv[2],fs.readFileSync(process.argv[3]+'.tap','utf8'));\n");
  cfg.tiers[0].commands.contract = 'node tools/tap2.js {report} tool';
  cfg.tiers[0].provides = ['db'];
  cfg.tiers.push({ id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash', provides: ['cli'], commands: { unit: 'node tools/probe.js unit', contract: 'node tools/tap2.js {report} facade' }, reports: { contract: 'tap' } });
  cfg.contracts = [{ id: 'cli', type: 'cli-command', provider: 'facade', consumers: [] }, { id: 'db', type: 'rdb-schema', provider: 'tool', consumers: [] }];
  put(repo, '.distillery/config.yaml', stringifyYaml(cfg));
  put(repo, 'contracts/generated/cli-command.bundle.yaml', 'commands:\n  - name: stock-receive\n    tier: facade\n  - name: stock-issue\n    tier: facade\n');
  put(repo, 'tool.tap', ['TAP version 13', 'ok 1 - stock_movements: 列 quantity は integer で NOT NULL', '1..1', ''].join('\n'));
  put(repo, 'facade.tap', ['TAP version 13', 'ok 1 - stock-receive: 例 ok', '1..1', ''].join('\n'));
  const trialCe = (tier) => JSON.parse(fs.readFileSync(path.join(repo, `.distillery/logs/gate-trial-record-receipt-${tier}/gates.json`), 'utf8')).gates.find((g) => g.name === 'contract').contract_elements;
  // DB を持つティアの試し回し: 表だけを照合する (コマンドは facade が提供する)
  const tool = run(repo, ['--uc', 'record-receipt', '--tiers', 'tool', '--only', 'contract', '--trial']);
  assert.equal(tool.code, 0, tool.out);
  assert.deepEqual(trialCe('tool'), { scope: 'uc', level: 'passed', tiers: ['tool'], out_of_tiers: 1, checked: true, required: 1, missing: [], on_hold: [] });
  const facade = run(repo, ['--uc', 'record-receipt', '--tiers', 'facade', '--only', 'contract', '--trial']);
  assert.equal(facade.code, 0, facade.out);
  assert.deepEqual(trialCe('facade').required, 1);
  // 自ティアが提供する要素のテストが保留のままなら、試し回しでも落ちる
  put(repo, 'facade.tap', ['TAP version 13', 'ok 1 - stock-receive: 例 ok # TODO 実装の後で外す', '1..1', ''].join('\n'));
  const held = run(repo, ['--uc', 'record-receipt', '--tiers', 'facade', '--only', 'contract', '--trial']);
  assert.equal(held.code, 1, held.out);
  assert.deepEqual(trialCe('facade').missing, [{ type: 'cli-command', id: 'stock-receive' }]);
  put(repo, 'facade.tap', ['TAP version 13', 'ok 1 - stock-receive: 例 ok', '1..1', ''].join('\n'));
  // 記録付きのゲート: --tiers で 1 ティアに絞っても、機能が使う要素をすべて照合する (ティアを絞って、照合を飛ばせない)
  const recorded = run(repo, ['--uc', 'record-receipt', '--tiers', 'tool', '--only', 'contract']);
  assert.equal(recorded.code, 1, recorded.out);
  const ce = gateOf(repo, 'record-receipt', 'contract').contract_elements;
  assert.deepEqual({ required: ce.required, missing: ce.missing, tiers: ce.tiers }, { required: 2, missing: [{ type: 'cli-command', id: 'stock-receive' }], tiers: undefined });
  // 記録付きで全ティアなら通る
  assert.equal(run(repo, ['--uc', 'record-receipt', '--only', 'contract']).code, 0);
  assert.equal(gateOf(repo, 'record-receipt', 'contract').contract_elements.required, 2);
});
