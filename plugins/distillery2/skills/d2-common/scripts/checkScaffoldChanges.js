#!/usr/bin/env node
'use strict';
/**
 * checkScaffoldChanges.js — 足場の段 (scaffold) が、既にあるファイルのうち変えてよいもの以外を変えていないかを確かめる (0.5.0)
 *
 * 足場の段が書いてよいのは、単体テスト・step 定義・新しく置く入口のスタブである。既にある実装のファイルは変えない・消さない。
 * 0.4.0 までは進行役が「`*.test.ts` 以外の `apps/**\/src/**` が変わっていないこと」を目で確かめていたが、
 * 単体テストのファイル名とティアのフォルダは言語と決定の記録で変わるので、判定をここに置く。
 *
 *   node checkScaffoldChanges.js [--cwd <repo>] [--files-from <一覧のファイル | ->]
 *   node checkScaffoldChanges.js --globs [--cwd <repo>]     ティアごとのフォルダと、単体テスト・契約テストの glob を 1 行ずつ出し、最後に移行ファイルの glob を 1 行出す
 *                                                          (`<ティアの id>: <tier-dir> = <フォルダ>、<unit-tests> = <glob>, <glob>、<contract-tests> = <glob>` と
 *                                                          `<migrations> = <glob>`。派遣文の置き換えの値に使う)
 *   node checkScaffoldChanges.js --migrations --base <rev> [--cwd <repo>]
 *                                                          移行ファイルを「足すだけ」にしているかを確かめる (機能ごとの段の条件。0.5.0):
 *                                                          <rev> (機能の作業ブランチの土台。main の commit) にあった移行ファイルが、変わっても消えてもいないこと。
 *                                                          移行ファイルの glob は実行設定の test_db.migrations (機械チェックの ADR の checks.test_db.migrations)。
 *                                                          無ければ確かめるものが無いので通る
 *   node checkScaffoldChanges.js --ui --base <rev> [--cwd <repo>]
 *                                                          共通の画面部品を「足すだけ」にしているかを確かめる (機能ごとの段の条件。0.5.0):
 *                                                          <rev> (機能の作業ブランチの土台) にあった、共通の画面部品の置き場 (取り込み先。d2-foundation の importUi.js が決める) の下のファイルが、
 *                                                          変わっても消えてもいないこと (取り込んだ部品・取り込みの一覧・入口・package.json を含む。symlink への付け替えも変更に数える)。
 *                                                          新しいファイルは足してよいが、symlink は足せない (--migrations も同じ)。
 *                                                          置き場が無ければ確かめるものが無いので通る
 *
 * - 変更ファイルの一覧 (変更・削除された既存のファイル。1 行 1 パス、リポのルートからの相対) を受ける。
 *   --files-from が無ければ、`git diff --no-renames --name-only --diff-filter=a HEAD` (commit 前の変更・削除・種類の変更 (通常のファイル → symlink など)。新しいファイルは入らない。名前の付け替えは、元のファイルの削除として数える) を自分で取る。
 * - ティアのフォルダ (実行設定の tiers[].dir) の下のファイルだけを見る。ティアの外 (シナリオ・step 定義・実行の記録) は、派遣の write-set の検査が見る。
 * - 変えてよいファイル:
 *     単体テスト       ティアの単体テストの glob に当たるファイル。glob は実行設定の tiers[].unit_tests
 *                      (機械チェックの ADR の checks.tiers.<id>.test の files)。単体テストを回すティアに無ければ、誤りにして止める
 *                      (言語ごとの既定の glob は持たない)
 *     step 定義        シナリオの置き場 (実行設定の testing.scenarios) の step 定義と support のフォルダの下
 *     契約テスト       担当が書くファイル。glob は実行設定の tiers[].contract_tests (機械チェックの ADR の checks.tiers.<id>.contract の files)。
 *                      契約テストを回すティアに無ければ、誤りにして止める
 *   移行ファイルは変えてよいファイルに入らない (足すだけで、既にあるものは書き換えない。0.4.0 までは生成物として作り直しを認めていた)。
 * - それ以外が 1 つでもあれば、そのファイルを 1 行 1 パスで標準出力に出して exit 1。
 *
 * 終了コード: 0 = 変えてよいファイルだけ / 1 = それ以外が変わっている / 2 = 引数・設定の誤り (実行設定にティアが無い、テストの glob が決まらないティアがある、など)
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseYaml } = require('./lib/yaml');
const { tiersOf, tierOfPath, relToTier } = require('./lib/tierPaths');
const { scenariosOf, globToRe, isStepPath } = require('./lib/scenarios');

const norm = (p) => String(p).trim().split(path.sep).join('/').replace(/^\.\//, '');

function parseArgs(argv) {
  const o = { cwd: process.cwd(), filesFrom: null, config: '.distillery/config.yaml', globs: false, migrations: false, ui: false, base: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--files-from') o.filesFrom = next();
    else if (a === '--config') o.config = next();
    else if (a === '--globs') o.globs = true;
    else if (a === '--migrations') o.migrations = true;
    else if (a === '--ui') o.ui = true;
    else if (a === '--base') o.base = next();
    else throw new Error(`不明な引数: ${a}`);
  }
  return o;
}

/** 実行設定を読む (無ければ null。読めなければ例外) */
function loadConfig(root, rel) {
  const p = path.resolve(root, rel);
  if (!fs.existsSync(p)) return null;
  return parseYaml(fs.readFileSync(p, 'utf8')) || null;
}

/** 実行設定のティア (id があるものだけ) */
const configTiers = (config) => ((config && config.tiers) || []).filter((t) => t && t.id);

/**
 * ティアごとのテストのファイルの glob ({ティア id: [glob]})。設定の tiers[].<key> だけを見る (言語ごとの既定は持たない)。
 * missing は、そのテストのコマンド (commands.<command>) があるのに glob が無いティア
 */
function testGlobs(config, key, command) {
  const globs = {};
  const missing = [];
  for (const t of configTiers(config)) {
    const declared = Array.isArray(t[key]) && t[key].length ? t[key].map(norm) : null;
    globs[t.id] = declared || [];
    if (!declared && t.commands && t.commands[command]) missing.push(t.id);
  }
  return { globs, missing };
}

/** ティアごとの単体テストの glob ({globs: {ティア id: [glob]}, missing: [ティア id]})。設定の tiers[].unit_tests */
function unitTestGlobs(config) { return testGlobs(config, 'unit_tests', 'unit'); }

/** ティアごとの契約テストの glob ({globs, missing})。設定の tiers[].contract_tests */
function contractTestGlobs(config) { return testGlobs(config, 'contract_tests', 'contract'); }

/** 設定の誤り (検査を始められない理由)。無ければ空。誤りの文には、どの欄に何を書けばよいかを入れる */
function configErrors(config) {
  if (!configTiers(config).length) return ['実行設定 (.distillery/config.yaml) にティアが無い (基盤の段で genConfig.js が、ティア構成の ADR の tiers から作る)'];
  const errors = [];
  const unit = unitTestGlobs(config).missing;
  if (unit.length) errors.push(`単体テストのファイルの glob が決まっていないティア: ${unit.join(', ')} (機械チェックの ADR の checks.tiers.<id>.test に files: ["<ティアのフォルダからの glob>"] を書き、実行設定を作り直す)`);
  const contract = contractTestGlobs(config).missing;
  if (contract.length) errors.push(`契約テストのファイルの glob が決まっていないティア: ${contract.join(', ')} (機械チェックの ADR の checks.tiers.<id>.contract に files: ["<ティアのフォルダからの glob>"] を書き、実行設定を作り直す)`);
  return errors;
}

/**
 * 変えてよいファイル以外を返す。
 * @param {string[]} changed 変更・削除された既存のファイル (リポ相対)
 * @param {object|null} config 実行設定 (.distillery/config.yaml を読んだもの)
 * @returns {{violations: string[], checked: number, errors: string[]}} checked はティアのフォルダの下にあったファイルの数。
 *   errors は設定の誤り (あれば検査をせず、violations は空)
 */
function check(changed, config) {
  const errors = configErrors(config);
  if (errors.length) return { violations: [], checked: 0, errors };
  const tiers = tiersOf(config || {});
  const layout = scenariosOf(config);
  const toRes = (globs) => Object.fromEntries(Object.entries(globs).map(([id, list]) => [id, list.map(globToRe)]));
  const res = toRes(unitTestGlobs(config).globs);
  const contractRes = toRes(contractTestGlobs(config).globs);
  const violations = [];
  let checked = 0;
  for (const raw of changed) {
    const p = norm(raw);
    if (!p) continue;
    const tier = tierOfPath(p, tiers);
    if (!tier) continue; // ティアの外は write-set の検査が見る
    checked += 1;
    const rel = relToTier(p, tiers);
    if ((res[tier] || []).some((re) => re.test(rel))) continue;
    if (isStepPath(layout, p)) continue;
    if ((contractRes[tier] || []).some((re) => re.test(rel))) continue;
    violations.push(p);
  }
  return { violations: [...new Set(violations)].sort(), checked, errors: [] };
}

/** 移行ファイルの glob (リポのルートからの相対。実行設定の test_db.migrations)。無ければ空 */
function migrationGlobs(config) {
  const list = config && config.test_db && Array.isArray(config.test_db.migrations) ? config.test_db.migrations : [];
  return list.map(norm).filter(Boolean);
}

/**
 * 既にある移行ファイルのうち、変えた・消したもの (名前の付け替えは、元のファイルの削除として数える)。
 * changed は、土台の commit にあったファイルのうち変更・削除されたもの (リポ相対)
 */
function checkMigrations(changed, config) {
  const res = migrationGlobs(config).map(globToRe);
  const violations = [...new Set(changed.map(norm).filter((p) => p && res.some((re) => re.test(p))))].sort();
  return { violations, globs: migrationGlobs(config) };
}

/** 共通の画面部品の置き場 (リポのルートから)。取り込みのスクリプトが決めている置き場をそのまま引く */
function uiDir() { return norm(require('../../d2-foundation/scripts/importUi').UI_DIR).replace(/\/+$/, ''); }

/** 共通の画面部品の置き場の下で、変えた・消した既存のファイル。changed は、土台の commit にあったファイルのうち変更・削除されたもの (リポ相対) */
function checkUi(changed, dir = uiDir()) {
  const violations = [...new Set(changed.map(norm).filter((p) => p && p.startsWith(`${dir}/`)))].sort();
  return { violations, dir };
}

// 既にあるファイルへの変更は、追加 (A) 以外をすべて数える: 中身の変更 (M)・削除 (D) に加えて、種類の変更 (T。通常のファイル → symlink など) も入る。
// M と D だけを数えると、既にあるファイルを symlink に替えても通る
const NOT_ADDED = '--diff-filter=a';

/**
 * 土台の commit から足されたファイル (commit 済み・未 commit・無視されていない未追跡) のうち、symlink のもの。prefix (リポ相対のフォルダ) があれば、その下だけ。
 * 足すだけが許される置き場 (画面部品・移行ファイル) に symlink を足すと、置き場の外のファイルを指せる
 */
function addedSymlinks(cwd, base, prefix = null) {
  const spec = prefix ? ['--', prefix] : ['--'];
  const added = execFileSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-renames', '--name-only', '--diff-filter=A', String(base).trim(), ...spec], { cwd, encoding: 'utf8' });
  const untracked = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '--others', '--exclude-standard', ...spec], { cwd, encoding: 'utf8' });
  const names = [...new Set(`${added}\n${untracked}`.split('\n').map((l) => l.trim()).filter(Boolean))];
  return names.filter((p) => { try { return fs.lstatSync(path.join(cwd, p)).isSymbolicLink(); } catch { return false; } }).map(norm).sort();
}

/** 土台の commit から、変更・削除・種類の変更があった既存のファイル (commit 済みの変更と、作業ツリーの変更の両方) */
function changedSince(cwd, base) {
  const out = execFileSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-renames', '--name-only', NOT_ADDED, String(base).trim(), '--'], { cwd, encoding: 'utf8' });
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** 変更・削除された既存のファイルを git から取る (commit 前の変更。新しいファイルは入らない) */
function changedFromGit(cwd) {
  const out = execFileSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-renames', '--name-only', NOT_ADDED, 'HEAD'], { cwd, encoding: 'utf8' });
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** ティアごとのフォルダと単体テスト・契約テストの glob、移行ファイルの glob を出す (派遣文の <tier-dir>・<unit-tests>・<contract-tests>・<migrations> の値) */
function printGlobs(config) {
  const tiers = tiersOf(config || {});
  if (!tiers) { console.error('checkScaffoldChanges: 実行設定 (.distillery/config.yaml) にティアが無い'); return 2; }
  const { globs } = unitTestGlobs(config);
  const contract = contractTestGlobs(config).globs;
  for (const t of tiers) console.log(`${t.id}: <tier-dir> = ${t.dir}、<unit-tests> = ${globs[t.id].length ? globs[t.id].join(', ') : '(単体テストなし)'}、<contract-tests> = ${(contract[t.id] || []).length ? contract[t.id].join(', ') : '(契約テストなし)'}`);
  const migrations = migrationGlobs(config);
  console.log(`<migrations> = ${migrations.length ? migrations.join(', ') : '(移行ファイルなし)'}`);
  const errors = configErrors(config);
  for (const e of errors) console.error(`checkScaffoldChanges: ${e}`);
  return errors.length ? 2 : 0;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); console.error('Usage: checkScaffoldChanges.js [--cwd <repo>] [--files-from <一覧のファイル | ->] | --globs [--cwd <repo>] | --migrations --base <rev> [--cwd <repo>] | --ui --base <rev> [--cwd <repo>]'); return 2; }
  let config, changed;
  try {
    config = loadConfig(o.cwd, o.config);
    if (o.globs) return printGlobs(config);
    if (o.migrations) {
      if (!o.base && !o.filesFrom) { console.error('checkScaffoldChanges: --migrations には --base <土台の commit> が要る'); return 2; }
      const list = o.filesFrom
        ? (o.filesFrom === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(o.cwd, o.filesFrom), 'utf8')).split('\n').map((l) => l.trim()).filter(Boolean)
        : changedSince(o.cwd, o.base);
      const m = checkMigrations(list, config);
      // 足した移行ファイルが symlink なら違反 (--base のときだけ確かめられる)
      if (o.base && !o.filesFrom && m.globs.length) {
        const res = m.globs.map(globToRe);
        const links = addedSymlinks(o.cwd, o.base).filter((p) => res.some((re) => re.test(p)));
        if (links.length) {
          m.violations = [...new Set([...m.violations, ...links])].sort();
          console.error(`checkScaffoldChanges: 足した移行ファイルに symlink がある: ${links.join(', ')} (通常のファイルで足す)`);
        }
      }
      if (m.violations.length) {
        for (const v of m.violations) console.log(v);
        console.error(`checkScaffoldChanges: 既にある移行ファイルが ${m.violations.length} 件、変わったか消えている。移行は足すだけにする (表を変えるときは、次の移行ファイルを足す)`);
        return 1;
      }
      console.log(m.globs.length ? `ok: 既にある移行ファイル (${m.globs.join(', ')}) は変わっていない` : 'ok: 移行ファイルの glob が実行設定に無い (テスト用の DB を使わない構成)');
      return 0;
    }
    if (o.ui) {
      if (!o.base && !o.filesFrom) { console.error('checkScaffoldChanges: --ui には --base <土台の commit> が要る'); return 2; }
      const dir = uiDir();
      // 置き場が無いのは、画面部品を持たない構成か、機能が置き場ごと消したかのどちらか。土台の commit に置き場のファイルが無いときだけ、確かめるものが無い
      if (!o.filesFrom && !fs.existsSync(path.join(o.cwd, dir))) {
        const had = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', String(o.base).trim(), '--', dir], { cwd: o.cwd, encoding: 'utf8' }).trim();
        if (!had) { console.log(`ok: 共通の画面部品の置き場が無い (${dir}。画面部品を持たない構成)`); return 0; }
      }
      const list = o.filesFrom
        ? (o.filesFrom === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(o.cwd, o.filesFrom), 'utf8')).split('\n').map((l) => l.trim()).filter(Boolean)
        : changedSince(o.cwd, o.base);
      const u = checkUi(list, dir);
      // 足したファイルが symlink なら違反 (置き場の外のファイルを指せる)
      const links = o.filesFrom ? [] : addedSymlinks(o.cwd, o.base, dir);
      if (links.length) {
        u.violations = [...new Set([...u.violations, ...links])].sort();
        console.error(`checkScaffoldChanges: 共通の画面部品の置き場に足したファイルに symlink がある: ${links.join(', ')} (通常のファイルで足す)`);
      }
      if (u.violations.length) {
        for (const v of u.violations) console.log(v);
        console.error(`checkScaffoldChanges: 共通の画面部品の置き場の既にあるファイルが ${u.violations.length} 件、変わったか消えている。機能の中では、新しいファイルを足すだけにする (既にある部品のふるまい・見た目・引数を変える必要があるなら、元に戻して、基盤への課題にする)`);
        return 1;
      }
      console.log(`ok: 共通の画面部品の置き場 (${dir}) の既にあるファイルは変わっていない`);
      return 0;
    }
    if (o.filesFrom) {
      const text = o.filesFrom === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(o.cwd, o.filesFrom), 'utf8');
      changed = text.split('\n').map((l) => l.trim()).filter(Boolean);
    } else changed = changedFromGit(o.cwd);
  } catch (e) { console.error(`checkScaffoldChanges: ${e.message}`); return 2; }
  const r = check(changed, config);
  if (r.errors.length) {
    for (const e of r.errors) console.error(`checkScaffoldChanges: ${e}`);
    return 2;
  }
  if (r.violations.length) {
    for (const v of r.violations) console.log(v);
    console.error(`checkScaffoldChanges: 足場の段で変えてよいファイル (単体テスト・step 定義・契約テスト) 以外が ${r.violations.length} 件変わっている。足場の段は既にある実装を変えない・消さない`);
    return 1;
  }
  console.log(`ok: 変更・削除された既存のファイル ${changed.length} 件 (ティアのフォルダの下 ${r.checked} 件) は、どれも足場の段で変えてよいファイル`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, unitTestGlobs, contractTestGlobs, configErrors, migrationGlobs, check, checkMigrations, checkUi, main };
