#!/usr/bin/env node
/**
 * validateUseCases.js (distillery2)
 *
 * use-cases.yaml を検証する。
 *   - 構造: schema-use-cases.json
 *   - 意味: uc_id 一意 / slug 一意 / slug パターン / spec_ids が requirements.yaml に実在 /
 *     spec_ids は原則 1 件以上 (空は no_spec_reason + status: blocked の UC だけ許す) /
 *     acceptance_ids (受入基準の単位の割り当て。任意の欄) は、各 ID が requirements.yaml に実在し (仕様があり、連番が範囲内)、
 *     ID の仕様がその UC の spec_ids に入り、重複が無く、spec_ids のどの仕様にも 1 件以上の ID がある /
 *     acceptance_ids: [] は no_acceptance_reason (理由) とセットのときだけ許す (受入基準が 0 件の UC。spec_ids は空でも、仕様があってもよい)
 *
 * Usage:
 *   node validateUseCases.js <use-cases.yaml> [requirements.yaml] [--json]
 *   既定 requirements: use-cases.yaml と同じディレクトリの requirements.yaml
 *   requirements.yaml は spec_ids 実在チェックの正本。無い/読めない場合は省略せず exit 2。
 *
 * 終了コード: 0 = PASS / 1 = エラー / 2 = 読み込み失敗 (use-cases/requirements の不在・解析不能)
 * npm 依存なし。共有ライブラリ (../../d2-common/scripts/lib) のみ使用。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateWithSchema, loadDataFile } = require('../../d2-common/scripts/lib/schemaValidate');
const { acceptanceIndex, parseAcceptanceId, hasAcceptanceIds, hasNoAcceptance } = require('../../d2-common/scripts/lib/acceptance');

function collectSpecIds(reqData) {
  const ids = new Set();
  for (const req of (reqData && reqData.requirements) || []) {
    for (const spec of req.specifications || []) if (spec.id) ids.add(spec.id);
  }
  return ids;
}

/**
 * acceptance_ids (受入基準の単位の割り当て) の検査。欄が無い UC は何も見ない。
 * criteriaIdx (acceptanceIndex の戻り値) が無いときは、実在の検査だけ省く。
 */
function validateAcceptanceIds(uc, p, criteriaIdx) {
  const errors = [];
  const hasReason = typeof (uc && uc.no_acceptance_reason) === 'string' && uc.no_acceptance_reason.trim() !== '';
  // 理由は、受入基準が 0 件 (acceptance_ids: []) の UC にだけ書く
  if (uc && uc.no_acceptance_reason !== undefined && !hasNoAcceptance(uc)) {
    if (!hasReason) { if (!hasAcceptanceIds(uc) || uc.acceptance_ids.length) errors.push({ path: `${p}.no_acceptance_reason`, message: 'no_acceptance_reason が空 (受入基準が 0 件の UC にだけ、理由を書く)' }); }
    else errors.push({ path: `${p}.no_acceptance_reason`, message: 'no_acceptance_reason があるのに acceptance_ids が空でない (理由は acceptance_ids: [] の UC にだけ書く。受入基準を割り当てるなら理由を消す)' });
  }
  if (!hasAcceptanceIds(uc)) return errors;
  const at = `${p}.acceptance_ids`;
  if (uc.acceptance_ids.length === 0) {
    // 受入基準が 0 件の UC: 黙って空集合で通さず、理由を必須にする。spec_ids の仕様の受入基準はどれも割り当てない、の意味
    if (!hasReason) errors.push({ path: at, message: 'acceptance_ids が空で no_acceptance_reason が無い (受入基準が 0 件の UC なら理由を no_acceptance_reason に書く。そうでなければ受入基準の ID を書く)' });
    return errors;
  }
  const specIds = Array.isArray(uc.spec_ids) ? uc.spec_ids : [];
  const specSet = new Set(specIds);
  const seen = new Set();
  const assignedSpecs = new Set();
  for (const raw of uc.acceptance_ids) {
    const a = parseAcceptanceId(raw);
    if (!a) { errors.push({ path: at, message: `acceptance_id ${JSON.stringify(raw)} の形が <SPEC-ID>-<連番> でない` }); continue; }
    if (seen.has(a.id)) { errors.push({ path: at, message: `acceptance_id ${a.id} が重複している` }); continue; }
    seen.add(a.id);
    assignedSpecs.add(a.spec);
    if (!specSet.has(a.spec)) errors.push({ path: at, message: `acceptance_id ${a.id} の仕様 ${a.spec} がこの UC の spec_ids に無い` });
    if (criteriaIdx) {
      const list = criteriaIdx[a.spec];
      if (!list) errors.push({ path: at, message: `acceptance_id ${a.id} の仕様 ${a.spec} は requirements.yaml に存在しない` });
      else if (a.n < 1 || a.n > list.length) errors.push({ path: at, message: `acceptance_id ${a.id} の連番が範囲外 (${a.spec} の受入基準は ${list.length} 件)` });
    }
  }
  // 割り当ての食い違い: spec_ids に置いた仕様の受入基準を 1 件も割り当てていない
  for (const sid of specIds) {
    if (!assignedSpecs.has(sid)) errors.push({ path: at, message: `spec_ids の ${sid} の受入基準が acceptance_ids に 1 件も無い (受入基準の ID を足すか、${sid} を spec_ids から外す)` });
  }
  return errors;
}

function validateSemantics(data, specIdSet, criteriaIdx) {
  const errors = [];
  const ucIds = new Map();
  const slugs = new Map();
  const ucs = Array.isArray(data && data.use_cases) ? data.use_cases : [];
  for (let i = 0; i < ucs.length; i++) {
    const uc = ucs[i];
    const p = `$.use_cases[${i}]`;
    if (uc && typeof uc.uc_id === 'string') {
      if (ucIds.has(uc.uc_id)) errors.push({ path: `${p}.uc_id`, message: `uc_id ${uc.uc_id} duplicates ${ucIds.get(uc.uc_id)}` });
      else ucIds.set(uc.uc_id, `${p}.uc_id`);
    }
    if (uc && typeof uc.slug === 'string') {
      if (slugs.has(uc.slug)) errors.push({ path: `${p}.slug`, message: `slug "${uc.slug}" duplicates ${slugs.get(uc.slug)}` });
      else slugs.set(uc.slug, `${p}.slug`);
    }
    if (specIdSet) {
      for (const sid of (uc && uc.spec_ids) || []) {
        if (!specIdSet.has(sid)) errors.push({ path: `${p}.spec_ids`, message: `spec_id ${sid} は requirements.yaml に存在しない` });
      }
    }
    // spec_ids は原則 1 件以上。空を許すのは no_spec_reason を書いた UC だけで、その UC は status: blocked。
    const specIds = Array.isArray(uc && uc.spec_ids) ? uc.spec_ids : [];
    const hasReason = typeof (uc && uc.no_spec_reason) === 'string' && uc.no_spec_reason.trim() !== '';
    if (specIds.length === 0 && hasNoAcceptance(uc)) {
      // 受入基準が 0 件の UC (acceptance_ids: [] + no_acceptance_reason) は、spec_ids が空でも実装に進める (blocked にしない)
    } else if (specIds.length === 0) {
      if (!hasReason) {
        errors.push({ path: `${p}.spec_ids`, message: 'spec_ids が空。実現する SPEC を 1 件以上書くか、no_spec_reason に理由を書いて status: blocked にする' });
      } else if (uc.status !== 'blocked') {
        errors.push({ path: `${p}.status`, message: `no_spec_reason を持つ UC は status: blocked にする (現在: ${uc && uc.status})` });
      }
    } else if (hasReason) {
      errors.push({ path: `${p}.no_spec_reason`, message: 'spec_ids があるのに no_spec_reason が書かれている (SPEC を持つなら理由は不要)' });
    }
    // spec_ids_rejected: requirements.yaml に実在し、かつ spec_ids と重複しないこと
    const specSet = new Set((uc && uc.spec_ids) || []);
    for (const rid of (uc && uc.spec_ids_rejected) || []) {
      if (specSet.has(rid)) errors.push({ path: `${p}.spec_ids_rejected`, message: `spec_id ${rid} は spec_ids と重複している (採用と却下は排他)` });
      if (specIdSet && !specIdSet.has(rid)) errors.push({ path: `${p}.spec_ids_rejected`, message: `spec_id ${rid} は requirements.yaml に存在しない` });
    }
    errors.push(...validateAcceptanceIds(uc, p, criteriaIdx));
  }
  return errors;
}

function main() {
  const args = process.argv.slice(2);
  const positional = args.filter((a) => !a.startsWith('--'));
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  if (!positional.length) { console.error('Usage: node validateUseCases.js <use-cases.yaml> [requirements.yaml] [--json]'); process.exit(2); }

  const ucPath = path.resolve(positional[0]);
  if (!fs.existsSync(ucPath)) { console.error(`File not found: ${ucPath}`); process.exit(2); }
  const reqPath = path.resolve(positional[1] || path.join(path.dirname(ucPath), 'requirements.yaml'));

  let data;
  try { data = loadDataFile(ucPath); } catch (e) { console.error(`Parse error: ${e.message}`); process.exit(2); }
  // spec_ids 実在チェックは requirements.yaml が正本。無い/読めない場合は省略せず読み込み失敗 (exit 2) とする。
  if (!fs.existsSync(reqPath)) {
    console.error(`requirements.yaml not found: ${reqPath}`);
    console.error('  spec_ids の実在チェックに必須。第2引数で明示するか use-cases.yaml と同じディレクトリに置く。');
    process.exit(2);
  }
  let specIdSet;
  let criteriaIdx;
  try {
    const reqData = loadDataFile(reqPath);
    specIdSet = collectSpecIds(reqData);
    criteriaIdx = acceptanceIndex(reqData);
  }
  catch (e) { console.error(`requirements.yaml parse error (${reqPath}): ${e.message}`); process.exit(2); }

  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, 'schema-use-cases.json'), 'utf8'));
  const errors = [...validateWithSchema(data, schema), ...validateSemantics(data, specIdSet, criteriaIdx)];

  if (!errors.length) {
    console.log(`PASS: ${ucPath}`);
    console.log(`  UCs: ${(data.use_cases || []).length}`);
    if (flags.has('--json')) console.log(JSON.stringify({ status: 'pass', file: ucPath }, null, 2));
    process.exit(0);
  }
  console.log(`FAIL: ${ucPath}`);
  console.log(`  ${errors.length} error(s):`);
  for (const e of errors) console.log(`  - ${e.path}: ${e.message}`);
  if (flags.has('--json')) console.log(JSON.stringify({ status: 'fail', errors, file: ucPath }, null, 2));
  process.exit(1);
}

if (require.main === module) main();

module.exports = { collectSpecIds, validateSemantics, validateAcceptanceIds };
