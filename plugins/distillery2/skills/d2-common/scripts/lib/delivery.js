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

/** 控えのファイルが、別のブランチのものなら誤りにする (ファイル名が重なる 2 つのブランチ) */
function requireSameBranch(rec, branch, p) {
  if (rec && rec.branch !== undefined && rec.branch !== branch) {
    throw new Error(`PR の控えのファイル名が、別のブランチ (${rec.branch}) の控えと重なっている: ${p}。${branch} の控えは、同じファイルに置けない。先の PR (#${rec.number}) を取り込むか閉じて控えを消してから、やり直す (ブランチ名の / と __ が同じ名前になる)`);
  }
}

function readRecord(root, branch) {
  const p = recordPath(root, branch);
  if (!fs.existsSync(p)) return null;
  let rec;
  try { rec = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { throw new Error(`PR の控えが読めない (${e.message})。人が PR の状態と照らして直すか消す: ${p}`); }
  requireSameBranch(rec, branch, p);
  return rec;
}

/** 控えた PR (開いた順)。控えが無ければ空 */
function readRecords(root) {
  const dir = recordsDir(root);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const p = path.join(dir, name);
    try { out.push(JSON.parse(fs.readFileSync(p, 'utf8'))); }
    catch (e) { throw new Error(`PR の控えが読めない (${e.message})。人が PR の状態と照らして直すか消す: ${p}`); }
  }
  return out.filter((r) => r && r.branch && r.number).sort((a, b) => String(a.opened_at || '').localeCompare(String(b.opened_at || '')) || String(a.branch).localeCompare(String(b.branch)));
}

/** 控えを書く。一時ファイルに書いてから rename する (書く途中で止まっても、前の控えか新しい控えのどちらかが残る) */
function writeRecord(root, rec) {
  const p = recordPath(root, rec.branch);
  // 同じファイルに別のブランチの控えがあれば、上書きしない (readRecord が誤りにする)
  readRecord(root, rec.branch);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 2) + '\n');
  fs.renameSync(tmp, p);
  return p;
}

/** 控えを消す。同じファイルが別のブランチの控えなら、消さずに誤りにする */
function removeRecord(root, branch) {
  readRecord(root, branch);
  fs.rmSync(recordPath(root, branch), { force: true });
}

module.exports = { MODES, DEFAULT_MODE, ADOPTION_PREFIX, KINDS, deliveryMode, kindOf, recordsDir, recordPath, statusPath, readRecord, readRecords, writeRecord, removeRecord };
