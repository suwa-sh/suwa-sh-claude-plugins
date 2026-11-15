// 依存の向きを文字で検査する (言語に依存しない。依存なし。node 18 以上):
//   node scripts/arch-text-check.mjs [--output text|json] [--cwd <repo>]
// 辺 (依存) は 2 通りで拾う: (a) 読み込み文を解決した辺、(b) 関数などの定義と、ほかのファイルでの同じ名前の参照。
// 決定の記録の規則 (forbidden / allowed) を辺の両端のパスに当て、禁止に当たれば exit 1。解決できない読み込み文も exit 1。
// --output json は dependency-cruiser の JSON の最小の形 ({modules: [{source, dependencies: [{resolved}]}], summary: {violations}})
import fs from 'node:fs';
import path from 'node:path';

const PLAN = null; // @@PLAN@@

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const output = opt('--output') || 'text';
if (!['text', 'json'].includes(output)) { console.error('--output は text か json'); process.exit(2); }
const root = path.resolve(opt('--cwd') || process.cwd());

const some = (res, p) => res.some((re) => re.test(p));
const stripQuotes = (s) => s.replace(/["']/g, '');
const isFile = (rel) => { try { return fs.statSync(path.join(root, rel)).isFile(); } catch { return false; } };

/** フォルダの下のファイル (フォルダからの相対パス。/ 区切り。名前順) */
function walk(dir, prefix = '', out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), rel, out);
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/** 行の残りから先頭の 1 語を取る (引用符と括弧の中の空白では切らない)。引用符は外す */
function firstWord(s) {
  let depth = 0;
  let quote = null;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") { if (c === "'") quote = null; else out += c; continue; }
    if (c === '\\' && i + 1 < s.length) { out += s[++i]; continue; }
    if (c === '"') { quote = quote ? null : '"'; continue; }
    if (c === "'" && !quote) { quote = "'"; continue; }
    if (!quote && depth === 0 && (/[\s;&|]/.test(c) || ')}]'.includes(c))) break;
    if ('({['.includes(c)) depth++;
    else if (')}]'.includes(c)) depth = Math.max(0, depth - 1);
    out += c;
  }
  return out;
}

/** 変数入りの読み込み先の、固定の末尾 (/a/b.sh の形)。先頭の . と .. は落とす。無ければ null */
function fixedTail(word) {
  const m = word.match(/(?:\/[A-Za-z0-9_.@+-]+)+$/);
  if (!m) return null;
  const segs = [];
  for (const s of m[0].split('/').filter(Boolean)) {
    if (s === '.') continue;
    if (s === '..') { segs.pop(); continue; }
    segs.push(s);
  }
  return segs.length ? `/${segs.join('/')}` : null;
}

// ---- ファイルを読む ----
const langs = {};
for (const [name, l] of Object.entries(PLAN.langs)) {
  langs[name] = {
    name,
    files: l.files.map((s) => new RegExp(s)),
    exclude: (l.exclude || []).map((s) => new RegExp(s)),
    comment: new RegExp(l.comment),
    definitions: l.definitions.map((s) => new RegExp(s)),
    reference: new RegExp(l.reference, 'g'),
    imports: l.imports.map((s) => new RegExp(s)),
    selfDir: (l.self_dir || []).map(stripQuotes).sort((a, b) => b.length - a.length),
    dynamic: new RegExp(l.dynamic),
    ignoreMarker: l.ignore_marker || null,
  };
}

const files = [];
const seen = new Set();
for (const tier of PLAN.tiers) {
  const lang = langs[tier.lang];
  for (const rel of walk(path.join(root, tier.dir))) {
    if (!some(lang.files, rel) || some(lang.exclude, rel)) continue;
    const p = `${tier.dir}/${rel}`;
    if (seen.has(p)) continue;
    seen.add(p);
    files.push({ path: p, tier: tier.id, lang, definitions: [], imports: [], code: [] });
  }
}
files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

let ignored = 0;
for (const f of files) {
  const lines = fs.readFileSync(path.join(root, f.path), 'utf8').split(/\r?\n/);
  let markedAbove = false;
  lines.forEach((text, i) => {
    const marked = Boolean(f.lang.ignoreMarker) && text.includes(f.lang.ignoreMarker);
    if (f.lang.comment.test(text)) { markedAbove = marked; return; }
    const line = i + 1;
    let hit = false;
    for (const re of f.lang.definitions) {
      const m = re.exec(text);
      if (m) { f.definitions.push({ name: m[1], line }); hit = true; break; }
    }
    for (const re of f.lang.imports) {
      const m = re.exec(text);
      if (!m) continue;
      hit = true;
      if (marked || markedAbove) ignored++;
      else f.imports.push({ line, word: firstWord(m[1]), text: text.trim() });
      break;
    }
    if (!hit) f.code.push({ line, text });
    markedAbove = false;
  });
}

// ---- 辺を拾う ----
const edges = []; // {from, to, line, kind: 'import' | 'ref', what}
const unresolved = []; // {file, line, text, reason}

/** 読み込み先を、リポのルートからのパスにする。解決できなければ {reason} */
function resolveImport(f, word) {
  const dir = path.posix.dirname(f.path);
  const self = f.lang.selfDir.find((s) => word.startsWith(s));
  const rest = self === undefined ? null : word.slice(self.length);
  if (rest !== null && !f.lang.dynamic.test(rest)) {
    const p = path.posix.normalize(path.posix.join(dir, `.${rest.startsWith('/') ? '' : '/'}${rest}`));
    return isFile(p) ? { to: p } : { reason: `自分のフォルダからの相対で見つからない (${p})` };
  }
  if (f.lang.dynamic.test(word)) {
    const tail = fixedTail(word);
    if (!tail) return { reason: '変数だけで、固定の末尾が無い' };
    const ends = (list) => list.filter((x) => `/${x.path}`.endsWith(tail)).map((x) => x.path);
    let hits = ends(files.filter((x) => x.tier === f.tier));
    if (!hits.length) hits = ends(files);
    if (hits.length === 1) return { to: hits[0] };
    return { reason: hits.length ? `末尾 ${tail} に合うファイルが ${hits.length} 件 (${hits.join(', ')})` : `末尾 ${tail} に合うファイルが無い` };
  }
  const tierDir = PLAN.tiers.find((t) => t.id === f.tier).dir;
  const candidates = path.isAbsolute(word)
    ? [path.relative(root, word).split(path.sep).join('/')]
    : [path.posix.join(dir, word), path.posix.normalize(word), path.posix.join(tierDir, word)];
  const found = candidates.map((c) => path.posix.normalize(c)).find(isFile);
  return found ? { to: found } : { reason: `ファイルが見つからない (${candidates.join(' / ')})` };
}

let importCount = 0;
for (const f of files) {
  for (const imp of f.imports) {
    importCount++;
    const r = resolveImport(f, imp.word);
    if (r.to) { if (r.to !== f.path) edges.push({ from: f.path, to: r.to, line: imp.line, kind: 'import', what: imp.word }); }
    else unresolved.push({ file: f.path, line: imp.line, text: imp.text, reason: r.reason });
  }
}

// 定義と参照: 名前を定義しているファイルが 1 つのときだけ辺にする (同じ名前が複数のファイルにあると、どれを指すか決められない)
const owners = new Map(); // `${言語}\0${名前}` → 定義しているファイルの集合
for (const f of files) {
  for (const d of f.definitions) {
    const k = `${f.lang.name}\u0000${d.name}`;
    if (!owners.has(k)) owners.set(k, new Set());
    owners.get(k).add(f.path);
  }
}
const ambiguous = new Set();
for (const f of files) {
  for (const { line, text } of f.code) {
    for (const name of new Set(text.match(f.lang.reference) || [])) {
      const own = owners.get(`${f.lang.name}\u0000${name}`);
      if (!own || own.has(f.path)) continue;
      if (own.size > 1) { ambiguous.add(name); continue; }
      edges.push({ from: f.path, to: [...own][0], line, kind: 'ref', what: name });
    }
  }
}

// ---- 規則に当てる ----
const compile = (r) => ({ ...r, fromRe: new RegExp(r.from), toRe: new RegExp(r.to) });
const forbidden = PLAN.rules.forbidden.map(compile);
const allowed = PLAN.rules.allowed.map(compile);
const hits = (r, e) => r.fromRe.test(e.from) && r.toRe.test(e.to);
const violations = []; // {severity, rule, comment, edge}
for (const e of edges) {
  for (const r of forbidden) if (hits(r, e)) violations.push({ severity: 'error', rule: r.name, comment: r.comment, edge: e });
  // 許可の一覧があるとき、どれにも当たらない辺は警告 (dependency-cruiser の allowed と同じ。落とさない)
  if (allowed.length && !allowed.some((r) => hits(r, e))) violations.push({ severity: 'warn', rule: 'not-in-allowed', comment: '許可の一覧に無い依存', edge: e });
}
const errors = violations.filter((v) => v.severity === 'error');
const failed = errors.length > 0 || unresolved.length > 0;

// ---- 出力 ----
const pairs = new Map(); // from → to → その辺の出どころ
for (const e of edges) {
  if (!pairs.has(e.from)) pairs.set(e.from, new Map());
  const m = pairs.get(e.from);
  if (!m.has(e.to)) m.set(e.to, []);
  m.get(e.to).push({ line: e.line, kind: e.kind, what: e.what });
}
const pairCount = [...pairs.values()].reduce((n, m) => n + m.size, 0);
const count = (kind) => edges.filter((e) => e.kind === kind).length;

if (output === 'json') {
  const bad = new Set(errors.map((v) => `${v.edge.from}\u0000${v.edge.to}`));
  const modules = files.map((f) => {
    const deps = [...(pairs.get(f.path) || new Map()).entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const dependencies = deps.map(([to, via]) => ({ resolved: to, module: to, valid: !bad.has(`${f.path}\u0000${to}`), via }));
    return { source: f.path, dependencies, valid: dependencies.every((d) => d.valid) };
  });
  const summary = {
    violations: violations.map((v) => ({ type: 'dependency', from: v.edge.from, to: v.edge.to, rule: { name: v.rule, severity: v.severity }, line: v.edge.line, kind: v.edge.kind, what: v.edge.what })),
    error: errors.length,
    warn: violations.length - errors.length,
    totalCruised: files.length,
    totalDependenciesCruised: pairCount,
    imports: { total: importCount, resolved: importCount - unresolved.length, ignored },
    unresolved,
    ambiguous: [...ambiguous].sort(),
  };
  console.log(JSON.stringify({ modules, summary }, null, 2));
} else {
  console.log(`arch-text-check: ファイル ${files.length} / 読み込み文 ${importCount} (解決 ${importCount - unresolved.length}・未解決 ${unresolved.length}・検査しない印 ${ignored}) / 辺 ${pairCount} 本 (読み込み ${count('import')} 件・参照 ${count('ref')} 件)`);
  if (ambiguous.size) console.log(`同じ名前の定義が複数のファイルにあり、参照を数えなかった名前: ${[...ambiguous].sort().join(', ')}`);
  for (const v of violations) {
    const e = v.edge;
    console.log(`${v.severity} ${v.rule}: ${e.from}:${e.line} → ${e.to} (${e.kind === 'import' ? '読み込み' : '参照'} ${e.what})${v.comment ? ` — ${v.comment}` : ''}`);
  }
  for (const u of unresolved) console.log(`error 解決できない読み込み文: ${u.file}:${u.line}: ${u.text} — ${u.reason}`);
  console.log(failed ? `arch-text-check: FAIL (規則の違反 ${errors.length} 件・解決できない読み込み文 ${unresolved.length} 件)` : 'arch-text-check: OK');
}
process.exit(failed ? 1 : 0);
