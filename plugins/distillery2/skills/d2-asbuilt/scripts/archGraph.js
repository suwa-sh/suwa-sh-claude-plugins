#!/usr/bin/env node
'use strict';
/**
 * archGraph.js — 依存グラフの実態を、選んだ検査の道具から取って 1 つの JSON にまとめる (0.5.0)
 *
 *   node archGraph.js --out <run>/reports/depcruise.json [--cwd <repo>]
 *
 * 依存の向きの検査の道具は決定の記録が選ぶ (dependency-cruiser / 決定の記録のコマンド / なし)。
 * グラフを取れるのは、基盤が設定を作る道具 (dependency-cruiser) だけ。その生成物が在れば回す:
 *   .dependency-cruiser.cjs      → npx depcruise --output-type json <ティアのフォルダ> packages
 * 実行設定の検査のコマンド (commands.arch_test) が dependency-cruiser に `--ts-config` と `--exclude` を渡していれば、同じ値を渡す
 * (tsconfig の場所と、検査から外すフォルダは、決定の記録のコマンドが決める。検査と同じ範囲のグラフにする)。
 * dependency-cruiser の JSON の形 ({modules: [{source, dependencies: [{resolved}]}], summary}) を
 * --out に書く (extractAsBuilt.js --depcruise に渡す)。ほかの検査コマンドの結果は、抽出が static ゲートから読む。
 * 道具が違反で exit 1 を返しても、JSON が読めればグラフとして使う (違反は summary.violations に入る)。
 * 道具が無い・JSON が得られないときは、古い結果を理由付きの空の記録で置き換える。
 * 終了コード: 0 = 書いた / 2 = 引数の誤り
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadTiers, tierTopDirs } = require('../../d2-common/scripts/lib/tierPaths');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');

/** コマンドの文字列を、引用符を外して語に分ける (シェルの展開はしない) */
function words(cmd) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(cmd)))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2] !== undefined ? m[2] : m[3]);
  return out;
}

/**
 * 検査のコマンドのうち、dependency-cruiser に渡している `--ts-config` と `--exclude` (値つき。`--x v` と `--x=v`) を取り出す。
 * dependency-cruiser を呼んでいないコマンドからは取らない
 */
function passThroughArgs(archTest) {
  const cmd = String(archTest || '');
  if (!/\bdepcruise\b|\bdependency-cruiser\b/.test(cmd)) return [];
  const w = words(cmd);
  const out = [];
  for (let i = 0; i < w.length; i++) {
    for (const opt of ['--ts-config', '--exclude']) {
      if (w[i] === opt && w[i + 1] !== undefined && !w[i + 1].startsWith('-')) out.push(opt, w[i + 1]);
      else if (w[i].startsWith(`${opt}=`)) out.push(opt, w[i].slice(opt.length + 1).replace(/^(['"])(.*)\1$/, '$2'));
    }
  }
  return out;
}

/** 実行設定の検査のコマンド (commands.arch_test)。設定が無い・読めないなら null */
function archTestCommand(cwd) {
  try { return ((parseYaml(fs.readFileSync(path.join(cwd, '.distillery', 'config.yaml'), 'utf8')) || {}).commands || {}).arch_test || null; } catch { return null; }
}

function safeJson(text) { try { return JSON.parse(text); } catch { return null; } }

/** 回す道具の一覧 ([{name, cmd, args}])。生成物が在るものだけ */
function plan(cwd) {
  const tools = [];
  if (fs.existsSync(path.join(cwd, '.dependency-cruiser.cjs'))) {
    const dirs = [...new Set([...tierTopDirs(loadTiers(cwd)), 'packages'])].filter(d => {
      if (!d || d === '.' || d === '..' || d.startsWith('-') || d.includes('\\')) return false;
      return fs.lstatSync(path.join(cwd, d), { throwIfNoEntry: false })?.isDirectory();
    });
    if (dirs.length) tools.push({ name: 'dependency-cruiser', cmd: 'npx', args: ['depcruise', '--config', '.dependency-cruiser.cjs', ...passThroughArgs(archTestCommand(cwd)), '--output-type', 'json', ...dirs] });
  }
  return tools;
}

/** 複数の道具の JSON を 1 つにする (同じ source のモジュールは依存をつなげる) */
function merge(graphs) {
  const bySource = new Map();
  const violations = [];
  for (const g of graphs) {
    for (const m of (g && g.modules) || []) {
      if (!m || !m.source) continue;
      const cur = bySource.get(m.source) || { ...m, dependencies: [] };
      const seen = new Set(cur.dependencies.map((d) => d.resolved));
      for (const d of m.dependencies || []) if (d && d.resolved && !seen.has(d.resolved)) { cur.dependencies.push(d); seen.add(d.resolved); }
      bySource.set(m.source, cur);
    }
    for (const v of (g && g.summary && g.summary.violations) || []) violations.push(v);
  }
  return { modules: [...bySource.values()], summary: { violations } };
}

function main(argv) {
  const o = { cwd: process.cwd(), out: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cwd') o.cwd = path.resolve(argv[++i]);
    else if (argv[i] === '--out') o.out = argv[++i];
    else { console.error(`不明な引数: ${argv[i]}`); return 2; }
  }
  if (!o.out) { console.error('Usage: archGraph.js --out <run>/reports/depcruise.json [--cwd <repo>]'); return 2; }
  const tools = plan(o.cwd);
  const outPath = path.resolve(o.cwd, o.out);
  const relative = path.relative(o.cwd, outPath);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    console.error('archGraph: 出力先はリポの中に置く');
    return 2;
  }
  let current = o.cwd;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      console.error('archGraph: 出力先の symlink は使えない');
      return 2;
    }
  }
  const graphs = [];
  const failures = [];
  for (const t of tools) {
    const r = spawnSync(t.cmd, t.args, { cwd: o.cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const g = safeJson(r.stdout || '');
    if (g && Array.isArray(g.modules)) graphs.push(g);
    else {
      failures.push(`${t.name} から依存を示す JSON が得られなかった (exit ${r.status ?? '不明'})`);
      console.log(`archGraph: ${t.name} は JSON を出さなかった (exit=${r.status})。${String(r.stderr || '').trim().split('\n').slice(-1)[0] || ''}`);
    }
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const merged = merge(graphs);
  if (!merged.modules.length) {
    merged.unavailable = failures.join('、') || (tools.length
      ? '検査の JSON にソースが無かった'
      : '依存グラフを出力する検査の設定か対象フォルダが無い');
  }
  fs.writeFileSync(outPath, JSON.stringify(merged) + '\n');
  if (merged.unavailable) console.log(`archGraph: ${merged.unavailable}`);
  else console.log(`archGraph: ${tools.map((t) => t.name).join(' + ')} → ${o.out} (モジュール ${merged.modules.length}、違反 ${merged.summary.violations.length})`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { plan, merge, passThroughArgs, main };
