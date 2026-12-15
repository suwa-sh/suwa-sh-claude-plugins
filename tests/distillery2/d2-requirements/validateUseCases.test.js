'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-requirements/scripts');
const FIX = path.join(__dirname, 'fixtures');
const { generate } = require(path.join(SCRIPTS, 'genUseCases'));
const { parseYaml, stringifyYaml } = require(path.resolve(SCRIPTS, '../../d2-common/scripts/lib/yaml'));

const reqData = parseYaml(fs.readFileSync(path.join(FIX, 'requirements-pass.yaml'), 'utf8'));
const bucText = fs.readFileSync(path.join(FIX, 'BUC.tsv'), 'utf8');
const VALIDATE = path.join(SCRIPTS, 'validateUseCases.js');

/** spec_ids が空の UC は no_spec_reason + status: blocked にして baseline を PASS 可能にする (指摘2)。 */
function fillEmpties(doc) {
  for (const uc of doc.use_cases) {
    if (!uc.spec_ids.length) { uc.no_spec_reason = '対応 SPEC が未確定 (テスト)'; uc.status = 'blocked'; }
  }
  return doc;
}
function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2vuc-'));
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(fillEmpties(generate(reqData, bucText, new Map()))) + '\n');
  return dir;
}
function run(dir, extra = []) {
  return spawnSync(process.execPath, [VALIDATE, path.join(dir, 'use-cases.yaml'), ...extra], { encoding: 'utf8' });
}

test('requirements.yaml が同ディレクトリにあれば PASS (exit 0)', () => {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const r = run(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('requirements.yaml が無いと省略せず exit 2', () => {
  const dir = tmpProject(); // requirements.yaml を置かない
  const r = run(dir);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /requirements\.yaml not found/);
});

test('requirements.yaml が読めない (ディレクトリ) と exit 2', () => {
  const dir = tmpProject();
  fs.mkdirSync(path.join(dir, 'requirements.yaml')); // 読み込みが EISDIR で失敗する
  const r = run(dir);
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

test('requirements.yaml に無い spec_id はエラー (exit 1)', () => {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const doc = parseYaml(fs.readFileSync(path.join(dir, 'use-cases.yaml'), 'utf8'));
  doc.use_cases[0].spec_ids = ['SPEC-999-99'];
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(doc) + '\n');
  const r = run(dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /SPEC-999-99/);
});

test('spec_ids_rejected が spec_ids と重複するとエラー (exit 1)', () => {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const doc = parseYaml(fs.readFileSync(path.join(dir, 'use-cases.yaml'), 'utf8'));
  const uc = doc.use_cases.find(u => u.spec_ids.length);
  uc.spec_ids_rejected = [uc.spec_ids[0]];
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(doc) + '\n');
  const r = run(dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /spec_ids_rejected/);
  assert.match(r.stdout, /重複/);
});

test('requirements.yaml に無い spec_ids_rejected はエラー (exit 1)', () => {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const doc = parseYaml(fs.readFileSync(path.join(dir, 'use-cases.yaml'), 'utf8'));
  doc.use_cases[0].spec_ids_rejected = ['SPEC-888-88'];
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(doc) + '\n');
  const r = run(dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /SPEC-888-88/);
});

test('spec_ids が空で no_spec_reason も無いとエラー (指摘2, exit 1)', () => {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const doc = parseYaml(fs.readFileSync(path.join(dir, 'use-cases.yaml'), 'utf8'));
  const uc = doc.use_cases.find(u => u.spec_ids.length);
  uc.spec_ids = [];
  delete uc.no_spec_reason;
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(doc) + '\n');
  const r = run(dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /spec_ids が空/);
});

test('no_spec_reason があるのに status が blocked でないとエラー (指摘2, exit 1)', () => {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const doc = parseYaml(fs.readFileSync(path.join(dir, 'use-cases.yaml'), 'utf8'));
  const uc = doc.use_cases.find(u => u.spec_ids.length);
  uc.spec_ids = [];
  uc.no_spec_reason = '対応 SPEC が無い';
  uc.status = 'planned';
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(doc) + '\n');
  const r = run(dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /status: blocked/);
});

// --- acceptance_ids (受入基準の単位の割り当て) ---

/** 貸出の UC (spec_ids: SPEC-001-01 / SPEC-001-02。受入基準は 1 件ずつ) に acceptance_ids を書いて検査する */
function runWithAcceptanceIds(edit) {
  const dir = tmpProject();
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  const doc = parseYaml(fs.readFileSync(path.join(dir, 'use-cases.yaml'), 'utf8'));
  const uc = doc.use_cases.find((u) => u.uc === '貸出を登録する');
  assert.deepEqual(uc.spec_ids, ['SPEC-001-01', 'SPEC-001-02']);
  edit(uc, doc);
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(doc) + '\n');
  return run(dir);
}

test('acceptance_ids: spec_ids のどの仕様にも実在する ID があれば PASS (exit 0)', () => {
  const r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02-1']; });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('acceptance_ids: 同じ ID を複数の UC に付けても PASS (exit 0)', () => {
  const r = runWithAcceptanceIds((uc, doc) => {
    uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02-1'];
    const other = doc.use_cases.find((u) => u !== uc);
    other.spec_ids = ['SPEC-001-01'];
    other.acceptance_ids = ['SPEC-001-01-1'];
    other.status = 'planned';
    delete other.no_spec_reason;
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('acceptance_ids: 連番が範囲外の ID はエラー (exit 1)', () => {
  const r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-01-2', 'SPEC-001-02-1']; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /SPEC-001-01-2 の連番が範囲外/);
});

test('acceptance_ids: requirements.yaml に無い仕様の ID はエラー (exit 1)', () => {
  const r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02-1', 'SPEC-999-99-1']; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /SPEC-999-99-1 の仕様 SPEC-999-99 は requirements\.yaml に存在しない/);
});

test('acceptance_ids: ID の仕様が UC の spec_ids に無いとエラー (exit 1)', () => {
  const r = runWithAcceptanceIds((uc) => {
    uc.spec_ids = ['SPEC-001-01'];
    uc.spec_ids_rejected = [];
    uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02-1'];
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /SPEC-001-02-1 の仕様 SPEC-001-02 がこの UC の spec_ids に無い/);
});

test('acceptance_ids: 重複する ID はエラー (exit 1)', () => {
  const r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02-1', 'SPEC-001-01-1']; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /SPEC-001-01-1 が重複している/);
});

test('acceptance_ids: spec_ids にあるのに ID が 1 件も無い仕様はエラー (exit 1)', () => {
  const r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1']; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /spec_ids の SPEC-001-02 の受入基準が acceptance_ids に 1 件も無い/);
});

test('受入基準 0 件の UC: acceptance_ids: [] と no_acceptance_reason の両方があれば PASS (spec_ids に仕様があっても、空でも。blocked にしなくてよい)', () => {
  let r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = []; uc.no_acceptance_reason = '設定の割り当てだけの機能 (テスト)'; });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = runWithAcceptanceIds((uc) => {
    uc.spec_ids = [];
    uc.spec_ids_rejected = [];
    uc.acceptance_ids = [];
    uc.no_acceptance_reason = '設定の割り当てだけの機能 (テスト)';
    uc.status = 'planned';
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('受入基準 0 件の UC: 理由なし (空文字を含む) の acceptance_ids: [] はエラー (exit 1)', () => {
  let r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = []; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /acceptance_ids が空で no_acceptance_reason が無い/);
  r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = []; uc.no_acceptance_reason = ''; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /acceptance_ids が空で no_acceptance_reason が無い/);
  // 理由なしで spec_ids も空なら、今までどおり spec_ids の規則でも止まる
  r = runWithAcceptanceIds((uc) => { uc.spec_ids = []; uc.spec_ids_rejected = []; uc.acceptance_ids = []; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /spec_ids が空/);
});

test('受入基準 0 件の UC: no_acceptance_reason があるのに acceptance_ids が空でない (欄が無いときも) とエラー (exit 1)', () => {
  let r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02-1']; uc.no_acceptance_reason = '理由 (テスト)'; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /no_acceptance_reason があるのに acceptance_ids が空でない/);
  r = runWithAcceptanceIds((uc) => { uc.no_acceptance_reason = '理由 (テスト)'; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /no_acceptance_reason があるのに acceptance_ids が空でない/);
});

test('acceptance_ids: 形が <SPEC-ID>-<連番> でない ID はスキーマでエラー (exit 1)', () => {
  const r = runWithAcceptanceIds((uc) => { uc.acceptance_ids = ['SPEC-001-01-1', 'SPEC-001-02']; });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /acceptance_ids/);
});
