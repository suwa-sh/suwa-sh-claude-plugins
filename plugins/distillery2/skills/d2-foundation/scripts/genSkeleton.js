#!/usr/bin/env node
'use strict';
/**
 * genSkeleton.js (F5) — リポの骨格を、ティアの言語ごとの組 (d2-common/profiles/<名前>/) に従って作る (既存ファイルは上書きしない)
 *
 *   node genSkeleton.js --adr docs/adr [--cwd <repo>] [--migrate]
 *
 * ティアごと (フォルダはティア構成の ADR の dir そのまま。無ければ apps/<id>):
 *   組の profile.json の skeleton.tier (作るフォルダ・置くひな形) と、組のモジュール (skeleton.module) が作るファイル。
 *   組が無い言語のティアは、フォルダだけ作る。
 * リポ直下:
 *   features/、package.json (シナリオの道具 cucumber-js と一括チェックのスクリプト。どの構成でも作る)、.gitignore。
 *   package.json の devDependencies には、テストの方式 (テスト方針の ADR の testing。d2-common/scripts/lib/testing.js) で決まる依存も入れる (TESTING_PACKAGES)。
 *   ほかは、使っている組が足す (組の skeleton.repo とモジュール。例: TypeScript の組の workspaces・tsconfig.base.json・biome.json)。
 *
 * 既存ファイルは決して上書きしない (skip として報告)。ディレクトリは作る。
 * --migrate: 前の版が作ったファイルを今の形へ移す (.gitignore の管理ブロックと、組のモジュールの移行)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { loadAdrs, collectTiers, collectUi, collectCapabilities, collectTesting } = require('./adr');
const { resolveTesting } = require('../../d2-common/scripts/lib/testing');
const { profileOf, tierDir, groupByProfile, profilePath, profileModule } = require('../../d2-common/scripts/lib/profiles');

function parseArgs(argv) {
  const o = { adr: 'docs/adr', cwd: process.cwd(), migrate: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--adr') o.adr = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--migrate') o.migrate = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

function ensureDir(cwd, rel, created) { const p = path.resolve(cwd, rel); if (!fs.existsSync(p)) { fs.mkdirSync(p, { recursive: true }); created.push(rel + '/'); } }

function writeIfAbsent(cwd, rel, content, created, skipped) {
  const p = path.resolve(cwd, rel);
  if (fs.existsSync(p)) { skipped.push(rel); return; }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  created.push(rel);
}

/**
 * テストの方式で決まる依存 (ルートの package.json の devDependencies)。方式の種類を足したら、ここに 1 行足す。
 * 言語の組が決める依存 (TypeScript の組の vitest など) は、組のモジュールが足す
 */
const TESTING_PACKAGES = {
  steps: {
    typescript: { tsx: '^4.20.0', typescript: '^5.9.0', '@types/node': '^26.0.0' }, // step を変換なしで読むローダと型
    javascript: {},
  },
  drivers: {
    http: { supertest: '^7.3.0', '@types/supertest': '^7.2.1' },
    command: {},
    browser: {}, // ブラウザのドライバのひな形は、playwright の導入を実装に任せている
  },
  db: {
    pglite: { '@electric-sql/pglite': '^0.5.8' },
    'postgres-temp': {}, // initdb / pg_ctl / psql を使う (npm の依存なし。CI への導入は genCi.js)
    none: {},
  },
};

/** テストの方式 {steps, drivers, db} から、入れる依存 ({名前: 版}) */
function testingPackages(testing) {
  if (!testing) return {};
  return {
    ...(TESTING_PACKAGES.steps[testing.steps] || {}),
    ...Object.assign({}, ...(testing.drivers || []).map((d) => TESTING_PACKAGES.drivers[d] || {})),
    ...(TESTING_PACKAGES.db[testing.db] || {}),
  };
}

/** ADR から決まるテストの方式 (genTestSupport.js と同じ決め方。契約は見ない) */
function testingOfAdrs(adrs) {
  const { tiers, datastore_owner } = collectTiers(adrs);
  const caps = collectCapabilities(adrs);
  return resolveTesting(collectTesting(adrs), { tiers, datastore_owner, browser: caps.browser === undefined ? undefined : Boolean(caps.browser), contracts: null });
}

/** この構成で作る生成物のうち、整形と lint の対象から外すもの (文字ベースの依存の検査器。作らない構成では空) */
function generatedScripts(adrs, tiers) {
  try {
    const { archPlan } = require('./genArchTests');
    const { collectChecks } = require('./checks');
    return archPlan(collectChecks(adrs), tiers).text ? [ARCH_TEXT_SCRIPT] : [];
  } catch { return []; } // 検査の決定が揃っていない ADR は validateAdr が誤りにする。ここでは除外を足さないだけ
}
const ARCH_TEXT_SCRIPT = 'scripts/arch-text-check.mjs';

/** ルートの package.json の土台 (どの構成でも要る分)。組のモジュールの rootPackage が、その組のティアがあるときだけ足す */
function baseRootPackage(testing = null) {
  return {
    name: 'workspace-root', private: true, version: '0.0.0',
    scripts: {
      bdd: 'cucumber-js',
      // 機械チェックの一括実行 (scripts/check.mjs は genCheck.js が生成)。prepare は clone した人の npm install でコミットのときの hook を入れる
      check: 'node scripts/check.mjs --mode ci',
      prepare: HOOKS_PATH_CMD,
    },
    devDependencies: { '@cucumber/cucumber': '^13.2.1', ...testingPackages(testing) },
  };
}

// .gitignore の distillery2 管理ブロック。除外は reports/ と traces/ のみ。attempt-*/ は成果物として
// commit するので除外しない (run-state.md と整合。旧版 0.1.0 は attempt-*/ を除外していた)。
// GITIGNORE_ANCHOR を含む行を管理ブロックの先頭とみなし、直後に続く `.distillery/runs/` 行までを
// migrate で置き換える (指摘 5)。
const GITIGNORE_ANCHOR = 'distillery2 実行状態';
const GITIGNORE_MANAGED = ['# distillery2 実行状態 (reports / traces / logs は生成物なので追跡しない)', '.distillery/runs/*/reports/', '.distillery/runs/*/traces/', '.distillery/logs/',
  // qlty はこれらを ~/.qlty/cache への symlink で作る。末尾スラッシュの形はディレクトリにしか一致せず symlink が commit に入る (0.3.0 の実地確認 3 起動目) ので付けない
  '# qlty の作業ディレクトリ (qlty init --dry-run は .qlty/.gitignore を書かない)', '.qlty/logs', '.qlty/out', '.qlty/results', '.qlty/plugin_cachedir', '.qlty/sources',
  // 上流で止めるときの一時の worktree は .distillery/worktrees/ に作る (0.1.26〜0.1.36 は還流の worktree も)。worktree には本体の node_modules を symlink する。
  // `node_modules/` (末尾スラッシュ) はディレクトリにしか一致せず symlink が未追跡に見えるので、スラッシュ無しも足す
  '# distillery2 の一時の worktree と、worktree に張る node_modules の symlink', '.distillery/worktrees/', 'node_modules'];
/** .gitignore。組が足す行 (skeleton.repo.gitignore。例: TypeScript の組の dist/) は node_modules/ の次に入れる */
const gitignore = (extra = []) => ['node_modules/', ...extra, '*.log', '', ...GITIGNORE_MANAGED, ''].join('\n');

// .qlty/qlty.toml は genQlty.js が生成する (qlty init の提案を土台に distillery2 の上乗せ)

// ---- 0.1.0 生成物の移行 (--migrate) ---------------------------------------

/** .gitignore の管理ブロックを最新へ書き換える (0.1.0 の attempt 除外行を除去)。変更したら記録する。 */
function migrateGitignore(cwd, changes) {
  const p = path.resolve(cwd, '.gitignore');
  if (!fs.existsSync(p)) return;
  const orig = fs.readFileSync(p, 'utf8');
  const lines = orig.split('\n');
  const start = lines.findIndex((l) => l.includes(GITIGNORE_ANCHOR));
  if (start < 0) return;
  let end = start + 1;
  // 管理ブロックの続き: .distillery/ と .qlty/ の行と、その区切りコメント (取りこぼすと毎回書き換わる)
  while (end < lines.length && (lines[end].startsWith('.distillery/') || lines[end].startsWith('.qlty/') || lines[end].startsWith('# qlty の作業ディレクトリ') || lines[end].startsWith('# 還流の worktree') || lines[end].startsWith('# distillery2 の一時の worktree') || lines[end] === 'node_modules')) end++;
  const next = [...lines.slice(0, start), ...GITIGNORE_MANAGED, ...lines.slice(end)].join('\n');
  if (next === orig) return;
  fs.writeFileSync(p, next);
  changes.push('.gitignore: 管理ブロックを更新 (attempt-*/ を追跡対象へ)');
}

/**
 * 既存の root package.json にも、機械チェックの一括実行 (check) と、clone した人の npm install で hook を入れる prepare を足す (0.3.0)。
 * 既存の prepare は残して、後ろに hook の設定を足す (同じものが既にあれば何もしない)
 */
const HOOKS_PATH_CMD = 'git config core.hooksPath .githooks || true';
function ensureRootCheckScripts(cwd, created) {
  const f = path.resolve(cwd, 'package.json');
  if (created.includes('package.json') || !fs.existsSync(f)) return;
  const pkg = JSON.parse(fs.readFileSync(f, 'utf8'));
  const scripts = pkg.scripts || {};
  let changed = false;
  if (!scripts.check) { scripts.check = 'node scripts/check.mjs --mode ci'; changed = true; }
  if (!scripts.prepare) { scripts.prepare = HOOKS_PATH_CMD; changed = true; }
  // 既存の prepare の後に置く (既存の処理が hooksPath を変えても、最後に .githooks に戻す)
  // 既存の prepare の後に置き、既存の処理の失敗は失敗のまま返す (成功したときだけ hook を .githooks にする)
  else if (!scripts.prepare.includes('core.hooksPath .githooks')) { scripts.prepare = `${scripts.prepare} && (${HOOKS_PATH_CMD})`; changed = true; }
  if (changed) { pkg.scripts = scripts; fs.writeFileSync(f, JSON.stringify(pkg, null, 2) + '\n'); created.push('package.json (scripts.check / scripts.prepare)'); }
}

/** ひな形の宣言 ({path, template, kinds?, not_kinds?}) がこのティアに当てはまるか */
function appliesTo(file, tier) {
  const kind = tier.kind || 'backend';
  if (Array.isArray(file.kinds) && !file.kinds.includes(kind)) return false;
  if (Array.isArray(file.not_kinds) && file.not_kinds.includes(kind)) return false;
  return true;
}

function run(o) {
  const cwd = o.cwd;
  const adrs = loadAdrs(path.resolve(cwd, o.adr));
  const { tiers } = collectTiers(adrs);
  const tierDirs = tiers.map((t) => tierDir(t).replace(/^apps\//, ''));
  const created = [], skipped = [];
  const io = {
    created, skipped,
    ensureDir: (rel) => ensureDir(cwd, rel, created),
    writeIfAbsent: (rel, content) => writeIfAbsent(cwd, rel, content, created, skipped),
  };
  const generated = generatedScripts(adrs, tiers);
  // 使っている組 (出てきた順) と、組のモジュール (宣言で書けない分)
  const groups = groupByProfile(tiers);
  const hooks = new Map();
  for (const g of groups) {
    const mod = g.profile && profileModule(g.profile);
    if (mod && mod.createSkeleton) hooks.set(g.name, mod.createSkeleton({ cwd, adrs, tiers: g.tiers, allTiers: tiers, tierDir, collectUi, generated, io }));
  }
  const used = groups.filter((g) => g.profile);
  const skeletonOf = (prof) => (prof && prof.skeleton) || {};

  for (const t of tiers) {
    const prof = profileOf(t);
    const dir = tierDir(t);
    const sk = skeletonOf(prof).tier || {};
    const dirs = sk.dirs || [];
    // 組が無い言語と、フォルダを決めていない組は、ティアのフォルダだけ作る
    if (!dirs.length) io.ensureDir(dir);
    for (const d of dirs) io.ensureDir(`${dir}/${d}`);
    const hook = prof && hooks.get(prof.name);
    if (hook && hook.tier) hook.tier(t);
    for (const f of sk.files || []) if (appliesTo(f, t)) io.writeIfAbsent(`${dir}/${f.path}`, fs.readFileSync(profilePath(prof.name, f.template), 'utf8'));
    // 空のフォルダは git に入らないので .gitkeep を置く
    if (sk.keep_empty) for (const d of dirs) if (!fs.readdirSync(path.resolve(cwd, dir, d)).length) io.writeIfAbsent(`${dir}/${d}/.gitkeep`, '');
  }
  for (const g of used) for (const d of (skeletonOf(g.profile).repo || {}).dirs || []) io.ensureDir(d);
  io.ensureDir('features');
  let rootPkg = baseRootPackage(testingOfAdrs(adrs));
  for (const g of used) { const h = hooks.get(g.name); if (h && h.rootPackage) rootPkg = h.rootPackage(rootPkg); }
  io.writeIfAbsent('package.json', JSON.stringify(rootPkg, null, 2) + '\n');
  ensureRootCheckScripts(cwd, created);
  for (const g of used) {
    for (const f of (skeletonOf(g.profile).repo || {}).files || []) io.writeIfAbsent(f.path, fs.readFileSync(profilePath(g.name, f.template), 'utf8'));
    const h = hooks.get(g.name);
    if (h && h.repo) h.repo();
  }
  io.writeIfAbsent('.gitignore', gitignore([...new Set(used.flatMap((g) => (skeletonOf(g.profile).repo || {}).gitignore || []))]));
  const migrated = [];
  if (o.migrate) migrateGitignore(cwd, migrated);
  for (const h of hooks.values()) {
    if (o.migrate && h.migrate) h.migrate(migrated);
    if (!o.migrate && h.check) h.check();
  }
  const result = { code: 0, created, skipped, tierDirs, migrated, profiles: groups.map((g) => g.name) };
  for (const h of hooks.values()) if (h.result) Object.assign(result, h.result());
  result.lines = [...hooks.values()].flatMap((h) => (h.lines ? h.lines(result) : []));
  return result;
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  console.log(`genSkeleton: created ${r.created.length}, skipped ${r.skipped.length}`);
  for (const l of r.lines) console.log(l);
  for (const s of r.skipped) console.log(`  skip (exists): ${s}`);
  if (o.migrate) {
    console.log(`migrate: ${r.migrated.length} change(s)`);
    for (const c of r.migrated) console.log(`  ${c}`);
  }
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, run, baseRootPackage, testingPackages, generatedScripts, TESTING_PACKAGES, ARCH_TEXT_SCRIPT };
