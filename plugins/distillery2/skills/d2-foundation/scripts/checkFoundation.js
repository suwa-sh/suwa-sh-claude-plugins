#!/usr/bin/env node
'use strict';
/**
 * checkFoundation.js — 基盤の受理の検査 (0.5.0)
 *
 * 基盤 (骨格・テストの土台・qlty の設定・CI・hook の導入・契約テスト・最初の移行ファイル) は、担当が決定の記録に従って作る。
 * distillery2 は作らずに、出来たものが「最初の機能を作り始められる土台」の条件を満たすかを確かめる。
 * 進行役は、この検査が通ってから基盤を commit する。機械で確かめにくい条件 (本番のコードにテスト用の分岐が無い、など) は、
 * 進行役の受理の手順 (d2-foundation/references/acceptance.md の「目で確かめる項目」) が持つ。
 *
 *   node checkFoundation.js --base <rev> [--cwd <repo>] [--sample <slug>] [--config .distillery/config.yaml] [--only <項目,項目>] [--handoff <基盤の担当の引き継ぎファイル> ...]
 *
 *   --base    担当を派遣する前の commit。この commit から作業ツリーまでの変更を、担当の変更として範囲を確かめる (必須)
 *   --sample  見本のタグ @uc:<slug> の slug。省略時は実行設定の foundation_sample、欄も無ければ foundation-sample
 *   --only    項目を絞る (差し戻しの後の確かめ直し用)。絞った結果は partial: true で、受理には使えない
 *   --handoff 基盤の担当の引き継ぎファイル (担当を派遣したときは必ず渡す)。決めたこと (decisions) のうち後の段が頼るものが、
 *             基盤の決めごとの文書に載っていることを照合する (conventions の項目)
 *
 * 結果は JSON で標準出力に出し、同じものを .distillery/runs/<sample>/reports/foundation.json に書く (git の管理外)。
 *   { ok, partial, base, sample, checks: [{ id, title, status: pass | fail | skipped, reason, details }] }
 * 終了コード: 0 = 全項目が pass か skipped (対象外) / 1 = fail がある / 2 = 引数・設定の誤り (検査できない)
 *
 * 項目 (安い順。どれかが落ちても、残りを回す):
 *   scope               担当の変更が、distillery2 が作るファイル (決定の記録・要求・契約・開発ルール・実行設定・一括チェックと hook・依存の向きの検査) に及んでいない
 *                       (docs/ の下で担当が書いてよいのは、基盤の決めごとの文書 docs/foundation/ だけ)
 *   conventions         基盤の決めごとの文書 (docs/foundation/conventions.md) があり、形が合う (1 件ごとに 決めたこと・理由・頼る段・根拠のファイル。根拠のファイルが在る)。
 *                       --handoff を渡すと、引き継ぎファイルの decisions[].convention が、文書の見出しか none であることも確かめる
 *   gitignore           .gitignore の distillery2 の管理ブロック (始まりの行から終わりの印まで) が最新で、
 *                       管理ブロックが管理外にする置き場 (実行の記録など) の下に、git が追跡しているファイルが無い
 *   commands            実行設定に、ゲートが回すコマンドがそろっている (単体・契約・シナリオ・受入・秘密情報。テストは {report} に書く)
 *   unit_test_files     ティアごとに、単体テストの glob に当たるファイルが 1 つ以上ある
 *   contract_test_files 契約を提供するティアごとに、契約テストの glob に当たるファイルが 1 つ以上ある
 *   migration_files     DB の契約に表があるなら、移行ファイルの glob に当たるファイルが 1 つ以上ある
 *   hook                commit のときの hook が入っている (core.hooksPath が .githooks で、.githooks/commit-msg がある)
 *   ci                  CI の定義が PR で起動し、その job の手順 (steps[].run) が一括チェック (node scripts/check.mjs --mode ci) を絞らずに呼ぶ
 *                       (定義を YAML として読む。数えるのは「一括チェックだけを実行する手順」: run が呼び出しの 1 行だけで、
 *                       手順に if・continue-on-error・shell が無く、job に if・continue-on-error が無いもの。d2-common/scripts/lib/ciWorkflows.js)。
 *                       その job は、一括チェックの手順の前で、リポを全履歴で取り出す (リポを取り出す手順 uses: actions/checkout の with.fetch-depth が 0。
 *                       生成物の鮮度の検査が、基準の commit を git の履歴から引くので、履歴 1 commit の取り方では CI が必ず落ちる)。
 *                       実行設定の準備の手順の uses を持つ。
 *                       取り込みの方式が pr なら、deliverPr.js check --require-ci が通る
 *   gates               ゲートを基盤の受理の厳しさで回して通る (static → unit → contract → uc-bdd → acceptance。
 *                       契約は全要素に、保留でもテストがあること。表の契約テストは通っていること。見本のシナリオが 1 本以上回ること)
 *   sample_steps        見本の step 定義のファイルが、実行設定の step 定義の置き場 (testing.scenarios.steps の <slug> に見本の slug を入れたパス) にある。
 *                       ゲートを回したときは、シナリオの道具がそのファイルを読んだことも確かめる (機能のシナリオのレポートが、step ごとに定義の場所を持つ形のときだけ。
 *                       持たない形なら確かめられないので、ファイルがあることだけで通す)。実行設定の置き場と、シナリオの道具の設定が読むファイルの形の食い違いを、
 *                       最初の機能のシナリオの段より前に見つける
 *   full_check          一括チェックを絞らずに回して通る (node scripts/check.mjs --mode ci。CI が回すものと同じ。
 *                       シナリオと受入は、ゲートと同じコマンドを、機能のシナリオの置き場にあるタグ @uc:<slug> ごとに回す。基盤の時点では見本のシナリオだけ。タグが 1 つも無ければ落ちる)
 *   clean_tree          ゲートと一括チェックを回した後で、作業ツリーに新しい変更が出ていない (無視の規則が足りている)
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { tiersOf } = require('../../d2-common/scripts/lib/tierPaths');
const { scenariosOf, globToRe, stepFilePath, acceptanceStepFilePath, templateGlob, validScenarioSlug } = require('../../d2-common/scripts/lib/scenarios');
const { generatorsFor, matches } = require('../../d2-common/scripts/lib/generators');
const { deliveryMode } = require('../../d2-common/scripts/lib/delivery');
const { findUseCase, gateRecordReady, gateSucceeded, acceptanceExemption } = require('../../d2-common/scripts/lib/gateResults');
const { unitTestGlobs, contractTestGlobs } = require('../../d2-common/scripts/checkScaffoldChanges');
const { worktreeTree } = require('../../d2-common/scripts/runGates');
const conventions = require('../../d2-common/scripts/lib/conventions');
const gitignore = require('./genGitignore');

const SKILLS = path.resolve(__dirname, '..', '..');
const RUN_GATES = path.join(SKILLS, 'd2-common', 'scripts', 'runGates.js');
const DELIVER_PR = path.join(SKILLS, 'd2-common', 'scripts', 'deliverPr.js');
const DEFAULT_SAMPLE = 'foundation-sample';
/** DB の契約とみなす契約の種類 (runGates.js の DB_CONTRACT_TYPES と同じ) */
const DB_CONTRACT_TYPES = ['rdb-schema'];
const TAIL = 2000;

const CHECKS = [
  ['scope', '担当の変更が、distillery2 が作るファイルに及んでいない'],
  ['conventions', '基盤の決めごとの文書があり、後の段が頼る決めごとが載っている'],
  ['gitignore', '.gitignore の管理ブロックが最新 (実行の記録の置き場が git の管理外)'],
  ['commands', '実行設定に、ゲートが回すコマンドがそろっている'],
  ['unit_test_files', 'ティアごとに、単体テストのファイルが 1 つ以上ある'],
  ['contract_test_files', '契約を提供するティアごとに、契約テストのファイルが 1 つ以上ある'],
  ['migration_files', 'DB の契約に表があるなら、移行ファイルがある'],
  ['hook', 'commit のときの hook が入っている'],
  ['ci', 'CI が PR で起動し、リポを全履歴で取り出して、一括チェックを絞らずに呼ぶ'],
  ['gates', 'ゲートが、基盤の受理の厳しさで通る'],
  ['sample_steps', '見本の step 定義のファイルが、実行設定の step 定義の置き場にあり、シナリオの道具が読んでいる'],
  ['full_check', '一括チェックが、絞らずに回して通る'],
  ['clean_tree', '検査の後で、作業ツリーに新しい変更が出ていない'],
];
const CHECK_IDS = CHECKS.map(([id]) => id);

class UsageError extends Error {}

function parseArgs(argv) {
  const o = { cwd: process.cwd(), base: null, config: '.distillery/config.yaml', only: null, handoffs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--base') o.base = next();
    else if (a === '--sample') {
      o.sample = next();
      if (!validScenarioSlug(o.sample)) throw new UsageError(`--sample は kebab-case の slug: ${o.sample}`);
    }
    else if (a === '--config') o.config = next();
    else if (a === '--handoff') o.handoffs.push(next());
    else if (a === '--only') o.only = String(next() || '').split(',').map((s) => s.trim()).filter(Boolean);
    else throw new UsageError(`不明な引数: ${a}`);
  }
  if (!o.base) throw new UsageError('--base <担当を派遣する前の commit> が要る');
  if (o.only) {
    const unknown = o.only.filter((id) => !CHECK_IDS.includes(id));
    if (unknown.length || !o.only.length) throw new UsageError(`--only は ${CHECK_IDS.join(' / ')}: ${unknown.join(', ') || '(空)'}`);
  }
  return o;
}

const git = (root, args) => spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8' });
const norm = (p) => String(p).split(path.sep).join('/').replace(/^\.\//, '');
const tail = (s, n = TAIL) => String(s || '').slice(-n);
const pass = (details = {}) => ({ status: 'pass', reason: null, details });
const fail = (reason, details = {}) => ({ status: 'fail', reason, details });
const skipped = (reason, details = {}) => ({ status: 'skipped', reason, details });

/** リポのファイル (追跡しているものと、無視されていない未追跡のもの)。作業ツリーに無いものは除く */
function repoFiles(root) {
  const r = git(root, ['ls-files', '-co', '--exclude-standard', '-z']);
  if (r.status !== 0) throw new UsageError(`git ls-files が失敗 (git のリポでない?): ${String(r.stderr).trim()}`);
  return r.stdout.split('\0').filter(Boolean).map(norm).filter((p) => fs.existsSync(path.join(root, p)));
}

/** base の commit から作業ツリーまでに変わったファイル (追加・変更・削除。無視されているファイルは入らない) */
function changedSince(root, base) {
  const baseTree = git(root, ['rev-parse', '--verify', '-q', `${base}^{tree}`]);
  if (baseTree.status !== 0) throw new UsageError(`--base の commit が見つからない: ${base}`);
  const tree = worktreeTree(root);
  if (!tree) throw new UsageError('作業ツリーの内容を読めない (git のリポでない?)');
  const r = git(root, ['diff-tree', '-r', '--no-renames', '--name-only', baseTree.stdout.trim(), tree]);
  return { tree, files: r.status === 0 ? r.stdout.split('\n').filter(Boolean).map(norm) : [] };
}

/**
 * 担当が変えてはいけないファイル (distillery2 が作る・進行役が直すもの) か。当たれば、何のファイルかを返す。
 * 入口の文書 (docs/README.md) と課題の一覧は、進行役が受理の中で作り直すので入れない。基盤の決めごとの文書 (docs/foundation/) は担当が書くので入れない。
 */
function protectedKind(p, generators) {
  if (p === 'docs/README.md' || p.startsWith('docs/feedback/')) return null;
  // 基盤の決めごとの文書は、担当が書く (distillery2 のスクリプトは作り直さない)
  if (p.startsWith(`${path.posix.dirname(conventions.CONVENTIONS_REL)}/`)) return null;
  if (p.startsWith('docs/adr/')) return '決定の記録';
  if (p.startsWith('docs/requirements/')) return '要求';
  if (p.startsWith('docs/rules/')) return '開発ルール';
  if (p.startsWith('docs/')) return '文書';
  if (p.startsWith('contracts/')) return '契約';
  if (p === '.distillery/config.yaml') return '実行設定';
  if (p === '.distillery/distillery2.lock.json') return '一括チェックが使う distillery2 の版の記録';
  if (p.startsWith('.githooks/')) return 'commit のときの hook';
  const g = generators.find((e) => e.id !== 'docs-readme' && matches(e.outputs, p));
  return g ? `distillery2 の生成物 (${g.id})` : null;
}

function checkScope(ctx) {
  const hits = ctx.changed.map((p) => ({ path: p, kind: protectedKind(p, ctx.generators) })).filter((h) => h.kind);
  const details = { changed: ctx.changed.length, violations: hits };
  if (hits.length) return fail(`担当が変えてはいけないファイルが変わっている (直す必要があれば、担当が引き継ぎファイルに書き、進行役が上流へ戻す): ${hits.map((h) => `${h.path} (${h.kind})`).join(', ')}`, details);
  return pass(details);
}

/** 引き継ぎファイルを読む (YAML か JSON)。読めなければ、検査できない誤り */
function loadHandoff(root, rel) {
  const f = path.resolve(root, rel);
  if (!fs.existsSync(f)) throw new UsageError(`--handoff の引き継ぎファイルが無い: ${rel}`);
  const text = fs.readFileSync(f, 'utf8');
  try { return f.endsWith('.json') ? JSON.parse(text) : parseYaml(text); } catch (e) { throw new UsageError(`--handoff の引き継ぎファイルを読めない: ${rel}: ${e.message}`); }
}

function checkConventions(ctx) {
  const r = conventions.check(ctx.root, { handoffs: ctx.handoffs });
  const details = { file: conventions.CONVENTIONS_REL, entries: r.entries.map((e) => ({ id: e.id, title: e.title, stages: e.stages })), handoffs: ctx.handoffRels, referenced: r.referenced };
  if (r.errors.length) return fail(`基盤の決めごとの文書が条件を満たさない (担当が書く。書き方は d2-foundation の SKILL.md「基盤の決めごと」): ${r.errors.join(' / ')}`, { ...details, errors: r.errors });
  return pass(details);
}

/** 管理ブロックが git の管理外にする規則に当たるのに、git が追跡しているファイル (.gitignore は、追跡済みのファイルには効かない) */
function trackedButIgnored(root) {
  const r = git(root, ['ls-files', '-c', '-i', '-z', ...gitignore.IGNORE_PATTERNS.flatMap((p) => ['-x', p])]);
  if (r.status !== 0) throw new Error(`git ls-files が失敗: ${String(r.stderr).trim()}`);
  return r.stdout.split('\0').filter(Boolean).map(norm);
}

function checkGitignore(ctx) {
  const r = gitignore.run({ cwd: ctx.root, check: true });
  if (r.changed) return fail('.gitignore に distillery2 の管理ブロックが無いか、行が変えられている (node <skills>/d2-foundation/scripts/genGitignore.js --cwd . で直す。担当は管理ブロックの外 (終わりの印の下) にだけ行を足す)');
  const tracked = trackedButIgnored(ctx.root);
  if (tracked.length) return fail(`管理ブロックが git の管理外にする置き場に、git が追跡しているファイルがある (.gitignore は追跡済みのファイルには効かないので、実行の記録が commit に入る。git rm --cached で追跡を外す): ${tracked.slice(0, 20).join(', ')}${tracked.length > 20 ? ` (他 ${tracked.length - 20} 件)` : ''}`, { tracked });
  return pass();
}

/** 契約を提供するティアの id */
function providerIds(config) {
  const fromContracts = (config.contracts || []).map((c) => c && c.provider).filter(Boolean);
  const fromTiers = (config.tiers || []).filter((t) => t && (t.provides || []).length).map((t) => t.id);
  return new Set([...fromContracts, ...fromTiers]);
}

function checkCommands(ctx) {
  const { config } = ctx;
  const problems = [];
  const tiers = (config.tiers || []).filter((t) => t && t.id);
  if (!tiers.length) problems.push('実行設定にティアが無い');
  const providers = providerIds(config);
  const needReport = (cmd, where) => { if (!String(cmd).includes('{report}')) problems.push(`${where}: コマンドに {report} が無い (レポートを書かないテストは、結果を照合できない)`); };
  for (const t of tiers) {
    const c = t.commands || {};
    if (!c.unit) problems.push(`ティア ${t.id}: 単体テストのコマンド (commands.unit) が無い`);
    else needReport(c.unit, `ティア ${t.id} の unit`);
    if (!Array.isArray(t.unit_tests) || !t.unit_tests.length) problems.push(`ティア ${t.id}: 単体テストのファイルの glob (unit_tests) が無い`);
    if (providers.has(t.id)) {
      if (!c.contract) problems.push(`ティア ${t.id}: 契約を提供するのに、契約テストのコマンド (commands.contract) が無い`);
      else needReport(c.contract, `ティア ${t.id} の contract`);
    }
  }
  const cmds = config.commands || {};
  for (const [key, label] of [['uc_bdd', '機能のシナリオ'], ['acceptance_api', '受入']]) {
    if (!cmds[key]) problems.push(`${label}のコマンド (commands.${key}) が無い`);
    else needReport(cmds[key], `commands.${key}`);
  }
  if (!cmds.secrets) problems.push('秘密情報の検出のコマンド (commands.secrets) が無い');
  // 回さないと決めた観点 (決定の記録で none)。誤りではないが、何が回らないかを結果に残す
  const absent = ['generate', 'format', 'quality', 'arch_test'].filter((k) => !cmds[k]);
  const details = { tiers: tiers.map((t) => ({ id: t.id, commands: Object.keys(t.commands || {}), provider: providers.has(t.id) })), repo: Object.keys(cmds), not_run: absent };
  if (problems.length) return fail(`実行設定のコマンドが足りない (決定の記録の機械チェックの欄を直し、実行設定を作り直す。戻し先は決定): ${problems.join(' / ')}`, { ...details, problems });
  return pass(details);
}

/** ティアのフォルダの下で、glob (ティアのフォルダからの相対) に当たるファイル */
function tierFiles(ctx, tier, globs) {
  const res = globs.map(globToRe);
  const prefix = `${tier.dir}/`;
  return ctx.files.filter((p) => p.startsWith(prefix) && res.some((re) => re.test(p.slice(prefix.length))));
}

function checkTestFiles(ctx, kind) {
  const all = tiersOf(ctx.config) || [];
  const providers = providerIds(ctx.config);
  const targets = kind === 'unit' ? all : all.filter((t) => providers.has(t.id));
  if (!targets.length) return skipped(kind === 'unit' ? '実行設定にティアが無い' : '契約を提供するティアが無い');
  const globs = (kind === 'unit' ? unitTestGlobs(ctx.config) : contractTestGlobs(ctx.config)).globs;
  const perTier = targets.map((t) => ({ tier: t.id, globs: globs[t.id] || [], files: tierFiles(ctx, t, globs[t.id] || []) }));
  const empty = perTier.filter((x) => !x.files.length);
  const details = { tiers: perTier.map((x) => ({ tier: x.tier, globs: x.globs, count: x.files.length, files: x.files.slice(0, 20) })) };
  const what = kind === 'unit' ? '単体テスト' : '契約テスト';
  if (empty.length) return fail(`${what}の glob に当たるファイルが 1 つも無いティア: ${empty.map((x) => `${x.tier} (${x.globs.join(', ') || 'glob なし'})`).join(' / ')} (${what}の道具が動くことを示すテストを、決めた置き場に 1 本以上置く)`, details);
  return pass(details);
}

/** DB の契約の表 (契約のまとめから)。契約が無ければ空 */
function dbTables(root) {
  const dir = path.join(root, 'contracts');
  if (!fs.existsSync(dir)) return [];
  return require('../../d2-contract/scripts/lib/contractKinds').bundleElements(dir, DB_CONTRACT_TYPES);
}

function checkMigrationFiles(ctx) {
  const tables = dbTables(ctx.root);
  if (!tables.length) return skipped('DB の契約に表が無い (最初に表を足す機能の段で、同じことを確かめる)');
  const db = ctx.config.test_db && typeof ctx.config.test_db === 'object' ? ctx.config.test_db : null;
  const globs = db && Array.isArray(db.migrations) ? db.migrations.map(norm) : [];
  if (!globs.length) return fail(`DB の契約に表が ${tables.length} 件あるのに、実行設定に移行ファイルの glob (test_db.migrations) が無い (決定の記録の checks.test_db.migrations に書く。戻し先は決定)`, { tables: tables.map((t) => t.id) });
  const res = globs.map(globToRe);
  const files = ctx.files.filter((p) => res.some((re) => re.test(p)));
  const details = { tables: tables.map((t) => t.id), globs, files: files.slice(0, 20) };
  if (!files.length) return fail(`DB の契約に表が ${tables.length} 件あるのに、移行ファイルが無い (glob: ${globs.join(', ')})`, details);
  return pass(details);
}

function checkHook(ctx) {
  const hooksPath = git(ctx.root, ['config', '--get', 'core.hooksPath']).stdout.trim();
  const hasHook = fs.existsSync(path.join(ctx.root, '.githooks', 'commit-msg'));
  const hasCheck = fs.existsSync(path.join(ctx.root, 'scripts', 'check.mjs'));
  const details = { hooks_path: hooksPath || null, commit_msg: hasHook, check_script: hasCheck };
  const problems = [];
  if (hooksPath.replace(/\/+$/, '') !== '.githooks') problems.push(`git config core.hooksPath が .githooks でない (今の値: ${hooksPath || '未設定'})`);
  if (!hasHook) problems.push('.githooks/commit-msg が無い');
  if (!hasCheck) problems.push('scripts/check.mjs が無い');
  if (problems.length) return fail(`${problems.join(' / ')} (node <skills>/d2-foundation/scripts/genCheck.js --cwd . が作って入れる)`, details);
  return pass(details);
}

// CI の定義の読み手は、PR の取り込み (deliverPr.js) と共通 (d2-common/scripts/lib/ciWorkflows.js)。
// 決まり: 一括チェックは、それだけを実行する手順に書く (run が呼び出しの 1 行だけで、手順と job に条件が無いものだけを数える)
const { readWorkflows, checkCalls } = require('../../d2-common/scripts/lib/ciWorkflows');

function checkCi(ctx) {
  const workflows = readWorkflows(ctx.root);
  const summary = workflows.map(({ text, name, full, jobs, shallow, ...w }) => w);
  let delivery;
  try { delivery = deliveryMode(ctx.root, ctx.configRel); } catch (e) { return fail(e.message, { workflows: summary }); }
  const details = { delivery, workflows: summary };
  const problems = [];
  if (!workflows.length) problems.push('CI の定義 (.github/workflows/*.yml) が無い');
  const onPr = workflows.filter((w) => w.pull_request);
  if (workflows.length && !onPr.length) problems.push('PR で起動する CI の定義が無い (起動条件に pull_request が要る)');
  const full = onPr.filter((w) => w.full);
  if (onPr.length && !full.length) problems.push('PR で起動する CI が、一括チェックを絞らずに呼んでいない (一括チェックは、それだけを実行する手順に書く: run は node scripts/check.mjs --mode ci の 1 行だけ。--only や --no-codegen を付けない。前に置けるのは環境変数の代入だけで、&&・||・;・|・リダイレクト・行の継続があれば数えない。その手順に if・continue-on-error・shell があるもの、job に if・continue-on-error があるものも数えない。準備は別の手順に、環境変数は手順の env に書く)');
  // 一括チェックを呼ぶ job は、リポを全履歴で取り出す (生成物の鮮度の検査が、基準の commit を git の履歴から引く。履歴 1 commit の取り方では、最初の PR の CI が必ず落ちる)
  const shallow = full.flatMap((w) => (w.shallow || []).map((s) => `${w.file} の job ${s.job}: ${s.reason}`));
  details.shallow = shallow;
  if (shallow.length) problems.push(`一括チェックを呼ぶ job が、リポを全履歴で取り出していない (生成物の鮮度の検査は、基準の commit を git の履歴から引いて比べるので、履歴の一部だけの取り方では必ず落ちる。一括チェックの手順の前の、リポを取り出す手順 (uses: actions/checkout) に with の fetch-depth: 0 を書く。その手順に if を付けない): ${shallow.join(' / ')}`);
  const unreadable = workflows.filter((w) => w.parse_error);
  if (unreadable.length) problems.push(`CI の定義を YAML として読めない: ${unreadable.map((w) => `${w.file} (${w.parse_error})`).join(', ')}`);
  // 実行設定の準備の手順のうち、uses (公開されている手順) は、CI の定義に同じものがあること。run の手順の中身は、目と最初の PR の CI で確かめる
  const setup = ctx.config.ci && Array.isArray(ctx.config.ci.setup) ? ctx.config.ci.setup : [];
  const uses = setup.map((s) => s && s.uses).filter(Boolean).map(String);
  const allText = (full.length ? full : onPr).map((w) => w.text).join('\n');
  const missingUses = uses.filter((u) => !allText.includes(u));
  details.setup_uses = uses;
  if (onPr.length && missingUses.length) problems.push(`決定の記録の CI の準備の手順が、CI の定義に無い: ${missingUses.join(', ')}`);
  if (delivery === 'pr') {
    const r = spawnSync(process.execPath, [DELIVER_PR, 'check', ctx.root, '--require-ci'], { encoding: 'utf8' });
    let json = null;
    try { json = JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch { json = null; }
    details.pr_check = { exit: r.status, reason: json && json.reason ? json.reason : null, error: json && json.error ? json.error : null };
    if (r.status !== 0) problems.push(`PR の流れが使えない (deliverPr.js check --require-ci が exit ${r.status}${json && json.error ? `: ${json.error}` : ''}。exit 3 と 4 は人に返す)`);
  }
  if (problems.length) return fail(problems.join(' / '), details);
  return pass(details);
}

function checkGates(ctx) {
  const args = [RUN_GATES, '--uc', ctx.sample, '--contract-elements', 'all', '--contract-tests', 'present', '--config', ctx.configRel, '--cwd', ctx.root, '--json'];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let summary = null;
  try { summary = JSON.parse(r.stdout); } catch { summary = null; }
  if (!summary) return fail(`ゲートを回せなかった (runGates.js が exit ${r.status}): ${tail(`${r.stdout}${r.stderr}`, 600).trim()}`, { exit: r.status });
  const gates = (summary.gates || []).map((g) => ({ name: g.name, status: g.status, ...(g.note ? { note: g.note } : {}) }));
  const failedJobs = (summary.gates || []).flatMap((g) => (g.jobs || []).filter((j) => j.status === 'fail').map((j) => ({
    gate: g.name, name: j.name, ...(j.tier ? { tier: j.tier } : {}), exit: j.exit, ...(j.note ? { note: j.note } : {}), ...(j.failed_tests ? { failed_tests: j.failed_tests } : {}), output_tail: tail(j.output_tail, 1200),
  })));
  const contract = (summary.gates || []).find((g) => g.name === 'contract');
  const elements = contract && contract.contract_elements ? contract.contract_elements : null;
  const details = { exit: r.status, gates, contract_elements: elements, failed_jobs: failedJobs };
  const problems = [];
  if (r.status !== 0 || !gateRecordReady(summary, ctx.sampleUc, ctx.sample)) {
    const notPassed = gates.filter((g) => !gateSucceeded(g, ctx.sampleUc));
    problems.push(`通らなかったゲート: ${notPassed.map((g) => `${g.name} (${g.status}${g.note ? `。${g.note}` : ''})`).join(' / ') || `ゲートの記録が不完全です (runGates.js: exit ${r.status})`}`);
  }
  // 表の契約テストは、基盤の時点で通す (移行ファイルだけで確かめられる)。保留にしてよいのは、実装が無いと確かめられない要素だけ
  const heldTables = elements && Array.isArray(elements.on_hold) ? elements.on_hold.filter((e) => DB_CONTRACT_TYPES.includes(e.type)) : [];
  if (heldTables.length) problems.push(`表の契約テストが通っていない (保留か、飛ばしている): ${heldTables.map((e) => e.id).join(', ')} (表は、移行を流した DB と照合して通す。保留にしてよいのは、コマンド・operation・メッセージの契約テストだけ)`);
  if (problems.length) return fail(problems.join(' / '), details);
  return pass(details);
}

/**
 * 機能のシナリオのレポートから、step ごとの定義の場所 (ファイル) を集める。
 * 読むのは「feature の配列 → elements[].steps[].match.location」の形 (step ごとに定義の場所を持つレポート) だけ。ほかの形・読めないレポートは null (確かめられない)
 */
function stepLocations(root, reportFile) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(reportFile, 'utf8')); } catch { return null; }
  if (!Array.isArray(doc)) return null;
  let realRoot = root;
  try { realRoot = fs.realpathSync(root); } catch { /* そのまま */ }
  const files = new Set();
  for (const feature of doc) for (const el of (feature && Array.isArray(feature.elements) ? feature.elements : [])) for (const step of (el && Array.isArray(el.steps) ? el.steps : [])) {
    const loc = step && step.match && typeof step.match.location === 'string' ? step.match.location : null;
    if (!loc) continue;
    let file = loc.replace(/^file:\/\//, '').replace(/(?::\d+){1,2}$/, '');
    if (path.isAbsolute(file)) file = [root, realRoot].map((r) => path.relative(r, file)).find((r) => !r.startsWith('..')) || file;
    files.add(norm(file));
  }
  return files.size ? [...files].sort() : null;
}

function checkSampleSteps(ctx, gatesRan) {
  const layout = scenariosOf(ctx.config);
  const expected = stepFilePath(layout, ctx.sample);
  const details = { template: layout.steps, expected, exists: ctx.files.includes(expected), loaded: null };
  if (!details.exists) {
    // 近い名前のファイル (拡張子や置き場だけが違うもの) を添える
    const anyStep = globToRe(templateGlob(layout.steps));
    const base = path.posix.basename(expected).split('.')[0];
    details.candidates = ctx.files.filter((p) => !anyStep.test(p) && path.posix.basename(p).split('.')[0] === base && !globToRe(templateGlob(layout.uc)).test(p)).slice(0, 10);
    return fail(`見本の step 定義のファイルが、実行設定の step 定義の置き場に無い: ${expected} (置き場のひな形は ${layout.steps}。機能の担当は、この形のパスに step 定義を書く)。`
      + `${details.candidates.length ? `別の場所に見本の step 定義らしいファイルがある: ${details.candidates.join(', ')}。` : ''}`
      + '実行設定の置き場と、シナリオの道具の設定が読むファイルの形が食い違っていないかを確かめる。担当が合わせられるなら、見本の step 定義を置き場に置き、シナリオの道具の設定がその形のファイルを読むようにする。'
      + '置き場そのものを変える必要があれば、決定の記録の testing.scenarios.steps を直す (戻し先は決定)', details);
  }
  // 受入の step 定義の置き場を別にした構成では、そちらにも見本を置く (機能の担当は、受入の step をそのひな形のパスに書く)
  const expectedAcceptance = acceptanceStepFilePath(layout, ctx.sample);
  const separateAcceptance = expectedAcceptance !== expected && !acceptanceExemption('acceptance', ctx.sampleUc);
  if (separateAcceptance) {
    details.acceptance_template = layout.acceptance_steps;
    details.expected_acceptance = expectedAcceptance;
    details.acceptance_exists = ctx.files.includes(expectedAcceptance);
    if (!details.acceptance_exists) {
      return fail(`見本の受入の step 定義のファイルが、実行設定の受入の step 定義の置き場に無い: ${expectedAcceptance} (置き場のひな形は ${layout.acceptance_steps}。機能の担当は、受入のシナリオの step をこの形のパスに書く)。`
        + '見本のシナリオのうち @acceptance を付けたものの step を 1 つ以上このファイルで定義し、シナリオの道具の設定がこの形のファイルを読むようにする。'
        + '置き場そのものを変える必要があれば、決定の記録の testing.scenarios.acceptance_steps を直す (戻し先は決定)', details);
    }
  }
  if (!gatesRan) return pass({ ...details, note: 'ゲートを回していないので、シナリオの道具がこのファイルを読むことは確かめていない' });
  const reports = path.join(ctx.root, '.distillery', 'runs', ctx.sample, 'reports');
  const unverified = [];
  // 機能のシナリオ: 見本の step 定義
  const locations = stepLocations(ctx.root, path.join(reports, 'uc-bdd.json'));
  if (!locations) unverified.push('機能のシナリオのレポートに、step ごとの定義の場所が無い (確かめられない形)。ファイルがあることだけを確かめた');
  else {
    details.loaded = locations.includes(expected);
    details.step_files = locations;
    if (!details.loaded) return fail(`シナリオの道具が、見本の step 定義のファイル (${expected}) を読んでいない。見本のシナリオの step は、別のファイルの定義で動いた: ${locations.join(', ')}。`
      + '見本のシナリオの step のうち 1 つ以上を、このファイルで定義し、シナリオの道具の設定がこの置き場の形のファイルを読むようにする', details);
  }
  // 受入のシナリオ: 受入の step 定義 (置き場を別にした構成だけ)。機能のレポートの形とは別に判定する。
  // 読むのは、今の構成で回す受入のレポートだけ (画面を通す受入を回さない構成では、前の実行の古いレポートを読まない)
  if (separateAcceptance) {
    const browser = Boolean(ctx.config && ctx.config.capabilities && ctx.config.capabilities.browser);
    const files = ['acceptance-api.json', ...(browser ? ['acceptance-browser.json'] : [])];
    // レポートごとに読む: 場所を持つもの (配列) と、在るが場所を持たないもの (null)。無いレポート (回っていない) は数えない
    const per = files.filter((f) => fs.existsSync(path.join(reports, f))).map((f) => stepLocations(ctx.root, path.join(reports, f)));
    const acc = per.filter(Boolean).flat();
    const unknown = per.some((x) => !x) || !per.length;
    if (acc.length) details.acceptance_step_files = [...new Set(acc)].sort();
    if (acc.includes(expectedAcceptance)) details.acceptance_loaded = true;
    else if (unknown) unverified.push('受入のシナリオのレポートに、step ごとの定義の場所が無いものがある (確かめられない形)。受入の step 定義は、ファイルがあることだけを確かめた');
    else {
      details.acceptance_loaded = false;
      if (!details.acceptance_loaded) return fail(`シナリオの道具が、見本の受入の step 定義のファイル (${expectedAcceptance}) を読んでいない。受入の見本のシナリオの step は、別のファイルの定義で動いた: ${details.acceptance_step_files.join(', ')}。`
        + '@acceptance を付けた見本のシナリオの step のうち 1 つ以上を、このファイルで定義し、シナリオの道具の設定がこの置き場の形のファイルを読むようにする', details);
    }
  }
  if (unverified.length) return pass({ ...details, unverified: true, note: `${unverified.join('。')}。シナリオの道具がこのファイルを読むことは、目で確かめる項目 11 で確かめる` });
  return pass(details);
}

function checkFull(ctx) {
  if (!fs.existsSync(path.join(ctx.root, 'scripts', 'check.mjs'))) return fail('scripts/check.mjs が無い (node <skills>/d2-foundation/scripts/genCheck.js --cwd . が作る)');
  const r = spawnSync(process.execPath, ['scripts/check.mjs', '--mode', 'ci'], { cwd: ctx.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CI: 'true', D2_SKILLS: SKILLS } });
  const details = { exit: r.status, output_tail: tail(`${r.stdout}${r.stderr}`) };
  if (r.status !== 0) return fail(`一括チェック (node scripts/check.mjs --mode ci) が exit ${r.status} (CI が同じものを回すので、このままでは基盤の PR の CI が落ちる)`, details);
  return pass(details);
}

function checkCleanTree(ctx, ran) {
  if (!ran.length) return skipped('ゲートも一括チェックも回していない');
  const after = worktreeTree(ctx.root);
  if (!after) return fail('検査の後の作業ツリーの内容を読めない');
  if (after === ctx.tree) return pass({ ran });
  const r = git(ctx.root, ['diff-tree', '-r', '--no-renames', '--name-only', ctx.tree, after]);
  const files = r.status === 0 ? r.stdout.split('\n').filter(Boolean).map(norm) : [];
  return fail(`検査を回したら、作業ツリーに新しい変更が出た (検査が作るファイルを無視する規則が足りないか、検査が追跡しているファイルを書き換えた): ${files.slice(0, 20).join(', ')}${files.length > 20 ? ` (他 ${files.length - 20} 件)` : ''}`, { ran, files });
}

function run(o) {
  const root = o.cwd;
  const configPath = path.resolve(root, o.config);
  if (!fs.existsSync(configPath)) throw new UsageError(`実行設定が無い: ${configPath}`);
  let config;
  try { config = parseYaml(fs.readFileSync(configPath, 'utf8')) || {}; } catch (e) { throw new UsageError(`実行設定を読めない: ${e.message}`); }
  const sample = o.sample ?? (config.foundation_sample === undefined ? DEFAULT_SAMPLE : config.foundation_sample);
  if (!validScenarioSlug(sample)) throw new UsageError(`foundation_sample は kebab-case の slug: ${sample}`);
  const { tree, files: changed } = changedSince(root, o.base);
  const handoffRels = o.handoffs || [];
  const sampleUc = findUseCase(root, config.docs_root || 'docs', sample) || { slug: sample };
  const ctx = { root, config, configRel: o.config, sample, sampleUc, tree, changed, files: repoFiles(root), generators: generatorsFor(tiersOf(config), scenariosOf(config)), handoffRels, handoffs: handoffRels.map((h) => loadHandoff(root, h)) };
  const want = (id) => !o.only || o.only.includes(id);
  const results = {};
  const put = (id, fn) => { if (want(id)) { try { results[id] = fn(); } catch (e) { if (e instanceof UsageError) throw e; results[id] = fail(`検査の途中で誤り: ${e.message}`); } } };
  put('scope', () => checkScope(ctx));
  put('conventions', () => checkConventions(ctx));
  put('gitignore', () => checkGitignore(ctx));
  put('commands', () => checkCommands(ctx));
  put('unit_test_files', () => checkTestFiles(ctx, 'unit'));
  put('contract_test_files', () => checkTestFiles(ctx, 'contract'));
  put('migration_files', () => checkMigrationFiles(ctx));
  put('hook', () => checkHook(ctx));
  put('ci', () => checkCi(ctx));
  put('gates', () => checkGates(ctx));
  put('sample_steps', () => checkSampleSteps(ctx, Boolean(results.gates)));
  put('full_check', () => checkFull(ctx));
  put('clean_tree', () => checkCleanTree(ctx, ['gates', 'full_check'].filter((id) => results[id])));
  const checks = CHECKS.filter(([id]) => results[id]).map(([id, title]) => ({ id, title, ...results[id] }));
  const out = { ok: checks.every((c) => c.status !== 'fail'), partial: Boolean(o.only), base: o.base, sample, checks };
  // 結果を実行の記録にも残す (headless では標準出力を保存できない)。作業ツリーの比較の後に書く
  const reportsDir = path.join(root, '.distillery', 'runs', sample, 'reports');
  try { fs.mkdirSync(reportsDir, { recursive: true }); fs.writeFileSync(path.join(reportsDir, 'foundation.json'), `${JSON.stringify(out, null, 2)}\n`); } catch { /* 書けなくても結果は標準出力に出る */ }
  return out;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); console.error('Usage: checkFoundation.js --base <rev> [--cwd <repo>] [--sample <slug>] [--config <path>] [--only <項目,項目>] [--handoff <引き継ぎファイル> ...]'); return 2; }
  let out;
  try { out = run(o); } catch (e) {
    if (e instanceof UsageError) { console.error(`checkFoundation: ${e.message}`); return 2; }
    throw e;
  }
  console.log(JSON.stringify(out, null, 2));
  return out.ok ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { CHECK_IDS, DEFAULT_SAMPLE, parseArgs, protectedKind, readWorkflows, checkCalls, trackedButIgnored, providerIds, run, main, UsageError };
