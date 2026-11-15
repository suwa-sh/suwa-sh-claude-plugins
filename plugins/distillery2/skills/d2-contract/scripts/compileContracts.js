#!/usr/bin/env node
'use strict';

/**
 * compileContracts.js <contracts-dir> [--check]
 *
 * 契約の正本をまとめ (bundle)、UC ごとの contract-slice.json を生成する。
 * 扱う種類は、契約の種類の表 (lib/contractKinds.js) のうち compiledBy がこのスクリプトのもの (openapi / asyncapi / cli-command)。
 * 種類ごとの読み方・まとめ方・切り出し方は表が持ち、このスクリプトは表を回す。
 * v1 (dist-spec/compileContracts.js) の bundle + slice を v2 レイアウトへ移植した:
 *  - 正本は contracts/{openapi,asyncapi,cli}/ の分割 YAML (contracts.json はカタログのみ)。
 *  - slice の元は uc-index.yaml (v1 の use_cases[].provides/consumes と summary は廃止)。
 *  - legacy (非分割) モードと _api-summary / _model-summary は持ち込まない。
 *
 * 出力: generated/<種類>.bundle.yaml (openapi.bundle.yaml, asyncapi.bundle.yaml, cli-command.bundle.yaml),
 *       generated/slices/<slug>/contract-slice.json
 *       (slice の fixtures は、その UC の operation が x-test-requests で参照するテスト用データの名前 → 説明)
 */

const fs = require('node:fs');
const path = require('node:path');
const C = require('./lib/contractsDir');
const K = require('./lib/contractKinds');

function compile(contractsDir) {
  const catalog = C.readCatalog(contractsDir);
  const ucIndex = C.readUcIndex(contractsDir);
  const kinds = K.kindsCompiledBy('compileContracts');
  const entries = kinds.map(kind => ({ kind, contracts: C.contractsOfType(catalog, kind.type) }));
  for (const { kind, contracts } of entries) C.requireThat(contracts.length <= 1, `iteration 1 supports at most one ${kind.type} contract`);

  const files = new Map();
  for (const entry of entries) {
    entry.bundle = entry.contracts.length ? entry.kind.load(contractsDir, entry.contracts[0]) : null;
    if (entry.bundle) files.set(entry.kind.bundleFile, C.encodeYaml(entry.bundle));
  }

  for (const uc of ucIndex.ucs) {
    const slice = { schema_version: C.SLICE_VERSION, uc: uc.slug };
    // fixtures: この UC の要素が参照するテスト用データ (名前 → 説明)。実装側の createTestApp が用意する一覧
    const fixtures = {};
    for (const { kind, bundle } of entries) {
      const ids = uc[kind.ucIndexKey];
      if (kind.slice.always || bundle) slice[kind.type] = kind.slice.build(bundle, ids);
      if (bundle && kind.slice.fixtures) Object.assign(fixtures, kind.slice.fixtures(bundle, ids));
    }
    slice.fixtures = Object.fromEntries(Object.keys(fixtures).sort().map(k => [k, fixtures[k]]));
    files.set(`slices/${uc.slug}/contract-slice.json`, C.encodeJson(slice));
  }
  return { files, ucIndex };
}

/** generated/ に書き出す。--check なら差分があれば stale を返す。stale な slice ディレクトリは掃除。 */
function run(contractsDir, check = false) {
  const dir = fs.realpathSync(contractsDir);
  const { files, ucIndex } = compile(dir);
  const genDir = C.generatedDir(dir);
  const stale = [];
  const written = [];
  for (const [rel, text] of files) {
    const target = path.join(genDir, rel);
    C.requireThat(path.resolve(target).startsWith(genDir + path.sep), `Output escapes generated/: ${rel}`);
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === text) continue;
    if (check) { stale.push(`generated/${rel}`); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    written.push(`generated/${rel}`);
  }
  // uc-index に無い slice ディレクトリを掃除する
  const slicesDir = path.join(genDir, 'slices');
  const expected = new Set(ucIndex.ucs.map(u => u.slug));
  if (fs.existsSync(slicesDir)) for (const name of fs.readdirSync(slicesDir)) {
    if (!expected.has(name)) {
      if (check) stale.push(`generated/slices/${name} (obsolete)`);
      else fs.rmSync(path.join(slicesDir, name), { recursive: true, force: true });
    }
  }
  C.requireThat(!check || stale.length === 0, `Stale generated contracts: ${stale.join(', ')}`);
  return { status: check ? 'current' : 'generated', files: files.size, written, ucs: ucIndex.ucs.length };
}

module.exports = { compile, run };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const contractsDir = args.find(a => !a.startsWith('--'));
    C.requireThat(contractsDir, 'Usage: compileContracts.js <contracts-dir> [--check]');
    console.log(JSON.stringify(run(contractsDir, args.includes('--check'))));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
