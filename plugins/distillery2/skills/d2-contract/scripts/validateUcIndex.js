#!/usr/bin/env node
'use strict';

/**
 * validateUcIndex.js <contracts-dir> [--json] [--keep-from <git-ref>]
 *
 * uc-index.yaml を検査する:
 *  1. スキーマ (schema-uc-index.json)
 *  2. 参照実在性: operations は openapi.bundle、messages は asyncapi.bundle の components.messages、
 *     tables は rdb-schema.bundle、commands は cli-command.bundle に存在すること
 *  3. examples 必須ルール: UC が使う各 operation に request example (requestBody があるとき) と、
 *     ドキュメント化された各 2xx/4xx status の response example があること
 *  4. x-test-requests が参照する fixture が x-test-fixtures (文書直下か operation) に宣言されていること
 *  5. 区別できない例が無いこと: 1 つの operation で status の違う 2 つの例が、同じ要求
 *     (URL・ヘッダ・fixture・本文。contractGraph.contractTestCases で生成側と同じ計算) を送らないこと
 *  3〜5 は openapi の決まり。コマンド (cli-command) は、起動するコマンドと例 (x-test-examples) の必須・例の形・区別できない例を見る。
 *  種類ごとの検査は契約の種類の表 (lib/contractKinds.js) の checkUse が持ち、このスクリプトは表を回す。
 *
 *  6. --keep-from <ref> (0.3.0): <ref> の uc-index にあった UC がすべて残り、エントリが同じで、UC が使う OpenAPI の operation とコマンドの定義と、
 *     参照先まで展開した UC の slice (contract-slice.json・rdb-slice.yaml) も同じこと
 *     (骨格の回し直し (基盤の差分・基盤のレビューの反証) で既存の UC の契約を黙って消さない・変えない)
 * bundle が未生成なら compileContracts/compileRdbSchema を先に実行するよう促す。
 * 終了コード: 0 = PASS / 1 = 違反あり / 2 = 読み込み失敗。
 */

const fs = require('node:fs');
const path = require('node:path');
const C = require('./lib/contractsDir');
const K = require('./lib/contractKinds');
const { validateWithSchema } = require('../../d2-common/scripts/lib/schemaValidate');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');

function validate(contractsDir) {
  const errors = [];
  const ucIndex = C.readUcIndex(contractsDir);
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, 'schema-uc-index.json'), 'utf8'));
  // 対応表のキーは契約の種類の表から足す (種類を足しても、スキーマのファイルを直さずに通る)
  const ucProps = schema.properties.ucs.items.properties;
  for (const key of K.UC_INDEX_KEYS) if (!ucProps[key]) ucProps[key] = { type: 'array', items: { type: 'string', minLength: 1 } };
  for (const e of validateWithSchema(ucIndex, schema)) errors.push(`schema ${e.path}: ${e.message}`);

  // 種類ごとの生成済みのまとめと、要素の ID
  const loaded = K.KINDS.map((kind) => {
    const bundle = kind.readBundle(contractsDir);
    return { kind, bundle, ids: new Set(bundle ? kind.elementIds(bundle) : []) };
  });

  for (const uc of ucIndex.ucs) {
    for (const { kind, bundle } of loaded) {
      if (uc[kind.ucIndexKey].length && !bundle) errors.push(`${uc.slug}: ${kind.missingBundle}`);
    }
    for (const { kind, bundle, ids } of loaded) {
      for (const id of uc[kind.ucIndexKey]) {
        if (!ids.has(id)) { errors.push(`${uc.slug}: ${kind.missingElement(id)}`); continue; }
        if (kind.checkUse) for (const e of kind.checkUse(bundle, id)) errors.push(`${uc.slug}: ${e}`);
      }
    }
  }
  return { errors, ucs: ucIndex.ucs.length };
}

/** <ref> の契約から、既存の UC のエントリと operation の定義が変わっていないかを見る (git のリポの中で回す) */
function keepFrom(contractsDir, ref) {
  const { spawnSync } = require('node:child_process');
  // キーの順に左右されない比較 (bundle の並びは生成で変わりうる)
  const canonicalJson = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
  const abs = fs.realpathSync(path.resolve(contractsDir)); // git の toplevel は実パス (macOS の /var と /private/var)
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: abs, encoding: 'utf8' });
  if (top.status !== 0) throw new Error(`git のリポでない: ${abs}`);
  const rel = path.relative(fs.realpathSync(top.stdout.trim()), abs).split(path.sep).join('/');
  const show = (p) => { const r = spawnSync('git', ['show', `${ref}:${rel}/${p}`], { cwd: abs, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? parseYaml(r.stdout) : null; };
  const errors = [];
  const old = show('uc-index.yaml');
  if (!old || !Array.isArray(old.ucs) || !old.ucs.length) return errors;
  const cur = C.readUcIndex(contractsDir);
  const curBy = new Map((cur.ucs || []).map((u) => [u.slug, u]));
  // 要素の定義を比べられる種類 (表の definition) の、<ref> のまとめと今のまとめ
  const defined = K.KINDS.filter((kind) => kind.definition).map((kind) => ({ kind, before: show(`generated/${kind.bundleFile}`), after: kind.readBundle(contractsDir) }));
  // 省いたキーは空の配列と同じに扱う (種類が増えても、古い対応表のエントリを「変わった」と数えない)
  const filled = (entry) => ({ ...Object.fromEntries(K.UC_INDEX_KEYS.map((key) => [key, []])), ...entry });
  for (const u of old.ucs) {
    const now = curBy.get(u.slug);
    if (!now) { errors.push(`${u.slug}: ${ref} の uc-index にあった UC が消えた`); continue; }
    if (canonicalJson(filled(now)) !== canonicalJson(filled(u))) errors.push(`${u.slug}: uc-index のエントリが ${ref} から変わった`);
    for (const { kind, before, after } of defined) {
      for (const id of u[kind.ucIndexKey] || []) {
        const was = before ? kind.definition(before, id) : undefined;
        if (was === undefined) continue;
        const is = after ? kind.definition(after, id) : undefined;
        if (is === undefined) errors.push(`${u.slug}: ${kind.elementLabel} ${id} が消えた`);
        else if (canonicalJson(is) !== canonicalJson(was)) errors.push(`${u.slug}: ${kind.elementLabel} ${id} の定義が ${ref} から変わった`);
      }
    }
    // 参照先 (共通の schema・message・表) まで展開した UC の slice も比べる (operation の本体が同じでも、参照先の変更は UC の契約の変更)
    for (const f of K.sliceFiles()) {
      const before = show(`generated/slices/${u.slug}/${f}`);
      if (before == null) continue;
      const file = path.join(C.generatedDir(contractsDir), 'slices', u.slug, f);
      const after = fs.existsSync(file) ? parseYaml(fs.readFileSync(file, 'utf8')) : null;
      if (after == null) errors.push(`${u.slug}: generated/slices/${u.slug}/${f} が消えた (compileContracts・compileRdbSchema で作り直してから回す)`);
      else if (canonicalJson(after) !== canonicalJson(before)) errors.push(`${u.slug}: ${f} (参照先まで展開した UC の契約) が ${ref} から変わった`);
    }
  }
  return errors;
}

module.exports = { validate, keepFrom };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const contractsDir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--keep-from');
    if (!contractsDir) { console.error('Usage: validateUcIndex.js <contracts-dir> [--json] [--keep-from <git-ref>]'); process.exit(2); }
    const { errors, ucs } = validate(contractsDir);
    const k = args.indexOf('--keep-from');
    if (k >= 0) errors.push(...keepFrom(contractsDir, args[k + 1]));
    if (args.includes('--json')) console.log(JSON.stringify({ status: errors.length ? 'fail' : 'pass', errors }, null, 2));
    else if (!errors.length) console.log(`PASS: uc-index (${ucs} UC)`);
    else { console.log(`FAIL: uc-index (${errors.length} error)`); for (const e of errors) console.log(`  - ${e}`); }
    process.exit(errors.length ? 1 : 0);
  } catch (e) { console.error(`Error: ${e.message}`); process.exit(2); }
}
