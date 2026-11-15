#!/usr/bin/env node
'use strict';
/**
 * genCi.js (F5) — .github/workflows/ci.yml を生成する
 *
 *   node genCi.js --config .distillery/config.yaml [--out .github/workflows/ci.yml] [--cwd <repo>]
 *
 * 機械チェックの一括実行 (scripts/check.mjs --mode ci) を回す 1 本の job (0.3.0。以前は 5 ゲートを job に並べていた)。
 * 一括チェックのコマンドは config の commands から genCheck.js が作る (runGates.js と同じ正)。
 *
 * 準備の手順 (言語の実行環境と道具の導入) は 4 つを順に並べる:
 *   1. Node と npm ci (一括チェック scripts/check.mjs とシナリオの道具 cucumber-js が Node で動くので、どの構成でも入れる)
 *   2. 使っている言語ごとの組の手順 (d2-common/profiles/<名前>/profile.json の ci.setup)
 *   3. テストの方式で決まる手順 (TESTING_SETUP。例: テスト用の DB が postgres-temp なら PostgreSQL を入れる)
 *   4. 機械チェックの ADR の checks.ci.setup (設定の ci.setup。DB などリポに固有の準備と、組が無い言語の実行環境)
 * 組が無い言語のティアがあるのに設定に ci.setup が無ければ、誤りにして止める (CI に「人が埋める」印を残さない)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { loadProfiles, groupByProfile } = require('../../d2-common/scripts/lib/profiles');
const { testingOf } = require('../../d2-common/scripts/lib/testing');

/**
 * テストの方式 (設定の testing。d2-common/scripts/lib/testing.js) で決まる CI の準備の手順。言語の組ではなく方式で決まる。
 * 方式の種類を足したら、ここに 1 行足す。実行ファイルをダウンロードする手順は、必ずハッシュを確かめてから入れる
 */
const TESTING_SETUP = {
  steps: {},
  drivers: {},
  db: {
    // 一時インスタンスを initdb と pg_ctl で起こす。apt の PostgreSQL は bin を PATH に載せないので、いちばん新しい版の bin を足す
    'postgres-temp': [{
      name: 'テスト用の PostgreSQL を入れる (initdb / pg_ctl / psql)',
      run: 'sudo apt-get update -qq && sudo apt-get install -y -qq postgresql\necho "/usr/lib/postgresql/$(ls /usr/lib/postgresql | sort -V | tail -1)/bin" >> "$GITHUB_PATH"',
    }],
  },
};

/** テストの方式から、準備の手順 */
function testingSetup(testing) {
  if (!testing) return [];
  return [
    ...(TESTING_SETUP.steps[testing.steps] || []),
    ...(testing.drivers || []).flatMap((d) => TESTING_SETUP.drivers[d] || []),
    ...(TESTING_SETUP.db[testing.db] || []),
  ];
}

function parseArgs(argv) {
  const o = { config: '.distillery/config.yaml', out: '.github/workflows/ci.yml', cwd: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--config') o.config = next();
    else if (a === '--out') o.out = next();
    else if (a === '--cwd') o.cwd = path.resolve(next());
    else throw new Error(`Unknown arg: ${a}`);
  }
  return o;
}

/**
 * config のコマンドを CI 用に整える。
 *  - {report} を書き出すフラグは CI では要らない (判定は exit code)。素で埋めると壊れるので落とす。
 *  - 残った {report} は保険で CI パスへ置換する。
 */
function stripReport(cmd, profiles = Object.values(loadProfiles())) {
  let s = String(cmd);
  // 道具ごとの引数は、言語ごとの組が持つ (profile.json の ci.strip_report)。{report} を含む形だけを書くので、同梱の組をすべて当ててよい
  for (const p of profiles) for (const re of (p.ci && p.ci.strip_report) || []) s = s.replace(new RegExp(re, 'g'), '');
  return s
    .replace(/\s*--format\s+json:\{report\}/g, '') // cucumber-js (どの言語でも使うシナリオの道具)
    .replace(/\s*>\s*\{report\}/g, '') // 標準出力をレポートへ書く形 (TAP など)。CI では画面に出す
    .replace(/\{report\}/g, 'reports/ci.json')
    .trim();
}

/**
 * cucumber コマンドを CI 変種にする。ローカルは {slug} で 1 UC に絞るが CI は全 UC を回すので、
 * --tags 式から `@uc:{slug}` を外し、空になったら fallbackTags (not @browser 等) を入れる。
 */
function ciCucumber(cmd, fallbackTags) {
  return stripReport(cmd).replace(/--tags\s+"([^"]*)"/, (_, expr) => {
    let e = expr
      .replace(/@uc:\{slug\}\s+and\s+/g, '')
      .replace(/\s+and\s+@uc:\{slug\}/g, '')
      .replace(/@uc:\{slug\}/g, '')
      .trim();
    if (!e) e = fallbackTags;
    return `--tags "${e}"`;
  });
}

/**
 * CI の単体テストと契約テストはテストが 0 件のティアでも落とさない。
 * 手元のゲート (runGates) は 0 件で落ちることを red baseline に使うので、CI の手順だけに付ける。
 * main と feature への push で CI を回すと、テストの無いティア (worker など) で main が必ず赤になるため (0.1.26)。
 * 足し方は道具ごとに違うので、ティアの言語の組が持つ (profile.json の ci.no_tests_ok。例: vitest は --passWithNoTests を足し、
 * bats はテストのファイルが無ければ回さない)。profile を省くと TypeScript の組 (0.4.0 までの呼び方)。組が無い言語 (null) は何も足さない。
 * dir はティアのフォルダ (prefix の {dir} に入る)
 */
function passWithNoTests(cmd, profile = loadProfiles().typescript, dir = '') {
  for (const rule of (profile && profile.ci && profile.ci.no_tests_ok) || []) {
    if (!new RegExp(rule.when).test(cmd)) continue;
    let out = cmd;
    if (rule.append) out = rule.after && !` ${cmd} `.includes(` ${rule.after} `) ? `${cmd} ${rule.after} ${rule.append}` : `${cmd} ${rule.append}`;
    if (rule.prefix) { const pre = rule.prefix.replace(/\{dir\}/g, dir); if (!out.startsWith(pre)) out = `${pre} ${out}`; }
    return out;
  }
  return cmd;
}

class CiError extends Error {}

/** 準備の手順 1 つの形の誤り (無ければ null)。{name?, run} か {name?, uses, with?} */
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

/** 準備の手順 1 つを workflow の行にする。run は常にブロック (|) で書く (記号や改行を含んでも壊れない) */
function renderSetupStep(step) {
  const out = [];
  const push = (k, v) => out.push(`      ${out.length ? '  ' : '- '}${k}: ${v}`);
  if (step.name) push('name', JSON.stringify(step.name));
  if (step.uses) {
    push('uses', step.uses.trim());
    if (step.with) { out.push('        with:'); for (const [k, v] of Object.entries(step.with)) out.push(`          ${k}: ${typeof v === 'string' ? JSON.stringify(v) : v}`); }
  } else {
    push('run', '|');
    for (const l of String(step.run).replace(/\n+$/, '').split('\n')) out.push(l ? `          ${l}` : '');
  }
  return out;
}

/** 言語ごとの組と設定 (機械チェックの ADR) から、準備の手順を集める (同じ手順は 1 回) */
function setupSteps(config) {
  const groups = groupByProfile((config.tiers || []).filter((t) => t && t.id));
  const fromAdr = config.ci && config.ci.setup;
  const noProfile = groups.find((g) => !g.profile);
  if (noProfile && !Array.isArray(fromAdr)) {
    const langs = [...new Set(noProfile.tiers.map((t) => t.lang || t.profile))].join(', ');
    throw new CiError(`言語 ${langs} (ティア ${noProfile.tiers.map((t) => t.id).join(', ')}) に同梱の組が無く、CI の準備の手順が決まっていない。機械チェックの ADR の checks.ci.setup に書く (準備が要らなければ空の並び [])`);
  }
  const steps = [...groups.filter((g) => g.profile).flatMap((g) => (g.profile.ci && g.profile.ci.setup) || []), ...testingSetup(testingOf(config)), ...(Array.isArray(fromAdr) ? fromAdr : [])];
  const seen = new Set();
  return steps.filter((st, i) => {
    const err = setupStepError(st);
    if (err) throw new CiError(`CI の準備の手順 ${i + 1}: ${err}`);
    const key = JSON.stringify(st);
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

/**
 * CI は機械チェックの一括実行 (scripts/check.mjs --mode ci。genCheck.js が config から生成) を回す 1 本の job (0.3.0)。
 * コマンドの正を一括チェックに 1 つにする (ティアのコマンドの組み立ては genCheck.js が stripReport / ciCucumber / passWithNoTests で行う)
 */
function render(config) {
  const usesQlty = Object.values(config.commands || {}).some((c) => /\bqlty\b/.test(String(c)))
    || (config.tiers || []).some((t) => Object.values(t.commands || {}).some((c) => /\bqlty\b/.test(String(c))));
  const steps = [
    // zizmor の指摘に従い、checkout の credential 保持を切り、permissions は最小 (contents: read) にする
    '      - uses: actions/checkout@v4', '        with:', '          persist-credentials: false',
    '      - uses: actions/setup-node@v4', '        with:', '          node-version: 20',
    '      - run: npm ci',
    ...setupSteps(config).flatMap(renderSetupStep),
  ];
  // qlty CLI (リポ全体の lint・秘密情報、ティアの SAST) は install action を SHA でピン留めして入れる
  if (usesQlty) steps.push('      - uses: qltysh/qlty-action/install@08a0a862c159eae9b9003081da6663d96efef637 # v2.3.0');
  steps.push('      - run: node scripts/check.mjs --mode ci');
  return [
    'name: ci',
    // PR を作らない (0.1.26)。main と feature への push で回す
    'on:',
    '  push:',
    "    branches: [main, 'feature/**']",
    '',
    'permissions:',
    '  contents: read',
    '',
    'jobs:',
    '  check:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...steps,
    '',
  ].join('\n');
}

function run(o) {
  const configPath = path.resolve(o.cwd, o.config);
  if (!fs.existsSync(configPath)) { console.error(`config not found: ${configPath}`); return { code: 2 }; }
  const config = parseYaml(fs.readFileSync(configPath, 'utf8'));
  const outPath = path.resolve(o.cwd, o.out);
  let text;
  try { text = render(config); } catch (e) { if (!(e instanceof CiError)) throw e; console.error(`genCi: ${e.message}`); return { code: 1, error: e.message }; }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, text);
  return { code: 0, out: outPath };
}

function main(argv) {
  let o; try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  if (r.code === 0) console.log(`genCi: → ${o.out}`);
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { passWithNoTests, stripReport, ciCucumber, TESTING_SETUP, testingSetup, setupSteps, setupStepError, renderSetupStep, CiError, parseArgs, render, run };
