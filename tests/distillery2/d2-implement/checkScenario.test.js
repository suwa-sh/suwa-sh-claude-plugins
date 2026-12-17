'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { check } = require('../../../plugins/distillery2/skills/d2-implement/scripts/checkScenario');

function setup(featureText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scn-'));
  const useCases = path.join(dir, 'use-cases.yaml');
  const requirements = path.join(dir, 'requirements.yaml');
  const feature = path.join(dir, 'register-loan.feature');
  fs.writeFileSync(useCases, ['use_cases:', '  - business: 貸出業務', '    uc: 貸出を登録する', '    slug: register-loan', '    spec_ids: [SPEC-002-01]'].join('\n'));
  fs.writeFileSync(requirements, ['requirements:', '  - id: REQ-002', '    specifications:', '      - id: SPEC-002-01', '        acceptance_criteria:', '          - "Given 在庫あり When 貸し出す Then 記録される"', '          - "Given 上限到達 When 貸し出す Then 拒否される"'].join('\n'));
  fs.writeFileSync(feature, featureText);
  return { dir, useCases, requirements, feature };
}

const FULL = `# language: ja
@uc:register-loan
機能: 貸出を登録する
  @acceptance @acceptance:SPEC-002-01-1
  シナリオ: 在庫のある書籍を貸し出す
    もし 司書が貸し出す
    ならば 記録される
  @acceptance @acceptance:SPEC-002-01-2 @browser
  シナリオ: 上限に達している
    もし 司書が貸し出す
    ならば 拒否される
`;

test('fully covered feature passes and reports browser count', () => {
  const s = setup(FULL);
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, true);
  assert.equal(r.slug, 'register-loan');
  assert.equal(r.scenarios, 2);
  assert.equal(r.browser, 1);
  assert.deepEqual(r.covered, ['SPEC-002-01-1', 'SPEC-002-01-2']);
});

test('missing acceptance mapping, unknown tag and missing uc tag are reported', () => {
  const s = setup(FULL.replace('@acceptance @acceptance:SPEC-002-01-2 @browser', '@acceptance @acceptance:SPEC-999-01-1').replace('@uc:register-loan\n', ''));
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements, uc: 'register-loan' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map(m => m.tag), ['@acceptance:SPEC-002-01-2']);
  assert.deepEqual(r.unknown_tags, ['@acceptance:SPEC-999-01-1']);
  assert.ok(r.errors.some(e => e.includes('@uc:')));
});

test('cross-UC acceptance feature in --acceptance-dir counts as coverage', () => {
  const s = setup(FULL.replace('  @acceptance @acceptance:SPEC-002-01-2 @browser\n', ''));
  const accDir = path.join(s.dir, 'acceptance');
  fs.mkdirSync(accDir);
  fs.writeFileSync(path.join(accDir, 'SPEC-002-01.feature'), '@uc:register-loan\nFeature: cross\n  @acceptance @acceptance:SPEC-002-01-2\n  Scenario: limit\n    Then rejected\n');
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements, acceptanceDir: accDir });
  assert.equal(r.ok, true);
});

test('acceptance scenarios of another UC do not count as coverage', () => {
  const s = setup(FULL.replace('  @acceptance @acceptance:SPEC-002-01-2 @browser\n', ''));
  const accDir = path.join(s.dir, 'acceptance');
  fs.mkdirSync(accDir);
  fs.writeFileSync(path.join(accDir, 'SPEC-002-01.feature'), '@uc:return-book\nFeature: other\n  @acceptance @acceptance:SPEC-002-01-2\n  Scenario: limit\n    Then rejected\n');
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements, acceptanceDir: accDir });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map(m => m.tag), ['@acceptance:SPEC-002-01-2']);
});

test('受入が先にあるとき、設定の置き場に不足分を足せるが既存の本文は変えられない', (t) => {
  const s = setup('@uc:register-loan\nFeature: 貸出\n  Scenario: 貸し出す\n    Then 記録される\n');
  t.after(() => fs.rmSync(s.dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: s.dir, encoding: 'utf8' }).trim();
  const config = path.join(s.dir, '.distillery/config.yaml');
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config, 'testing:\n  scenarios:\n    acceptance_first: true\n    acceptance: ["spec/atdd/**/*.feature"]\n');
  const acceptance = path.join(s.dir, 'spec/atdd/loans.feature');
  fs.mkdirSync(path.dirname(acceptance), { recursive: true });
  const before = 'Feature: 受入\n  @acceptance:SPEC-002-01-1\n  Scenario: 記録を残す\n    日付と品名を残す\n    Then 記録される\n';
  fs.writeFileSync(acceptance, before);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '引き継いだシナリオ');
  const base = git('rev-parse', 'HEAD');
  const cli = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-implement/scripts/checkScenario.js');
  const run = () => {
    const result = spawnSync(process.execPath, [cli, s.feature, '--use-cases', s.useCases, '--requirements', s.requirements,
      '--root', s.dir, '--uc', 'register-loan', '--base', base], { encoding: 'utf8' });
    assert.ok(result.stdout, result.stderr);
    return { code: result.status, ...JSON.parse(result.stdout) };
  };
  const tagged = before.replace('  @acceptance:', '  @uc:register-loan @acceptance @acceptance:');
  const missing = '  @uc:register-loan @acceptance @acceptance:SPEC-002-01-2\n  Scenario: 上限を越えない\n    Then 拒否される\n';
  fs.writeFileSync(acceptance, tagged);
  assert.deepEqual(run().missing.map(({ tag }) => tag), ['@acceptance:SPEC-002-01-2']);
  fs.writeFileSync(acceptance, tagged + missing);
  assert.equal(run().code, 0);
  const extraCases = [
    ['他機能', '  @uc:return-book @acceptance @acceptance:SPEC-002-01-2\n  Scenario: 他機能\n    Then 返却される\n', /@uc:register-loan がありません/],
    ['既に充足', missing.replace('SPEC-002-01-2', 'SPEC-002-01-1').replace('上限を越えない', '既に充足'), /比較元で不足していない/],
    ['新旧混在', missing.replace('SPEC-002-01-2', 'SPEC-002-01-2 @acceptance:SPEC-002-01-1').replace('上限を越えない', '新旧混在'), /比較元で不足していない/],
    ['タグなし', '  @uc:register-loan\n  Scenario: タグなし\n    Then 記録される\n', /受入基準のタグがありません/],
    ['割り当て外', missing.replace('SPEC-002-01-2', 'SPEC-003-01-1').replace('上限を越えない', '割り当て外'), /割り当て外の受入基準/],
  ];
  for (const [name, extra, reason] of extraCases) {
    fs.writeFileSync(acceptance, tagged + missing + extra);
    const result = run();
    assert.equal(result.code, 1, name);
    const error = result.errors.find(error => error.includes('spec/atdd/loans.feature') && error.includes(name));
    assert.match(error ?? '', reason);
  }
  for (const modified of [tagged.replace('Then 記録される', 'Then 記録を破棄する') + missing,
    tagged.replace('Scenario: 記録を残す', 'Scenario: 古い記録を捨てる') + missing,
    tagged.replace('日付と品名を残す', '日付だけを残す') + missing,
    tagged.replace('@acceptance:SPEC-002-01-1', '@acceptance:SPEC-002-01-2') + missing]) {
    fs.writeFileSync(acceptance, modified);
    const result = run();
    assert.equal(result.code, 1);
    assert.match(result.errors.join('\n'), /既存の受入のシナリオ.*spec\/atdd\/loans.feature/);
  }
  fs.writeFileSync(acceptance, tagged);
  const added = path.join(s.dir, 'spec/atdd/limit.feature');
  fs.writeFileSync(added, 'Feature: 上限\n' + missing);
  assert.equal(run().code, 0);
  for (const staged of [false, true]) {
    fs.writeFileSync(added, 'Feature: 上限\n' + missing + extraCases[0][1]);
    if (staged) git('add', '--', added);
    const result = run();
    assert.equal(result.code, 1, staged ? 'ステージ済みの新規ファイル' : '未追跡ファイル');
    assert.match(result.errors.join('\n'), /spec\/atdd\/limit.feature.*他機能/);
  }
  fs.writeFileSync(added, 'Feature: 上限\n' + missing);
  assert.equal(run().code, 0);
  fs.unlinkSync(acceptance);
  assert.match(run().errors.join('\n'), /既存の受入のシナリオ.*spec\/atdd\/loans.feature/);
});

test('受入が先にあるとき、比較元にない受入基準タグを機能ファイルに足せない', async (t) => {
  for (const [name, separate] of [['受入の置き場は空', false], ['受入の置き場に同じ基準がある', true]]) await t.test(name, () => {
    const oldInline = FULL.slice(0, FULL.indexOf('  @acceptance @acceptance:SPEC-002-01-2'));
    const added = FULL.slice(oldInline.length).replace(' @browser', '');
    const s = setup(oldInline + '  シナリオ: 上限に達している\n    ならば 拒否される\n');
    t.after(() => fs.rmSync(s.dir, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd: s.dir, encoding: 'utf8' }).trim();
    fs.mkdirSync(path.join(s.dir, '.distillery'));
    fs.writeFileSync(path.join(s.dir, '.distillery/config.yaml'),
      'testing:\n  scenarios:\n    acceptance_first: true\n    acceptance: ["spec/atdd/**/*.feature"]\n');
    const acceptance = path.join(s.dir, 'spec/atdd/limit.feature');
    fs.mkdirSync(path.dirname(acceptance), { recursive: true });
    const external = '# language: ja\n@uc:register-loan\n機能: 上限\n' + added;
    if (separate) fs.writeFileSync(acceptance, external);
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '比較元');
    const base = git('rev-parse', 'HEAD');
    const run = () => check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements, root: s.dir, base });
    for (const wrongPlace of [oldInline + added, oldInline + added.replace('上限に達している', '上限を越える')]) {
      fs.writeFileSync(s.feature, wrongPlace);
      const rejected = run();
      assert.equal(rejected.ok, false, JSON.stringify(rejected));
      assert.match(rejected.errors.join('\n'), /register-loan\.feature.*@acceptance:SPEC-002-01-2.*spec\/atdd\/\*\*\/\*\.feature/);
      assert.deepEqual(rejected.covered, separate ? ['SPEC-002-01-1', 'SPEC-002-01-2'] : ['SPEC-002-01-1']);
    }
    fs.writeFileSync(s.feature, oldInline);
    assert.equal(run().ok, separate);
    fs.writeFileSync(acceptance, external);
    const passed = run();
    assert.equal(passed.ok, true, JSON.stringify(passed));
    assert.deepEqual(passed.covered, ['SPEC-002-01-1', 'SPEC-002-01-2']);
  });
});

test('受入の置き場がディレクトリへのリンクでも比較元のシナリオを保護する', (t) => {
  const main = FULL.replace(/  @acceptance[^\n]*\n/g, '');
  const s = setup(main);
  t.after(() => fs.rmSync(s.dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: s.dir, encoding: 'utf8' }).trim();
  fs.mkdirSync(path.join(s.dir, '.distillery'));
  fs.writeFileSync(path.join(s.dir, '.distillery/config.yaml'), 'testing:\n  scenarios:\n    acceptance_first: true\n');
  fs.mkdirSync(path.join(s.dir, 'shared'));
  fs.mkdirSync(path.join(s.dir, 'features'));
  const link = path.join(s.dir, 'features/acceptance');
  fs.symlinkSync('../shared', link);
  const end = FULL.indexOf('  @acceptance @acceptance:SPEC-002-01-2');
  const existing = FULL.slice(0, end);
  const file = path.join(link, 'record.feature');
  fs.writeFileSync(file, existing);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '比較元');
  const base = git('rev-parse', 'HEAD');
  const run = () => check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements, root: s.dir, base });
  fs.writeFileSync(path.join(link, 'limit.feature'), FULL.slice(0, FULL.indexOf('  @acceptance')) + FULL.slice(end));
  assert.equal(run().ok, true);
  fs.writeFileSync(file, existing.replace('ならば 記録される', 'ならば 保存されない'));
  assert.match(run().errors.join('\n'), /既存の受入のシナリオの本文.*features\/acceptance\/record\.feature/);
  fs.unlinkSync(file);
  assert.match(run().errors.join('\n'), /既存の受入のシナリオを読めない.*features\/acceptance\/record\.feature/);
});

test('marker tag @acceptance and criteria tags must appear together', () => {
  const s = setup(FULL.replace('  @acceptance @acceptance:SPEC-002-01-1\n', '  @acceptance:SPEC-002-01-1\n'));
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => /印の @acceptance がありません/.test(e)), r.errors.join(';'));
  const s2 = setup(FULL.replace('  @acceptance @acceptance:SPEC-002-01-1\n', '  @acceptance\n'));
  const r2 = check({ files: [s2.feature], useCases: s2.useCases, requirements: s2.requirements });
  assert.ok(r2.errors.some(e => /@acceptance だけで/.test(e)), r2.errors.join(';'));
});

test('a UC without spec_ids is rejected instead of passing on an empty set', () => {
  const s = setup(FULL);
  fs.writeFileSync(s.useCases, ['use_cases:', '  - business: 貸出業務', '    uc: 貸出を登録する', '    slug: register-loan', '    spec_ids: []'].join('\n'));
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => /spec_ids がありません/.test(e)), r.errors.join(';'));
});

test('0.1.32 J1: 共有の SPEC (他 UC の振る舞いを含む) は自分のシナリオで覆えず missing になる。SPEC を UC 単位に分けて spec_ids / spec_ids_rejected を整えると missing が空になる', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scn-'));
  const useCases = path.join(dir, 'use-cases.yaml');
  const requirements = path.join(dir, 'requirements.yaml');
  const feature = path.join(dir, 'register-book.feature');
  // 共有の SPEC-001-01 に 登録・編集・削除 の受入基準が混ざっている (0.1.30 N13・0.1.31 O6 の形)
  fs.writeFileSync(requirements, ['requirements:', '  - id: REQ-001', '    specifications:', '      - id: SPEC-001-01', '        acceptance_criteria:', '          - "Given 書籍情報 When 登録する Then 一覧に出る"', '          - "Given 登録済み When 編集する Then 更新される"', '          - "Given 登録済み When 削除する Then 一覧から消える"'].join('\n'));
  fs.writeFileSync(useCases, ['use_cases:', '  - business: 蔵書管理', '    uc: 書籍を登録する', '    slug: register-book', '    spec_ids: [SPEC-001-01]', '  - business: 蔵書管理', '    uc: 書籍を編集する', '    slug: edit-book', '    spec_ids: [SPEC-001-01]'].join('\n'));
  fs.writeFileSync(feature, ['# language: ja', '@uc:register-book', '機能: 書籍を登録する', '  @acceptance @acceptance:SPEC-001-01-1', '  シナリオ: 登録する', '    もし 登録する', '    ならば 一覧に出る', ''].join('\n'));
  let r = check({ files: [feature], useCases, requirements });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map(m => m.tag), ['@acceptance:SPEC-001-01-2', '@acceptance:SPEC-001-01-3'], '他 UC の振る舞いの受入基準が残る');
  // 要求の差分で SPEC を UC 単位に分け、spec_ids を整える (元の共有 SPEC は spec_ids_rejected へ)
  fs.writeFileSync(requirements, ['requirements:', '  - id: REQ-001', '    specifications:', '      - id: SPEC-001-01', '        acceptance_criteria:', '          - "Given 書籍情報 When 登録する Then 一覧に出る"', '      - id: SPEC-001-02', '        acceptance_criteria:', '          - "Given 登録済み When 編集する Then 更新される"', '      - id: SPEC-001-03', '        acceptance_criteria:', '          - "Given 登録済み When 削除する Then 一覧から消える"'].join('\n'));
  fs.writeFileSync(useCases, ['use_cases:', '  - business: 蔵書管理', '    uc: 書籍を登録する', '    slug: register-book', '    spec_ids: [SPEC-001-01]', '    spec_ids_rejected: [SPEC-001-02, SPEC-001-03]', '  - business: 蔵書管理', '    uc: 書籍を編集する', '    slug: edit-book', '    spec_ids: [SPEC-001-02]', '    spec_ids_rejected: [SPEC-001-01]'].join('\n'));
  r = check({ files: [feature], useCases, requirements });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.missing, []);
});

// --- acceptance_ids (受入基準の単位の割り当て) ---

/** 仕様 2 つ (SPEC-002-01 は受入基準 3 件、SPEC-002-02 は 2 件) と、acceptance_ids を持つ UC */
function setupAssigned(acceptanceIds, featureText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-scn-ids-'));
  const useCases = path.join(dir, 'use-cases.yaml');
  const requirements = path.join(dir, 'requirements.yaml');
  const feature = path.join(dir, 'register-loan.feature');
  fs.writeFileSync(useCases, ['use_cases:', '  - business: 貸出業務', '    uc: 貸出を登録する', '    slug: register-loan', '    spec_ids: [SPEC-002-01, SPEC-002-02]', `    acceptance_ids: [${acceptanceIds.join(', ')}]`].join('\n'));
  fs.writeFileSync(requirements, ['requirements:', '  - id: REQ-002', '    specifications:', '      - id: SPEC-002-01', '        acceptance_criteria:', '          - "貸出を記録する"', '          - "上限なら拒否する"', '          - "返却を記録する"', '      - id: SPEC-002-02', '        acceptance_criteria:', '          - "延滞を通知する"', '          - "貸出の履歴を残す"'].join('\n'));
  fs.writeFileSync(feature, featureText);
  return { dir, useCases, requirements, feature };
}

const ASSIGNED = `@uc:register-loan
Feature: 貸出を登録する
  @acceptance @acceptance:SPEC-002-01-1
  Scenario: 貸し出す
    Then 記録される
  @acceptance @acceptance:SPEC-002-02-2
  Scenario: 履歴
    Then 残る
`;

test('acceptance_ids: 割り当てた受入基準だけを網羅すれば通る (同じ仕様の割り当てていない受入基準のシナリオは要らない)', () => {
  const s = setupAssigned(['SPEC-002-01-1', 'SPEC-002-02-2'], ASSIGNED);
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.covered, ['SPEC-002-01-1', 'SPEC-002-02-2']);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.unassigned_tags, []);
});

test('acceptance_ids: 割り当てた受入基準のシナリオが無ければ missing に出る', () => {
  const s = setupAssigned(['SPEC-002-01-1', 'SPEC-002-01-3', 'SPEC-002-02-2'], ASSIGNED);
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map(m => m.tag), ['@acceptance:SPEC-002-01-3']);
  assert.equal(r.missing[0].text, '返却を記録する');
});

test('acceptance_ids: 割り当てていない受入基準のタグが UC のシナリオに付いていたら誤り (実在する受入基準でも)', () => {
  const s = setupAssigned(['SPEC-002-01-1', 'SPEC-002-02-2'], ASSIGNED.replace('@acceptance:SPEC-002-01-1', '@acceptance:SPEC-002-01-1 @acceptance:SPEC-002-01-2'));
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.deepEqual(r.unassigned_tags, ['@acceptance:SPEC-002-01-2']);
  assert.deepEqual(r.unknown_tags, []);
  assert.deepEqual(r.missing, []);
  assert.ok(r.errors.some(e => e.includes('割り当てていない受入基準のタグ') && e.includes('@acceptance:SPEC-002-01-2')), JSON.stringify(r.errors));
});

test('acceptance_ids: requirements.yaml に無い ID と、空の割り当ては誤り', () => {
  let s = setupAssigned(['SPEC-002-01-1', 'SPEC-002-02-2', 'SPEC-002-02-9'], ASSIGNED);
  let r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map(m => m.id), ['SPEC-002-02-9']);
  s = setupAssigned([], '@uc:register-loan\nFeature: 貸出を登録する\n  Scenario: 貸し出す\n    Then 記録される\n');
  r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('acceptance_ids が空')), JSON.stringify(r.errors));
});

test('acceptance_ids: 欄が無い UC は今までどおり仕様の全受入基準を求め、どのタグも割り当て外にしない', () => {
  const s = setupAssigned([], ASSIGNED);
  fs.writeFileSync(s.useCases, fs.readFileSync(s.useCases, 'utf8').split('\n').filter(l => !l.includes('acceptance_ids')).join('\n'));
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map(m => m.tag), ['@acceptance:SPEC-002-01-2', '@acceptance:SPEC-002-01-3', '@acceptance:SPEC-002-02-1']);
  assert.deepEqual(r.unassigned_tags, []);
  assert.deepEqual(r.errors, []);
});

// --- 受入基準が 0 件の UC (acceptance_ids: [] + no_acceptance_reason) ---

function setupNoAcceptance(featureText, specIds = '[SPEC-002-01, SPEC-002-02]') {
  const s = setupAssigned([], featureText);
  const lines = fs.readFileSync(s.useCases, 'utf8').split('\n').map(l => (l.includes('spec_ids:') ? `    spec_ids: ${specIds}` : l));
  fs.writeFileSync(s.useCases, [...lines, '    no_acceptance_reason: 設定の割り当てだけの機能'].join('\n'));
  return s;
}
const PLAIN = '@uc:register-loan\nFeature: 貸出を登録する\n  Scenario: 貸し出す\n    Then 記録される\n';

test('受入基準 0 件の UC: 理由付きの acceptance_ids: [] は、網羅の対象が 0 件として通る (spec_ids が空でも)', () => {
  let s = setupNoAcceptance(PLAIN);
  let r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.covered, []);
  assert.deepEqual(r.missing, []);
  s = setupNoAcceptance(PLAIN, '[]');
  r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('受入基準 0 件の UC: Scenario が無ければ今までどおり誤り', () => {
  const s = setupNoAcceptance('@uc:register-loan\nFeature: 貸出を登録する\n');
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('Scenario がありません')), JSON.stringify(r.errors));
});

test('受入基準 0 件の UC: シナリオに @acceptance: タグが付いていたら割り当て外の誤り', () => {
  const s = setupNoAcceptance(ASSIGNED);
  const r = check({ files: [s.feature], useCases: s.useCases, requirements: s.requirements });
  assert.equal(r.ok, false);
  assert.deepEqual(r.unassigned_tags, ['@acceptance:SPEC-002-01-1', '@acceptance:SPEC-002-02-2']);
  assert.deepEqual(r.covered, []);
});
