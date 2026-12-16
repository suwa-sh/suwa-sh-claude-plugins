'use strict';
/**
 * delivery.js — 取り込みの方式 (実行設定の delivery) と、PR の控え (.distillery/logs/pr/) を読む (0.5.0)
 *
 * 取り込みの方式: .distillery/config.yaml の最上位の `delivery`。`pr` (GitHub の PR で取り込む) か `local` (手元で main を早送りする)。
 * 欄が無いとき・設定がまだ無いとき (基盤より前) は `pr`。remote の有無では決めない。
 *
 * PR の控え: 作業ブランチごとに 1 ファイル (.distillery/logs/pr/<ブランチ名の / を __ にしたもの>.json。git の管理外)。
 * deliverPr.js が書き、nextAction.js はここを通して読むだけ (gh を呼ばない)。
 * ファイル名は一意でない (main-work/a/b と main-work/a__b が同じ名前になる)。同じファイルに別のブランチの控えがあれば、
 * 上書きも「控えなし」の扱いもせずに、誤りで止まる (先に開いた PR を、取り込み待ちの判定から黙って消さない)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { parseYaml } = require('./yaml');

const MODES = ['pr', 'local'];
const DEFAULT_MODE = 'pr';
const ADOPTION_PREFIX = 'adopt/';
// distillery2 が作る作業ブランチの接頭辞 → PR の種類。ここに無いブランチは PR にしない (人のブランチに push しない)
const KINDS = [['feature/', 'feature'], ['upstream/', 'upstream'], ['foundation/', 'foundation'], ['feedback-req/', 'issues'], ['main-work/', 'main-work'], [ADOPTION_PREFIX, 'adoption']];

function deliveryMode(root, configRel = '.distillery/config.yaml') {
  const p = path.resolve(root, configRel);
  if (!fs.existsSync(p)) return DEFAULT_MODE;
  const cfg = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  if (cfg.delivery === undefined || cfg.delivery === null) return DEFAULT_MODE;
  const v = String(cfg.delivery);
  if (!MODES.includes(v)) throw new Error(`実行設定の delivery は ${MODES.join(' か ')}: ${v}`);
  return v;
}

/** 作業ブランチの種類。distillery2 の作業ブランチでなければ null */
function kindOf(branch) {
  const hit = KINDS.find(([prefix]) => String(branch || '').startsWith(prefix) && branch.length > prefix.length);
  return hit ? hit[1] : null;
}

const recordsDir = (root) => path.join(root, '.distillery', 'logs', 'pr');
const recordPath = (root, branch) => path.join(recordsDir(root), `${String(branch).replace(/\//g, '__')}.json`);
const statusPath = (root) => path.join(root, '.distillery', 'logs', 'pr-status.json');

function info(file) {
  try { return fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function safeFile(root, file, { mkdir = false } = {}) {
  const parts = path.relative(root, file).split(path.sep);
  if (parts.some(part => !part || part === '..')) throw new Error(`リポ内のファイルが必要です: ${file}`);
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part);
    const entry = info(dir);
    if (entry && !entry.isDirectory()) throw new Error(`置き場の親が実体のフォルダではありません: ${dir}`);
    if (!entry && mkdir) {
      try { fs.mkdirSync(dir); }
      catch (error) { if (error.code !== 'EEXIST' || !info(dir)?.isDirectory()) throw error; }
    }
  }
  const entry = info(file);
  if (entry && !entry.isFile()) throw new Error(`置き場が通常ファイルではありません: ${file}`);
  return entry;
}

function newTempFile(file, content) {
  const temporary = `${file}.d2-tmp-${randomUUID()}`;
  const fd = fs.openSync(temporary, 'wx', 0o600);
  const created = fs.fstatSync(fd);
  const remove = () => {
    const current = info(temporary);
    if (current?.dev === created.dev && current.ino === created.ino) fs.unlinkSync(temporary);
  };
  try { fs.writeFileSync(fd, content); }
  catch (error) { remove(); throw error; }
  finally { fs.closeSync(fd); }
  return { file: temporary, remove };
}

function prepareBody(root, branch, content) {
  const record = recordPath(root, branch);
  safeFile(root, record, { mkdir: true });
  return newTempFile(`${record}.body`, content);
}

function updateOutput(root, file, owns, contents) {
  const read = () => {
    if (!safeFile(root, file)) return null;
    const raw = fs.readFileSync(file, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
    if (!owns(JSON.parse(raw))) throw new Error(`以前の出力だと確認できません: ${file}`);
    return raw;
  };
  const previous = read();
  const unchanged = () => {
    if (read() !== previous) throw new Error(`以前の出力が変わりました: ${file}`);
  };
  if (contents === undefined) {
    if (previous !== null) {
      unchanged();
      fs.unlinkSync(file);
    }
    return;
  }
  safeFile(root, file, { mkdir: true });
  const temporary = newTempFile(file, contents);
  try {
    unchanged();
    if (previous === null) fs.linkSync(temporary.file, file);
    else fs.renameSync(temporary.file, file);
  } finally { temporary.remove(); }
}

/** 控えのファイルが、別のブランチのものなら誤りにする (ファイル名が重なる 2 つのブランチ) */
function requireSameBranch(rec, branch, p) {
  if (rec && rec.branch !== undefined && rec.branch !== branch) {
    throw new Error(`PR の控えのファイル名が、別のブランチ (${rec.branch}) の控えと重なっている: ${p}。${branch} の控えは、同じファイルに置けない。先の PR (#${rec.number}) を取り込むか閉じて控えを消してから、やり直す (ブランチ名の / と __ が同じ名前になる)`);
  }
}

function readRecord(root, branch) {
  const p = recordPath(root, branch);
  if (!safeFile(root, p)) return null;
  let rec;
  try { rec = JSON.parse(fs.readFileSync(p, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW })); }
  catch (e) { throw new Error(`PR の控えが読めない (${e.message})。人が PR の状態と照らして直すか消す: ${p}`); }
  requireSameBranch(rec, branch, p);
  if (rec?.branch !== branch) throw new Error(`PR の控えの作業ブランチを確認できません: ${p}`);
  return rec;
}

/** 控えた PR (開いた順)。控えが無ければ空 */
function readRecords(root, { includeCreating = false } = {}) {
  const dir = recordsDir(root);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const p = path.join(dir, name);
    try { out.push(JSON.parse(fs.readFileSync(p, 'utf8'))); }
    catch (e) { throw new Error(`PR の控えが読めない (${e.message})。人が PR の状態と照らして直すか消す: ${p}`); }
  }
  return out.filter((r) => r && r.branch && (r.number || (includeCreating && r.status === 'creating')))
    .sort((a, b) => String(a.opened_at || '').localeCompare(String(b.opened_at || '')) || String(a.branch).localeCompare(String(b.branch)));
}

/** 控えを書く。一時ファイルに書いてから rename する (書く途中で止まっても、前の控えか新しい控えのどちらかが残る) */
function writeRecord(root, rec, previous = readRecord(root, rec.branch)) {
  const p = recordPath(root, rec.branch);
  safeFile(root, p, { mkdir: true });
  const tmp = newTempFile(p, JSON.stringify(rec, null, 2) + '\n');
  try {
    if (!isDeepStrictEqual(readRecord(root, rec.branch), previous)) throw new Error(`PR の控えが変わりました: ${p}`);
    if (previous) fs.renameSync(tmp.file, p);
    else fs.linkSync(tmp.file, p);
  } finally { tmp.remove(); }
  return p;
}

/** 控えを消す。同じファイルが別のブランチの控えなら、消さずに誤りにする */
function removeRecord(root, branch, previous = readRecord(root, branch)) {
  if (!isDeepStrictEqual(readRecord(root, branch), previous)) throw new Error(`PR の控えが変わりました: ${branch}`);
  if (previous) fs.unlinkSync(recordPath(root, branch));
}

module.exports = { MODES, DEFAULT_MODE, ADOPTION_PREFIX, KINDS, deliveryMode, kindOf, recordsDir, recordPath, statusPath, readRecord, readRecords, writeRecord, removeRecord, prepareBody, updateOutput };
