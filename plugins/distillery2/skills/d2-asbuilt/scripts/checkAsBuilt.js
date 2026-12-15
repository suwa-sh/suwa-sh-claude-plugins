#!/usr/bin/env node
/**
 * checkAsBuilt.js — as-built index.md の節がそろい、要約ブロックが「表で短く」書かれているかを機械で検査する
 *
 * 人の目視に頼らず、d2-asbuilt (LLM) の書式違反をその場で差し戻すためのゲート。字数と表の形を検査するのは要約ブロック
 * (`<!-- 要約:begin <名前> -->` … `<!-- 要約:end -->`) の中だけ (抽出節は生成側で長さを縛っている)。
 *
 * 規則 (references/asbuilt-format.md「要約の書式」が正本):
 *   R1 各ブロックは空でない
 *   R2 各ブロックに、見出し行 + 区切り行 + データ行 1 行以上 の表がある
 *   R3 表のセル 1 行 (`<br>` で分けた単位) は 40 字以内 (見出し行も)。見出しがちょうど「根拠」の列だけ数えない。
 *      数えないのはコード位置 `path:line` と URL と強調記号だけ。`code` の中身や句読点は表示されるので数える
 *   R4 表の外に文を書かない (空行とコメント以外の行はすべて表の一部であること。空行で表は終わる)
 *   R5 見出し (#) を使わない (節の階層を壊す)
 *   S1 節がそろっている (結果 / 入口 / どう動くか (案内) / 何を守るか / 決めたこと / 課題 / 証跡 / 付録 の見出しと、要約ブロック 概要 / 整合性 / 課題)
 *   S2 「どう動くか」の節に案内の文があり、図 (mermaid) が無い (入口からの呼び出しと読み書きは、この記録に載せない)
 *
 * Usage: node checkAsBuilt.js <index.md> [--max-cell 40]
 * 出力: 違反の一覧。違反があれば exit 1。npm 依存なし。
 */
'use strict';

const fs = require('node:fs');
const { HOW_IT_WORKS_HEADING, ATLAS_NOTICE_LINES } = require('../../d2-common/scripts/lib/atlasNotice');

const DEFAULTS = { maxCell: 40 };

/** index.md にそろっているべき節の見出し (`## ` に続く文字列。並びは読者の問いの順) */
const SECTIONS = ['結果 (抽出)', '入口 (抽出)', HOW_IT_WORKS_HEADING, '何を守るか (要約)', '決めたこと (転記)', '課題 (抽出 + 要約)', '証跡 (抽出)', '付録 (抽出)'];
/** そろっているべき要約ブロックの名前 */
const SUMMARY_BLOCKS = ['概要', '整合性', '課題'];

/** 表示される字数。コード位置 (path:line)・URL・強調記号は数えない。`code` の中身と句読点は数える。 */
function visibleLength(text) {
  const stripped = String(text)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(?:^|(?<=[\s(（,、/]))[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+:\d+/g, '') // path/to/file.ext:line と、拡張子の無い path/to/file:line (bin/foo:12)。行番号必須 (無ければ表示文として数える)
    .replace(/(?<![A-Za-z0-9])[A-Za-z0-9_-]+\.[A-Za-z]{1,5}:\d+/g, '') // file.ext:line
    .replace(/(?<=[\s,、/])(?::\d+)(?=[\s,、/)）]|$)/g, '') // 同じファイルの :行 の列挙
    .replace(/\*\*/g, '')
    .replace(/(^|[^*\w])\*(?=\S)|(?<=\S)\*(?=[^*\w]|$)/g, '$1') // 単一の * による強調
    .replace(/`/g, '')
    .replace(/\\\|/g, '|')
    .replace(/[(（]\s*[)）]/g, '') // 参照を除いて空になった括弧
    .replace(/(?:^|\s)[,、/]+(?=\s|$)/g, '') // 参照の列挙に使っていた区切りだけが残ったもの
    .replace(/\s+/g, '');
  return Array.from(stripped).length;
}

function extractBlocks(md) {
  const out = [];
  const re = /<!-- 要約:begin(?: ([^\s>]+))? -->\n?([\s\S]*?)<!-- 要約:end -->/g;
  let m;
  let i = 0;
  while ((m = re.exec(md)) !== null) { out.push({ name: m[1] || `#${i}`, body: m[2], offset: m.index }); i += 1; }
  return out;
}

function lineNumberAt(md, offset) { return md.slice(0, offset).split('\n').length; }

const isTableRow = (l) => /^\|.*\|$/.test(l);
const isSeparator = (l) => /^\|(?:\s*:?-+:?\s*\|)+$/.test(l);
function splitCells(l) { return l.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim()); }

/**
 * @returns {{violations: Array<{block:string, rule:string, line:number, text:string}>, blocks: number}}
 */
function check(md, opts = {}) {
  const maxCell = opts.maxCell || DEFAULTS.maxCell;
  const violations = [];
  const blocks = extractBlocks(md);
  for (const b of blocks) {
    const baseLine = lineNumberAt(md, b.offset);
    const lines = b.body.split('\n');
    const push = (rule, idx, text) => violations.push({ block: b.name, rule, line: baseLine + idx + 1, text: String(text).slice(0, 80) });
    if (!lines.some((l) => l.trim())) { push('R1 空のブロック', 0, ''); continue; }
    let tables = 0;
    // 表の状態機械: header → separator → data... (空行で表は終わる)
    let state = 'none';
    let evidenceCol = -1; // 見出しがちょうど「根拠」の列だけ字数を数えない (行がその列を省いていれば全セルを数える)
    const checkCells = (cells, idx) => {
      cells.forEach((cell, ci) => {
        if (ci === evidenceCol) return;
        for (const part of cell.split(/<br\s*\/?>/i)) {
          const n = visibleLength(part);
          if (n > maxCell) push(`R3 セルが ${maxCell} 字超 (${n} 字、${ci + 1} 列目)`, idx, part);
        }
      });
    };
    // 区切り行が続かなかった「見出し行」はパイプで囲んだだけの文 → R4
    let pendingHeader = null;
    const dropPendingHeader = () => { if (pendingHeader) { push('R4 表の外に文を書かない', pendingHeader.idx, pendingHeader.l); pendingHeader = null; } };
    lines.forEach((raw, idx) => {
      const l = raw.trim();
      if (!l) { dropPendingHeader(); state = 'none'; return; }
      if (/^<!--.*-->$/.test(l)) return;
      if (/^#/.test(l)) { dropPendingHeader(); push('R5 見出しを使わない', idx, l); state = 'none'; return; }
      if (!isTableRow(l)) { dropPendingHeader(); push('R4 表の外に文を書かない', idx, l); state = 'none'; return; }
      if (isSeparator(l)) { if (state === 'header') { pendingHeader = null; state = 'separator'; } else state = 'none'; return; }
      if (state === 'none' || state === 'header') {
        dropPendingHeader();
        const header = splitCells(l);
        evidenceCol = header.findIndex((c) => c === '根拠');
        checkCells(header, idx); // 見出し行も数える (根拠列は除く)
        state = 'header';
        pendingHeader = { idx, l };
        return;
      }
      if (state === 'separator' || state === 'data') {
        if (state === 'separator') tables += 1;
        state = 'data';
        checkCells(splitCells(l), idx);
        return;
      }
    });
    dropPendingHeader();
    if (!tables) push('R2 表が無い (見出し行 + 区切り行 + データ行)', 0, lines.find((l) => l.trim()) || '');
  }
  return { violations, blocks: blocks.length };
}

/**
 * 節がそろっているか (S1) と、「どう動くか」の節が案内だけか (S2) を検査する。実装の記録の段の完了条件。
 * @returns {Array<{rule:string, text:string}>}
 */
function checkSections(md) {
  const out = [];
  const lines = String(md).split('\n');
  const headings = lines.filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
  for (const s of SECTIONS) if (!headings.includes(s)) out.push({ rule: 'S1 節が無い', text: `## ${s}` });
  const names = extractBlocks(md).map((b) => b.name);
  for (const n of SUMMARY_BLOCKS) if (!names.includes(n)) out.push({ rule: 'S1 要約ブロックが無い', text: n });
  const start = lines.findIndex((l) => l.trim() === `## ${HOW_IT_WORKS_HEADING}`);
  if (start >= 0) {
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^## /.test(l));
    const body = (end < 0 ? rest : rest.slice(0, end)).join('\n');
    for (const line of ATLAS_NOTICE_LINES) if (!body.includes(line)) out.push({ rule: 'S2 案内の文が無い', text: line });
    if (/```mermaid/.test(body)) out.push({ rule: 'S2 「どう動くか」に図を載せない', text: '```mermaid' });
  }
  return out;
}

/**
 * 要約ブロック `課題` の表のデータ行の数 (見出し行と区切り行を除く。課題が無いときに置く、課題の列が `なし` の行も数えない)。ブロックが無ければ null。
 * d2-run が、要約役の報告の「下書きにした課題」と「下書きにしなかった行」の合計と照合する (課題の取りこぼしを受理で止める)
 */
function issueRows(md) {
  const b = extractBlocks(md).find((x) => x.name === '課題');
  if (!b) return null;
  const rows = b.body.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'));
  const seps = rows.filter((l) => /^\|[\s:|-]+\|$/.test(l)).length;
  const none = rows.filter((l) => /^\|\s*なし\s*\|/.test(l)).length;
  return rows.length - 2 * seps - none;
}

function main(argv) {
  const file = argv[0];
  if (!file || file.startsWith('--')) { console.error('Usage: checkAsBuilt.js <index.md> [--max-cell N]'); return 2; }
  const opts = {};
  for (let i = 1; i < argv.length; i++) if (argv[i] === '--max-cell') opts.maxCell = Number(argv[++i]);
  const md = fs.readFileSync(file, 'utf8');
  const r = check(md, opts);
  if (!r.blocks) { console.error('要約ブロックが見つからない (extractAsBuilt.js を先に実行する)'); return 2; }
  const sections = checkSections(md);
  if (!r.violations.length && !sections.length) { const n = issueRows(md); console.log(`ok: 節 ${SECTIONS.length} 個、要約ブロック ${r.blocks} 個、違反なし${n === null ? '' : `、課題の行 ${n}`}`); return 0; }
  for (const v of sections) console.log(`${file} ${v.rule}: ${v.text}`);
  for (const v of r.violations) console.log(`${file}:${v.line} [${v.block}] ${v.rule}: ${v.text}`);
  if (sections.length) console.log(`節の違反 ${sections.length} 件。抽出 (extractAsBuilt.js) を回し直す。抽出節と案内は手で書かない`);
  if (r.violations.length) console.log(`違反 ${r.violations.length} 件。表だけで書き、1 セルを短くする (references/asbuilt-format.md)`);
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, checkSections, visibleLength, extractBlocks, issueRows, DEFAULTS, SECTIONS, SUMMARY_BLOCKS };
