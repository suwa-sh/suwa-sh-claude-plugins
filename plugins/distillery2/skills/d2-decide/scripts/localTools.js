#!/usr/bin/env node
'use strict';
/**
 * localTools.js — 手元の機械に入っている道具の版を集め、決めようとしている版と比べる (0.5.0)
 *
 *   node localTools.js --tool <名前>[@<決める版>[+]] [--tool ...]
 *
 * 決定の担当が、道具の版を決める前に回す。手元のゲートは手元の版で回るので、決定の版が手元と違うと、
 * 決定の版で動くことは CI でしか確かめられない。違いを先に知り、決定の記録に理由を書くために使う。
 *
 * - 道具の名前は、担当が決定の候補から渡す (このスクリプトは、言語や道具の名前の一覧を持たない)。
 *   名前は英数字と . _ + - だけ (パスや空白を含む名前は拒む)。PATH から実行ファイルを探し、シェルを通さずに起動する
 * - 版は `<道具> --version` の出力の最初の行から読む (失敗したら -V、version の順に試す。1 回 5 秒まで)。
 *   出力の最初の「数字と点の並び」を版とする
 * - `@<決める版>` を付けると比べる: `node@24` は同じ系列 (手元の版が 24 か 24.x)、`bash@3.2+` はその版以上
 *
 * 出力 (JSON 1 つ):
 *   { tools: [{ name, decided, found, path, version, output }], differs: [{ name, decided, local, why }] }
 *     found    手元にあるか。path は実行ファイルの場所、version は読めた版 (読めなければ null)、output は版の出力の最初の行 (200 字まで)
 *     differs  決める版 (decided) を渡した道具のうち、手元に無い・版を読めない・版が合わないもの (why: not_found | unknown_version | mismatch)
 * 終了コード: 0 = 集めた (違いがあっても 0。違いは differs で返す) / 2 = 引数の誤り
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const VERSION_RE = /^\d+(?:\.\d+)*$/;
const TRIES = [['--version'], ['-V'], ['version']];
const TIMEOUT_MS = 5000;

class UsageError extends Error {}

function parseArgs(argv) {
  const tools = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--tool') throw new UsageError(`不明な引数: ${argv[i]}`);
    const spec = argv[++i];
    if (!spec) throw new UsageError('--tool に値が要る');
    const [name, rest, ...extra] = String(spec).split('@');
    if (extra.length || !NAME_RE.test(name)) throw new UsageError(`--tool は <名前>[@<決める版>[+]] (名前は英数字と . _ + - だけ): ${spec}`);
    let decided = null, atLeast = false;
    if (rest !== undefined) {
      atLeast = rest.endsWith('+');
      decided = atLeast ? rest.slice(0, -1) : rest;
      if (!VERSION_RE.test(decided)) throw new UsageError(`--tool の版は数字と点 (例 24、3.2、16+): ${spec}`);
    }
    tools.push({ name, decided, atLeast });
  }
  if (!tools.length) throw new UsageError('--tool <名前> が 1 つ以上要る');
  return tools;
}

/** PATH から実行ファイルを探す (シェルを通さない)。無ければ null */
function which(name, env = process.env) {
  for (const dir of String(env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const f = path.join(dir, name);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return f; } } catch { /* 次の場所 */ }
  }
  return null;
}

const firstLine = (s) => String(s || '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').split('\n').map((l) => l.trim()).find(Boolean) || '';

/** 道具の版の出力の最初の行。どの引数でも読めなければ '' */
function versionOutput(file) {
  for (const args of TRIES) {
    const r = spawnSync(file, args, { encoding: 'utf8', timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.error || r.status !== 0) continue;
    const line = firstLine(r.stdout) || firstLine(r.stderr);
    if (line) return line.slice(0, 200);
  }
  return '';
}

const versionOf = (line) => (/\d+(?:\.\d+)+|\d+/.exec(String(line)) || [null])[0];
const cmp = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
};
/** 手元の版が、決める版に合うか: 同じ系列 (decided か decided.x)、+ 付きはその版以上 */
const fits = (local, decided, atLeast) => (atLeast ? cmp(local, decided) >= 0 : local === decided || local.startsWith(`${decided}.`));

function collect(tools, env = process.env) {
  const out = { tools: [], differs: [] };
  for (const t of tools) {
    const file = which(t.name, env);
    const output = file ? versionOutput(file) : '';
    const version = output ? versionOf(output) : null;
    const decided = t.decided === null ? null : `${t.decided}${t.atLeast ? '+' : ''}`;
    out.tools.push({ name: t.name, decided, found: Boolean(file), path: file, version, output: output || null });
    if (t.decided === null) continue;
    const why = !file ? 'not_found' : !version ? 'unknown_version' : fits(version, t.decided, t.atLeast) ? null : 'mismatch';
    if (why) out.differs.push({ name: t.name, decided, local: version, why });
  }
  return out;
}

function main(argv) {
  let tools;
  try { tools = parseArgs(argv); } catch (e) {
    console.error(e.message);
    console.error('Usage: node localTools.js --tool <名前>[@<決める版>[+]] [--tool ...]   (例: --tool node@24 --tool bash@3.2+ --tool psql)');
    return 2;
  }
  console.log(JSON.stringify(collect(tools), null, 2));
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, which, versionOf, fits, collect, main, UsageError };
