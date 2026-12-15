'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');

test('機能の仕様一覧に無い仕様の受入基準を、要求から受入ゲートと追跡表まで使える', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-acceptance-assignment-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  function write(rel, data) {
    const file = path.join(cwd, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  }
  function run(script, args = [], code = 0) {
    const r = spawnSync(process.execPath, [path.resolve(skills, script), ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, D2_SKILLS: skills },
    });
    assert.equal(r.status, code, r.stdout + r.stderr);
    return r.stdout;
  }
  const slug = 'book-room';
  const spec = 'SPEC-010-01';
  const assigned = 'SPEC-020-01-1';
  const feature = `features/rooms/${slug}.feature`;
  const ucPath = 'docs/requirements/use-cases.yaml';
  const reqPath = 'docs/requirements/requirements.yaml';
  const runDir = `.distillery/runs/${slug}`;
  const uc = { uc_id: 'aabbccdd', slug, business: '予約', buc: '部屋を使う', uc: '部屋を予約する', spec_ids: [spec], actors: [], status: 'done' };
  const assign = id => write(ucPath, { version: '1.0', system_name: '会議室予約', use_cases: [{ ...uc, acceptance_ids: [id] }] });
  const bdd = id => write(feature, `@uc:${slug}\nFeature: 部屋の予約\n  @acceptance @acceptance:${id}\n  Scenario: 利用履歴を残す\n    Then 予約が利用履歴に記録される\n`);
  const validate = (code = 0) => run('d2-requirements/scripts/validateUseCases.js', [ucPath, reqPath], code);
  const check = (code = 0) => JSON.parse(run('d2-implement/scripts/checkScenario.js', [feature, '--use-cases', ucPath, '--requirements', reqPath, '--uc', slug], code));
  const gate = (code = 0) => run('d2-common/scripts/runGates.js', ['--uc', slug, '--only', 'acceptance'], code);

  write(reqPath, { requirements: [{ specifications: [
    { id: spec, acceptance_criteria: ['空室を予約できる'] },
    { id: 'SPEC-020-01', acceptance_criteria: ['予約が利用履歴に記録される'] },
  ] }] });
  write('.distillery/config.yaml', { commands: {
    uc_bdd: 'node acceptance.cjs {slug} {report}',
    acceptance_api: 'node acceptance.cjs {slug} {report}',
  } });
  write('acceptance.cjs', `const fs = require('node:fs');
const path = require('node:path');
const { parseFeature } = require(path.join(process.env.D2_SKILLS, 'd2-common/scripts/lib/gherkin'));
const [slug, report] = process.argv.slice(2);
const feature = parseFeature(fs.readFileSync('features/rooms/' + slug + '.feature', 'utf8'));
const elements = feature.scenarios.flatMap(s => {
  const tags = [...feature.tags, ...s.tags];
  if (!tags.includes('@acceptance') || !tags.includes('@uc:' + slug)) return [];
  return [{ name: s.name, type: 'scenario', tags: tags.map(name => ({ name })), steps: s.steps.map(step => ({ name: step.text, result: { status: 'passed' } })) }];
});
if (report) fs.writeFileSync(report, JSON.stringify([{ name: feature.name, elements }]));
`);
  assign(assigned);
  bdd(assigned);
  assert.deepEqual(check().covered, [assigned]);
  assert.match(gate(), /PASS acceptance/);
  run('d2-asbuilt/scripts/extractAsBuilt.js', ['--run', runDir]);
  const index = JSON.parse(fs.readFileSync(path.join(cwd, 'docs/as-built/_system/traceability-index.json'), 'utf8'));
  assert.deepEqual(index.ucs[slug].spec_ids, [spec]);
  assert.deepEqual(index.acceptance, { [assigned]: { ucs: [slug], scenarios: ['利用履歴を残す'] } });
  const asBuilt = fs.readFileSync(path.join(cwd, 'docs/as-built/予約/部屋を予約する/index.md'), 'utf8');
  assert.match(asBuilt, /SPEC-020-01-1.*予約が利用履歴に記録される/);
  write(`${runDir}/stages/deliver.done.yaml`, '{}');
  run('d2-foundation/scripts/genCheck.js');
  const all = run(path.join(cwd, 'scripts/check.mjs'), ['--mode', 'ci', '--only', 'test']);
  assert.match(all, /\[test\] acceptance book-room: node acceptance\.cjs/);

  write(feature, `@uc:${slug}\nFeature: 部屋の予約\n  Scenario: 部屋を予約する\n    Then 予約が記録される\n`);
  assert.match(gate(1), /シナリオが 0 本/);
  const unknown = 'SPEC-020-01-2';
  assign(unknown);
  bdd(unknown);
  assert.deepEqual(check(1).unknown_tags, [`@acceptance:${unknown}`]);
  assert.match(validate(1), /SPEC-020-01-2 の連番が範囲外/);
  assign(assigned);
  bdd(assigned);
  assert.match(validate(), /PASS/);

  const separate = 'features/acceptance/else.feature';
  const tagged = fs.readFileSync(path.join(cwd, feature), 'utf8');
  write(feature, `@uc:${slug}\nFeature: 部屋の予約\n  Scenario: 部屋を予約する\n    Then 予約が記録される\n`);
  write(separate, tagged.replace(`@uc:${slug}`, '@uc:another-uc'));
  assert.deepEqual(check(1).missing.map(item => item.tag), [`@acceptance:${assigned}`]);
  write(separate, tagged);
  const covered = check();
  assert.deepEqual(covered.covered, [assigned]);
  assert.ok(covered.files.includes(separate));
});
