#!/usr/bin/env node
/**
 * basis.js — 「どの上流コミットを基に作ったか」の記録と照合
 *
 * 生成物の先頭 (最初の 10 行以内) に 1 行で書く。コメント記法は問わない:
 *   basis: requirements@<sha> adr@<sha> contracts@<sha>
 * YAML front matter では `basis: requirements@... adr@...` の文字列スカラーになる。
 *
 * CLI:
 *   node basis.js stamp requirements=docs/requirements adr=docs/adr [--cwd <repo>]  # 1 行を stdout に出す
 *   node basis.js check <file>... requirements=docs/requirements ... [--cwd <repo>]  # 古い basis を報告。--strict で exit 1
 *
 * 現版は stamp / check のみ。差分 (diff) は未対応。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// YAML front matter の `basis: "requirements@..."` (引用符付き) も読む (ADR・nfr-grade.yaml はこの形。0.1.28 実走 L6)
const HEADER_RE = /basis:\s*["']?((?:[A-Za-z0-9_-]+@[0-9a-f]{7,40}\s*)+)["']?/;
const SCAN_LINES = 10;

// 上流のディレクトリのうち、basis の比較から外すファイル (0.3.0)。use-cases.yaml は要求から生成し、main マージのたびに status だけが書き換わる。
// 含めると、UC の状態が変わるだけで要求を基にした生成物 (ADR など) がすべて古く見える
// docs/adr の architecture.md (genArchitectureDoc) と index.md (genAdrIndex) は ADR から作る生成物で、基盤の仕上げを回すたびに書き換わる。
// 含めると、決定が変わっていないのに ADR を基にした成果物 (契約など) がすべて古く見え、写し直しが契約の段まで戻る (0.3.0 の実地確認で実測)
const EXCLUDE = { requirements: ['use-cases.yaml'], adr: ['architecture.md', 'index.md'] };

/** 上流のフォルダの、basis の比較から外すファイルの pathspec (lastCommit と、内容で比べる側が同じ範囲を見る) */
function excludeSpecs(dir, name) {
  return (EXCLUDE[name] || []).map((f) => `:(exclude)${path.posix.join(String(dir).replace(/\\/g, '/').replace(/\/$/, ''), f)}`);
}

function lastCommit(dir, cwd = process.cwd(), ref = null, name = null) {
  const ex = excludeSpecs(dir, name);
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%H', ...(ref ? [ref] : []), '--', dir, ...ex], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch { return null; }
}

/**
 * 浅い clone (履歴の一部だけを取ったリポ) か。git のリポでなければ false。
 * 浅い clone では、lastCommit が「そのフォルダを最後に変えた commit」ではなく、取れている履歴の端の commit を返す。
 * 生成物に書いた基準の commit と必ず食い違うので、鮮度の検査 (--check) は古いと判定する
 */
function isShallow(cwd = process.cwd()) {
  try {
    return execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true';
  } catch { return false; }
}

/** 鮮度の検査が古いと判定したときに、浅い clone なら添える理由の文 */
const SHALLOW_NOTE = '浅い clone (履歴の一部だけを取ったリポ) なので、基準の commit を git の履歴から引けず、生成物が古く見える。全履歴を取ってから回す (CI では、リポを取り出す手順が全履歴を取る。手元では git fetch --unshallow)';

/** @param {Record<string,string>} dirs  name → directory */
/** ref を渡すとその commit から遡る (main マージ trailer は squash で消える branch 上の commit を指さないよう base 側で取る) */
function stamp(dirs, cwd = process.cwd(), ref = null) {
  const basis = {};
  for (const [name, dir] of Object.entries(dirs)) basis[name] = lastCommit(dir, cwd, ref, name);
  return basis;
}

function headerLine(basis) {
  const parts = Object.entries(basis).filter(([, sha]) => sha).map(([n, sha]) => `${n}@${sha}`);
  return `basis: ${parts.join(' ')}`;
}

function parseHeader(text) {
  const head = text.split('\n').slice(0, SCAN_LINES).join('\n');
  const m = head.match(HEADER_RE);
  if (!m) return null;
  const basis = {};
  for (const tok of m[1].trim().split(/\s+/)) {
    const [name, sha] = tok.split('@');
    basis[name] = sha;
  }
  return basis;
}

function check(filePath, dirs, cwd = process.cwd()) {
  const text = fs.readFileSync(filePath, 'utf8');
  const recorded = parseHeader(text);
  if (!recorded) return { file: filePath, missing: true, entries: [] };
  const entries = Object.entries(recorded).map(([name, sha]) => {
    const current = dirs[name] ? lastCommit(dirs[name], cwd, null, name) : null;
    return { name, recorded: sha, current, stale: Boolean(current) && !current.startsWith(sha) };
  });
  return { file: filePath, missing: false, entries };
}

/** basis を明示して生成するコマンドでは、空の控えを成功として返さない。 */
function stampLine(dirs, cwd) {
  const basis = stamp(dirs, cwd);
  const missing = Object.keys(dirs).filter((name) => !basis[name]);
  if (missing.length) throw new Error(`basis の履歴が見つからない: ${missing.map((name) => dirs[name]).join(', ')} (作業場所: ${cwd})。対象リポのルートで回すか --cwd <リポのルート> を指定し、入力が commit 済みかを確かめてください`);
  return headerLine(basis);
}

function parseDirArgs(args) {
  let cwd = process.cwd();
  const dirs = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--cwd') {
      const dir = args[++i];
      if (!dir || dir.startsWith('--')) throw new Error('--cwd <リポのルート> が要る');
      cwd = path.resolve(dir);
      continue;
    }
    const m = a.match(/^([A-Za-z0-9_-]+)=(.+)$/);
    if (m) dirs[m[1]] = m[2]; else rest.push(a);
  }
  return { cwd, dirs, rest };
}

function main(argv) {
  const [cmd, ...args] = argv;
  const strict = args.includes('--strict');
  const { cwd, dirs, rest } = parseDirArgs(args.filter(a => a !== '--strict'));
  if (cmd === 'stamp' && !rest.length && Object.keys(dirs).length) { console.log(stampLine(dirs, cwd)); return 0; }
  if (cmd === 'check') {
    let stale = 0;
    for (const file of rest) {
      const r = check(path.resolve(cwd, file), dirs, cwd);
      if (r.missing) { console.log(`MISSING ${file}`); stale++; continue; }
      for (const e of r.entries) {
        console.log(`${e.stale ? 'STALE ' : 'OK    '} ${file} ${e.name}@${e.recorded.slice(0, 12)}${e.stale ? ` -> ${e.current.slice(0, 12)}` : ''}`);
        if (e.stale) stale++;
      }
    }
    return strict && stale ? 1 : 0;
  }
  console.error('Usage: basis.js stamp <name>=<dir>... | check <file>... <name>=<dir>... [--strict] [--cwd <repo>]');
  return 2;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); }
  catch (e) { console.error(e.message); process.exit(2); }
}

module.exports = { EXCLUDE, excludeSpecs, isShallow, SHALLOW_NOTE, lastCommit, stamp, stampLine, headerLine, parseHeader, parseDirArgs, check, HEADER_RE };
