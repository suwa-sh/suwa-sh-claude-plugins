#!/usr/bin/env node
'use strict';
/**
 * genRules.js (F1) — ADR の rules[] とテンプレートから docs/rules/*.md を生成する
 *
 *   node genRules.js --adr docs/adr --out docs/rules [--templates <dir>] [--cwd <repo>] [--check]
 *
 * - テンプレート (references/rule-templates/) を土台に、採用済み ADR の rules[] を
 *   scope ごとに差し込む: 依存の向き (arch_test) は「## 依存の向き」の表、それ以外は「## 決定ごとのルール」の
 *   先頭に「決定ごとの要点 + ADR へのリンク」の表、その下に ADR ごとの折りたたみ (細目) を ADR id 昇順で並べる。
 * - scope: common → common.md / tier:<kind> → tier-<kind>.md / testing → testing.md
 * - tier ファイルは ADR tiers[] に現れた kind だけ生成する (宣言が無ければ全 kind)。
 * - 開発ルールは、決定の記録の rules と、どの言語・どの構成でも同じひな形だけから作る (0.5.0)。
 *   言語や道具に固有の文は、ひな形にもこのスクリプトにも持たない。言語に固有の決まりは、決定の担当が決定の記録の rules に書く。
 * - 共通ルールの取り込みの決まりは、決定の記録の取り込みの方式 (delivery: pr | local。無ければ pr) で文が変わる。
 * - 出力は決定論 (2 回実行して同一)。先頭に basis ヘッダを付ける。
 * - 未知の scope は exit 1 で停止する (推測で振り分けない)。
 * - --check: 書かずに、生成物が無いか古ければ exit 1 (basis の行も比べる。生成物を commit する前に回す)。
 */
const fs = require('node:fs');
const { replaceGeneratedFile } = require('../../d2-common/scripts/lib/replaceGeneratedFile');
const path = require('node:path');
const { loadAdrs, isAccepted, collectTiers, collectDelivery, TIER_KINDS } = require('./adr');
const { collectChecks, repoArchSelection } = require('./checks');
const { stamp, headerLine, isShallow, SHALLOW_NOTE } = require('../../d2-common/scripts/lib/basis');

const DEFAULT_TEMPLATES = path.join(__dirname, '..', 'references', 'rule-templates');

function parseArgs(argv) {
  const o = { adr: 'docs/adr', out: 'docs/rules', templates: DEFAULT_TEMPLATES, cwd: process.cwd(), force: false, check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--adr') o.adr = next();
    else if (a === '--out') o.out = next();
    else if (a === '--templates') o.templates = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--force') o.force = true;
    else if (a === '--check') o.check = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

const HEADER_SCAN_LINES = 10;
/** 生成物か? 先頭数行に basis ヘッダ (`basis:`) があれば生成物とみなす。手書きは持たない。 */
function isGenerated(text) { return /basis:/.test(text.split('\n').slice(0, HEADER_SCAN_LINES).join('\n')); }

/** rule の scope を出力ファイル名に対応づける。未知なら null。 */
function scopeToFile(scope) {
  if (scope === 'common') return 'common.md';
  if (scope === 'testing') return 'testing.md';
  const m = /^tier:(.+)$/.exec(scope);
  if (m && TIER_KINDS.includes(m[1])) return `tier-${m[1]}.md`;
  return null;
}

/** 採用済み ADR から scope → [{id, text}] を集める。未知 scope はエラー配列に載せる。 */
function collectRules(adrs) {
  const byScope = {};
  const errors = [];
  for (const adr of adrs) {
    if (!isAccepted(adr) || !Array.isArray(adr.rules)) continue;
    for (const r of adr.rules) {
      if (!r || !r.scope) continue;
      const file = scopeToFile(r.scope);
      if (!file) { errors.push({ id: adr.id, scope: r.scope, file: adr.file }); continue; }
      (byScope[file] ||= []).push({ id: adr.id, title: adr.title || '', file: adr.file, text: r.text, arch_test: r.arch_test || null });
    }
  }
  for (const list of Object.values(byScope)) list.sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
  return { byScope, errors };
}

function escapeCell(s) { return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '); }

/**
 * 決定由来のルールを、読みやすい構造で描く。
 * - 依存の向き (arch_test 付き) は表にまとめる。機械で検査するかどうかは機械チェックの決定が決め、表の前置き (archNote) に出す
 * - それ以外は、先頭に決定ごとの要点 (ADR の題) と ADR へのリンクの表を置き、細目は ADR ごとの折りたたみに置く
 *   (段階的開示。人は表で全体をつかみ、実装者は自分が触る領域の折りたたみを開いて読む)
 * adrRel は、このルール文書から ADR のディレクトリへの相対パス (リンク用)。
 */
function escapeHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function renderDecisionRules(rules, adrRel = '../adr', archNote = ARCH_NOTE_DEFAULT) {
  const link = (r) => (r.file ? `[ADR ${r.id}](${adrRel}/${encodeURI(r.file)})` : `ADR ${r.id}`);
  const archRules = rules.filter(r => r.arch_test && r.arch_test.from && r.arch_test.to);
  const plainRules = rules.filter(r => !(r.arch_test && r.arch_test.from && r.arch_test.to));
  const out = [];
  if (archRules.length) {
    out.push('## 依存の向き', '');
    out.push(archNote, '');
    out.push('| 出所 | 効果 | 先 | 範囲 | 内容 | 出典 |', '|---|---|---|---|---|---|');
    for (const r of archRules) {
      const t = r.arch_test;
      out.push(`| \`${escapeCell(t.from)}\` | ${t.effect === 'allow' ? '許可' : '禁止'} | \`${escapeCell(t.to)}\` | ${escapeCell(t.level || '')} | ${escapeCell(r.text)} | ${link(r)} |`);
    }
    out.push('');
  }
  if (rules.length) {
    out.push('## 決定ごとのルール', '');
    out.push('表は決定ごとの要点。細目は下の折りたたみを開いて読む (依存の向きだけの決定は、上の「依存の向き」の表が細目)。**実装のときは、自分が触る領域の細目を必ず開いて読む。** 背景と却下した案は ADR (リンク先)。', '');
    // 要点の表には、依存の向きだけを決めた ADR も載せる (一覧から決定が抜けない)。rules は ADR id 昇順で来る
    const groups = [];
    for (const r of rules) {
      let g = groups[groups.length - 1];
      if (!g || g.id !== r.id) { g = { id: r.id, title: r.title, file: r.file, rules: [], arch: 0 }; groups.push(g); }
      if (r.arch_test && r.arch_test.from && r.arch_test.to) g.arch++;
      else g.rules.push(r);
    }
    const detail = (g) => [g.rules.length ? `${g.rules.length} 件` : '', g.arch ? `依存の向き ${g.arch} 件 (上の表)` : ''].filter(Boolean).join(' + ');
    out.push('| 決定 | 要点 | 細目 |', '|---|---|---|');
    for (const g of groups) out.push(`| ${link(g)} | ${escapeCell(g.title)} | ${detail(g)} |`);
    out.push('');
    for (const g of groups) {
      if (!g.rules.length) continue;
      out.push('<details>', `<summary><b>ADR ${g.id}</b>${g.title ? ' ' + escapeHtml(g.title) : ''} (${g.rules.length} 件)</summary>`, '');
      for (const r of g.rules) out.push(`- ${r.text}`);
      out.push('', '</details>', '');
    }
  }
  return out.join('\n').replace(/\s+$/, '');
}

const ARCH_NOTE_DEFAULT = '機械で検査するかどうかは、機械チェックの決定が決める (検査する構成では、違反は静的ゲートで落ちる)。';

/** 「依存の向き」の表の前置きの文。検査の道具は、機械チェックの決定 (checks.repo.arch) で決まる (書いていなければ、機械では検査しない) */
function archNote(adrs, tiers) {
  let selected;
  try { selected = repoArchSelection(collectChecks(adrs), tiers && tiers.length ? tiers : null); } catch { return ARCH_NOTE_DEFAULT; }
  const label = (v) => (v === 'dependency-cruiser' ? 'dependency-cruiser' : '決定の記録が決めた検査のコマンド');
  const labels = [...new Set(selected.map(label))];
  if (!labels.length) return 'この構成は、依存の向きを機械で検査しない (機械チェックの決定)。表は、レビューで確かめる決まり。';
  return `違反は静的ゲート (${labels.join(' と ')}) で落ちる。読者が覚える必要はなく、落ちたときに理由を引く表。`;
}

/** ADR tiers[] に現れた kind の集合。宣言が無ければ全 kind。 */
function presentKinds(adrs) {
  const kinds = new Set();
  for (const adr of adrs) {
    if (isAccepted(adr) && Array.isArray(adr.tiers)) for (const t of adr.tiers) if (t.kind) kinds.add(t.kind);
  }
  return kinds.size ? [...kinds].filter(k => TIER_KINDS.includes(k)) : [...TIER_KINDS];
}

/** index.md の「ファイル | 対象」表の行。実在する (生成する) ファイルだけをリンクで並べる。 */
function renderFileTable(targets) {
  const label = (name) => {
    if (name === 'common.md') return '全ティア共通';
    if (name === 'testing.md') return 'テスト 4 段・転写規約・実体 I/O';
    const m = name.match(/^tier-(.+)\.md$/);
    return m ? `${m[1]} ティア` : name;
  };
  // 並びは読む順: common → 自ティア → testing
  const order = (n) => (n === 'common.md' ? 0 : n === 'testing.md' ? 2 : 1);
  return targets.filter((n) => n !== 'index.md').sort((a, b) => order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0)).map((n) => `| [${n}](${n}) | ${label(n)} |`).join('\n');
}

// 取り込みの決まり (共通ルールの「取り込みと配備」)。取り込みの方式 (決定の記録の delivery) で文が変わる。
// 手元で取り込むリポに「PR を作り、CI が通ってから」と書くと、決定の記録と開発ルールが食い違う
const DELIVERY_RULES = {
  pr: [
    '- **ブランチは GitHub flow**: 機能ごとに作業ブランチを切り、PR を作り、CI (一括チェック `node scripts/check.mjs --mode ci`) が通ってから main に取り込む。main へ直接 push しない。',
    '  取り込みの方式は `.distillery/config.yaml` の `delivery` が正 (`pr` が既定。`local` は GitHub に置かない題材で、手元で main を早送りする)。',
  ].join('\n'),
  local: [
    '- **取り込みは手元で行う**: 機能ごとに作業ブランチを切り、ゲートと一括チェック (`node scripts/check.mjs --mode ci`) が通ってから、手元で main を早送りして取り込む。PR は作らない。',
    '  取り込みの方式は `.distillery/config.yaml` の `delivery` が正 (このリポは `local`: GitHub に置かない題材。`pr` に変えるのは決定の記録)。',
  ].join('\n'),
};

function renderFile(templateBody, rules, basisLine, targets = [], adrRel = '../adr', opts = {}) {
  // opts: { archNote (「依存の向き」の表の前置き), delivery (取り込みの方式。無ければ pr) }
  let body = templateBody.replace(/\s+$/, '').replace('<!-- rules:files -->', renderFileTable(targets))
    .replace('<!-- rules:delivery -->', DELIVERY_RULES[opts.delivery] || DELIVERY_RULES.pr);
  if (rules && rules.length) {
    body += '\n\n' + renderDecisionRules(rules, adrRel, opts.archNote || ARCH_NOTE_DEFAULT);
  }
  return `<!-- ${basisLine} -->\n<!-- generated by d2-foundation genRules.js — 手で直さず ADR を変える -->\n\n${body}\n`;
}

function run(o) {
  const adrDir = path.resolve(o.cwd, o.adr);
  const outDir = path.resolve(o.cwd, o.out);
  const adrs = loadAdrs(adrDir);
  const { byScope, errors } = collectRules(adrs);
  if (errors.length) {
    for (const e of errors) console.error(`ERROR unknown rule scope "${e.scope}" in ${e.file} (ADR ${e.id})`);
    return { code: 1, written: [] };
  }
  const basisLine = headerLine(stamp({ adr: o.adr }, o.cwd));
  const kinds = presentKinds(adrs);
  const tiers = collectTiers(adrs).tiers;
  const note = archNote(adrs, tiers);
  const delivery = collectDelivery(adrs);
  const targets = ['index.md', 'common.md', 'testing.md', ...kinds.map(k => `tier-${k}.md`)];
  if (!o.check) fs.mkdirSync(outDir, { recursive: true });
  const written = [], skipped = [], stale = [];
  for (const name of targets) {
    const tplPath = path.join(o.templates, name);
    if (!fs.existsSync(tplPath)) { console.error(`ERROR template not found: ${tplPath}`); return { code: 1, written, skipped }; }
    const outFile = path.join(outDir, name);
    // 手書きルールを握り潰さない: 既存が生成ヘッダを持たなければ --force が無い限り上書きしない。
    if (fs.existsSync(outFile) && !o.force && !isGenerated(fs.readFileSync(outFile, 'utf8'))) {
      console.error(`WARN existing ${path.join(o.out, name)} lacks basis header (hand-written?) — 上書きしない。上書きするなら --force`);
      skipped.push(name);
      continue;
    }
    const tpl = fs.readFileSync(tplPath, 'utf8');
    const adrRel = (path.relative(outDir, adrDir) || '.').split(path.sep).join('/');
    const content = renderFile(tpl, byScope[name], basisLine, targets, adrRel, { archNote: note, delivery });
    if (o.check) {
      if (!fs.existsSync(outFile) || fs.readFileSync(outFile, 'utf8') !== content) stale.push(name);
      continue;
    }
    replaceGeneratedFile(outFile, content);
    written.push(name);
  }
  return { code: skipped.length || stale.length ? 1 : 0, written, skipped, stale, adrs: adrs.length, kinds };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  if (o.check) {
    for (const n of r.stale || []) console.log(`STALE ${path.join(o.out, n)}`);
    if ((r.stale || []).length && isShallow(o.cwd)) console.log(`genRules --check: ${SHALLOW_NOTE}`);
    console.log(`genRules --check: ${(r.stale || []).length ? `${r.stale.length} stale` : 'up to date'}`);
    return r.code;
  }
  console.log(`genRules: ${r.written.length} files (kinds: ${(r.kinds || []).join(', ')}) from ${r.adrs || 0} ADRs${r.skipped && r.skipped.length ? `, skipped ${r.skipped.length} (hand-written; use --force)` : ''}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, scopeToFile, collectRules, presentKinds, renderFile, renderFileTable, renderDecisionRules, archNote, run };
