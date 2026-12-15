'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const validator = 'd2-implement/scripts/validateAssumptions.js';
const { stringifyYaml } = require(path.join(skills, 'd2-common/scripts/lib/yaml'));

test('受入基準 0 件の機能をゲートから一括チェックまで通す。理由を外すと受入 0 本で落ちる', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-no-acceptance-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  function write(rel, value) {
    const file = path.join(cwd, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  }
  function run(exe, args, code = 0) {
    const r = spawnSync(exe, args, { cwd, encoding: 'utf8', env: { ...process.env, D2_SKILLS: skills } });
    assert.equal(r.status, code, r.stdout + r.stderr);
    return r.stdout + r.stderr;
  }
  const node = (script, args = [], code = 0) => run(process.execPath, [path.resolve(skills, script), ...args], code);
  const slug = 'assign-default';
  const ucPath = 'docs/requirements/use-cases.yaml';
  const prefix = `.distillery/runs/${slug}`;
  const gatePath = `${prefix}/reports/gates.json`;
  const uc = { slug, business: '設定', buc: '初期化', uc: '既定の設定', spec_ids: [], acceptance_ids: [], no_acceptance_reason: '既定値の割り当てだけ', tiers: ['api'], status: 'done' };
  const gates = (args = [], code = 0) => node('d2-common/scripts/runGates.js', ['--uc', slug, '--tiers', 'api', ...args], code);
  const strict = (code = 0) => node('d2-common/scripts/prTrailers.js', ['--run', prefix, '--strict'], code);
  const asBuilt = 'docs/as-built/設定/既定の設定/index.md';
  run('git', ['init', '-q', '-b', 'main']);
  write(ucPath, { use_cases: [uc] });
  write('docs/requirements/requirements.yaml', { requirements: [] });
  write('.distillery/config.yaml', {
    tiers: [{ id: 'api', dir: 'api', commands: { lint: 'node -e "process.exit(0)"', unit: 'node -e "process.exit(0)"' } }],
    commands: { uc_bdd: 'node scenarios.cjs bdd {slug} {report}', acceptance_api: 'node scenarios.cjs acceptance {slug} {report}' },
  });
  const featurePath = 'features/settings/assign-default.feature';
  const featureHeader = `@uc:${slug}\nFeature: 既定の設定\n`;
  const feature = `${featureHeader}  Scenario: 既定値を割り当てる\n`;
  write(featurePath, feature);
  write('scenarios.cjs', `const fs = require('node:fs');
const [kind, slug, report] = process.argv.slice(2);
fs.appendFileSync('ran.log', kind + ' ' + slug + '\\n');
if (report) fs.writeFileSync(report, JSON.stringify(kind === 'acceptance' || fs.existsSync('empty-bdd') ? [] : [
  { name: '既定の設定', elements: [{ type: 'scenario', name: '既定値を割り当てる', steps: [{ result: { status: 'passed' } }] }] },
]));
`);
  write(`${prefix}/events.jsonl`, `${JSON.stringify({ type: 'review_approved', slug, assumption_decisions: [] })}\n`);
  run('git', ['add', '-A']);
  run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture']);

  gates();
  gates(); // 取り込みの前と同じ引数で、全段を回し直す。
  gates(['--check-record']);
  const record = JSON.parse(fs.readFileSync(path.join(cwd, gatePath), 'utf8'));
  const acceptance = record.gates.find(g => g.name === 'acceptance');
  assert.equal(acceptance.status, 'not_applicable');
  assert.equal(acceptance.note, uc.no_acceptance_reason);
  assert.deepEqual(acceptance.jobs, []);

  const assumptions = `${prefix}/attempt-1/assumptions.api.yaml`;
  const findings = `${prefix}/attempt-1/findings.api.yaml`;
  const id = ['--uc', slug, '--tier', 'api', '--attempt', '1'];
  const identity = { schema_version: '2.0', uc: slug, tier: 'api', attempt: 1 };
  write(assumptions, { ...identity, extraction: { candidate_count: 0, excluded_as_explicit: 0, recorded_count: 0 }, assumptions: [] });
  const { sha256 } = JSON.parse(node(validator, ['record', assumptions, ...id]));
  const verified = {
    ...identity, verified_at: '2026-12-16T00:00:00Z', assumptions_sha256: sha256,
    gates_read: Object.fromEntries(record.gates.map(g => [g.name, g.status])),
    viewpoints_checked: { uc_intent: { status: 'done' }, assumption_conformance: { status: 'done' } },
    findings: [], summary: { blocker: 0, major: 0, minor: 0, info: 0 }, assumption_verdicts: [],
    assumption_verdicts_summary: { consistent: 0, spec_absent: 0, contradicts: 0, unlisted: 0 },
  };
  write(findings, verified);
  const verdicts = (code = 0) => node(validator, ['verdicts', findings, '--assumptions', assumptions, ...id], code);
  verdicts();
  const reportedPass = { ...verified, gates_read: { ...verified.gates_read, acceptance: 'pass' } };
  write(findings, reportedPass);
  assert.match(verdicts(1), /gates_read\.acceptance.*not_applicable/);
  const passRecord = { ...record, gates: record.gates.map(g => g === acceptance ? { ...g, status: 'pass' } : g) };
  write(gatePath, passRecord);
  assert.match(verdicts(1), /gates_read\.acceptance/);
  write(ucPath, { use_cases: [{ ...uc, spec_ids: ['SPEC-001-01'], acceptance_ids: ['SPEC-001-01-1'], no_acceptance_reason: undefined }] });
  verdicts();
  fs.unlinkSync(path.join(cwd, gatePath));
  assert.match(verdicts(1), /gates_read\.acceptance/);
  write(ucPath, { use_cases: [uc] });
  write(gatePath, record);
  write(findings, verified);
  // 本番の取り込み検査には、先に生成される as-built のファイルが必要。
  const extract = () => node('d2-asbuilt/scripts/extractAsBuilt.js', ['--run', prefix]);
  write(`${prefix}/reports/acceptance-api.json`, [{ name: '古い受入', elements: [{ type: 'scenario', name: '古い証跡', steps: [{ result: { status: 'failed' } }] }] }]);
  extract();
  const md = fs.readFileSync(path.join(cwd, asBuilt), 'utf8');
  assert.match(md, /4 段 pass \/ 受入は対象なし \(既定値の割り当てだけ\)/);
  assert.doesNotMatch(md, /古い証跡/);
  assert.match(strict(), /acceptance=not_applicable/);
  const entry = () => JSON.parse(fs.readFileSync(path.join(cwd, 'docs/as-built/_system/traceability-index.json'), 'utf8')).ucs[slug];
  assert.equal(entry().gates, 'pass');
  assert.equal(entry().gates_complete, true);
  gates(['--only', 'acceptance']);
  gates(['--check-record']);
  const afterPartial = () => JSON.parse(fs.readFileSync(path.join(cwd, gatePath), 'utf8'));
  assert.deepEqual(afterPartial().gates.find(g => g.name === 'uc-bdd'), record.gates.find(g => g.name === 'uc-bdd'));
  write(gatePath, { ...record, uc: 'another-uc' });
  gates(['--check-record'], 1);
  gates(['--only', 'acceptance']);
  assert.equal(afterPartial().uc, slug);
  assert.equal(afterPartial().all_recorded, false);
  assert.deepEqual(afterPartial().gates.filter(g => g.name !== 'acceptance').map(g => g.status), Array(4).fill('missing'));
  gates(['--check-record'], 1);
  strict(1);
  extract();
  assert.equal(entry().gates, 'partial');
  write(gatePath, record);
  const regular = { ...uc, spec_ids: ['SPEC-001-01'], acceptance_ids: ['SPEC-001-01-1'], no_acceptance_reason: undefined };
  // 同じ記録を取り込み、検証、実装の記録、ゲート記録の確認へ渡す。
  for (const [row, evidence, status] of [
    [uc, record, 0],
    [uc, { ...record, all_recorded: false }, 1],
    [uc, { ...record, gates: [] }, 1],
    [regular, { ...passRecord, uc: 'another-uc' }, 1],
    [regular, passRecord, 0],
  ]) {
    write(ucPath, { use_cases: [row] });
    write(gatePath, evidence);
    write(findings, row === uc ? verified : reportedPass);
    const trailers = strict(status);
    if (status) assert.match(trailers, /gates.json: ゲート記録の不一致/);
    gates(['--check-record'], status);
    verdicts(status);
    extract();
    assert.equal(entry().gates, status === 0 ? 'pass' : 'inconsistent');
    assert.equal(entry().gates_complete, status === 0);
  }
  for (const [rows, status] of [[[regular], 0], [[], 1], [[regular, regular], 1]]) {
    write(ucPath, { use_cases: rows });
    write(gatePath, passRecord);
    write(findings, reportedPass);
    assert.equal(gates(['--check-record'], status).includes('ゲートの記録を確認した'), status === 0);
    assert.equal(strict(status).includes('ゲート記録の不一致'), status === 1);
    verdicts(status);
    extract();
    assert.equal(entry().gates, status === 0 ? 'pass' : 'inconsistent');
    assert.equal(entry().gates_complete, status === 0);
  }
  write(ucPath, { use_cases: [uc] });
  write(findings, verified);
  for (const invalid of [
    { ...record, uc: 'another-uc' },
    { ...record, gates: record.gates.map(g => g === acceptance ? { ...g, status: 'skipped' } : g) },
  ]) {
    write(gatePath, invalid);
    gates(['--check-record'], 1);
    strict(1);
    extract();
    const summary = fs.readFileSync(path.join(cwd, asBuilt), 'utf8').split('\n').find(l => l.startsWith('| ゲート |'));
    assert.match(summary, /ゲート記録の不一致/);
    assert.equal(entry().gates, 'inconsistent');
    assert.equal(entry().gates_complete, false);
  }
  write(gatePath, record);
  write(`${prefix}/stages/deliver.done.yaml`, '{}');
  node('d2-foundation/scripts/genCheck.js');
  const check = (code = 0) => run(process.execPath, ['scripts/check.mjs', '--mode', 'ci', '--only', 'test'], code);
  const log = () => fs.readFileSync(path.join(cwd, 'ran.log'), 'utf8');
  const beforeCheck = log();
  assert.match(check(), /acceptance assign-default: skip \(対象なし/);
  assert.equal(log(), `${beforeCheck}bdd ${slug}\n`);
  write(featurePath, featureHeader);
  assert.match(check(1), /取り込み済みの機能のシナリオが無い: assign-default/);
  write(featurePath, feature);

  write(gatePath, { ...record, gates: record.gates.map(g => g === acceptance ? { ...g, note: '古い理由' } : g) });
  gates(['--check-record'], 1);
  assert.match(strict(1), /acceptance=not_applicable/);
  assert.match(verdicts(1), /gates_read\.acceptance/);

  write('empty-bdd', '');
  assert.match(gates(['--only', 'uc-bdd'], 1), /シナリオが 0 本/);
  fs.unlinkSync(path.join(cwd, 'empty-bdd'));
  write(gatePath, record);
  write(ucPath, { use_cases: [{ ...uc, no_acceptance_reason: '' }] });
  gates(['--check-record'], 1);
  assert.match(strict(1), /acceptance=not_applicable/);
  assert.match(verdicts(1), /gates_read\.acceptance/);
  extract();
  assert.match(fs.readFileSync(path.join(cwd, asBuilt), 'utf8'), /\*\*fail\*\* \(落ちた段: acceptance\)/);
  assert.match(gates(['--only', 'acceptance'], 1), /シナリオが 0 本/);
  assert.match(check(1), /取り込み済みの機能の受入のシナリオが無い/);

  const ucYaml = stringifyYaml({
    version: '1.0', system_name: '設定', use_cases: [{ ...uc, uc_id: 'aabbccdd', actors: [], no_acceptance_reason: undefined }],
  });
  const validate = (code = 0) => node('d2-requirements/scripts/validateUseCases.js', [ucPath], code);
  for (const reason of ['# 後で記入', '"" # "TBD"', "' ' # 'TBD'", 'null', 'Null', 'NULL', '~']) {
    write(ucPath, `${ucYaml}\n    no_acceptance_reason: ${reason}\n`);
    assert.match(validate(1), /no_acceptance_reason/, reason);
    assert.match(gates(['--only', 'acceptance'], 1), /シナリオが 0 本/, reason);
    assert.match(check(1), /取り込み済みの機能の受入のシナリオが無い/, reason);
  }

  write(ucPath, `${ucYaml}\n    no_acceptance_reason: "# 記号を割り当てるだけ"\n`);
  assert.match(validate(), /PASS/);
  gates(['--only', 'acceptance']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, gatePath), 'utf8')).gates.find(g => g.name === 'acceptance').note, '# 記号を割り当てるだけ');
  assert.match(check(), /対象なし: # 記号を割り当てるだけ/);
  const checkScenario = (code = 0) => JSON.parse(node('d2-implement/scripts/checkScenario.js', [
    featurePath, '--use-cases', ucPath, '--requirements', 'docs/requirements/requirements.yaml', '--uc', slug,
  ], code));
  assert.equal(checkScenario().ok, true);
  write(featurePath, feature.replace('  Scenario:', '  @acceptance\n  Scenario:'));
  assert.match(checkScenario(1).errors.join('\n'), /対応する @acceptance:.*がありません/);
  write(featurePath, feature);

  write(ucPath, { use_cases: [uc, { ...uc, no_acceptance_reason: undefined }] });
  write(gatePath, record);
  extract();
  assert.equal(entry().gates, 'fail');
  assert.match(strict(1), /gates.json: ゲート記録の不一致/);
  assert.match(gates(['--only', 'acceptance'], 1), /シナリオが 0 本/);
  assert.match(check(1), /取り込み済みの機能の受入のシナリオが無い/);
});
