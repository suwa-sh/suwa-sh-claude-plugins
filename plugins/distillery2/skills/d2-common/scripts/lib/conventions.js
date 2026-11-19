'use strict';
/**
 * conventions.js — 「基盤の決めごと」(docs/foundation/conventions.md) を読む (0.5.0)
 *
 * 基盤の担当は、決定の記録に無い細部を決めて作る。そのうち後の段 (機能の担当・検証役・レビュー) が頼るものを、この文書に記録する。
 * 決定へ返すのは、決定の記録と食い違うものと、判断が分かれるものだけである (線は d2-common/references/handoff.md)。
 * 文書は担当が手で書く (distillery2 のスクリプトは作り直さない)。形はここで確かめる。
 *
 * 文書の形 (1 件 = 見出し 1 つ + 欄 4 つ):
 *
 *   ## F1 step から対象を動かす部品の呼び方
 *
 *   - 決めたこと: <何をどう決めたか>
 *   - 理由: <なぜそうしたか>
 *   - 頼る段: scaffold, integrate
 *   - 根拠のファイル: `features/support/world.js`, `features/support/db.js`
 *
 * - 見出しの ID は F<n>。件を消しても番号を詰め直さない (引き継ぎファイルの decisions[].convention が指す)
 * - 頼る段は STAGES のどれか (カンマ区切り。1 つ以上)
 * - 根拠のファイルは、リポのルートからのパス (1 つ以上。在ること)。作りを変えて根拠が無くなった件は、文書からも消すか直す
 */
const fs = require('node:fs');
const path = require('node:path');

const CONVENTIONS_REL = 'docs/foundation/conventions.md';
/** 頼る段に書ける値 (この文書を読む段: 機能の最初の点検・足場・ティアの実装・結合・検証) */
const STAGES = ['precheck', 'scaffold', 'tier', 'integrate', 'verify'];
const FIELDS = ['決めたこと', '理由', '頼る段', '根拠のファイル'];
const ID_RE = /^F[0-9]+$/;

const splitList = (s) => String(s || '').split(/[,、]/).map((x) => x.trim().replace(/^`|`$/g, '').trim()).filter(Boolean);

/**
 * 文書を読む。
 * @returns {{entries: {id: string, title: string, fields: object, stages: string[], files: string[]}[], errors: string[]}}
 */
function parse(text) {
  const errors = [];
  const entries = [];
  const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/^## /m).slice(1);
  const seen = new Set();
  for (const b of blocks) {
    const head = b.split('\n', 1)[0].trim();
    const m = /^(\S+)\s+(.+)$/.exec(head);
    if (!m || !ID_RE.test(m[1])) { errors.push(`見出しが「## F<n> <題>」の形でない: ## ${head}`); continue; }
    const [, id, title] = m;
    if (seen.has(id)) errors.push(`${id}: 見出しの ID が重なっている`);
    seen.add(id);
    const fields = {};
    for (const k of FIELDS) {
      // 欄は「- <名前>: <値>」。値は次の欄か見出しの前まで (折り返しの行を含む)
      const fm = new RegExp(`^- ${k}:[ \\t]*([^\\n]*(?:\\n(?!- |#)[^\\n]*)*)`, 'm').exec(b);
      fields[k] = fm ? fm[1].trim() : '';
      if (!fields[k]) errors.push(`${id}: 欄「${k}」が無いか空`);
    }
    const stages = splitList(fields['頼る段']);
    const unknown = stages.filter((s) => !STAGES.includes(s));
    if (unknown.length) errors.push(`${id}: 頼る段に書けない値: ${unknown.join(', ')} (書けるのは ${STAGES.join(' / ')})`);
    const files = splitList(fields['根拠のファイル']);
    // 区切りの記号だけの欄 (「,」など) は、文字はあっても項目が無い
    if (fields['頼る段'] && !stages.length) errors.push(`${id}: 頼る段に項目が無い (1 つ以上書く)`);
    if (fields['根拠のファイル'] && !files.length) errors.push(`${id}: 根拠のファイルに項目が無い (1 つ以上書く)`);
    entries.push({ id, title, fields, stages, files });
  }
  return { entries, errors };
}

/**
 * リポの文書を確かめる。handoffs (引き継ぎファイルを読んだもの) を渡すと、decisions[].convention が文書の見出しを指すことも確かめる。
 * @returns {{exists: boolean, entries: object[], errors: string[], referenced: string[]}}
 */
function check(root, { handoffs = [] } = {}) {
  const file = path.join(root, CONVENTIONS_REL);
  if (!fs.existsSync(file)) return { exists: false, entries: [], errors: [`基盤の決めごとの文書が無い: ${CONVENTIONS_REL}`], referenced: [] };
  const { entries, errors } = parse(fs.readFileSync(file, 'utf8'));
  for (const e of entries) {
    for (const f of e.files) {
      const abs = path.resolve(root, f);
      if (path.isAbsolute(f) || !abs.startsWith(path.resolve(root) + path.sep)) errors.push(`${e.id}: 根拠のファイルは、リポのルートからの相対パスで書く: ${f}`);
      else if (!fs.existsSync(abs)) errors.push(`${e.id}: 根拠のファイルが無い: ${f} (作りを変えたなら、この件を直すか消す)`);
      else if (!fs.statSync(abs).isFile()) errors.push(`${e.id}: 根拠はファイルで書く (フォルダは書けない。決めごとを実装しているファイルを挙げる): ${f}`);
    }
  }
  const ids = new Set(entries.map((e) => e.id));
  const referenced = [];
  for (const h of handoffs) {
    for (const d of (h && Array.isArray(h.decisions)) ? h.decisions : []) {
      if (!d || typeof d !== 'object') continue;
      if (d.convention == null) { errors.push(`引き継ぎファイルの decisions の ${d.id}: convention が無い (後の段が頼る決めごとなら文書の見出しの ID、頼らないなら none)`); continue; }
      if (d.convention === 'none') continue;
      referenced.push(d.convention);
      if (!ids.has(d.convention)) errors.push(`引き継ぎファイルの decisions の ${d.id}: convention の ${d.convention} が文書の見出しに無い`);
    }
  }
  return { exists: true, entries, errors, referenced };
}

module.exports = { CONVENTIONS_REL, STAGES, FIELDS, parse, check };
