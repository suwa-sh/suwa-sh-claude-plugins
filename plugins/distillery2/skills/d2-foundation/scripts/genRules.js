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
 * - テンプレートの中の、言語ごとに違う所 (単体テストの置き場・整形の道具など) は、ティアの言語の組の断片
 *   (d2-common/profiles/<組>/rules.md) で埋める (0.5.0)。印の形は下の「組ごとの出し分け」。
 *   TypeScript の組だけのリポの出力は、0.4.0 までと同じ。
 * - 出力は決定論 (2 回実行して同一)。先頭に basis ヘッダを付ける。
 * - 未知の scope は exit 1 で停止する (推測で振り分けない)。
 * - --check: 書かずに、生成物が無いか古ければ exit 1 (basis の行も比べる。生成物を commit する前に回す)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { loadAdrs, isAccepted, collectTiers, TIER_KINDS } = require('./adr');
const { collectChecks, repoArchSelection } = require('./checks');
const { stamp, headerLine } = require('../../d2-common/scripts/lib/basis');
const { PROFILES_DIR, loadProfiles, profileNameOf } = require('../../d2-common/scripts/lib/profiles');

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
 * - 依存の向き (arch_test 付き) は表にまとめる。アーキテストが機械で強制するので読者が覚える必要はない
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
    out.push('## 依存の向き (アーキテストが強制する)', '');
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

// ---- 組ごとの出し分け (0.5.0) ----
// テンプレートの中の印 (どれも、その行だけに書く):
//   <!-- profile:<名前> -->          ここから <!-- /profile --> までは「言語を問わない既定の文」。
//   <!-- /profile -->                対象のティアの組が 1 つだけで、その組が断片 <名前> を持てば、既定の文を断片に置き換える
//   <!-- profiles:<名前> -->         対象のティアの組のうち、断片 <名前> を持つ組の断片を、組が出てきた順に並べる (持つ組が無ければ何も出さない)
//   <!-- profiles-when-mixed:<名前> --> 対象のティアの組が 2 つ以上 (組が無い言語も 1 つに数える) のときだけ、同じように並べる
// 断片は組のフォルダの rules.md に置く。`<!-- fragment:<ひな形の名前 (.md なし)>.<名前> -->` の行から、次の fragment の行か末尾までが 1 つの断片。
// 対象のティア: common / testing / index は全ティア、tier-<kind> はその種類のティア。ティアの宣言が無ければ TypeScript の組 (0.4.0 までと同じ)。
const FRAGMENTS_FILE = 'rules.md';
const ARCH_NOTE_DEFAULT = '違反は静的ゲート (dependency-cruiser) で落ちる。読者が覚える必要はなく、落ちたときに理由を引く表。';

/** 組の断片 ({断片の名前: 行の配列})。組に rules.md が無ければ空 */
function loadFragments(profileName, profilesDir = PROFILES_DIR) {
  const file = path.join(profilesDir, profileName, FRAGMENTS_FILE);
  const out = {};
  if (!fs.existsSync(file)) return out;
  let cur = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^<!-- fragment:(\S+) -->$/.exec(line);
    if (m) { cur = m[1]; if (out[cur]) throw new Error(`断片の名前が重なっている: ${m[1]} (${file})`); out[cur] = []; continue; }
    if (cur) out[cur].push(line);
  }
  // 末尾の空行は断片に含めない (断片の間を空けて書けるようにする)
  for (const lines of Object.values(out)) while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return out;
}

/** ルールのファイルごとの、対象のティアの組の名前 (出てきた順・重なりなし。組が無い言語は null) */
function profileScope(tiers, fileName) {
  const m = /^tier-(.+)\.md$/.exec(fileName);
  const list = (tiers || []).filter((t) => t && (!m || t.kind === m[1]));
  // ティアの宣言が無い (か、その種類のティアが無い) ときは TypeScript の組として出す (0.4.0 までの出力)
  const names = list.length ? list.map((t) => profileNameOf(t)) : [profileNameOf({})];
  return [...new Set(names)];
}

/** テンプレートの印を、組の断片で埋める。fragmentsOf(組の名前) → {断片の名前: 行の配列} */
function applyProfileSlots(template, base, names, fragmentsOf) {
  const out = [];
  const lines = template.split('\n');
  const frag = (name, slot) => (name ? fragmentsOf(name)[`${base}.${slot}`] : undefined);
  const each = (slot) => {
    const parts = names.map((n) => frag(n, slot)).filter((x) => x !== undefined);
    parts.forEach((p, i) => { if (i) out.push(''); out.push(...p); });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = /^<!-- profile:(\S+) -->$/.exec(line))) {
      const end = lines.indexOf('<!-- /profile -->', i + 1);
      if (end < 0) throw new Error(`テンプレート ${base}.md: <!-- profile:${m[1]} --> に対応する <!-- /profile --> が無い`);
      const only = names.length === 1 ? frag(names[0], m[1]) : undefined;
      out.push(...(only !== undefined ? only : lines.slice(i + 1, end)));
      i = end;
    } else if ((m = /^<!-- profiles:(\S+) -->$/.exec(line))) {
      each(m[1]);
    } else if ((m = /^<!-- profiles-when-mixed:(\S+) -->$/.exec(line))) {
      if (names.length > 1) each(m[1]);
    } else out.push(line);
  }
  return renumberLists(out).join('\n');
}

/** 行頭の番号付きの箇条書き (`1. `) を、見出しごとに 1 から振り直す (断片が出ない組で番号が飛ばないようにする) */
function renumberLists(lines) {
  let n = 0;
  return lines.map((line) => {
    if (/^#/.test(line)) { n = 0; return line; }
    const m = /^\d+\. /.exec(line);
    if (!m) return line;
    n += 1;
    return `${n}. ${line.slice(m[0].length)}`;
  });
}

/** 「依存の向き」の表の前置きの文。検査の道具は、機械チェックの決定 (checks.repo.arch) で決まる (書いていなければ、機械では検査しない) */
function archNote(adrs, tiers) {
  let selected;
  try { selected = repoArchSelection(collectChecks(adrs), tiers && tiers.length ? tiers : null); } catch { return ARCH_NOTE_DEFAULT; }
  const label = (v) => (v === 'dependency-cruiser' ? 'dependency-cruiser' : v === 'text' ? '文字ベースの検査 `scripts/arch-text-check.mjs`' : '決定の記録が決めた検査のコマンド');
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

function renderFile(templateBody, rules, basisLine, targets = [], adrRel = '../adr', opts = {}) {
  // opts: { base (ひな形の名前。.md なし), profiles (対象のティアの組の名前), fragmentsOf, archNote }
  const filled = opts.base ? applyProfileSlots(templateBody, opts.base, opts.profiles || [], opts.fragmentsOf || (() => ({}))) : templateBody;
  let body = filled.replace(/\s+$/, '').replace('<!-- rules:files -->', renderFileTable(targets));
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
  const profiles = loadProfiles();
  const fragmentCache = {};
  const fragmentsOf = (name) => (fragmentCache[name] ||= profiles[name] ? loadFragments(name) : {});
  const note = archNote(adrs, tiers);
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
    const content = renderFile(tpl, byScope[name], basisLine, targets, adrRel, { base: name.replace(/\.md$/, ''), profiles: profileScope(tiers, name), fragmentsOf, archNote: note });
    if (o.check) {
      if (!fs.existsSync(outFile) || fs.readFileSync(outFile, 'utf8') !== content) stale.push(name);
      continue;
    }
    fs.writeFileSync(outFile, content);
    written.push(name);
  }
  return { code: skipped.length || stale.length ? 1 : 0, written, skipped, stale, adrs: adrs.length, kinds };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  if (o.check) {
    for (const n of r.stale || []) console.log(`STALE ${path.join(o.out, n)}`);
    console.log(`genRules --check: ${(r.stale || []).length ? `${r.stale.length} stale` : 'up to date'}`);
    return r.code;
  }
  console.log(`genRules: ${r.written.length} files (kinds: ${(r.kinds || []).join(', ')}) from ${r.adrs || 0} ADRs${r.skipped && r.skipped.length ? `, skipped ${r.skipped.length} (hand-written; use --force)` : ''}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, scopeToFile, collectRules, presentKinds, renderFile, renderFileTable, renderDecisionRules, loadFragments, profileScope, applyProfileSlots, renumberLists, archNote, run };
