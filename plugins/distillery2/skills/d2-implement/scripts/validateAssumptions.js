#!/usr/bin/env node
'use strict';

/**
 * validateAssumptions.js — AssumptionRecord と Verifier 判定の検証器 (distillery2。v1 dist-impl-implement から移植)
 *
 *   record   <assumptions.yaml> --uc <uc_slug> --tier <tier_id> --attempt <n>
 *   verdicts <findings.yaml> --assumptions <assumptions.yaml> --uc <uc_slug> --tier <tier_id> --attempt <n>
 *   evidence <tier_id>:<assumptions_sha256>:<assumption_verdicts_sha256> ...   # 人レビュー承認の assumption_evidence_sha256 を算出
 *   review   <attempt のディレクトリ> --uc <uc_slug> --attempt <n> --tiers <関与ティア (カンマ区切り)>   # 人レビューの材料を 1 回で集める (全ティアの record と verdicts を回し直す)
 *            [--save-evidence <file>]     # 根拠の hash を控えに書く (確認ページを作るとき。置き場は .distillery/logs/reviews/<slug>-evidence.json)
 *            [--expect-evidence <file>]   # 控えの hash と比べ、違えば失敗 (承認を記録するとき。起動が分かれても比べられる)
 *     --tiers のティアすべてに assumptions と findings が揃っていなければ失敗する (片方も無いティアを黙って落とさない)
 *     出力: tiers[{tier, assumptions_sha256, assumption_verdicts_sha256, counts}]、assumption_evidence_sha256、
 *           assumptions[{tier, id, title, assumption, verdict, category, verified_category, severity, required, recommended}] (required = 回答必須。recommended = 承認 | 実装を直す)、
 *           findings[{tier, id, severity, kind, title}] (前提に結びつかない指摘を含む全件)
 *
 * option はすべて必須(identity 照合を省略できない)。未知 option / 値欠落 / 重複 / 余剰引数は拒否する。
 *
 * 正本: skills/d2-common/references/assumption-record.md (0.1.31 で d2-common へ)
 *       skills/d2-verify/references/viewpoints.md (assumption_conformance)
 * 出力: stdout に JSON 1 行。ok=false なら exit 1。
 * 依存: Node 18+ 標準モジュールのみ(YAML は d2-common/scripts/lib/yaml.js)。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { GATES, findUseCase, gateRecordReady } = require('../../d2-common/scripts/lib/gateResults');

const CATEGORIES = ['input_validation', 'data_format', 'error_handling', 'persistence', 'performance', 'security'];
const CONFIDENCES = ['high', 'medium', 'low'];
const VERDICTS = ['consistent', 'spec_absent', 'contradicts', 'unlisted'];
const HIGH_RISK = ['security', 'persistence'];
/** title (見出し) の上限。as-built の表にはこれだけを載せるので、1 行で読める長さに縛る (コードポイント数) */
const TITLE_MAX = 30;
/** 受け付ける schema_version。2.2 は findings に人に聞くこと (asks) と前のステップの課題 (upstream_issues) が要る (0.2.0)、2.1 は title 必須 (0.1.6)、2.0 は 0.1.5 以前の記録 (title 任意) */
const SCHEMA_VERSIONS = ['2.0', '2.1', '2.2'];
function checkTitle(value, max, label, errors) {
  if (!isNonEmptyString(value)) return; // 必須検査は呼び出し側
  if (/[\r\n]/.test(value)) errors.push(`${label} must be a single line`);
  const len = Array.from(String(value)).length;
  if (len > max) errors.push(`${label} must be <= ${max} characters (got ${len}): 見出しは短く、詳細は assumption / claim に書く`);
}

const RECORD_HASH_KEYS = ['id', 'category', 'assumption', 'target', 'reason', 'confidence', 'spec_refs'];
const VERDICT_HASH_KEYS = ['id', 'tier', 'assumption', 'target', 'category', 'verified_category', 'verdict'];
const VERDICT_KIND = { consistent: 'restatement', spec_absent: 'spec_absent', contradicts: 'contradicts', unlisted: 'unlisted' };
const VIEWPOINTS = ['uc_intent', 'assumption_conformance'];
const SEVERITIES = ['blocker', 'major', 'minor'];

/** 人レビュー承認の assumption_evidence_sha256: tier_id 昇順に `{assumptions_sha256}:{assumption_verdicts_sha256}` を \n 連結した sha256 */
function evidenceHash(tiers) {
  const rows = [...tiers].sort((a, b) => a.tier.localeCompare(b.tier)).map(t => `${t.assumptions_sha256}:${t.assumption_verdicts_sha256}`).join('\n');
  return crypto.createHash('sha256').update(rows, 'utf8').digest('hex');
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function canonicalHash(items, keys) {
  const rows = items
    .map(item => Object.fromEntries(keys.map(k => [k, item[k] === undefined ? null : item[k]])))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(row => `${canonicalJson(row)}\n`)
    .join('');
  return crypto.createHash('sha256').update(rows, 'utf8').digest('hex');
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

function expectedSeverity(verdict, category, verifiedCategory) {
  if (verdict === 'contradicts') return 'blocker';
  if (verdict === 'consistent') return 'minor';
  const highRisk = HIGH_RISK.includes(category) || HIGH_RISK.includes(verifiedCategory);
  return highRisk ? 'major' : 'minor';
}

function requiresAnswer(verdict, category, verifiedCategory) {
  if (verdict !== 'spec_absent' && verdict !== 'unlisted') return false;
  return HIGH_RISK.includes(category) || HIGH_RISK.includes(verifiedCategory);
}

function loadYaml(file, errors) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    errors.push(`cannot read ${file}: ${e.message}`);
    return null;
  }
  try {
    const doc = parseYaml(text);
    if (!doc || typeof doc !== 'object') {
      errors.push(`${file}: top-level must be a mapping`);
      return null;
    }
    return doc;
  } catch (e) {
    errors.push(`${file}: YAML parse error: ${e.message}`);
    return null;
  }
}

function validateRecord(doc, expect, errors) {
  // 2.1 = title (見出し) 必須。2.0 (0.1.5 以前の記録) は title 任意 (as-built は assumption の全文で代用する)
  if (!SCHEMA_VERSIONS.includes(doc.schema_version)) errors.push(`schema_version must be one of ${SCHEMA_VERSIONS.map((v) => `"${v}"`).join('|')} (got ${JSON.stringify(doc.schema_version)})`);
  const titleRequired = doc.schema_version === '2.1' || doc.schema_version === '2.2';
  for (const key of ['uc', 'tier']) {
    if (!isNonEmptyString(doc[key])) errors.push(`${key} is required`);
    else if (expect[key] !== undefined && doc[key] !== expect[key]) errors.push(`${key} mismatch: file=${doc[key]} expected=${expect[key]}`);
  }
  if (!Number.isInteger(doc.attempt) || doc.attempt < 1) errors.push('attempt must be a positive integer');
  else if (expect.attempt !== undefined && doc.attempt !== expect.attempt) errors.push(`attempt mismatch: file=${doc.attempt} expected=${expect.attempt}`);

  const ex = doc.extraction;
  if (!ex || typeof ex !== 'object') errors.push('extraction mapping is required');
  else {
    for (const key of ['candidate_count', 'excluded_as_explicit', 'recorded_count']) {
      if (!Number.isInteger(ex[key]) || ex[key] < 0) errors.push(`extraction.${key} must be a non-negative integer`);
    }
    if (Number.isInteger(ex.candidate_count) && Number.isInteger(ex.excluded_as_explicit) && Number.isInteger(ex.recorded_count)
      && ex.candidate_count !== ex.excluded_as_explicit + ex.recorded_count) {
      errors.push('extraction.candidate_count must equal excluded_as_explicit + recorded_count (every candidate is either recorded or excluded as explicit)');
    }
  }

  if (!Array.isArray(doc.assumptions)) {
    errors.push('assumptions must be an array (use [] for zero assumptions)');
    return null;
  }
  if (ex && Number.isInteger(ex.recorded_count) && ex.recorded_count !== doc.assumptions.length) {
    errors.push(`extraction.recorded_count (${ex.recorded_count}) != assumptions.length (${doc.assumptions.length})`);
  }
  const ids = new Set();
  const byCategory = Object.fromEntries(CATEGORIES.map(c => [c, 0]));
  doc.assumptions.forEach((a, i) => {
    const label = `assumptions[${i}]`;
    if (!a || typeof a !== 'object') { errors.push(`${label} must be a mapping`); return; }
    if (!/^A-\d{3,}$/.test(String(a.id))) errors.push(`${label}.id must match A-nnn (got ${JSON.stringify(a.id)})`);
    else if (ids.has(a.id)) errors.push(`${label}.id duplicated: ${a.id}`);
    else ids.add(a.id);
    if (!CATEGORIES.includes(a.category)) errors.push(`${label}.category must be one of ${CATEGORIES.join('|')} (got ${JSON.stringify(a.category)})`);
    else byCategory[a.category] += 1;
    for (const key of [...(titleRequired ? ['title'] : []), 'assumption', 'target', 'reason']) {
      if (!isNonEmptyString(a[key])) errors.push(`${label}.${key} is required`);
    }
    checkTitle(a.title, TITLE_MAX, `${label}.title`, errors);
    if (!CONFIDENCES.includes(a.confidence)) errors.push(`${label}.confidence must be one of ${CONFIDENCES.join('|')}`);
    if (!Array.isArray(a.spec_refs) || a.spec_refs.length === 0 || !a.spec_refs.every(isNonEmptyString)) {
      errors.push(`${label}.spec_refs must be a non-empty array of strings (where you looked and found nothing)`);
    }
  });
  return { count: doc.assumptions.length, by_category: byCategory, sha256: canonicalHash(doc.assumptions, RECORD_HASH_KEYS) };
}

function recordedAcceptanceStatus(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return null;
  const cwd = process.cwd();
  try {
    const config = parseYaml(fs.readFileSync(path.join(cwd, '.distillery/config.yaml'), 'utf8'));
    const uc = findUseCase(cwd, config.docs_root || 'docs', slug);
    const record = JSON.parse(fs.readFileSync(path.join(cwd, '.distillery/runs', slug, 'reports/gates.json'), 'utf8'));
    if (!uc || !gateRecordReady(record, uc, slug)) return null;
    return record.gates.find(g => g.name === 'acceptance').status;
  } catch {
    return null;
  }
}

function validateVerdicts(findingsDoc, assumptionsDoc, expect, errors) {
  const recordErrors = [];
  const record = validateRecord(assumptionsDoc, expect, recordErrors);
  if (!SCHEMA_VERSIONS.includes(findingsDoc.schema_version)) errors.push(`findings schema_version must be one of ${SCHEMA_VERSIONS.map((v) => `"${v}"`).join('|')} (got ${JSON.stringify(findingsDoc.schema_version)})`);
  const findingTitleRequired = findingsDoc.schema_version === '2.1' || findingsDoc.schema_version === '2.2';
  if (findingsDoc.schema_version === '2.2') {
    // 検証役は findings 以外を書けないので、引き継ぎファイルの代わりに findings に同じ欄を持つ (形は handoff.js と同じ)
    if (!Array.isArray(findingsDoc.asks)) errors.push('asks must be an explicit array (use [] when there is nothing to ask)');
    if (!Array.isArray(findingsDoc.upstream_issues)) errors.push('upstream_issues must be an explicit array (use [] when there are none)');
    if (Array.isArray(findingsDoc.asks) && Array.isArray(findingsDoc.upstream_issues)) {
      const sub = { schema_version: 'distillery2.handoff/v1', step: 'verify', asks: findingsDoc.asks, upstream_issues: findingsDoc.upstream_issues };
      for (const e of require('../../d2-common/scripts/handoff').validate(sub)) errors.push(`findings ${e}`);
    }
  }
  for (const key of ['uc', 'tier']) {
    if (findingsDoc[key] !== assumptionsDoc[key]) errors.push(`findings ${key} (${findingsDoc[key]}) != assumptions ${key} (${assumptionsDoc[key]})`);
    if (expect[key] !== undefined && findingsDoc[key] !== expect[key]) errors.push(`findings ${key} mismatch: file=${findingsDoc[key]} expected=${expect[key]}`);
  }
  if (findingsDoc.attempt !== assumptionsDoc.attempt) errors.push(`findings attempt (${findingsDoc.attempt}) != assumptions attempt (${assumptionsDoc.attempt})`);
  if (expect.attempt !== undefined && findingsDoc.attempt !== expect.attempt) errors.push(`findings attempt mismatch: file=${findingsDoc.attempt} expected=${expect.attempt}`);
  if (!isNonEmptyString(findingsDoc.verified_at)) errors.push('findings verified_at is required');
  // v2: Verifier はゲートを再実行せず reports/gates.json を読む。読んだ結果を gates_read に転記する
  const gr = findingsDoc.gates_read;
  if (!gr || typeof gr !== 'object' || Array.isArray(gr)) errors.push('gates_read mapping is required');
  else {
    for (const g of GATES) {
      if (g === 'acceptance') {
        const status = recordedAcceptanceStatus(expect.uc);
        if (status === null) errors.push('gates_read.acceptance cannot be verified against use-cases.yaml and reports/gates.json; run all gates first');
        else if (gr[g] !== status) errors.push(`gates_read.acceptance must match reports/gates.json (expected ${status}, got ${JSON.stringify(gr[g])})`);
        continue;
      }
      if (!['pass', 'fail', 'skipped'].includes(gr[g])) errors.push(`gates_read.${g} must be pass|fail|skipped (got ${JSON.stringify(gr[g])})`);
      else if (gr[g] !== 'pass') errors.push(`gates_read.${g} must be pass before verification (got ${gr[g]}); run all gates first`);
    }
  }
  const vc = findingsDoc.viewpoints_checked;
  if (!vc || typeof vc !== 'object') errors.push('viewpoints_checked mapping is required');
  else {
    for (const vp of VIEWPOINTS) {
      if (!vc[vp] || typeof vc[vp] !== 'object' || vc[vp].status !== 'done') errors.push(`viewpoints_checked.${vp}.status must be done (all viewpoints must be completed)`);
    }
  }
  if (!Array.isArray(findingsDoc.findings)) errors.push('findings must be an explicit array (use [] for zero findings)');
  if (recordErrors.length) {
    errors.push(...recordErrors.map(e => `assumptions file invalid: ${e}`));
    return null;
  }
  if (findingsDoc.assumptions_sha256 !== record.sha256) {
    errors.push(`assumptions_sha256 stale: findings=${findingsDoc.assumptions_sha256} current=${record.sha256}`);
  }
  if (!Array.isArray(findingsDoc.assumption_verdicts)) {
    errors.push('assumption_verdicts must be an array (use [] when there are no assumptions and no unlisted judgments)');
    return null;
  }
  const findings = Array.isArray(findingsDoc.findings) ? findingsDoc.findings : [];
  const severityCounts = Object.fromEntries(SEVERITIES.map(s => [s, 0]));
  const findingById = new Map();
  findings.forEach((f, i) => {
    if (!f || typeof f !== 'object' || !isNonEmptyString(f.id)) { errors.push(`findings[${i}] must have id`); return; }
    if (findingById.has(f.id)) { errors.push(`findings[${i}].id duplicated: ${f.id}`); return; }
    findingById.set(f.id, f);
    for (const key of [...(findingTitleRequired ? ['title'] : []), 'viewpoint', 'severity', 'target', 'claim', 'evidence']) {
      if (!isNonEmptyString(f[key])) errors.push(`findings[${i}] (${f.id}).${key} is required`);
    }
    checkTitle(f.title, TITLE_MAX, `findings[${i}] (${f.id}).title`, errors);
    if (!SEVERITIES.includes(f.severity)) errors.push(`findings[${i}] (${f.id}).severity must be one of ${SEVERITIES.join('|')}`);
    else severityCounts[f.severity] += 1;
    if (!VIEWPOINTS.includes(f.viewpoint)) errors.push(`findings[${i}] (${f.id}).viewpoint must be one of ${VIEWPOINTS.join('|')}`);
  });
  const top = findingsDoc.summary;
  if (!top || typeof top !== 'object') errors.push('summary mapping is required');
  else {
    for (const s of SEVERITIES) if (top[s] !== severityCounts[s]) errors.push(`summary.${s} (${top[s]}) != actual findings count ${severityCounts[s]}`);
  }

  const recordIds = new Map(assumptionsDoc.assumptions.map(a => [a.id, a]));
  const seen = new Set();
  const counts = Object.fromEntries(VERDICTS.map(v => [v, 0]));
  const usedFindingIds = new Set();
  let requiredAnswers = 0;
  findingsDoc.assumption_verdicts.forEach((v, i) => {
    const label = `assumption_verdicts[${i}]`;
    if (!v || typeof v !== 'object') { errors.push(`${label} must be a mapping`); return; }
    const id = String(v.id);
    if (seen.has(id)) errors.push(`${label}.id duplicated: ${id}`);
    seen.add(id);
    const isA = /^A-\d{3,}$/.test(id);
    const isV = /^V-\d{3,}$/.test(id);
    if (!isA && !isV) errors.push(`${label}.id must match A-nnn or V-nnn (got ${id})`);
    if (!VERDICTS.includes(v.verdict)) errors.push(`${label}.verdict must be one of ${VERDICTS.join('|')}`);
    else counts[v.verdict] += 1;
    if (!isNonEmptyString(v.evidence)) errors.push(`${label}.evidence is required`);
    if (!isNonEmptyString(v.tier)) errors.push(`${label}.tier is required`);
    else if (v.tier !== assumptionsDoc.tier) errors.push(`${label}.tier (${v.tier}) != assumptions.tier (${assumptionsDoc.tier})`);
    if (!CATEGORIES.includes(v.verified_category)) errors.push(`${label}.verified_category must be one of ${CATEGORIES.join('|')}`);
    if (isA) {
      const a = recordIds.get(id);
      if (!a) errors.push(`${label}: ${id} does not exist in the assumptions file`);
      else {
        if (v.verdict === 'unlisted') errors.push(`${label}: A-items cannot be unlisted`);
        if (v.category !== a.category) errors.push(`${label}.category must equal the Implementer category (${a.category})`);
        if (v.assumption !== a.assumption || v.target !== a.target) errors.push(`${label}: assumption/target must be copied verbatim from ${id}`);
      }
    }
    if (isV) {
      if (v.verdict !== 'unlisted' && v.verdict !== 'contradicts') errors.push(`${label}: V-items must be unlisted or contradicts`);
      if (!Object.hasOwn(v, 'category') || v.category !== null) errors.push(`${label}.category must be present and null for V-items`);
      for (const key of ['assumption', 'target']) if (!isNonEmptyString(v[key])) errors.push(`${label}.${key} is required`);
    }
    // finding 1:1
    if (!isNonEmptyString(v.finding_id)) errors.push(`${label}.finding_id is required`);
    else {
      const f = findingById.get(v.finding_id);
      if (!f) errors.push(`${label}.finding_id ${v.finding_id} not found in findings[]`);
      else {
        if (usedFindingIds.has(v.finding_id)) errors.push(`${label}.finding_id ${v.finding_id} is shared by two verdicts`);
        usedFindingIds.add(v.finding_id);
        if (f.viewpoint !== 'assumption_conformance') errors.push(`${label}: finding ${v.finding_id} must have viewpoint assumption_conformance`);
        if (f.kind !== VERDICT_KIND[v.verdict]) errors.push(`${label}: finding ${v.finding_id}.kind must be ${VERDICT_KIND[v.verdict]} (got ${JSON.stringify(f.kind)})`);
        if (f.assumption_id !== id) errors.push(`${label}: finding ${v.finding_id}.assumption_id must be ${id}`);
        const want = expectedSeverity(v.verdict, v.category, v.verified_category);
        if (f.severity !== want) errors.push(`${label}: finding ${v.finding_id}.severity must be ${want} (got ${f.severity})`);
      }
    }
    if (isA && v.category && CATEGORIES.includes(v.verified_category)) {
      const mms = findings.filter(f => f && f.viewpoint === 'assumption_conformance' && f.kind === 'category_mismatch' && f.assumption_id === id);
      if (v.category !== v.verified_category) {
        if (mms.length !== 1) errors.push(`${label}: category (${v.category}) != verified_category (${v.verified_category}) requires exactly one category_mismatch finding for ${id} (got ${mms.length})`);
        else if (mms[0].severity !== 'minor') errors.push(`${label}: category_mismatch finding ${mms[0].id}.severity must be minor`);
      } else if (mms.length) {
        errors.push(`${label}: category matches verified_category but ${mms.length} category_mismatch finding(s) exist for ${id}`);
      }
    }
    if (requiresAnswer(v.verdict, v.category, v.verified_category)) requiredAnswers += 1;
  });
  for (const id of recordIds.keys()) {
    if (!seen.has(id)) errors.push(`assumption ${id} has no verdict (every A-id needs exactly one)`);
  }
  // 逆方向: assumption_conformance の finding は exactly-one の verdict から参照されること(orphan 禁止)
  findings.forEach(f => {
    if (!f || f.viewpoint !== 'assumption_conformance') return;
    if (f.kind === 'category_mismatch') {
      if (!/^A-\d{3,}$/.test(String(f.assumption_id)) || !seen.has(String(f.assumption_id))) {
        errors.push(`finding ${f.id}: category_mismatch must reference an A-id that has a verdict`);
      }
      return; // 件数・severity は verdict 側の検査で exactly-one / minor を担保済み
    }
    if (!usedFindingIds.has(f.id)) errors.push(`finding ${f.id} (kind ${JSON.stringify(f.kind)}) is not referenced by any verdict (orphan assumption_conformance finding)`);
  });
  const summary = findingsDoc.assumption_verdicts_summary;
  if (!summary || typeof summary !== 'object') errors.push('assumption_verdicts_summary mapping is required');
  else {
    for (const v of VERDICTS) {
      if (summary[v] !== counts[v]) errors.push(`assumption_verdicts_summary.${v} (${summary[v]}) != actual ${counts[v]}`);
    }
  }
  return {
    verdicts_sha256: canonicalHash(findingsDoc.assumption_verdicts, VERDICT_HASH_KEYS),
    assumptions_sha256: record.sha256,
    counts,
    requires_answer: requiredAnswers,
  };
}

/**
 * 人レビューの材料を集める。attempt のディレクトリの findings.<tier>.yaml ごとに、同じティアの assumptions を record と verdicts で検査し直し、
 * 回答必須の前提 (spec_absent / unlisted で、category か verified_category が security / persistence)・推奨・根拠の hash を返す。
 * 推奨: verdict が contradicts なら「実装を直す」、それ以外は「承認」(d2-run の人レビューの手順と同じ)。
 * 進行役が毎回この集計を自作していた (会議室の予約の実地確認)
 */
function reviewMaterial(attemptDir, expect, errors) {
  let names;
  try { names = fs.readdirSync(attemptDir); } catch (e) { errors.push(`cannot read ${attemptDir}: ${e.message}`); return null; }
  const tierOf = (n, kind) => { const m = n.match(new RegExp(`^${kind}\\.(.+)\\.yaml$`)); return m ? m[1] : null; };
  const withFindings = names.map(n => tierOf(n, 'findings')).filter(Boolean).sort();
  const withRecord = names.map(n => tierOf(n, 'assumptions')).filter(Boolean).sort();
  if (!withRecord.length) errors.push(`no assumptions.<tier>.yaml in ${attemptDir}`);
  // 関与ティアの両方のファイルが無いと、そのティアの前提と指摘が材料から黙って消える。期待するティアと照らす
  for (const t of expect.tiers) if (!withRecord.includes(t) && !withFindings.includes(t)) errors.push(`assumptions.${t}.yaml and findings.${t}.yaml are missing (tier ${t} is in --tiers)`);
  for (const t of withRecord) if (!expect.tiers.includes(t)) errors.push(`assumptions.${t}.yaml is for a tier outside --tiers (${expect.tiers.join(',')})`);
  for (const t of withRecord) if (!withFindings.includes(t)) errors.push(`findings.${t}.yaml is missing (tier ${t} is not verified)`);
  for (const t of withFindings) if (!withRecord.includes(t)) errors.push(`assumptions.${t}.yaml is missing (tier ${t})`);
  if (errors.length) return null;
  const tiers = [];
  const assumptions = [];
  const findings = [];
  for (const tier of withRecord) {
    const local = [];
    const record = loadYaml(path.join(attemptDir, `assumptions.${tier}.yaml`), local);
    const found = loadYaml(path.join(attemptDir, `findings.${tier}.yaml`), local);
    const r = record && found ? validateVerdicts(found, record, { ...expect, tier }, local) : null;
    if (local.length) { errors.push(...local.map(e => `${tier}: ${e}`)); continue; }
    tiers.push({ tier, assumptions_sha256: r.assumptions_sha256, assumption_verdicts_sha256: r.verdicts_sha256, counts: r.counts, requires_answer: r.requires_answer });
    const byId = new Map((record.assumptions || []).map(a => [a.id, a]));
    const sev = new Map((found.findings || []).map(f => [f.id, f.severity]));
    for (const v of found.assumption_verdicts || []) {
      const a = byId.get(v.id) || {};
      assumptions.push({ tier, id: v.id, title: a.title || null, assumption: v.assumption, verdict: v.verdict, category: v.category, verified_category: v.verified_category,
        severity: sev.get(v.finding_id) || null, required: requiresAnswer(v.verdict, v.category, v.verified_category), recommended: v.verdict === 'contradicts' ? '実装を直す' : '承認' });
    }
    for (const f of found.findings || []) findings.push({ tier, id: f.id, severity: f.severity, kind: f.kind, title: f.title || null });
  }
  if (errors.length) return null;
  return { attempt: expect.attempt, tiers, assumption_evidence_sha256: evidenceHash(tiers), required: assumptions.filter(a => a.required).length, assumptions, findings };
}

const REQUIRED_OPTS = { record: ['uc', 'tier', 'attempt'], verdicts: ['assumptions', 'uc', 'tier', 'attempt'], evidence: [], review: ['uc', 'attempt', 'tiers'] };
// 人レビューの根拠の hash の控え (git 管理外の .distillery/logs/reviews/ に置く)。
// 確認ページを作る起動と、承認を記録する起動が分かれても、確認ページを作ったときの値と比べられる
//  --save-evidence <file>   : 集めた材料の hash を控えに書く (確認ページを作るとき)
//  --expect-evidence <file> : 控えの hash と比べ、違えば失敗にする (承認を記録するとき)
const OPTIONAL_OPTS = { review: ['save-evidence', 'expect-evidence'] };

/** 根拠の hash を控えに書く */
function saveEvidence(file, expect, result) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ uc: expect.uc, attempt: expect.attempt, tiers: expect.tiers, assumption_evidence_sha256: result.assumption_evidence_sha256, saved_at: new Date().toISOString() }, null, 2)}\n`);
}

/** 控えの hash と比べる。食い違いを errors に足す */
function expectEvidence(file, expect, result, errors) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { errors.push(`evidence file cannot be read (確認ページを作ったときの控えが無い): ${file}: ${e.message}`); return; }
  if (saved.uc !== expect.uc || Number(saved.attempt) !== expect.attempt) {
    errors.push(`evidence file is for another review (uc ${saved.uc} attempt ${saved.attempt}; expected uc ${expect.uc} attempt ${expect.attempt}): 確認ページを作ったときの機能か attempt と違う。確認ページから作り直す`);
    return;
  }
  if (saved.assumption_evidence_sha256 !== result.assumption_evidence_sha256) {
    errors.push(`assumption_evidence_sha256 changed since the review page was made (saved ${saved.assumption_evidence_sha256}, now ${result.assumption_evidence_sha256}): 確認ページを作った後に前提の記録か検証結果が変わった。承認を記録せず、検証からやり直す`);
  }
}

function parseArgs(argv) {
  const [cmd, file, ...rest] = argv;
  if (!REQUIRED_OPTS[cmd]) throw new Error(`unknown command ${JSON.stringify(cmd)} (record | verdicts | evidence | review)`);
  if (cmd === 'evidence') {
    const tiers = [file, ...rest].filter(Boolean).map(spec => {
      const m = String(spec).match(/^([^:]+):([0-9a-f]{64}):([0-9a-f]{64})$/);
      if (!m) throw new Error(`evidence: each argument must be <tier_id>:<assumptions_sha256>:<assumption_verdicts_sha256> (got ${JSON.stringify(spec)})`);
      return { tier: m[1], assumptions_sha256: m[2], assumption_verdicts_sha256: m[3] };
    });
    if (!tiers.length) throw new Error('evidence: at least one tier is required');
    const seenTiers = new Set();
    for (const t of tiers) { if (seenTiers.has(t.tier)) throw new Error(`evidence: duplicate tier ${t.tier}`); seenTiers.add(t.tier); }
    return { cmd, tiers };
  }
  if (!file || file.startsWith('--')) throw new Error(`${cmd}: <file> is required`);
  const allowed = [...REQUIRED_OPTS[cmd], ...(OPTIONAL_OPTS[cmd] || [])];
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i];
    if (!name.startsWith('--')) throw new Error(`unexpected argument ${name}`);
    const key = name.slice(2);
    if (!allowed.includes(key)) throw new Error(`unknown option --${key} for ${cmd}`);
    if (key in opts) throw new Error(`duplicate option --${key}`);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`option --${key} requires a value`);
    opts[key] = value;
  }
  for (const key of REQUIRED_OPTS[cmd]) if (!(key in opts)) throw new Error(`option --${key} is required for ${cmd}`);
  if (!/^\d+$/.test(opts.attempt)) throw new Error('--attempt must be a positive integer');
  return { cmd, file, opts };
}

function run(argv) {
  const errors = [];
  let result = null;
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    return { ok: false, errors: [e.message] };
  }
  const { cmd, file, opts } = parsed;
  if (cmd === 'evidence') return { ok: true, assumption_evidence_sha256: evidenceHash(parsed.tiers), tiers: parsed.tiers.length };
  const expect = { uc: opts.uc, tier: opts.tier, attempt: Number(opts.attempt) };
  if (cmd === 'review') {
    const tiers = String(opts.tiers).split(',').map(t => t.trim()).filter(Boolean);
    if (!tiers.length) errors.push('--tiers must list at least one tier');
    else {
      const want = { uc: opts.uc, attempt: Number(opts.attempt), tiers };
      result = reviewMaterial(path.resolve(file), want, errors);
      if (result && opts['expect-evidence']) {
        expectEvidence(path.resolve(opts['expect-evidence']), want, result, errors);
        if (!errors.length) result.evidence_matches = true;
      }
      if (result && !errors.length && opts['save-evidence']) {
        saveEvidence(path.resolve(opts['save-evidence']), want, result);
        result.evidence_saved = opts['save-evidence'];
      }
    }
  } else if (cmd === 'record') {
    const doc = loadYaml(path.resolve(file), errors);
    if (doc) result = validateRecord(doc, expect, errors);
  } else {
    const findingsDoc = loadYaml(path.resolve(file), errors);
    const assumptionsDoc = loadYaml(path.resolve(opts.assumptions), errors);
    if (findingsDoc && assumptionsDoc) result = validateVerdicts(findingsDoc, assumptionsDoc, expect, errors);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, ...result };
}

if (require.main === module) {
  const out = run(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exit(out.ok ? 0 : 1);
}

module.exports = { run, reviewMaterial, validateRecord, validateVerdicts, canonicalHash, evidenceHash, expectedSeverity, requiresAnswer, CATEGORIES, VERDICTS, VIEWPOINTS, RECORD_HASH_KEYS, VERDICT_HASH_KEYS };
