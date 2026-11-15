#!/usr/bin/env node
'use strict';
/**
 * archGraph.js — 依存グラフの実態を、選んだ検査の道具から取って 1 つの JSON にまとめる (0.5.0)
 *
 *   node archGraph.js --out <run>/reports/depcruise.json [--cwd <repo>]
 *
 * 依存の向きの検査の道具は決定の記録が選ぶ (dependency-cruiser / 文字ベース / 両方 / なし)。
 * 基盤が作った生成物が在る道具だけを回す:
 *   .dependency-cruiser.cjs      → npx depcruise --output-type json <ティアのフォルダ> packages
 *   scripts/arch-text-check.mjs  → node scripts/arch-text-check.mjs --output json
 * どちらも dependency-cruiser の JSON の形 ({modules: [{source, dependencies: [{resolved}]}], summary}) を出すので、
 * modules と違反をつなげて --out に書く (extractAsBuilt.js --depcruise に渡す)。
 * 道具が違反で exit 1 を返しても、JSON が読めればグラフとして使う (違反は summary.violations に入る)。
 * 道具が 1 つも無い・どれも JSON を出さなかったときは --out を書かない (抽出は設定から「決定からの図」を描く)。
 * 終了コード: 0 = 書いた、または書くものが無い / 2 = 引数の誤り
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadTiers, tierTopDirs } = require('../../d2-common/scripts/lib/tierPaths');

function safeJson(text) { try { return JSON.parse(text); } catch { return null; } }

/** 回す道具の一覧 ([{name, cmd, args}])。生成物が在るものだけ */
function plan(cwd) {
  const tools = [];
  if (fs.existsSync(path.join(cwd, '.dependency-cruiser.cjs'))) {
    const dirs = [...tierTopDirs(loadTiers(cwd)), 'packages'].filter((d, i, a) => a.indexOf(d) === i && fs.existsSync(path.join(cwd, d)));
    if (dirs.length) tools.push({ name: 'dependency-cruiser', cmd: 'npx', args: ['depcruise', '--config', '.dependency-cruiser.cjs', '--output-type', 'json', ...dirs] });
  }
  if (fs.existsSync(path.join(cwd, 'scripts', 'arch-text-check.mjs'))) {
    tools.push({ name: 'text', cmd: process.execPath, args: ['scripts/arch-text-check.mjs', '--output', 'json'] });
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
  if (!tools.length) { console.log('archGraph: 依存の向きの検査の生成物が無い (道具は none)。グラフは書かない'); return 0; }
  const graphs = [];
  for (const t of tools) {
    const r = spawnSync(t.cmd, t.args, { cwd: o.cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const g = safeJson(r.stdout || '');
    if (g && Array.isArray(g.modules)) graphs.push(g);
    else console.log(`archGraph: ${t.name} は JSON を出さなかった (exit=${r.status})。${String(r.stderr || '').trim().split('\n').slice(-1)[0] || ''}`);
  }
  if (!graphs.length) { console.log('archGraph: どの道具からもグラフを取れなかった。グラフは書かない'); return 0; }
  const outPath = path.resolve(o.cwd, o.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const merged = merge(graphs);
  fs.writeFileSync(outPath, JSON.stringify(merged) + '\n');
  console.log(`archGraph: ${tools.map((t) => t.name).join(' + ')} → ${o.out} (モジュール ${merged.modules.length}、違反 ${merged.summary.violations.length})`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { plan, merge, main };
