#!/usr/bin/env node
'use strict';
/**
 * breakCopy.js — 壊して確かめるための、対象リポの写しを作る
 *
 *   node breakCopy.js --name <名前> [--cwd <repo>]
 *
 * 検査が効くことを確かめる (整形を 1 か所崩す、契約の型を 1 つ変える、など) ときは、対象リポではなく写しを壊す。
 * 写しは `<repo>/.distillery/logs/break-check/<名前>/` (git 管理外) に作る。
 *  1. `git clone` で、commit 済みの中身と git の管理情報を写す (検査の道具には、git のリポでないと動かないものがある)
 *  2. 作業ツリーの commit していない変更 (変えたファイル・新しいファイル・消したファイル) を、写しに重ねる
 *     (基盤の担当は commit しないので、clone だけでは担当が作ったものが写らない)。
 *     数えるのは、HEAD と作業ツリーの差 (stage したものも、していないものも) と、追跡していないファイル。中身は作業ツリーから写す
 *     (stage の有無で写しが変わらない。stage した新しいファイル・削除・名前の付け替えも写る)
 * 対象リポの git の状態 (index・branch・作業ツリー) は変えない。
 *
 * headless の実行では、`cp -R`・`rsync`・リポの外への書き込み・`VAR=値 コマンド` の形が許可で止まる。このスクリプトは node の 1 コマンドで済む。
 * git の管理外のもの (依存のフォルダなど) は写らない。写しの中で検査を回す前に、決定の記録が決めた依存の導入のコマンドを写しの中で回す。
 *
 * 出力: JSON 1 行 {dir, overlaid, removed}
 *   dir       写しのフォルダ (リポ相対)
 *   overlaid  重ねたファイルの数 (commit していない変更と新しいファイル)
 *   removed   写しから消したファイルの数 (作業ツリーで消したファイル)
 * 終了コード: 0 できた / 1 git か書き込みの失敗 / 2 使い方の誤り
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BASE_REL = path.join('.distillery', 'logs', 'break-check');

function parseArgs(argv) {
  const o = { cwd: process.cwd(), name: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--name') o.name = next();
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(o.name || ''))) throw new Error('--name <名前> が要る (英小文字・数字・ハイフン)');
  return o;
}

const git = (cwd, args) => execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const list = (cwd, args) => git(cwd, [...args, '-z']).split('\0').filter(Boolean);

function run(o) {
  const root = git(o.cwd, ['rev-parse', '--show-toplevel']).trim();
  const dest = path.join(root, BASE_REL, o.name);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // 1. commit 済みの中身と git の管理情報 (対象リポは読むだけ。--no-hardlinks で、写しの側の操作が元の .git に及ばない)
  git(root, ['clone', '-q', '--no-hardlinks', root, dest]);
  // 2. commit していない変更を重ねる。写しの置き場そのものは .distillery/logs/ の下なので、未追跡の一覧に出ない (git 管理外)
  const inside = (f) => f.split('/').join(path.sep).startsWith(`${BASE_REL}${path.sep}`);
  // HEAD と作業ツリーの差 (stage 済みと未 stage の両方。名前の付け替えは、元の削除と先の追加に分ける) と、追跡していないファイル
  const paths = [...new Set([...list(root, ['diff', '--name-only', '--no-renames', 'HEAD']), ...list(root, ['ls-files', '-o', '--exclude-standard'])])].filter((f) => !inside(f));
  const present = (f) => { try { fs.lstatSync(path.join(root, f)); return true; } catch { return false; } };
  const changed = paths.filter(present);
  // 作業ツリーに無いパスは、消したファイル (stage した削除も、していない削除も)
  const deleted = paths.filter((f) => !present(f));
  let overlaid = 0, removed = 0;
  for (const f of changed) {
    const src = path.join(root, f);
    const st = fs.lstatSync(src);
    // 入れ子の git のリポ (未追跡のフォルダ) は写さない
    if (st.isDirectory()) continue;
    const to = path.join(dest, f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.rmSync(to, { force: true });
    if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), to);
    else { fs.copyFileSync(src, to); fs.chmodSync(to, st.mode); }
    overlaid++;
  }
  for (const f of deleted) {
    const to = path.join(dest, f);
    let there = false;
    try { fs.lstatSync(to); there = true; } catch { there = false; }
    if (there) { fs.rmSync(to, { force: true }); removed++; }
  }
  return { dir: path.relative(root, dest).split(path.sep).join('/'), overlaid, removed };
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  try { console.log(JSON.stringify(run(o))); return 0; }
  catch (e) { console.error(`breakCopy: ${String(e.stderr || e.message).trim()}`); return 1; }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseArgs, run, BASE_REL };
