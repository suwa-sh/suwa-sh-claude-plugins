'use strict';

/**
 * kinds/rdbSchema.js — 契約の種類 `rdb-schema` (RDB の表の定義)。
 *
 * 正本: contracts/db/rdb-schema.yaml (入口: domains の一覧) と db/domains/<id>.yaml (サブドメインごとの表)。
 * まとめ: generated/rdb-schema.bundle.yaml と table-index.yaml、機能ごとの切り出し: generated/slices/<slug>/rdb-slice.yaml。
 * 契約から作るもの:
 *  - 提供するティア (datastore_owner) の migration (言語を問わない SQL)
 *  - 契約テスト: 提供するティアの組が typescript なら vitest と pglite の db-schema.test.ts、
 *    ほかの組と組なしなら node:test と一時の PostgreSQL (initdb / pg_ctl) の db-schema.test.mjs
 *  - 契約からのコード (使うティアの組ごと): typescript = tables.ts (row 型と名前の定数) / bash = 定数のファイルと定義の写し
 */

const fs = require('node:fs');
const path = require('node:path');
const C = require('../contractsDir');
const U = require('../genUtil');
const { parseYaml } = require('../../../../d2-common/scripts/lib/yaml');

const BUNDLE = 'rdb-schema.bundle.yaml';

// ---- 正本の読み込み・検査・切り出し (compileRdbSchema.js が回す) ----------------

const ENTRY_VERSION = 'distillery2.rdb-split/v1';
const ALLOWED_TYPES = new Set(['string', 'integer', 'bigint', 'decimal', 'boolean', 'date', 'datetime', 'text', 'uuid']);
// 生成 SQL の識別子として安全な名前だけ許す。ハイフン等を含む名前は引用が要り、DDL に素で埋めると壊れる。
// 生成側 (genRdbDdl) は識別子を二重引用符で囲うが、入口でも SQL 識別子規則に制限しておく (Finding 2)。
const safeName = v => typeof v === 'string' && /^[a-z][a-z0-9_]*$/.test(v);
const TABLE_KEYS = new Set(['name', 'description', 'columns', 'primary_key', 'indexes', 'foreign_keys']);
const INDEX_KEYS = new Set(['name', 'unique', 'columns', 'where', 'description']);
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const arr = (v, label) => { assert(Array.isArray(v), `${label}: expected array`); return v; };
const unique = (v, label) => assert(new Set(v).size === v.length, `${label}: duplicate`);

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
  files.set('rdb-schema.bundle.yaml', C.encodeYaml({ version: source.version, datastore: 'rdb', tables: ordered }));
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

// ---- migration・契約テスト・row 型 (genRdbDdl.js が回す) --------------------------

const PG_TYPE = { string: 'text', text: 'text', integer: 'integer', bigint: 'bigint', decimal: 'numeric', boolean: 'boolean', date: 'date', datetime: 'timestamptz', uuid: 'uuid' };
const TS_TYPE = { string: 'string', text: 'string', uuid: 'string', integer: 'number', bigint: 'number', decimal: 'number', boolean: 'boolean', date: 'string', datetime: 'string' };
const enumTypeName = (table, col) => `${table}_${col}`;
// SQL 識別子を二重引用符で囲う。ハイフン等を含む名前でも生成 DDL が壊れない (Finding 2)。
// 組み込み型 (PG_TYPE の値) は識別子ではないので囲わない。ユーザー定義の enum 型だけ囲う。
const q = id => `"${String(id).replace(/"/g, '""')}"`;

/** FK 依存順 (参照先が先) にテーブルを並べる。循環時はアルファベット順にフォールバック。 */
function topoSort(tables) {
  const byName = new Map(tables.map(t => [t.name, t]));
  const out = [], visiting = new Set(), done = new Set();
  let cyclic = false;
  const visit = t => {
    if (done.has(t.name)) return;
    if (visiting.has(t.name)) { cyclic = true; return; }
    visiting.add(t.name);
    for (const fk of t.foreign_keys || []) { const dep = byName.get(fk.references.table); if (dep && dep !== t) visit(dep); }
    visiting.delete(t.name); done.add(t.name); out.push(t);
  };
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en'))) visit(t);
  return cyclic ? [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en')) : out;
}

function columnDef(table, col) {
  const type = col.enum ? q(enumTypeName(table.name, col.name)) : (PG_TYPE[col.type] || 'text');
  return `  ${q(col.name)} ${type}${col.nullable ? '' : ' NOT NULL'}`;
}

/** FK 制約名。テーブル名 + FK 列で決定論的に組む (循環時も安定)。 */
function fkConstraintName(table, fk) { return `${table.name}_${fk.columns.join('_')}_fkey`; }

function tableSql(table) {
  const lines = [];
  const cols = table.columns.map(c => columnDef(table, c));
  cols.push(`  PRIMARY KEY (${table.primary_key.map(q).join(', ')})`);
  // FK は CREATE TABLE に埋めず、全テーブル作成後に ALTER TABLE で足す (循環 FK でも参照先が必ず存在する)。
  // 条件付き (where) の一意索引は、制約にできないので CREATE UNIQUE INDEX ... WHERE で作る
  for (const idx of table.indexes || []) if (idx.unique && idx.where === undefined) cols.push(`  CONSTRAINT ${q(idx.name)} UNIQUE (${idx.columns.map(q).join(', ')})`);
  lines.push(`CREATE TABLE IF NOT EXISTS ${q(table.name)} (`);
  lines.push(cols.join(',\n'));
  lines.push(`);`);
  for (const idx of table.indexes || []) {
    if (idx.unique && idx.where === undefined) continue;
    const where = idx.where === undefined ? '' : ` WHERE ${idx.where.trim()}`;
    lines.push(`CREATE ${idx.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${q(idx.name)} ON ${q(table.name)} (${idx.columns.map(q).join(', ')})${where};`);
  }
  return lines.join('\n');
}

/** 1 本の FK を冪等な ALTER TABLE ADD CONSTRAINT にする。ADD CONSTRAINT には IF NOT EXISTS が無いため DO ブロックで冪等化。 */
function foreignKeySql(table, fk) {
  const onDelete = fk.on_delete ? ` ON DELETE ${fk.on_delete}` : '';
  const name = fkConstraintName(table, fk);
  const clause = `ALTER TABLE ${q(table.name)} ADD CONSTRAINT ${q(name)} FOREIGN KEY (${fk.columns.map(q).join(', ')}) REFERENCES ${q(fk.references.table)} (${fk.references.columns.map(q).join(', ')})${onDelete}`;
  return `DO $$ BEGIN\n  ${clause};\nEXCEPTION WHEN duplicate_object THEN null;\nEND $$;`;
}

function enumTypeSql(table, col) {
  const values = col.enum.map(v => `'${String(v).replace(/'/g, "''")}'`).join(', ');
  // CREATE TYPE には IF NOT EXISTS が無いため DO ブロックで冪等化する
  return `DO $$ BEGIN\n  CREATE TYPE ${q(enumTypeName(table.name, col.name))} AS ENUM (${values});\nEXCEPTION WHEN duplicate_object THEN null;\nEND $$;`;
}

function buildSql(tables) {
  const ordered = topoSort(tables);
  const blocks = ['-- generated by distillery2 — do not edit', ''];
  const enumCols = [];
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en'))) for (const c of t.columns) if (c.enum) enumCols.push([t, c]);
  for (const [t, c] of enumCols) blocks.push(enumTypeSql(t, c));
  if (enumCols.length) blocks.push('');
  for (const t of ordered) { blocks.push(tableSql(t)); blocks.push(''); }
  // 全テーブル作成後に FK を足す。テーブル名昇順で決定論的に (循環 FK でも順序に依存しない)。
  const fkBlocks = [];
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    for (const fk of t.foreign_keys || []) fkBlocks.push(foreignKeySql(t, fk));
  }
  if (fkBlocks.length) { blocks.push('-- foreign keys (ALTER で後付け: 循環参照に対応)'); for (const b of fkBlocks) { blocks.push(b); blocks.push(''); } }
  return blocks.join('\n').replace(/\n+$/, '\n');
}

function rowTypes(tables, header) {
  const lines = [header, ''];
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const typeName = pascal(t.name) + 'Row';
    lines.push(`export type ${typeName} = {`);
    for (const c of t.columns) {
      const base = c.enum ? c.enum.map(v => `'${v}'`).join(' | ') : (TS_TYPE[c.type] || 'string');
      lines.push(`  ${c.name}: ${base}${c.nullable ? ' | null' : ''};`);
    }
    lines.push('};');
    lines.push(`export const ${constName(t.name)}_TABLE = '${t.name}' as const;`);
    const cols = t.columns.map(c => `${c.name}: '${c.name}'`).join(', ');
    lines.push(`export const ${constName(t.name)}_COLUMNS = { ${cols} } as const;`);
    lines.push('');
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}

/** 一意制約のテストで入れる値。n (1 か 2) ごとに違う値にする (値が 1 つしか無い enum だけは同じ値になる)。 */
function sampleValue(col, n) {
  if (col.enum) return col.enum[Math.min(n - 1, col.enum.length - 1)];
  switch (col.type) {
    case 'uuid': return `00000000-0000-4000-8000-00000000000${n}`;
    case 'integer': case 'bigint': case 'decimal': return n;
    case 'boolean': return n === 1;
    case 'date': return `2000-01-0${n}`;
    case 'datetime': return `2000-01-0${n}T00:00:00Z`;
    default: return `d2-${n}`;
  }
}

// Postgres の識別子は 63 バイトまで。超える名前は切り詰められるので、制約名の照合から外す
const fitsIdentifier = name => Buffer.byteLength(name, 'utf8') <= 63;

/**
 * 表ごとの一意制約 (主キーと UNIQUE の index) と、その弾きを確かめる 2 件の行を作る。
 *  - first: 全列に 1 件目の値を入れた行。
 *  - second: 一意制約の列だけ first と同じ値にし、ほかの列は違う値にした行 (ほかの一意制約には当たらない)。
 *  - constraints: second が当たる制約の名前。列がこの制約の列に含まれる別の一意制約と、値を変えられない列 (値が 1 つの enum) だけの
 *    一意制約にも当たるので、その名前も入れる。主キーの名前は Postgres の既定 (<表>_pkey)。照合できる名前が無ければ null。
 *    当たる制約が 1 つなら、弾きのテストはその制約名だけを期待する。2 つ以上のときは、どれが弾いたかでは対象の制約の有無を
 *    見分けられない (UNIQUE(a) があれば UNIQUE(a, b) が欠けても弾かれる)。
 *  - type / name: そのため、制約そのものの存在を、生成するテストがカタログ (pg_constraint) の種類・列の並び・名前で別に確かめる。
 */
function uniqueKeyCases(tables) {
  const out = [];
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const keys = [{ name: `${t.name}_pkey`, columns: t.primary_key }];
    // 条件付きの一意索引は入れない (制約ではなく索引で、条件に当たる行を機械では作れない。担当が契約テストを書く)
    for (const idx of t.indexes || []) if (idx.unique && idx.where === undefined) keys.push({ name: idx.name, columns: idx.columns });
    const first = Object.fromEntries(t.columns.map(c => [c.name, sampleValue(c, 1)]));
    keys.forEach((key, i) => {
      const second = Object.fromEntries(t.columns.map(c => [c.name, key.columns.includes(c.name) ? first[c.name] : sampleValue(c, 2)]));
      const hit = keys.filter(k => k.columns.every(c => second[c] === first[c])).map(k => k.name);
      out.push({
        table: t.name, columns: key.columns, constraints: hit.every(fitsIdentifier) ? hit : null, first, second,
        // 制約そのものの存在をカタログで確かめるための情報 (type: p = 主キー / u = UNIQUE。name は照合できないとき null)
        type: i === 0 ? 'p' : 'u', name: fitsIdentifier(key.name) ? key.name : null,
      });
    });
  }
  return out;
}

/** DB 契約テストに埋め込む期待値 (表ごとの列・型・NULL 可否・主キーと、一意制約ごとの 2 件の行)。どの版のテストも同じものを使う */
function schemaTestData(tables) {
  const embedded = U.jsonDet(tables.map(t => ({
    name: t.name,
    columns: t.columns.map(c => ({ name: c.name, type: c.enum ? enumTypeName(t.name, c.name) : (PG_TYPE[c.type] || 'text'), nullable: c.nullable })),
    primary_key: t.primary_key,
  }))).trimEnd();
  const uniqueKeys = U.jsonDet(uniqueKeyCases(tables)).trimEnd();
  return { embedded, uniqueKeys };
}

function dbSchemaTest(tables, ownerDir, header) {
  const { embedded, uniqueKeys } = schemaTestData(tables);
  return `${header}
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(join(here, '..', '..', 'migrations', '0001_schema.sql'), 'utf8');
const expected = ${embedded};
// 一意制約 (主キーと UNIQUE) ごとの 2 件の行。second は制約の列だけ first と同じ値で、ほかの列は違う値
type UniqueKey = { table: string; columns: string[]; type: string; name: string | null; constraints: string[] | null; first: Record<string, unknown>; second: Record<string, unknown> };
const uniqueKeys: UniqueKey[] = ${uniqueKeys};

let db: PGlite;
beforeAll(async () => { db = new PGlite(); await db.exec(migration); });
afterAll(async () => { await db.close(); });

describe('db schema contract', () => {
  for (const table of expected) {
    it(\`\${table.name} matches the contract bundle\`, async () => {
      const cols = await db.query<{ column_name: string; data_type: string; udt_name: string; is_nullable: string }>(
        'SELECT column_name, data_type, udt_name, is_nullable FROM information_schema.columns WHERE table_name = $1', [table.name]);
      const actual = new Map(cols.rows.map(r => [r.column_name, r]));
      expect(new Set(actual.keys())).toEqual(new Set(table.columns.map(c => c.name)));
      for (const col of table.columns) {
        const got = actual.get(col.name)!;
        const gotType = got.data_type === 'USER-DEFINED' ? got.udt_name : got.data_type;
        expect(normalize(gotType)).toBe(normalize(col.type));
        expect(got.is_nullable === 'YES').toBe(col.nullable);
      }
      const pk = await db.query<{ column_name: string }>(
        \`SELECT kcu.column_name FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
         WHERE tc.table_name = $1 AND tc.constraint_type = 'PRIMARY KEY'\`, [table.name]);
      expect(new Set(pk.rows.map(r => r.column_name))).toEqual(new Set(table.primary_key));
    });
  }
});

describe('db unique constraints contract', () => {
  // 外部キーの検査だけを止める (参照先の行を用意せず、1 つの表だけで確かめるため)。一意制約の検査は止まらない
  beforeAll(async () => { await db.exec('SET session_replication_role = replica'); });
  afterAll(async () => { await db.exec('SET session_replication_role = DEFAULT'); });

  const quote = (id: string) => \`"\${id.replace(/"/g, '""')}"\`;
  const insert = (table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    return db.query(
      \`INSERT INTO \${quote(table)} (\${cols.map(quote).join(', ')}) VALUES (\${cols.map((_, i) => \`$\${i + 1}\`).join(', ')})\`,
      cols.map(c => row[c]));
  };

  // 制約そのものの存在を、カタログで制約ごとに確かめる (種類・列の並び・名前)。
  // 列が重なる制約 (UNIQUE(a) と UNIQUE(a, b)) では、片方が欠けても 2 件目の行は弾かれるので、弾きだけでは欠けを見つけられない
  for (const key of uniqueKeys) {
    it(\`\${key.table} has the \${key.type === 'p' ? 'primary key' : 'unique constraint'} (\${key.columns.join(', ')})\`, async () => {
      const found = await db.query<{ conname: string; contype: string; cols: string }>(
        \`SELECT c.conname, c.contype, string_agg(a.attname, ',' ORDER BY k.ord) AS cols
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
         WHERE t.relname = $1 AND t.relnamespace = 'public'::regnamespace AND c.contype IN ('p', 'u')
         GROUP BY c.conname, c.contype\`, [key.table]);
      const matched = found.rows.filter(r => r.contype === key.type && r.cols === key.columns.join(',') && (key.name === null || r.conname === key.name));
      expect(matched.map(r => r.conname), JSON.stringify(found.rows)).toHaveLength(1);
    });
  }

  for (const key of uniqueKeys) {
    it(\`\${key.table} rejects a second row with the same (\${key.columns.join(', ')})\`, async () => {
      try {
        await insert(key.table, key.first);
        const rejected = await insert(key.table, key.second).then(
          () => null,
          (e: unknown) => e as { code?: string; constraint?: string });
        expect(rejected, 'the second row was inserted').not.toBeNull();
        expect(rejected?.code).toBe('23505'); // unique_violation
        if (key.constraints) expect(key.constraints).toContain(rejected?.constraint);
        const count = await db.query<{ n: number }>(\`SELECT count(*)::int AS n FROM \${quote(key.table)}\`);
        expect(count.rows[0].n).toBe(1);
      } finally {
        await db.query(\`DELETE FROM \${quote(key.table)}\`);
      }
    });
  }
});

function normalize(t: string): string {
  const map: Record<string, string> = { 'character varying': 'text', 'timestamp with time zone': 'timestamptz', 'timestamp without time zone': 'timestamp' };
  return map[t] ?? t;
}
`;
}

function pascal(s) { return s.split(/[_-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(''); }
function constName(s) { return s.replace(/-/g, '_').toUpperCase(); }

// ---- typescript 以外の組: node:test と一時の PostgreSQL の DB 契約テスト --------------

/** 対象リポに置かれた一時の PostgreSQL の部品 (基盤の genTestSupport が testing.db: postgres-temp のときに置く) */
const POSTGRES_TEMP_HARNESS = ['features', 'support', 'db', 'postgres-temp.cjs'];

/**
 * DB 契約テストの本文 (node:test。提供するティアの言語を問わない)。
 * 確かめる項目と、埋め込む期待値 (schemaTestData) は typescript の版 (dbSchemaTest) と同じ:
 * 列・型・NULL 可否・主キーの突合、一意制約 (主キーと UNIQUE) がカタログにあること、2 件目の行を弾くこと。
 * 違うのは DB の起こし方と問い合わせ方だけ (pglite の query ではなく、一時の PostgreSQL に psql で流す)。
 */
function dbSchemaNodeTest(tables, ownerDir, header) {
  const { embedded, uniqueKeys } = schemaTestData(tables);
  const rootRel = path.posix.relative(path.posix.join(ownerDir.split(path.sep).join('/'), 'test', 'contract'), '.') || '.';
  const harnessRel = POSTGRES_TEMP_HARNESS.join('/');
  return `${header}
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// リポのルート (このファイルは <ティアのフォルダ>/test/contract/ にある)
const root = resolve(here, ${JSON.stringify(rootRel)});
// 一時の PostgreSQL の部品 (テスト用の DB の起こし方が postgres-temp のとき、基盤が置く)
const harness = join(root, ${POSTGRES_TEMP_HARNESS.map(s => JSON.stringify(s)).join(', ')});
const migrationsDir = join(here, '..', '..', 'migrations');
const expected = ${embedded};
// 一意制約 (主キーと UNIQUE) ごとの 2 件の行。second は制約の列だけ first と同じ値で、ほかの列は違う値
const uniqueKeys = ${uniqueKeys};

let server;
let db;
before(async () => {
  assert.ok(existsSync(harness), ${JSON.stringify(`${harnessRel} が無い。基盤のテストの土台を作り直す (テスト方針の testing.db: postgres-temp のときに置かれる)`)});
  const { PostgresTemp } = createRequire(import.meta.url)(harness);
  // initdb / pg_ctl / psql が PATH に無ければ、ここで誤りになる (黙って飛ばさない)
  server = await PostgresTemp.start({ repoRoot: root, migrationsDir });
  db = await server.createDatabase();
});
after(async () => {
  if (server) await server.stop();
});

const quote = (id) => '"' + id.replace(/"/g, '""') + '"';
const literal = (v) => (v === null ? 'NULL' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
// psql の結果 (列は | 区切り、行は改行区切り) を行の配列にする
const rows = (sql) => {
  const out = db.psql(sql);
  return out === '' ? [] : out.split('\\n').map((line) => line.split('|'));
};
const normalize = (t) => ({ 'character varying': 'text', 'timestamp with time zone': 'timestamptz', 'timestamp without time zone': 'timestamp' })[t] ?? t;

describe('db schema contract', () => {
  for (const table of expected) {
    it(table.name + ' matches the contract bundle', () => {
      const cols = rows("SELECT column_name, data_type, udt_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = " + literal(table.name));
      const actual = new Map(cols.map((r) => [r[0], r]));
      assert.deepEqual([...actual.keys()].sort(), table.columns.map((c) => c.name).sort());
      for (const col of table.columns) {
        const got = actual.get(col.name);
        const gotType = got[1] === 'USER-DEFINED' ? got[2] : got[1];
        assert.equal(normalize(gotType), normalize(col.type), table.name + '.' + col.name + ' の型');
        assert.equal(got[3] === 'YES', col.nullable, table.name + '.' + col.name + ' の NULL 可否');
      }
      const pk = rows("SELECT kcu.column_name FROM information_schema.table_constraints tc"
        + " JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema"
        + " WHERE tc.table_schema = 'public' AND tc.table_name = " + literal(table.name) + " AND tc.constraint_type = 'PRIMARY KEY'");
      assert.deepEqual(pk.map((r) => r[0]).sort(), [...table.primary_key].sort(), table.name + ' の主キー');
    });
  }
});

describe('db unique constraints contract', () => {
  // 制約そのものの存在を、カタログで制約ごとに確かめる (種類・列の並び・名前)。
  // 列が重なる制約 (UNIQUE(a) と UNIQUE(a, b)) では、片方が欠けても 2 件目の行は弾かれるので、弾きだけでは欠けを見つけられない
  for (const key of uniqueKeys) {
    it(key.table + ' has the ' + (key.type === 'p' ? 'primary key' : 'unique constraint') + ' (' + key.columns.join(', ') + ')', () => {
      const found = rows("SELECT c.conname, c.contype, string_agg(a.attname, ',' ORDER BY k.ord) AS cols"
        + " FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid"
        + " CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)"
        + " JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum"
        + " WHERE t.relname = " + literal(key.table) + " AND t.relnamespace = 'public'::regnamespace AND c.contype IN ('p', 'u')"
        + " GROUP BY c.conname, c.contype");
      const matched = found.filter((r) => r[1] === key.type && r[2] === key.columns.join(',') && (key.name === null || r[0] === key.name));
      assert.equal(matched.length, 1, JSON.stringify(found));
    });
  }

  const insert = (table, row) => {
    const cols = Object.keys(row);
    return 'INSERT INTO ' + quote(table) + ' (' + cols.map(quote).join(', ') + ') VALUES (' + cols.map((c) => literal(row[c])).join(', ') + ')';
  };
  // 外部キーの検査だけを止める (参照先の行を用意せず、1 つの表だけで確かめるため)。一意制約の検査は止まらない
  const NO_FK = 'SET session_replication_role = replica; ';

  for (const key of uniqueKeys) {
    it(key.table + ' rejects a second row with the same (' + key.columns.join(', ') + ')', () => {
      try {
        // 2 件目の結果 (入った / 一意制約で弾かれた制約の名前) を一時の表に残して読む。最後に表の行数を付ける
        const out = db.psql(NO_FK + insert(key.table, key.first) + '; CREATE TEMP TABLE d2_result (v text);'
          + ' DO $d2$ DECLARE c text; BEGIN BEGIN ' + insert(key.table, key.second) + "; INSERT INTO d2_result VALUES ('inserted|');"
          + " EXCEPTION WHEN unique_violation THEN GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME; INSERT INTO d2_result VALUES ('23505|' || c); END; END $d2$;"
          + " SELECT v || '|' || (SELECT count(*) FROM " + quote(key.table) + ') FROM d2_result');
        const [code, constraint, count] = out.split('|');
        assert.notEqual(code, 'inserted', 'the second row was inserted');
        assert.equal(code, '23505'); // unique_violation
        if (key.constraints) assert.ok(key.constraints.includes(constraint), constraint + ' は ' + key.constraints.join(' / ') + ' のどれでもない');
        assert.equal(count, '1');
      } finally {
        db.psql(NO_FK + 'DELETE FROM ' + quote(key.table));
      }
    });
  }
});
`;
}

// ---- bash の組: 定数のファイルと定義の写し --------------------------------------

/** bash の変数名に使える形 (英大文字・数字・_) にする */
const shIdent = s => String(s).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
/** 二重引用符の中に置く値の退避 */
const shQuote = s => `"${String(s).replace(/[\\"$`]/g, '\\$&')}"`;
// 見出しの注記に置く短い説明 (1 行目の先頭 60 文字まで)
const firstLine = (s) => { const line = String(s || '').split('\n')[0].trim(); return line.length > 60 ? `${line.slice(0, 60)}…` : line; };
const byName = tables => [...tables].sort((a, b) => a.name.localeCompare(b.name, 'en'));

/** 定数の接頭辞。カタログ (contracts.json) の const_prefix、無ければ契約の id を大文字にしたもの */
function constPrefix(contract) {
  const raw = contract.const_prefix !== undefined ? contract.const_prefix : contract.id;
  const prefix = shIdent(raw);
  if (!/^[A-Z][A-Z0-9_]*$/.test(prefix)) throw new Error(`rdb-schema: 定数の接頭辞にできない (英字で始める): ${raw} (${contract.id} の const_prefix)`);
  return prefix;
}

/**
 * 表の名前・主キー・列の一覧・列の名前・列挙値の bash の定数 (source して使う)。
 * header は先頭に置く注記の行 (`# ...` の並び)。
 */
function bashConsts(tables, { contract, header }) {
  const P = constPrefix(contract);
  const lines = ['#!/usr/bin/env bash', '# shellcheck disable=SC2034  # 定数は source した側で使う (このファイルの中では使わない)', ...header, ''];
  const seen = new Map();
  const declare = (name, value, where) => {
    if (seen.has(name)) throw new Error(`rdb-schema: bash の定数の名前が重なる: ${name} (${seen.get(name)} と ${where})`);
    seen.set(name, where);
    lines.push(`readonly ${name}=${shQuote(value)}`);
  };
  for (const t of byName(tables)) {
    const T = shIdent(t.name);
    lines.push(`# ---- ${t.name}: ${firstLine(t.description)}`);
    declare(`${P}_TABLE_${T}`, t.name, `表 ${t.name}`);
    declare(`${P}_PK_${T}`, t.primary_key.join(' '), `表 ${t.name} の主キー`);
    declare(`${P}_COLUMNS_${T}`, t.columns.map(c => c.name).join(' '), `表 ${t.name} の列の一覧`);
    for (const c of t.columns) {
      const where = `${t.name}.${c.name}`;
      lines.push(`# ${c.name}: ${c.type}${c.nullable ? ' nullable' : ''}`);
      declare(`${P}_COL_${T}_${shIdent(c.name)}`, c.name, where);
      if (!c.enum) continue;
      // 空白区切りの一覧は、値に空白があると区切れないので出さない
      if (c.enum.some(v => /\s/.test(v))) lines.push('# (列挙値に空白を含むので、空白区切りの一覧は出さない)');
      else declare(`${P}_ENUM_${T}_${shIdent(c.name)}`, c.enum.join(' '), `${where} の列挙値の一覧`);
      for (const v of c.enum) declare(`${P}_${T}_${shIdent(c.name)}_${shIdent(v)}`, v, `${where} の列挙値 ${v}`);
    }
    lines.push('');
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}

/** 表の定義の写し (テストや step 定義から読む JSON) */
function schemaCopy(tables, { contract, source }) {
  const ordered = byName(tables);
  return U.jsonDet({ contract_id: contract.id, type: 'rdb-schema', source, scope: ordered.map(t => t.name), tables: ordered });
}

function bashReadme({ contract, source, provider, consumers }) {
  const P = constPrefix(contract);
  return [
    `# contract: ${contract.id} (rdb-schema)`,
    '',
    '<!-- generated by distillery2 — do not edit -->',
    '',
    `- source: \`${source}\``,
    `- provider: \`${provider}\` / consumers: ${consumers.length ? consumers.map(c => `\`${c}\``).join(', ') : 'なし'}`,
    '- 生成物 (手で直さない。契約の分割ファイルを直して、genRdbDdl.js で作り直す):',
    `  - \`${contract.id}.sh\`: 表の名前 (\`${P}_TABLE_*\`)・主キー (\`${P}_PK_*\`)・列の一覧 (\`${P}_COLUMNS_*\`)・列の名前 (\`${P}_COL_*\`)・列挙値 (\`${P}_ENUM_*\` / \`${P}_<表>_<列>_<値>\`) の bash の定数`,
    '  - `schema.json`: 表の定義の写し (テストと step 定義から読む)',
    `- DDL は提供するティアの \`migrations/0001_schema.sql\` (同じ契約から生成する)`,
    '',
  ].join('\n');
}

/** 契約からのコード (使うティアの組ごと)。files(ctx) は Map<リポのルートからの相対パス, 本文> を返す */
const codegen = {
  typescript: {
    outputs: ['tables\\.ts$'],
    files: ({ tables, contract, head }) => new Map([[path.join('packages', 'contracts', contract.id, 'tables.ts'), rowTypes(tables, head)]]),
  },
  bash: {
    outputs: ['[^/]+\\.sh$', 'schema\\.json$', 'README\\.md$'],
    files: ({ tables, contract, source, provider, consumers, basis }) => {
      const base = path.join('packages', 'contracts', contract.id);
      const header = [
        '# generated by distillery2 — do not edit',
        basis.replace(/^\/\//, '#').trimEnd(),
        `# contract: ${contract.id} (rdb-schema) / source: ${source}`,
        `# provider: ${provider} / consumers: ${consumers.join(', ') || 'なし'}`,
        `# 使い方: source "$(dirname "\${BASH_SOURCE[0]}")/${contract.id}.sh" して、表の名前・列の名前・列挙値の定数を参照する。`,
        '# 型は契約の抽象型。DDL は提供するティアの migrations/ が正本。',
      ];
      return new Map([
        [path.join(base, `${contract.id}.sh`), bashConsts(tables, { contract, header })],
        [path.join(base, 'schema.json'), schemaCopy(tables, { contract, source })],
        [path.join(base, 'README.md'), bashReadme({ contract, source, provider, consumers })],
      ]);
    },
  },
};

/**
 * 契約テスト (提供するティアの組ごと)。db はその版が使うテスト用の DB の起こし方 (実行設定の testing.db と合わなければ、生成の時に誤りにする)。
 *  - typescript: vitest と pglite
 *  - '*' (ほかの組と、同梱の組が無い言語): node:test と一時の PostgreSQL
 */
const tests = {
  typescript: {
    db: 'pglite',
    file: ownerDir => path.join(ownerDir, 'test', 'contract', 'db-schema.test.ts'),
    build: ({ tables, ownerDir, head }) => dbSchemaTest(tables, ownerDir, head),
  },
  '*': {
    db: 'postgres-temp',
    file: ownerDir => path.join(ownerDir, 'test', 'contract', 'db-schema.test.mjs'),
    build: ({ tables, ownerDir, head }) => dbSchemaNodeTest(tables, ownerDir, head),
  },
};

/**
 * 実行設定のテスト用の DB の起こし方 (testing.db) で、この版の契約テストを回せるか。回せなければ誤りの文を返す (回せれば null)。
 *  - none: DB の契約があるのに DB を起こさない設定。契約を確かめられない
 *  - pglite: typescript の版だけが使える (プロセスの中の埋め込みの DB)
 *  - postgres-temp: typescript の版は pglite のまま動く (0.4.0 までと同じ)
 */
function testDbProblem(test, db, { owner, profile }) {
  const who = `DB の契約を提供するティア ${owner} (言語の組: ${profile || '同梱の組なし'})`;
  if (db === 'none') return `テスト用の DB の起こし方 (testing.db) が none なのに、DB の契約 (rdb-schema) がある。${who} の DB 契約テストを回せない。テスト方針の ADR の testing.db を ${test.db} にする`;
  if (db === 'pglite' && test.db !== 'pglite') return `テスト用の DB の起こし方 (testing.db) が pglite だが、${who} の DB 契約テストは一時の PostgreSQL (postgres-temp) で回す。テスト方針の ADR の testing.db を postgres-temp にする`;
  return null;
}

module.exports = {
  type: 'rdb-schema',
  ucIndexKey: 'tables',
  elementLabel: 'table',
  source: 'db/rdb-schema.yaml',
  compiledBy: 'compileRdbSchema',
  generatedBy: 'genRdbDdl',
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
  outputs: { tier: ['migrations\\/0001_schema\\.sql$'] },
  migration: { file: ownerDir => path.join(ownerDir, 'migrations', '0001_schema.sql'), build: buildSql },
  tests,
  codegen,
  // スクリプトとテストが使う中身
  loadTables, validateTables, ucSlice,
  buildSql, rowTypes, dbSchemaTest, dbSchemaNodeTest, schemaTestData, testDbProblem, uniqueKeyCases, foreignKeySql, fkConstraintName,
  bashConsts, schemaCopy, bashReadme, constPrefix,
};
