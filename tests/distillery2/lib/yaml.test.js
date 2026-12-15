'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseYaml, stringifyYaml, parseValue } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/yaml');

test('scalars, nested maps, arrays', () => {
  const doc = parseYaml(['name: loan', 'count: 3', 'ratio: 0.5', 'ok: true', 'none: ~', 'tags: [a, "b c", 1]', 'flow: {x: 1, y: pass}', 'nested:', '  deep:', '    key: v', 'list:', '  - one', '  - 2'].join('\n'));
  assert.deepEqual(doc, { name: 'loan', count: 3, ratio: 0.5, ok: true, none: null, tags: ['a', 'b c', 1], flow: { x: 1, y: 'pass' }, nested: { deep: { key: 'v' } }, list: ['one', 2] });
});

test('array of objects with sibling keys and nested first key (v1 が壊していた形)', () => {
  const doc = parseYaml(['items:', '  - id: a', '    meta:', '      k: 1', '  - meta:', '      k: 2', '    id: b', '  - list:', '      - x', '      - y', '    id: c'].join('\n'));
  assert.deepEqual(doc.items, [{ id: 'a', meta: { k: 1 } }, { meta: { k: 2 }, id: 'b' }, { list: ['x', 'y'], id: 'c' }]);
});

test('block scalars keep relative indent, drop trailing newline, fold with >', () => {
  const doc = parseYaml(['lit: |', '  line1', '    indented', '', '  line3', '', 'strip: |-', '  a', 'fold: >', '  one', '  two', 'after: 1', 'inArr:', '  - text: |', '      Given x', '      - not a list', '    id: q'].join('\n'));
  assert.equal(doc.lit, 'line1\n  indented\n\nline3');
  assert.equal(doc.strip, 'a');
  assert.equal(doc.fold, 'one two');
  assert.equal(doc.after, 1);
  assert.deepEqual(doc.inArr, [{ text: 'Given x\n- not a list', id: 'q' }]);
});

test('JSON text is parsed as JSON', () => {
  assert.deepEqual(parseYaml('{"a": [1, 2]}'), { a: [1, 2] });
});

test('quoted strings and trailing comments', () => {
  const doc = parseYaml(['a: "x: y" # comment', "b: 'it''s'", 'c: plain # note', '"quoted key": 1'].join('\n'));
  assert.deepEqual(doc, { a: 'x: y', b: "it's", c: 'plain', 'quoted key': 1 });
});

test('値がコメントだけなら空として読み、引用した # とブロックの本文は保つ', () => {
  const yaml = [
    'empty: # 後で記入', 'nested: # 補足', '  key: value',
    'items:', '  - # コメントに : がある', '  - # 入れ子', '    id: item',
    '  - reason: # 後で記入', '    quoted: "# 記号"',
    "single: '# 記号'", 'literal: |', '  # 本文', '  続き',
  ].join('\n');
  assert.deepEqual(parseYaml(yaml), {
    empty: null, nested: { key: 'value' },
    items: [null, { id: 'item' }, { reason: null, quoted: '# 記号' }],
    single: '# 記号', literal: '# 本文\n続き',
  });
  assert.equal(parseValue('# コメント'), null);
});

test('コメントを除いてから値の型を決め、免除の理由は空白以外を含む文字列に限る', () => {
  const { load } = require('js-yaml');
  const { hasNoAcceptance } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/acceptance');
  for (const [value, exempt] of [
    ['"" # "TBD"', false], ["' ' # 'TBD'", false], ['Null', false], ['NULL', false], ['~', false],
    ['# 未記入', false], ['', false], ['FALSE', false], ['42', false], ['[]', false],
    ['"# 記号" # "メモ"', true], ["'it''s # a reason'\t# 'note'", true], ['a#b', true],
    ['"NULL"', true], ["it's a reason # note", true],
  ]) {
    const yaml = `acceptance_ids: []\nno_acceptance_reason: ${value}\n`;
    const uc = parseYaml(yaml);
    assert.deepEqual(uc, load(yaml), value);
    assert.equal(hasNoAcceptance(uc), exempt, value);
  }
});

test('引用したキーはブロック、配列内、flow のどれでも引用の外で区切る', () => {
  const value = { 'role:reader': 'select', 'list:grants': [{ 'role:"writer': 'insert' }], 'colon:key': 'value' };
  assert.deepEqual(parseYaml(stringifyYaml(value)), value);
  assert.deepEqual(parseYaml("items:\n  - 'role:''reader': 'select'\n  - 'role:writer'"), {
    items: [{ "role:'reader": 'select' }, 'role:writer'],
  });
  const key = 'role:",writer';
  assert.deepEqual(parseYaml(`flow: { "role:reader": select, ${JSON.stringify(key)}: insert, "": empty }`), {
    flow: { 'role:reader': 'select', [key]: 'insert', '': 'empty' },
  });
});

test('stringifyYaml round-trips through parseYaml', () => {
  const value = { stage: 'tier', completed_at: '2026-09-23T00:00:00Z', attempt: 2, ok: true, none: null, tags: ['@uc:loan', 'x'], summary: { pass: 3, fail: 0 }, items: [{ id: 'a', nested: { k: 'v' } }, { id: 'b', list: [1, 2] }], tricky: 'a: b', empty: [], emptyObj: {}, multi: 'l1\nl2' };
  const text = stringifyYaml(value);
  assert.deepEqual(parseYaml(text), value);
});

test('入れ子の配列は空の配列や後続のキーも含めて往復できる', () => {
  const grants = [['reader', 'select'], [], [['writer', { operations: [['insert'], []] }]]];
  const value = { metadata: { grants }, tables: [{ name: 'books' }] };
  assert.deepEqual(parseYaml(stringifyYaml(value)), value);
  assert.deepEqual(parseYaml(stringifyYaml(grants)), grants);
  assert.deepEqual(parseYaml('items:\n  -\n  - second\nafter: true'), { items: [null, 'second'], after: true });
});

test('stringifyYaml: YAML 1.1 の読み手が文字列以外に読む形 (日付・yes/no・16 進・指数など) を囲い、往復で文字列のまま (0.3.0 の実地確認)', () => {
  const vals = ['2026-12-01', '2026-12-01T10:00:00+09:00', 'yes', 'No', 'on', 'OFF', 'y', 'True', 'NULL', '0x1F', '0o17', '1e3', '+1', '1_000', '.inf', '.NaN', '-.5'];
  for (const v of vals) {
    const text = stringifyYaml({ v });
    assert.equal(text, 'v: ' + JSON.stringify(v), v);
    assert.deepEqual(parseYaml(text), { v }, v);
  }
  for (const v of ['2.2.5', 'room-a', 'yesterday', 'v1']) assert.equal(stringifyYaml({ v }), 'v: ' + v, v);
});
