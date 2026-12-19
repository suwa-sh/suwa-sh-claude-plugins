'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SCRIPTS, freshContracts } = require('./support');
const { parseYaml } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/yaml');
const { bundleElements } = require(path.join(SCRIPTS, 'lib/contractKinds'));
const { testDbPlan } = require('../../../plugins/distillery2/skills/d2-common/scripts/runGates');
const contracts = require(path.join(SCRIPTS, 'lib/contractsDir'));

const compileRdbSchema = require(path.join(SCRIPTS, 'compileRdbSchema.js'));

test('bundle・table-index・rdb-slice を生成する', () => {
  const { contractsDir } = freshContracts();
  const r = compileRdbSchema.run(contractsDir);
  assert.equal(r.status, 'generated');
  const gen = path.join(contractsDir, 'generated');
  const bundle = parseYaml(fs.readFileSync(path.join(gen, 'rdb-schema.bundle.yaml'), 'utf8'));
  assert.deepEqual(bundle.tables.map(t => t.name), ['books', 'loans']);
  const index = parseYaml(fs.readFileSync(path.join(gen, 'table-index.yaml'), 'utf8'));
  assert.equal(index.tables.find(t => t.table === 'loans').subdomain_id, 'loans');
  const slice = parseYaml(fs.readFileSync(path.join(gen, 'slices/loan-register/rdb-slice.yaml'), 'utf8'));
  assert.deepEqual(slice.tables.map(t => t.name), ['books', 'loans']);
});

test('正本のカタログに DB があるときだけ入口を読み、以前の生成物も照合する', () => {
  const { contractsDir } = freshContracts();
  compileRdbSchema.run(contractsDir);
  const file = path.join(contractsDir, 'contracts.json');
  const withDb = contracts.readCatalog(contractsDir);
  const withoutDb = { ...withDb, contracts: withDb.contracts.filter(({ type }) => type !== 'rdb-schema') };
  fs.writeFileSync(file, JSON.stringify(withoutDb));
  fs.rmSync(path.join(contractsDir, 'db/rdb-schema.yaml'));
  assert.throws(() => compileRdbSchema.run(contractsDir, true), /obsolete/);
  assert.equal(compileRdbSchema.run(contractsDir).files, 0);
  assert.equal(compileRdbSchema.run(contractsDir, true).files, 0);
  fs.writeFileSync(file, JSON.stringify(withDb));
  assert.throws(() => compileRdbSchema.run(contractsDir, true), /missing or symlink/);
});

test('UC が一部テーブルだけ使う場合、FK 参照先は external_tables にキー列だけで載る', () => {
  const { contractsDir } = freshContracts();
  // uc-index を loans だけ使う形へ書き換える
  const uc = path.join(contractsDir, 'uc-index.yaml');
  fs.writeFileSync(uc, fs.readFileSync(uc, 'utf8').replace(/    tables:\n      - loans\n      - books/, '    tables:\n      - loans'));
  compileRdbSchema.run(contractsDir);
  const slice = parseYaml(fs.readFileSync(path.join(contractsDir, 'generated/slices/loan-register/rdb-slice.yaml'), 'utf8'));
  assert.deepEqual(slice.tables.map(t => t.name), ['loans']);
  const books = slice.external_tables.find(t => t.name === 'books');
  assert.ok(books, 'books が external_tables に載る');
  assert.equal(books.read_only, true);
  // FK 参照キー (id) だけを含み、非キー列 (title) は含まない
  assert.deepEqual(books.columns.map(c => c.name), ['id']);
});

test('ハイフン付きテーブル名は SQL 識別子規則に反するので reject する (Finding 2)', () => {
  const { contractsDir } = freshContracts();
  const dom = path.join(contractsDir, 'db/domains/loans.yaml');
  fs.writeFileSync(dom, fs.readFileSync(dom, 'utf8').replace('- name: loans', '- name: order-items'));
  assert.throws(() => compileRdbSchema.run(contractsDir), /invalid table name/);
});

test('tables を空にした UC の rdb-slice は削除し、--check で stale とする (Finding 5)', () => {
  const { contractsDir } = freshContracts();
  compileRdbSchema.run(contractsDir);
  const slicePath = path.join(contractsDir, 'generated/slices/loan-register/rdb-slice.yaml');
  assert.ok(fs.existsSync(slicePath), '初回生成で rdb-slice がある');
  // UC の tables を空にする
  const uc = path.join(contractsDir, 'uc-index.yaml');
  fs.writeFileSync(uc, fs.readFileSync(uc, 'utf8').replace(/    tables:\n      - loans\n      - books/, '    tables: []'));
  // --check は旧 slice を stale (obsolete) として報告
  assert.throws(() => compileRdbSchema.run(contractsDir, true), /obsolete|Stale generated RDB/);
  // 通常生成は旧 slice を削除する
  const r = compileRdbSchema.run(contractsDir);
  assert.ok(!fs.existsSync(slicePath), 'tables 空の UC の rdb-slice は削除される');
  assert.ok(r.removed.includes('generated/slices/loan-register/rdb-slice.yaml'));
});

test('--check は生成直後は成功し、domain を編集すると失敗する', () => {
  const { contractsDir } = freshContracts();
  compileRdbSchema.run(contractsDir);
  assert.equal(compileRdbSchema.run(contractsDir, true).status, 'current');
  const dom = path.join(contractsDir, 'db/domains/loans.yaml');
  fs.writeFileSync(dom, fs.readFileSync(dom, 'utf8').replace('貸出状態', '貸出のステータス'));
  assert.throws(() => compileRdbSchema.run(contractsDir, true), /Stale generated RDB/);
});

const PARTIAL = '      - name: loans_open_book_id_key\n        columns:\n          - book_id\n        unique: true\n        where: "status = \'borrowed\'"\n        description: 同じ書籍の未返却の貸出は 1 つまで\n';

test('条件付きの一意索引は indexes に unique: true と where で書ける。まとめと切り出しに残る (DDL は担当が書く)', () => {
  const { contractsDir } = freshContracts();
  const dom = path.join(contractsDir, 'db/domains/loans.yaml');
  fs.appendFileSync(dom, PARTIAL);
  compileRdbSchema.run(contractsDir);
  const bundle = parseYaml(fs.readFileSync(path.join(contractsDir, 'generated/rdb-schema.bundle.yaml'), 'utf8'));
  const idx = bundle.tables.find(t => t.name === 'loans').indexes.find(i => i.name === 'loans_open_book_id_key');
  assert.equal(idx.where, "status = 'borrowed'");
  const slice = parseYaml(fs.readFileSync(path.join(contractsDir, 'generated/slices/loan-register/rdb-slice.yaml'), 'utf8'));
  assert.ok(slice.tables.find(t => t.name === 'loans').indexes.some(i => i.where), '切り出しにも条件が残る');
});

test('条件付きの一意索引: where が空・複数行・";" 入りは誤り。外部キーの参照先にはできない', () => {
  for (const bad of ['""', '"a = 1; DROP TABLE loans"']) {
    const { contractsDir } = freshContracts();
    fs.appendFileSync(path.join(contractsDir, 'db/domains/loans.yaml'), PARTIAL.replace('"status = \'borrowed\'"', bad));
    assert.throws(() => compileRdbSchema.run(contractsDir), /where must be a one-line SQL condition/, bad);
  }
  const { contractsDir } = freshContracts();
  const books = path.join(contractsDir, 'db/domains/catalog.yaml');
  const loans = path.join(contractsDir, 'db/domains/loans.yaml');
  // books.title に条件付きの一意索引を置き、loans から title を参照させる
  fs.writeFileSync(books, fs.readFileSync(books, 'utf8').replace('        unique: false', '        unique: true\n        where: "title <> \'\'"'));
  fs.writeFileSync(loans, fs.readFileSync(loans, 'utf8')
    .replace('      - name: status\n        type: string', '      - name: book_title\n        type: text\n        nullable: false\n        description: 書籍の題\n      - name: status\n        type: string')
    .replace('        on_delete: RESTRICT\n', '        on_delete: RESTRICT\n      - columns:\n          - book_title\n        references:\n          table: books\n          columns:\n            - title\n'));
  assert.throws(() => compileRdbSchema.run(contractsDir), /FK target is not an unconditional unique key/);
});

test('表と索引に、決めていないキー (独自の x-... など) を書くと誤りにする', () => {
  const a = freshContracts();
  fs.appendFileSync(path.join(a.contractsDir, 'db/domains/loans.yaml'), '    x-partial-unique-indexes:\n      - name: loans_open_book_id_key\n        columns:\n          - book_id\n        where: "status = \'borrowed\'"\n');
  assert.throws(() => compileRdbSchema.run(a.contractsDir), /unknown table key "x-partial-unique-indexes".*indexes に unique: true と where/);
  const b = freshContracts();
  fs.appendFileSync(path.join(b.contractsDir, 'db/domains/loans.yaml'), PARTIAL.replace('        where:', '        predicate:'));
  assert.throws(() => compileRdbSchema.run(b.contractsDir), /unknown key "predicate"/);
});

test('表が 1 つも無い DB の契約は誤り (骨格の時点で、情報モデルの表を 1 つ以上書く)', () => {
  const { contractsDir } = freshContracts();
  fs.writeFileSync(path.join(contractsDir, 'db/rdb-schema.yaml'), 'schema_version: distillery2.rdb-split/v1\ndatastore: rdb\nversion: 0.1.0\ndomains: []\n');
  assert.throws(() => compileRdbSchema.run(contractsDir), /domains cannot be empty/);
});

const CHECKS = '    checks:\n      - name: known_status\n        expression: "length(status) > 0"\n';

test('metadata に配列を入れ子にしても、まとめから取得できる表とテスト用 DB の手順が残る', () => {
  const { work, contractsDir } = freshContracts();
  const entry = path.join(contractsDir, 'db/rdb-schema.yaml');
  const tables = () => bundleElements(contractsDir, ['rdb-schema']).map(e => e.id).sort();
  const db = { prepare: 'prepare-test-db', migrate: 'migrate-test-db', env: {} };
  const dbJobs = () => testDbPlan('contract', { test_db: db }, { cwd: work }).before.map(job => job.name);
  compileRdbSchema.run(contractsDir);
  const expected = ['books', 'loans'];
  assert.deepEqual(tables(), expected);
  assert.deepEqual(dbJobs(), ['test_db_prepare', 'test_db_migrate']);
  const source = parseYaml(fs.readFileSync(entry, 'utf8'));
  source.metadata = { grants: [['reader', 'select'], ['writer', 'insert']] };
  fs.writeFileSync(entry, JSON.stringify(source));
  compileRdbSchema.run(contractsDir);
  assert.deepEqual(tables(), expected);
  assert.deepEqual(dbJobs(), ['test_db_prepare', 'test_db_migrate']);
  const bundle = parseYaml(fs.readFileSync(path.join(contractsDir, 'generated/rdb-schema.bundle.yaml'), 'utf8'));
  assert.deepEqual(bundle.metadata, source.metadata);
});

test('コロンを含む補足のキーを YAML と JSON の正本から保持する', () => {
  const { contractsDir } = freshContracts();
  const entry = path.join(contractsDir, 'db/rdb-schema.yaml');
  const original = fs.readFileSync(entry, 'utf8');
  const metadata = { grants: { 'role:reader': 'select', 'role:writer': 'insert' } };
  for (const source of [
    `${original}\nmetadata:\n  grants:\n    "role:reader": select\n    'role:writer': insert\n`,
    `${original}\nmetadata:\n  grants:\n    role:reader: select\n    role:writer: insert\n`,
    JSON.stringify({ ...parseYaml(original), metadata }),
  ]) {
    fs.writeFileSync(entry, source);
    compileRdbSchema.run(contractsDir);
    const bundle = parseYaml(fs.readFileSync(path.join(contractsDir, 'generated/rdb-schema.bundle.yaml'), 'utf8'));
    assert.deepEqual(bundle.tables.map(table => table.name), ['books', 'loans']);
    assert.deepEqual(bundle.metadata, metadata);
  }
});

test('読み戻した補足が変わっていれば、生成物を書き換える前に止める', (t) => {
  const { contractsDir } = freshContracts();
  const bundle = path.join(contractsDir, 'generated/rdb-schema.bundle.yaml');
  const entry = path.join(contractsDir, 'db/rdb-schema.yaml');
  fs.appendFileSync(entry, '\nmetadata:\n  grants:\n    "role:reader": select\n');
  compileRdbSchema.run(contractsDir);
  const previous = fs.readFileSync(bundle, 'utf8');
  const original = contracts.encodeYaml;
  t.mock.method(contracts, 'encodeYaml', value => original(value.datastore === 'rdb'
    ? { ...value, metadata: { grants: {} } }
    : value));
  assert.throws(() => compileRdbSchema.run(contractsDir), /読み戻した補足が契約の正本と一致しない/);
  assert.equal(fs.readFileSync(bundle, 'utf8'), previous);
});

test('読み戻したまとめから表が欠けていれば、生成物を書き換える前に止める', (t) => {
  const { contractsDir } = freshContracts();
  const bundle = path.join(contractsDir, 'generated/rdb-schema.bundle.yaml');
  const original = contracts.encodeYaml;
  compileRdbSchema.run(contractsDir);
  const previous = fs.readFileSync(bundle, 'utf8');
  t.mock.method(contracts, 'encodeYaml', value => original(value.datastore === 'rdb'
    ? { ...value, tables: value.tables.slice(1) }
    : value));
  assert.throws(() => compileRdbSchema.run(contractsDir), /読み戻した表の一覧が契約の正本と一致しない/);
  assert.equal(fs.readFileSync(bundle, 'utf8'), previous);
});

test('DB の列の既定値と CHECK をまとめと切り出しに、metadata をまとめに保存する', () => {
  const { contractsDir } = freshContracts();
  const entry = path.join(contractsDir, 'db/rdb-schema.yaml');
  const domain = path.join(contractsDir, 'db/domains/loans.yaml');
  fs.appendFileSync(entry, '\nmetadata:\n  grants:\n    reader: read\n  rationale: 貸出の追跡\n  source: old-loans\n');
  fs.writeFileSync(domain, fs.readFileSync(domain, 'utf8').replace('        enum:', '        default: "\'borrowed\'"\n        enum:') + CHECKS);
  compileRdbSchema.run(contractsDir);
  const read = rel => parseYaml(fs.readFileSync(path.join(contractsDir, 'generated', rel), 'utf8'));
  const bundle = read('rdb-schema.bundle.yaml');
  const slice = read('slices/loan-register/rdb-slice.yaml');
  for (const { tables } of [bundle, slice]) {
    const loans = tables.find(t => t.name === 'loans');
    assert.equal(loans.columns.find(c => c.name === 'status').default, "'borrowed'");
    assert.deepEqual(loans.checks, [{ name: 'known_status', expression: 'length(status) > 0' }]);
  }
  assert.deepEqual(bundle.metadata, { grants: { reader: 'read' }, rationale: '貸出の追跡', source: 'old-loans' });
  assert.equal(slice.metadata, undefined);
  assert.equal(compileRdbSchema.run(contractsDir, true).status, 'current');
  fs.writeFileSync(domain, fs.readFileSync(domain, 'utf8').replace('> 0', '> 1'));
  assert.throws(() => compileRdbSchema.run(contractsDir, true), /Stale generated RDB/);
});

test('DB の既定値・CHECK の誤った形や重複、マッピング以外の metadata は落とす', () => {
  const { contractsDir } = freshContracts();
  const domain = path.join(contractsDir, 'db/domains/loans.yaml');
  const original = fs.readFileSync(domain, 'utf8');
  for (const [input, error] of [
    [original.replace('        enum:', '        default: 0\n        enum:'), /default must be/],
    [original.replace('        enum:', '        default: " " \n        enum:'), /default must be/],
    [original + CHECKS.replace('expression: "length(status) > 0"', 'expression: false'), /expression must be/],
    [original + CHECKS.replace('known_status', 'bad-name'), /invalid check name/],
    [original + CHECKS + CHECKS.split('\n').slice(1).join('\n'), /check: duplicate/],
    [original + CHECKS.replace('expression:', 'where:'), /unknown key "where"/],
  ]) {
    fs.writeFileSync(domain, input);
    assert.throws(() => compileRdbSchema.run(contractsDir), error);
  }
  fs.writeFileSync(domain, original);
  fs.appendFileSync(path.join(contractsDir, 'db/rdb-schema.yaml'), '\nmetadata: []\n');
  assert.throws(() => compileRdbSchema.run(contractsDir), /metadata: expected mapping/);
});
