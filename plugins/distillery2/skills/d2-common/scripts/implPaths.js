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
 *   node implPaths.js add     --slug <slug> [--cwd <repo>]    実装のフォルダと docs と記憶 (.agents/memory) と機能の実行状態 (.distillery/runs/<slug>) を git add -A する
 *   node implPaths.js add-upstream [--cwd <repo>]             上流の段の成果物 (docs・.agents/memory・.distillery・依存の向きの検査の生成物) を git add -A する
 *                                                           (依存の検査の生成物は道具で変わるので、在るものだけを入れる)
 *   node implPaths.js changed --since <ref> [--cwd <repo>]    <ref>..HEAD で変わった実装のファイルを 1 行 1 パスで出す
 *                                                           (依存の一覧 package.json / package-lock.json だけの変更は数えない)
 *   node implPaths.js dirty [--cwd <repo>]                    作業ツリーの clean 判定。JSON 1 行 {clean, targets, ignored}
 *                                                           targets: 追跡済みの変更と、distillery2 が扱う場所 (docs・.distillery・実装のフォルダ) の下の未追跡。1 つでもあれば clean でない
 *                                                           ignored: それ以外の未追跡 (ハーネスの実行スクリプトなど。数えない。報告に載せるだけ)
 *                                                           手順書の「clean」「何も無い」は、どれもこの判定 (targets が空) を指す
 *   dirty --resume-pending                                  同じ feature の答え待ちからの再開。run の正規の未追跡記録を除く
 * 終了コード: 0 = できた (changed は 0 件でも 0。dirty は clean でなくても 0) / 2 = 引数・読み込みの誤り / 1 = git が失敗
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
/** 上流の段 (決定・基盤) の commit に入れるパス。依存の向きの検査の生成物は、dependency-cruiser を選んだときだけ在る */
// .agents/memory: 記憶に置いた前の段への指摘 (.agents/memory/upstream-notes/) と、記憶の入口
const UPSTREAM_PATHS = ['docs', '.agents/memory', '.distillery', '.dependency-cruiser.cjs'];

/** clean 判定で数える未追跡の置き場 (リポ直下の名前)。実装のフォルダと docs と .distillery */
function watchedDirs(root) { return [...new Set([...implDirs(root), 'docs', '.distillery', '.agents'])]; }
/** .distillery の下でも数えない置き場 (git 管理外の作業の置き場。基盤の前は .gitignore がまだ無いので、名前で外す) */
const UNWATCHED = ['.distillery/logs/', '.distillery/worktrees/'];

// run-state.md「確認ページの回答待ちで残る記録」。段によらず、正規の置き場と名前で判定する。
const RUN_RECORDS = [
  /^(?:events|decisions)\.jsonl$/,
  /^stages\/(?:scenario|contract|scaffold|tier|contract-gate|integrate|verify|review|asbuilt|deliver)\.done\.yaml$/,
  /^handoff\/[^/]+-\d{8}T\d{6}Z\.yaml$/,
  /^issues\/(?:consumed\/)?[^/]+\.md$/,
  /^learnings\/[^/]+\.md$/,
  /^attempt-[1-9]\d*\/(?:attempt\.json|(?:assumptions|findings)\.[^/]+\.yaml)$/,
  /^reports\/[^/]+\.(?:json|xml|tap)$/,
  /^invalidated\/\d{8}_\d{6}_(?:[^/]+\.(?:yaml|md)|reviews_[^/]+\/\d+\/[^/]+\.md)$/,
  /^resume\/[1-9]\d*\/[^/]+\.diff$/,
  /^reviews\/(?:scenario|contract|implementation(?:-[^/]+)?|asbuilt)\/\d+\/(?:prompt-round[1-9]\d*|round[1-9]\d*(?:\.(?:late|failed(?:-[1-9]\d*)?))?)\.md$/,
];

function pendingFeatureRecords(root) {
  const pending = require('./decisionLog').readPending(root);
  const feature = /^\.distillery\/runs\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(pending?.run);
  if (!feature) return () => false;
  const branch = `feature/${feature[1]}`;
  if (pending.branch !== branch || execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim() !== branch) return () => false;

  const prefix = `${pending.run}/`;
  return (file) => file.startsWith(prefix) && RUN_RECORDS.some((record) => record.test(file.slice(prefix.length)));
}

/**
 * 作業ツリーの clean 判定。追跡済みの変更は、どこにあっても数える。未追跡は、distillery2 が扱う場所の下だけを数える。
 * 「未追跡を含めて何も無い」と「直下の未追跡は数えない」が手順書の場所ごとに食い違っていたので、判定を 1 か所に置く
 */
function dirty(root, { resumePending = false } = {}) {
  const out = execFileSync('git', ['-c', 'core.quotepath=off', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });
  const parts = out.split('\0').filter(Boolean);
  const watched = watchedDirs(root);
  const isPendingRecord = resumePending ? pendingFeatureRecords(root) : () => false;
  const targets = [], ignored = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2), file = parts[i].slice(3);
    // 名前の変更とコピーは、次の区切りに元のパスが続く
    if (code[0] === 'R' || code[0] === 'C') i++;
    // 追跡済みの変更は、人の編集と進行役の書き込みを区別できないので数える。
    if (code === '??' && isPendingRecord(file)
      && fs.lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()) {
      ignored.push(file);
      continue;
    }
    if (code !== '??') { targets.push(file); continue; }
    const isWatched = watched.some((d) => file === d || file.startsWith(`${d}/`)) && !UNWATCHED.some((p) => file.startsWith(p));
    (isWatched ? targets : ignored).push(file);
  }
  return { clean: targets.length === 0, targets, ignored };
}

function parseArgs(argv) {
  const o = { cmd: argv[0], cwd: process.cwd(), slug: null, since: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--resume-pending' && o.cmd === 'dirty') o.resumePending = true;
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
    if (o.cmd === 'dirty') { console.log(JSON.stringify(dirty(o.cwd, o))); return 0; }
    if (o.cmd === 'add') {
      if (!/^[a-z][a-z0-9-]*$/.test(String(o.slug || ''))) { console.error('--slug <slug> が要る'); return 2; }
      const paths = existing(o.cwd, [...dirs, 'docs', '.agents/memory', `.distillery/runs/${o.slug}`]);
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
  console.error('Usage: implPaths.js list | dirty | add --slug <slug> | add-upstream | changed --since <commit> [--cwd <repo>]');
  return 2;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { implDirs, UPSTREAM_PATHS, dirty, main };
