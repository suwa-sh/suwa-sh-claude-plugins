#!/usr/bin/env node
/**
 * checkScenario.js — UC シナリオ (.feature) の静的確認
 *
 *   node checkScenario.js <feature> --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml [--uc <slug>] [--json]
 *
 * 確認すること:
 * - parse できる。Feature 名がある。Scenario が 1 つ以上ある
 * - `@uc:<slug>` タグが Feature に付いている (slug は use-cases.yaml に存在する)
 * - UC の受入基準の各項目が、どこかの Scenario に `@acceptance:<SPEC>-<n>` で対応している
 *   (--acceptance-dir で features/acceptance/ も探索範囲に含める)
 *   UC の受入基準 = `acceptance_ids` の欄が無ければ spec_ids の仕様が持つ受入基準 (acceptance_criteria) のすべて、
 *   欄があればその ID の受入基準だけ (集合の決め方は d2-common/scripts/lib/acceptance.js)
 * - 使われている `@acceptance:` タグが実在する受入基準を指している
 * - `acceptance_ids` の欄がある UC では、その UC のシナリオの `@acceptance:` タグが割り当てた ID だけを指している
 * - `acceptance_ids: []` と `no_acceptance_reason` の両方がある UC (受入基準が 0 件の UC) は、網羅の対象が 0 件として通す
 *   (Scenario が 1 つ以上あることは同じく求める。`@acceptance:` タグが付いていれば割り当て外の誤り)
 * 出力: JSON 1 行 {ok, slug, scenarios, covered, missing: [...], unknown_tags: [...], unassigned_tags: [...], browser}。ok=false なら exit 1
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { parseFeature, parseAcceptanceTag } = require('../../d2-common/scripts/lib/gherkin');
const { acceptanceIndex, hasAcceptanceIds, hasNoAcceptance, ucAcceptance } = require('../../d2-common/scripts/lib/acceptance');

function parseArgs(argv) {
  const o = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--use-cases') o.useCases = argv[++i];
    else if (a === '--requirements') o.requirements = argv[++i];
    else if (a === '--uc') o.uc = argv[++i];
    else if (a === '--acceptance-dir') o.acceptanceDir = argv[++i];
    else if (a === '--json') o.json = true;
    else if (a.startsWith('--')) throw new Error(`Unknown arg: ${a}`);
    else o.files.push(a);
  }
  if (!o.files.length || !o.useCases || !o.requirements) throw new Error('Usage: checkScenario.js <feature> --use-cases <yaml> --requirements <yaml> [--uc <slug>] [--acceptance-dir <dir>]');
  return o;
}

function listUseCases(doc) { return doc.use_cases || doc.ucs || []; }

/**
 * タグを集める。追加 feature (acceptance/ 等) は、対象 UC のタグ (@uc:<slug>) を Feature か Scenario に持つシナリオだけ数える
 * (他 UC 向けのシナリオが同じ受入基準タグを持っていても、対象 UC の充足にはしない)
 */
function collectTags(features, slug) {
  const tags = new Set();
  features.forEach((f, i) => {
    for (const s of f.scenarios) {
      const all = [...f.tags, ...s.tags];
      if (i > 0 && slug && !all.includes(`@uc:${slug}`)) continue;
      for (const t of all) tags.add(t);
    }
  });
  return tags;
}

function check(o) {
  const ucDoc = parseYaml(fs.readFileSync(o.useCases, 'utf8'));
  const reqDoc = parseYaml(fs.readFileSync(o.requirements, 'utf8'));
  const main = parseFeature(fs.readFileSync(o.files[0], 'utf8'));
  const errors = [];
  if (!main.name) errors.push('Feature 名がありません');
  if (!main.scenarios.length) errors.push('Scenario がありません');
  const ucTag = main.tags.find(t => t.startsWith('@uc:'));
  const slug = o.uc || (ucTag ? ucTag.slice(4) : null);
  if (!ucTag) errors.push('Feature に @uc:<slug> タグがありません');
  else if (o.uc && ucTag !== `@uc:${o.uc}`) errors.push(`@uc タグ (${ucTag}) が引数の slug (${o.uc}) と違います`);
  const uc = listUseCases(ucDoc).find(u => u.slug === slug);
  if (!uc) errors.push(`use-cases.yaml に slug ${slug} がありません`);
  // 受入基準の対応先が無い UC は静的確認が空集合で通ってしまう。spec_ids が空なら明示的に止める
  // (受入基準が 0 件の UC として理由付きで確定したもの = acceptance_ids: [] + no_acceptance_reason は通す)
  else if (hasNoAcceptance(uc)) { /* 網羅の対象は 0 件 */ }
  else if (!Array.isArray(uc.spec_ids) || uc.spec_ids.length === 0) errors.push(`use-cases.yaml の ${slug} に spec_ids がありません (受入基準の対応先が無い UC は実装に進めない。要求段階で spec_ids を確定する)`);
  // 受入基準の単位で割り当てた UC も、理由なしに割り当てが空なら同じ理由で止める
  else if (hasAcceptanceIds(uc) && uc.acceptance_ids.length === 0) errors.push(`use-cases.yaml の ${slug} の acceptance_ids が空で、no_acceptance_reason がありません (受入基準が 0 件の UC は、理由を no_acceptance_reason に書いて確定する)`);
  const idx = acceptanceIndex(reqDoc);
  // UC の受入基準の集合 (仕様単位か、acceptance_ids の欄があればその ID だけ)
  const target = ucAcceptance(uc, idx);
  const assigned = target.by === 'acceptance' ? new Set(target.items.map(it => it.id)) : null;
  const others = [];
  for (const f of o.files.slice(1)) others.push(parseFeature(fs.readFileSync(f, 'utf8')));
  if (o.acceptanceDir && fs.existsSync(o.acceptanceDir)) {
    for (const name of fs.readdirSync(o.acceptanceDir)) if (name.endsWith('.feature')) others.push(parseFeature(fs.readFileSync(path.join(o.acceptanceDir, name), 'utf8')));
  }
  const tags = collectTags([main, ...others], slug);
  const covered = new Set();
  const unknown = [];
  const unassigned = [];
  for (const t of tags) {
    const a = parseAcceptanceTag(t);
    if (!a) continue;
    if (!idx[a.spec] || a.n < 1 || a.n > idx[a.spec].length) unknown.push(t);
    // 実在するが、この UC に割り当てていない受入基準のタグ (割り当てと食い違う)
    else if (assigned && !assigned.has(`${a.spec}-${a.n}`)) unassigned.push(t);
    else covered.add(`${a.spec}-${a.n}`);
  }
  if (unassigned.length) errors.push(`${slug} に割り当てていない受入基準のタグがあります: ${unassigned.slice().sort().join(', ')} (use-cases.yaml の acceptance_ids に足すか、タグを外す)`);
  const missing = [];
  for (const it of target.items) {
    if (it.text === null) {
      if (target.by === 'spec') missing.push({ spec: it.spec, n: null, text: '(requirements.yaml に無い SPEC id)' });
      else missing.push({ spec: it.spec, n: it.n, id: it.id, text: '(requirements.yaml に無い受入基準の ID)' });
      continue;
    }
    if (!covered.has(it.id)) missing.push({ spec: it.spec, n: it.n, tag: `@acceptance:${it.id}`, text: it.text });
  }
  // 印タグの整合: @acceptance:<SPEC>-<n> を持つシナリオは @acceptance も持つ (受入ゲートのタグ式はワイルドカードを使えない)
  for (const f of [main, ...others]) {
    for (const s of f.scenarios) {
      const all = [...f.tags, ...s.tags];
      const hasCriteria = all.some(t => t.startsWith('@acceptance:'));
      const hasMarker = all.includes('@acceptance');
      if (hasCriteria && !hasMarker) errors.push(`シナリオ「${s.name}」は @acceptance:<SPEC>-<n> を持つのに印の @acceptance がありません`);
      if (hasMarker && !hasCriteria) errors.push(`シナリオ「${s.name}」は @acceptance だけで、対応する @acceptance:<SPEC>-<n> がありません`);
    }
  }
  const browser = main.scenarios.filter(s => s.tags.includes('@browser')).length;
  const ok = errors.length === 0 && missing.length === 0 && unknown.length === 0;
  return { ok, slug, feature: main.name, scenarios: main.scenarios.length, browser, covered: [...covered].sort(), missing, unknown_tags: unknown, unassigned_tags: unassigned.slice().sort(), errors };
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  let r;
  try { r = check(o); } catch (e) { console.error(e.message); return 2; }
  if (o.json || true) console.log(JSON.stringify(r));
  return r.ok ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, acceptanceIndex };
