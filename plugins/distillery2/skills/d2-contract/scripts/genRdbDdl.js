#!/usr/bin/env node
'use strict';

/**
 * genRdbDdl.js <contracts-dir> --config <config.yaml> --out-root <dir> [--check] [--skip-if-unused]
 *
 * --skip-if-unused: RDB の契約が無い・表が 0 件・表を使う UC が uc-index に無い (基盤の直後) なら何も書かずに終わる (exit 0)。
 *   作り直せる生成物の表 (d2-common/scripts/lib/generators.js) から回すときに付ける (基盤の直後の main で鮮度の検査を落とさない。0.3.0)
 *
 * generated/rdb-schema.bundle.yaml から、datastore_owner ティアの Postgres migration と、
 * 契約テスト・契約からのコードを生成する。作り方は契約の種類の表 (lib/contractKinds.js の rdb-schema = lib/kinds/rdbSchema.js) が持つ。
 *  - migration (`<datastore_owner のフォルダ>/migrations/0001_schema.sql`): 言語を問わない
 *  - 契約テスト: datastore_owner の組が typescript のとき、pglite による db-schema.test.ts
 *    (列・型・NULL 可否・主キーの突合と、一意制約 (主キーと UNIQUE) が 2 件目の行を弾くこと)。
 *    ほかの組と組なしでは、同じ項目を node:test と一時の PostgreSQL (features/support/db/postgres-temp.cjs) で確かめる db-schema.test.mjs。
 *    実行設定のテスト用の DB の起こし方 (testing.db) が版と合わなければ誤りにする (none、typescript 以外の組での pglite)
 *  - 契約からのコード: 提供するティアと使うティアの組ごと。typescript = packages/contracts/<id>/tables.ts (row 型 + 名前定数) /
 *    bash = packages/contracts/<id>/<id>.sh (定数)・schema.json (定義の写し)・README.md
 * v1 の RDB codegen 案 (row 型 + テーブル/列名定数) を踏襲。生成物は決定論的。
 */

const fs = require('node:fs');
const path = require('node:path');
const C = require('./lib/contractsDir');
const U = require('./lib/genUtil');
const K = require('./lib/contractKinds');
const P = require('./lib/kindProfiles');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { testingOf } = require('../../d2-common/scripts/lib/testing');

const kind = K.kindOf('rdb-schema');

/** uc-index のどれかの UC が表を使うか (uc-index が無ければ false) */
function ucUsesTables(dir) {
  if (!fs.existsSync(path.join(dir, 'uc-index.yaml'))) return false;
  return C.readUcIndex(dir).ucs.some(u => Array.isArray(u[kind.ucIndexKey]) && u[kind.ucIndexKey].length > 0);
}

/** カタログ (contracts.json) の同じ id の契約。定数の接頭辞 (const_prefix) など、実行設定に写らない項目を読む */
function catalogEntry(dir, id) {
  if (!fs.existsSync(path.join(dir, 'contracts.json'))) return null;
  return C.readCatalog(dir).contracts.find(c => c.id === id) || null;
}

function run(contractsDir, { configPath, outRoot, check = false, skipIfUnused = false }) {
  const dir = fs.realpathSync(contractsDir);
  const bundlePath = path.join(C.generatedDir(dir), kind.bundleFile);
  const config = U.readConfig(configPath);
  const rdbContract = (config.contracts || []).find(c => c.type === kind.type);
  if (skipIfUnused && (!rdbContract || !fs.existsSync(bundlePath))) return { status: 'skipped', reason: 'RDB の契約が無い', written: [], files: [] };
  if (!fs.existsSync(bundlePath)) throw new Error('rdb-schema.bundle.yaml が無い。compileRdbSchema を先に実行');
  const bundle = parseYaml(fs.readFileSync(bundlePath, 'utf8'));
  const tables = bundle.tables || [];
  if (skipIfUnused && !tables.length) return { status: 'skipped', reason: '表が 0 件', written: [], files: [] };
  if (!rdbContract) throw new Error('config.yaml: rdb-schema 契約が無い');
  const owner = config.datastore_owner;
  if (!owner) throw new Error('config.yaml: datastore_owner が無い');
  const ownerDir = U.tierDir(config, owner);
  const docsRoot = config.docs_root || 'docs';
  const head = U.header(dir, docsRoot);
  const unsupported = [];

  const files = new Map();
  files.set(kind.migration.file(ownerDir), kind.migration.build(tables));
  const test = P.testsFor(kind, config, owner);
  // 契約テストの版が使うテスト用の DB と、実行設定のテストの方式 (testing.db) が合うか (合わなければ、下で誤りにする)
  const dbProblem = test ? kind.testDbProblem(test, testingOf(config).db, { owner, profile: P.profileNameOfTier(config, owner) }) : null;
  if (test) files.set(test.file(ownerDir), test.build({ tables, ownerDir, head }));
  else unsupported.push(P.unsupportedEntry(kind, rdbContract, 'tests', P.profileNameOfTier(config, owner)));
  const entry = catalogEntry(dir, rdbContract.id);
  const contract = { ...rdbContract, ...(entry && entry.const_prefix !== undefined ? { const_prefix: entry.const_prefix } : {}) };
  const provider = rdbContract.provider || owner;
  const consumers = rdbContract.consumers || [];
  const codegenCtx = {
    tables, contract, head, provider, consumers,
    source: path.posix.join(path.basename(dir), entry ? entry.source : kind.source),
    basis: U.basisComment(dir, docsRoot),
  };
  for (const { impl } of P.codegensFor(kind, config, [owner, provider, ...consumers], contract, unsupported)) {
    for (const [rel, text] of impl.files(codegenCtx)) files.set(rel, text);
  }
  // どの UC もまだ表を使っておらず、生成物もまだ無い (基盤の直後の main。DDL は契約の段 (d2-contract mode=uc) が初めて書く)。
  // 生成物が 1 つでもあれば飛ばさない (表を使う UC が無くなった後も、残った生成物の鮮度を見る)
  if (skipIfUnused && !ucUsesTables(dir) && ![...files.keys()].some(rel => fs.existsSync(path.join(outRoot, rel)))) {
    return { status: 'skipped', reason: '表を使う UC が無い', written: [], files: [] };
  }

  if (dbProblem) throw new Error(dbProblem);
  const stale = [], written = [];
  for (const [rel, text] of files) U.writeFileDet(path.join(outRoot, rel), text, check, stale, written, rel);
  if (check && stale.length) throw new Error(`Stale generated files: ${stale.join(', ')}`);
  return { status: check ? 'current' : 'generated', written, files: [...files.keys()], ...(unsupported.length ? { unsupported } : {}) };
}

module.exports = {
  run,
  buildSql: kind.buildSql, rowTypes: kind.rowTypes, dbSchemaTest: kind.dbSchemaTest, uniqueKeyCases: kind.uniqueKeyCases,
  foreignKeySql: kind.foreignKeySql, fkConstraintName: kind.fkConstraintName,
};

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const contractsDir = args.find(a => !a.startsWith('--'));
    const configPath = argVal(args, '--config');
    const outRoot = argVal(args, '--out-root') || '.';
    if (!contractsDir || !configPath) { console.error('Usage: genRdbDdl.js <contracts-dir> --config <config.yaml> --out-root <dir> [--check] [--skip-if-unused]'); process.exit(2); }
    console.log(JSON.stringify(run(contractsDir, { configPath, outRoot, check: args.includes('--check'), skipIfUnused: args.includes('--skip-if-unused') })));
  } catch (e) { console.error(e.message); process.exit(1); }
}
function argVal(args, flag) { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; }
