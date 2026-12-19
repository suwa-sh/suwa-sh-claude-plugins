#!/usr/bin/env node
'use strict';
/**
 * genGitignore.js — .gitignore の distillery2 の管理ブロックを作る・最新にする (0.5.0)
 *
 *   node genGitignore.js [--cwd <repo>] [--check]
 *
 * 管理ブロックは、distillery2 の実行の記録 (reports / logs)・qlty の作業フォルダ・一時の worktree を git の管理外にする行。
 * 言語に依存しないので、骨格を担当が作る構成でも distillery2 が持つ (基盤の条件 C6: 実行の記録の置き場が git の管理外)。
 * - .gitignore が無ければ、管理ブロックだけのファイルを作る
 * - あって管理ブロックが無ければ、末尾に足す (ほかの行は変えない)
 * - 管理ブロックがあれば、その範囲 (始まりの行から、終わりの印の行まで) だけを最新に置き換える
 * - 終わりの印が無い古い形の管理ブロックは、始まりの行に続く distillery2 の行のうち、distillery2 が書いた行
 *   (今と前の版が生成する行と一致する行) だけを置き換える。その並びに利用者が足した行 (例: .distillery/private.env) は消さずに、終わりの印の下へ残す
 * 言語や道具に固有の行 (dist/ や __pycache__/ など) は、管理ブロックの外 (終わりの印の下か、始まりの行の上) に担当が書く。
 * --check: 書かずに、管理ブロックが最新でなければ exit 1
 */
const fs = require('node:fs');
const path = require('node:path');
const { replaceGeneratedFile, TEMP_IGNORE } = require('../../d2-common/scripts/lib/replaceGeneratedFile');

// 管理ブロック。run の中の除外は reports/ のみ。attempt-*/ は成果物として commit するので除外しない (run-state.md と整合)。
// 始まりの行 (STARTS のどれかと完全に一致する行) から、END の行 (終わりの印) までが管理ブロック。ANCHOR は始まりの行に共通の文言 (END には入れない)
const ANCHOR = 'distillery2 実行状態';
const END = '# distillery2 の管理ブロックの終わり (この行より上は genGitignore.js が置き換える。行を足すなら、この行より下に書く)';
/** 終わりの印の行か (かっこの中の説明を直しても、印として読めるようにする) */
const isEnd = (l) => l.startsWith('# distillery2 の管理ブロックの終わり');
const BODY = ['# distillery2 実行状態 (reports / logs は生成物なので追跡しない)', '.distillery/runs/*/reports/', '.distillery/logs/',
  '# 生成中に強制終了したときの一時ファイル (同じ生成器の再実行で片付ける)', TEMP_IGNORE,
  // qlty はこれらを ~/.qlty/cache への symlink で作る。末尾スラッシュの形はディレクトリにしか一致せず symlink が commit に入る (0.3.0 の実地確認 3 起動目) ので付けない
  '# qlty の作業ディレクトリ (qlty init --dry-run は .qlty/.gitignore を書かない)', '.qlty/logs', '.qlty/out', '.qlty/results', '.qlty/plugin_cachedir', '.qlty/sources',
  // 上流で止めるときの一時の worktree は .distillery/worktrees/ に作る (0.1.26〜0.1.36 は還流の worktree も)。worktree には本体の node_modules を symlink する。
  // `node_modules/` (末尾スラッシュ) はディレクトリにしか一致せず symlink が未追跡に見えるので、スラッシュ無しも足す
  '# distillery2 の一時の worktree と、worktree に張る node_modules の symlink', '.distillery/worktrees/', 'node_modules'];
const MANAGED = [...BODY, END];
/**
 * 管理ブロックの始まりの行: 今の版が書く行と、前の版が書いていた行 (0.1.0〜0.4.0)。この一覧と完全に一致する行だけを、始まりとして読む。
 * 文言を含むだけの行 (利用者が書いた説明のコメントなど) を始まりと取り違えると、そこから終わりの印までの利用者の行を消してしまう
 */
const STARTS = new Set([BODY[0], '# distillery2 実行状態 (reports / traces / logs は生成物なので追跡しない)', '# distillery2 実行状態 (reports / traces は生成物なので追跡しない)', '# distillery2 実行状態']);
/** 管理ブロックが git の管理外にする規則 (コメントと印を除いた行)。基盤の受理の検査が、追跡されているファイルが無いことを確かめる */
const IGNORE_PATTERNS = BODY.filter((l) => !l.startsWith('#'));

/**
 * distillery2 が書いた行: 今の版が生成する行と、前の版が生成していた行 (0.1.0〜0.4.0 の管理ブロック)。
 * 終わりの印が無い古い形の管理ブロックで、消してよい行を決める (この集合に無い行は、利用者が足した行として残す)
 */
const WRITTEN = new Set([...BODY,
  '.distillery/runs/*/traces/', '.distillery/runs/*/attempt-*/',
  '.qlty/logs/', '.qlty/out/', '.qlty/results/', '.qlty/plugin_cachedir/', '.qlty/sources/',
  '# 還流の worktree と、worktree に張る node_modules の symlink']);

/** 終わりの印が無い古い形の管理ブロックの続きか (先頭の行の次から、この条件が続く間が古いブロックの範囲) */
const inBlock = (l) => l.startsWith('.distillery/') || l.startsWith('.qlty/') || l.startsWith('# qlty の作業ディレクトリ') || l.startsWith('# 還流の worktree') || l.startsWith('# distillery2 の一時の worktree') || l === 'node_modules';

/** 本文の中の管理ブロックを最新に置き換えた本文。管理ブロックが無ければ null */
function replaceManaged(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => STARTS.has(l));
  if (start < 0) return null;
  // 終わりの印がある形: 始まりの行から印の行までを置き換える (印の内側だけ)
  const mark = lines.findIndex((l, i) => i > start && isEnd(l));
  if (mark >= 0) return [...lines.slice(0, start), ...MANAGED, ...lines.slice(mark + 1)].join('\n');
  // 終わりの印が無い古い形: 続きの範囲 (.distillery/ と .qlty/ の行と、その区切りコメント) のうち、distillery2 が書いた行だけを置き換える。
  // 範囲の中の、distillery2 が書いていない行 (利用者が足した除外の規則) は、消さずに印の下へ残す
  let end = start + 1;
  while (end < lines.length && inBlock(lines[end])) end++;
  const kept = lines.slice(start + 1, end).filter((l) => !WRITTEN.has(l));
  return [...lines.slice(0, start), ...MANAGED, ...kept, ...lines.slice(end)].join('\n');
}

/** .gitignore の本文 (無ければ null) から、管理ブロックが最新の本文を作る */
function withManaged(text) {
  if (text == null) return [...MANAGED, ''].join('\n');
  const replaced = replaceManaged(text);
  if (replaced !== null) return replaced;
  const body = text.endsWith('\n') || text === '' ? text : `${text}\n`;
  return `${body}${body.trim() ? '\n' : ''}${[...MANAGED, ''].join('\n')}`;
}

function parseArgs(argv) {
  const o = { cwd: process.cwd(), check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cwd') o.cwd = path.resolve(argv[++i]);
    else if (a === '--check') o.check = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

function run(o) {
  const p = path.resolve(o.cwd, '.gitignore');
  const orig = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  const next = withManaged(orig);
  const changed = next !== orig;
  if (o.check) return { code: changed ? 1 : 0, changed };
  if (changed) replaceGeneratedFile(p, next);
  return { code: 0, changed, created: orig == null };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  if (o.check) console.log(`genGitignore --check: ${r.changed ? 'STALE .gitignore (管理ブロックが無いか古い)' : 'up to date'}`);
  else console.log(`genGitignore: .gitignore ${r.created ? 'を作った' : r.changed ? 'の管理ブロックを更新した' : 'は最新'}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { ANCHOR, END, STARTS, MANAGED, IGNORE_PATTERNS, replaceManaged, withManaged, parseArgs, run };
