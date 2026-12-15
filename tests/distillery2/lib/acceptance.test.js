'use strict';
// UC の受入基準の集合 (仕様単位 / acceptance_ids による受入基準単位) と、その指紋
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LIB = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/lib');
const { acceptanceIndex, parseAcceptanceId, hasAcceptanceIds, ucAcceptance } = require(path.join(LIB, 'acceptance'));
const rs = require(path.join(LIB, 'runState'));

const IDX = { 'SPEC-001-01': ['a1', 'a2', 'a3'], 'SPEC-001-02': ['b1'] };

test('acceptance: 受入基準の ID を仕様と連番に分ける (連番の先頭の 0 は落とす。形が違えば null)', () => {
  assert.deepEqual(parseAcceptanceId('SPEC-001-01-4'), { spec: 'SPEC-001-01', n: 4, id: 'SPEC-001-01-4' });
  assert.deepEqual(parseAcceptanceId('SPEC-001-01-04'), { spec: 'SPEC-001-01', n: 4, id: 'SPEC-001-01-4' });
  assert.equal(parseAcceptanceId('SPEC'), null);
  assert.equal(parseAcceptanceId(undefined), null);
});

test('acceptance: 欄が無い UC の集合は spec_ids の仕様の全受入基準 (spec_ids の順 → 連番の順)', () => {
  const uc = { spec_ids: ['SPEC-001-02', 'SPEC-001-01', 'SPEC-009-01'] };
  assert.equal(hasAcceptanceIds(uc), false);
  const r = ucAcceptance(uc, IDX);
  assert.equal(r.by, 'spec');
  assert.deepEqual(r.items.map(i => i.id), ['SPEC-001-02-1', 'SPEC-001-01-1', 'SPEC-001-01-2', 'SPEC-001-01-3', 'SPEC-009-01']);
  assert.deepEqual(r.items[4], { id: 'SPEC-009-01', spec: 'SPEC-009-01', n: null, text: null });
});

test('acceptance: acceptance_ids がある UC の集合はその ID だけ (重複は 1 つ。requirements.yaml に無い ID は text が null)', () => {
  const uc = { spec_ids: ['SPEC-001-01', 'SPEC-001-02'], acceptance_ids: ['SPEC-001-01-3', 'SPEC-001-01-03', 'SPEC-001-01-9'] };
  assert.equal(hasAcceptanceIds(uc), true);
  const r = ucAcceptance(uc, IDX);
  assert.equal(r.by, 'acceptance');
  assert.deepEqual(r.items, [
    { id: 'SPEC-001-01-3', spec: 'SPEC-001-01', n: 3, text: 'a3' },
    { id: 'SPEC-001-01-9', spec: 'SPEC-001-01', n: 9, text: null },
  ]);
  assert.deepEqual(acceptanceIndex({ requirements: [{ specifications: [{ id: 'S', acceptance_criteria: ['x'] }, { id: 'T' }] }] }), { S: ['x'], T: [] });
});

// --- 指紋 (runState.acceptanceSha256) ---

function makeRoot(ucLines, criteria) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-accids-'));
  const dir = path.join(root, 'docs', 'requirements');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), ['use_cases:', '  - uc_id: aaaa0001', '    slug: register-loan', ...ucLines].join('\n') + '\n');
  writeRequirements(root, criteria);
  return root;
}
function writeRequirements(root, criteria) {
  const lines = ['requirements:', '  - id: REQ-001', '    specifications:'];
  for (const [id, list] of Object.entries(criteria)) {
    lines.push(`      - id: ${id}`, '        acceptance_criteria:');
    for (const c of list) lines.push(`          - "${c}"`);
  }
  fs.writeFileSync(path.join(root, 'docs', 'requirements', 'requirements.yaml'), lines.join('\n') + '\n');
}
const CRITERIA = { 'SPEC-001-01': ['貸出できる', '上限なら拒否する', '返却できる'], 'SPEC-001-02': ['延滞を通知する'] };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

test('指紋: acceptance_ids の欄が無い UC は従来と同じ値 (spec_ids の昇順ごとに ID と全文面を並べた sha256)', () => {
  const root = makeRoot(['    spec_ids: [SPEC-001-02, SPEC-001-01]'], CRITERIA);
  const expected = sha('SPEC-001-01\n貸出できる\n上限なら拒否する\n返却できる\n\nSPEC-001-02\n延滞を通知する');
  assert.equal(rs.acceptanceSha256(root, 'register-loan'), expected);
});

test('指紋: acceptance_ids がある UC は、割り当てていない受入基準の文面が変わっても変わらない', () => {
  const root = makeRoot(['    spec_ids: [SPEC-001-01, SPEC-001-02]', '    acceptance_ids: [SPEC-001-02-1, SPEC-001-01-1]'], CRITERIA);
  const before = rs.acceptanceSha256(root, 'register-loan');
  assert.match(before, /^[0-9a-f]{64}$/);
  // 割り当てていない SPEC-001-01-2 / -3 の文面を変え、末尾に受入基準を足す
  writeRequirements(root, { 'SPEC-001-01': ['貸出できる', '上限を超えたら拒否する', '返却日を記録する', '新しい受入基準'], 'SPEC-001-02': ['延滞を通知する'] });
  assert.equal(rs.acceptanceSha256(root, 'register-loan'), before);
});

test('指紋: acceptance_ids がある UC は、割り当てた受入基準の文面か、割り当ての ID が変わると変わる (ID の並び順では変わらない)', () => {
  const root = makeRoot(['    spec_ids: [SPEC-001-01, SPEC-001-02]', '    acceptance_ids: [SPEC-001-02-1, SPEC-001-01-1]'], CRITERIA);
  const before = rs.acceptanceSha256(root, 'register-loan');
  writeRequirements(root, { ...CRITERIA, 'SPEC-001-01': ['貸出日を記録して貸出できる', '上限なら拒否する', '返却できる'] });
  assert.notEqual(rs.acceptanceSha256(root, 'register-loan'), before);
  writeRequirements(root, CRITERIA);
  assert.equal(rs.acceptanceSha256(root, 'register-loan'), before);
  const reordered = makeRoot(['    spec_ids: [SPEC-001-01, SPEC-001-02]', '    acceptance_ids: [SPEC-001-01-1, SPEC-001-02-1]'], CRITERIA);
  assert.equal(rs.acceptanceSha256(reordered, 'register-loan'), before);
  const more = makeRoot(['    spec_ids: [SPEC-001-01, SPEC-001-02]', '    acceptance_ids: [SPEC-001-01-1, SPEC-001-01-2, SPEC-001-02-1]'], CRITERIA);
  assert.notEqual(rs.acceptanceSha256(more, 'register-loan'), before);
});

test('指紋: 仕様の全受入基準を acceptance_ids に書いた UC と、欄が無い UC は別の値 (単位の切り替えも変更として見つかる)', () => {
  const byIds = makeRoot(['    spec_ids: [SPEC-001-02]', '    acceptance_ids: [SPEC-001-02-1]'], CRITERIA);
  const bySpec = makeRoot(['    spec_ids: [SPEC-001-02]'], CRITERIA);
  assert.notEqual(rs.acceptanceSha256(byIds, 'register-loan'), rs.acceptanceSha256(bySpec, 'register-loan'));
});

// --- 受入基準が 0 件の UC (acceptance_ids: [] + no_acceptance_reason) ---

test('acceptance: 受入基準 0 件の UC と認めるのは、acceptance_ids: [] と空でない no_acceptance_reason の両方があるときだけ', () => {
  const { hasNoAcceptance } = require(path.join(LIB, 'acceptance'));
  assert.equal(hasNoAcceptance({ acceptance_ids: [], no_acceptance_reason: '設定だけ' }), true);
  assert.equal(hasNoAcceptance({ acceptance_ids: [] }), false);
  assert.equal(hasNoAcceptance({ acceptance_ids: [], no_acceptance_reason: ' ' }), false);
  assert.equal(hasNoAcceptance({ acceptance_ids: ['SPEC-001-01-1'], no_acceptance_reason: '設定だけ' }), false);
  assert.equal(hasNoAcceptance({ no_acceptance_reason: '設定だけ' }), false);
  assert.deepEqual(ucAcceptance({ spec_ids: ['SPEC-001-01'], acceptance_ids: [], no_acceptance_reason: '設定だけ' }, IDX), { by: 'acceptance', items: [] });
});

test('指紋: 受入基準 0 件の UC は空の集合の指紋を返す (理由の文面や、spec_ids の仕様の受入基準が変わっても変わらない)', () => {
  const root = makeRoot(['    spec_ids: [SPEC-001-01]', '    acceptance_ids: []', '    no_acceptance_reason: 設定の割り当てだけの機能'], CRITERIA);
  const h = rs.acceptanceSha256(root, 'register-loan');
  assert.equal(h, sha('acceptance_ids'));
  const other = makeRoot(['    spec_ids: []', '    acceptance_ids: []', '    no_acceptance_reason: 別の理由'], { 'SPEC-001-01': ['文面を変えた'] });
  assert.equal(rs.acceptanceSha256(other, 'register-loan'), h);
});
