#!/usr/bin/env node
/**
 * genAdrIndex.js (distillery2)
 *
 * docs/adr/ の ADR 群から index.md を決定論的に生成する (id 昇順)。
 *
 * Usage:
 *   node genAdrIndex.js <adr-dir> [output-md] [requirements=<dir>] [--cwd <repo>] [--check]
 *   --check: 書かずに、今の ADR から作った索引と違えば exit 1 (生成物の鮮度。一括チェックの generate と写し直しが使う。0.3.0)
 *
 * requirements=<dir> を渡すと basis: requirements@<sha> を front matter に付ける。
 * 省略時は basis を付けない (テストのスナップショット比較用に決定論を保つ)。
 */
'use strict';

const fs = require('node:fs');
const { replaceGeneratedFile } = require('../../d2-common/scripts/lib/replaceGeneratedFile');
const path = require('node:path');
const { loadAdrDir } = require('./validateAdr');
const basisLib = require('../../d2-common/scripts/lib/basis');

/** コードポイント比較。localeCompare は実行環境のロケールで順序が変わり非決定的なため使わない。 */
function cmpStr(a, b) { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; }

/**
 * @param {{file:string, fm:object}[]} adrs
 * @param {string|null} basisLine  例 "basis: requirements@abc123" (無ければ null)
 * @param {{architecture?: string}} opts  architecture を渡すと C4 図へのリンクを一覧の直後に載せる
 */
function renderIndex(adrs, basisLine = null, opts = {}) {
  const sorted = [...adrs].sort((a, b) => cmpStr(a.fm.id, b.fm.id));
  const lines = [];
  if (basisLine) lines.push('---', basisLine, '---', '');
  lines.push('# アーキテクチャ決定記録 (ADR) 一覧', '');
  if (opts.architecture) lines.push(`決定から描いた C4 図: [${opts.architecture}](${opts.architecture})`, '');
  lines.push('| 番号 | タイトル | ステータス | supersedes | superseded_by |');
  lines.push('|------|---------|-----------|-----------|---------------|');
  for (const { file, fm } of sorted) {
    const title = String(fm.title ?? '').replace(/\|/g, '\\|');
    const supersedes = (fm.supersedes || []).length ? fm.supersedes.join(', ') : '-';
    const supersededBy = fm.superseded_by ? fm.superseded_by : '-';
    lines.push(`| [${fm.id}](${file}) | ${title} | ${fm.status ?? '-'} | ${supersedes} | ${supersededBy} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function main(argv) {
  const check = argv.includes('--check');
  const { cwd, dirs, rest } = basisLib.parseDirArgs(argv.filter((x) => x !== '--check'));
  if (!rest.length || rest.length > 2 || rest.some((a) => a.startsWith('--'))) {
    console.error('Usage: node genAdrIndex.js <adr-dir> [output-md] [requirements=<dir>] [--cwd <repo>] [--check]');
    return 2;
  }
  const dir = path.resolve(cwd, rest[0]);
  if (!fs.existsSync(dir)) { console.error(`Directory not found: ${dir}`); return 2; }
  const output = rest[1] ? path.resolve(cwd, rest[1]) : path.join(dir, 'index.md');
  const { adrs } = loadAdrDir(dir);
  let basisLine = null;
  if (Object.keys(dirs).length) basisLine = basisLib.stampLine(dirs, cwd);
  // architecture.md が同ディレクトリにあるときだけリンクを載せる (dangling を避ける)。
  const opts = fs.existsSync(path.join(dir, 'architecture.md')) ? { architecture: 'architecture.md' } : {};
  const text = renderIndex(adrs, basisLine, opts);
  if (check) {
    const same = fs.existsSync(output) && fs.readFileSync(output, 'utf8') === text;
    console.log(`genAdrIndex --check: ${same ? 'up to date' : `STALE ${output}`}`);
    if (!same && basisLine && basisLib.isShallow(cwd)) console.log(`genAdrIndex --check: ${basisLib.SHALLOW_NOTE}`);
    return same ? 0 : 1;
  }
  replaceGeneratedFile(output, text);
  console.log(`Generated: ${output} (${adrs.length} ADRs)`);
  return 0;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); }
  catch (e) { console.error(e.message); process.exit(2); }
}

module.exports = { renderIndex };
