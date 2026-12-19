#!/usr/bin/env node
'use strict';
/**
 * importUi.js (F6) — d2-design の Storybook 出力を packages/ui へ取り込む
 *
 *   node importUi.js --from <design-out-dir> [--cwd <repo>]            取り込む
 *   node importUi.js --list-added [--cwd <repo>]                       機能が足した部品 (取り込みの一覧に無いファイル) を JSON 1 行で出す {dir, added[]}
 *   node importUi.js --from <design-out-dir> --adopt [--cwd <repo>]    機能が足した部品を、取り込み元 (画面部品の見本) へ同じパスで写す (取り込まない)。JSON 1 行 {adopted[], conflicts[]}
 *
 * - `--from` の src/ (components / tokens / stories と依存モジュール) を packages/ui/ へ実ファイル複製する。
 * - `packages/ui/.imported.yaml` に取り込み元とファイル一覧 (path + sha256) と basis を書く。
 * - 冪等: 再実行は取り込み直し。取り込み元が正なので packages/ui は上書きする (手編集は design 側に戻す)。
 * - 前回の `.imported.yaml` の一覧にあって取り込み元から消えたファイルは packages/ui からも消す (要求の差分の再取り込みで Story を消したとき。0.1.32 J2)。
 * - 一覧に無いファイルは、機能の担当が足した部品である (機能の中では、足すだけができる)。取り込み直しは、消さない・上書きしない。
 *   取り込み元が同じパスに違う中身を持つときは、何も書かずに exit 1 で止まる (機能が足した部品を黙って上書きしない)。
 *   見本へ戻すのは `--adopt` (次に画面部品を直すとき、担当を派遣する前に進行役が回す)。写した後の取り込みで、一覧に載る。
 *
 * v1 dist-impl-bootstrap P5 の実ファイル列挙方式を踏襲する (design-event.yaml には依存しない)。
 */
const fs = require('node:fs');
const { replaceGeneratedFile, isTemporaryOutput } = require('../../d2-common/scripts/lib/replaceGeneratedFile');
const path = require('node:path');
const crypto = require('node:crypto');
const { stamp, headerLine } = require('../../d2-common/scripts/lib/basis');
const { stringifyYaml, parseYaml } = require('../../d2-common/scripts/lib/yaml');

/** 共通の画面部品の置き場 (リポのルートから) と、取り込みの一覧のファイル名。置き場を引く側 (検査・手順) は、ここを読む */
const UI_DIR = 'packages/ui';
const MANIFEST = '.imported.yaml';

function parseArgs(argv) {
  const o = { cwd: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--from') o.from = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--list-added') o.listAdded = true;
    else if (a === '--adopt') o.adopt = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (!o.from && !o.listAdded) throw new Error('--from <design-out-dir> is required');
  return o;
}

/** 取り込みの一覧 (前回の取り込みの記録)。無いか壊れていれば null */
function readManifest(uiDir) {
  const manifestPath = path.join(uiDir, MANIFEST);
  if (!fs.existsSync(manifestPath)) return null;
  try { return parseYaml(fs.readFileSync(manifestPath, 'utf8').split('\n').filter(l => !l.startsWith('#')).join('\n')); } catch { return null; /* 壊れた manifest は無視して作り直す */ }
}
const listedPaths = (manifest) => new Set(((manifest && Array.isArray(manifest.files)) ? manifest.files : []).map((f) => f && f.path).filter((p) => typeof p === 'string').map((p) => p.split(path.sep).join('/')));

/**
 * 機能が足した部品 (置き場の下にあって、取り込みの一覧に無いファイル。置き場からの相対パス)。
 * 取り込みが自分で書くファイル (一覧・package.json・CSS の入口) と、依存の導入が作るフォルダ・隠しフォルダは数えない。
 * 取り込みの一覧が無い (まだ取り込んでいない) ときは、足した部品と見分けられないので空を返す。
 * 数えるのは通常のファイルだけ (lstat で確かめ、実体のパスが置き場の中にあること)。symlink は辿らず、symlinks に分けて返す:
 * symlink を足すと、置き場の外のファイル (秘密情報など) が一覧に載り、見本へ写ってしまう
 */
function scanAdded(cwd) {
  const uiDir = path.resolve(cwd, UI_DIR);
  if (uiDirProblem(cwd)) return { added: [], symlinks: ['.'] };
  const manifest = fs.existsSync(uiDir) ? readManifest(uiDir) : null;
  if (!manifest) return { added: [], symlinks: [] };
  const base = fs.realpathSync(uiDir);
  const symlinks = [];
  const listed = listedPaths(manifest);
  const own = new Set([MANIFEST, 'package.json', ENTRY_CSS]);
  const out = [];
  const visit = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(uiDir, abs).split(path.sep).join('/');
      const st = fs.lstatSync(abs);
      // symlink は、ファイルでもフォルダでも辿らない (一覧に載っている取り込み済みのパスは、取り込みの側が扱う)
      if (st.isSymbolicLink()) { if (!own.has(rel) && !listed.has(rel)) symlinks.push(rel); continue; }
      if (st.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) visit(abs); continue; }
      if (!st.isFile() || own.has(rel) || listed.has(rel) || isTemporaryOutput(e.name)) continue;
      // 実体のパスが置き場の中にあること (途中のフォルダの付け替えで、外へ出ていない)
      if (!fs.realpathSync(abs).startsWith(base + path.sep)) { symlinks.push(rel); continue; }
      out.push(rel);
    }
  };
  visit(uiDir);
  return { added: out.sort(), symlinks: symlinks.sort() };
}
/** 機能が足した部品 (通常のファイルだけ)。symlink は入らない (scanAdded の symlinks) */
function addedFiles(cwd) { return scanAdded(cwd).added; }

/**
 * 置き場そのもの (と、リポのルートからそこまでのフォルダ) が symlink で別の場所を指していれば、その理由を返す。問題が無ければ null。
 * 置き場の中のファイルだけを確かめても、置き場ごと外を指していれば、読み書きはすべて外になる
 */
function uiDirProblem(cwd) {
  const uiDir = path.resolve(cwd, UI_DIR);
  if (!fs.existsSync(uiDir)) { try { fs.lstatSync(uiDir); return `${UI_DIR} が、先の無い symlink`; } catch { return null; } }
  const want = path.join(fs.realpathSync(cwd), UI_DIR);
  return fs.realpathSync(uiDir) === want ? null : `${UI_DIR} が、symlink で別の場所を指している`;
}
/**
 * 取り込み元が symlink で別の場所を指していれば、その理由を返す。問題が無ければ null。列挙・読み取り・書き込みの前に確かめる:
 * - 取り込み元のルート (リポの中のパスで渡されたとき。リポのルートからそこまでのフォルダを含む)
 * - 取り込むフォルダ (src/)
 * - ルート直下の tokens/ (src/ の外から取り込むフォルダ)
 */
function sourceDirProblem(cwd, fromRoot, srcDir) {
  const base = fs.realpathSync(fromRoot);
  const rel = path.relative(cwd, fromRoot);
  const inRepo = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  if (inRepo && base !== path.join(fs.realpathSync(cwd), rel)) return `取り込み元 (${rel.split(path.sep).join('/')}) が、symlink で別の場所を指している`;
  const real = fs.realpathSync(srcDir);
  if (real !== base && real !== path.join(base, path.relative(fromRoot, srcDir))) return `取り込み元の ${path.relative(fromRoot, srcDir) || '.'} が、symlink で別の場所を指している`;
  let tokens = null;
  try { tokens = fs.lstatSync(path.join(fromRoot, 'tokens')); } catch { tokens = null; }
  if (tokens && tokens.isSymbolicLink()) return '取り込み元の tokens が、symlink で別の場所を指している';
  return null;
}

/** 取り込み元のうち、取り込むファイルを置くフォルダ (src/ があれば src/) */
function sourceDir(cwd, from) {
  const fromRoot = path.resolve(cwd, from);
  const hasSrc = fs.existsSync(path.join(fromRoot, 'src'));
  return { fromRoot, hasSrc, srcDir: hasSrc ? path.join(fromRoot, 'src') : fromRoot };
}

/**
 * 機能が足した部品を、取り込み元 (画面部品の見本) へ同じパスで写す。取り込みはしない。
 * 見本の側に同じパスで違う中身があれば、何も写さずに止まる (conflicts)。同じ中身なら、写し済みとして数えない。
 * 足した部品に symlink があれば、何も写さずに止まる (symlinks)。見本の側の写し先が通常のファイルでない (symlink など) ときも、その先へ書かずに conflicts に入れる
 */
function adopt(o) {
  const { fromRoot, srcDir } = sourceDir(o.cwd, o.from);
  if (!fs.existsSync(srcDir)) return { code: 1, adopted: [], conflicts: [], error: `source not found: ${srcDir}` };
  const srcProblem = sourceDirProblem(o.cwd, fromRoot, srcDir);
  if (srcProblem) return { code: 1, adopted: [], conflicts: [], error: srcProblem };
  const uiDir = path.resolve(o.cwd, UI_DIR);
  const todo = [];
  const conflicts = [];
  const scan = scanAdded(o.cwd);
  if (scan.symlinks.length) return { code: 1, adopted: [], conflicts: [], symlinks: scan.symlinks };
  const srcBase = fs.realpathSync(srcDir);
  for (const rel of scan.added) {
    const buf = fs.readFileSync(path.join(uiDir, rel));
    const dst = path.join(srcDir, rel);
    // 写し先の親のフォルダが、見本の外へ出ていないこと (途中のフォルダが symlink なら、読まない・書かない)。写し先が在っても無くても、先に確かめる
    let parent = path.dirname(dst);
    while (!fs.existsSync(parent)) parent = path.dirname(parent);
    const real = fs.realpathSync(parent);
    if (real !== srcBase && !real.startsWith(srcBase + path.sep)) { conflicts.push(rel); continue; }
    let st = null;
    try { st = fs.lstatSync(dst); } catch { st = null; }
    if (!st) todo.push({ rel, buf, dst });
    else if (!st.isFile() || !fs.readFileSync(dst).equals(buf)) conflicts.push(rel);
  }
  if (conflicts.length) return { code: 1, adopted: [], conflicts };
  for (const t of todo) { fs.mkdirSync(path.dirname(t.dst), { recursive: true }); replaceGeneratedFile(t.dst, t.buf); }
  return { code: 0, adopted: todo.map((t) => t.rel), conflicts: [] };
}

function walk(dir, base, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, base, files);
    else if (!entry.isFile() || !isTemporaryOutput(entry.name)) files.push(path.relative(base, p));
  }
  return files;
}

function run(o) {
  const { fromRoot, hasSrc, srcDir } = sourceDir(o.cwd, o.from);
  if (!fs.existsSync(srcDir)) { console.error(`source not found: ${srcDir}`); return { code: 1 }; }
  const uiDir = path.resolve(o.cwd, UI_DIR);
  const before = uiDirProblem(o.cwd) || sourceDirProblem(o.cwd, fromRoot, srcDir);
  if (before) return { code: 1, symlinks: [before] };
  fs.mkdirSync(uiDir, { recursive: true });
  // 作った後にも確かめる (途中のフォルダ packages が symlink だと、作る前には分からない)
  const after = uiDirProblem(o.cwd);
  if (after) return { code: 1, symlinks: [after] };
  const manifestPath = path.join(uiDir, MANIFEST);
  const prev = readManifest(uiDir);

  // 取り込む (絶対パス, packages/ui 内の相対パス) の一覧を作る。src/ を基本に取り込む。
  const tasks = walk(srcDir, srcDir, []).sort().map((rel) => ({ abs: path.join(srcDir, rel), rel }));

  // 防御的措置: src/ レイアウトで、トークンが src/ の外 (storybook-app 直下の tokens/) に
  // 置かれた場合も取りこぼさないよう、ルート直下の tokens/ を tokens/ 配下として取り込む。
  // (正は src/tokens/。src/tokens/ が既にあればそちらを優先し、重複はスキップする。)
  if (hasSrc) {
    const rootTokens = path.join(fromRoot, 'tokens');
    if (fs.existsSync(rootTokens) && fs.statSync(rootTokens).isDirectory()) {
      const seen = new Set(tasks.map((t) => t.rel));
      for (const sub of walk(rootTokens, rootTokens, []).sort()) {
        const rel = path.join('tokens', sub);
        if (!seen.has(rel)) tasks.push({ abs: path.join(rootTokens, sub), rel });
      }
    }
  }

  // symlink を辿らない: 取り込み元の symlink (見本の外を読む)、取り込み先と自分で書くファイルの symlink・通常のファイルでないもの (置き場の外を読み書きする)、
  // 途中のフォルダが置き場の外へ出るものがあれば、何も書かずに止まる
  {
    const uiBase = fs.realpathSync(uiDir);
    // 取り込み元の境界: src/ と tokens/ が symlink でなければ、取り込み元のルートの実体。symlink なら、その下のファイルはすべて境界の外になる
    const fromBase = fs.realpathSync(fromRoot);
    const bad = [];
    const outside = (dst) => {
      let st = null;
      try { st = fs.lstatSync(dst); } catch { st = null; }
      if (st) return !st.isFile() || !fs.realpathSync(dst).startsWith(uiBase + path.sep);
      let parent = path.dirname(dst);
      while (!fs.existsSync(parent)) parent = path.dirname(parent);
      const real = fs.realpathSync(parent);
      return real !== uiBase && !real.startsWith(uiBase + path.sep);
    };
    for (const { abs, rel } of tasks) {
      const key = rel.split(path.sep).join('/');
      // 取り込み元は、通常のファイルで、実体が取り込み元のフォルダの中にあること (src/ や tokens/ のフォルダごと symlink で外を指す形も通さない)
      const sst = fs.lstatSync(abs);
      if (sst.isSymbolicLink() || !sst.isFile() || !fs.realpathSync(abs).startsWith(fromBase + path.sep)) bad.push(`取り込み元: ${key}`);
      else if (outside(path.join(uiDir, rel))) bad.push(`取り込み先: ${key}`);
    }
    for (const own of [MANIFEST, 'package.json', ENTRY_CSS]) if (outside(path.join(uiDir, own))) bad.push(`取り込み先: ${own}`);
    if (bad.length) return { code: 1, symlinks: bad };
  }

  // 機能が足した部品 (前回の一覧に無いのに、置き場に在るファイル) と同じパスに、取り込み元が違う中身を持つなら、何も書かずに止まる
  if (prev) {
    const listed = listedPaths(prev);
    const collisions = tasks.filter(({ abs, rel }) => {
      const key = rel.split(path.sep).join('/');
      const dst = path.join(uiDir, rel);
      return !listed.has(key) && fs.existsSync(dst) && fs.statSync(dst).isFile() && !fs.readFileSync(dst).equals(fs.readFileSync(abs));
    }).map((t) => t.rel.split(path.sep).join('/'));
    if (collisions.length) return { code: 1, collisions };
  }

  const files = [];
  for (const { abs, rel } of tasks) {
    const buf = fs.readFileSync(abs);
    const dst = path.join(uiDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    replaceGeneratedFile(dst, buf);
    files.push({ path: rel, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
  }
  // 前回取り込んだのに今回の取り込み元に無いファイルを消す (空になったディレクトリも)。一覧に無いファイル (手で置いたもの) は触らない
  const now = new Set(files.map(f => f.path));
  const removed = [];
  // 一覧は追跡ファイルなので、消すのは packages/ui の中の実ファイルに限る (`..`・絶対パス・symlink で外に出る項目は消さない)
  const base = fs.realpathSync(uiDir);
  for (const f of (prev && Array.isArray(prev.files)) ? prev.files : []) {
    const rel = f && typeof f.path === 'string' ? f.path : null;
    if (!rel || now.has(rel) || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) continue;
    const dst = path.resolve(uiDir, rel);
    let real;
    try { real = fs.realpathSync(dst); } catch { continue; }
    if (!real.startsWith(base + path.sep) || !fs.lstatSync(dst).isFile()) continue;
    fs.rmSync(real, { force: true });
    removed.push(rel);
    let d = path.dirname(real);
    while (d.startsWith(base + path.sep) && fs.existsSync(d) && fs.readdirSync(d).length === 0) { fs.rmdirSync(d); d = path.dirname(d); }
  }
  // npm workspace として解決できるよう packages/ui/package.json を書く (@repo/ui)。
  // main はエントリを推定する (index.ts(x) があればそれ、無ければ最初の components 実体)。
  const relPaths = files.map(f => f.path);
  // story・テストは入口にしない (名前順の先頭の *.stories.tsx が main になった。0.3.0 の実地確認 3 起動目)
  const source = (p) => /\.(t|j)sx?$/.test(p) && !/\.(stories|test|spec)\.(t|j)sx?$/.test(p) && !p.endsWith('.d.ts');
  const entry = ['index.ts', 'index.tsx', 'index.js'].find(e => relPaths.includes(e))
    || relPaths.find(p => p.startsWith('components/') && source(p))
    || relPaths.find(source)
    || 'index.ts';
  // 既存の package.json は管理キー (name/type/main) だけ更新し、手編集した設定 (exports 等) を保持する (指摘 6)。
  const uiPkgPath = path.join(uiDir, 'package.json');
  // module・types も入口にそろえる (main だけ直すと前回の入口が残る。0.3.0 の実地確認 3 起動目)
  const managed = { name: '@repo/ui', type: 'module', main: entry, module: entry, types: entry };
  let uiPkg = null;
  if (fs.existsSync(uiPkgPath)) {
    try { uiPkg = JSON.parse(fs.readFileSync(uiPkgPath, 'utf8')); } catch { uiPkg = null; }
  }
  if (uiPkg && typeof uiPkg === 'object' && !Array.isArray(uiPkg)) {
    Object.assign(uiPkg, managed);
  } else {
    uiPkg = { name: '@repo/ui', version: '0.0.0', private: true, type: 'module', main: entry, module: entry, types: entry };
  }
  replaceGeneratedFile(uiPkgPath, JSON.stringify(uiPkg, null, 2) + '\n');

  // 取り込み内容のハッシュ (ファイル一覧 path+sha256 から導出)。内容が同じなら imported_at を据え置き、
  // 同じ入力での再実行が .imported.yaml をバイト一致させる (指摘 7)。
  const contentSha256 = crypto.createHash('sha256')
    .update(files.map(f => `${f.path}:${f.sha256}`).join('\n')).digest('hex');
  let importedAt = new Date().toISOString();
  if (prev && prev.content_sha256 === contentSha256 && typeof prev.imported_at === 'string') importedAt = prev.imported_at;
  const basisLine = headerLine(stamp({ design: o.from }, o.cwd));
  const manifest = { basis: basisLine.replace(/^basis:\s*/, ''), from: o.from, imported_at: importedAt, entry, content_sha256: contentSha256, files };
  replaceGeneratedFile(manifestPath, `# ${basisLine}\n` + stringifyYaml(manifest));
  const css = writeEntryCss(uiDir, relPaths);
  return { code: 0, count: files.length, entry, removed, css: css.msg, format: formatUi(o.cwd) };
}

/**
 * 画面のスタイルの入口が読む CSS の入口を packages/ui/entry.css に書く (0.3.0)。画面のスタイルの入口からここを読む結線は、基盤の担当が作る。
 * d2-design の Tailwind の CSS の置き場は版や構成で変わる (src/app/globals.css・src/styles/globals.css) ので、
 * 取り込んだ CSS のうち `@import "tailwindcss"` を持つ 1 本を探して指す。0 本・2 本以上なら書かずに報告する
 */
const ENTRY_CSS = 'entry.css';
function writeEntryCss(uiDir, relPaths) {
  // 取り込み元が同じ名前のファイルを持つと入口を書けない (中身が Tailwind の入口になっている保証も無い)。使わずに報告する
  if (relPaths.includes(ENTRY_CSS)) return { ok: false, msg: `none (取り込み元に ${ENTRY_CSS} がある。名前がぶつかるので d2-design 側で名前を変える)` };
  // コメントの中の @import は数えない
  const found = relPaths.filter((p) => p.endsWith('.css') && /@import\s+["']tailwindcss["']/.test(fs.readFileSync(path.join(uiDir, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
  const dst = path.join(uiDir, ENTRY_CSS);
  if (found.length !== 1) {
    if (fs.existsSync(dst)) fs.rmSync(dst);
    return { ok: false, msg: found.length ? `none (Tailwind の CSS が ${found.length} 本: ${found.join(', ')})` : 'none (Tailwind の CSS が無い)' };
  }
  const rel = found[0].split(path.sep).join('/');
  // @source で packages/ui を Tailwind に走査させる。画面の build は画面のティアのフォルダで回り、Tailwind が自動で見るのはその中だけなので、
  // 部品にだけ書いたクラスが出ない (d2-design の CSS が @source を持たないとき。0.3.0 の確認で実測)。
  // Tailwind 固有の at-rule だが、ここ (packages/ui) はティアの biome lint の外で、リポ全体のゲート (biome format・qlty) は通る (実測)
  replaceGeneratedFile(dst, `/* distillery2 importUi.js が書いた画面部品の CSS の入口 (取り込みのたびに書き直す)。画面のスタイルの入口はここを読む */\n@import "./${rel}";\n@source "./";\n`);
  return { ok: true, msg: `entry.css → ${rel}` };
}

/**
 * 取り込んだ部品をリポの biome で整形する (0.3.0)。d2-design の出力は biome の書式にそろっておらず、
 * リポ全体の format (`npx biome format .`) で落ちる (会議室の予約の実地確認で実測)。
 * 取り込み元が正なので、取り込みのたびに整形し直す (.imported.yaml の sha256 は取り込み元の値のまま)。
 * biome が入っていなければ (npm install の前) 飛ばす。整形できない (構文の誤り) ときは報告だけしてゲートに任せる
 */
function formatUi(cwd) {
  const bin = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'biome.cmd' : 'biome');
  if (!fs.existsSync(bin)) return 'skipped (biome が無い)';
  const r = require('node:child_process').spawnSync(bin, ['format', '--write', '--no-errors-on-unmatched', UI_DIR], { cwd, encoding: 'utf8' });
  return r.status === 0 ? 'formatted' : `failed (exit ${r.status}): ${String(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' / ')}`;
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const SYMLINK_MSG = (list) => `importUi: 機能が足した部品に symlink がある (辿らない。置き場の外のファイルを読まない・見本へ写さない): ${list.join(', ')}。通常のファイルに置き換えるか、消してから回し直す`;
  if (o.listAdded) {
    const s = scanAdded(o.cwd);
    console.log(JSON.stringify({ dir: UI_DIR, added: s.added, ...(s.symlinks.length ? { symlinks: s.symlinks } : {}) }));
    if (s.symlinks.length) { console.error(SYMLINK_MSG(s.symlinks)); return 1; }
    return 0;
  }
  if (o.adopt) {
    const a = adopt(o);
    console.log(JSON.stringify(a));
    if (a.symlinks && a.symlinks.length) console.error(SYMLINK_MSG(a.symlinks));
    if (a.error) console.error(`importUi: ${a.error} (何も写していない)`);
    if (a.conflicts.length) console.error(`importUi: 画面部品の見本に、機能が足した部品と同じパスで違う中身がある (写していない): ${a.conflicts.join(', ')}。どちらを残すかを決めて、中身をそろえてから回し直す`);
    return a.code;
  }
  const r = run(o);
  if (r.symlinks) console.error(`importUi: symlink か、通常のファイルでないものがある (辿らない。何も書いていない): ${r.symlinks.join(', ')}。通常のファイルに置き換えてから回し直す`);
  if (r.collisions) console.error(`importUi: 取り込み元が、機能が足した部品 (取り込みの一覧に無いファイル) と同じパスに違う中身を持つ (何も書いていない): ${r.collisions.join(', ')}。機能が足した部品を見本へ写す (--adopt) か、どちらを残すかを決めて中身をそろえてから回し直す`);
  if (r.code === 0) console.log(`importUi: ${r.count} files → packages/ui${r.removed.length ? ` (removed ${r.removed.length}: ${r.removed.join(', ')})` : ''} css: ${r.css} format: ${r.format}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, run, adopt, addedFiles, scanAdded, ENTRY_CSS, UI_DIR, MANIFEST };
