#!/usr/bin/env node
/**
 * checkScenario.js — UC シナリオ (.feature) の静的確認
 *
 *   node checkScenario.js <feature> --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml [--uc <slug>] [--root <リポのルート>] [--base <派遣前の commit>] [--json]
 *
 * <feature> は機能のシナリオのファイル。受入のシナリオの置き場は、<リポのルート> (既定は今のフォルダ) の実行設定
 * (.distillery/config.yaml の testing.scenarios.acceptance。無ければ features/acceptance) から引く (d2-common/scripts/lib/scenarios.js)。
 * --acceptance-dir <dir> を渡すと、そのフォルダの直下の *.feature も探索範囲に足す (0.4.0 までの呼び方)。
 * --base を渡し acceptance_first が真なら、受入の既存シナリオを派遣前と照合し、この機能の不足分だけ追加を許す。
 *
 * 確認すること:
 * - parse できる。Feature 名がある。Scenario が 1 つ以上ある
 * - `@uc:<slug>` タグが Feature に付いている (slug は use-cases.yaml に存在する)
 * - UC の受入基準の各項目が、どこかの Scenario に `@acceptance:<SPEC>-<n>` で対応している
 *   (設定にあるすべての置き場から、その UC のタグ `@uc:<slug>` を持つシナリオを集めて数える。1 つのシナリオが複数の UC のタグを持ってよい)
 *   UC の受入基準 = `acceptance_ids` の欄が無ければ spec_ids の仕様が持つ受入基準 (acceptance_criteria) のすべて、
 *   欄があればその ID の受入基準だけ (集合の決め方は d2-common/scripts/lib/acceptance.js)
 * - 使われている `@acceptance:` タグが実在する受入基準を指している
 * - `acceptance_ids` の欄がある UC では、その UC のシナリオの `@acceptance:` タグが割り当てた ID だけを指している。
 *   複数の `@uc:` を持つシナリオでは、この UC に割り当てた ID を 1 つ以上持っていれば、残りの ID は同じシナリオに付いたほかの UC に
 *   割り当てたものでもよい。この UC に割り当てた ID を 1 つも持たない受入シナリオに、この UC の `@uc:` が付いていたら誤り
 * - `acceptance_ids: []` と `no_acceptance_reason` の両方がある UC (受入基準が 0 件の UC) は、網羅の対象が 0 件として通す
 *   (Scenario が 1 つ以上あることは同じく求める。`@acceptance:` タグが付いていれば割り当て外の誤り)
 * 出力: JSON 1 行 {ok, slug, scenarios, covered, missing: [...], unknown_tags: [...], unassigned_tags: [...], browser, files, layout}。ok=false なら exit 1
 *   files: この UC のシナリオがあるファイル (リポのルートからの相対)。layout: {acceptance_first, steps, acceptance_steps} (この UC の step 定義のファイル)
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { parseFeature } = require('../../d2-common/scripts/lib/gherkin');
const { acceptanceIndex, hasAcceptanceIds, hasNoAcceptance, ucAcceptance } = require('../../d2-common/scripts/lib/acceptance');
const { loadScenarios, acceptanceFeatureFiles, effectiveTags, criteriaTags, ucSlugsOf, stepFilePath, acceptanceStepFilePath, globToRe, staticRoot } = require('../../d2-common/scripts/lib/scenarios');

function parseArgs(argv) {
  const o = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--use-cases') o.useCases = argv[++i];
    else if (a === '--requirements') o.requirements = argv[++i];
    else if (a === '--uc') o.uc = argv[++i];
    else if (a === '--acceptance-dir') o.acceptanceDir = argv[++i];
    else if (a === '--root') o.root = argv[++i];
    else if (a === '--base') {
      o.base = argv[++i];
      if (!o.base || o.base.startsWith('-')) throw new Error('--base に派遣前の commit を指定する');
    }
    else if (a === '--json') o.json = true;
    else if (a.startsWith('--')) throw new Error(`Unknown arg: ${a}`);
    else o.files.push(a);
  }
  if (!o.files.length || !o.useCases || !o.requirements) throw new Error('Usage: checkScenario.js <feature> --use-cases <yaml> --requirements <yaml> [--uc <slug>] [--root <dir>] [--base <commit>] [--acceptance-dir <dir>]');
  return o;
}

function listUseCases(doc) { return doc.use_cases || doc.ucs || []; }

/**
 * 探索範囲のシナリオのファイル。先頭が機能のシナリオのファイル、後ろが受入のシナリオの置き場のファイル (重複は除く)。
 * 受入の置き場は、引数の追加ファイル → --acceptance-dir の直下 → 実行設定の置き場 (lib/scenarios.js) の順に足す
 */
function scenarioFiles(o, acceptanceFiles) {
  const root = path.resolve(o.root || process.cwd());
  const seen = new Set();
  const out = [];
  const add = (p) => { const abs = path.resolve(p); if (!seen.has(abs)) { seen.add(abs); out.push(abs); } };
  for (const f of o.files) add(f);
  if (o.acceptanceDir && fs.existsSync(o.acceptanceDir)) {
    for (const name of fs.readdirSync(o.acceptanceDir).sort()) if (name.endsWith('.feature')) add(path.join(o.acceptanceDir, name));
  }
  for (const rel of acceptanceFiles) add(path.join(root, rel));
  return out;
}

function acceptanceSections(text) {
  const feature = parseFeature(text);
  const lines = text.split(/\r?\n/);
  const tagLines = new Set();
  // 構文上のタグ行だけを本文と分ける。step の doc string 内にある @ で始まる行は本文に残す。
  const startOf = (node) => {
    let start = node.line - 1;
    for (let i = start - 1; i >= 0; i--) {
      if (/^\s*@/.test(lines[i])) { tagLines.add(i); start = i; }
      else if (!/^\s*(?:#.*)?$/.test(lines[i])) break;
    }
    return start;
  };
  if (feature.line) startOf(feature);
  const starts = feature.scenarios.map(startOf);
  for (const scenario of feature.scenarios) scenario.examples.forEach(startOf);
  const body = (from, to) => lines.slice(from, to).filter((_, i) => !tagLines.has(from + i)).join('\n').trimEnd();
  return {
    feature, header: body(0, starts[0]), tags: feature.tags,
    scenarios: feature.scenarios.map((scenario, i) => ({
      body: body(starts[i], starts[i + 1]), tags: scenario.tags, examples: scenario.examples.map(example => example.tags),
    })),
  };
}

// 既存のシナリオを同じ順で照合し、一致しなかった追加分を返す。
function addedScenarios(before, after, slug) {
  const keepsTags = (oldTags, newTags) => oldTags.every(tag => newTags.includes(tag))
    && newTags.every(tag => oldTags.includes(tag) || tag === '@acceptance' || tag === `@uc:${slug}`);
  if (!before) return after.feature.scenarios;
  if (before.header !== after.header || !keepsTags(before.tags, after.tags)) return null;
  const added = [];
  let next = 0;
  for (const [i, scenario] of after.scenarios.entries()) {
    const old = before.scenarios[next];
    if (old && old.body === scenario.body && keepsTags(old.tags, scenario.tags) && old.examples.length === scenario.examples.length
      && old.examples.every((tags, index) => keepsTags(tags, scenario.examples[index]))) next++;
    else added.push(after.feature.scenarios[i]);
  }
  return next === before.scenarios.length ? added : null;
}

function readBaseline(root, base) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const rev = git('rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim();
  const realRoot = fs.realpathSync(root);
  const entries = new Map(git('ls-tree', '-r', '-t', '-z', rev).split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    const [mode, type, oid] = line.slice(0, tab).split(' ');
    return [line.slice(tab + 1), { mode, type, oid }];
  }));
  const blob = entry => git('cat-file', 'blob', entry.oid);
  const children = new Map();
  for (const file of entries.keys()) {
    const dir = path.posix.dirname(file);
    if (!children.has(dir)) children.set(dir, []);
    children.get(dir).push(path.posix.basename(file));
  }
  function resolve(file, seen = new Set()) {
    const parts = file.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join('/');
      const entry = entries.get(prefix);
      if (entry?.mode !== '120000') continue;
      if (seen.has(prefix)) throw new Error(`比較元のリンクが循環しています: ${file}`);
      seen.add(prefix);
      const abs = path.resolve(realRoot, path.dirname(prefix), blob(entry));
      const target = path.relative(realRoot, abs);
      if (target === '..' || target.startsWith(`..${path.sep}`) || path.isAbsolute(target)) {
        throw new Error(`比較元のリンクがリポの外を指しています: ${file}`);
      }
      return resolve(path.posix.join(target, ...parts.slice(i)), seen);
    }
    return file || '.';
  }
  return { realRoot, entries, blob, children, resolve };
}

// 置き場の外では、比較元に同じ名前のシナリオが持っていた対応だけを引き継ぐ。
function existingInlineCriteria(before, slug, main) {
  const counts = new Map();
  if (!before) return counts;
  for (const scenario of before.scenarios) {
    if (!main && !ucSlugsOf(before, scenario).includes(slug)) continue;
    for (const { id } of criteriaTags(before, scenario)) {
      const key = JSON.stringify([scenario.name, id]);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

function acceptanceChanges({ realRoot, entries, blob, children, resolve }, layout, slug, target, currentFiles, inlineCovered) {
  const globs = layout.acceptance.map(globToRe);
  const files = new Map();
  const ancestors = new Set();
  function walk(file) {
    const targetPath = resolve(file);
    const names = children.get(targetPath);
    if (!names) {
      if (globs.some(glob => glob.test(file))) files.set(file, targetPath);
      return;
    }
    if (ancestors.has(targetPath)) throw new Error(`比較元の受入のリンクが循環しています: ${file}`);
    ancestors.add(targetPath);
    for (const name of names) {
      if (name === 'node_modules' || name === '.git') continue;
      walk(file ? `${file}/${name}` : name);
    }
    ancestors.delete(targetPath);
  }
  for (const dir of new Set(layout.acceptance.map(staticRoot))) walk(dir);

  const baseline = new Map();
  const missing = new Set(target.items.filter(item => item.text !== null && !inlineCovered.has(item.id)).map(item => item.id));
  for (const [file, targetPath] of files) {
    const entry = entries.get(targetPath);
    if (entry?.type !== 'blob') throw new Error(`比較元の受入のファイルを読めません: ${file}`);
    const text = blob(entry);
    const sections = acceptanceSections(text);
    baseline.set(file, { text, sections, targetPath });
    // 機能タグがまだ無い既存シナリオもある。新しく書かず、そのシナリオに機能タグを足す。
    for (const scenario of sections.feature.scenarios) {
      for (const { id } of criteriaTags(sections.feature, scenario)) missing.delete(id);
    }
  }
  const current = new Set(currentFiles);
  const errors = [];
  for (const file of new Set([...baseline.keys(), ...current])) {
    const old = baseline.get(file);
    const abs = path.join(realRoot, file);
    const targetPath = current.has(file) ? path.relative(realRoot, fs.realpathSync(abs)) : null;
    const originalPath = old?.targetPath ?? path.posix.join(resolve(path.posix.dirname(file)), path.posix.basename(file));
    if (targetPath !== originalPath) {
      errors.push(`既存の受入のシナリオを読めないか、リンクの構成が変わりました: ${file}`);
      continue;
    }
    const text = fs.readFileSync(abs, 'utf8');
    if (old?.text === text) continue;
    const after = acceptanceSections(text);
    const added = addedScenarios(old?.sections, after, slug);
    if (!added) {
      errors.push(`既存の受入のシナリオの本文かタグが変わりました: ${file} (不足分の追加と既存へのタグの追記だけができます)`);
      continue;
    }
    if (!old && !added.length) errors.push(`追加した受入のファイルにシナリオがありません: ${file}`);
    for (const scenario of added) {
      const ids = criteriaTags(after.feature, scenario).map(criterion => criterion.id);
      const extra = ids.filter(id => !missing.has(id));
      const label = `${file} の「${scenario.name}」`;
      if (!ucSlugsOf(after.feature, scenario).includes(slug)) errors.push(`${label} に @uc:${slug} がありません`);
      if (!ids.length) errors.push(`${label} に受入基準のタグがありません`);
      if (extra.length) errors.push(`${label} に比較元で不足していないか割り当て外の受入基準があります: ${extra.join(', ')}`);
    }
  }
  return errors;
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
  const root = path.resolve(o.root || process.cwd());
  const layout = loadScenarios(root);
  const acceptanceFiles = acceptanceFeatureFiles(root, layout);
  const paths = scenarioFiles(o, acceptanceFiles);
  const others = paths.slice(1).map(f => parseFeature(fs.readFileSync(f, 'utf8')));
  const features = [main, ...others];
  const acceptedPaths = new Set(acceptanceFiles.map(file => path.join(root, file)));
  const relative = file => path.relative(root, file).split(path.sep).join('/');
  const inlineCriteria = new Map();
  if (layout.acceptance_first && o.base && slug) {
    const baseline = readBaseline(root, o.base);
    const inlineCovered = new Set();
    for (const [i, feature] of features.entries()) {
      const file = paths[i];
      if (acceptedPaths.has(file)) continue;
      const rel = relative(file);
      const entry = baseline.entries.get(baseline.resolve(rel));
      const before = entry?.type === 'blob' ? parseFeature(baseline.blob(entry)) : null;
      const remaining = existingInlineCriteria(before, slug, i === 0);
      for (const scenario of feature.scenarios) {
        if (i > 0 && !ucSlugsOf(feature, scenario).includes(slug)) continue;
        const criteria = criteriaTags(feature, scenario).filter(({ id, tag }) => {
          const key = JSON.stringify([scenario.name, id]);
          const count = remaining.get(key);
          if (count) {
            remaining.set(key, count - 1);
            inlineCovered.add(id);
            return true;
          }
          errors.push(`${rel} の「${scenario.name}」に新しく付けた ${tag} は、設定の acceptance の置き場に書いてください: ${layout.acceptance.join(', ')}`);
          return false;
        });
        inlineCriteria.set(scenario, criteria);
      }
    }
    errors.push(...acceptanceChanges(baseline, layout, slug, target, acceptanceFiles, inlineCovered));
  }
  const used = new Set([paths[0]]);
  // シナリオに付いたほかの UC に割り当てた受入基準 (1 つのシナリオが複数の UC に属する形で、ほかの UC の分と区別する)
  const ucBySlug = new Map(listUseCases(ucDoc).filter(u => u && u.slug).map(u => [String(u.slug), u]));
  const assignedCache = new Map();
  const assignedOf = (s) => {
    if (!assignedCache.has(s)) assignedCache.set(s, ucBySlug.has(s) ? new Set(ucAcceptance(ucBySlug.get(s), idx).items.map(it => it.id)) : new Set());
    return assignedCache.get(s);
  };
  const covered = new Set();
  const unknown = new Set();
  const unassigned = new Set();
  features.forEach((f, i) => {
    for (const sc of f.scenarios) {
      // 機能のシナリオのファイル (先頭) はすべてのシナリオを数える。ほかのファイルは、この UC のタグを持つシナリオだけ
      // (他 UC 向けのシナリオが同じ受入基準タグを持っていても、この UC の充足にはしない)
      if (i > 0 && slug && !ucSlugsOf(f, sc).includes(slug)) continue;
      used.add(paths[i]);
      const ids = [];
      for (const criterion of (inlineCriteria.get(sc) ?? criteriaTags(f, sc))) {
        const { spec, n, tag } = criterion;
        if (!idx[spec] || n < 1 || n > idx[spec].length) unknown.add(tag);
        else ids.push(criterion);
      }
      if (!assigned) { for (const x of ids) covered.add(x.id); continue; }
      const mine = ids.filter(x => assigned.has(x.id));
      for (const x of mine) covered.add(x.id);
      const otherUcs = ucSlugsOf(f, sc).filter(s => s !== slug);
      for (const x of ids) {
        if (assigned.has(x.id)) continue;
        // 実在するが、この UC に割り当てていない受入基準のタグ (割り当てと食い違う)。
        // この UC の分を 1 つ以上持つシナリオでは、同じシナリオに付いたほかの UC に割り当てた ID は食い違いにしない
        if (mine.length && otherUcs.some(s => assignedOf(s).has(x.id))) continue;
        unassigned.add(x.tag);
      }
    }
  });
  if (unassigned.size) errors.push(`${slug} に割り当てていない受入基準のタグがあります: ${[...unassigned].sort().join(', ')} (use-cases.yaml の acceptance_ids に足すか、そのシナリオから @uc:${slug} かタグを外す)`);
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
  for (const f of features) {
    for (const s of f.scenarios) {
      const all = effectiveTags(f, s);
      const hasCriteria = all.some(t => t.startsWith('@acceptance:'));
      const hasMarker = all.includes('@acceptance');
      if (hasCriteria && !hasMarker) errors.push(`シナリオ「${s.name}」は @acceptance:<SPEC>-<n> を持つのに印の @acceptance がありません`);
      if (hasMarker && !hasCriteria) errors.push(`シナリオ「${s.name}」は @acceptance だけで、対応する @acceptance:<SPEC>-<n> がありません`);
    }
  }
  const browser = main.scenarios.filter(s => s.tags.includes('@browser')).length;
  const ok = errors.length === 0 && missing.length === 0 && unknown.size === 0;
  const files = paths.filter(p => used.has(p)).map(relative);
  const layoutOut = { acceptance_first: layout.acceptance_first, steps: slug ? stepFilePath(layout, slug) : null, acceptance_steps: slug ? acceptanceStepFilePath(layout, slug) : null };
  return { ok, slug, feature: main.name, scenarios: main.scenarios.length, browser, covered: [...covered].sort(), missing, unknown_tags: [...unknown], unassigned_tags: [...unassigned].sort(), errors, files, layout: layoutOut };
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
