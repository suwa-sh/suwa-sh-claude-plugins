'use strict';

/**
 * kinds/rdbSchema.js — 契約の種類 `rdb-schema` (RDB の表の定義)。
 *
 * 正本: contracts/db/rdb-schema.yaml (入口: domains の一覧) と db/domains/<id>.yaml (サブドメインごとの表)。
 * まとめ: generated/rdb-schema.bundle.yaml と table-index.yaml、機能ごとの切り出し: generated/slices/<slug>/rdb-slice.yaml。
 * 移行ファイル・契約テスト・契約からのコードは、担当が書く (0.5.0。プラグインは作らない)。
 */

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const C = require('../contractsDir');
const { parseYaml } = require('../../../../d2-common/scripts/lib/yaml');

const BUNDLE = 'rdb-schema.bundle.yaml';

// ---- 正本の読み込み・検査・切り出し (compileRdbSchema.js が回す) ----------------

const ENTRY_VERSION = 'distillery2.rdb-split/v1';
const ALLOWED_TYPES = new Set(['string', 'integer', 'bigint', 'decimal', 'boolean', 'date', 'datetime', 'text', 'uuid']);
// 生成 SQL の識別子として安全な名前だけ許す。ハイフン等を含む名前は引用が要り、DDL に素で埋めると壊れる。
// 表と列の名前は、入口で SQL 識別子規則に制限しておく (Finding 2)。
const safeName = v => typeof v === 'string' && /^[a-z][a-z0-9_]*$/.test(v);
const TABLE_KEYS = new Set(['name', 'description', 'columns', 'primary_key', 'indexes', 'foreign_keys', 'checks']);
const CHECK_KEYS = new Set(['name', 'expression']);
const INDEX_KEYS = new Set(['name', 'unique', 'columns', 'where', 'description']);
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const arr = (v, label) => { assert(Array.isArray(v), `${label}: expected array`); return v; };
const unique = (v, label) => assert(new Set(v).size === v.length, `${label}: duplicate`);

// 式は保存するだけ。DB 製品の構文の解釈や実行はしない。
const expression = v => typeof v === 'string' && v.trim() && !v.includes('\0');

function read(file) {
  assert(fs.existsSync(file) && !fs.lstatSync(file).isSymbolicLink(), `missing or symlink: ${file}`);
  return parseYaml(fs.readFileSync(file, 'utf8'));
}
function columnsExist(cols, table, label) {
  arr(cols, label); assert(cols.length > 0, `${label}: empty`); unique(cols, label);
  for (const c of cols) assert(table.columns.some(x => x.name === c), `${label}: missing column ${c}`);
}

/** 入口 + domains を読み、全テーブルを検証して Map<name, table> と所有サブドメインを返す。 */
function loadTables(dbDir) {
  const entry = path.join(dbDir, 'rdb-schema.yaml');
  const source = read(entry);
  assert(source.schema_version === ENTRY_VERSION && source.datastore === 'rdb', `unsupported rdb entry (need ${ENTRY_VERSION})`);
  assert(!('tables' in source), 'entry must not contain tables: define them in domains/');
  if (source.metadata !== undefined) {
    assert(source.metadata && typeof source.metadata === 'object' && !Array.isArray(source.metadata), 'metadata: expected mapping');
  }
  const domains = arr(source.domains, 'domains');
  assert(domains.length > 0, 'domains cannot be empty');
  unique(domains.map(d => d.id), 'domain id'); unique(domains.map(d => d.file), 'domain file');
  const tables = new Map(), owners = new Map();
  for (const domain of domains) {
    assert(safeName(domain.id), `invalid domain id: ${domain.id}`);
    assert(domain.file === `domains/${domain.id}.yaml`, `domain file must be domains/${domain.id}.yaml`);
    const doc = read(path.join(dbDir, domain.file));
    assert(doc.subdomain_id === domain.id, `subdomain identity mismatch: ${domain.file}`);
    for (const table of arr(doc.tables, `${domain.id} tables`)) {
      assert(safeName(table.name), `invalid table name: ${table.name}`);
      assert(!tables.has(table.name), `duplicate table: ${table.name}`);
      tables.set(table.name, table); owners.set(table.name, domain.id);
    }
  }
  assert(tables.size > 0, 'no tables');
  validateTables(tables);
  return { source, domains, tables, owners };
}

function validateTables(tables) {
  for (const [name, table] of tables) {
    assert(typeof table.description === 'string' && table.description.trim(), `${name}: table description required`);
    arr(table.columns, `${name} columns`); assert(table.columns.length > 0, `${name}: no columns`);
    unique(table.columns.map(c => c.name), `${name} column`);
    for (const col of table.columns) {
      assert(safeName(col.name) && ALLOWED_TYPES.has(col.type) && typeof col.nullable === 'boolean',
        `${name}.${col.name}: invalid column/type/nullable`);
      assert(typeof col.description === 'string' && col.description.trim(), `${name}.${col.name}: column description required`);
      if (col.default !== undefined) assert(expression(col.default), `${name}.${col.name}: default must be a non-empty expression string`);
      if (col.enum !== undefined) {
        arr(col.enum, `${name}.${col.name} enum`); assert(col.enum.length > 0, `${name}.${col.name}: empty enum`);
        unique(col.enum, `${name}.${col.name} enum`);
        for (const v of col.enum) assert(typeof v === 'string' && v.trim(), `${name}.${col.name}: enum values must be non-empty strings`);
      }
    }
    columnsExist(table.primary_key, table, `${name} primary key`);
    for (const k of table.primary_key) assert(!table.columns.find(c => c.name === k).nullable, `${name}.${k}: nullable primary key`);
    // 表に書けるキーを決めておく。独自のキー (x-... など) は、まとめ・切り出し・契約テストのどれにも届かないので誤りにする
    for (const key of Object.keys(table)) {
      assert(TABLE_KEYS.has(key), `${name}: unknown table key "${key}" (書けるのは ${[...TABLE_KEYS].join(' / ')}。条件付きの一意索引は indexes に unique: true と where で書く)`);
    }
    const checks = table.checks === undefined ? [] : arr(table.checks, `${name} checks`);
    for (const check of checks) {
      assert(check && safeName(check.name), `${name}: invalid check name`);
      for (const key of Object.keys(check)) assert(CHECK_KEYS.has(key), `${name} check ${check.name}: unknown key "${key}"`);
      assert(expression(check.expression), `${name} check ${check.name}: expression must be a non-empty string`);
    }
    unique(checks.map(c => c.name), `${name} check`);
    if (table.indexes !== undefined) arr(table.indexes, `${name} indexes`);
    unique((table.indexes || []).map(i => i.name), `${name} index`);
    for (const idx of table.indexes || []) {
      assert(safeName(idx.name) && typeof idx.unique === 'boolean', `${name}: invalid index ${idx.name}`);
      for (const key of Object.keys(idx)) assert(INDEX_KEYS.has(key), `${name} index ${idx.name}: unknown key "${key}" (書けるのは ${[...INDEX_KEYS].join(' / ')})`);
      columnsExist(idx.columns, table, `${name} index ${idx.name}`);
      // 条件付きの索引 (部分索引)。where は、その表の列だけを使う SQL の条件を 1 行で書く
      if (idx.where !== undefined) {
        assert(typeof idx.where === 'string' && idx.where.trim() && !/[;\n\r]/.test(idx.where), `${name} index ${idx.name}: where must be a one-line SQL condition without ";"`);
      }
    }
  }
  for (const [name, table] of tables) {
    for (const fk of table.foreign_keys || []) {
      columnsExist(fk.columns, table, `${name} foreign key`);
      const target = tables.get(fk.references?.table);
      assert(target, `${name}: missing FK target ${fk.references?.table}`);
      columnsExist(fk.references.columns, target, `${name} FK target ${target.name}`);
      assert(fk.columns.length === fk.references.columns.length, `${name}: FK arity mismatch`);
      const isUnique = JSON.stringify(target.primary_key) === JSON.stringify(fk.references.columns)
        || (target.indexes || []).some(i => i.unique && i.where === undefined && JSON.stringify(i.columns) === JSON.stringify(fk.references.columns));
      assert(isUnique, `${name}: FK target is not an unconditional unique key`);
      fk.columns.forEach((c, i) => assert(
        table.columns.find(x => x.name === c).type === target.columns.find(x => x.name === fk.references.columns[i]).type,
        `${name}.${c}: FK type mismatch`));
      if (fk.on_delete) assert(['CASCADE', 'SET NULL', 'RESTRICT', 'NO ACTION', 'SET DEFAULT'].includes(fk.on_delete), `${name}: invalid on_delete`);
      if (fk.on_delete === 'SET NULL') assert(fk.columns.every(c => table.columns.find(x => x.name === c).nullable), `${name}: SET NULL on non-null column`);
    }
  }
}

/** uc.tables を起点に、推移的 FK 参照先を read_only 外部テーブル (キー列のみ) として含む slice を作る。 */
function ucSlice(tables, owners, ucTables) {
  const local = ucTables.map(n => { assert(tables.has(n), `uc-index references unknown table: ${n}`); return tables.get(n); });
  const localSet = new Set(ucTables);
  const required = new Map();
  const queue = [...local], visited = new Set();
  while (queue.length) {
    const table = queue.shift();
    if (visited.has(table.name)) continue;
    visited.add(table.name);
    for (const fk of table.foreign_keys || []) {
      const target = tables.get(fk.references.table);
      if (!localSet.has(target.name)) {
        if (!required.has(target.name)) required.set(target.name, new Set(target.primary_key));
        fk.references.columns.forEach(c => required.get(target.name).add(c));
      }
      queue.push(target);
    }
  }
  const external = [...required.keys()].sort((a, b) => a.localeCompare(b, 'en')).map(tname => {
    const table = tables.get(tname);
    const keys = required.get(tname);
    for (const fk of table.foreign_keys || []) fk.columns.forEach(c => keys.add(c));
    return {
      name: table.name, owner_subdomain_id: owners.get(table.name), read_only: true,
      columns: table.columns.filter(c => keys.has(c.name)), primary_key: table.primary_key,
      foreign_keys: table.foreign_keys || [],
      indexes: (table.indexes || []).filter(i => i.unique && i.columns.every(c => keys.has(c))),
    };
  });
  const localOrdered = [...local].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return { schema_version: 'distillery2.rdb-slice/v1', tables: localOrdered, external_tables: external };
}

function compile(contractsDir) {
  const dbDir = path.join(contractsDir, 'db');
  const { source, tables, owners } = loadTables(dbDir);
  const ucIndex = C.readUcIndex(contractsDir);
  const ordered = [...tables.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const files = new Map();
  const bundle = C.encodeYaml({
    version: source.version, datastore: 'rdb',
    ...(source.metadata === undefined ? {} : { metadata: source.metadata }),
    tables: ordered,
  });
  const decoded = parseYaml(bundle);
  const decodedNames = Array.isArray(decoded.tables) ? decoded.tables.map(t => t?.name).sort() : [];
  assert(JSON.stringify(decodedNames) === JSON.stringify([...tables.keys()].sort()),
    `${BUNDLE}: 読み戻した表の一覧が契約の正本と一致しない`);
  assert(isDeepStrictEqual(decoded.metadata, source.metadata),
    `${BUNDLE}: 読み戻した補足が契約の正本と一致しない`);
  files.set(BUNDLE, bundle);
  files.set('table-index.yaml', C.encodeYaml({
    schema_version: 'distillery2.rdb-table-index/v1', generated: true,
    tables: ordered.map(t => ({ table: t.name, subdomain_id: owners.get(t.name), source: `../db/domains/${owners.get(t.name)}.yaml` })),
  }));
  for (const uc of ucIndex.ucs) {
    if (!uc.tables.length) continue;
    files.set(`slices/${uc.slug}/rdb-slice.yaml`, C.encodeYaml(ucSlice(tables, owners, [...uc.tables].sort())));
  }
  return { files, ucIndex };
}

module.exports = {
  type: 'rdb-schema',
  ucIndexKey: 'tables',
  elementLabel: 'table',
  source: 'db/rdb-schema.yaml',
  compiledBy: 'compileRdbSchema',
  bundleFile: BUNDLE,
  compile,
  readBundle: contractsDir => C.readBundle(contractsDir, BUNDLE),
  missingBundle: `${BUNDLE} が無い。compileRdbSchema を先に実行`,
  elementIds: bundle => ((bundle && bundle.tables) || []).map(t => t.name),
  missingElement: id => `table ${id} は rdb-schema.bundle に存在しない`,
  slice: { file: 'rdb-slice.yaml' },
  // 関与ティア: カタログの提供するティアと使うティア
  tiers: contract => [contract.provider, ...(contract.consumers || [])],
  // 契約の要素を提供するティア: カタログの provider
  providerTiers: contract => [contract.provider].filter(Boolean),
  // スクリプトとテストが使う中身
  loadTables, validateTables, ucSlice,
};
