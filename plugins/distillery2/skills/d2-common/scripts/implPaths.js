#!/usr/bin/env node
'use strict';
/**
 * implPaths.js — 実装のフォルダ (ティアのフォルダ・packages・contracts・features) を実行設定から引いて、git の操作に使う (0.5.0)
 *
 * ティアのフォルダは決定の記録が決める (`apps/<tier>/` とは限らない。リポ直下の `facade/` でもよい) ので、
 * 手順書は `git add -- apps packages ...` のようにパスを直書きせず、このスクリプトを通す。
 * コマンドの置換 (`$(...)`) を使わずに済むよう、git の操作までここで行う。
 *
 *   node implPaths.js list    [--cwd <repo>]                 実装のフォルダを 1 行 1 パスで出す (在るものだけ)
 *   node implPaths.js add     --slug <slug> [--cwd <repo>]    実装のフォルダと docs と機能の実行状態 (.distillery/runs/<slug>) を git add -A する
 *   node implPaths.js add-upstream [--cwd <repo>]             上流の段の成果物 (docs・.distillery・依存の向きの検査の生成物) を git add -A する
 *                                                           (依存の検査の生成物は道具で変わるので、在るものだけを入れる)
 *   node implPaths.js changed --since <ref> [--cwd <repo>]    <ref>..HEAD で変わった実装のファイルを 1 行 1 パスで出す
 *                                                           (依存の一覧 package.json / package-lock.json だけの変更は数えない)
 * 終了コード: 0 = できた (changed は 0 件でも 0) / 2 = 引数・読み込みの誤り / 1 = git が失敗
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadTiers, tierTopDirs } = require('./lib/tierPaths');
const { loadScenarios, scenarioTopDirs } = require('./lib/scenarios');

/** 実装のフォルダ (リポ直下の名前)。ティアのフォルダの先頭 + packages + contracts + シナリオと step 定義の置き場の先頭 (実行設定の testing.scenarios。既定は features) */
function implDirs(root) {
  return [...new Set([...tierTopDirs(loadTiers(root)), 'packages', 'contracts', ...scenarioTopDirs(loadScenarios(root))])];
}
const existing = (root, dirs) => dirs.filter((d) => fs.existsSync(path.join(root, d)));
/** 上流の段 (決定・基盤) の commit に入れるパス。依存の向きの検査の生成物は、選んだ道具のものだけが在る */
const UPSTREAM_PATHS = ['docs', '.distillery', '.dependency-cruiser.cjs', 'scripts/arch-text-check.mjs'];

function parseArgs(argv) {
  const o = { cmd: argv[0], cwd: process.cwd(), slug: null, since: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--slug') o.slug = next();
    else if (a === '--since') o.since = next();
    else throw new Error(`不明な引数: ${a}`);
  }
  return o;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const dirs = existing(o.cwd, implDirs(o.cwd));
  try {
    if (o.cmd === 'list') { for (const d of dirs) console.log(d); return 0; }
    if (o.cmd === 'add') {
      if (!/^[a-z][a-z0-9-]*$/.test(String(o.slug || ''))) { console.error('--slug <slug> が要る'); return 2; }
      const paths = existing(o.cwd, [...dirs, 'docs', `.distillery/runs/${o.slug}`]);
      if (paths.length) execFileSync('git', ['add', '-A', '--', ...paths], { cwd: o.cwd, stdio: ['ignore', 'inherit', 'inherit'] });
      for (const p of paths) console.log(p);
      return 0;
    }
    if (o.cmd === 'add-upstream') {
      const paths = existing(o.cwd, UPSTREAM_PATHS);
      if (paths.length) execFileSync('git', ['add', '-A', '--', ...paths], { cwd: o.cwd, stdio: ['ignore', 'inherit', 'inherit'] });
      for (const p of paths) console.log(p);
      return 0;
    }
    if (o.cmd === 'changed') {
      if (!/^[0-9a-f]{7,64}$/.test(String(o.since || ''))) { console.error('--since <commit の ID> が要る'); return 2; }
      if (!dirs.length) return 0;
      const out = execFileSync('git', ['-c', 'core.quotepath=off', 'diff', '--name-only', `${o.since}..HEAD`, '--', ...dirs, ':!**/package.json', ':!**/package-lock.json'], { cwd: o.cwd, encoding: 'utf8' });
      process.stdout.write(out);
      return 0;
    }
  } catch (e) {
    console.error(e.message);
    return 1;
  }
  console.error('Usage: implPaths.js list | add --slug <slug> | add-upstream | changed --since <commit> [--cwd <repo>]');
  return 2;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { implDirs, UPSTREAM_PATHS, main };
