#!/usr/bin/env node
'use strict';
/**
 * genConfig.js (F5) — ADR tiers + contracts.json から .distillery/config.yaml を生成する
 *
 *   node genConfig.js --adr docs/adr --contracts contracts/contracts.json \
 *                     --out .distillery/config.yaml [--cwd <repo>]
 *
 * - 形は skills/d2-common/references/config-schema.md が正本 (0.1.31 で d2-common へ)。
 * - コマンドは、ティアの言語の組 (d2-common/profiles) の既定と、機械チェックの ADR の checks から作る (checks.js)。
 * - ティアのフォルダは ADR の dir をそのまま使う (無ければ apps/<id>)。
 * - contracts.json が無ければ contracts: [] にして警告する。
 * - models.verifier 既定は `opus` (Agent/Task の model パラメータに渡せる有効値。`claude-opus-5` のような
 *   フル ID は model パラメータとして無効なので使わない)。implementer は null = セッション既定モデル。
 *   d2-run は verifier を「別サブエージェント + 同等以上のモデル」で走らせる (同じ ID に解決されてもよい。config-schema.md 参照)。
 * - capabilities.browser は testing ADR から (既定 false)。
 * - testing (テストの土台の方式: steps / drivers / db と、シナリオの置き場 scenarios) は testing ADR の testing と、ティア・契約から決まる既定から (d2-common/scripts/lib/testing.js)。
 *   scenarios は既定と違う欄だけを出す (d2-common/scripts/lib/scenarios.js)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { loadAdrs, collectTiers, collectCapabilities, collectTesting } = require('./adr');
const { collectChecks, collectCiSetup, tierCheckCommands, tierCheckReports, tierUnitTests, repoCheckCommands, repoCheckReports } = require('./checks');
const { tierDir } = require('../../d2-common/scripts/lib/profiles');
const { testingForConfig } = require('../../d2-common/scripts/lib/testing');
const { stamp, headerLine } = require('../../d2-common/scripts/lib/basis');
const { stringifyYaml, parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { providerTiers } = require('../../d2-contract/scripts/lib/contractKinds');

function parseArgs(argv) {
  const o = { adr: 'docs/adr', contracts: 'contracts/contracts.json', out: '.distillery/config.yaml', cwd: process.cwd(), force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--adr') o.adr = next();
    else if (a === '--contracts') o.contracts = next();
    else if (a === '--out') o.out = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--force') o.force = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

const HEADER_SCAN_LINES = 10;
/** 生成物か? 先頭数行に basis ヘッダ (basis.js が書く `basis:`) があれば生成物とみなす。手書きは持たない。 */
function isGenerated(text) { return /basis:/.test(text.split('\n').slice(0, HEADER_SCAN_LINES).join('\n')); }

/**
 * ティアのコマンド。format_check / lint / build / unit / security は機械チェックの ADR (checks) から作る (無ければ既定。checks.js)。
 * 契約テスト (contract) は契約を提供するティアだけ (提供しないティアは契約テストが無く、コマンドが「テストファイル無し」で落ちる)
 */
function tierCommands(tier, provides = true, checks = null) {
  const c = tierCheckCommands(checks, tier);
  if (!provides) delete c.contract;
  return c;
}

/** レポートの形。vitest と cucumber の JSON は runGates が自分で見分けるので、設定には書かない (0.4.0 までの設定と同じ出力にする) */
const AUTO_DETECTED = ['vitest-json', 'cucumber-json'];
function explicitReports(reports) {
  const out = {};
  for (const [k, v] of Object.entries(reports)) if (!AUTO_DETECTED.includes(v)) out[k] = v;
  return out;
}

function buildConfig({ tiers, datastore_owner }, contracts, caps, warnings, checks = null, declaredTesting = null, contractsDir = null) {
  // 契約の要素を提供するティア (契約の種類の表から引く。コマンドの契約は、コマンドごとの tier も提供するティア)
  const providers = new Map(contracts.map(c => [c, providerTiers(c, { contractsDir })]));
  const providesOf = id => contracts.filter(c => providers.get(c).includes(id)).map(c => c.id);
  const consumesOf = id => contracts.filter(c => Array.isArray(c.consumers) && c.consumers.includes(id)).map(c => c.id);
  const tierList = tiers.map(t => {
    const provides = t.provides && t.provides.length ? t.provides : providesOf(t.id);
    const isProvider = contracts.some(c => providers.get(c).includes(t.id));
    const entry = {
      id: t.id, dir: tierDir(t), kind: t.kind || 'backend', lang: t.lang || 'typescript',
      provides,
      consumes: t.consumes && t.consumes.length ? t.consumes : consumesOf(t.id),
      // 契約テストはカタログに実際にある契約の提供側だけ (ADR の provides だけでは出さない。契約の骨格の前は契約テストが無い)
      commands: tierCommands(t, isProvider, checks),
    };
    if (t.profile) entry.profile = t.profile;
    const reports = explicitReports(tierCheckReports(checks, t));
    if (!isProvider) delete reports.contract;
    if (Object.keys(reports).length) entry.reports = reports;
    // 単体テストのファイルの glob。組の既定どおりなら書かない (読む側は組の tier.unit_tests で補う。checkScaffoldChanges.js)
    const unitTests = tierUnitTests(checks, t);
    if (unitTests && unitTests.declared) entry.unit_tests = unitTests.globs;
    return entry;
  });
  const repoReports = explicitReports(repoCheckReports(checks, tiers));
  const hasFrontend = tiers.some(t => t.kind === 'frontend');
  // テストの土台の方式。既定どおりで 0.4.0 までと同じ形 (TypeScript・HTTP・pglite) なら書かない (読む側は lib/testing.js の testingOf で既定を補う)
  const testing = testingForConfig(declaredTesting, { tiers, datastore_owner, browser: Boolean(caps.browser), contracts });
  return {
    schema_version: '2.0',
    docs_root: 'docs',
    tiers: tierList,
    datastore_owner: datastore_owner || (tierList.find(t => t.kind === 'backend') || tierList[0] || {}).id || null,
    contracts: contracts.map(c => ({ id: c.id, type: c.type, source: c.source, provider: c.provider, consumers: c.consumers || [] })),
    // リポ全体のコマンド。依存の向きの検査 (arch_test)、文書類・設定の format / lint (qlty) / security (秘密情報)、機能のシナリオと受入、
    // main へ取り込む前のコマンド (pre_merge)。どれも機械チェックの ADR から (checks.js)。qlty は --no-fix を外さない (--fix はリポ全体を整形して壊す)
    commands: orderRepoCommands(repoCheckCommands(checks, tiers)),
    ...(Object.keys(repoReports).length ? { reports: repoReports } : {}),
    // CI の準備の手順 (機械チェックの ADR の checks.ci.setup)。genCi.js が、言語ごとの組の手順の後に並べる
    ...(collectCiSetup(checks) ? { ci: { setup: collectCiSetup(checks) } } : {}),
    capabilities: {
      browser: Boolean(caps.browser),
      has_asyncapi: contracts.some(c => c.type === 'asyncapi'),
      has_kvs: contracts.some(c => c.type === 'kvs-schema'),
      has_design_system: hasFrontend,
    },
    ...(testing ? { testing } : {}),
    models: { implementer: null, verifier: 'opus' },
  };
}

/** キーの順を 0.4.0 までの設定と同じにする (arch_test → format / quality / secrets → シナリオ → pre_merge) */
function orderRepoCommands(c) {
  const out = {};
  for (const k of ['arch_test', 'format', 'quality', 'secrets', 'uc_bdd', 'acceptance_api', 'acceptance_browser', 'pre_merge']) if (c[k] !== undefined) out[k] = c[k];
  return out;
}

function run(o) {
  const adrs = loadAdrs(path.resolve(o.cwd, o.adr));
  const tierInfo = collectTiers(adrs);
  const caps = collectCapabilities(adrs);
  const checks = collectChecks(adrs);
  const warnings = [];
  let contracts = [];
  const contractsPath = path.resolve(o.cwd, o.contracts);
  if (fs.existsSync(contractsPath)) {
    const parsed = parseYaml(fs.readFileSync(contractsPath, 'utf8'));
    contracts = (parsed && parsed.contracts) || [];
  } else {
    warnings.push(`contracts file not found: ${o.contracts} — contracts: []`);
  }
  const config = buildConfig(tierInfo, contracts, caps, warnings, checks, collectTesting(adrs), path.dirname(contractsPath));
  const outPath = path.resolve(o.cwd, o.out);
  // 手書き設定を握り潰さない: 既存が生成ヘッダを持たなければ --force が無い限り上書きしない。
  if (fs.existsSync(outPath) && !o.force && !isGenerated(fs.readFileSync(outPath, 'utf8'))) {
    warnings.push(`existing ${o.out} lacks basis header (hand-written?) — 上書きしない。上書きするなら --force`);
    return { code: 1, config, warnings, out: outPath, skipped: true };
  }
  const basisLine = headerLine(stamp({ adr: o.adr, contracts: path.dirname(o.contracts) }, o.cwd));
  const body = `# ${basisLine}\n# generated by d2-foundation genConfig.js — 生成物。config-schema.md が形の正本\n` + stringifyYaml(config);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, body);
  return { code: 0, config, warnings, out: outPath };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  for (const w of r.warnings) console.warn(`WARN ${w}`);
  if (r.skipped) { console.error(`genConfig: skipped ${o.out} (hand-written; use --force)`); return r.code; }
  console.log(`genConfig: ${r.config.tiers.length} tiers, ${r.config.contracts.length} contracts → ${o.out}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, tierCommands, buildConfig, run };
