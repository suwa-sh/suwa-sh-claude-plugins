#!/usr/bin/env node
'use strict';
/**
 * genConfig.js (F5) — ADR tiers + contracts.json から .distillery/config.yaml を生成する
 *
 *   node genConfig.js --adr docs/adr --contracts contracts/contracts.json \
 *                     --out .distillery/config.yaml [--cwd <repo>] [--sample <slug>]
 *
 * - 形は skills/d2-common/references/config-schema.md が正本 (0.1.31 で d2-common へ)。
 * - コマンドは、機械チェックの ADR の checks から作る (checks.js)。言語ごとの既定は無い: ADR に書いていない観点があれば、
 *   設定を書かずに誤りで止まる (終了コード 2)。
 * - ティアのフォルダは ADR の dir をそのまま使う (無ければ apps/<id>)。
 * - contracts.json が無ければ contracts: [] にして警告する。
 * - models.verifier 既定は `opus` (Agent/Task の model パラメータに渡せる有効値。`claude-opus-5` のような
 *   フル ID は model パラメータとして無効なので使わない)。implementer は null = セッション既定モデル。
 *   d2-run は verifier を「別サブエージェント + 同等以上のモデル」で走らせる (同じ ID に解決されてもよい。config-schema.md 参照)。
 * - capabilities.browser は testing ADR から (既定 false)。
 * - delivery (取り込みの方式: pr | local) は、ADR の delivery から (どの ADR にも無ければ pr)。
 * - test_db (テスト用の DB のコマンドと接続先) は、機械チェックの ADR の checks.test_db から。DB の契約に表があるのに none なら誤りで止まる。
 * - testing (step 定義の言語 steps と、シナリオの置き場 scenarios) は testing ADR の testing から (d2-common/scripts/lib/scenarios.js)。
 *   steps は書いたときだけ、scenarios は既定と違う欄だけを出す。step 定義の置き場 (steps か scenarios.steps) が決まっていなければ誤りで止まる
 *   (ティアの言語から推し量らない)。
 */
const fs = require('node:fs');
const { replaceGeneratedFile } = require('../../d2-common/scripts/lib/replaceGeneratedFile');
const path = require('node:path');
const { loadAdrs, collectTiers, collectCapabilities, collectTesting, collectDelivery, DELIVERY_MODES, DEFAULT_DELIVERY } = require('./adr');
const { collectChecks, collectCiSetup, tierCheckCommands, tierCheckReports, tierUnitTests, tierContractTests, repoCheckCommands, repoCheckReports, testDbSpec, ChecksError } = require('./checks');
const { tierDir } = require('../../d2-common/scripts/lib/tierPaths');
const { testingForConfig, validScenarioSlug } = require('../../d2-common/scripts/lib/scenarios');
const { stamp, headerLine } = require('../../d2-common/scripts/lib/basis');
const { stringifyYaml, parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { providerTiers, bundleElements, DB_CONTRACT_TYPES } = require('../../d2-contract/scripts/lib/contractKinds');

function parseArgs(argv) {
  const o = { adr: 'docs/adr', contracts: 'contracts/contracts.json', out: '.distillery/config.yaml', cwd: process.cwd(), force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--adr') o.adr = next();
    else if (a === '--contracts') o.contracts = next();
    else if (a === '--out') o.out = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--sample') {
      o.sample = next();
      if (!validScenarioSlug(o.sample)) throw new Error('--sample は kebab-case の slug を指定してください');
    }
    else if (a === '--force') o.force = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

const HEADER_SCAN_LINES = 10;
/** 生成物か? 先頭数行に basis ヘッダ (basis.js が書く `basis:`) があれば生成物とみなす。手書きは持たない。 */
function isGenerated(text) { return /basis:/.test(text.split('\n').slice(0, HEADER_SCAN_LINES).join('\n')); }

/**
 * ティアのコマンド。format_check / lint / build / unit / security は機械チェックの ADR (checks) から作る (checks.js。書いていない観点は誤り)。
 * 契約テスト (contract) は契約を提供するティアだけ (提供しないティアは契約テストが無く、コマンドが「テストファイル無し」で落ちる)
 */
function tierCommands(tier, provides = true, checks = null) {
  const c = tierCheckCommands(checks, tier);
  if (!provides) delete c.contract;
  return c;
}

/** DB の契約の表の数 (契約のまとめから。まとめが無ければ 0)。テスト用の DB が要るかの判定に使う */
function dbTableCount(contractsDir) {
  if (!contractsDir) return 0;
  return bundleElements(contractsDir, DB_CONTRACT_TYPES).length;
}

function buildConfig({ tiers, datastore_owner }, contracts, caps, warnings, checks = null, declaredTesting = null, contractsDir = null, delivery = DEFAULT_DELIVERY) {
  if (!checks) throw new ChecksError('機械チェックの ADR が無い (checks を宣言する accepted の ADR が 1 つ必要。言語ごとの既定は無い)');
  if (!DELIVERY_MODES.includes(delivery)) throw new ChecksError(`delivery (取り込みの方式) は ${DELIVERY_MODES.join(' / ')} のどれか (${JSON.stringify(delivery)})`);
  // 契約の要素を提供するティア (契約の種類の表から引く。コマンドの契約は、コマンドごとの tier も提供するティア)
  const providers = new Map(contracts.map(c => [c, providerTiers(c, { contractsDir })]));
  const providesOf = id => contracts.filter(c => providers.get(c).includes(id)).map(c => c.id);
  const consumesOf = id => contracts.filter(c => Array.isArray(c.consumers) && c.consumers.includes(id)).map(c => c.id);
  const tierList = tiers.map(t => {
    const provides = t.provides && t.provides.length ? t.provides : providesOf(t.id);
    const isProvider = contracts.some(c => providers.get(c).includes(t.id));
    const entry = {
      id: t.id, dir: tierDir(t), kind: t.kind || 'backend', lang: t.lang,
      provides,
      consumes: t.consumes && t.consumes.length ? t.consumes : consumesOf(t.id),
      // 契約テストはカタログに実際にある契約の提供側だけ (ADR の provides だけでは出さない。契約の骨格の前は契約テストが無い)
      commands: tierCommands(t, isProvider, checks),
    };
    // 契約のカタログで要素を提供するティアは、契約テストを none にできない (契約のゲートが必ず回す。ティア構成の ADR の provides に無くても同じ)
    if (isProvider && !entry.commands.contract) {
      throw new ChecksError(`checks の tiers.${t.id}.contract: 契約 (${providesOf(t.id).join(', ')}) を提供するティアなのに none (契約のゲートは、提供するティアで必ず回す。{cmd: "...{report}...", report: "<レポートの形>", files: ["<契約テストの glob>"]} で書く)`);
    }
    // レポートの形は必ず書く (ゲートは、書いた形でレポートを読む。条件 C2)
    const reports = tierCheckReports(checks, t);
    if (!isProvider) delete reports.contract;
    if (Object.keys(reports).length) entry.reports = reports;
    // 単体テスト・契約テストのファイルの glob (足場の段の受理 checkScaffoldChanges.js が、変えてよいファイルを見分けるのに使う。条件 C7)
    const unitTests = tierUnitTests(checks, t);
    if (unitTests) entry.unit_tests = unitTests.globs;
    const contractTests = tierContractTests(checks, t);
    if (contractTests && isProvider) entry.contract_tests = contractTests.globs;
    return entry;
  });
  const repoReports = repoCheckReports(checks, tiers);
  const hasFrontend = tiers.some(t => t.kind === 'frontend');
  // テスト用の DB (空の DB を用意する・移行を流す・止めるコマンドと、接続先の環境変数)。DB の契約に表があるのに決めていなければ誤り (条件 C8)
  const testDb = testDbSpec(checks);
  const tables = dbTableCount(contractsDir);
  if (tables > 0 && !testDb) throw new ChecksError(`checks の test_db: DB の契約に表が ${tables} 件あるのに、テスト用の DB が none (空の DB を用意するコマンド・移行を流すコマンド・接続先の環境変数を、機械チェックの ADR の checks.test_db に書く)`);
  // ティアの言語は決定の記録に必ず書く (既定の言語は無い)
  const noLang = tiers.filter(t => typeof t.lang !== 'string' || !t.lang.trim()).map(t => t.id);
  if (noLang.length) throw new ChecksError(`tiers の lang (ティアの言語) が決まっていない: ${noLang.join(', ')} (ティア構成の ADR の tiers[].lang に書く)`);
  // step 定義の言語とシナリオの置き場。決まっていなければ誤り (既定で補わない)
  let testing;
  try { testing = testingForConfig(declaredTesting); } catch (e) { throw new ChecksError(e.message); }
  return {
    schema_version: '2.0',
    docs_root: 'docs',
    // 取り込みの方式 (pr = 機能ごとに PR を作り、CI が通ってから取り込む / local = 手元で main を早送りする)
    delivery,
    tiers: tierList,
    datastore_owner: datastore_owner || (tierList.find(t => t.kind === 'backend') || tierList[0] || {}).id || null,
    contracts: contracts.map(c => ({ id: c.id, type: c.type, source: c.source, provider: c.provider, consumers: c.consumers || [] })),
    // リポ全体のコマンド。生成 (generate)、依存の向きの検査 (arch_test)、整形 (format) / lint (quality) / security (secrets)、機能のシナリオと受入。
    // どれも機械チェックの ADR から (checks.js)。qlty は --no-fix を外さない (--fix はリポ全体を整形して壊す)
    commands: orderRepoCommands(repoCheckCommands(checks, tiers)),
    ...(Object.keys(repoReports).length ? { reports: repoReports } : {}),
    ...(testDb ? { test_db: orderTestDb(testDb) } : {}),
    // CI の準備の手順 (機械チェックの ADR の checks.ci.setup)
    ...(collectCiSetup(checks) ? { ci: { setup: collectCiSetup(checks) } } : {}),
    capabilities: {
      browser: Boolean(caps.browser),
      has_asyncapi: contracts.some(c => c.type === 'asyncapi'),
      has_kvs: contracts.some(c => c.type === 'kvs-schema'),
      has_design_system: hasFrontend,
    },
    testing,
    models: { implementer: null, verifier: 'opus' },
  };
}

/** キーの順を決める (generate → arch_test → format / quality / secrets → シナリオ) */
function orderRepoCommands(c) {
  const out = {};
  for (const k of ['generate', 'arch_test', 'format', 'quality', 'secrets', 'uc_bdd', 'acceptance_api', 'acceptance_browser']) if (c[k] !== undefined) out[k] = c[k];
  return out;
}

/** test_db の欄の順 (止めるコマンドは、あるときだけ) */
function orderTestDb(t) {
  return { prepare: t.prepare, migrate: t.migrate, ...(t.stop ? { stop: t.stop } : {}), env: t.env, migrations: t.migrations };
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
  let config;
  try {
    config = buildConfig(tierInfo, contracts, caps, warnings, checks, collectTesting(adrs), path.dirname(contractsPath), collectDelivery(adrs));
  } catch (e) {
    if (!(e instanceof ChecksError)) throw e;
    return { code: 2, error: e.message, warnings };
  }
  const outPath = path.resolve(o.cwd, o.out);
  const previous = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null;
  // 手書き設定を握り潰さない: 既存が生成ヘッダを持たなければ --force が無い限り上書きしない。
  if (previous !== null && !o.force && !isGenerated(previous)) {
    warnings.push(`existing ${o.out} lacks basis header (hand-written?) — 上書きしない。上書きするなら --force`);
    return { code: 1, config, warnings, out: outPath, skipped: true };
  }
  const sample = o.sample ?? (previous === null ? undefined : parseYaml(previous)?.foundation_sample);
  if (sample !== undefined) {
    if (!validScenarioSlug(sample)) return { code: 2, error: 'foundation_sample は kebab-case の slug を指定してください', warnings };
    config.foundation_sample = sample;
  }
  const basisLine = headerLine(stamp({ adr: o.adr, contracts: path.dirname(o.contracts) }, o.cwd));
  const body = `# ${basisLine}\n# generated by d2-foundation genConfig.js — 生成物。config-schema.md が形の正本\n` + stringifyYaml(config);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  replaceGeneratedFile(outPath, body);
  return { code: 0, config, warnings, out: outPath };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  for (const w of r.warnings) console.warn(`WARN ${w}`);
  if (r.error) { console.error(`genConfig: ${r.error}`); return r.code; }
  if (r.skipped) { console.error(`genConfig: skipped ${o.out} (hand-written; use --force)`); return r.code; }
  console.log(`genConfig: ${r.config.tiers.length} tiers, ${r.config.contracts.length} contracts → ${o.out}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { parseArgs, tierCommands, buildConfig, run };
