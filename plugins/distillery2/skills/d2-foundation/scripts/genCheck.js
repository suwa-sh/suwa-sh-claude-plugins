#!/usr/bin/env node
'use strict';
/**
 * genCheck.js — 機械チェックの一括実行 scripts/check.mjs と、コミットのときの hook .githooks/commit-msg を生成する (0.3.0)
 *
 *   node genCheck.js [--cwd <repo>] [--config .distillery/config.yaml] [--check]
 *
 * 観点は 6 つ: generate (生成物の鮮度) / format / lint / build / test / security。リポ全体 (文書類・設定) とティアごと (ソース) に当てる。
 * コマンドは config (genConfig が機械チェックの ADR から作る) と、生成物の表 (d2-common/scripts/lib/generators.js) から埋め込む。
 * 生成した check.mjs は依存なし (node だけ): `node scripts/check.mjs --mode ci|hook [--only <観点>] [--no-codegen]`
 *   ci   : 全ティア・全観点 (test は単体・契約・機能のシナリオ・受入、security は依存の脆弱性と SAST と秘密情報)
 *          シナリオと受入は、ゲートと同じコマンド (設定の commands.uc_bdd / acceptance_*) を、機能ごとに {slug} を入れて回す。
 *          機能の一覧は、機能のシナリオの置き場 (設定の testing.scenarios.uc) にあるファイルの、タグ @uc:<slug> から取る
 *          (基盤の見本のシナリオも同じ置き場にあるので回る)。タグが 1 つも無ければ落とす
 *          (基盤は見本のシナリオを必ず置くので、基盤ができた後にタグが 0 なのは、シナリオのファイルかタグが消えたとき。黙って通すと、シナリオを 1 本も回さない CI が通る)。
 *          取り込み済みの機能 (完了の記録 .distillery/runs/<slug>/stages/deliver.done.yaml がある) のタグが欠けていても落とす
 *          (見本のタグが残っていると「タグが 0」にならない)。
 *          受入基準 0 件と明示した機能は、機能単位の受入を理由付きで対象外にする。対象が全件 0 件ならリポ全体の受入も回さない。
 *          設定にコマンドが無い観点は回さない (既定のコマンドは持たない)
 *   hook : コミットするファイルに関わるものだけ (変えたティアの format・lint・build・単体テスト、文書類の format・lint、生成物の鮮度、秘密情報)
 * generate が見るもの (0.5.0):
 *   - distillery2 が作る生成物 (契約のまとめと切り出し・開発ルール・依存の向きの検査の設定・決定の索引・一括チェック自身・入口の文書) の鮮度。
 *     契約テスト・移行ファイル・契約からのコードは担当が書くファイルなので、作り直して比べない
 *   - 決定の記録の生成のコマンド (設定の commands.generate。契約からのコードなど): ci で回し、作業ツリーに差分が出たら落とす。
 *     --no-codegen を付けると回さない (ゲート runGates.js が、ほかの検査と重ならないように自分で先に回す)
 * テスト用の DB (設定の test_db。0.5.0): ci では、DB の契約のまとめがあれば、契約テストとシナリオの前に 空の DB を用意する → 移行を流す を回し、
 *   最後に止める。用意・移行・契約テスト・シナリオに、同じ接続先の環境変数を渡す
 * hook は .githooks/commit-msg から呼ぶ。d2-run の commit (件名が impl( / req( / req: / decide: / foundation: / precheck( / feedback: / feedback( か、
 * 件名が feat: で trailer に UC-Slug: と Gates: がある main マージの squash) は回さない (d2-run は runGates で記録付きのゲートを回す。scaffold の red の commit を止めない)。
 * hook は git config core.hooksPath .githooks で入れる (このスクリプトが回す。clone した人はルートの package.json の prepare で入る)。
 * generate が使う distillery2 のスクリプトの場所: 環境変数 D2_SKILLS (明示したものが最優先) → インストール済みのプラグイン
 * (その commit = installed_plugins.json の gitCommitSha が、.distillery/distillery2.lock.json の commit と同じときだけ。lock に commit が無ければ比べない)
 * → (ci) lock の repo と commit を .distillery/logs/d2-plugin/<commit> に取る (そこに既にあれば、それを使う)。
 * どれも無ければ ci は落ち、hook は「確かめられない」と出して通す。
 * 入っている版が lock と違うときに使わないのは、別の版の生成器で比べると、生成物が古くなくても鮮度の検査が落ちるため
 * (一括チェックを作った版と、鮮度を確かめる版をそろえる)。
 * --check: 書かずに、生成物 (check.mjs と commit-msg) が今の config と違えば exit 1。.distillery/distillery2.lock.json は比べない (プラグインの版で変わる)
 * プラグインの commit を決められないとき (プラグインが git の写しでもインストール済みでもない場所にある) は、何も書かずに exit 2 で止まる
 * (commit の無い lock を書くと、CI が generate のためのプラグインを取れず、生成物の鮮度の検査が必ず落ちる)。
 * 固定の写しを使うときは、環境変数 D2_PLUGIN_COMMIT で、公開済みの commit (40 桁) を渡す。
 */
const fs = require('node:fs');
const { replaceGeneratedFile } = require('../../d2-common/scripts/lib/replaceGeneratedFile');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { hasAcceptanceIds, hasNoAcceptance, uniqueUseCasesBySlug } = require('../../d2-common/scripts/lib/acceptance');
const { generatorsFor } = require('../../d2-common/scripts/lib/generators');
const { tiersOf } = require('../../d2-common/scripts/lib/tierPaths');
const { scenariosOf, templateGlob, staticRoot, globToRe, effectiveTags } = require('../../d2-common/scripts/lib/scenarios');
const { KINDS, DB_CONTRACT_TYPES } = require('../../d2-contract/scripts/lib/contractKinds');

const SKILLS_ROOT = path.resolve(__dirname, '..', '..');
const PLUGIN_REPO = 'https://github.com/suwa-sh/suwa-sh-claude-plugins.git';
const PLUGIN_PATH = 'plugins/distillery2/skills';
const D2_SUBJECTS = ['impl(', 'req(', 'req: ', 'decide: ', 'foundation: ', 'precheck(', 'feedback: ', 'feedback('];

function parseArgs(argv) {
  const o = { cwd: process.cwd(), config: '.distillery/config.yaml', check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cwd') o.cwd = path.resolve(argv[++i]);
    else if (a === '--config') o.config = argv[++i];
    else if (a === '--check') o.check = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 終了コードだけで判定するコマンドを一括チェック用に整える。
 *  - 標準出力をレポートへ書く形 (シェルの `>{report}`) は落とす (結果を画面に出す)
 *  - 残った {report} はそのまま残す。一括チェックが回すときに、管理外の置き場 (リポのルートの .distillery/logs/check/ の下の絶対パス) に置き換える。
 *    道具ごとの引数は読まない・落とさない・足さない (言語ごとの決まりをプラグインに持たない。0.5.0)。
 *    レポートをファイルに書く道具は画面に何も出さないことがあるので、落ちたときは一括チェックがレポートの末尾を画面に出す
 */
function stripReport(cmd) {
  return String(cmd)
    .replace(/\s*>\s*\{report\}/g, '')
    .trim();
}

/**
 * コミットに含まれても「全ティアの検査」にしないファイル (リポのルートからの相対パスの正規表現)。
 * hook は、ティアのフォルダの外のファイルが 1 つでもコミットに入れば、全ティアを検査する (共有のコード・ルートの設定・実行設定は、
 * どのティアにも効きうる。言語ごとの「これを変えたら全ティア」の一覧は持たない。0.5.0)。文書のフォルダ (設定の docs_root) だけは、ティアの検査に効かないので外す
 */
function allTiersExcept(config) {
  const docs = String(config.docs_root || 'docs').replace(/^\.\//, '').replace(/\/+$/, '');
  return [`^${escapeRe(docs)}/`];
}

/** config から一括チェックの計画 (check.mjs に埋め込む JSON) を作る */
function buildPlan(config) {
  const cmds = config.commands || {};
  const providers = new Set((config.contracts || []).map((c) => c.provider).filter(Boolean));
  const tiers = (config.tiers || []).map((t) => {
    const c = t.commands || {};
    const dir = String(t.dir || `apps/${t.id}`).replace(/\/$/, '');
    const provider = providers.has(t.id) || (t.provides || []).length > 0;
    // テストが 0 件のティアの扱いは、決定の記録のコマンドのまま (0 件で落とさない指定が要るなら、決定の記録のコマンドに書く)
    return {
      id: t.id, dir,
      format: c.format_check ? stripReport(c.format_check) : null,
      lint: c.lint ? stripReport(c.lint) : null,
      build: c.build ? stripReport(c.build) : (c.typecheck ? stripReport(c.typecheck) : null),
      unit: c.unit ? stripReport(c.unit) : null,
      contract: provider && c.contract ? stripReport(c.contract) : null,
      security: c.security ? stripReport(c.security) : null,
    };
  });
  // シナリオと受入: ゲートと同じコマンドを、機能ごとに {slug} を入れて回す ({slug} は一括チェックが回すときに入れる)。
  // 設定にコマンドが無い観点 (決定の記録で none) は回さない。既定のコマンドは持たない
  const acceptance = [];
  if (cmds.acceptance_api) acceptance.push({ name: 'acceptance', cmd: stripReport(cmds.acceptance_api) });
  if (config.capabilities && config.capabilities.browser && cmds.acceptance_browser) acceptance.push({ name: 'acceptance-browser', cmd: stripReport(cmds.acceptance_browser) });
  // 機能の一覧の取り先: 機能のシナリオの置き場 (受入のシナリオの置き場は除く)
  const layout = scenariosOf(config);
  const ucGlob = templateGlob(layout.uc);
  const features = { place: layout.uc, root: staticRoot(ucGlob), include: globToRe(ucGlob).source, exclude: layout.acceptance.map((g) => globToRe(g).source) };
  // テスト用の DB。DB の契約のまとめ (表があるときだけ作られる) があれば、ci のテストの前に用意と移行を回す
  const db = config.test_db && typeof config.test_db === 'object' ? config.test_db : null;
  const testDb = db && db.prepare && db.migrate ? {
    prepare: db.prepare, migrate: db.migrate, stop: db.stop || null, env: db.env || {},
    when_exists: KINDS.filter((k) => DB_CONTRACT_TYPES.includes(k.type)).map((k) => `contracts/generated/${k.bundleFile}`),
  } : null;
  return {
    tiers,
    repo: { generate: cmds.generate || null, format: cmds.format || null, lint: cmds.quality || null, arch_test: cmds.arch_test ? stripReport(cmds.arch_test) : null, secrets: cmds.secrets || null },
    test_db: testDb,
    scenarios: { use_cases: path.join(config.docs_root || 'docs', 'requirements', 'use-cases.yaml'), uc_bdd: cmds.uc_bdd?.trim() || null, uc_bdd_report: config.reports?.uc_bdd || null, acceptance, features, acceptance_places: layout.acceptance.map((g) => ({ place: g, root: staticRoot(g), include: globToRe(g).source, exclude: [] })) },
    // ティアのフォルダの外を変えたら全ティア (ここに当たるファイルを除く)
    all_tiers_except: allTiersExcept(config),
    generators: generatorsFor(tiersOf(config), scenariosOf(config)).map((g) => ({ id: g.id, inputs: g.inputs.map((r) => r.source), outputs: g.outputs.map((r) => r.source), needs: g.needs || null, required: Boolean(g.required), check: g.check })),
    plugin: { repo: PLUGIN_REPO, path: PLUGIN_PATH },
  };
}

const HEADER = '// generated by distillery2 genCheck.js — 生成物。手で直さない (.distillery/config.yaml と機械チェックの ADR から作り直す)';

/** check.mjs の本文 (依存なし。node 18 以上) */
function renderCheck(plan) {
  return `#!/usr/bin/env node
${HEADER}
// 機械チェックの一括実行: node scripts/check.mjs --mode ci|hook [--only generate|format|lint|build|test|security] [--no-codegen]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 生成物は Node.js だけで動くように、共有 YAML パーサと UC の判定を埋め込む。
const { parseYaml } = (() => {
  const module = { exports: {} };
${fs.readFileSync(require.resolve('../../d2-common/scripts/lib/yaml'), 'utf8').trimEnd()}
  return module.exports;
})();
${hasAcceptanceIds.toString()}
${hasNoAcceptance.toString()}
${uniqueUseCasesBySlug.toString()}
const { summarizeScenarioReport } = (() => {
  const module = { exports: {} };
${plan.scenarios.uc_bdd?.includes('{report}') ? fs.readFileSync(require.resolve('../../d2-common/scripts/lib/testReport'), 'utf8').trimEnd() : ''}
  return module.exports;
})();

const PLAN = ${JSON.stringify(plan, null, 2)};
const ASPECTS = ['generate', 'format', 'lint', 'build', 'test', 'security'];

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const mode = opt('--mode') || 'ci';
const only = opt('--only');
const noCodegen = args.includes('--no-codegen');
if (!['ci', 'hook'].includes(mode)) { console.error('--mode は ci か hook'); process.exit(2); }
if (only && !ASPECTS.includes(only)) { console.error(\`--only は \${ASPECTS.join(' / ')}\`); process.exit(2); }
const root = fs.realpathSync(process.cwd());
const scriptRoot = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
if (scriptRoot !== root) {
  console.error(\`一括チェックは対象リポのルートで実行してください: \${scriptRoot} (現在: \${root})。そのルートの node scripts/check.mjs --mode \${mode} を使ってください\`);
  process.exit(2);
}

const q = (s) => \`'\${String(s).replace(/'/g, \`'\\\\''\`)}'\`;
const results = [];
// コマンドに残った {report} (レポートの出力先) は、管理外の置き場の絶対パスにする。
// 絶対パスにするのは、コマンドが別のフォルダへ移って回っても、追跡されないファイルをティアの中に残さないため
const reportDir = path.join(root, '.distillery', 'logs', 'check');
const reportOf = (aspect, name) => path.join(reportDir, \`\${aspect}-\${name}\`.replace(/[^A-Za-z0-9._-]+/g, '-'));
function withReport(aspect, name, cmd) {
  if (!cmd.includes('{report}')) return cmd;
  fs.mkdirSync(reportDir, { recursive: true });
  fs.rmSync(reportOf(aspect, name), { force: true });
  return cmd.replace(/\\{report\\}/g, () => q(reportOf(aspect, name)));
}
function scenarioReportProblem(file) {
  let summary;
  try {
    summary = summarizeScenarioReport(fs.readFileSync(file, 'utf8'), PLAN.scenarios.uc_bdd_report);
  } catch {}
  if (!summary) return '機能のシナリオのレポートが書かれていないか読めない';
  if (summary.total === 0) return 'タグに当たる機能のシナリオが 0 本';
  return summary.passed > 0 ? null : '通った機能のシナリオが 0 本 (保留とスキップは数えない)';
}
function step(aspect, name, rawCmd, { skip = null, env = null, countScenarios = false } = {}) {
  if (only && aspect !== only) return false;
  if (skip) { results.push({ aspect, name, status: 'skip', note: skip }); console.log(\`[\${aspect}] \${name}: skip (\${skip})\`); return false; }
  const cmd = withReport(aspect, name, rawCmd);
  console.log(\`[\${aspect}] \${name}: \${cmd}\`);
  const r = spawnSync(cmd, { shell: true, stdio: 'inherit', env: env ? { ...process.env, ...env } : process.env });
  const report = rawCmd.includes('{report}') ? reportOf(aspect, name) : null;
  const note = r.status === 0 && countScenarios && report ? scenarioReportProblem(report) : null;
  const ok = r.status === 0 && note === null;
  results.push({ aspect, name, status: ok ? 'pass' : 'fail', ...(note ? { note } : {}) });
  if (!ok) {
    console.log(\`[\${aspect}] \${name}: FAIL (\${note || "exit " + r.status})\`);
    // レポートをファイルに書くコマンドは、画面に何も出さないことがある。落ちたときは、レポートの末尾を画面に出す
    if (report && fs.existsSync(report) && fs.statSync(report).isFile()) console.log(\`[\${aspect}] \${name}: レポートの末尾 (\${report})\\n\${fs.readFileSync(report, 'utf8').slice(-4000)}\`);
  }
  return ok;
}
// 作業ツリー全体の tree の ID (無視するファイルを除く。追跡していないファイルも含む)。git のリポでなければ null
function worktreeTree() {
  const git = (a, env = null) => spawnSync('git', a, { encoding: 'utf8', env: env ? { ...process.env, ...env } : process.env });
  const indexPath = git(['rev-parse', '--git-path', 'index']);
  if (indexPath.status !== 0) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-index-'));
  try {
    const idx = path.join(tmp, 'index');
    if (fs.existsSync(indexPath.stdout.trim())) fs.copyFileSync(indexPath.stdout.trim(), idx);
    if (git(['add', '-A'], { GIT_INDEX_FILE: idx }).status !== 0) return null;
    const tree = git(['write-tree'], { GIT_INDEX_FILE: idx });
    return tree.status === 0 ? tree.stdout.trim() : null;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// コミットするファイル (hook)。ci は全部
const staged = mode === 'hook'
  ? spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMRD', '-z'], { encoding: 'utf8' }).stdout.split('\\0').filter(Boolean)
  : null;
const present = staged ? staged.filter((f) => fs.existsSync(f)) : null;
if (mode === 'hook' && !staged.length) { console.log('コミットするファイルが無い'); process.exit(0); }
// 検査は作業ツリーの内容を読む。ステージした内容と作業ツリーが違うファイルがあると、検査した内容とコミットする内容が食い違うので止める
if (mode === 'hook') {
  const unstaged = new Set(spawnSync('git', ['diff', '--name-only', '-z'], { encoding: 'utf8' }).stdout.split('\\0').filter(Boolean));
  const partial = staged.filter((f) => unstaged.has(f));
  if (partial.length) { console.log(\`ステージした内容と作業ツリーの内容が違うファイルがある (検査した内容とコミットする内容を揃える。すべてステージするか、変更を退避してからコミットする): \${partial.join(', ')}\`); process.exit(1); }
}
const inTier = (f) => PLAN.tiers.some((t) => f.startsWith(\`\${t.dir}/\`));
// ティアのフォルダの外 (共有のコード・ルートの設定・実行設定など) が変われば全ティア。文書だけの変更は数えない
const allTiers = !staged || staged.some((f) => !inTier(f) && !PLAN.all_tiers_except.some((re) => new RegExp(re).test(f)));
const tiers = PLAN.tiers.filter((t) => allTiers || staged.some((f) => f === t.dir || f.startsWith(\`\${t.dir}/\`)));
// リポ全体の整形と lint に渡すファイル: ティアの外のファイルと、その観点のコマンドを持たないティアのファイル
// (整形と lint をリポ全体の道具に任せる構成では、ティアの中の変更もリポ全体のコマンドが見る)
const tierOf = (f) => PLAN.tiers.find((t) => f.startsWith(\`\${t.dir}/\`));
const repoFilesFor = (aspect) => (present ? present.filter((f) => { const t = tierOf(f); return !t || !t[aspect]; }) : null);
const forFiles = (cmd, files) => \`\${cmd.replace(/\\s--all\\b/, '')} \${files.map(q).join(' ')}\`;

// 機能の一覧: 機能のシナリオの置き場にあるファイルの、タグ @uc:<slug> (Feature のタグと Scenario のタグ。タグの行は @ で始まる。doc string の中は読まない)。
// 基盤の見本のシナリオも同じ置き場にあるので入る。受入のシナリオの置き場だけにあるタグ (まだ実装していない機能) は入らない
const DOC_FENCES = ['"'.repeat(3), String.fromCharCode(96).repeat(3)];
// 取り込み済みの機能の slug: 完了の記録 (.distillery/runs/<slug>/stages/deliver.done.yaml。main マージ済みの正) があるもの
function deliveredSlugs() {
  const base = path.join('.distillery', 'runs');
  let names;
  try { names = fs.readdirSync(base); } catch { return []; }
  return names.filter((s) => fs.existsSync(path.join(base, s, 'stages', 'deliver.done.yaml'))).sort();
}
function acceptanceExemptions() {
  const file = PLAN.scenarios.use_cases;
  if (!fs.existsSync(file)) return new Map();
  const doc = parseYaml(fs.readFileSync(file, 'utf8'));
  const reasons = new Map();
  for (const [slug, uc] of uniqueUseCasesBySlug(doc)) {
    if (hasNoAcceptance(uc)) reasons.set(slug, uc.no_acceptance_reason.trim());
  }
  return reasons;
}
const featureSlugs = () => tagSlugs(PLAN.scenarios.features);
// need: このタグを持つシナリオが属する機能だけを数える (機能のシナリオのファイルに置いた受入のシナリオ = @acceptance)。
// シナリオのタグ = Feature のタグ (最初のタグのかたまり) + そのシナリオの直前のタグのかたまり。
// (Feature の見出しとタグだけが残ったファイルを、受入があると数えない)。見出しは、語の直後にコロン (英語と日本語)。
// 取り込み済みの機能のシナリオを数えるときは、アウトラインに例のデータ行があることも確かめる。
const SCENARIO_HEAD = /^(Scenario Outline|Scenario Template|Scenario|Example|シナリオアウトライン|シナリオテンプレート|シナリオテンプレ|シナリオ|テンプレ):/;
const OUTLINE_HEAD = /^(Scenario Outline|Scenario Template|シナリオアウトライン|シナリオテンプレート|シナリオテンプレ|テンプレ):/;
const EXAMPLES_HEAD = /^(Examples|Scenarios|例|サンプル):/;
${effectiveTags.toString()}
function tagSlugs(f, { need, scenariosOnly = false } = {}) {
  const includeLooseTags = !need && !scenariosOnly;
  const include = new RegExp(f.include);
  const exclude = f.exclude.map((s) => new RegExp(s));
  const found = new Set();
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(rel || '.', { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const p = rel ? \`\${rel}/\${e.name}\` : e.name;
      if (e.isDirectory()) { walk(p); continue; }
      if (!include.test(p) || exclude.some((re) => re.test(p))) continue;
      let doc = null;
      let featureTags = null;
      let pending = [];
      let outlineTags = null;
      let exampleRows = null;
      const add = (tags) => { for (const t of tags) if (t.startsWith('@uc:')) found.add(t.slice(4)); };
      for (const raw of fs.readFileSync(p, 'utf8').split('\\n')) {
        const line = raw.trim();
        const fence = DOC_FENCES.find((x) => line.startsWith(x)) || null;
        if (doc) { if (fence === doc) doc = null; continue; }
        if (fence) { doc = fence; continue; }
        if (!line || line.startsWith('#')) continue;
        // タグの行: 空白の後の # から後ろはコメント。空白なしで続けて書いたタグ (@a@b) も分ける
        if (line.startsWith('@')) { pending.push(...line.replace(/\\s+#.*$/, '').split(/\\s+|(?=@)/).filter(Boolean)); continue; }
        if (featureTags === null) { featureTags = pending; if (includeLooseTags) add(pending); pending = []; continue; }
        if (SCENARIO_HEAD.test(line)) {
          const tags = effectiveTags({ tags: featureTags }, { tags: pending });
          outlineTags = scenariosOnly && OUTLINE_HEAD.test(line) ? tags : null;
          exampleRows = null;
          if (!outlineTags && (!need || tags.includes(need))) add(tags);
          pending = [];
          continue;
        }
        if (/^(Rule|Background|ルール|背景):/.test(line)) outlineTags = null;
        if (EXAMPLES_HEAD.test(line)) {
          exampleRows = outlineTags ? 0 : null;
          pending = [];
        }
        if (outlineTags && exampleRows !== null && line.startsWith('|') && line.endsWith('|')) {
          if (++exampleRows === 2 && (!need || outlineTags.includes(need))) add(outlineTags);
        }
        // そのほかの見出し (Rule など) の前のタグ
        if (pending.length) { if (includeLooseTags) add(pending); pending = []; }
      }
      if (includeLooseTags) add(pending);
    }
  };
  walk(f.root);
  const all = [...found].sort();
  const valid = (s) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s);
  return { slugs: all.filter(valid), invalid: all.filter((s) => !valid(s)) };
}

// generate: 生成物の鮮度。distillery2 のスクリプトの場所を探す
let skillsWhy = 'D2_SKILLS で場所を渡す';
function findSkills() {
  if (process.env.D2_SKILLS && fs.existsSync(process.env.D2_SKILLS)) return process.env.D2_SKILLS;
  // 一括チェックを作ったときのプラグインの commit (lock)。入っているプラグインは、同じ commit のときだけ使う
  // (別の版の生成器で比べると、生成物が古くなくても鮮度の検査が落ちる)。lock に commit が無ければ比べられないので、入っているものを使う
  let lock = null;
  try { lock = JSON.parse(fs.readFileSync('.distillery/distillery2.lock.json', 'utf8')); } catch {}
  const want = lock && lock.commit ? String(lock.commit) : null;
  let otherVersion = null;
  try {
    const ip = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
    for (const [k, v] of Object.entries(ip.plugins || {})) {
      if (!k.startsWith('distillery2@')) continue;
      for (const e of Array.isArray(v) ? v : [v]) {
        const p = path.join(e.installPath, 'skills');
        if (!fs.existsSync(p)) continue;
        if (!want || e.gitCommitSha === want) return p;
        otherVersion = String(e.gitCommitSha || e.version || '不明');
      }
    }
  } catch {}
  if (mode !== 'ci') {
    if (otherVersion) skillsWhy = \`入っているプラグインの版 (\${otherVersion}) が、一括チェックを作ったときの版 (.distillery/distillery2.lock.json の commit \${want}) と違う。同じ版の場所を D2_SKILLS で渡す\`;
    return null;
  }
  // CI (プラグインが入っていない環境) と、入っている版が違う機械: 一括チェックを作ったときのプラグインの commit を、プラグインのリポから取る
  if (!lock || !lock.commit) { skillsWhy = '.distillery/distillery2.lock.json が無いか、プラグインの commit が記録されていない (一括チェックを作り直してコミットする)'; return null; }
  const dir = path.join('.distillery', 'logs', 'd2-plugin', lock.commit);
  if (!fs.existsSync(path.join(dir, lock.path || PLAN.plugin.path))) {
    fs.mkdirSync(dir, { recursive: true });
    const g = (a) => spawnSync('git', a, { cwd: dir, stdio: 'inherit' }).status === 0;
    if (!(g(['init', '-q']) && g(['fetch', '-q', '--depth', '1', lock.repo || PLAN.plugin.repo, lock.commit]) && g(['checkout', '-q', 'FETCH_HEAD']))) {
      fs.rmSync(dir, { recursive: true, force: true });
      skillsWhy = \`プラグインの commit \${lock.commit} を \${lock.repo || PLAN.plugin.repo} から取れない (公開されていない commit で一括チェックを作っていないか。公開済みの版のプラグインで作り直してコミットする)\`;
      return null;
    }
  }
  return path.resolve(dir, lock.path || PLAN.plugin.path);
}
if (!only || only === 'generate') {
  const touched = PLAN.generators.filter((g) => !staged || staged.some((f) => [...g.inputs, ...g.outputs].some((re) => new RegExp(re).test(f))));
  // 要る入力が無い項目は飛ばす。ただし必須の項目 (一括チェック自身。config が無いと鮮度を確かめられない) は落とす
  for (const g of touched.filter((x) => x.required && x.needs && !fs.existsSync(x.needs))) { results.push({ aspect: 'generate', name: g.id, status: 'fail', note: \`\${g.needs} が無い\` }); console.log(\`[generate] \${g.id}: FAIL (\${g.needs} が無い)\`); }
  const runnable = touched.filter((g) => !g.needs || fs.existsSync(g.needs));
  const skills = runnable.length ? findSkills() : null;
  for (const g of runnable) {
    if (!skills) { mode === 'ci' ? results.push({ aspect: 'generate', name: g.id, status: 'fail', note: 'distillery2 のスクリプトが無い' }) : null; console.log(\`[generate] \${g.id}: \${mode === 'ci' ? 'FAIL' : 'skip'} (distillery2 のスクリプトが見つからない。\${skillsWhy})\`); continue; }
    for (const c of g.check) step('generate', g.id, ['node', ...c.map((a) => a.replace('<skills>', skills))].map(q).join(' '));
  }
  // 浅い clone (履歴の一部だけ) では、生成物に書いた基準の commit を git の履歴から引けず、鮮度の検査が必ず落ちる。落ちた理由に添える
  const staleGen = results.filter((r) => r.aspect === 'generate' && r.status === 'fail' && !r.note);
  if (staleGen.length && spawnSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' }).stdout.trim() === 'true') {
    const note = '浅い clone (履歴の一部だけを取ったリポ) では、生成物の基準の commit を git の履歴から引けないので、鮮度の検査が落ちる。全履歴を取ってから回す (CI の定義の、リポを取り出す手順で全履歴を取る)';
    for (const r of staleGen) r.note = note;
    console.log(\`[generate] \${note}\`);
  }
  // 決定の記録の生成のコマンド (契約からのコードなど): 回した後に作業ツリーに差分が出たら、コミットされている生成物が古い。
  // hook では回さない (コミットするファイルと関係なくリポ全体を書き換えうる。ゲートと CI が確かめる)
  if (PLAN.repo.generate && !noCodegen) {
    if (mode !== 'ci') step('generate', 'codegen', PLAN.repo.generate, { skip: '生成のコマンドは ci とゲートで確かめる' });
    else {
      const before = worktreeTree();
      if (step('generate', 'codegen', PLAN.repo.generate) && before) {
        const after = worktreeTree();
        if (after && after !== before) {
          const changed = spawnSync('git', ['-c', 'core.quotepath=off', 'diff-tree', '-r', '--name-only', before, after], { encoding: 'utf8' }).stdout.split('\\n').filter(Boolean);
          results[results.length - 1] = { aspect: 'generate', name: 'codegen', status: 'fail', note: \`生成のコマンドで差分が出た (生成物が古い): \${changed.slice(0, 20).join(', ')}\` };
          console.log(\`[generate] codegen: FAIL (生成のコマンドで差分が出た: \${changed.slice(0, 20).join(', ')})\`);
        }
      }
    }
  }
}

// format / lint: リポ全体 (文書類・設定) とティアごと (ソース)
// hook はコミットするファイルだけを見る。ファイルの渡し方は 2 つだけ:
//   {files} があれば、そこにファイルを入れる (ci は全体を表す .)
//   名前で選べる qlty の形 (qlty で始まり --all が付く) は、--all を外してファイルを渡す
// どちらでもないコマンドには、引数を足さない (道具ごとの引数は持たない)。format と lint は hook で飛ばす (リポ全体を見て、コミットしないファイルで止めない)
const onFiles = (cmd, files) => (cmd.includes('{files}') ? cmd.replace(/\\{files\\}/g, files.map(q).join(' '))
  : /^qlty\\s/.test(cmd) && /\\s--all\\b/.test(cmd) ? forFiles(cmd, files) : null);
const whole = (cmd) => cmd.replace(/\\{files\\}/g, '.');
const noFiles = (what) => \`\${what} のコマンドにファイルを渡せない ({files} を書けば hook でも回る)\`;
const formatFiles = repoFilesFor('format');
const repoFormat = PLAN.repo.format ? (formatFiles ? onFiles(PLAN.repo.format, formatFiles) : whole(PLAN.repo.format)) : null;
if (PLAN.repo.format) step('format', 'repo', repoFormat || PLAN.repo.format, { skip: formatFiles && !formatFiles.length ? 'リポ全体のファイルの変更なし' : (!repoFormat ? noFiles('format') : null) });
for (const t of tiers) if (t.format) step('format', t.id, t.format);
const lintFiles = repoFilesFor('lint');
const repoLint = PLAN.repo.lint ? (lintFiles ? onFiles(PLAN.repo.lint, lintFiles) : whole(PLAN.repo.lint)) : null;
if (PLAN.repo.lint) step('lint', 'repo', repoLint || PLAN.repo.lint, { skip: lintFiles && !lintFiles.length ? 'リポ全体のファイルの変更なし' : (!repoLint ? noFiles('lint') : null) });
if (PLAN.repo.arch_test) step('lint', 'arch', PLAN.repo.arch_test, { skip: staged && !tiers.length ? 'ティアの変更なし' : null });
for (const t of tiers) if (t.lint) step('lint', t.id, t.lint);
// build
for (const t of tiers) if (t.build) step('build', t.id, t.build);
// test: hook は単体だけ
for (const t of tiers) if (t.unit) step('test', \`\${t.id} unit\`, t.unit);
if (mode === 'ci') {
  // テスト用の DB: 空の DB を用意する → 移行を流す → 契約テストとシナリオ → 止める。4 つに同じ接続先の環境変数を渡す (DB の契約のまとめがあるときだけ)
  const db = PLAN.test_db && PLAN.test_db.when_exists.some((f) => fs.existsSync(f)) ? PLAN.test_db : null;
  const env = PLAN.test_db ? PLAN.test_db.env : null;
  const ready = !db || (step('test', 'test-db prepare', db.prepare, { env }) && step('test', 'test-db migrate', db.migrate, { env }));
  if (ready || (only && only !== 'test')) {
    for (const t of tiers) if (t.contract) step('test', \`\${t.id} contract\`, t.contract, { env });
    // シナリオと受入: ゲートと同じコマンドを、機能ごとに {slug} を入れて回す。設定にコマンドが無い観点は回さない
    const runs = [{ name: 'uc-bdd', cmd: PLAN.scenarios.uc_bdd }, ...PLAN.scenarios.acceptance.map(a => ({ ...a, acceptance: true }))].filter(r => r.cmd);
    if (runs.length && (!only || only === 'test')) {
      const { slugs, invalid } = featureSlugs();
      const exempt = acceptanceExemptions();
      for (const t of invalid) { results.push({ aspect: 'test', name: \`scenarios \${t}\`, status: 'fail', note: '機能のシナリオのタグ @uc:<slug> の slug が kebab-case でない' }); console.log(\`[test] scenarios: FAIL (slug が kebab-case でないタグ: @uc:\${t})\`); }
      // タグが 1 つも無ければ落とす (基盤は見本のシナリオを必ず置く。シナリオのコマンドがあるのに回すものが無いのは、ファイルかタグが消えたとき)
      if (!slugs.length && !invalid.length) {
        const note = \`機能のシナリオの置き場 (\${PLAN.scenarios.features.place}) に、タグ @uc:<slug> を持つシナリオのファイルが 1 つも無い。シナリオと受入を 1 本も回せない (基盤の見本のシナリオ @uc:foundation-sample か、機能のシナリオのファイルとタグが消えていないかを確かめる)\`;
        results.push({ aspect: 'test', name: 'scenarios', status: 'fail', note });
        console.log(\`[test] scenarios: FAIL (\${note})\`);
      }
      // 取り込み済みの機能には、その機能のタグを持つ機能のシナリオが少なくとも 1 本必要。
      // 見本のタグが残っていると、機能のシナリオを消しても「タグが 0」にならず、その機能のシナリオと受入を回さないまま通る。
      // 取り込み中の機能は、完了の記録と同じ作業ブランチにシナリオがある。開き直した機能は、run を退避するので完了の記録が無い
      const delivered = deliveredSlugs();
      const bdd = new Set(delivered.length ? tagSlugs(PLAN.scenarios.features, { scenariosOnly: true }).slugs : []);
      const missing = delivered.filter((s) => !bdd.has(s));
      if (missing.length) {
        const note = \`取り込み済みの機能のシナリオが無い: \${missing.join(', ')} (完了の記録 .distillery/runs/<slug>/stages/deliver.done.yaml があるのに、機能のシナリオの置き場 (\${PLAN.scenarios.features.place}) にタグ @uc:<slug> を持つシナリオの見出しが無い)\`;
        results.push({ aspect: 'test', name: 'scenarios delivered', status: 'fail', note });
        console.log(\`[test] scenarios: FAIL (\${note})\`);
      }
      // 取り込み済みの機能の、受入のシナリオが欠けていたら落とす。受入のコマンドは、タグに当たるシナリオが 0 本でも成功を返す道具がある
      // (機能のシナリオのタグが残っていると、受入のシナリオを消しても、受入を 1 本も回さないまま通る)
      // 機能で絞らない受入のコマンド ({slug} が無い) は、機能ごとに回らないので見ない
      if (PLAN.scenarios.acceptance.some((a) => a.cmd.includes('{slug}'))) {
        // 受入のシナリオは、機能のシナリオのファイルにも置ける (タグ @acceptance を持つファイル。lib/scenarios.js「機能のシナリオのファイルは常に含む」)
        const separate = PLAN.scenarios.acceptance_places.flatMap((p) => tagSlugs(p, { scenariosOnly: true }).slugs);
        const inline = tagSlugs(PLAN.scenarios.features, { scenariosOnly: true, need: '@acceptance' }).slugs;
        const acc = new Set([...separate, ...inline]);
        const noAcc = delivered.filter((s) => bdd.has(s) && !acc.has(s) && !exempt.has(s));
        if (noAcc.length) {
          const note = \`取り込み済みの機能の受入のシナリオが無い: \${noAcc.join(', ')} (受入のシナリオの置き場 (\${PLAN.scenarios.acceptance_places.map((p) => p.place).join(', ')}) に @uc:<slug> のシナリオを置くか、機能のシナリオの置き場で @uc:<slug> と @acceptance を付ける。アウトラインには例のデータ行も必要)\`;
          results.push({ aspect: 'test', name: 'acceptance delivered', status: 'fail', note });
          console.log(\`[test] scenarios: FAIL (\${note})\`);
        }
      }
      for (const { name, cmd: c, acceptance } of runs) {
        // {slug} の無いコマンドは、機能で絞れないので 1 回だけ回す
        if (!c.includes('{slug}')) {
          if (slugs.length) {
            const skip = acceptance && slugs.every(slug => exempt.has(slug)) ? '対象なし: すべての機能で受入基準が 0 件' : null;
            step('test', name, whole(c), { env, skip, countScenarios: name === 'uc-bdd' && delivered.length > 0 });
          }
          continue;
        }
        for (const slug of slugs) {
          const skip = acceptance && exempt.has(slug) ? \`対象なし: \${exempt.get(slug)}\` : null;
          step('test', \`\${name} \${slug}\`, whole(c).replace(/\\{slug\\}/g, slug), { env, skip, countScenarios: name === 'uc-bdd' && delivered.includes(slug) });
        }
      }
    }
  }
  // 止めるコマンドが落ちても、検査の結果は変えない
  if (db && db.stop && (!only || only === 'test')) { console.log(\`[test] test-db stop: \${db.stop}\`); spawnSync(db.stop, { shell: true, stdio: 'inherit', env: { ...process.env, ...env } }); }
}
// security: 秘密情報はリポ全体 (hook はコミットするファイル。ファイルを渡せないコマンドは、飛ばさずに全体で回す)、依存の脆弱性と SAST はティアごと (ci だけ)
if (PLAN.repo.secrets) step('security', 'secrets', (present && onFiles(PLAN.repo.secrets, present)) || whole(PLAN.repo.secrets), { skip: present && !present.length ? 'ファイルの追加・変更なし' : null });
if (mode === 'ci') for (const t of tiers) if (t.security) step('security', t.id, t.security);

const failed = results.filter((r) => r.status === 'fail');
console.log(\`\\n機械チェック (\${mode}\${only ? \` --only \${only}\` : ''}): \${results.filter((r) => r.status === 'pass').length} pass / \${failed.length} fail / \${results.filter((r) => r.status === 'skip').length} skip\`);
for (const f of failed) console.log(\`  FAIL [\${f.aspect}] \${f.name}\${f.note ? \` — \${f.note}\` : ''}\`);
process.exit(failed.length ? 1 : 0);
`;
}

/** commit-msg の hook (sh) */
function renderHook() {
  const cases = D2_SUBJECTS.map((s) => `"${s}"*`).join('|');
  return `#!/bin/sh
# generated by distillery2 genCheck.js — 生成物。手で直さない
# コミットのときの機械チェック (node scripts/check.mjs --mode hook)。
# d2-run の commit (件名の形か、main マージの squash = 件名 feat: と trailer の UC-Slug: と Gates:) は回さない: d2-run は記録付きのゲートを自分で回す
subject=$(head -n 1 "$1")
case "$subject" in
  ${cases}) exit 0 ;;
esac
case "$subject" in
  "feat: "*)
    # trailer として解析した結果で見る (本文の途中の行では通さない)
    trailers=$(git interpret-trailers --parse "$1")
    if printf '%s\n' "$trailers" | grep -q '^UC-Slug: ' && printf '%s\n' "$trailers" | grep -q '^Gates: '; then exit 0; fi ;;
esac
exec node scripts/check.mjs --mode hook
`;
}

const COMMIT_RE = /^[0-9a-f]{40}$/;

/** プラグインの commit (CI が generate のために取る)。環境変数 D2_PLUGIN_COMMIT → リポの作業ツリーなら HEAD → インストール済みなら gitCommitSha。決められなければ null */
function pluginCommit(env = process.env) {
  if (env.D2_PLUGIN_COMMIT !== undefined) return COMMIT_RE.test(String(env.D2_PLUGIN_COMMIT).trim()) ? String(env.D2_PLUGIN_COMMIT).trim() : null;
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: SKILLS_ROOT, encoding: 'utf8' });
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: SKILLS_ROOT, encoding: 'utf8' });
  if (r.status === 0 && top.status === 0 && path.resolve(top.stdout.trim(), PLUGIN_PATH) === SKILLS_ROOT) return r.stdout.trim();
  try {
    const ip = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
    for (const [k, v] of Object.entries(ip.plugins || {})) {
      const e = Array.isArray(v) ? v[0] : v;
      if (k.startsWith('distillery2@') && SKILLS_ROOT.startsWith(path.resolve(e.installPath))) return e.gitCommitSha || null;
    }
  } catch {}
  return null;
}

function run(o) {
  const configPath = path.resolve(o.cwd, o.config);
  if (!fs.existsSync(configPath)) return { code: 2, error: `config not found: ${configPath}` };
  const plan = buildPlan(parseYaml(fs.readFileSync(configPath, 'utf8')) || {});
  const files = { 'scripts/check.mjs': renderCheck(plan), '.githooks/commit-msg': renderHook() };
  if (o.check) {
    const stale = Object.entries(files).filter(([rel, text]) => { const f = path.join(o.cwd, rel); return !fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== text; }).map(([rel]) => rel);
    return { code: stale.length ? 1 : 0, stale };
  }
  // lock に書くプラグインの commit を先に決める。決められなければ、何も書かずに止まる (commit の無い lock を黙って書かない)
  const commit = pluginCommit(o.env || process.env);
  if (!commit) {
    return { code: 2, error: `プラグインの commit を決められない (${SKILLS_ROOT} は、プラグインのリポの作業ツリーでも、インストール済みのプラグインでもない${(o.env || process.env).D2_PLUGIN_COMMIT !== undefined ? '。D2_PLUGIN_COMMIT の値が 40 桁の commit でない' : ''})。一括チェックと lock を書かずに止まる。`
      + 'commit の無い lock では、CI が生成物の鮮度の検査のためのプラグインを取れない。インストール済みのプラグインか、プラグインのリポの作業ツリーから回す。固定の写しを使うときは、環境変数 D2_PLUGIN_COMMIT に公開済みの commit (40 桁) を渡す' };
  }
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(o.cwd, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    replaceGeneratedFile(f, text, 0o755);
  }
  const lock = { repo: PLUGIN_REPO, path: PLUGIN_PATH, commit };
  fs.mkdirSync(path.join(o.cwd, '.distillery'), { recursive: true });
  replaceGeneratedFile(path.join(o.cwd, '.distillery', 'distillery2.lock.json'), JSON.stringify(lock, null, 2) + '\n');
  // コミットのときの hook を入れる (必須。git のリポでなければ何もしない)
  const inGit = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: o.cwd }).status === 0;
  if (inGit) spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: o.cwd });
  return { code: 0, written: Object.keys(files), hooks_path: inGit ? '.githooks' : null, plugin_commit: lock.commit };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  if (r.error) { console.error(`genCheck: ${r.error}`); return r.code; }
  if (o.check) console.log(`genCheck --check: ${r.stale.length ? `STALE ${r.stale.join(', ')}` : 'up to date'}`);
  else console.log(`genCheck: → ${r.written.join(', ')} (core.hooksPath: ${r.hooks_path || 'git でない'})`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, buildPlan, allTiersExcept, stripReport, renderCheck, renderHook, pluginCommit, run, D2_SUBJECTS };
