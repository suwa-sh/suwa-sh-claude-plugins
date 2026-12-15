#!/usr/bin/env node
/**
 * runGates.js — ゲートを安い順に実行し、落ちたら止める
 *
 *   static → unit → contract → uc-bdd → acceptance
 *
 * Usage:
 *   node runGates.js --uc <slug> [--upto <gate>] [--from <gate>] [--only <gate>] [--expect-red <gate>] [--tiers a,b]
 *                    [--contract-elements uc|all] [--contract-tests passed|present] [--trial]
 *   node runGates.js --uc <slug> --check-record [--cwd <repo>] [--config <path>]
 *                    [--config .distillery/config.yaml] [--cwd <repo>] [--json]
 *
 * - --trial: 記録を残さない試し回し (実装の担当が、テスト用の DB の要るテストを自分で確かめるための口)。
 *   レポートと gates.json を、機能の実行の記録 (.distillery/runs/<slug>/reports/) ではなく
 *   .distillery/logs/gate-trial-<slug>[-<ティア>]/ (git 管理外) に書く。進行役の記録付きのゲートの証跡を上書きしない。
 *   テスト用の DB の用意・移行・接続先の環境変数・停止は、記録付きのゲートと同じにスクリプトが行う
 *   (担当が `VAR=値 コマンド` の形で環境変数を渡すと、headless の許可で止まる)
 *   --tiers と一緒に付けると、契約のゲートが照合する契約の要素も、そのティアが提供する分に絞る (回す契約テストと同じ範囲)。
 *   記録付きのゲート (--trial なし) は、--tiers を付けても、機能が使う要素をすべて照合する (ティアを絞って、照合を飛ばすことはできない)
 * - --tiers: ティア単位のジョブ (static / unit / contract) を UC に関与するティアだけに絞る
 * - --contract-elements / --contract-tests: 契約ゲートの「契約の要素と契約テストの照合」の範囲と厳しさ (0.5.0)。
 *   要素 (operation・メッセージ・表・コマンド) ごとに、要素の ID を名前に持つ契約テストが要る。
 *     uc (既定)      その機能が使う要素 (contracts/uc-index.yaml の <slug> の欄)
 *     all            契約のまとめ (contracts/generated/) にある全要素 (基盤の受理)
 *     passed (既定)  通ったテストが 1 件以上 (保留 `# TODO` / `# SKIP`・飛ばしたテストは数えない。機能の受理)
 *     present        保留でもテストが 1 件以上ある (基盤の受理。コマンドの契約テストは中身を書いて保留にし、機能の担当が外す)
 *   足りない要素は、ゲートの記録の contract_elements.missing に出て、契約ゲートが落ちる。
 *   契約テストを回したのに照合できない (contracts/ が無い・対応表が読めない・all で契約のまとめが読めない) ときも落ちる
 *   (contract_elements.checked: false と reason)。契約テストを回していない構成 (契約を提供するティアが無い) は、照合の対象が無いので落とさない。
 *   種類の違う要素で ID が重なっていると、照合が取り違えるので落ちる (contract_elements.duplicate_ids)
 * - 記録と画面に出す出力 (output_tail・failed_tests) と、直して書くレポート (`<名前>.json`) からは、ゲートが渡した環境変数 (test_db.env) の値を伏せ、`<変数の名前>` に置き換える (4 文字未満の値は置き換えない)
 * - テスト用の DB (設定の test_db。0.5.0): DB の契約に表がある構成では、契約・機能のシナリオ・受入のゲートの前に、
 *   空の DB を用意する (test_db.prepare) → 移行を流す (test_db.migrate) を順に回し、ゲートの後で止める (test_db.stop)。
 *   用意・移行・テストのコマンドに、同じ接続先の環境変数 (test_db.env) を渡す
 * - 機能のシナリオと受入のゲートは、タグに当たるシナリオが 0 本なら落とす (cucumber-js は 0 本でも exit 0。タグの打ち間違いを通さない)
 * - 生成のコマンド (設定の commands.generate): static の最初に回し、作業ツリーに差分が出たら落とす (契約から作るコードが古い)
 * - コマンドの {files} は、ゲートでは全体を表す `.` に置き換える (一括チェック scripts/check.mjs の ci と同じ)
 * - --expect-red は、実行した全ティアが「テストの assertion で落ちた」ときだけ成功 (通ったティアがあれば失敗)
 *
 * - コマンドは .distillery/config.yaml から取る (skills/d2-common/references/config-schema.md)
 * - {slug} と {report} を置換する。レポートは .distillery/runs/<slug>/reports/<gate>[.<tier>].json
 * - 判定は終了コードだけ。定義の無いコマンドは skipped
 * - --expect-red <gate>: そのゲートは「落ちること」が成功 (scaffold の red baseline 確認用)
 * - 結果を reports/gates.json に書く。終了コードは 0 = 全ゲート期待どおり / 1 = 落ちた / 2 = 設定エラー
 * - レポートの形は設定の tiers[].reports / reports で決まる (vitest-json / cucumber-json / junit-xml / tap。無ければ中身から見分ける)。
 *   JSON でない形 (junit-xml / tap) は、コマンドが書いた元のレポートを `<名前>.<拡張子>` に残し、vitest の JSON の最小の形に直して
 *   `<名前>.json` に置く (後ろの読み手は形を気にしなくてよい。lib/testReport.js。0.5.0)
 * - 落ちた job にはレポートから読んだ failed_tests (落ちたテスト名。最大 50 件) を付ける (0.1.30 M6。
 *   headless では出力をファイルに保存できないので、落ちた内容は gates.json の output_tail と failed_tests で読む。M1)
 * - static の quality (qlty) が依存の脆弱性の指摘 (osv-scanner) だけで落ちたときは通し、job に advisory を残す。
 *   脆弱性情報の更新は UC と無関係に毎回起きるので、止めずに報告する。CI は commands.quality をそのまま回すので、main の CI では今までどおり落ちる
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { parseYaml } = require('./lib/yaml');
const { summarize, summarizeJson, passedScenarioCount, toVitestJson, reportExt, isNativeJson } = require('./lib/testReport');

const { GATES, NOT_APPLICABLE, findUseCase, acceptanceExemption, gateRecordReady } = require('./lib/gateResults');
const ELEMENT_SCOPES = ['uc', 'all'];
const ELEMENT_LEVELS = ['passed', 'present'];
/** DB の契約とみなす契約の種類 (d2-contract/scripts/lib/contractKinds.js の DB_CONTRACT_TYPES と同じ) */
const DB_CONTRACT_TYPES = ['rdb-schema'];
/** テスト用の DB を使うゲート */
const DB_GATES = ['contract', 'uc-bdd', 'acceptance'];

function parseArgs(argv) {
  const o = { cwd: process.cwd(), config: '.distillery/config.yaml', expectRed: null, json: false, contractElements: 'uc', contractTests: 'passed' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--uc') o.uc = next();
    else if (a === '--upto') o.upto = next();
    else if (a === '--from') o.from = next();
    else if (a === '--only') o.only = next();
    else if (a === '--expect-red') o.expectRed = next();
    else if (a === '--tiers') {
      o.tiers = next().split(',').map(s => s.trim()).filter(Boolean);
      if (!o.tiers.length) throw new Error('--tiers is empty (変数展開で空になっていないか)');
    }
    else if (a === '--contract-elements') o.contractElements = next();
    else if (a === '--contract-tests') o.contractTests = next();
    else if (a === '--config') o.config = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--json') o.json = true;
    else if (a === '--trial') o.trial = true;
    else if (a === '--check-record') o.checkRecord = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (!ELEMENT_SCOPES.includes(o.contractElements)) throw new Error(`--contract-elements は ${ELEMENT_SCOPES.join(' / ')}: ${o.contractElements}`);
  if (!ELEMENT_LEVELS.includes(o.contractTests)) throw new Error(`--contract-tests は ${ELEMENT_LEVELS.join(' / ')}: ${o.contractTests}`);
  for (const k of ['upto', 'from', 'only', 'expectRed']) if (o[k] && !GATES.includes(o[k])) throw new Error(`Unknown gate: ${o[k]}`);
  const selected = selectGates(o);
  if (!selected.length) throw new Error(`empty gate range: --from ${o.from} --upto ${o.upto}`);
  if (o.expectRed && !selected.includes(o.expectRed)) throw new Error(`--expect-red ${o.expectRed} is outside the selected gates (${selected.join(', ')})`);
  return o;
}

function selectGates(o) {
  if (o.only) return [o.only];
  const from = o.from ? GATES.indexOf(o.from) : 0;
  const upto = o.upto ? GATES.indexOf(o.upto) : GATES.length - 1;
  return GATES.slice(from, upto + 1);
}

/** 伏せる値の最小の長さ。これより短い値 (ポート番号の 1 桁や y など) は、出力のあちこちに当たるので置き換えない */
const REDACT_MIN = 4;

/**
 * 文字列から、ゲートが渡した環境変数 (テスト用の DB の env) の値を伏せる。値は `<変数の名前>` に置き換える。
 * 道具が接続先 (パスワード入りの URL など) を出力しても、実行の記録 (gates.json) と画面に値を残さないため。
 * 長い値から置き換える (ある値が別の値の一部でも、長いほうを先に伏せる)。REDACT_MIN 文字未満の値は置き換えない
 */
function redactEnv(text, env) {
  if (!env || text == null) return text;
  const pairs = Object.entries(env).map(([k, v]) => [k, String(v)]).filter(([, v]) => v.length >= REDACT_MIN).sort((a, b) => b[1].length - a[1].length);
  let out = String(text);
  for (const [name, value] of pairs) out = out.split(value).join(`<${name}>`);
  return out;
}

function runCommand(cmd, cwd, env = null) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, CI: 'true', ...(env || {}) } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    // 末尾を切り出す前に伏せる (切り出しの境目で値が途中から残るのを防ぐ)
    child.on('close', code => resolve({ exit: code, duration_ms: Date.now() - started, output_tail: redactEnv(out, env).slice(-4000) }));
    child.on('error', err => resolve({ exit: -1, duration_ms: Date.now() - started, output_tail: redactEnv(String(err.message), env) }));
  });
}

/** 標準出力だけを集める (SARIF を読むため。標準エラーの「✖ N issues」を混ぜない) */
function runStdout(cmd, cwd) {
  return new Promise(resolve => {
    const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, CI: 'true' } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', () => {});
    child.on('close', code => resolve({ exit: code, stdout: out }));
    child.on('error', () => resolve({ exit: -1, stdout: '' }));
  });
}

const ADVISORY_PLUGIN = 'osv-scanner';

/**
 * SARIF の結果がすべて依存の脆弱性 (osv-scanner) なら advisory を返す。他の検査器の結果が 1 件でもある・結果が無い・読めないなら null
 */
function advisoryFromSarif(sarif) {
  if (!sarif || !Array.isArray(sarif.runs)) return null;
  const results = sarif.runs.flatMap(r => (r && Array.isArray(r.results)) ? r.results : []);
  if (!results.length) return null;
  if (!results.every(x => typeof x.ruleId === 'string' && x.ruleId.startsWith(`${ADVISORY_PLUGIN}:`))) return null;
  const uris = results.flatMap(x => (x.locations || []).map(l => l && l.physicalLocation && l.physicalLocation.artifactLocation && l.physicalLocation.artifactLocation.uri)).filter(Boolean);
  return { plugin: ADVISORY_PLUGIN, count: results.length, rules: [...new Set(results.map(x => x.ruleId))].sort(), files: [...new Set(uris)].sort() };
}

/**
 * quality が exit 1 (指摘で落ちた) のとき、同じコマンドに `--level <fail-level> --sarif` を足して回し直し、
 * 落ちた指摘がすべて依存の脆弱性かを確かめる。exit 1 以外 (qlty の検査器の失敗は exit 3。SARIF には印が出ない) と、
 * `--fail-level` が無いコマンドは対象外 (null)
 */
async function dependencyAdvisoryOnly(cmd, cwd) {
  // シェルで同じ引数になる書き方 (--fail-level medium / "medium" / 'medium' / =medium) を読む
  const m = /--fail-level(?:\s+|=)(["']?)([a-z]+)\1(?=\s|$)/.exec(cmd);
  if (!m) return null;
  const r = await runStdout(`${cmd} --level ${m[2]} --sarif`, cwd);
  if (r.exit !== 1) return null;
  return advisoryFromSarif(safeJson(r.stdout));
}

/** 契約のフォルダ (リポの contracts/)。無ければ null */
function contractsDirOf(ctx) {
  if (!ctx || !ctx.cwd) return null;
  const dir = path.join(ctx.cwd, 'contracts');
  return fs.existsSync(dir) ? dir : null;
}

/** 契約の種類の表 (d2-contract/scripts/lib/contractKinds.js)。契約を読むときだけ読み込む */
const contractKinds = () => require('../../d2-contract/scripts/lib/contractKinds');

/**
 * テスト用の DB の手順 (0.5.0。条件 C8)。DB の契約に表がある構成で、DB を使うゲート (契約・機能のシナリオ・受入) のときだけ。
 * 戻り値: { env, before: [用意, 移行], after: [停止], error }。
 *   env は、設定に test_db があればいつも渡す (表がまだ無くても、接続先の変数は同じ)
 *   error は、表があるのに設定に test_db が無いとき (検査できないので、ゲートを落とす)
 */
function testDbPlan(gate, config, ctx) {
  const db = config.test_db && typeof config.test_db === 'object' ? config.test_db : null;
  const env = db && db.env && typeof db.env === 'object' ? Object.fromEntries(Object.entries(db.env).map(([k, v]) => [k, String(v)])) : null;
  const none = { env, before: [], after: [], error: null };
  if (!DB_GATES.includes(gate)) return { ...none, env: null };
  const dir = contractsDirOf(ctx);
  const tables = dir ? contractKinds().bundleElements(dir, DB_CONTRACT_TYPES) : [];
  if (!tables.length) return none;
  if (!db || !db.prepare || !db.migrate || !env) {
    return { ...none, error: `DB の契約に表が ${tables.length} 件あるのに、設定に test_db (空の DB を用意する・移行を流すコマンドと、接続先の環境変数) が無い。機械チェックの ADR の checks.test_db に書き、実行設定を作り直す` };
  }
  const job = (name, cmd, extra = {}) => ({ name, setup: true, cmd, env, ...extra });
  return {
    env, error: null,
    before: [job('test_db_prepare', db.prepare), job('test_db_migrate', db.migrate)],
    // 止めるコマンドが落ちても、テストの結果は変えない (記録に残して報告する)
    after: db.stop ? [job('test_db_stop', db.stop, { advisory_on_fail: 'test_db_stop' })] : [],
  };
}

function planGate(gate, config, ctx) {
  const jobs = [];
  // --tiers で UC に関与するティアだけに絞る (指定が無ければ全ティア)
  const tiers = (config.tiers || []).filter(t => !ctx.tiers || ctx.tiers.includes(t.id));
  const cmds = config.commands || {};
  const rep = (name, tier, ext = 'json') => path.join(ctx.reportsDir, tier ? `${name}.${tier}.${ext}` : `${name}.${ext}`);
  // コマンドが書く先。JSON でない形は元のレポートを別の拡張子に書かせ、実行の後で `<名前>.json` に直す
  const rawRep = (name, tier, format) => (isNativeJson(format) ? rep(name, tier) : rep(name, tier, reportExt(format)));
  // {files} は、ゲートでは全体を表す `.` (一括チェック scripts/check.mjs の ci と同じ決まり。hook はコミットするファイルを入れる)
  const sub = (cmd, tier, name, format = null) => cmd.replace(/\{slug\}/g, ctx.slug).replace(/\{report\}/g, rawRep(name, tier, format)).replace(/\{files\}/g, '.');
  const db = testDbPlan(gate, config, ctx);
  const withDb = (plan) => {
    // テスト用の DB の用意と移行は、回すテストがあるときだけ
    const runs = plan.jobs.some(j => !j.skipped);
    for (const j of plan.jobs) if (!j.skipped && db.env) j.env = db.env;
    if (db.error && runs) return { ...plan, error: db.error };
    return runs ? { ...plan, before: db.before, after: db.after } : plan;
  };
  const repoFormat = (key) => (config.reports || {})[key] || null;
  const withFormat = (job, format, name, tier) => (format && job.report ? { ...job, report_format: format, ...(isNativeJson(format) ? {} : { raw_report: rawRep(name, tier, format) }) } : job);
  // required: そのティアで必ず実行されるべきジョブ。コマンド未定義で skipped になったらゲートは fail (黙って通さない)
  const providers = new Set((config.contracts || []).map(c => c.provider).filter(Boolean));
  const tierJob = (tier, key, name, required = false) => {
    const c = tier.commands && tier.commands[key];
    const format = (tier.reports || {})[key] || null;
    return c ? withFormat({ name: name || key, tier: tier.id, required, cmd: sub(c, tier.id, name || key, format), report: c.includes('{report}') ? rep(name || key, tier.id) : null }, format, name || key, tier.id) : { name: name || key, tier: tier.id, required, skipped: true };
  };
  switch (gate) {
    case 'static':
      // 機械チェックの format / lint / build はティアごと (build が無い古い config は typecheck)。security はティアごとで、落ちても advisory (依存の脆弱性は UC と無関係に脆弱性情報の更新で落ちる。CI は止める。0.3.0)
      for (const t of tiers) {
        for (const k of ['format_check', 'lint', (t.commands && t.commands.build) ? 'build' : 'typecheck']) jobs.push(tierJob(t, k));
        if (t.commands && t.commands.security) jobs.push({ ...tierJob(t, 'security'), advisory_on_fail: 'security' });
      }
      // リポ全体の format と秘密情報の検出。generate (生成物の鮮度) は一括チェック scripts/check.mjs があるときだけ。d2-run は段ごとに作り直してから commit するので advisory
      if (cmds.format) jobs.push({ name: 'format', cmd: sub(cmds.format, null, 'format') });
      if (cmds.secrets) jobs.push({ name: 'secrets', cmd: sub(cmds.secrets, null, 'secrets') });
      // 一括チェックの generate は distillery2 が作る生成物の鮮度だけを見る (--no-codegen)。決定の記録の生成のコマンドは、下の codegen が先に 1 回だけ回す
      if (ctx.cwd && fs.existsSync(path.join(ctx.cwd, 'scripts', 'check.mjs'))) jobs.push({ name: 'generate', cmd: `D2_SKILLS=${JSON.stringify(path.resolve(__dirname, '..', '..'))} node scripts/check.mjs --mode ci --only generate --no-codegen`, advisory_on_fail: 'generate' });
      jobs.push(cmds.arch_test ? { name: 'arch_test', cmd: sub(cmds.arch_test, null, 'arch_test') } : { name: 'arch_test', skipped: true });
      // quality (qlty: lint + SAST) はリポ全体で 1 回。config に無ければ skipped
      jobs.push(cmds.quality ? { name: 'quality', cmd: sub(cmds.quality, null, 'quality') } : { name: 'quality', skipped: true });
      // 生成のコマンド (契約からのコードなど) は、ほかの検査より先に 1 つだけで回す (並べて回すと、書いている途中のファイルをビルドが読む)。
      // 回した後に作業ツリーに差分が出たら落とす (生成物が古い)
      return { parallel: true, jobs, before: cmds.generate ? [{ name: 'codegen', setup: true, cmd: sub(cmds.generate, null, 'codegen'), no_diff: true }] : [] };
    case 'unit': for (const t of tiers) jobs.push(tierJob(t, 'unit', null, true)); return { parallel: true, jobs };
    case 'contract': {
      // 契約テストは提供側にしか生成されない。消費側で回すとテスト 0 件で vitest が exit 1 になる (0.1.10 実走 ④-1) ので提供側だけ
      for (const t of tiers) {
        const provider = providers.has(t.id) || (t.provides || []).length > 0;
        jobs.push(provider ? tierJob(t, 'contract', null, true) : { name: 'contract', tier: t.id, required: false, skipped: true, reason: 'not a provider' });
      }
      // config 全体に提供側が 1 つも無い (契約を持たない構成) なら検査対象が無いので pass (skipped だと main マージの --strict が止まる)。
      // --tiers で消費側だけに絞ったときは skipped のまま (提供側の検査が済んだことにはならない)
      const noProviderAtAll = (config.tiers || []).every(t => !(providers.has(t.id) || (t.provides || []).length > 0));
      return withDb({ parallel: true, jobs, passIfNothingRan: noProviderAtAll && jobs.every(j => j.skipped), note: noProviderAtAll ? 'no provider tiers (nothing to check)' : undefined });
    }
    case 'uc-bdd':
      jobs.push(cmds.uc_bdd ? withFormat({ name: 'uc_bdd', cmd: sub(cmds.uc_bdd, null, 'uc-bdd', repoFormat('uc_bdd')), report: cmds.uc_bdd.includes('{report}') ? rep('uc-bdd') : null }, repoFormat('uc_bdd'), 'uc-bdd', null) : { name: 'uc_bdd', skipped: true });
      return withDb({ parallel: false, jobs, scenarios: true });
    case 'acceptance':
      jobs.push(cmds.acceptance_api ? withFormat({ name: 'acceptance_api', cmd: sub(cmds.acceptance_api, null, 'acceptance-api', repoFormat('acceptance_api')), report: cmds.acceptance_api.includes('{report}') ? rep('acceptance-api') : null }, repoFormat('acceptance_api'), 'acceptance-api', null) : { name: 'acceptance_api', skipped: true });
      if (config.capabilities && config.capabilities.browser) jobs.push(cmds.acceptance_browser ? withFormat({ name: 'acceptance_browser', cmd: sub(cmds.acceptance_browser, null, 'acceptance-browser', repoFormat('acceptance_browser')), report: cmds.acceptance_browser.includes('{report}') ? rep('acceptance-browser') : null }, repoFormat('acceptance_browser'), 'acceptance-browser', null) : { name: 'acceptance_browser', skipped: true });
      return withDb({ parallel: false, jobs, scenarios: true });
    default: throw new Error(`Unknown gate ${gate}`);
  }
}

/** 作業ツリー全体の tree の ID (無視するファイルを除く。追跡していないファイルも含む)。git のリポでなければ null */
function worktreeTree(cwd) {
  const git = (args, env = null) => spawnSync('git', args, { cwd, encoding: 'utf8', env: env ? { ...process.env, ...env } : process.env });
  const indexPath = git(['rev-parse', '--git-path', 'index']);
  if (indexPath.status !== 0) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-gates-index-'));
  try {
    const idx = path.join(tmp, 'index');
    const real = path.resolve(cwd, indexPath.stdout.trim());
    if (fs.existsSync(real)) fs.copyFileSync(real, idx);
    const env = { GIT_INDEX_FILE: idx };
    if (git(['add', '-A'], env).status !== 0) return null;
    const tree = git(['write-tree'], env);
    return tree.status === 0 ? tree.stdout.trim() : null;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** 2 つの tree の間で変わったファイル */
function changedBetween(cwd, a, b) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', 'diff-tree', '-r', '--name-only', a, b], { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
}

const ID_CHARS = 'A-Za-z0-9_-';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** テスト名が、契約の要素の ID を含むか (ID の前後が英数字・_・- でないこと。stock と stock_movements を取り違えない) */
function nameHasId(name, id) {
  return new RegExp(`(^|[^${ID_CHARS}])${escapeRe(id)}($|[^${ID_CHARS}])`).test(String(name));
}

/**
 * 契約の要素と契約テストの照合 (0.5.0。条件 C9 と、機能ごとの段の条件)。
 * elements: [{type, key, id}]、tests: [{name, status}] (回した契約テストのレポートを合わせたもの)、level: passed | present
 * 戻り値: { required, missing: [{type, id}], on_hold: [{type, id}] }
 *   missing は、level を満たすテストが無い要素 (passed = 通ったテストが無い / present = テストが 1 件も無い)
 *   on_hold は、テストはあるが通ったものが無い要素 (保留・飛ばした・落ちた。present のときの報告用)
 */
function matchContractElements(elements, tests, level) {
  const missing = [];
  const onHold = [];
  for (const e of elements) {
    const hits = tests.filter(t => nameHasId(t.name, e.id));
    const passed = hits.some(t => t.status === 'passed');
    if (!passed && hits.length) onHold.push({ type: e.type, id: e.id });
    if (level === 'passed' ? !passed : !hits.length) missing.push({ type: e.type, id: e.id });
  }
  return { required: elements.length, missing, on_hold: onHold };
}

/**
 * 種類の違う契約の要素で、同じ ID を持つもの ([{id, types}])。
 * 照合はテスト名に入った ID だけで要素を探すので、種類が違って ID が同じ要素は取り違える
 * (例: operation の create とコマンドの create。片方のテスト 1 件で、両方が「テストあり」になる)。
 * elements は照合する要素、known は契約のまとめにある全要素 (照合しない要素と重なっていても取り違える)
 */
function duplicateElementIds(elements, known = []) {
  const typesOf = new Map();
  for (const e of [...elements, ...known]) {
    if (!typesOf.has(e.id)) typesOf.set(e.id, new Set());
    typesOf.get(e.id).add(e.type);
  }
  const seen = new Set();
  const out = [];
  for (const e of elements) {
    if (seen.has(e.id) || typesOf.get(e.id).size < 2) continue;
    seen.add(e.id);
    out.push({ id: e.id, types: [...typesOf.get(e.id)].sort() });
  }
  return out;
}

/** 実行設定の契約のうち、まとめ (contracts/generated/<種類>.bundle.yaml) が無いか読めない種類 (種類の表に無い種類は見ない) */
function unreadableBundles(dir, config) {
  const types = [...new Set(((config && config.contracts) || []).map(c => c && c.type).filter(Boolean))];
  const out = [];
  for (const type of types) {
    const kind = contractKinds().kindOf(type);
    if (!kind) continue;
    let bundle = null;
    try { bundle = kind.readBundle(dir); } catch { bundle = null; }
    if (!bundle) out.push(kind.bundleFile);
  }
  return out;
}

/**
 * 契約ゲートの後の照合。照合できないとき (契約が無い・対応表やまとめが読めない・契約テストを回していない) は checked: false と理由を返す。
 * 契約テストを回したのに照合できなかったときは、呼び出し側 (runGate) がゲートを落とす (契約テストを回していないときは落とさない)。
 * 種類の違う要素で ID が重なっていれば duplicate_ids に出す (呼び出し側がゲートを落とす)
 */
function checkContractElements(results, ctx, config = null) {
  const scope = ctx.contractElements || 'uc';
  const level = ctx.contractTests || 'passed';
  const base = { scope, level };
  const dir = contractsDirOf(ctx);
  if (!dir) return { ...base, checked: false, reason: 'contracts/ が無い' };
  // 全要素を照合するとき (基盤の受理) は、実行設定にある契約の種類のまとめが、どれも読めること (読めない種類を「要素 0 件」として通さない)
  const unreadable = scope === 'all' ? unreadableBundles(dir, config) : [];
  if (unreadable.length) return { ...base, checked: false, reason: `契約のまとめが無いか読めない: ${unreadable.map(f => `contracts/generated/${f}`).join(', ')}` };
  const whole = scope === 'all' ? contractKinds().bundleElements(dir) : contractKinds().ucElements(dir, ctx.slug);
  if (whole === null) return { ...base, checked: false, reason: 'contracts/uc-index.yaml が無いか読めない' };
  // 試し回しでティアを絞ったときは、照合する要素も、そのティアが提供する分に絞る (回す契約テストと同じ範囲。提供するティアを決められない要素は残す)。
  // 記録付きのゲートは絞らない (機能が使う要素をすべて照合する)
  const narrowed = Boolean(ctx.trial && ctx.tiers);
  const catalog = (config && config.contracts) || [];
  const elements = narrowed
    ? whole.filter(e => { const p = contractKinds().elementProviderTiers(dir, e, catalog); return !p.length || p.some(t => ctx.tiers.includes(t)); })
    : whole;
  if (narrowed) Object.assign(base, { tiers: ctx.tiers, out_of_tiers: whole.length - elements.length });
  if (!elements.length) return { ...base, checked: true, required: 0, missing: [], on_hold: [] };
  const ran = results.filter(r => r.name === 'contract' && r.status !== 'skipped');
  if (!ran.length) return { ...base, checked: false, reason: '契約テストを回していない (提供するティアが対象に無い)' };
  const tests = [];
  for (const r of ran) {
    const s = r.report && fs.existsSync(r.report) ? summarizeJson(safeJson(fs.readFileSync(r.report, 'utf8'))) : null;
    if (s) tests.push(...(s.tests || []));
  }
  const duplicates = duplicateElementIds(elements, scope === 'all' ? [] : contractKinds().bundleElements(dir));
  return { ...base, checked: true, ...matchContractElements(elements, tests, level), ...(duplicates.length ? { duplicate_ids: duplicates } : {}) };
}

/** シナリオのゲートで通ったシナリオの数 (レポートから)。 */
function scenarioCount(results) {
  const ran = results.filter(r => !r.setup && r.status !== 'skipped');
  let total = 0, passed = 0;
  for (const r of ran) {
    const s = r.report && fs.existsSync(r.report) ? summarizeJson(safeJson(fs.readFileSync(r.report, 'utf8'))) : null;
    if (!s) return { total: 0, unreadable: `${r.name}: レポートが書かれていないか読めない` };
    total += s.total;
    passed += passedScenarioCount(s);
  }
  return { total, passed };
}

async function runGate(gate, config, ctx) {
  const reason = acceptanceExemption(gate, ctx.uc);
  if (reason) return { name: gate, status: NOT_APPLICABLE, duration_ms: 0, jobs: [], note: reason };
  const plan = planGate(gate, config, ctx);
  const started = Date.now();
  const results = [];
  const exec = async job => {
    if (job.skipped) return { ...job, status: 'skipped' };
    // 前回のレポートが残っていると、今回書かれなかったときに古い結果を読んでしまう。実行前に消す
    if (job.report && fs.existsSync(job.report)) fs.unlinkSync(job.report);
    if (job.raw_report && fs.existsSync(job.raw_report)) fs.unlinkSync(job.raw_report);
    // 生成のコマンドは、回す前と後の作業ツリーを比べる (差分が出たら、コミットされている生成物が古い)
    const treeBefore = job.no_diff ? worktreeTree(ctx.cwd) : null;
    const r = await runCommand(job.cmd, ctx.cwd, job.env || null);
    const out = { ...job, ...r, status: r.exit === 0 ? 'pass' : 'fail' };
    // 接続先の値は記録に残さない (変数の名前だけ。出力の中の値は runCommand が伏せている)
    if (job.env) out.env = Object.keys(job.env);
    if (job.no_diff && out.status === 'pass' && treeBefore) {
      const treeAfter = worktreeTree(ctx.cwd);
      if (treeAfter && treeAfter !== treeBefore) {
        out.status = 'fail';
        out.changed_files = changedBetween(ctx.cwd, treeBefore, treeAfter).slice(0, MAX_FAILED_TESTS);
        out.note = `生成のコマンドで作業ツリーに差分が出た (生成物が古い。作り直した結果をコミットする): ${out.changed_files.join(', ')}`;
      }
    }
    if (out.status === 'fail' && job.advisory_on_fail) { out.status = 'pass'; out.advisory = { kind: job.advisory_on_fail, exit: r.exit }; }
    if (job.name === 'quality' && !job.tier && r.exit === 1) {
      const advisory = await dependencyAdvisoryOnly(job.cmd, ctx.cwd);
      if (advisory) { out.status = 'pass'; out.advisory = advisory; }
    }
    // JSON でない形のレポートは、vitest の JSON の最小の形に直して `<名前>.json` に置く (読めなければ置かない = レポートなしの扱い)
    if (job.raw_report && fs.existsSync(job.raw_report)) {
      // テストの名前などに接続先の値が入っていても、直して書くレポートには残さない (元のレポートは、コマンドが書いたままにする)
      const summary = summarize(redactEnv(fs.readFileSync(job.raw_report, 'utf8'), job.env), job.report_format);
      if (summary) fs.writeFileSync(job.report, JSON.stringify(toVitestJson(summary), null, 2) + '\n');
    }
    // 必須の契約テストが 0 件で通るのを認めない (テストのファイルが 1 つも無くても exit 0 を返すランナーがある。
    // 提供する契約を何も確かめないまま通さない。0.5.0)
    if (out.status === 'pass' && job.required && job.name === 'contract' && job.report && fs.existsSync(job.report)) {
      const s = summarizeJson(safeJson(fs.readFileSync(job.report, 'utf8')));
      if (s && s.total === 0) { out.status = 'fail'; out.note = 'contract tests ran 0 tests (提供する契約のテストが 1 件も無い)'; }
    }
    if (out.status === 'fail' && job.report && fs.existsSync(job.report)) {
      const names = failedTestNames(safeJson(fs.readFileSync(job.report, 'utf8')));
      // 落ちたテストの名前にも、接続先の値が入ることがある (名前に URL を入れるテスト)。記録に残す前に伏せる
      if (names.length) { out.failed_tests = names.slice(0, MAX_FAILED_TESTS).map(n => redactEnv(n, job.env)); if (names.length > MAX_FAILED_TESTS) out.failed_tests_truncated = names.length; }
    }
    return out;
  };
  // 設定の誤りで検査できない (例: DB の契約に表があるのに test_db が無い) ときは、何も回さずに落とす
  if (plan.error) return { name: gate, status: 'fail', duration_ms: Date.now() - started, jobs: plan.jobs.map(j => ({ ...j, status: 'skipped' })), note: plan.error };
  // 前の手順 (生成のコマンド、テスト用の DB の用意と移行) は順に回し、落ちたら本体を回さない。後の手順 (DB の停止) は必ず回す
  let setupFailed = false;
  for (const job of plan.before || []) { const r = await exec(job); results.push(r); if (r.status === 'fail') { setupFailed = true; break; } }
  if (!setupFailed) {
    if (plan.parallel) results.push(...await Promise.all(plan.jobs.map(exec)));
    else for (const job of plan.jobs) { const r = await exec(job); results.push(r); if (r.status === 'fail') break; }
  }
  for (const job of plan.after || []) results.push(await exec(job));
  const main = results.filter(r => !r.setup);
  const failed = results.some(r => r.status === 'fail');
  const ran = main.some(r => r.status !== 'skipped') || setupFailed;
  const requiredSkipped = main.filter(r => r.required && r.status === 'skipped');
  const out = { name: gate, status: failed ? 'fail' : ran ? 'pass' : plan.passIfNothingRan ? 'pass' : 'skipped', duration_ms: Date.now() - started, jobs: results };
  if (!ran && plan.passIfNothingRan && plan.note) out.note = plan.note;
  if (!failed && requiredSkipped.length) { out.status = 'fail'; out.note = `required job(s) skipped (no command in config): ${requiredSkipped.map(j => `${j.tier}:${j.name}`).join(', ')}`; }
  // 契約の要素ごとに、要素の ID を名前に持つ契約テストがあること (足りない要素を記録に出す)
  if (gate === 'contract' && !setupFailed) {
    const ce = checkContractElements(results, ctx, config);
    out.contract_elements = ce;
    const ranContract = results.some(r => r.name === 'contract' && !r.setup && r.status !== 'skipped');
    if (out.status === 'fail') { /* 先に落ちた理由を残す */ }
    else if (!ce.checked && ranContract) {
      // 契約テストを回した (契約を提供するティアがある) のに照合できない: 照合せずに通さない。
      // 契約テストを回していないとき (契約を提供するティアが無い構成・使う側のティアだけに絞った実行) は、今までどおり落とさない
      out.status = 'fail';
      out.note = `契約の要素と契約テストを照合できない (${ce.reason})。契約を提供するティアがあるので、照合せずには通さない (契約の段のスクリプトで、対応表と契約のまとめを作り直す)`;
    } else if (ce.checked && ce.duplicate_ids && ce.duplicate_ids.length) {
      out.status = 'fail';
      out.note = `種類の違う契約の要素で ID が重なっている: ${ce.duplicate_ids.map(d => `${d.id} (${d.types.join(' と ')})`).join(', ')} (照合はテスト名に入った ID で要素を探すので、取り違える。契約の側で、どちらかの ID を変える)`;
    } else if (ce.checked && ce.missing.length) {
      out.status = 'fail';
      out.note = `${ce.level === 'passed' ? '通った契約テストが無い' : '契約テストが無い'}契約の要素: ${ce.missing.map(m => m.id).join(', ')} (契約テストの名前に要素の ID を入れる。${ce.level === 'passed' ? '保留 (# TODO / # SKIP) と飛ばしたテストは数えない' : '保留のテストは数える'})`;
    }
  }
  // 終了コードが 0 でも、実際に通ったシナリオが無ければ落とす。
  if (plan.scenarios && out.status === 'pass') {
    const sc = scenarioCount(results);
    if (sc.unreadable) { out.status = 'fail'; out.note = `シナリオのレポートが読めない (${sc.unreadable})`; }
    else if (sc.total === 0) { out.status = 'fail'; out.note = `タグに当たるシナリオが 0 本 (機能の slug ${ctx.slug} のタグ @uc:${ctx.slug} が付いたシナリオが無いか、タグの打ち間違い)`; }
    else if (sc.passed === 0) { out.status = 'fail'; out.note = '通ったシナリオが 0 本 (保留とスキップは数えない)'; }
  }
  return out;
}

async function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  if (!o.uc) { console.error('--uc <slug> is required'); return 2; }
  // slug はシェルコマンドに埋め込まれるので形式を固定する (use-cases.yaml の slug と同じ規則)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(o.uc)) { console.error(`invalid slug: ${o.uc} (expected kebab-case)`); return 2; }
  const configPath = path.resolve(o.cwd, o.config);
  if (!fs.existsSync(configPath)) { console.error(`config not found: ${configPath}`); return 2; }
  const config = parseYaml(fs.readFileSync(configPath, 'utf8'));
  const runDir = path.join(o.cwd, '.distillery', 'runs', o.uc);
  const uc = findUseCase(o.cwd, config.docs_root || 'docs', o.uc);
  if (o.checkRecord) {
    const file = path.join(runDir, 'reports', 'gates.json');
    const record = fs.existsSync(file) ? safeJson(fs.readFileSync(file, 'utf8')) : null;
    if (!gateRecordReady(record, uc, o.uc)) {
      console.error('ゲートの記録が揃っていないか、受入基準の割り当てと一致しない。全段を回し直す');
      return 1;
    }
    console.log('ゲートの記録を確認した');
    return 0;
  }
  // --trial: 記録を残さない試し回し。機能の実行の記録には書かない
  const reportsDir = o.trial
    ? path.join(o.cwd, '.distillery', 'logs', `gate-trial-${o.uc}${o.tiers ? `-${o.tiers.join('-')}` : ''}`)
    : path.join(runDir, 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  if (o.tiers) {
    const known = new Set((config.tiers || []).map(t => t.id));
    const unknown = o.tiers.filter(t => !known.has(t));
    if (unknown.length) { console.error(`unknown tier(s) in --tiers: ${unknown.join(', ')}`); return 2; }
  }
  // 契約の provider が tiers に無い (改名・設定ミス) と contract ゲートが「提供側なし」で緑になる。設定エラーとして止める
  const tierIds = new Set((config.tiers || []).map(t => t.id));
  const noProvider = (config.contracts || []).filter(c => !c.provider);
  if (noProvider.length) { console.error(`contract without provider: ${noProvider.map(c => c.id || '(no id)').join(', ')} (contracts.json / config.yaml の contracts[].provider は必須)`); return 2; }
  const orphan = (config.contracts || []).filter(c => !tierIds.has(c.provider));
  if (orphan.length) { console.error(`contract provider not in tiers: ${orphan.map(c => `${c.id}→${c.provider}`).join(', ')} (config.yaml の contracts[].provider / tiers[].id を確認)`); return 2; }
  const ctx = { cwd: o.cwd, slug: o.uc, uc, reportsDir, trial: Boolean(o.trial), tiers: o.tiers || null, contractElements: o.contractElements, contractTests: o.contractTests };
  const selected = selectGates(o);
  // 部分実行 (--from / --upto / --only) では、同じ機能の記録から対象外の段だけを引き継ぐ。
  const gatesFile = path.join(reportsDir, 'gates.json');
  const previous = fs.existsSync(gatesFile) ? safeJson(fs.readFileSync(gatesFile, 'utf8')) : null;
  const kept = previous?.uc === o.uc && Array.isArray(previous.gates)
    ? previous.gates.filter(g => GATES.includes(g?.name) && !selected.includes(g.name))
    : [];
  const summary = { uc: o.uc, ...(o.trial ? { trial: true } : {}), started_at: new Date().toISOString(), expect_red: o.expectRed, run_gates: selected, gates: [] };
  if (o.trial && !o.json) console.log(`trial: 記録を残さない試し回し (結果は ${path.relative(o.cwd, gatesFile)})`);
  let ok = true;
  for (const gate of selected) {
    const r = await runGate(gate, config, ctx);
    r.run_at = new Date().toISOString();
    if (o.expectRed === gate) applyExpectRed(r);
    summary.gates.push(r);
    if (!o.json) console.log(`${r.status === 'pass' ? 'PASS' : r.status === 'skipped' ? 'SKIP' : r.status === NOT_APPLICABLE ? '対象なし' : 'FAIL'} ${gate} (${r.duration_ms} ms)${r.note ? ' — ' + r.note : ''}`);
    if (!o.json) for (const j of r.jobs.filter(j => j.advisory)) {
      const a = j.advisory;
      console.log(Array.isArray(a.rules)
        ? `  ! ${j.name}: 依存の脆弱性の指摘 ${a.count} 件 (${a.plugin}。止めずに報告): ${a.rules.join(', ')}`
        : `  ! ${j.tier ? j.tier + ':' : ''}${j.name}: 落ちた (exit ${a.exit}。${a.kind === 'generate' ? '生成物の鮮度' : a.kind === 'test_db_stop' ? 'テスト用の DB の停止' : 'ティアの security'}。止めずに報告${a.kind === 'test_db_stop' ? '' : '。CI と hook は止める'})`);
    }
    if (r.status === 'fail') {
      ok = false;
      if (!o.json) for (const j of r.jobs.filter(j => j.status === 'fail')) console.log(`  - ${j.tier ? j.tier + ':' : ''}${j.name} exit=${j.exit}${j.note ? ` — ${j.note}` : ''}${j.failed_tests ? `\n    failed: ${j.failed_tests.join(', ')}${j.failed_tests_truncated ? ` (他 ${j.failed_tests_truncated - j.failed_tests.length} 件)` : ''}` : ''}\n${indent(j.output_tail)}`);
      break;
    }
  }
  summary.finished_at = new Date().toISOString();
  summary.result = ok ? 'pass' : 'fail';
  // 全段の一覧 (今回分 + 以前分) を GATES の順に並べる。未実行の段は missing として残す
  const byName = new Map([...kept, ...summary.gates].map(g => [g.name, g]));
  summary.gates = GATES.map(name => byName.get(name) || { name, status: 'missing' });
  summary.all_recorded = summary.gates.every(g => g.status !== 'missing');
  fs.writeFileSync(gatesFile, JSON.stringify(summary, null, 2) + '\n');
  if (o.json) console.log(JSON.stringify(summary, null, 2));
  return ok ? 0 : 1;
}

function safeJson(text) { try { return JSON.parse(text); } catch { return null; } }

/**
 * --expect-red: 「テストが実行され、assertion で落ちた」ときだけ red と認める。
 * skipped、レポート無し (設定ミス・起動失敗の可能性)、レポートに失敗テスト 0 は red と認めない。
 */
function applyExpectRed(r) {
  r.expected = 'red';
  if (r.status === NOT_APPLICABLE) { r.status = 'fail'; r.note = '対象なしのゲートでは red を確認できない'; return; }
  if (r.status === 'skipped') { r.status = 'fail'; r.note = 'red baseline needs the gate to run, but every job was skipped (no command)'; return; }
  const requiredSkipped = r.jobs.filter(j => j.required && j.status === 'skipped');
  if (requiredSkipped.length) { r.status = 'fail'; r.note = `red baseline needs every tier to run: skipped ${requiredSkipped.map(j => j.tier).join(', ')}`; return; }
  // 前後の手順 (テスト用の DB の用意・移行・停止) はテストではない。落ちていたら red と認めない
  const setupFailed = r.jobs.filter(j => j.setup && j.status === 'fail');
  if (setupFailed.length) { r.status = 'fail'; r.note = `red baseline needs the setup to pass, but failed: ${setupFailed.map(j => j.name).join(', ')}`; return; }
  // 実行した全ジョブ (対象ティアすべて) が red でなければならない。通ったティアがあれば、そのティアに red テストが無い
  const ran = r.jobs.filter(j => !j.setup && j.status !== 'skipped');
  const green = ran.filter(j => j.status === 'pass');
  if (green.length) { r.status = 'fail'; r.note = `red baseline needs every tier to fail, but passed: ${green.map(j => j.tier || j.name).join(', ')} (use --tiers to limit to the UC's tiers)`; return; }
  const failedJobs = ran.filter(j => j.status === 'fail');
  if (!failedJobs.length) { r.status = 'fail'; r.note = 'expected the gate to fail (red baseline) but it passed'; return; }
  const verdicts = failedJobs.map(j => redVerdict(j));
  const bad = verdicts.find(v => !v.ok);
  if (bad) { r.status = 'fail'; r.note = bad.reason; return; }
  r.status = 'pass';
  r.note = `red baseline confirmed (${verdicts.map(v => v.detail).join('; ')})`;
}

function redVerdict(job) {
  if (!job.report) return { ok: false, reason: `${job.tier ? job.tier + ':' : ''}${job.name}: command has no {report}; cannot tell test failures from setup errors` };
  if (!fs.existsSync(job.report)) return { ok: false, reason: `${job.tier ? job.tier + ':' : ''}${job.name}: no report written (exit=${job.exit}); treat as setup/parse error, not red` };
  const rep = safeJson(fs.readFileSync(job.report, 'utf8'));
  if (!rep) return { ok: false, reason: `${job.name}: report is not JSON` };
  const failed = countFailures(rep);
  if (failed === null) return { ok: false, reason: `${job.name}: report has no recognizable failure counts` };
  if (failed === 0) return { ok: false, reason: `${job.name}: report shows 0 failed tests although exit=${job.exit}` };
  return { ok: true, detail: `${job.tier || job.name}: ${failed} failing test(s)` };
}

/** vitest JSON (numFailedTests) と cucumber JSON (steps[].result.status=failed) の両方を数える */
function countFailures(rep) {
  const s = summarizeJson(rep);
  return s ? s.failed : null;
}

const MAX_FAILED_TESTS = 50;

/**
 * 落ちたテスト名 (0.1.30 M6)。vitest JSON は testResults[].assertionResults[] の status 'failed' の fullName、
 * cucumber JSON はルートが feature オブジェクトの配列で、各 feature の elements[] のうち失敗 step を持つものの `<feature> > <scenario>`。
 * 読めない形なら空配列
 */
function failedTestNames(rep) {
  const s = summarizeJson(rep);
  return s ? s.failedNames.filter(Boolean) : [];
}

function indent(s) { return String(s || '').split('\n').slice(-30).map(l => '      ' + l).join('\n'); }

if (require.main === module) main(process.argv.slice(2)).then(code => process.exit(code));

module.exports = { GATES, parseArgs, selectGates, planGate, runGate, applyExpectRed, countFailures, failedTestNames, advisoryFromSarif, testDbPlan, nameHasId, matchContractElements, duplicateElementIds, redactEnv, worktreeTree, main };
