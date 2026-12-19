#!/usr/bin/env node
'use strict';

/**
 * compileRdbSchema.js <contracts-dir> [--check]
 *
 * contracts/db/rdb-schema.yaml (入口: domains 一覧) と domains/<id>.yaml (サブドメイン別テーブル定義) を
 * bundle し、table-index と UC ごとの rdb-slice を生成する。列の既定値と表の CHECK 式を表の定義に保持する。
 * DB 全体の metadata は bundle に保持する。
 * 読み方・検査・切り出しは契約の種類の表 (lib/contractKinds.js の rdb-schema = lib/kinds/rdbSchema.js) が持ち、このスクリプトは表を回す。
 * v1 (dist-spec/compileRdbSchema.js) の移植だが v2 では:
 *  - arch-design.yaml への entity_id/architecture_ref 依存を廃止 (ADR が決めるため契約段では検証しない)。
 *  - domain-slice (サブドメイン単位) をやめ、uc-index.yaml の tables から UC 単位 rdb-slice を作る。
 *
 * 出力: generated/rdb-schema.bundle.yaml, generated/table-index.yaml,
 *       generated/slices/<slug>/rdb-slice.yaml
 */

const fs = require('node:fs');
const path = require('node:path');
const C = require('./lib/contractsDir');
const K = require('./lib/contractKinds');
const rdb = require('./lib/kinds/rdbSchema');

const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const kinds = () => K.kindsCompiledBy('compileRdbSchema');

function compile(contractsDir) {
  const files = new Map();
  let ucIndex = null;
  const catalog = C.readCatalog(contractsDir);
  for (const kind of kinds().filter(({ type }) => C.contractsOfType(catalog, type).length)) {
    const r = kind.compile(contractsDir);
    ucIndex = r.ucIndex;
    for (const [rel, text] of r.files) files.set(rel, text);
  }
  return { files, ucIndex };
}

function run(contractsDir, check = false) {
  const dir = fs.realpathSync(contractsDir);
  const { files } = compile(dir);
  const genDir = C.generatedDir(dir);
  const stale = [], written = [], removed = [];
  for (const [rel, text] of files) {
    const target = path.join(genDir, rel);
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === text) continue;
    if (check) { stale.push(`generated/${rel}`); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    written.push(`generated/${rel}`);
  }
  // 旧 slice の掃除 (Finding 5): 期待集合 = 要素を持つ UC の slice (rdb-slice.yaml)。
  // 要素を空にした / 消えた UC の slice は、生成で削除し --check で stale とする。
  // slices/<uc>/ 配下の contract-slice.json は compileContracts の所有物なので触らない。
  const sliceNames = kinds().map(k => k.slice.file);
  for (const rel of kinds().flatMap((kind) => [kind.bundleFile, 'table-index.yaml'])) {
    if (!files.has(rel) && fs.existsSync(path.join(genDir, rel))) {
      if (check) stale.push(`generated/${rel} (obsolete)`);
      else { fs.rmSync(path.join(genDir, rel)); removed.push(`generated/${rel}`); }
    }
  }
  const expected = new Set([...files.keys()].filter(rel => sliceNames.some(n => rel.endsWith(`/${n}`))));
  const slicesDir = path.join(genDir, 'slices');
  if (fs.existsSync(slicesDir)) for (const name of fs.readdirSync(slicesDir)) for (const sliceName of sliceNames) {
    const rel = `slices/${name}/${sliceName}`;
    if (!expected.has(rel) && fs.existsSync(path.join(genDir, rel))) {
      if (check) stale.push(`generated/${rel} (obsolete)`);
      else { fs.rmSync(path.join(genDir, rel), { force: true }); removed.push(`generated/${rel}`); }
    }
  }
  assert(!check || stale.length === 0, `Stale generated RDB files: ${stale.join(', ')}`);
  return { status: check ? 'current' : 'generated', files: files.size, written, removed, tables: [...new Set([...files.keys()])].length };
}

module.exports = { compile, run, loadTables: rdb.loadTables, ucSlice: rdb.ucSlice, validateTables: rdb.validateTables };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const contractsDir = args.find(a => !a.startsWith('--'));
    assert(contractsDir, 'Usage: compileRdbSchema.js <contracts-dir> [--check]');
    console.log(JSON.stringify(run(contractsDir, args.includes('--check'))));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
