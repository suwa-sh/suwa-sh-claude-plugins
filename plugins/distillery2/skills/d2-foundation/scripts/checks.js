'use strict';
/**
 * checks.js — 機械チェックの ADR (front matter の checks) から、config のコマンドを作る (0.3.0。0.5.0 で「決定の記録に全部書く」形に)
 *
 * 観点:
 *   ティアごと (tiers): format / lint / build / test / contract / security
 *   リポ全体 (repo):    generate / format / lint / security / arch / uc_bdd / acceptance_api / acceptance_browser
 * 言語ごとの既定は持たない。ティアの 6 観点と、リポ全体の generate / format / lint / security / uc_bdd / acceptance_api は必ず書く
 * (書き忘れは誤り。黙って別の言語の道具に落とさない)。arch と acceptance_browser は、書かなければ回さない (none)。
 * none にできない観点: ティアの test (単体テスト)、リポ全体の uc_bdd・acceptance_api・security、契約を提供するティアの contract。
 * どれも、ゲートが必ず回して、通ることを取り込みの条件にする検査である (none を受け付けると、基盤の受理と機能のゲートが必ず落ちる)。
 *
 * ADR の書き方 (accepted で scope に system を含む 1 本だけ。validateAdr が検査):
 *   checks:
 *     repo:
 *       generate: none                                   # 契約からのコードなどを作り直すコマンド。無ければ none
 *       format:   {cmd: "qlty check --no-fix --no-progress --no-upgrade-check --filter shfmt --fail-level fmt {files}"}
 *       lint:     qlty
 *       security: [secrets]
 *       uc_bdd: cucumber-js
 *       acceptance_api: cucumber-js
 *     tiers:
 *       "*":   {format: none, lint: none, security: none}   # ティア id で上書きできる
 *       tool:
 *         build:    {cmd: "find {dir} -name '*.sh' -print0 | xargs -0 -n1 bash -n"}
 *         test:     {cmd: "bats -r --formatter tap {dir}/test/unit >{report}", report: tap, files: ["test/unit/**\/*.bats"]}
 *         contract: {cmd: "node --test --test-reporter=tap {dir}/test/contract/*.test.mjs >{report}", report: tap, files: ["test/contract/**"]}
 *     test_db:                                           # テスト用の DB。DB を使わなければ none
 *       prepare: {cmd: "bash scripts/db/test-db.sh prepare"}   # 空の DB を用意する
 *       migrate: {cmd: "bash scripts/db/migrate.sh"}           # 移行を流す
 *       stop:    {cmd: "bash scripts/db/test-db.sh stop"}      # 止める (要らなければ none か、書かない)
 *       env:     {DATABASE_URL: "postgresql://127.0.0.1:54329/app_test"}   # 接続先を渡す環境変数 (prepare・migrate・契約テスト・シナリオに同じ値を渡す)
 *       migrations: ["tool/migrations/**"]               # 移行ファイルの glob (リポのルートからの相対。足すだけで、既存を書き換えない)
 *     ci:
 *       setup:                                           # CI の準備の手順 (言語の実行環境・道具・テスト用の DB)。要らなければ空の並び []
 *         - {name: "Go を入れる", uses: "actions/setup-go@v5", with: {go-version: "1.23"}}
 *         - {run: "sudo apt-get install -y -qq postgresql"}
 * 値は 3 通り:
 *   - {cmd: "<コマンド>", report: "<レポートの形>"}。{dir} はティアのフォルダ、{name} はその末尾の名前、{report} はレポートの出力先、
 *     {slug} は機能の slug、{files} は検査するファイル (hook はコミットするファイル、ゲートと CI は全体を表す `.`)。
 *     テスト (ティアの test / contract、リポ全体の uc_bdd / acceptance_*) は、{report} と report (vitest-json / cucumber-json / junit-xml / tap) が必須。
 *     ティアの test と contract には files: ["<glob>"] (単体テスト・契約テストのファイル。ティアのフォルダからの相対) が必須
 *     (足場の段の受理 d2-common/scripts/checkScaffoldChanges.js が、変えてよいファイルを見分けるのに使う)
 *   - 名前で書ける道具 (下の COMMON_*_TOOLS。qlty / secrets / sast / cucumber-js / dependency-cruiser)
 *   - none (その観点を回さない。上の「none にできない観点」には書けない)
 * 整形・lint・セキュリティは qlty をリポ全体で 1 回回す形にできる (ティアの format / lint / security を none にする)。
 * 整形の検査と lint の検査は、落とす水準が違うので分けて書く (整形は `--filter <整形器> --fail-level fmt`、lint は `--no-formatters --fail-level medium`)。
 * repo.arch (依存の向き) は dependency-cruiser (JS/TS の import) / {cmd} / none。配列で複数を回せる。
 * 文字ベースの検査 (text) は 0.5.0 で外した (言語ごとの読み方をプラグインに持たない)。ほかの言語は、その言語の道具を {cmd} で書く。
 */
const { tierDir } = require('../../d2-common/scripts/lib/tierPaths');
const { globProblems, GLOB_SYNTAX } = require('../../d2-common/scripts/lib/glob');

const QLTY = 'qlty check --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium';
const QLTY_ALL = QLTY.replace('qlty check', 'qlty check --all');

const TIER_ASPECTS = ['format', 'lint', 'build', 'test', 'contract', 'security'];
const REPO_ASPECTS = ['generate', 'format', 'lint', 'security', 'arch', 'uc_bdd', 'acceptance_api', 'acceptance_browser'];
/** 書かなければ誤りになるリポ全体の観点 (arch と acceptance_browser は、書かなければ none) */
const REPO_REQUIRED = ['generate', 'format', 'lint', 'security', 'uc_bdd', 'acceptance_api'];
const REPO_OPTIONAL_DEFAULTS = { arch: 'none', acceptance_browser: 'none' };
const REPORT_FORMATS = ['vitest-json', 'cucumber-json', 'junit-xml', 'tap'];
/** レポートを {report} に書くことが必須の観点 (条件 C2) */
const TIER_TEST_ASPECTS = ['test', 'contract'];
const REPO_TEST_ASPECTS = ['uc_bdd', 'acceptance_api', 'acceptance_browser'];
const TEST_DB_KEYS = ['prepare', 'migrate', 'stop', 'env', 'migrations'];

// どの言語でも使える道具 (名前で書ける)
const COMMON_TIER_TOOLS = {
  security: { sast: { cmd: `${QLTY} {dir}` } },
};
// secrets (秘密の検出) はリポ全体を見る
const COMMON_REPO_TOOLS = {
  lint: { qlty: { cmd: QLTY_ALL } },
  security: { secrets: { cmd: `${QLTY_ALL} --filter trufflehog` } },
  // arch は配列でも書ける (言語が混ざるリポで、言語ごとの道具を並べる)
  arch: {
    'dependency-cruiser': { cmd: 'npx depcruise --config .dependency-cruiser.cjs --output-type err {tier_dirs}' }, // ティアのフォルダだけ (共有のフォルダは構成によって無い。見るなら {cmd} で書く)
  },
  uc_bdd: { 'cucumber-js': { cmd: 'npx cucumber-js --tags "@uc:{slug}" --format json:{report}', report: 'cucumber-json' } },
  acceptance_api: { 'cucumber-js': { cmd: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and not @browser" --format json:{report}', report: 'cucumber-json' } },
  acceptance_browser: { 'cucumber-js': { cmd: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and @browser" --format json:{report}', report: 'cucumber-json' } },
};

class ChecksError extends Error {}

const isNone = (v) => v === 'none' || v === false;
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isMap = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/** 複数の道具をすべて回して、1 つでも落ちたら落ちる (&& でつなぐと前の道具が落ちたとき後ろが回らない) */
const allOf = (cmds) => (cmds.length === 1 ? cmds[0] : `(r=0; ${cmds.map((c) => `${c} || r=1`).join('; ')}; exit $r)`);

/** files (glob の並び) の検査。ティアのフォルダ (か、リポのルート) からの相対 */
function globList(v, where, base = 'ティアのフォルダ') {
  const bad = !Array.isArray(v) || !v.length || v.some((g) => typeof g !== 'string' || !g.trim() || g.startsWith('/') || g.split('/').includes('..'));
  if (bad) throw new ChecksError(`checks の ${where}: ${base}からの相対の glob の並びで書く (例 ["**/*_test.go"]。先頭の / と .. は使えない)`);
  // 後の検査 (足場の段の受理・基盤の受理・契約の変更の分類) が読めない書き方を、ここで誤りにする (読み方は d2-common/scripts/lib/glob.js の 1 か所)
  for (const g of v) {
    const problems = globProblems(g.trim());
    if (problems.length) throw new ChecksError(`checks の ${where}: glob に、読めない書き方がある: ${JSON.stringify(g)} (${problems.join('、')}。${GLOB_SYNTAX})`);
  }
  return v.map((g) => g.trim().replace(/^\.\//, ''));
}

/**
 * 対話なしの実行の許可の検査で止まる書き方 (担当が手元で同じコマンドを回せない)。当たれば理由、無ければ null。
 * コマンドは、どれもリポのルートで回る。ティアのフォルダで回す道具は、道具の作業フォルダの指定 (`<道具> -C {dir} ...` など) かスクリプトで書く
 */
function commandFormProblem(cmd) {
  const c = String(cmd).trim();
  if (/^cd\s+("[^"]*"|'[^']*'|\S+)\s*(&&|;)/.test(c)) return 'cd でフォルダを移ってつなぐ書き方は使えない (コマンドはリポのルートで回る。道具の作業フォルダの指定か、スクリプトで書く)';
  if (/^[A-Za-z_][A-Za-z0-9_]*=\S*\s+\S/.test(c)) return '環境変数をコマンドの前に置く書き方は使えない (テスト用の DB の接続先は test_db.env に書く。ほかはスクリプトの中で決める)';
  if (/;\s*echo\b[^|;&]*\$\?/.test(c)) return '終了コードを echo する後処理は付けない (コマンドの終了コードで合否を返す)';
  return null;
}
function requireRunnableForm(cmd, where) {
  const problem = commandFormProblem(cmd);
  if (problem) throw new ChecksError(`checks の ${where}: ${problem}: ${JSON.stringify(String(cmd).trim())}`);
}

/** 道具の指定 1 つを {cmd, report, files?} にする。none は null */
function resolveTool(table, aspect, v, where) {
  if (isNone(v)) return null;
  const isTier = /^tiers\./.test(where);
  if (isMap(v)) {
    if (typeof v.cmd !== 'string' || !v.cmd.trim()) throw new ChecksError(`checks の ${where}.${aspect}: {cmd: "..."} の cmd が空`);
    if (v.report !== undefined && !REPORT_FORMATS.includes(v.report)) throw new ChecksError(`checks の ${where}.${aspect}: report は ${REPORT_FORMATS.join(' / ')} のどれか (${JSON.stringify(v.report)})`);
    const unknown = Object.keys(v).filter((k) => !['cmd', 'report', 'files'].includes(k));
    if (unknown.length) throw new ChecksError(`checks の ${where}.${aspect}: 使える欄は cmd / report / files (${unknown.join(', ')})`);
    requireRunnableForm(v.cmd, `${where}.${aspect}`);
    const spec = { cmd: v.cmd.trim(), report: v.report || null };
    // 単体テスト・契約テストのファイルの glob (ティアの test と contract だけ。ティアのフォルダからの相対)
    if (v.files !== undefined) {
      if (!isTier || !TIER_TEST_ASPECTS.includes(aspect)) throw new ChecksError(`checks の ${where}.${aspect}: files (テストのファイルの glob) を書けるのは、ティアの test と contract だけ`);
      spec.files = globList(v.files, `${where}.${aspect}.files`);
    }
    return spec;
  }
  const known = table[aspect] || {};
  if (typeof v === 'string' && known[v]) return { cmd: known[v].cmd, report: known[v].report || null };
  if (aspect === 'arch' && v === 'text') throw new ChecksError(`checks の ${where}.arch: text (文字ベースの検査) は 0.5.0 で外した。その言語の依存の向きの道具を {cmd: "..."} で書く (検査しないなら none)`);
  throw new ChecksError(`checks の ${where}.${aspect} に知らない道具: ${JSON.stringify(v)} (名前で書ける道具: ${Object.keys(known).join(', ') || 'なし'}。それ以外は {cmd: "..."}、回さないなら none)`);
}

/** テストの観点は、レポートを {report} に書き、形を report で決める (条件 C2。レポートが無いと「先に落ちるテストを書いた」の確認と、契約テスト 0 件の検査がすり抜ける) */
function requireReport(spec, aspect, where) {
  if (!spec) return;
  if (!spec.cmd.includes('{report}')) throw new ChecksError(`checks の ${where}.${aspect}: コマンドに {report} が無い (テストのコマンドは、レポートを {report} の場所に書く)`);
  if (!spec.report) throw new ChecksError(`checks の ${where}.${aspect}: report (レポートの形: ${REPORT_FORMATS.join(' / ')}) が無い`);
}

/** 機械チェックの ADR の checks (無ければ null)。
 * adrs は adr.js の loadAdrs の形 ({file, ...front matter}) と、validateAdr の形 ({file, fm}) のどちらでもよい
 * (0.4.0 までは後者しか読めず、genConfig が渡す前者では常に null になり、ADR に書いた検査が設定に出なかった) */
function collectChecks(adrs) {
  const fmOf = (a) => (a && a.fm && typeof a.fm === 'object' ? a.fm : a) || {};
  const hit = adrs.map(fmOf).find((fm) => String(fm.status).toLowerCase() === 'accepted' && fm.checks);
  return hit ? hit.checks : null;
}

/** ティアを {id, dir, lang} にそろえる (文字列なら id) */
function asTier(tier) {
  if (typeof tier === 'string') return { id: tier };
  return tier || { id: '*' };
}

/** ティアの各観点の {cmd, report} (回さない観点は null)。security は配列 */
function tierCheckSpecs(checks, tierIn) {
  const tier = asTier(tierIn);
  const c = checks || {};
  const base = { ...((c.tiers || {})['*'] || {}), ...((c.tiers || {})[tier.id] || {}) };
  const where = `tiers.${tier.id}`;
  const missing = TIER_ASPECTS.filter((a) => base[a] === undefined);
  if (missing.length) {
    throw new ChecksError(`checks の ${where}: 観点 ${missing.join(' / ')} が決まっていない (機械チェックの ADR の checks.tiers の "*" かティア id に、{cmd: "..."} か none で書く。言語ごとの既定は無い)`);
  }
  const dir = tierDir(tier);
  const sub = (spec) => (spec ? { ...spec, cmd: spec.cmd.replace(/\{dir\}/g, dir).replace(/\{name\}/g, dir.split('/').pop()) } : null);
  const out = {};
  for (const a of ['format', 'lint', 'build', 'test', 'contract']) out[a] = sub(resolveTool(COMMON_TIER_TOOLS, a, base[a], where));
  out.security = list(base.security).filter((v) => !isNone(v)).map((v) => sub(resolveTool(COMMON_TIER_TOOLS, 'security', v, where)));
  // 単体テストは none にできない (ゲートが、どのティアでも必ず回す。機能の段は、先に落ちる単体テストを書いてから実装する)
  if (!out.test) throw new ChecksError(`checks の ${where}.test: none にできない (単体テストのゲートは、どのティアでも必ず回す。{cmd: "...{report}...", report: "<レポートの形>", files: ["<単体テストの glob>"]} で書く)`);
  for (const a of TIER_TEST_ASPECTS) {
    requireReport(out[a], a, where);
    // テストのファイルの glob は必須 (条件 C7。足場の段の受理が、単体テスト・契約テストとそれ以外を見分けるのに使う)
    if (out[a] && !out[a].files) throw new ChecksError(`checks の ${where}.${a}: files (${a === 'test' ? '単体テスト' : '契約テスト'}のファイルの glob。ティアのフォルダからの相対) が無い ({cmd: "...", report: "...", files: ["<glob>"]})`);
  }
  // 契約を提供するティアは、契約テストを回す (条件 C1)
  if (Array.isArray(tier.provides) && tier.provides.length && !out.contract) {
    throw new ChecksError(`checks の ${where}.contract: 契約 (${tier.provides.join(', ')}) を提供するティアなのに none (契約テストのコマンドを {cmd, report, files} で書く)`);
  }
  if (out.test) out.unit_tests = { globs: out.test.files };
  if (out.contract) out.contract_tests = { globs: out.contract.files };
  return out;
}

/** ティアの単体テストのファイルの glob ({globs})。単体テストを回さないティアは null */
function tierUnitTests(checks, tierIn) {
  return tierCheckSpecs(checks, asTier(tierIn)).unit_tests || null;
}

/** ティアの契約テストのファイルの glob ({globs})。契約テストを回さないティアは null */
function tierContractTests(checks, tierIn) {
  return tierCheckSpecs(checks, asTier(tierIn)).contract_tests || null;
}

const TIER_COMMAND_KEYS = { format: 'format_check', lint: 'lint', build: 'build', test: 'unit', contract: 'contract' };

/** ティアのコマンド: format_check / lint / build / unit / contract / security (回さない観点のキーは出さない) */
function tierCheckCommands(checks, tierIn) {
  const specs = tierCheckSpecs(checks, asTier(tierIn));
  const out = {};
  // キーの順は 0.4.0 までの設定と同じ (… unit → security → contract)
  for (const [a, key] of Object.entries(TIER_COMMAND_KEYS)) if (a !== 'contract' && specs[a]) out[key] = specs[a].cmd;
  if (specs.security.length) out.security = allOf(specs.security.map((s) => s.cmd));
  if (specs.contract) out.contract = specs.contract.cmd;
  return out;
}

/** ティアのレポートの形: {unit: 'tap', contract: ...} */
function tierCheckReports(checks, tierIn) {
  const specs = tierCheckSpecs(checks, asTier(tierIn));
  const out = {};
  for (const [a, key] of [['test', 'unit'], ['contract', 'contract']]) if (specs[a] && specs[a].report) out[key] = specs[a].report;
  return out;
}

/** 依存の向きの検査に選んだ道具 (名前か {cmd} の配列。書いていない・none は空)。checks が不完全でも読める (生成器が使う) */
function repoArchSelection(checks) {
  return list(checks && checks.repo && checks.repo.arch).filter((v) => !isNone(v));
}

/** リポ全体の各観点の {cmd, report} (回さない観点は null)。tiers はティア構成 (ティアのフォルダに使う) */
function repoCheckSpecs(checks, tiers = null) {
  const c = checks || {};
  const declared = c.repo || {};
  const missing = REPO_REQUIRED.filter((a) => declared[a] === undefined);
  if (missing.length) {
    throw new ChecksError(`checks の repo: 観点 ${missing.join(' / ')} が決まっていない (機械チェックの ADR の checks.repo に、{cmd: "..."} か道具の名前で書く。回さないなら none)`);
  }
  const r = { ...REPO_OPTIONAL_DEFAULTS, ...declared };
  const dirs = (tiers && tiers.length ? [...new Set(tiers.map((t) => tierDir(asTier(t)).split('/')[0]))] : ['apps']).join(' ');
  const sub = (spec) => (spec ? { ...spec, cmd: spec.cmd.replace(/\{tier_dirs\}/g, dirs) } : null);
  const out = {};
  for (const a of REPO_ASPECTS.filter((x) => x !== 'security' && x !== 'arch')) out[a] = sub(resolveTool(COMMON_REPO_TOOLS, a, r[a], 'repo'));
  const arch = list(r.arch).filter((v) => !isNone(v)).map((v) => sub(resolveTool(COMMON_REPO_TOOLS, 'arch', v, 'repo')));
  out.arch = arch.length > 1 ? { cmd: allOf(arch.map((s) => s.cmd)), report: null } : arch[0] || null;
  out.security = list(r.security).filter((v) => !isNone(v)).map((v) => resolveTool(COMMON_REPO_TOOLS, 'security', v, 'repo'));
  // 機能のシナリオと受入 (API) は none にできない (ゲートが必ず回し、通ることを取り込みの条件にする)
  for (const a of ['uc_bdd', 'acceptance_api']) {
    if (!out[a]) throw new ChecksError(`checks の repo.${a}: none にできない (${a === 'uc_bdd' ? '機能のシナリオ' : '受入'}のゲートは必ず回す。{cmd: "...{slug}...{report}...", report: "<レポートの形>"} か、道具の名前で書く)`);
  }
  for (const a of REPO_TEST_ASPECTS) {
    requireReport(out[a], a, 'repo');
    // 機能のシナリオと受入は、{slug} でその機能のシナリオだけを選ぶ (ゲートはいまの機能、一括チェックの ci は機能ごとに、同じコマンドを回す。道具の引数は読み替えない)
    if (out[a] && !out[a].cmd.includes('{slug}')) throw new ChecksError(`checks の repo.${a}: コマンドに {slug} が無い (その機能のシナリオだけを選ぶ形に書く。例: タグ @uc:{slug} で選ぶ。ゲートと一括チェックが、機能の slug を入れて回す)`);
  }
  return out;
}

const REPO_COMMAND_KEYS = { generate: 'generate', format: 'format', lint: 'quality', arch: 'arch_test', uc_bdd: 'uc_bdd', acceptance_api: 'acceptance_api', acceptance_browser: 'acceptance_browser' };

/** リポ全体のコマンド: generate / format / quality (lint) / secrets (security) / arch_test / uc_bdd / acceptance_* (回さない観点のキーは出さない) */
function repoCheckCommands(checks, tiers = null) {
  const specs = repoCheckSpecs(checks, tiers);
  const out = {};
  for (const a of Object.keys(REPO_COMMAND_KEYS)) if (specs[a]) out[REPO_COMMAND_KEYS[a]] = specs[a].cmd;
  if (specs.security.length) out.secrets = allOf(specs.security.map((s) => s.cmd));
  return out;
}

/** リポ全体のレポートの形: {uc_bdd: 'cucumber-json', ...} */
function repoCheckReports(checks, tiers = null) {
  const specs = repoCheckSpecs(checks, tiers);
  const out = {};
  for (const a of REPO_TEST_ASPECTS) if (specs[a] && specs[a].report) out[a] = specs[a].report;
  return out;
}

/** 機械チェックの ADR が決めた CI の準備の手順 (checks.ci.setup)。書いていなければ null */
function collectCiSetup(checks) {
  const setup = checks && checks.ci && checks.ci.setup;
  return Array.isArray(setup) ? setup : null;
}

/** CI の準備の手順 1 つの形の誤り (無ければ null)。{name?, run} か {name?, uses, with?} */
function setupStepError(step) {
  if (!step || typeof step !== 'object' || Array.isArray(step)) return '{run: "..."} か {uses: "..."} のオブジェクトで書く';
  const unknown = Object.keys(step).filter((k) => !['name', 'run', 'uses', 'with'].includes(k));
  if (unknown.length) return `使えるキーは name / run / uses / with (${unknown.join(', ')})`;
  const has = (k) => typeof step[k] === 'string' && step[k].trim() !== '';
  if (has('run') === has('uses')) return 'run か uses のどちらか 1 つを書く';
  if (step.name !== undefined && !has('name')) return 'name は空でない文字列';
  if (has('uses') && /\s/.test(step.uses.trim())) return 'uses は action の名前 1 つ (空白を入れない)';
  if (step.with !== undefined && (!has('uses') || !step.with || typeof step.with !== 'object' || Array.isArray(step.with))) return 'with は uses と一緒に、キーと値で書く';
  return null;
}

/** checks.ci の形の検査。setup は必ず書く (条件 C10。準備が要らなければ空の並び) */
function ciSetupErrors(checks) {
  const errors = [];
  const ci = checks.ci;
  if (ci !== undefined && !isMap(ci)) return ['checks.ci はオブジェクト ({setup: [...]})'];
  for (const k of Object.keys(ci || {})) if (k !== 'setup') errors.push(`checks.ci.${k}: setup だけ`);
  const setup = ci && ci.setup;
  if (setup !== undefined && !Array.isArray(setup)) errors.push('checks.ci.setup は並び ([{run: "..."} か {uses: "...", with: {...}}])');
  if (Array.isArray(setup)) {
    setup.forEach((st, i) => { const e = setupStepError(st); if (e) errors.push(`checks.ci.setup[${i}]: ${e}`); });
  }
  if (setup === undefined) errors.push('checks.ci.setup: CI の準備の手順 (言語の実行環境・道具・テスト用の DB) が決まっていない ({run: "..."} か {uses: "..."} の並びで書く。準備が要らなければ空の並び [])');
  return errors;
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * テスト用の DB (checks.test_db) を {prepare, migrate, stop, env, migrations} にする。none は null。書いていなければ誤り。
 *   prepare / migrate: 空の DB を用意するコマンド・移行を流すコマンド ({cmd})
 *   stop:              止めるコマンド ({cmd}。無ければ null)
 *   env:               接続先を渡す環境変数 ({名前: 値}。1 つ以上)
 *   migrations:        移行ファイルの glob (リポのルートからの相対)
 */
function testDbSpec(checks) {
  const v = checks ? checks.test_db : undefined;
  if (v === undefined) throw new ChecksError('checks の test_db: テスト用の DB が決まっていない ({prepare: {cmd}, migrate: {cmd}, stop: {cmd}, env: {<変数>: "<接続先>"}, migrations: ["<移行ファイルの glob>"]}。DB を使わなければ none)');
  if (isNone(v)) return null;
  if (!isMap(v)) throw new ChecksError('checks の test_db: {prepare, migrate, stop, env, migrations} か none');
  const unknown = Object.keys(v).filter((k) => !TEST_DB_KEYS.includes(k));
  if (unknown.length) throw new ChecksError(`checks の test_db: 使える欄は ${TEST_DB_KEYS.join(' / ')} (${unknown.join(', ')})`);
  const cmdOf = (key, required) => {
    const x = v[key];
    if (x === undefined || isNone(x)) {
      if (required) throw new ChecksError(`checks の test_db.${key}: ${key === 'prepare' ? '空の DB を用意する' : '移行を流す'}コマンドが無い ({cmd: "..."})`);
      return null;
    }
    if (!isMap(x) || typeof x.cmd !== 'string' || !x.cmd.trim()) throw new ChecksError(`checks の test_db.${key}: {cmd: "..."} で書く`);
    requireRunnableForm(x.cmd, `test_db.${key}`);
    return x.cmd.trim();
  };
  const out = { prepare: cmdOf('prepare', true), migrate: cmdOf('migrate', true), stop: cmdOf('stop', false) };
  const env = v.env;
  if (!isMap(env) || !Object.keys(env).length) throw new ChecksError('checks の test_db.env: 接続先を渡す環境変数を {<変数の名前>: "<値>"} で 1 つ以上書く (例 {DATABASE_URL: "postgresql://127.0.0.1:54329/app_test"})');
  for (const [k, val] of Object.entries(env)) {
    if (!ENV_NAME.test(k)) throw new ChecksError(`checks の test_db.env: 変数の名前が不正 (${JSON.stringify(k)})`);
    if (typeof val !== 'string' && typeof val !== 'number') throw new ChecksError(`checks の test_db.env.${k}: 値は文字列で書く`);
  }
  out.env = Object.fromEntries(Object.entries(env).map(([k, val]) => [k, String(val)]));
  if (v.migrations === undefined) throw new ChecksError('checks の test_db.migrations: 移行ファイルの glob が無い (リポのルートからの相対。例 ["tool/migrations/**"])');
  out.migrations = globList(v.migrations, 'test_db.migrations', 'リポのルート');
  return out;
}

/**
 * checks の形の検査 (validateAdr が使う)。エラーの文の配列。
 * tiers はティア構成 ([{id, dir, lang, provides}]) かティア id の配列。opts.browser はテスト方針の capabilities.browser (分かるときだけ)
 */
function validateChecks(checks, tiersIn = null, opts = {}) {
  const errors = [];
  if (!isMap(checks)) return ['checks はオブジェクト ({repo, tiers, test_db, ci})'];
  const tiers = tiersIn ? tiersIn.map(asTier) : null;
  const tierIds = tiers ? tiers.map((t) => t.id) : null;
  const TOP = ['repo', 'tiers', 'test_db', 'ci'];
  for (const k of Object.keys(checks)) if (!TOP.includes(k)) errors.push(`checks.${k}: ${TOP.join(' / ')} だけ`);
  errors.push(...ciSetupErrors(checks));
  try { testDbSpec(checks); } catch (e) { errors.push(e.message); }
  // リポ全体の security を空にして検査を消さない (秘密情報の検出。ティアの security は none にできる: qlty をリポ全体で 1 回だけ回す形)
  const emptySec = (v) => v !== undefined && !list(v).filter((x) => !isNone(x)).length;
  if (checks.repo && emptySec(checks.repo.security)) errors.push('checks.repo.security: 空にしない (秘密情報の検出を外すなら代わりの検査を {cmd} で書く)');
  // 観点名の書き間違い (黙って無視される) を誤りにする
  for (const k of Object.keys(checks.repo || {})) if (!REPO_ASPECTS.includes(k)) errors.push(`checks.repo.${k}: 観点は ${REPO_ASPECTS.join(' / ')}${k === 'pre_merge' ? ' (pre_merge は 0.5.0 で外した。PR の CI が同じ役割を果たす)' : ''}`);
  for (const [id, t] of Object.entries(checks.tiers || {})) for (const k of Object.keys(t || {})) if (!TIER_ASPECTS.includes(k)) errors.push(`checks.tiers.${id}.${k}: 観点は ${TIER_ASPECTS.join(' / ')}`);
  let repo = null;
  try { repo = repoCheckSpecs(checks, tiers); } catch (e) { errors.push(e.message); }
  if (repo && opts.browser === true && !repo.acceptance_browser) errors.push('checks.repo.acceptance_browser: capabilities.browser が true なのに、ブラウザの受入のコマンドが無い');
  for (const id of Object.keys(checks.tiers || {})) if (id !== '*' && tierIds && !tierIds.includes(id)) errors.push(`checks.tiers.${id}: ティア構成の ADR に無いティア`);
  // ティア構成が分かるなら全ティアを、分からなければ checks に書かれたティアを確かめる (ティア構成に無い id の欄も、道具の名前の誤りは見る)
  const known = new Set(tierIds || []);
  const targets = [...(tiers || []), ...Object.keys(checks.tiers || {}).filter((id) => !known.has(id) && (id !== '*' || !tiers)).map((id) => ({ id }))];
  for (const t of targets) try { tierCheckSpecs(checks, t); } catch (e) { errors.push(e.message); }
  return [...new Set(errors)];
}

module.exports = {
  TIER_ASPECTS, REPO_ASPECTS, REPO_REQUIRED, REPORT_FORMATS, COMMON_TIER_TOOLS, COMMON_REPO_TOOLS,
  collectChecks, collectCiSetup, tierCheckSpecs, tierCheckCommands, tierCheckReports, tierUnitTests, tierContractTests,
  repoCheckSpecs, repoArchSelection, repoCheckCommands, repoCheckReports, testDbSpec, validateChecks, setupStepError, ChecksError, commandFormProblem,
};
