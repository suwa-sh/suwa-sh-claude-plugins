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
 *   node checkScaffoldChanges.js --globs [--cwd <repo>]     ティアごとのフォルダと単体テストの glob を 1 行ずつ出す
 *                                                          (`<ティアの id>: <tier-dir> = <フォルダ>、<unit-tests> = <glob>, <glob>`。派遣文の置き換えの値に使う)
 *   node checkScaffoldChanges.js --migrations --base <rev> [--cwd <repo>]
 *                                                          移行ファイルを「足すだけ」にしているかを確かめる (機能ごとの段の条件。0.5.0):
 *                                                          <rev> (機能の作業ブランチの土台。main の commit) にあった移行ファイルが、変わっても消えてもいないこと。
 *                                                          移行ファイルの glob は実行設定の test_db.migrations (機械チェックの ADR の checks.test_db.migrations)。
 *                                                          無ければ確かめるものが無いので通る
 *
 * - 変更ファイルの一覧 (変更・削除された既存のファイル。1 行 1 パス、リポのルートからの相対) を受ける。
 *   --files-from が無ければ、`git diff --no-renames --name-only --diff-filter=MD HEAD` (commit 前の変更と削除。新しいファイルは入らない。名前の付け替えは、元のファイルの削除として数える) を自分で取る。
 * - ティアのフォルダ (実行設定の tiers[].dir) の下のファイルだけを見る。ティアの外 (シナリオ・step 定義・実行の記録) は、派遣の write-set の検査が見る。
 * - 変えてよいファイル:
 *     単体テスト       ティアの単体テストの glob に当たるファイル。glob は実行設定の tiers[].unit_tests
 *                      (機械チェックの ADR の checks.tiers.<id>.test の files。0.5.0 から必ず出る)。
 *                      無ければティアの言語の組の tier.unit_tests (0.5.0 より前に作った実行設定のため)
 *     step 定義        シナリオの置き場 (実行設定の testing.scenarios) の step 定義と support のフォルダの下
 *     契約テスト       担当が書くファイル。glob は実行設定の tiers[].contract_tests (機械チェックの ADR の checks.tiers.<id>.contract の files)、
 *                      無ければ `test/contract/` の下 (0.4.0 までの決まった置き場)
 *   移行ファイルは変えてよいファイルに入らない (足すだけで、既にあるものは書き換えない。0.4.0 までは生成物として作り直しを認めていた)。
 * - それ以外が 1 つでもあれば、そのファイルを 1 行 1 パスで標準出力に出して exit 1。
 *
 * 終了コード: 0 = 変えてよいファイルだけ / 1 = それ以外が変わっている / 2 = 引数・設定の誤り (単体テストの glob が決まらないティアがある、など)
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseYaml } = require('./lib/yaml');
const { profileOf } = require('./lib/profiles');
const { tiersOf, tierOfPath, relToTier } = require('./lib/tierPaths');
const { scenariosOf, globToRe, isStepPath } = require('./lib/scenarios');

/** 実行設定に契約テストの glob が無いときの置き場 (ティアのフォルダからの相対。0.4.0 までの決まった置き場) */
const DEFAULT_CONTRACT_TESTS = ['test/contract/**'];

const norm = (p) => String(p).trim().split(path.sep).join('/').replace(/^\.\//, '');

function parseArgs(argv) {
  const o = { cwd: process.cwd(), filesFrom: null, config: '.distillery/config.yaml', globs: false, migrations: false, base: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--files-from') o.filesFrom = next();
    else if (a === '--config') o.config = next();
    else if (a === '--globs') o.globs = true;
    else if (a === '--migrations') o.migrations = true;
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

/**
 * ティアごとの単体テストの glob ({ティア id: [glob]})。設定の unit_tests → 組の tier.unit_tests。
 * 設定が無いとき (ティアが分からない) は、`apps/<名前>/` を TypeScript の組として扱う (0.4.0 までと同じ) ので、'*' に組の glob を入れる。
 * missing は、単体テストを回すのに glob が決まらないティア
 */
function unitTestGlobs(config) {
  const out = {};
  const missing = [];
  const tiers = ((config && config.tiers) || []).filter((t) => t && t.id);
  if (!tiers.length) {
    const prof = profileOf({});
    out['*'] = (prof && prof.tier && prof.tier.unit_tests) || [];
    return { globs: out, missing };
  }
  for (const t of tiers) {
    const declared = Array.isArray(t.unit_tests) && t.unit_tests.length ? t.unit_tests.map(norm) : null;
    const prof = profileOf(t);
    const fromProfile = prof && prof.tier && Array.isArray(prof.tier.unit_tests) ? prof.tier.unit_tests : null;
    out[t.id] = declared || fromProfile || [];
    // 単体テストのコマンドがあるのに glob が無い = 組が無い言語で、決定の記録に files を書いていない
    if (!declared && !fromProfile && t.commands && t.commands.unit) missing.push(t.id);
  }
  return { globs: out, missing };
}

/**
 * 変えてよいファイル以外を返す。
 * @param {string[]} changed 変更・削除された既存のファイル (リポ相対)
 * @param {object|null} config 実行設定 (.distillery/config.yaml を読んだもの)
 * @returns {{violations: string[], checked: number, missing: string[]}} checked はティアのフォルダの下にあったファイルの数
 */
function check(changed, config) {
  const tiers = tiersOf(config || {});
  const layout = scenariosOf(config);
  const { globs, missing } = unitTestGlobs(config);
  const res = Object.fromEntries(Object.entries(globs).map(([id, list]) => [id, list.map(globToRe)]));
  const contractRes = Object.fromEntries(Object.entries(contractTestGlobs(config)).map(([id, list]) => [id, list.map(globToRe)]));
  const violations = [];
  let checked = 0;
  for (const raw of changed) {
    const p = norm(raw);
    if (!p) continue;
    const tier = tierOfPath(p, tiers);
    if (!tier) continue; // ティアの外は write-set の検査が見る
    checked += 1;
    const rel = relToTier(p, tiers);
    const tests = res[tier] || res['*'] || [];
    if (tests.some((re) => re.test(rel))) continue;
    if (isStepPath(layout, p)) continue;
    if ((contractRes[tier] || contractRes['*'] || []).some((re) => re.test(rel))) continue;
    violations.push(p);
  }
  return { violations: [...new Set(violations)].sort(), checked, missing };
}

/** ティアごとの契約テストの glob ({ティア id: [glob]})。設定の contract_tests、無ければ決まった置き場。設定にティアが無いときは '*' */
function contractTestGlobs(config) {
  const tiers = ((config && config.tiers) || []).filter((t) => t && t.id);
  if (!tiers.length) return { '*': DEFAULT_CONTRACT_TESTS };
  return Object.fromEntries(tiers.map((t) => [t.id, Array.isArray(t.contract_tests) && t.contract_tests.length ? t.contract_tests.map(norm) : DEFAULT_CONTRACT_TESTS]));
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

/** 土台の commit から、変更・削除された既存のファイル (commit 済みの変更と、作業ツリーの変更の両方) */
function changedSince(cwd, base) {
  const out = execFileSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-renames', '--name-only', '--diff-filter=MD', String(base).trim(), '--'], { cwd, encoding: 'utf8' });
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** 変更・削除された既存のファイルを git から取る (commit 前の変更。新しいファイルは入らない) */
function changedFromGit(cwd) {
  const out = execFileSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-renames', '--name-only', '--diff-filter=MD', 'HEAD'], { cwd, encoding: 'utf8' });
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** ティアごとのフォルダと単体テストの glob を出す (派遣文の <tier-dir> と <unit-tests> の値) */
function printGlobs(config) {
  const tiers = tiersOf(config || {});
  if (!tiers) { console.error('checkScaffoldChanges: 実行設定 (.distillery/config.yaml) にティアが無い'); return 2; }
  const { globs, missing } = unitTestGlobs(config);
  for (const t of tiers) console.log(`${t.id}: <tier-dir> = ${t.dir}、<unit-tests> = ${globs[t.id].length ? globs[t.id].join(', ') : '(単体テストなし)'}`);
  if (missing.length) { console.error(`checkScaffoldChanges: 単体テストのファイルの glob が決まっていないティア: ${missing.join(', ')}`); return 2; }
  return 0;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); console.error('Usage: checkScaffoldChanges.js [--cwd <repo>] [--files-from <一覧のファイル | ->] | --globs [--cwd <repo>] | --migrations --base <rev> [--cwd <repo>]'); return 2; }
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
      if (m.violations.length) {
        for (const v of m.violations) console.log(v);
        console.error(`checkScaffoldChanges: 既にある移行ファイルが ${m.violations.length} 件、変わったか消えている。移行は足すだけにする (表を変えるときは、次の移行ファイルを足す)`);
        return 1;
      }
      console.log(m.globs.length ? `ok: 既にある移行ファイル (${m.globs.join(', ')}) は変わっていない` : 'ok: 移行ファイルの glob が実行設定に無い (テスト用の DB を使わない構成)');
      return 0;
    }
    if (o.filesFrom) {
      const text = o.filesFrom === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(o.cwd, o.filesFrom), 'utf8');
      changed = text.split('\n').map((l) => l.trim()).filter(Boolean);
    } else changed = changedFromGit(o.cwd);
  } catch (e) { console.error(`checkScaffoldChanges: ${e.message}`); return 2; }
  const r = check(changed, config);
  if (r.missing.length) {
    console.error(`checkScaffoldChanges: 単体テストのファイルの glob が決まっていないティア: ${r.missing.join(', ')} (同梱の組が無い言語は、機械チェックの ADR の checks.tiers.<id>.test に files: ["<ティアのフォルダからの glob>"] を書き、実行設定を作り直す)`);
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
module.exports = { parseArgs, unitTestGlobs, contractTestGlobs, migrationGlobs, check, checkMigrations, main };
