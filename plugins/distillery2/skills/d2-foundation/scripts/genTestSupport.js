#!/usr/bin/env node
'use strict';
/**
 * genTestSupport.js (F3) — テスト基盤テンプレートを対象リポへ展開する
 *
 *   node genTestSupport.js [--adr docs/adr] [--templates <dir>] [--profiles <dir>] [--cwd <repo>]
 *
 * テストの土台の方式 (step の言語・ドライバ・テスト用の DB) は、テスト方針の ADR の testing と、
 * ティア構成の ADR から決まる既定で決める (d2-common/scripts/lib/testing.js)。ADR が無ければ TypeScript・HTTP・pglite。
 * 契約は見ない (F3 は契約より前に回る)。DB を実際に起こすかは、実行時に移行ファイルのフォルダの有無で決まる。
 *
 * 展開するもの (SETS。条件が合う行だけ):
 *   steps: typescript  templates/test-support/**        → packages/test-support/**
 *                      templates/features-support/**    → features/support/**
 *                      templates/cucumber.js            → cucumber.js (リポルート)
 *                      templates/tsx-register.js        → tsx-register.js (リポルート、cucumber.js の ESM ローダ登録)
 *   steps: javascript  templates/test-support-js/**     → packages/test-support/**
 *                      templates/features-support-js/** → features/support/**
 *                      templates/features-package.json  → features/package.json
 *                      templates/cucumber.cjs           → cucumber.cjs (リポルート)
 *   どちらでも         templates/features-support-shared/** → features/support/** (ドライバや DB ごとの部品。FILE_RULES の条件が合うものだけ)
 * ひな形の中の `// @d2:if <条件>` から `// @d2:end` までの行は、条件が合うときだけ残す (目印の行は出力しない)。
 * ひな形の名前の末尾の `.tpl` は外して置く (`hooks.js.tpl` → `hooks.js`)。
 *
 * 外付けの計装: ティアの言語の組 (d2-common/profiles/<組>/profile.json) の trace が `{mode: external, env}` なら、
 * 組の `trace/` を `packages/test-support/profiles/<組>/trace/` に写し (組のフォルダと同じ並び)、`packages/test-support/profiles/trace.json` に
 * 環境変数の定義を書く (コマンドを起動するドライバが実行時に読む。プラグインのパスは指さない)。
 *
 * 既存ファイルは上書きしない (skip として報告)。ディレクトリ構造はそのまま複製する。
 */
const fs = require('node:fs');
const path = require('node:path');
const { loadAdrs, collectTiers, collectCapabilities, collectTesting } = require('./adr');
const { PROFILES_DIR, loadProfiles, profileOf } = require('../../d2-common/scripts/lib/profiles');
const { STEP_LANGS, DRIVERS, DB_MODES, resolveTesting, validateTesting } = require('../../d2-common/scripts/lib/testing');

const DEFAULT_TEMPLATES = path.join(__dirname, '..', 'templates');
const TRACE_PROFILES_DIR = 'packages/test-support/profiles';

/** 展開するひな形 (from はひな形のフォルダかファイル、to は対象リポの置き場、when は条件。無ければ常に) */
const SETS = [
  { from: 'test-support', to: 'packages/test-support', when: 'steps:typescript' },
  { from: 'test-support-js', to: 'packages/test-support', when: 'steps:javascript' },
  { from: 'features-support', to: 'features/support', when: 'steps:typescript' },
  { from: 'features-support-js', to: 'features/support', when: 'steps:javascript' },
  { from: 'features-support-shared', to: 'features/support' },
  { from: 'features-package.json', to: 'features/package.json', when: 'steps:javascript' },
  { from: 'cucumber.js', to: 'cucumber.js', when: 'steps:typescript' },
  { from: 'tsx-register.js', to: 'tsx-register.js', when: 'steps:typescript' },
  { from: 'cucumber.cjs', to: 'cucumber.cjs', when: 'steps:javascript' },
];

/** ひな形のファイルごとの条件 (ひな形のフォルダからの相対パスに当たる行すべてが合うときだけ置く) */
const FILE_RULES = [
  [/^features-support\/drivers\/api\.ts$/, 'http'],
  // ブラウザのドライバは HTTP の口と同じ契約 (drivers/types.ts) を実装するので、HTTP の構成にも置く (0.4.0 までと同じ)
  [/^features-support\/drivers\/(browser|types)\.ts$/, 'http|browser'],
  [/^features-support-shared\/drivers\/command\./, 'command'],
  [/^features-support-shared\/db\/postgres-temp\./, 'db:postgres-temp'],
  [/^features-support-shared\/lib\/runtime\.cjs$/, 'command|db:postgres-temp|steps:javascript'],
  [/\.d\.cts$/, 'steps:typescript'],
];

const MARKER_RES = [/^\s*\/\/\s*@d2:(if|end)\b\s*(.*?)\s*$/, /^\s*<!--\s*@d2:(if|end)\b\s*(.*?)\s*-->\s*$/];

function parseArgs(argv) {
  const o = { templates: DEFAULT_TEMPLATES, cwd: process.cwd(), adr: 'docs/adr', profiles: PROFILES_DIR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--templates') o.templates = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--adr') o.adr = next();
    else if (a === '--profiles') o.profiles = path.resolve(next());
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

/** 条件の最小の項 (http / db:pglite / steps:javascript など) が合うか。知らない項は誤り (ひな形の書き間違いを見逃さない) */
function atomHolds(atom, t) {
  const [key, value] = atom.split(':');
  if (value === undefined) {
    if (!DRIVERS[key]) throw new Error(`ひな形の条件に知らないドライバ: ${atom}`);
    return t.drivers.includes(key);
  }
  if (key === 'db' && DB_MODES[value]) return t.db === value;
  if (key === 'steps' && STEP_LANGS[value]) return t.steps === value;
  throw new Error(`ひな形の条件に知らない項: ${atom}`);
}

/** 条件が合うか。`|` は「または」、`&` は「かつ」(& が先に結び付く)、`!` は否定。空は常に合う */
function holds(expr, t) {
  if (!expr || !expr.trim()) return true;
  return expr.split('|').some((term) => term.split('&').every((raw) => {
    const atom = raw.trim();
    return atom.startsWith('!') ? !atomHolds(atom.slice(1), t) : atomHolds(atom, t);
  }));
}

/** ひな形の `@d2:if <条件>` 〜 `@d2:end` を、方式 t に合わせて残すか落とす (入れ子にできる)。目印の行は出力しない */
function renderTemplate(text, t, name = '') {
  const out = [];
  const stack = [];
  for (const line of text.split('\n')) {
    const m = MARKER_RES.map((re) => re.exec(line)).find(Boolean);
    if (!m) { if (stack.every(Boolean)) out.push(line); continue; }
    if (m[1] === 'if') stack.push(holds(m[2], t));
    else if (!stack.length) throw new Error(`ひな形 ${name}: 対応する @d2:if の無い @d2:end`);
    else stack.pop();
  }
  if (stack.length) throw new Error(`ひな形 ${name}: 閉じていない @d2:if`);
  return out.join('\n');
}

/** ひな形のファイル 1 つを置く (既存は skip)。目印のあるファイルは条件に合わせて作り、無いファイルはそのまま写す */
function placeFile(src, dst, rel, t, created, skipped) {
  if (fs.existsSync(dst)) { skipped.push(rel); return; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const buf = fs.readFileSync(src);
  if (buf.includes('@d2:')) fs.writeFileSync(dst, renderTemplate(buf.toString('utf8'), t, rel));
  else fs.copyFileSync(src, dst);
  created.push(rel);
}

/** src ツリーを dst へ複製 (既存は skip)。相対パスを created/skipped に記録する。tplRel はひな形のフォルダからの相対パス (FILE_RULES と照らす) */
function placeTree(srcDir, dstDir, reportBase, tplRel, t, created, skipped) {
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    // 末尾の .tpl は外す (目印を挟むと、そのままでは構文が通らない JavaScript のひな形に付ける)
    const name = entry.isDirectory() ? entry.name : entry.name.replace(/\.tpl$/, '');
    const dst = path.join(dstDir, name);
    const rel = path.posix.join(reportBase, name);
    const tpl = path.posix.join(tplRel, entry.name);
    if (entry.isDirectory()) placeTree(src, dst, rel, tpl, t, created, skipped);
    else if (FILE_RULES.every(([re, when]) => !re.test(tpl) || holds(when, t))) placeFile(src, dst, rel, t, created, skipped);
  }
}

/** フォルダをそのまま写す (既存は skip) */
function copyTree(srcDir, dstDir, reportBase, created, skipped) {
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    const rel = path.posix.join(reportBase, entry.name);
    if (entry.isDirectory()) copyTree(src, dst, rel, created, skipped);
    else if (fs.existsSync(dst)) skipped.push(rel);
    else { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); created.push(rel); }
  }
}

/**
 * 外付けの計装を対象リポへ写す。組の trace が {mode: external} のティアがあるときだけ。
 * 組に trace/ のフォルダがまだ無くても、環境変数の定義 (trace.json) は書く。定義は足すだけで、既にある組は変えない。
 */
function placeTrace(o, tiers, created, skipped) {
  const profiles = loadProfiles(o.profiles);
  const external = {};
  for (const tier of tiers) {
    const p = profileOf(tier, profiles);
    if (p && p.trace && p.trace.mode === 'external') external[p.name] = p;
  }
  const names = Object.keys(external).sort();
  if (!names.length) return;
  const manifestRel = `${TRACE_PROFILES_DIR}/trace.json`;
  const manifestPath = path.resolve(o.cwd, manifestRel);
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
  let added = false;
  for (const name of names) {
    const src = path.join(o.profiles, name, 'trace');
    if (fs.existsSync(src)) copyTree(src, path.resolve(o.cwd, TRACE_PROFILES_DIR, name, 'trace'), `${TRACE_PROFILES_DIR}/${name}/trace`, created, skipped);
    if (manifest[name]) continue;
    manifest[name] = { aliases: external[name].aliases || [], dir: `${TRACE_PROFILES_DIR}/${name}`, env: external[name].trace.env || {} };
    added = true;
  }
  if (!added) { skipped.push(manifestRel); return; }
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  created.push(manifestRel);
}

function run(o) {
  const created = [], skipped = [];
  const adrs = loadAdrs(path.resolve(o.cwd, o.adr || 'docs/adr'));
  const { tiers, datastore_owner } = collectTiers(adrs);
  const caps = collectCapabilities(adrs);
  const declared = collectTesting(adrs);
  // 契約は見ない (contracts: null)。DB の契約があるものとして決め、実行時に移行ファイルのフォルダが無ければ DB を起こさない
  const ctx = { tiers, datastore_owner, browser: caps.browser === undefined ? undefined : Boolean(caps.browser), contracts: null };
  const errors = validateTesting(declared || undefined, ctx);
  if (errors.length) return { code: 1, created, skipped, errors };
  const testing = resolveTesting(declared, ctx);
  for (const set of SETS) {
    if (!holds(set.when, testing)) continue;
    const src = path.join(o.templates, set.from);
    if (!fs.existsSync(src)) continue;
    if (fs.statSync(src).isDirectory()) placeTree(src, path.resolve(o.cwd, set.to), set.to, set.from, testing, created, skipped);
    else placeFile(src, path.resolve(o.cwd, set.to), set.to, testing, created, skipped);
  }
  placeTrace(o, tiers, created, skipped);
  return { code: 0, created, skipped, testing, errors: [] };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  if (r.code !== 0) {
    for (const e of r.errors) console.error(`ERROR ${e}`);
    return r.code;
  }
  console.log(`genTestSupport: steps=${r.testing.steps} drivers=${r.testing.drivers.join(',')} db=${r.testing.db}`);
  console.log(`genTestSupport: created ${r.created.length}, skipped ${r.skipped.length}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, run, renderTemplate, holds, SETS, FILE_RULES };
