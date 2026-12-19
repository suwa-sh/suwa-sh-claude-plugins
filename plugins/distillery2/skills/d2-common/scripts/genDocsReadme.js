#!/usr/bin/env node
/**
 * genDocsReadme.js — docs/README.md (上流から下流まで辿るための入口) を既存の正本から決定論生成する
 *
 * 読者の問い 3 つに答える:
 *   1. どこに何があるか        → 段階 (要求 → 決定 → 基盤 → UC) の表
 *   2. この UC は上流のどれから来て、どこまでできたか → UC 一覧 (背骨): 要求 → シナリオ → 契約 → 画面 → as-built
 *   3. 決めたことは何か        → ADR 一覧、非機能、ルール、契約、C4 図
 *   4. 片付いていない課題は    → 件数と種類ごとの内訳だけ。一覧 docs/feedback/README.md (このスクリプトが丸ごと生成) → 課題ファイル、の段階で開く
 *
 * 振る舞い (distillery2 由来でない文書との共存):
 *   - 書くのは `<!-- distillery2:begin -->` 〜 `<!-- distillery2:end -->` の管理ブロックだけ。外は 1 文字も触らない。
 *     印の無い既存 README には末尾にブロックを足す。README が無ければ作る
 *   - docs/ 直下の知らないディレクトリ・ファイルは「distillery2 以外の文書」として名前と入口だけ列挙する (内容は要約しない)
 *   - 知っているディレクトリの中で参照しなかった md は、その節の「その他」に列挙する
 *   - 実在するものだけを載せる。ブロック内の相対リンク先が無ければ exit 1 (壊れたリンクを commit しない)
 *   - 段階が未着手なら「未着手」と 1 行書く (空の節を出さない)。時刻は書かない (同じ入力なら同じ出力)
 *
 * Usage: node genDocsReadme.js [--cwd <repo>] [--config .distillery/config.yaml] [--docs-root docs] [--check]
 *   --check: 生成結果が現在の README と一致するか (ドリフト検知。違えば exit 1、書き換えない)
 * npm 依存なし。共有ライブラリ (lib/yaml) のみ。
 */
'use strict';

const fs = require('node:fs');
const { replaceGeneratedFile } = require('./lib/replaceGeneratedFile');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseYaml } = require('./lib/yaml');
const { parseFeature } = require('./lib/gherkin');
const { scenariosOf, scenarioRoots } = require('./lib/scenarios');
const runState = require('./lib/runState');

const BEGIN = '<!-- distillery2:begin -->';
const END = '<!-- distillery2:end -->';
const NOTE = '<!-- この間は distillery2 (genDocsReadme.js) が生成する。手で書くものはこのブロックの外に置く -->';
/** distillery2 が作るディレクトリ (docs/ 直下)。これ以外は「distillery2 以外の文書」 */
const KNOWN_DIRS = ['input', 'requirements', 'nfr', 'adr', 'rules', 'foundation', 'design', 'as-built', 'feedback'];
const FEEDBACK_KINDS = [['requirement', '要求'], ['rule', 'ルール'], ['contract', '契約'], ['plugin', 'プラグイン']];
// プラグインへ持ち帰る課題 (還流で「直す場所がプラグイン側」と分かった課題。0.1.28)。還流の対象でなく、プラグインを直した人が消す
const PLUGIN_KIND = 'plugin';
const FEEDBACK_NOTE = '<!-- この一覧は distillery2 (genDocsReadme.js) が課題ファイルから生成する。手で書かない -->';

function cmpStr(a, b) { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; }
function readText(p) { return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; }
function readYaml(p) { const t = readText(p); return t == null ? null : parseYaml(t); }
function readJson(p) { const t = readText(p); if (t == null) return null; try { return JSON.parse(t); } catch { return null; } }
function mdEscape(s) { return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' '); }
function listDir(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readdirSync(p, { withFileTypes: true }).filter((e) => !isIgnored(path.join(p, e.name))).sort((a, b) => cmpStr(a.name, b.name));
}

// git が無視するパス (gitignore) は README に載せない。commit された README ではリンク切れになるため
// (0.1.22 の試し運転: docs/design/storybook-app/node_modules/** の README が 220 件載った)。
// collect() の最初に docs ディレクトリについて 1 回だけ問い合わせる。git が使えなければ node_modules だけ飛ばす
let ignoredPaths = [];
function isIgnored(abs) {
  if (abs.split(path.sep).includes('node_modules')) return true;
  return ignoredPaths.some((p) => abs === p || abs.startsWith(p + path.sep));
}
/** リンクしてよいか: 実在し、git に無視されていない (commit された README から辿れる) */
function present(abs) { return fs.existsSync(abs) && !isIgnored(abs); }

function loadIgnored(docsDir) {
  ignoredPaths = [];
  if (!fs.existsSync(docsDir)) return;
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--', '.'], { cwd: docsDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    ignoredPaths = out.split('\0').filter(Boolean).map((rel) => path.resolve(docsDir, rel.replace(/\/$/, '')));
  } catch { /* git リポでない・git が無い: node_modules だけ飛ばす */ }
}

/** YAML front matter → {data, body}。 */
function frontMatter(text) {
  const lines = String(text || '').split('\n');
  if (lines[0] !== '---') return { data: {}, body: text || '' };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { data: {}, body: text };
  return { data: parseYaml(lines.slice(1, end).join('\n')) || {}, body: lines.slice(end + 1).join('\n') };
}

/** 相対パスをセグメントごとに URL エンコードする (`#` や `?` を含む名前も正しく指す。`..` はそのまま)。 */
function encodeRel(rel) { return rel.split('/').map((seg) => (seg === '..' || seg === '.' ? seg : encodeURIComponent(seg))).join('/'); }

/** 相対リンク (README から見た) を作る。実在確認のため absolute も返す。 */
function makeLinker(readmeDir) {
  const links = [];
  return {
    to(absPath, label) {
      const rel = path.relative(readmeDir, absPath).split(path.sep).join('/');
      links.push({ rel, abs: absPath, label });
      return `[${mdEscape(label)}](${encodeRel(rel)})`;
    },
    links,
  };
}

// ---------------------------------------------------------------------------
// 収集
// ---------------------------------------------------------------------------

function collect(opts) {
  const cwd = opts.cwd;
  const config = readYaml(path.resolve(cwd, opts.config)) || {};
  const docsRoot = opts.docsRoot || config.docs_root || 'docs';
  const docsDir = path.resolve(cwd, docsRoot);
  loadIgnored(docsDir);
  const D = (...p) => path.join(docsDir, ...p);

  const overview = readJson(D('requirements', 'rdra', 'システム概要.json')) || {};
  const reqDoc = readYaml(D('requirements', 'requirements.yaml')) || {};
  const systemName = overview.system_name || reqDoc.system_name || path.basename(cwd);
  const specs = [];
  for (const r of reqDoc.requirements || []) for (const s of r.specifications || []) specs.push({ id: s.id, req: r.id, text: s.specification, criteria: (s.acceptance_criteria || []).length });

  const ucDoc = readYaml(D('requirements', 'use-cases.yaml')) || {};
  const ucs = (ucDoc.use_cases || ucDoc.ucs || []).slice();

  // features: @uc:<slug> タグ → ファイルとシナリオ数。置き場は実行設定の testing.scenarios から引く (既定は features/。lib/scenarios.js)
  const features = {};
  const scenarioDirs = scenarioRoots(scenariosOf(config));
  const walk = (dir) => {
    for (const e of listDir(dir)) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.feature')) {
        // feature タグは全シナリオに効き、シナリオ固有のタグはそのシナリオだけ。UC ごとに本数を数える
        const feature = parseFeature(fs.readFileSync(p, 'utf8'));
        const counts = {};
        for (const sc of feature.scenarios) {
          const slugs = new Set([...feature.tags, ...(sc.tags || [])].map((t) => (t.match(/^@uc:([A-Za-z0-9_-]+)$/) || [])[1]).filter(Boolean));
          for (const slug of slugs) counts[slug] = (counts[slug] || 0) + 1;
        }
        for (const slug of Object.keys(counts).sort(cmpStr)) (features[slug] = features[slug] || []).push({ path: p, scenarios: counts[slug] });
      }
    }
  };
  for (const d of scenarioDirs) walk(path.resolve(cwd, d));

  const contractsDoc = readJson(path.resolve(cwd, 'contracts', 'contracts.json')) || {};
  const ucIndex = readYaml(path.resolve(cwd, 'contracts', 'uc-index.yaml')) || {};
  const ucIndexBySlug = {};
  for (const u of ucIndex.ucs || []) if (u && u.slug) ucIndexBySlug[u.slug] = u;

  const screensDoc = readYaml(D('design', 'screens.yaml')) || {};
  const screensBySlug = {};
  for (const s of screensDoc.screens || []) for (const slug of (s.uc_slugs || (s.uc ? [s.uc] : []))) (screensBySlug[slug] = screensBySlug[slug] || []).push(s.name);

  const trace = readJson(D('as-built', '_system', 'traceability-index.json')) || { ucs: {} };

  const adrs = [];
  for (const e of listDir(D('adr'))) {
    if (!/^\d{4}-.*\.md$/.test(e.name)) continue;
    const { data } = frontMatter(fs.readFileSync(D('adr', e.name), 'utf8'));
    adrs.push({ file: e.name, id: data.id || e.name.slice(0, 4), title: data.title || e.name, status: data.status || '-' });
  }
  const nfr = readYaml(D('nfr', 'nfr-grade.yaml'));
  // nfr-grade.yaml: categories[] → subcategories[] → items[] → metrics[] (important: true が重要項目)
  let nfrCount = 0; let nfrImportant = 0;
  for (const c of (nfr && nfr.categories) || []) for (const sc of c.subcategories || []) for (const it of sc.items || []) for (const m of it.metrics || []) { nfrCount += 1; if (m.important) nfrImportant += 1; }
  const nfrModel = nfr && nfr.model_system ? (typeof nfr.model_system === 'object' ? nfr.model_system.type : nfr.model_system) : null;

  // 課題ファイル (docs/feedback/*.md。一覧の README.md は除く)
  const feedback = [];
  for (const e of listDir(D('feedback'))) {
    if (!e.isFile() || !e.name.endsWith('.md') || e.name === 'README.md') continue;
    const { data } = frontMatter(fs.readFileSync(D('feedback', e.name), 'utf8'));
    feedback.push({ file: e.name, kind: data.kind || '-', kind_original: data.kind_original || null, title: data.title || e.name, from_uc: data.from_uc || '-', stopped_count: Number(data.stopped_count || 0) });
  }
  const order = Object.fromEntries(FEEDBACK_KINDS.map(([k], i) => [k, i]));
  feedback.sort((a, b) => ((order[a.kind] ?? 9) - (order[b.kind] ?? 9)) || cmpStr(a.file, b.file));

  return { cwd, config, docsRoot, docsDir, D, systemName, overview, reqDoc, specs, ucs, features, scenarioDirs, contractsDoc, ucIndexBySlug, screensBySlug, screensDoc, trace, adrs, nfr, nfrCount, nfrImportant, nfrModel, feedback };
}

// ---------------------------------------------------------------------------
// 描画
// ---------------------------------------------------------------------------

function build(ctx) {
  const readmePath = ctx.D('README.md');
  const readmeDir = path.dirname(readmePath);
  const referenced = new Set(); // 参照した docs 配下の絶対パス (「その他」に載せない)
  const L0 = makeLinker(readmeDir);
  const L = { links: L0.links, to(abs, label) { referenced.add(abs); return L0.to(abs, label); } };
  const link = (abs, label) => (present(abs) ? L.to(abs, label) : null); // 任意 (無い・git に無視されているなら載せない)
  const must = (abs, label) => L.to(abs, label); // 正本が指す文書 (無ければリンク切れとして exit 1)
  const ref = link;
  const out = [];
  const { D } = ctx;

  out.push(BEGIN);
  out.push(NOTE);
  out.push('');
  out.push(`# ${ctx.systemName}`);
  out.push('');
  if (ctx.overview.system_overview) { out.push(`> ${mdEscape(ctx.overview.system_overview)}`); out.push(''); }

  // 1. 段階の表
  out.push('## どこに何があるか');
  out.push('');
  out.push('| 段階 | 決めること | 人が読む | 機械が読む (正本) |');
  out.push('|---|---|---|---|');
  const stage = (name, what, human, machine) => out.push(`| ${name} | ${what} | ${human.filter(Boolean).join('<br>') || '未着手'} | ${machine.filter(Boolean).join('<br>') || '-'} |`);
  const inputs = listDir(D('input')).filter((e) => e.isFile()).map((e) => ref(D('input', e.name), e.name));
  stage('入力', '初期要望', inputs, []);
  stage('① 要求', '要求・仕様・受入基準、業務と UC', [ref(D('requirements', 'requirements.md'), '要求仕様書 (USDM)'), ref(D('requirements', 'rdra', 'views', 'README.md'), 'RDRA の図解'), ref(D('requirements', '_review-summary.md'), '確認材料')], [ref(D('requirements', 'requirements.yaml'), 'requirements.yaml'), ref(D('requirements', 'use-cases.yaml'), 'use-cases.yaml'), ref(D('requirements', 'rdra'), 'rdra/')]);
  // 「決めること」に挙げたものは、無くても「未生成」と書く (どこにあるはずかを読者が探さなくて済むように)
  const c4 = ref(D('adr', 'architecture.md'), 'C4 図') || (ctx.adrs.length ? 'C4 図: 未生成 (d2-decide の `genArchitectureDoc.js` で `adr/architecture.md` に生成)' : null);
  stage('② 決定', '非機能グレード、ADR、C4 図', [ref(D('nfr', 'nfr-grade.md'), '非機能グレード表'), ref(D('adr', 'index.md'), 'ADR 一覧'), c4, ref(D('adr', '_review-summary.md'), '確認材料')], [ref(D('nfr', 'nfr-grade.yaml'), 'nfr-grade.yaml'), ref(D('adr'), 'adr/*.md の front matter')]);
  stage('③ 基盤', '開発ルール、契約、テスト基盤、画面部品', [ref(D('rules', 'index.md'), '開発ルール'), ref(D('foundation', 'conventions.md'), '基盤の決めごと'), ref(D('design', '_review-summary.md'), '画面設計 (流れ・状態・部品の役割)')], [ref(path.resolve(ctx.cwd, 'contracts', 'contracts.json'), 'contracts/'), ref(path.resolve(ctx.cwd, '.distillery', 'config.yaml'), '.distillery/config.yaml'), ref(D('design', 'screens.yaml'), 'screens.yaml')]);
  stage('④ UC', 'シナリオ、契約差分、実装、as-built', [ref(D('as-built', '_system', 'index.md'), 'as-built 一覧')], [...ctx.scenarioDirs.map((d) => ref(path.resolve(ctx.cwd, d), `${d}/`)), ref(D('as-built', '_system', 'traceability-index.json'), '追跡表')]);
  out.push('');

  // 2. UC 一覧 (背骨)
  out.push('## 業務と UC (上流から下流へ)');
  out.push('');
  if (!ctx.ucs.length) out.push('未着手 (要求の段階で `use-cases.yaml` が作られる)。');
  else {
    const specText = Object.fromEntries(ctx.specs.map((s) => [s.id, s]));
    const reqMd = D('requirements', 'requirements.md');
    const rows = ctx.ucs.slice().sort((a, b) => cmpStr(`${a.business}\u0000${a.buc}\u0000${a.uc}`, `${b.business}\u0000${b.buc}\u0000${b.uc}`));
    // 状態は 1 か所で決める (件数と状態列で同じ判定)。main マージ済み (use-cases.yaml の status: done。main マージ 3 で d2-run だけが書く) を追跡表より先に見る
    // (追跡表は as-built 段で main マージの前に作られ、main マージ済みの UC は必ず持つ。追跡表を先に見ると main マージしても表示が変わらない。0.1.32 実走 P6)
    // やり直し中 (runState.js reopen で run を退避し status を戻した UC) は、旧 run の追跡表より先に見る (追跡表は前の実装の記録のまま。0.1.35 R3)
    const reopened = new Set(runState.reopenedSlugs(ctx.cwd));
    const statusOf = (u) => {
      if (u.status === 'done') return 'main マージ済み';
      if (reopened.has(u.slug)) return 'やり直し中';
      const t = ctx.trace.ucs && ctx.trace.ucs[u.slug];
      if (t) return t.gates_complete && t.gates === 'pass' ? '実装済み (main マージ待ち)' : `実装中 (ゲート ${t.gates || '-'})`;
      return { planned: '未着手', in_progress: '実装中', blocked: '要求待ち' }[u.status] || (u.status || '-');
    };
    const delivered = rows.filter((u) => statusOf(u) === 'main マージ済み').length;
    const waitingDelivery = rows.filter((u) => statusOf(u) === '実装済み (main マージ待ち)').length;
    const blocked = rows.filter((u) => statusOf(u) === '要求待ち').length; // 状態列と同じ判定で数える (blocked でも追跡表があれば状態列は追跡表。差分レビュー 1 ラウンド目)
    out.push(`UC ${rows.length} 件 (main マージ済み ${delivered}、main マージ待ち ${waitingDelivery}、要求待ち ${blocked})。1 行で要求 → シナリオ → 契約 → 画面 → 実装の記録まで辿れる。`);
    if (present(reqMd)) out.push(`要求の列の SPEC は ${ref(reqMd, '要求仕様書')} の行。`);
    out.push('');
    out.push('| 業務 | UC | 状態 | 要求 | シナリオ | 契約 | 画面 | 実装の記録 |');
    out.push('|---|---|---|---|---|---|---|---|');
    let lastBiz = null;
    for (const u of rows) {
      const t = ctx.trace.ucs && ctx.trace.ucs[u.slug];
      const status = statusOf(u);
      const specs = (u.spec_ids || []).map((id) => (specText[id] ? `${id}` : id));
      const specCell = specs.length ? specs.join(', ') : 'なし';
      const feats = (ctx.features[u.slug] || []).map((f) => `${L.to(f.path, path.basename(f.path))} (${f.scenarios} 本)`);
      const ci = ctx.ucIndexBySlug[u.slug];
      const contractParts = [];
      if (ci) {
        const slice = path.resolve(ctx.cwd, 'contracts', 'generated', 'slices', u.slug, 'contract-slice.json');
        const ops = (ci.operations || []).join(', ');
        const label = [ops, (ci.messages || []).length ? `イベント ${ci.messages.length}` : '', (ci.tables || []).length ? `テーブル ${ci.tables.length}` : ''].filter(Boolean).join(' / ');
        contractParts.push(must(slice, label || 'slice')); // uc-index にある UC の slice は必須
      }
      const screens = ctx.screensBySlug[u.slug] || [];
      const asBuilt = t && t.as_built ? must(path.resolve(ctx.cwd, t.as_built, 'index.md'), 'index.md') : null; // 追跡表にある as-built は必須
      const biz = u.business === lastBiz ? '' : mdEscape(u.business);
      lastBiz = u.business;
      out.push(`| ${biz} | ${mdEscape(u.uc)} | ${status} | ${specCell} | ${feats.join('<br>') || '-'} | ${contractParts.join('<br>') || '-'} | ${screens.map((n) => `[${mdEscape(n)}](#画面)`).join('<br>') || '-'} | ${asBuilt || '-'} |`);
    }
    out.push('');
    const waiting = rows.filter((u) => statusOf(u) === '要求待ち' && u.no_spec_reason); // 件数・状態列と同じ判定 (差分レビュー 2 ラウンド目)
    if (waiting.length) {
      out.push('<details>');
      out.push(`<summary>要求待ちの理由 (${waiting.length})</summary>`);
      out.push('');
      for (const u of waiting) out.push(`- ${mdEscape(u.uc)}: ${mdEscape(u.no_spec_reason)}`);
      out.push('');
      out.push('</details>');
      out.push('');
    }
  }

  // 2.3 画面 (画面設計への入口。画面 → 道筋 → UC → 写真、部品の階層)
  const screenList = ctx.screensDoc.screens || [];
  if (screenList.length) {
    out.push('## 画面');
    out.push('');
    const designDoc = ref(D('design', '_review-summary.md'), '画面設計');
    out.push(`画面 ${screenList.length} 枚。${designDoc ? `画面の流れ・状態ごとの見本・部品の役割は ${designDoc}。` : ''}`);
    out.push('');
    const ucName = Object.fromEntries(ctx.ucs.map((u) => [u.slug, u.uc]));
    // 写真: 撮影済みの画面の状態 (screens-<画面>--<状態>.png。名前は Storybook の Story ID) から代表を 1 枚選ぶ。
    // 通常の状態 (default) があればそれ、無ければ screens.yaml の variants の順で最初に撮れているもの、それも無ければ名前順の最初
    const shotFiles = listDir(D('design', 'screenshots')).filter((e) => e.isFile() && e.name.endsWith('.png')).map((e) => e.name);
    const kebab = (v) => String(v).replace(/([a-z])([A-Z0-9])/g, '$1-$2').replace(/([0-9])([A-Za-z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase();
    const screenShot = (sc) => {
      const prefix = `screens-${String(sc.name || '').toLowerCase()}--`;
      const mine = shotFiles.filter((f) => f.startsWith(prefix));
      if (!mine.length) return null;
      const stateOf = (f) => f.slice(prefix.length, -'.png'.length);
      const byVariant = (sc.variants || []).map((v) => [v, mine.find((f) => stateOf(f) === kebab(v))]).find(([, f]) => f);
      const pick = mine.find((f) => stateOf(f) === 'default') ? ['通常の状態', `${prefix}default.png`]
        : byVariant ? [`状態: ${byVariant[0]}`, byVariant[1]]
        : [`状態: ${stateOf(mine[0])}`, mine[0]];
      return link(D('design', 'screenshots', pick[1]), pick[0]);
    };
    out.push('| 画面 | 道筋 | UC | 状態の見本 | 写真 |');
    out.push('|---|---|---|---|---|');
    for (const sc of screenList) {
      const slugs = sc.uc_slugs || (sc.uc ? [sc.uc] : []);
      const shot = screenShot(sc);
      out.push(`| ${mdEscape(sc.name)} | ${sc.route ? '`' + mdEscape(sc.route) + '`' : '-'} | ${slugs.map((x) => mdEscape(ucName[x] || x)).join('<br>') || (Array.isArray(sc.uc_slugs) ? '共通の画面' : '-')} | ${(sc.variants || []).length || '-'} | ${shot || '-'} |`);
    }
    out.push('');
    // 部品の階層: 取り込み後は packages/ui、取り込み前は Storybook アプリの中
    const uiRoot = [path.resolve(ctx.cwd, 'packages', 'ui'), D('design', 'storybook-app', 'src')].find((d) => fs.existsSync(path.join(d, 'components')));
    if (uiRoot) {
      const LAYERS = { domain: ['業務の部品', 1], layout: ['画面の枠', 2], ui: ['土台の部品', 3] };
      const names = (dir, strip) => listDir(dir).filter((e) => e.isFile() && /\.tsx$/.test(e.name) && (strip ? /\.stories\.tsx$/.test(e.name) : !/\.(stories|test)\.tsx$/.test(e.name))).map((e) => e.name.replace(strip || /\.tsx$/, ''));
      const rows = [];
      const stories = names(path.join(uiRoot, 'stories'), /\.stories\.tsx$/);
      if (stories.length) rows.push([0, '画面の見本', path.join(uiRoot, 'stories'), stories]);
      for (const e of listDir(path.join(uiRoot, 'components'))) {
        if (!e.isDirectory()) continue;
        const [label, order] = LAYERS[e.name] || [e.name, 9];
        const comps = names(path.join(uiRoot, 'components', e.name));
        if (comps.length) rows.push([order, label, path.join(uiRoot, 'components', e.name), comps]);
      }
      if (rows.length) {
        out.push('部品の階層 (上の段が下の段を使う。下の段ほど汎用):');
        out.push('');
        out.push('| 段 | 置き場 | 部品 |');
        out.push('|---|---|---|');
        for (const [, label, dir, comps] of rows.sort((a, b) => a[0] - b[0] || cmpStr(a[1], b[1]))) out.push(`| ${label} (${comps.length}) | ${L0.to(dir, path.relative(ctx.cwd, dir).split(path.sep).join('/') + '/')} | ${comps.map(mdEscape).join(' / ')} |`);
        out.push('');
      }
    }
    const more = [ref(D('design', 'screenshots', 'index.md'), '写真の一覧 (部品と画面の状態ごと)'), ref(D('design', 'screens.yaml'), '画面・UC・部品の対応表 (screens.yaml)')].filter(Boolean);
    for (const m of more) out.push(`- ${m}`);
    if (more.length) out.push('');
  }

  // 2.5 未処理の課題 (件数と内訳だけ。中身は一覧 → 課題ファイルの段階で開く)
  out.push('## 未処理の課題');
  out.push('');
  if (!ctx.feedback.length) out.push('未処理の課題なし。\n');
  else {
    const label = Object.fromEntries(FEEDBACK_KINDS);
    const counts = FEEDBACK_KINDS.map(([k, l]) => [l, ctx.feedback.filter((f) => f.kind === k).length]).filter(([, n]) => n);
    const other = ctx.feedback.filter((f) => !label[f.kind]).length;
    if (other) counts.push(['その他', other]);
    const stopped = ctx.feedback.filter((f) => f.stopped_count > 0).length;
    out.push(`${ctx.feedback.length} 件 (${counts.map(([l, n]) => `${l} ${n}`).join(' / ')}${stopped ? `。うち止まった課題 ${stopped}` : ''})。一覧: ${L.to(D('feedback', 'README.md'), 'feedback/README.md')}`);
    out.push('');
  }

  // 3. 決めたこと
  out.push('## 決めたこと');
  out.push('');
  if (ctx.adrs.length) {
    out.push('| ADR | 決定 | 状態 |');
    out.push('|---|---|---|');
    for (const a of ctx.adrs) out.push(`| ${ref(D('adr', a.file), String(a.id))} | ${mdEscape(a.title)} | ${a.status} |`);
    out.push('');
  } else out.push('ADR は未着手 (決定の段階で作られる)。\n');
  const decided = [];
  if (ctx.nfr) decided.push(`- 非機能: ${ref(D('nfr', 'nfr-grade.md'), '非機能グレード表') || ref(D('nfr', 'nfr-grade.yaml'), 'nfr-grade.yaml')} (モデルシステム ${mdEscape(ctx.nfrModel || '-')}、重要項目 ${ctx.nfrImportant} / ${ctx.nfrCount})。性能テストの閾値の出典`);
  if (present(D('adr', 'architecture.md'))) decided.push(`- 構成: ${ref(D('adr', 'architecture.md'), 'C4 図')} (決めたもの)。実態は ${ref(D('as-built', '_system', 'dependency-graph.md'), '依存グラフ') || 'as-built の依存グラフ'}`);
  if (present(D('rules', 'index.md'))) decided.push(`- 開発ルール: ${ref(D('rules', 'index.md'), '目次')}。実装時は common + 自ティア + testing だけ読む (生成物。直したい変更は ADR へ)`);
  if (present(D('foundation', 'conventions.md'))) decided.push(`- 基盤の決めごと: ${ref(D('foundation', 'conventions.md'), 'conventions.md')}。基盤の担当が、決定の記録に無い細部を決めて作ったことの記録 (機能の担当が頼る。手で書く文書)`);
  for (const l of decided) out.push(l);
  if (decided.length) out.push('');

  // 4. 契約
  out.push('## 契約');
  out.push('');
  const contracts = ctx.contractsDoc.contracts || [];
  if (contracts.length) {
    out.push('| 契約 | 種類 | 提供 | 利用 | 正本 |');
    out.push('|---|---|---|---|---|');
    for (const c of contracts) {
      const src = path.resolve(ctx.cwd, 'contracts', c.source || '');
      out.push(`| ${mdEscape(c.id)} | ${mdEscape(c.type)} | ${mdEscape(c.provider || '-')} | ${(c.consumers || []).map(mdEscape).join(', ') || '-'} | ${link(src, c.source || '-') || mdEscape(c.source || '-')} |`);
    }
    out.push('');
    const gen = path.resolve(ctx.cwd, 'contracts', 'generated');
    if (fs.existsSync(gen)) out.push(`生成物 (bundle、UC ごとの slice、契約テスト) は ${L.to(gen, 'contracts/generated/')}。API の一覧は ${ref(D('as-built', '_system', 'api-inventory.md'), 'api-inventory.md') || 'as-built に出る'}。`);
    out.push('');
  } else out.push('未着手 (基盤の段階で契約の骨格が作られる)。\n');

  // 5. 横断
  const sys = [['index.md', 'as-built 一覧'], ['api-inventory.md', 'API インベントリ'],['dependency-graph.md', '依存グラフ (実態)'], ['traceability-index.json', '追跡表 (機械向け)']]
    .map(([f, label]) => ref(D('as-built', '_system', f), label)).filter(Boolean);
  if (sys.length) {
    out.push('## 横断して見る');
    out.push('');
    for (const s of sys) out.push(`- ${s}`);
    out.push('');
  }

  // 6. 知っているディレクトリの中 (下位も) の、参照しなかった md。
  //    各階層の index.md / README.md が参照するもの (リンク、`x.md` の言及、`tier-<kind>.md` の雛形) は参照済み扱い
  const others = [];
  const collectRefs = (dir) => {
    for (const idx of ['index.md', 'README.md']) {
      const text = readText(path.join(dir, idx));
      if (!text) continue;
      for (const m of text.matchAll(/\]\(([^)#]+)\)|`([^`\s]+\.md)`/g)) {
        const target = m[1] || m[2];
        if (/^[a-z]+:/.test(target)) continue; // URL
        if (/<[^>]+>/.test(target)) {
          const re = new RegExp('^' + target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/<[^>]+>/g, '[^/]+') + '$');
          for (const e of listDir(dir)) if (e.isFile() && re.test(e.name)) referenced.add(path.join(dir, e.name));
          continue;
        }
        try { referenced.add(path.resolve(dir, decodeURI(target))); } catch { /* 壊れたリンクは無視 */ }
      }
    }
    for (const e of listDir(dir)) if (e.isDirectory()) collectRefs(path.join(dir, e.name));
  };
  const listUnreferenced = (dir, base) => {
    for (const e of listDir(dir)) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { listUnreferenced(abs, base); continue; }
      if (!e.name.endsWith('.md') || referenced.has(abs)) continue;
      if (['index.md', 'README.md'].includes(e.name) && referenced.has(abs)) continue;
      others.push(L.to(abs, path.relative(base, abs).split(path.sep).join('/')));
    }
  };
  for (const dir of KNOWN_DIRS) { if (fs.existsSync(D(dir))) { collectRefs(D(dir)); listUnreferenced(D(dir), ctx.docsDir); } }
  // 7. docs 直下の知らないもの
  const unknown = [];
  for (const e of listDir(ctx.docsDir)) {
    if (e.name === 'README.md' || KNOWN_DIRS.includes(e.name) || e.name.startsWith('.')) continue;
    const abs = D(e.name);
    if (e.isDirectory()) {
      const all = [];
      const walkAll = (d) => { for (const x of listDir(d)) { const q = path.join(d, x.name); if (x.isDirectory()) walkAll(q); else all.push(q); } };
      walkAll(abs);
      if (!all.length) continue; // 中身がすべて git に無視されている (commit すると消える) ディレクトリは載せない
      const entry = ['README.md', 'index.md'].map((n) => path.join(abs, n)).find((q) => fs.existsSync(q) && !isIgnored(q))
        || all.filter((q) => q.endsWith('.md')).sort(cmpStr)[0];
      const entryLabel = entry ? path.relative(abs, entry).split(path.sep).join('/') : null;
      unknown.push(`| ${mdEscape(e.name)}/ | ${entry ? L.to(entry, entryLabel) : L.to(abs, 'ディレクトリ')} | ${all.length} |`);
    } else unknown.push(`| ${L.to(abs, e.name)} | - | 1 |`);
  }
  if (others.length || unknown.length) {
    out.push('## distillery2 以外の文書');
    out.push('');
    out.push('distillery2 が生成しない文書。ここには名前だけを載せる (内容は要約しない。消さない)。');
    out.push('');
    if (unknown.length) {
      out.push('| 場所 | 入口 | ファイル数 |');
      out.push('|---|---|---|');
      for (const u of unknown) out.push(u);
      out.push('');
    }
    if (others.length) {
      out.push('distillery2 のディレクトリにある、上で参照していない文書:');
      out.push('');
      for (const o of others) out.push(`- ${o}`);
      out.push('');
    }
  }
  out.push(END);
  return { block: out.join('\n'), links: L.links, readmePath };
}

/**
 * 既存 README に管理ブロックを差し込む (外は触らない)。
 * 印が片方だけ / 逆順 / 複数のときは、外側の手書きを消す恐れがあるので書き換えずに throw する。
 */
function merge(existing, block) {
  if (existing == null || existing.trim() === '') return block + '\n';
  const begins = [...existing.matchAll(new RegExp(BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].map((m) => m.index);
  const ends = [...existing.matchAll(new RegExp(END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].map((m) => m.index);
  if (!begins.length && !ends.length) {
    const sep = existing.endsWith('\n') ? (existing.endsWith('\n\n') ? '' : '\n') : '\n\n';
    return existing + sep + block + '\n';
  }
  if (begins.length !== 1 || ends.length !== 1 || ends[0] < begins[0]) {
    throw new Error(`管理ブロックの印が壊れている (begin ${begins.length} 個、end ${ends.length} 個)。手で直してから再実行する: ${BEGIN} と ${END} を 1 組だけ、この順に置く`);
  }
  return existing.slice(0, begins[0]) + block + existing.slice(ends[0] + END.length);
}

/** 課題の一覧 docs/feedback/README.md の本文 (課題が 0 件なら null = 一覧を消す) */
function buildFeedbackIndex(ctx) {
  if (!ctx.feedback.length) return null;
  const label = Object.fromEntries(FEEDBACK_KINDS);
  const row = (f) => `| ${label[f.kind] || mdEscape(f.kind)} | [${mdEscape(f.title)}](${encodeRel(f.file)}) | ${mdEscape(f.from_uc)} | ${f.stopped_count || '-'} |`;
  const open = ctx.feedback.filter((f) => f.kind !== PLUGIN_KIND);
  const plugin = ctx.feedback.filter((f) => f.kind === PLUGIN_KIND);
  const out = [FEEDBACK_NOTE, '', '# 未処理の課題', '',
    '実装で見つかった上流 (要求・決定・契約) の穴。要求の課題は要求の段階が、ルール・契約の課題は還流が反映し、反映したら課題ファイルを削除する (中身は git の履歴に残る)。', ''];
  if (open.length) {
    out.push('| 種類 | 題名 | 出どころの UC | 止まった回数 |', '|---|---|---|---|');
    for (const f of open) out.push(row(f));
  } else out.push('要求・ルール・契約の課題なし。');
  if (plugin.length) {
    out.push('', '## プラグインへ持ち帰る課題', '',
      '還流で「直す場所は distillery2 (生成器・テンプレート・手順書) 側」と分かった課題。還流の対象ではなく、このリポジトリでは何もしない。プラグインを直したら人が課題ファイルを削除する。', '',
      '| 種類 | 題名 | 出どころの UC | 元の種類 |', '|---|---|---|---|');
    for (const f of plugin) out.push(`| ${label[f.kind]} | [${mdEscape(f.title)}](${encodeRel(f.file)}) | ${mdEscape(f.from_uc)} | ${label[f.kind_original] || mdEscape(f.kind_original || '-')} |`);
  }
  return `${out.join('\n')}\n`;
}

function run(opts) {
  const ctx = collect(opts);
  // 一覧を先に作る (docs/README.md がリンクし、「その他」の判定が一覧のリンクを参照済みとして読むため)
  const fbPath = ctx.D('feedback', 'README.md');
  const fbNext = buildFeedbackIndex(ctx);
  const fbExisting = readText(fbPath);
  const fbChanged = (fbNext || null) !== (fbExisting || null);
  if (!opts.check && fbChanged) {
    if (fbNext) { fs.mkdirSync(path.dirname(fbPath), { recursive: true }); replaceGeneratedFile(fbPath, fbNext); } else fs.rmSync(fbPath, { force: true });
  }
  const { block, links, readmePath } = build(ctx);
  // --check で一覧がまだ無いときは、一覧へのリンクを壊れたリンクと数えない (ドリフトとして報告する)
  const broken = links.filter((l) => !(opts.check && fbNext && l.abs === fbPath) && (!fs.existsSync(l.abs) || isIgnored(l.abs))).map((l) => l.rel);
  if (broken.length) {
    // README を書かずに止まるので、先に書いた一覧も元に戻す (中途半端な状態を残さない)
    if (!opts.check && fbChanged) { if (fbExisting != null) replaceGeneratedFile(fbPath, fbExisting); else fs.rmSync(fbPath, { force: true }); }
    return { code: 1, readmePath, broken, changed: false };
  }
  const existing = readText(readmePath);
  let next;
  try { next = merge(existing, block); } catch (e) {
    if (!opts.check && fbChanged) { if (fbExisting != null) replaceGeneratedFile(fbPath, fbExisting); else fs.rmSync(fbPath, { force: true }); }
    return { code: 1, readmePath, broken: [], changed: false, error: e.message };
  }
  const changed = existing !== next || fbChanged;
  if (opts.check) return { code: changed ? 1 : 0, readmePath, broken: [], changed };
  if (existing !== next) { fs.mkdirSync(path.dirname(readmePath), { recursive: true }); replaceGeneratedFile(readmePath, next); }
  return { code: 0, readmePath, broken: [], changed };
}

function parseArgs(argv) {
  const o = { cwd: process.cwd(), config: '.distillery/config.yaml', check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cwd') o.cwd = path.resolve(argv[++i]);
    else if (a === '--config') o.config = argv[++i];
    else if (a === '--docs-root') o.docsRoot = argv[++i];
    else if (a === '--check') o.check = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  const rel = path.relative(o.cwd, r.readmePath);
  if (r.error) { console.error(`${rel}: ${r.error}`); return 1; }
  if (r.broken.length) { console.error(`${rel}: リンク先が無い (${r.broken.length}): ${r.broken.join(', ')}`); return 1; }
  if (o.check) { console.log(r.changed ? `${rel}: 生成結果と一致しない (再生成が必要)` : `${rel}: 最新`); return r.code; }
  console.log(`${rel}: ${r.changed ? '更新' : '変更なし'}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { run, build, buildFeedbackIndex, collect, merge, BEGIN, END, KNOWN_DIRS, main };
