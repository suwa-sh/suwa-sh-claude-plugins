'use strict';
/**
 * checks.js — 機械チェックの ADR (front matter の checks) から、config のコマンドを作る (0.3.0。0.5.0 で言語ごとの組に対応)
 *
 * 観点:
 *   ティアごと (tiers): format / lint / build / test / contract / security
 *   リポ全体 (repo):    format / lint / security / arch / uc_bdd / acceptance_api / acceptance_browser / pre_merge
 * generate は生成物の表 (d2-common/scripts/lib/generators.js) が決める。
 *
 * ADR の書き方 (accepted で scope に system を含む 1 本だけ。validateAdr が検査):
 *   checks:
 *     repo:   {format: biome, lint: qlty, security: [secrets]}
 *     tiers:
 *       "*":          {test: vitest}
 *       backend-api:  {security: [dependency-audit, sast]}      # ティア id で上書きできる
 * 値は 3 通り:
 *   - 道具の名前。ティアの道具は、そのティアの言語の組 (d2-common/profiles/<名前>/profile.json) にあるもの
 *   - {cmd: "<コマンド>", report: "<レポートの形>"}。{dir} はティアのフォルダ、{name} はその末尾の名前、{report} はレポートの出力先。
 *     ティアの test には files: ["<glob>"] (単体テストのファイル。ティアのフォルダからの相対) も書ける。
 *     同梱の組がある言語は組の tier.unit_tests が既定。組が無い言語で単体テストを回すなら必ず書く
 *   - none (その観点を回さない。security は none にできない)
 * repo.arch (依存の向き) は dependency-cruiser (JS/TS の import) / text (文字ベース。言語の組に arch.text があるティア) / none。
 * 配列で両方を回せる ([dependency-cruiser, text])。どの生成物を作るかも、この値で決まる (genArchTests.js)。
 * CI の準備の手順 (言語の実行環境と道具の導入。DB などリポに固有の準備もここ) は checks.ci.setup に書く:
 *   checks:
 *     ci:
 *       setup:
 *         - {name: "Go を入れる", uses: "actions/setup-go@v5", with: {go-version: "1.23"}}
 *         - {run: "sudo apt-get install -y -qq postgresql"}
 * 同梱の組がある言語の手順は組が持つ (profile.json の ci.setup) ので、書くのは足す分だけ。
 * 組が無い言語のティアがあるときは必ず書く (準備が要らなければ空の並び [])。genConfig が設定の ci.setup に写し、genCi.js が CI に並べる。
 *
 * 書かなかった観点は、ティアの組の既定を使う。組が無い言語 (同梱していない言語) には既定が無いので、
 * 全部の観点を書く (書き忘れは誤り。黙って別の言語の道具に落とさない)。
 */
const { loadProfiles, profileOf, profileNameOf, tierDir } = require('../../d2-common/scripts/lib/profiles');

const QLTY = 'qlty check --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium';
const QLTY_ALL = QLTY.replace('qlty check', 'qlty check --all');

const TIER_ASPECTS = ['format', 'lint', 'build', 'test', 'contract', 'security'];
const REPO_ASPECTS = ['format', 'lint', 'security', 'arch', 'uc_bdd', 'acceptance_api', 'acceptance_browser', 'pre_merge'];
const REPORT_FORMATS = ['vitest-json', 'cucumber-json', 'junit-xml', 'tap'];

// どの言語でも使える道具 (組に無くても名前で書ける)
const COMMON_TIER_TOOLS = {
  security: { sast: { cmd: `${QLTY} {dir}` } },
};
// secrets (秘密の検出) はリポ全体を見る。qlty.toml の exclude_patterns は trufflehog にも効くので、
// genQlty.js は生成物・流用物の除外を exclude_patterns に書かず、trufflehog を除くプラグインの [[exclude]] に書く
const COMMON_REPO_TOOLS = {
  lint: { qlty: { cmd: QLTY_ALL } },
  security: { secrets: { cmd: `${QLTY_ALL} --filter trufflehog` } },
  // arch は配列でも書ける (言語が混ざるリポで両方回す)。text は文字ベースの検査 (言語の組に arch.text があるティアを読む。genArchTests.js が作る)
  arch: {
    'dependency-cruiser': { cmd: 'npx depcruise --config .dependency-cruiser.cjs --output-type err {tier_dirs} packages' },
    text: { cmd: 'node scripts/arch-text-check.mjs' },
  },
  uc_bdd: { 'cucumber-js': { cmd: 'npx cucumber-js --tags "@uc:{slug}" --format json:{report}', report: 'cucumber-json' } },
  acceptance_api: { 'cucumber-js': { cmd: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and not @browser" --format json:{report}', report: 'cucumber-json' } },
  acceptance_browser: { 'cucumber-js': { cmd: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and @browser" --format json:{report}', report: 'cucumber-json' } },
};
const COMMON_REPO_DEFAULTS = { lint: 'qlty', security: ['secrets'], uc_bdd: 'cucumber-js', acceptance_api: 'cucumber-js', acceptance_browser: 'cucumber-js', pre_merge: 'none' };

/** 既定 (checks が無いとき)。TypeScript の組の既定と同じ */
const DEFAULTS = {
  repo: { format: 'biome', lint: 'qlty', security: ['secrets'] },
  tiers: { '*': { format: 'biome', lint: 'biome', build: 'tsc', test: 'vitest', security: ['dependency-audit', 'sast'] } },
};

class ChecksError extends Error {}

const isNone = (v) => v === 'none' || v === false;
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
/** 複数の道具をすべて回して、1 つでも落ちたら落ちる (&& でつなぐと前の道具が落ちたとき後ろが回らない) */
const allOf = (cmds) => (cmds.length === 1 ? cmds[0] : `(r=0; ${cmds.map((c) => `${c} || r=1`).join('; ')}; exit $r)`);

/** 道具の指定 1 つを {cmd, report} にする。none は null */
function resolveTool(table, aspect, v, where) {
  if (isNone(v)) return null;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if (typeof v.cmd !== 'string' || !v.cmd.trim()) throw new ChecksError(`checks の ${where}.${aspect}: {cmd: "..."} の cmd が空`);
    if (v.report !== undefined && !REPORT_FORMATS.includes(v.report)) throw new ChecksError(`checks の ${where}.${aspect}: report は ${REPORT_FORMATS.join(' / ')} のどれか (${JSON.stringify(v.report)})`);
    const spec = { cmd: v.cmd.trim(), report: v.report || null };
    // 単体テストのファイルの glob (ティアの test の観点だけ。ティアのフォルダからの相対)
    if (v.files !== undefined) {
      if (aspect !== 'test' || !/^tiers\./.test(where)) throw new ChecksError(`checks の ${where}.${aspect}: files (単体テストのファイルの glob) を書けるのは、ティアの test だけ`);
      const bad = !Array.isArray(v.files) || !v.files.length || v.files.some((g) => typeof g !== 'string' || !g.trim() || g.startsWith('/') || g.split('/').includes('..'));
      if (bad) throw new ChecksError(`checks の ${where}.test: files は、ティアのフォルダからの相対の glob の並び (例 ["**/*_test.go"]。先頭の / と .. は使えない)`);
      spec.files = v.files.map((g) => g.trim().replace(/^\.\//, ''));
    }
    return spec;
  }
  const known = table[aspect] || {};
  if (typeof v === 'string' && known[v]) return { cmd: known[v].cmd, report: known[v].report || null };
  throw new ChecksError(`checks の ${where}.${aspect} に知らない道具: ${JSON.stringify(v)} (既知: ${Object.keys(known).join(', ') || 'なし'}。または {cmd: "..."}、回さないなら none)`);
}

/** 機械チェックの ADR の checks (無ければ null)。
 * adrs は adr.js の loadAdrs の形 ({file, ...front matter}) と、validateAdr の形 ({file, fm}) のどちらでもよい
 * (0.4.0 までは後者しか読めず、genConfig が渡す前者では常に null になり、ADR に書いた検査が設定に出なかった) */
function collectChecks(adrs) {
  const fmOf = (a) => (a && a.fm && typeof a.fm === 'object' ? a.fm : a) || {};
  const hit = adrs.map(fmOf).find((fm) => String(fm.status).toLowerCase() === 'accepted' && fm.checks);
  return hit ? hit.checks : null;
}

/** ティアを {id, dir, lang, profile} にそろえる (文字列なら id) */
function asTier(tier) {
  if (typeof tier === 'string') return { id: tier };
  return tier || { id: '*' };
}

const mergeTools = (a, b) => {
  const out = {};
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) out[k] = { ...((a || {})[k] || {}), ...((b || {})[k] || {}) };
  return out;
};

/** ティアの各観点の {cmd, report} (回さない観点は null)。security は配列 */
function tierCheckSpecs(checks, tierIn) {
  const tier = asTier(tierIn);
  const prof = profileOf(tier);
  const profName = profileNameOf(tier);
  const tools = mergeTools(COMMON_TIER_TOOLS, prof ? prof.tier.tools : {});
  const c = checks || {};
  const base = { ...(prof ? prof.tier.defaults : {}), ...((c.tiers || {})['*'] || {}), ...((c.tiers || {})[tier.id] || {}) };
  const where = `tiers.${tier.id}`;
  const missing = TIER_ASPECTS.filter((a) => base[a] === undefined);
  if (missing.length) {
    throw new ChecksError(`checks の ${where}: 言語 ${JSON.stringify(tier.lang || tier.profile || null)} に同梱の組が無く、観点 ${missing.join(' / ')} が決まっていない (機械チェックの ADR に {cmd: "..."} か none で書く)`);
  }
  const dir = tierDir(tier);
  const sub = (spec) => (spec ? { ...spec, cmd: spec.cmd.replace(/\{dir\}/g, dir).replace(/\{name\}/g, dir.split('/').pop()) } : null);
  const out = { profile: profName };
  for (const a of ['format', 'lint', 'build', 'test', 'contract']) out[a] = sub(resolveTool(tools, a, base[a], where));
  out.security = list(base.security).filter((v) => !isNone(v)).map((v) => sub(resolveTool(tools, 'security', v, where)));
  // 単体テストのファイルの glob: ADR の test の files → 組の tier.unit_tests。単体テストを回すのにどちらも無ければ誤り
  // (足場の段の受理 d2-common/scripts/checkScaffoldChanges.js が、単体テストとそれ以外を見分けるのに使う)
  if (out.test) {
    const declared = out.test.files || null;
    const fromProfile = prof && prof.tier && Array.isArray(prof.tier.unit_tests) ? prof.tier.unit_tests : null;
    if (!declared && !fromProfile) {
      throw new ChecksError(`checks の ${where}.test: 言語 ${JSON.stringify(tier.lang || tier.profile || null)} に同梱の組が無く、単体テストのファイルの glob が決まっていない ({cmd: "...", files: ["<ティアのフォルダからの glob>"]} の files に書く)`);
    }
    out.unit_tests = { globs: declared || fromProfile, declared: Boolean(declared) };
  }
  return out;
}

/** ティアの単体テストのファイルの glob ({globs, declared}。declared は ADR に書いたか)。単体テストを回さないティアは null */
function tierUnitTests(checks, tierIn) {
  return tierCheckSpecs(checks, asTier(tierIn)).unit_tests || null;
}

const TIER_COMMAND_KEYS = { format: 'format_check', lint: 'lint', build: 'build', test: 'unit', contract: 'contract' };

/** ティアのコマンド: format_check / lint / build / unit / contract / security (回さない観点のキーは出さない) */
function tierCheckCommands(checks, tierIn, legacyDir) {
  // 旧い呼び方 (checks, tierId, apps/ の下の名前) も受ける
  const tier = typeof tierIn === 'string' && legacyDir ? { id: tierIn, dir: `apps/${legacyDir}` } : asTier(tierIn);
  const specs = tierCheckSpecs(checks, tier);
  const out = {};
  // キーの順は 0.4.0 までの設定と同じ (… unit → security → contract)
  for (const [a, key] of Object.entries(TIER_COMMAND_KEYS)) if (a !== 'contract' && specs[a]) out[key] = specs[a].cmd;
  if (specs.security.length) out.security = allOf(specs.security.map((s) => s.cmd));
  if (specs.contract) out.contract = specs.contract.cmd;
  return out;
}

/** ティアのレポートの形: {unit: 'tap', contract: ...} (形が決まっているものだけ) */
function tierCheckReports(checks, tierIn) {
  const specs = tierCheckSpecs(checks, asTier(tierIn));
  const out = {};
  for (const [a, key] of [['test', 'unit'], ['contract', 'contract']]) if (specs[a] && specs[a].report) out[key] = specs[a].report;
  return out;
}

/** リポ全体の観点ごとの指定 (ADR の値に組の既定を重ねたもの) と、道具の表・ティアのフォルダ */
function repoSelection(checks, tiers = null) {
  const c = checks || {};
  const profiles = loadProfiles();
  // ティアが分からないとき (旧い呼び方) は TypeScript の組を既定にする
  const profs = tiers && tiers.length ? [...new Set(tiers.map((t) => profileNameOf(t)).filter(Boolean))].map((n) => profiles[n]) : [profiles.typescript].filter(Boolean);
  let tools = COMMON_REPO_TOOLS;
  let defaults = { ...COMMON_REPO_DEFAULTS };
  // 組の既定は、none でないものを優先して重ねる (TypeScript のティアが 1 つでもあれば biome と dependency-cruiser)
  for (const p of profs) {
    tools = mergeTools(tools, (p.repo && p.repo.tools) || {});
    for (const [k, v] of Object.entries((p.repo && p.repo.defaults) || {})) if (defaults[k] === undefined || isNone(defaults[k])) defaults[k] = v;
  }
  // 依存の向きの検査は言語ごとに道具が違うので、組の既定をすべて回す (TypeScript と bash が混ざれば dependency-cruiser と text)
  const arch = [...new Set(profs.flatMap((p) => list(p.repo && p.repo.defaults && p.repo.defaults.arch)).filter((v) => !isNone(v)))];
  if (arch.length > 1) defaults.arch = arch;
  for (const a of ['format', 'arch']) if (defaults[a] === undefined) defaults[a] = 'none';
  const r = { ...defaults, ...(c.repo || {}) };
  const dirs = (tiers && tiers.length ? [...new Set(tiers.map((t) => tierDir(t).split('/')[0]))] : ['apps']).join(' ');
  return { r, tools, dirs };
}

/** 依存の向きの検査に選んだ道具 (名前か {cmd} の配列。none は空) */
function repoArchSelection(checks, tiers = null) {
  return list(repoSelection(checks, tiers).r.arch).filter((v) => !isNone(v));
}

/** リポ全体の各観点の {cmd, report} (回さない観点は null)。tiers はティア構成 (組の既定とフォルダに使う) */
function repoCheckSpecs(checks, tiers = null) {
  const { r, tools, dirs } = repoSelection(checks, tiers);
  const sub = (spec) => (spec ? { ...spec, cmd: spec.cmd.replace(/\{tier_dirs\}/g, dirs) } : null);
  const out = {};
  for (const a of REPO_ASPECTS.filter((x) => x !== 'security' && x !== 'arch')) out[a] = sub(resolveTool(tools, a, r[a], 'repo'));
  const arch = list(r.arch).filter((v) => !isNone(v)).map((v) => sub(resolveTool(tools, 'arch', v, 'repo')));
  out.arch = arch.length > 1 ? { cmd: allOf(arch.map((s) => s.cmd)), report: null } : arch[0] || null;
  out.security = list(r.security).filter((v) => !isNone(v)).map((v) => resolveTool(tools, 'security', v, 'repo'));
  return out;
}

const REPO_COMMAND_KEYS = { format: 'format', lint: 'quality', arch: 'arch_test', uc_bdd: 'uc_bdd', acceptance_api: 'acceptance_api', acceptance_browser: 'acceptance_browser', pre_merge: 'pre_merge' };

/** リポ全体のコマンド: format / quality (lint) / secrets (security)。tiers を渡すと arch_test / uc_bdd / acceptance_* / pre_merge も返す */
function repoCheckCommands(checks, tiers = null) {
  const specs = repoCheckSpecs(checks, tiers);
  const out = {};
  const keys = tiers ? Object.keys(REPO_COMMAND_KEYS) : ['format', 'lint'];
  for (const a of keys) if (specs[a]) out[REPO_COMMAND_KEYS[a]] = specs[a].cmd;
  if (specs.security.length) out.secrets = allOf(specs.security.map((s) => s.cmd));
  return out;
}

/** リポ全体のレポートの形: {uc_bdd: 'cucumber-json', ...} */
function repoCheckReports(checks, tiers = null) {
  const specs = repoCheckSpecs(checks, tiers);
  const out = {};
  for (const a of ['uc_bdd', 'acceptance_api', 'acceptance_browser']) if (specs[a] && specs[a].report) out[a] = specs[a].report;
  return out;
}

/** 機械チェックの ADR が決めた CI の準備の手順 (checks.ci.setup)。書いていなければ null */
function collectCiSetup(checks) {
  const setup = checks && checks.ci && checks.ci.setup;
  return Array.isArray(setup) ? setup : null;
}

/** checks.ci の形の検査。組が無い言語のティアがあるのに setup が無ければ誤り (CI を作れない) */
function ciSetupErrors(checks, tiers) {
  const errors = [];
  const ci = checks.ci;
  if (ci !== undefined && (!ci || typeof ci !== 'object' || Array.isArray(ci))) return ['checks.ci はオブジェクト ({setup: [...]})'];
  for (const k of Object.keys(ci || {})) if (k !== 'setup') errors.push(`checks.ci.${k}: setup だけ`);
  const setup = ci && ci.setup;
  if (setup !== undefined && !Array.isArray(setup)) errors.push('checks.ci.setup は並び ([{run: "..."} か {uses: "...", with: {...}}])');
  // 手順 1 つの形は、CI を作る側 (genCi.js) と同じ検査を使う
  if (Array.isArray(setup)) {
    const { setupStepError } = require('./genCi');
    setup.forEach((st, i) => { const e = setupStepError(st); if (e) errors.push(`checks.ci.setup[${i}]: ${e}`); });
  }
  const noProfile = (tiers || []).filter((t) => t.id !== '*' && !profileNameOf(t));
  if (noProfile.length && !Array.isArray(setup)) {
    errors.push(`checks.ci.setup: 言語 ${[...new Set(noProfile.map((t) => JSON.stringify(t.lang || t.profile || null)))].join(', ')} (ティア ${noProfile.map((t) => t.id).join(', ')}) に同梱の組が無く、CI の準備の手順が決まっていない ({run: "..."} か {uses: "..."} の並びで書く。準備が要らなければ空の並び [])`);
  }
  return errors;
}

/** checks の形の検査 (validateAdr が使う)。エラーの文の配列。tiers はティア構成 ([{id, dir, lang}]) かティア id の配列 */
function validateChecks(checks, tiersIn = null) {
  const errors = [];
  if (!checks || typeof checks !== 'object') return ['checks はオブジェクト ({repo, tiers})'];
  const tiers = tiersIn ? tiersIn.map(asTier) : null;
  const tierIds = tiers ? tiers.map((t) => t.id) : null;
  for (const k of Object.keys(checks)) if (!['repo', 'tiers', 'ci'].includes(k)) errors.push(`checks.${k}: repo と tiers と ci だけ`);
  errors.push(...ciSetupErrors(checks, tiers));
  // security を空にして検査を消さない (適用しないなら理由を ADR の本文に書き、{cmd} で代わりの検査を書く)
  const emptySec = (v) => v !== undefined && !list(v).filter((x) => !isNone(x)).length;
  if (checks.repo && emptySec(checks.repo.security)) errors.push('checks.repo.security: 空にしない (秘密情報の検出を外すなら代わりの検査を {cmd} で書く)');
  for (const [id, t] of Object.entries(checks.tiers || {})) if (t && emptySec(t.security)) errors.push(`checks.tiers.${id}.security: 空にしない (依存の脆弱性と SAST を外すなら代わりの検査を {cmd} で書く)`);
  // 観点名の書き間違い (黙って既定に置き換わる) を誤りにする
  for (const k of Object.keys(checks.repo || {})) if (!REPO_ASPECTS.includes(k)) errors.push(`checks.repo.${k}: 観点は ${REPO_ASPECTS.join(' / ')} (generate は distillery2 が決める)`);
  for (const [id, t] of Object.entries(checks.tiers || {})) for (const k of Object.keys(t || {})) if (!TIER_ASPECTS.includes(k)) errors.push(`checks.tiers.${id}.${k}: 観点は ${TIER_ASPECTS.join(' / ')}`);
  try { repoCheckSpecs(checks, tiers); } catch (e) { errors.push(e.message); }
  for (const id of Object.keys(checks.tiers || {})) if (id !== '*' && tierIds && !tierIds.includes(id)) errors.push(`checks.tiers.${id}: ティア構成の ADR に無いティア`);
  // ティア構成が分かるなら全ティアを、分からなければ checks に書かれたティアを TypeScript の組として確かめる
  // (ティア構成に無い id の欄も、道具の名前の誤りは見る)
  const known = new Set(tierIds || []);
  const targets = [...(tiers || []), ...Object.keys(checks.tiers || {}).filter((id) => !known.has(id) && (id !== '*' || !tiers)).map((id) => ({ id }))];
  for (const t of targets) try { tierCheckSpecs(checks, t); } catch (e) { errors.push(e.message); }
  return [...new Set(errors)];
}

module.exports = {
  TIER_ASPECTS, REPO_ASPECTS, REPORT_FORMATS, DEFAULTS, COMMON_TIER_TOOLS, COMMON_REPO_TOOLS,
  collectChecks, collectCiSetup, tierCheckSpecs, tierCheckCommands, tierCheckReports, tierUnitTests, repoCheckSpecs, repoArchSelection, repoCheckCommands, repoCheckReports, validateChecks, ChecksError,
};
