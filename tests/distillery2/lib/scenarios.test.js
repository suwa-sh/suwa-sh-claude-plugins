'use strict';
/**
 * シナリオの置き場 (testing.scenarios) を実行設定から引く (0.5.0)。
 * 既定の置き場では 0.4.0 までと同じに動き、取り込んだプロジェクトの形 (機能のシナリオと受入のシナリオが別のフォルダ、
 * 1 つの受入のシナリオに複数の @uc:、受入基準の単位の割り当て、受入基準 0 件の機能) でも、網羅の検査・承認の指紋・変更の検出・段の判定が動く。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const sc = require(path.join(SKILLS, 'd2-common/scripts/lib/scenarios'));
const rs = require(path.join(SKILLS, 'd2-common/scripts/lib/runState'));
const { parseYaml, stringifyYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));
const { parseFeature } = require(path.join(SKILLS, 'd2-common/scripts/lib/gherkin'));
const { check } = require(path.join(SKILLS, 'd2-implement/scripts/checkScenario'));
const { countWithoutScenarios } = require(path.join(SKILLS, 'd2-adopt/scripts/lib/scenarios'));
const { stageOfPath } = require(path.join(SKILLS, 'd2-common/scripts/resumeAfterUpstream'));
const { generatorsFor } = require(path.join(SKILLS, 'd2-common/scripts/lib/generators'));
const FB = path.join(SKILLS, 'd2-common/scripts/feedbackBatch.js');

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/** 取り込んだプロジェクトの置き場 (題材の形) */
const IMPORTED = {
  uc: 'features/uc/<slug>.feature',
  acceptance: ['features/atdd/**/*.feature'],
  steps: 'features/uc/steps/<slug>.steps.js',
  acceptance_steps: 'features/atdd/steps/<slug>.steps.js',
  acceptance_first: true,
};
const CLI_TIERS = [{ id: 'facade', kind: 'cli', lang: 'bash', dir: 'facade' }];

test('網羅・承認・一括チェック・乗り換えの不足件数では Feature と Scenario のタグを数える', async (t) => {
  const { root } = makeRepo({ git: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const rel = 'features/atdd/SPEC-001-01.feature';
  const file = path.join(root, rel);
  const outline = 'Feature: 受入\n  Scenario Outline: 設定する\n    Then <結果>\n';
  const examples = '    Examples:\n      | 結果 |\n      | 完了 |\n';
  const tags = '@uc:configure @acceptance @acceptance:SPEC-001-01-1';
  const req = { requirements: [{ specifications: [{ id: 'SPEC-001-01', acceptance_criteria: ['設定する'] }] }] };
  const requirements = path.join(root, 'docs/requirements/requirements.yaml');
  fs.writeFileSync(requirements, stringifyYaml(req));
  const useCases = path.join(root, 'docs/requirements/use-cases.yaml');
  fs.writeFileSync(useCases, USE_CASES.replace('[SPEC-001-01-1, SPEC-001-01-2]', '[SPEC-001-01-1]'));
  const layout = sc.loadScenarios(root);
  fs.unlinkSync(path.join(root, 'features/atdd/SPEC-002-01.feature'));
  fs.unlinkSync(file);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('add', '-A');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', '比較元');
  const base = git('rev-parse', 'HEAD');
  const run = rs.openRun(root, 'configure');
  const feature = path.join(root, 'features/uc/configure.feature');
  const { buildPlan, renderCheck } = require(path.join(SKILLS, 'd2-foundation/scripts/genCheck'));
  const script = renderCheck(buildPlan({}));
  const finder = script.slice(script.indexOf('const SCENARIO_HEAD'), script.indexOf('// generate:'));
  const tagSlugs = require('node:vm').runInNewContext(finder + '\ntagSlugs', {
    DOC_FENCES: [],
    fs: {
      readdirSync: (p, opts) => fs.readdirSync(path.join(root, p), opts),
      readFileSync: (p, enc) => fs.readFileSync(path.join(root, p), enc),
    },
  });
  const candidates = { root: 'features/atdd', include: '\\.feature$', exclude: [] };
  for (const [name, content, expected] of [
    ['例のタグだけ', outline + '    ' + tags + '\n' + examples, false],
    ['別々の例の組み合わせ', outline + '    @uc:configure\n' + examples
      + '    @uc:define @acceptance @acceptance:SPEC-001-01-1\n' + examples, false],
    ['Scenario のタグ', outline.replace('  Scenario', '  ' + tags + '\n  Scenario') + examples, true],
    ['Feature のタグ', tags + '\n' + outline + examples, true],
  ]) await t.test(name, () => {
    fs.writeFileSync(file, content);
    const result = check({ files: [feature], root, base, useCases, requirements });
    assert.deepEqual({
      covered: result.covered, ok: result.ok,
      approval: Boolean(rs.scenarioApprove(run, feature).acceptance[rel]),
      batch: tagSlugs(candidates, { scenariosOnly: true }).slugs.includes('configure'),
      missing: countWithoutScenarios(layout, [[rel, content]], req),
    }, { covered: expected ? ['SPEC-001-01-1'] : [], ok: expected, approval: expected,
      batch: expected, missing: expected ? 0 : 1 });
  });
});

test('既定の受入探索はリポ内ファイルへのリンクを含め、リポ外へのリンクは理由を示す', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scenario-links-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'repo');
  const dir = path.join(root, 'features/acceptance');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, 'shared.feature'), 'Feature: 共通\n  Scenario: 共通の例\n');
  const rel = 'features/acceptance/shared.feature';
  fs.symlinkSync('../../shared.feature', path.join(root, rel));
  const layout = sc.loadScenarios(root);
  assert.equal(layout.acceptance_first, false);
  assert.deepEqual(sc.acceptanceFeatureFiles(root, layout), [rel]);
  fs.writeFileSync(path.join(parent, 'outside.feature'), 'Feature: 外部\n');
  fs.symlinkSync('../../../outside.feature', path.join(root, 'features/acceptance/outside.feature'));
  assert.throws(() => sc.acceptanceFeatureFiles(root, layout), /リポの外.*features\/acceptance\/outside\.feature/);
});

test('受入のフォルダのリンクはリポ内を探索し、範囲外と循環を拒む', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-acceptance-directory-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'repo');
  const shared = path.join(root, 'shared');
  fs.mkdirSync(shared, { recursive: true });
  fs.mkdirSync(path.join(root, 'features'));
  fs.writeFileSync(path.join(shared, 'case.feature'), 'Feature: 共通\n');
  const link = path.join(root, 'features/acceptance');
  fs.symlinkSync('../shared', link);
  const layout = sc.loadScenarios(root);
  assert.equal(layout.acceptance_first, false);
  assert.deepEqual(sc.acceptanceFeatureFiles(root, layout), ['features/acceptance/case.feature']);
  fs.symlinkSync('.', path.join(shared, 'loop'));
  assert.throws(() => sc.acceptanceFeatureFiles(root, layout), /循環.*features\/acceptance\/loop/);
  fs.unlinkSync(link);
  fs.symlinkSync('../..', link);
  assert.throws(() => sc.acceptanceFeatureFiles(root, layout), /リポの外.*features\/acceptance/);
});

const USE_CASES = `use_cases:
  - business: 適用構成業務
    uc: 設定する
    slug: configure
    status: done
    spec_ids: [SPEC-001-01]
    acceptance_ids: [SPEC-001-01-1, SPEC-001-01-2]
  - business: 適用構成業務
    uc: 定義する
    slug: define
    status: done
    spec_ids: [SPEC-001-01, SPEC-002-01]
    acceptance_ids: [SPEC-001-01-2, SPEC-002-01-1]
  - business: 運用業務
    uc: 片付ける
    slug: housekeep
    status: done
    spec_ids: [SPEC-002-01]
    acceptance_ids: []
    no_acceptance_reason: 受入基準は定義する機能で確かめる
`;
const REQUIREMENTS = `requirements:
  - id: REQ-001
    specifications:
      - id: SPEC-001-01
        acceptance_criteria:
          - "Given a When b Then c1"
          - "Given a When b Then c2"
          - "Given a When b Then c3"
      - id: SPEC-002-01
        acceptance_criteria:
          - "Given d When e Then f"
`;
const ucFeature = (slug) => `@uc:${slug}\nFeature: ${slug}\n\n  Scenario: ${slug} の正常系\n    Given 前提\n    When 操作\n    Then 結果\n`;
const ATDD_1 = `Feature: SPEC-001-01

  @atdd_SPEC-001-01-1 @uc:configure @acceptance @acceptance:SPEC-001-01-1
  Scenario: SPEC-001-01-1
    Given a
    When b
    Then c1

  @atdd_SPEC-001-01-2 @uc:configure @uc:define @acceptance @acceptance:SPEC-001-01-2
  Scenario: SPEC-001-01-2
    Given a
    When b
    Then c2

  @atdd_SPEC-001-01-3 @acceptance @acceptance:SPEC-001-01-3
  Scenario: SPEC-001-01-3
    Given a
    When b
    Then c3
`;
const ATDD_2 = `Feature: SPEC-002-01

  @atdd_SPEC-002-01-1 @uc:define @acceptance @acceptance:SPEC-002-01-1
  Scenario: SPEC-002-01-1
    Given d
    When e
    Then f
`;

function makeRepo({ scenarios = IMPORTED, git = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scenarios-'));
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  const declared = { steps: 'javascript', ...(scenarios ? { scenarios } : {}) };
  const t = sc.testingForConfig(declared);
  w('.distillery/config.yaml', stringifyYaml({ schema_version: '2.0', docs_root: 'docs', tiers: CLI_TIERS, contracts: [], capabilities: { browser: false }, testing: t }));
  w('docs/requirements/use-cases.yaml', USE_CASES);
  w('docs/requirements/requirements.yaml', REQUIREMENTS);
  for (const slug of ['configure', 'define', 'housekeep']) w(`features/uc/${slug}.feature`, ucFeature(slug));
  w('features/atdd/SPEC-001-01.feature', ATDD_1);
  w('features/atdd/SPEC-002-01.feature', ATDD_2);
  w('features/uc/steps/configure.steps.js', '// step\n');
  w('features/atdd/steps/configure.steps.js', '// step\n');
  if (git) {
    for (const slug of ['configure', 'define', 'housekeep']) rs.markDone(rs.openRun(root, slug), 'deliver', { squash: 'x' });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: root });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: root });
  }
  return { root, w };
}
const edit = (root, rel, from, to) => {
  const p = path.join(root, rel);
  const text = fs.readFileSync(p, 'utf8');
  assert.ok(text.includes(from), `${rel} に ${from} がある`);
  fs.writeFileSync(p, text.replace(from, to));
};
const checkUc = (root, slug) => check({
  files: [path.join(root, `features/uc/${slug}.feature`)], uc: slug, root,
  useCases: path.join(root, 'docs/requirements/use-cases.yaml'), requirements: path.join(root, 'docs/requirements/requirements.yaml'),
});

test('既定の置き場: 設定に欄が無ければ 0.4.0 までの置き場で、既定と同じ値を書いても設定に出ない', () => {
  const def = sc.scenariosOf({});
  assert.deepEqual(def, {
    uc: 'features/<業務>/<slug>.feature', acceptance: ['features/acceptance/**/*.feature'],
    steps: 'features/step_definitions/<slug>.steps.ts', acceptance_steps: 'features/step_definitions/<slug>.steps.ts',
    support: ['features/support/**'], acceptance_first: false, custom: false,
  });
  assert.equal(sc.scenariosOf({ testing: { steps: 'javascript' } }).steps, 'features/step_definitions/<slug>.steps.js', 'step の言語で拡張子が決まる');
  // ティアの言語からは決めない: 設定の testing.steps だけを見る (bash のティアでも、typescript のティアでも同じ)
  for (const lang of ['bash', 'typescript', 'go']) assert.equal(sc.scenariosOf({ tiers: [{ id: 'a', lang }], testing: { steps: 'javascript' } }).steps, 'features/step_definitions/<slug>.steps.js', lang);
  // step 定義の置き場が決まっていない決定の記録は、設定にしない (既定で補わない)
  assert.throws(() => sc.testingForConfig(null), /step 定義の置き場が決まっていない/);
  assert.throws(() => sc.testingForConfig({ scenarios: { uc: 'features/uc/<slug>.feature' } }), /step 定義の置き場が決まっていない/);
  assert.deepEqual(sc.testingForConfig({ steps: 'typescript' }), { steps: 'typescript' });
  const sameAsDefault = { scenarios: { uc: 'features/<業務>/<slug>.feature', acceptance: ['features/acceptance/**/*.feature'], steps: 'features/step_definitions/<slug>.steps.ts', support: ['features/support/**'], acceptance_first: false } };
  assert.deepEqual(sc.testingForConfig({ steps: 'typescript', ...sameAsDefault }), { steps: 'typescript' }, '既定と同じ置き場は書かない');
  assert.deepEqual(sc.testingForConfig({ steps: 'typescript', scenarios: { uc: 'features/uc/<slug>.feature' } }), { steps: 'typescript', scenarios: { uc: 'features/uc/<slug>.feature' } }, '既定と違う欄だけが出る');
  // step の言語を書かず、置き場のひな形で決める (TypeScript・JavaScript 以外の step 定義)
  assert.deepEqual(sc.testingForConfig({ scenarios: { steps: 'features/steps/<slug>_steps.py' } }), { scenarios: { steps: 'features/steps/<slug>_steps.py' } });
  assert.equal(sc.stepFilePath(sc.scenariosOf({ testing: { scenarios: { steps: 'features/steps/<slug>_steps.py' } } }), 'register-loan'), 'features/steps/register-loan_steps.py');
  assert.equal(sc.ucFeaturePath(def, { slug: 'register-loan', business: '貸出業務' }), 'features/貸出業務/register-loan.feature');
  assert.equal(sc.stepFilePath(def, 'register-loan'), 'features/step_definitions/register-loan.steps.ts');
  assert.deepEqual(sc.scenarioRoots(def), ['features']);
  assert.deepEqual(sc.stepRoots(def).sort(), ['features/step_definitions', 'features/support']);
});

test('設定の往復: 取り込んだプロジェクトの置き場は設定に出て、読み戻すと同じ置き場になる', () => {
  const { root } = makeRepo();
  const cfg = parseYaml(fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8'));
  assert.deepEqual(cfg.testing.scenarios, IMPORTED);
  const l = sc.loadScenarios(root);
  assert.equal(l.custom, true);
  assert.equal(l.acceptance_first, true);
  assert.deepEqual(l.support, ['features/support/**'], '書かなかった欄は既定');
  assert.equal(sc.ucFeaturePath(l, { slug: 'configure', business: '適用構成業務' }), 'features/uc/configure.feature');
  assert.equal(sc.stepFilePath(l, 'configure'), 'features/uc/steps/configure.steps.js');
  assert.equal(sc.acceptanceStepFilePath(l, 'configure'), 'features/atdd/steps/configure.steps.js');
  assert.deepEqual(sc.acceptanceFeatureFiles(root, l), ['features/atdd/SPEC-001-01.feature', 'features/atdd/SPEC-002-01.feature']);
  assert.deepEqual(sc.findUcFeatures(root, l, 'configure'), ['features/uc/configure.feature']);
  assert.deepEqual(sc.ucScenarios(root, l, 'define').map((s) => `${s.file}#${s.scenario.name}`), ['features/uc/define.feature#define の正常系', 'features/atdd/SPEC-001-01.feature#SPEC-001-01-2', 'features/atdd/SPEC-002-01.feature#SPEC-002-01-1'], '1 つのシナリオが複数の機能に属する');
});

test('欄の検査: 知らない欄・<slug> の無いひな形・glob と置き換えの取り違え・リポの外・型の違いは誤り', () => {
  const v = (s) => sc.validateTesting({ steps: 'javascript', scenarios: s });
  assert.deepEqual(v(IMPORTED), []);
  assert.deepEqual(v({ support: ['features/support/**', 'test/helpers/**'] }), []);
  assert.match(v({ dir: 'features' }).join('\n'), /testing\.scenarios に知らない欄: dir/);
  assert.match(v({ uc: 'features/uc/all.feature' }).join('\n'), /testing\.scenarios\.uc には <slug> が要る/);
  assert.match(v({ uc: 'features/uc/<slug>.txt' }).join('\n'), /testing\.scenarios\.uc は \.feature で終わる/);
  assert.match(v({ uc: 'features/<tier>/<slug>.feature' }).join('\n'), /知らない置き換え: <tier>/);
  assert.match(v({ steps: 'features/<業務>/<slug>.steps.js' }).join('\n'), /testing\.scenarios\.steps に知らない置き換え: <業務>/);
  assert.match(v({ steps: 'features/steps/*.js' }).join('\n'), /ひな形で、glob \(\*\) は書けない/);
  assert.match(v({ acceptance: 'features/atdd' }).join('\n'), /testing\.scenarios\.acceptance は glob の配列にする/);
  assert.match(v({ acceptance: ['features/<slug>/*.feature'] }).join('\n'), /glob で、置き換え/);
  assert.match(v({ acceptance: ['features/atdd/**'] }).join('\n'), /glob は \.feature で終わる/);
  assert.match(v({ acceptance: ['../other/**/*.feature'] }).join('\n'), /リポのルートからの相対パス/);
  assert.match(v({ uc: '/abs/<slug>.feature' }).join('\n'), /リポのルートからの相対パス/);
  assert.match(v({ acceptance_first: 'yes' }).join('\n'), /acceptance_first は true か false/);
  assert.match(v({ acceptance: [], acceptance_first: true }).join('\n'), /acceptance_first が true なのに、acceptance \(受入のシナリオの置き場\) が空/);
  assert.match(v(['features']).join('\n'), /testing\.scenarios は \{uc, acceptance/);
});

test('網羅の検査 (取り込んだ形): 別のフォルダの受入のシナリオから、その機能のタグを持つシナリオを集める。受入基準 0 件の機能も通る', () => {
  const { root } = makeRepo();
  const a = checkUc(root, 'configure');
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.covered, ['SPEC-001-01-1', 'SPEC-001-01-2']);
  assert.deepEqual(a.files, ['features/uc/configure.feature', 'features/atdd/SPEC-001-01.feature']);
  assert.deepEqual(a.layout, { acceptance_first: true, steps: 'features/uc/steps/configure.steps.js', acceptance_steps: 'features/atdd/steps/configure.steps.js' });
  const b = checkUc(root, 'define');
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.deepEqual(b.covered, ['SPEC-001-01-2', 'SPEC-002-01-1'], '複数の @uc: を持つシナリオは両方の機能の充足に数える');
  const c = checkUc(root, 'housekeep');
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.deepEqual(c.covered, []);
  assert.deepEqual(c.files, ['features/uc/housekeep.feature']);
  // CLI: 置き場はリポのルートの設定から引く (--acceptance-dir を渡さない)
  const r = spawnSync(process.execPath, [path.join(SKILLS, 'd2-implement/scripts/checkScenario.js'), 'features/uc/configure.feature', '--use-cases', 'docs/requirements/use-cases.yaml', '--requirements', 'docs/requirements/requirements.yaml', '--uc', 'configure'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('網羅の検査 (取り込んだ形): 自分のタグが外れた受入基準は missing。ほかの機能のシナリオだけが持つ受入基準は充足に数えない', () => {
  const { root } = makeRepo();
  edit(root, 'features/atdd/SPEC-001-01.feature', '@atdd_SPEC-001-01-1 @uc:configure @acceptance', '@atdd_SPEC-001-01-1 @acceptance');
  const a = checkUc(root, 'configure');
  assert.equal(a.ok, false);
  assert.deepEqual(a.missing.map((m) => m.tag), ['@acceptance:SPEC-001-01-1']);
  assert.deepEqual(a.unassigned_tags, []);
  assert.equal(checkUc(root, 'define').ok, true, 'ほかの機能の検査は変わらない');
});

test('網羅の検査 (複数の @uc:): 割り当て外の受入基準のシナリオに自分のタグが付いていたら誤り。同じシナリオのほかの機能の分は誤りにしない', () => {
  // 受入基準 0 件の機能のタグを、ほかの機能の受入のシナリオに足す → その機能では割り当て外
  const r1 = makeRepo();
  edit(r1.root, 'features/atdd/SPEC-001-01.feature', '@uc:configure @uc:define @acceptance', '@uc:configure @uc:define @uc:housekeep @acceptance');
  const c = checkUc(r1.root, 'housekeep');
  assert.equal(c.ok, false);
  assert.deepEqual(c.unassigned_tags, ['@acceptance:SPEC-001-01-2']);
  assert.equal(checkUc(r1.root, 'configure').ok, true);
  assert.equal(checkUc(r1.root, 'define').ok, true);
  // define だけに割り当てた受入基準のシナリオに configure のタグを足す → configure では誤り、define は通る
  const r2 = makeRepo();
  edit(r2.root, 'features/atdd/SPEC-002-01.feature', '@uc:define @acceptance', '@uc:define @uc:configure @acceptance');
  const a = checkUc(r2.root, 'configure');
  assert.equal(a.ok, false);
  assert.deepEqual(a.unassigned_tags, ['@acceptance:SPEC-002-01-1']);
  assert.match(a.errors.join('\n'), /configure に割り当てていない受入基準のタグがあります: @acceptance:SPEC-002-01-1/);
  assert.equal(checkUc(r2.root, 'define').ok, true);
  // 1 つのシナリオが 2 つの受入基準を持ち、それぞれ別の機能に割り当ててある → どちらの機能でも通る
  const r3 = makeRepo();
  edit(r3.root, 'features/atdd/SPEC-001-01.feature', '@atdd_SPEC-001-01-1 @uc:configure @acceptance @acceptance:SPEC-001-01-1', '@atdd_SPEC-001-01-1 @uc:configure @uc:define @acceptance @acceptance:SPEC-001-01-1 @acceptance:SPEC-002-01-1');
  assert.equal(checkUc(r3.root, 'configure').ok, true, JSON.stringify(checkUc(r3.root, 'configure')));
  assert.equal(checkUc(r3.root, 'define').ok, true, JSON.stringify(checkUc(r3.root, 'define')));
  // どの機能にも割り当てていない受入基準を持つシナリオに自分のタグ → 誤り
  const r4 = makeRepo();
  edit(r4.root, 'features/atdd/SPEC-001-01.feature', '@atdd_SPEC-001-01-3 @acceptance', '@atdd_SPEC-001-01-3 @uc:configure @acceptance');
  assert.deepEqual(checkUc(r4.root, 'configure').unassigned_tags, ['@acceptance:SPEC-001-01-3']);
});

test('承認の指紋 (取り込んだ形): その機能のタグを持つシナリオの内容で作る。ほかの機能のシナリオの変更では変わらず、自分のシナリオの変更で変わる', () => {
  const { root } = makeRepo();
  const run = rs.openRun(root, 'configure');
  const approve = () => JSON.parse(execFileSync('node', [path.join(SKILLS, 'd2-common/scripts/lib/runState.js'), 'scenario-approve', run, '--feature', 'features/uc/configure.feature'], { cwd: root, encoding: 'utf8' }));
  const e0 = approve();
  assert.equal(e0.feature_sha256, sha(path.join(root, 'features/uc/configure.feature')));
  assert.equal(e0.acceptance_by, 'uc-scenarios');
  assert.deepEqual(Object.keys(e0.acceptance), ['features/atdd/SPEC-001-01.feature'], 'この機能のタグを持つシナリオがあるファイルだけ');
  assert.notEqual(e0.acceptance['features/atdd/SPEC-001-01.feature'], sha(path.join(root, 'features/atdd/SPEC-001-01.feature')), 'ファイル全体の bytes ではない');
  // 同じファイルの、どの機能にも属さないシナリオを変える・ほかの機能だけのファイルを変える・ほかの機能のシナリオを足す
  edit(root, 'features/atdd/SPEC-001-01.feature', 'Then c3', 'Then c3 を変えた');
  edit(root, 'features/atdd/SPEC-002-01.feature', 'Then f', 'Then f を変えた');
  fs.appendFileSync(path.join(root, 'features/atdd/SPEC-001-01.feature'), '\n  @uc:define @acceptance @acceptance:SPEC-002-01-1\n  Scenario: 足した\n    Given x\n');
  assert.deepEqual(approve().acceptance, e0.acceptance, 'ほかの機能のシナリオの変更では変わらない');
  // 共有のシナリオにほかの機能のタグが足されても変わらない
  edit(root, 'features/atdd/SPEC-001-01.feature', '@uc:configure @uc:define @acceptance', '@uc:configure @uc:define @uc:housekeep @acceptance');
  assert.deepEqual(approve().acceptance, e0.acceptance, 'ほかの機能の @uc: が足されても変わらない');
  // 自分のシナリオの step を変える
  edit(root, 'features/atdd/SPEC-001-01.feature', 'Then c1', 'Then c1 を変えた');
  const e1 = approve();
  assert.notEqual(e1.acceptance['features/atdd/SPEC-001-01.feature'], e0.acceptance['features/atdd/SPEC-001-01.feature'], '自分のシナリオの変更で変わる');
  // 自分のシナリオの受入基準のタグを変える
  edit(root, 'features/atdd/SPEC-001-01.feature', '@uc:configure @acceptance @acceptance:SPEC-001-01-1', '@uc:configure @acceptance @acceptance:SPEC-001-01-3');
  assert.notEqual(approve().acceptance['features/atdd/SPEC-001-01.feature'], e1.acceptance['features/atdd/SPEC-001-01.feature'], '自分のシナリオのタグの変更で変わる');
  // 受入基準 0 件の機能は acceptance が空
  const run0 = rs.openRun(root, 'housekeep');
  edit(root, 'features/atdd/SPEC-001-01.feature', ' @uc:housekeep', '');
  assert.deepEqual(rs.scenarioApprove(run0, path.join(root, 'features/uc/housekeep.feature')).acceptance, {});
});

test('承認の指紋 (既定の置き場): 設定に欄が無ければ、値は 0.4.0 までと同じ (受入のファイルの bytes の sha256)。--acceptance-dir を渡したときと同じ', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scenarios-def-'));
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  w('features/書籍/register-book.feature', '@uc:register-book\nFeature: 登録\n  @acceptance @acceptance:SPEC-001-01-1\n  Scenario: 登録\n    Given x\n');
  w('features/acceptance/SPEC-001-01.feature', 'Feature: 共有\n  @uc:register-book @acceptance @acceptance:SPEC-001-01-2\n  Scenario: A\n  @uc:edit-book\n  Scenario: B\n');
  w('features/acceptance/SPEC-009-01.feature', '@uc:delete-book\nFeature: 他 UC だけ\n  Scenario: C\n');
  const run = rs.openRun(root, 'register-book');
  const cli = path.join(SKILLS, 'd2-common/scripts/lib/runState.js');
  const byConfig = JSON.parse(execFileSync('node', [cli, 'scenario-approve', run, '--feature', 'features/書籍/register-book.feature'], { cwd: root, encoding: 'utf8' }));
  const byDir = JSON.parse(execFileSync('node', [cli, 'scenario-approve', run, '--feature', 'features/書籍/register-book.feature', '--acceptance-dir', 'features/acceptance'], { cwd: root, encoding: 'utf8' }));
  assert.deepEqual(byConfig.acceptance, { 'features/acceptance/SPEC-001-01.feature': sha(path.join(root, 'features/acceptance/SPEC-001-01.feature')) });
  assert.deepEqual(byConfig.acceptance, byDir.acceptance);
  assert.equal(byConfig.feature_sha256, byDir.feature_sha256);
  assert.equal(byConfig.acceptance_by, undefined, '既定の置き場では欄を足さない');
});

test('変更の検出 (取り込んだ形): scan の uncovered_done は、設定の置き場から完了済みの機能のシナリオを探して網羅を確かめる', () => {
  const { root } = makeRepo({ git: true });
  const scan = () => {
    const r = spawnSync(process.execPath, [FB, 'scan', '--cwd', root], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).uncovered_done;
  };
  assert.deepEqual(scan(), [], '網羅していれば出ない (受入基準 0 件の機能も出ない)');
  edit(root, 'features/atdd/SPEC-002-01.feature', '@uc:define @acceptance', '@acceptance');
  const u = scan();
  assert.deepEqual(u.map((x) => x.slug), ['define']);
  assert.equal(u[0].feature, 'features/uc/define.feature');
  assert.deepEqual(u[0].missing.map((m) => m.tag), ['@acceptance:SPEC-002-01-1']);
  assert.equal(u[0].error, undefined);
});

test('段の判定 (取り込んだ形): シナリオ・step 定義・support の置き場を設定から引く。既定の置き場は 0.4.0 までと同じ', () => {
  const l = sc.resolveScenarios({ ...IMPORTED, support: ['test/support/**'] }, 'js');
  const tiers = [{ id: 'facade', dir: 'facade' }];
  assert.equal(stageOfPath('features/uc/configure.feature', tiers, l), 'scenario');
  assert.equal(stageOfPath('features/atdd/SPEC-001-01.feature', tiers, l), 'scenario');
  assert.equal(stageOfPath('features/uc/steps/configure.steps.js', tiers, l), 'integrate');
  assert.equal(stageOfPath('features/atdd/steps/configure.steps.js', tiers, l), 'integrate');
  assert.equal(stageOfPath('test/support/world.js', tiers, l), 'integrate');
  assert.equal(stageOfPath('features/support/world.js', tiers, l), 'tier', '設定に無い置き場は step 定義とみなさない');
  assert.equal(stageOfPath('facade/src/usecase/x.sh', tiers, l), 'tier');
  // 既定
  assert.equal(stageOfPath('features/rooms/book-room.feature'), 'scenario');
  assert.equal(stageOfPath('features/acceptance/SPEC-001.feature'), 'scenario');
  assert.equal(stageOfPath('features/step_definitions/book-room.steps.ts'), 'integrate');
  assert.equal(stageOfPath('features/support/world.ts'), 'integrate');
  assert.equal(stageOfPath('features/package.json'), 'tier');
  // 文書の入口の入力も置き場から作る
  const inputs = (layout) => generatorsFor(null, layout).find((g) => g.id === 'docs-readme').inputs.map((r) => r.source);
  assert.deepEqual(inputs(null), inputs(sc.scenariosOf({})));
  assert.ok(inputs(null).includes('^features\\/'));
  const other = sc.resolveScenarios({ uc: 'spec/uc/<slug>.feature', acceptance: ['spec/acceptance/**/*.feature'] }, 'js');
  assert.ok(inputs(other).includes('^spec\\/uc\\/') && inputs(other).includes('^spec\\/acceptance\\/') && !inputs(other).includes('^features\\/'));
  assert.deepEqual(sc.scenarioTopDirs(other).sort(), ['features', 'spec']);
});

test('機能のシナリオのファイル探し (既定): features/ 配下の <slug>.feature を深さを問わずに探し、受入のシナリオの置き場は除く', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scenarios-find-'));
  const w = (rel) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), 'Feature: x\n'); };
  w('features/貸出業務/register-loan.feature');
  w('features/acceptance/register-loan.feature');
  w('features/node_modules/x/register-loan.feature');
  w('features/top.feature');
  const l = sc.loadScenarios(root);
  assert.deepEqual(sc.findUcFeatures(root, l, 'register-loan'), ['features/貸出業務/register-loan.feature']);
  assert.deepEqual(sc.findUcFeatures(root, l, 'top'), ['features/top.feature']);
  assert.deepEqual(sc.findUcFeatures(root, l, 'none'), []);
});

test('シナリオの内容の指紋: 行の位置・コメント・ほかのシナリオでは変わらず、背景・step・表・例で変わる', () => {
  const base = '@uc:a\nFeature: f\n  Background:\n    Given bg\n\n  Scenario: s1\n    Given x\n      | k | v |\n    Then y\n\n  @uc:b\n  Scenario: s2\n    Given z\n';
  const fp = (text, slug = 'a') => sc.ucScenarioFingerprint(parseFeature(text), slug);
  const f0 = fp(base);
  assert.equal(fp(`# コメント\n\n${base}`), f0);
  assert.equal(fp(base, 'none'), null);
  assert.notEqual(fp(base.replace('Given bg', 'Given bg2')), f0);
  assert.notEqual(fp(base.replace('| k | v |', '| k | w |')), f0);
  assert.notEqual(fp(base.replace('Then y', 'Then y2')), f0);
  // Feature のタグで属するので、s2 も a のシナリオ。s2 の変更で変わる
  assert.notEqual(fp(base.replace('Given z', 'Given z2')), f0);
  // b から見ると s2 だけ。s1 の変更では変わらない
  assert.equal(fp(base.replace('Then y', 'Then y2'), 'b'), fp(base, 'b'));
});
