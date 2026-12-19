'use strict';
// 基盤の受理の検査 (checkFoundation.js。0.5.0)。
// 基盤は担当が作る。distillery2 は、出来たものが条件を満たすかを 1 本のスクリプトで確かめ、条件ごとに合否と理由を JSON で出す。
// ここでは、道具の代わりに node の小さなスクリプトを置いたリポで、条件ごとに「通る場合」と「落ちる場合」を確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const SCRIPT = path.join(SKILLS, 'd2-foundation/scripts/checkFoundation.js');
const C = require(SCRIPT);
const { withManaged } = require(path.join(SKILLS, 'd2-foundation/scripts/genGitignore.js'));
const FAKE_GH = path.resolve(__dirname, '../lib/fixtures/fake-gh.js');
fs.chmodSync(FAKE_GH, 0o755);

const g = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const rm = (root, rel) => fs.rmSync(path.join(root, rel), { recursive: true, force: true });

const CI_OK = ['name: ci', 'on:', '  pull_request:', 'jobs:', '  check:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '        with:', '          fetch-depth: 0', '      - uses: actions/setup-node@v4', '      - run: npm ci', '      - run: node scripts/check.mjs --mode ci', ''].join('\n');
const TAP_OK = ['TAP version 13', '# Subtest: stock_movements', '    ok 1 - stock_movements: 列 quantity は integer で NOT NULL', '    1..1', 'ok 1 - stock_movements',
  '# Subtest: stock-receive', '    not ok 1 - stock-receive: 例 ok', '    1..1', 'ok 2 - stock-receive # TODO 実装の後で外す', '1..2', ''].join('\n');
const CONVENTIONS_OK = ['# 基盤の決めごと', '', '## F1 未実装の入口のふるまい', '', '- 決めたこと: 入口のスタブは、標準エラーに not implemented と書いて終了コード 1 で終わる', '- 理由: 決定の記録に無く、いちばん小さい形にした',
  '- 頼る段: scaffold, tier', '- 根拠のファイル: `tool/bin/stock.sh`', '', '## F2 契約テストの保留の外し方', '', '- 決めたこと: 要素のまとまりの TODO の印を消すと外れる', '- 理由: 道具の保留の印が、まとまりの単位で付く',
  '- 頼る段: tier', '- 根拠のファイル: tool/test/contract/stock-receive.test.mjs', ''].join('\n');
const scenarios = (n) => JSON.stringify([{ name: '基盤の見本', elements: Array.from({ length: n }, (_, i) => ({ name: `見本 ${i + 1}`, steps: [{ result: { status: 'passed' } }] })) }]);

/** 実行設定 (行の並び)。opts で、落ちる場合の形を作る */
function configYaml({ delivery = 'local', unitCmd = 'node tools/tap.js unit.tap {report}', unitTests = true, contractCmd = 'node tools/tap.js contract.tap {report}', secrets = true, migrations = true, ucBdd = 'node tools/copy.js uc-bdd.json {report}' } = {}) {
  return [
    'schema_version: "2.0"',
    `delivery: ${delivery}`,
    'tiers:',
    '  - id: tool',
    '    dir: tool',
    '    kind: cli',
    '    lang: bash',
    '    provides: [cli, db]',
    '    commands:',
    ...(unitCmd ? [`      unit: ${unitCmd}`] : []),
    ...(contractCmd ? [`      contract: ${contractCmd}`] : []),
    '    reports: {unit: tap, contract: tap}',
    ...(unitTests ? ['    unit_tests: ["test/unit/**/*.bats"]'] : []),
    '    contract_tests: ["test/contract/**"]',
    'datastore_owner: tool',
    'contracts:',
    '  - {id: cli, type: cli-command, source: contracts/cli/cli-commands.yaml, provider: tool, consumers: []}',
    '  - {id: db, type: rdb-schema, source: contracts/db/rdb-schema.yaml, provider: tool, consumers: []}',
    'commands:',
    ...(secrets ? ['  secrets: node tools/ok.js'] : []),
    ...(ucBdd ? [`  uc_bdd: ${ucBdd}`] : []),
    '  acceptance_api: node tools/copy.js acceptance.json {report}',
    'reports: {uc_bdd: cucumber-json, acceptance_api: cucumber-json}',
    'test_db:',
    '  prepare: node tools/ok.js',
    '  migrate: node tools/ok.js',
    '  env: {DATABASE_URL: "postgresql://127.0.0.1:54329/t"}',
    ...(migrations ? ['  migrations: ["tool/migrations/**"]'] : []),
    'ci:',
    '  setup:',
    '    - {name: "Node.js", uses: "actions/setup-node@v4"}',
    '    - {run: "npm ci"}',
    'capabilities:',
    '  browser: false',
    '',
  ].join('\n');
}

/**
 * 進行役が作るもの (実行設定・契約・決定の記録・開発ルール・一括チェックと hook・.gitignore の管理ブロック) を commit したリポ (= --base) に、
 * 担当が作るもの (単体テスト・契約テスト・移行ファイル・CI の定義・見本のシナリオの結果) を commit せずに置く
 */
function makeRepo(opts = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-foundation-'));
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  // 進行役の分
  put(root, '.gitignore', withManaged(null));
  put(root, '.distillery/config.yaml', configYaml(opts.config));
  put(root, 'docs/adr/0001-tiers.md', '---\nid: "0001"\nstatus: accepted\n---\n');
  put(root, 'docs/rules/common.md', '<!-- basis: adr@x -->\n# 共通\n');
  put(root, 'docs/README.md', '# 文書の入口\n');
  put(root, 'contracts/contracts.json', '{}\n');
  put(root, 'contracts/cli/cli-commands.yaml', 'commands: []\n');
  if (opts.tables !== false) put(root, 'contracts/generated/rdb-schema.bundle.yaml', 'tables:\n  - name: stock_movements\n');
  put(root, 'contracts/generated/cli-command.bundle.yaml', 'commands:\n  - name: stock-receive\n');
  // 一括チェックの代わり: fail-check があれば落ち、dirty-check があれば無視されないファイルを書く
  put(root, 'scripts/check.mjs', "import fs from 'node:fs';\nif (fs.existsSync('dirty-check')) fs.writeFileSync('left-by-check.txt', 'x');\nprocess.exit(fs.existsSync('fail-check') ? 1 : 0);\n");
  put(root, '.githooks/commit-msg', '#!/bin/sh\nexit 0\n');
  put(root, 'tools/ok.js', 'process.exit(0);\n');
  put(root, 'tools/tap.js', "const fs=require('fs');fs.writeFileSync(process.argv[3],fs.readFileSync(process.argv[2],'utf8'));\n");
  put(root, 'tools/copy.js', "const fs=require('fs');fs.writeFileSync(process.argv[3],fs.readFileSync(process.argv[2],'utf8'));\n");
  g(root, 'config', 'core.hooksPath', '.githooks');
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'foundation: rules and config');
  const baseRev = g(root, 'rev-parse', 'HEAD');
  // 担当の分 (commit しない)
  put(root, 'tool/bin/stock.sh', '#!/usr/bin/env bash\necho "not implemented" >&2\nexit 1\n');
  put(root, 'tool/test/unit/sample.bats', '@test "入口のスタブ" { true; }\n');
  put(root, 'tool/test/contract/stock_movements.test.mjs', '// 表の契約テスト\n');
  put(root, 'tool/test/contract/stock-receive.test.mjs', '// コマンドの契約テスト (保留)\n');
  put(root, 'tool/migrations/0001_create_stock_movements.sql', 'CREATE TABLE stock_movements ();\n');
  put(root, '.github/workflows/ci.yml', CI_OK);
  // 見本の step 定義: 実行設定の step 定義の置き場 (この設定は testing が無いので、既定の features/step_definitions/<slug>.steps.ts)
  put(root, opts.sampleSteps || 'features/step_definitions/foundation-sample.steps.ts', '// 見本の step 定義\n');
  if (opts.conventions !== false) put(root, 'docs/foundation/conventions.md', opts.conventions || CONVENTIONS_OK);
  put(root, 'unit.tap', 'TAP version 13\nok 1 - 入口のスタブ\n1..1\n');
  put(root, 'contract.tap', TAP_OK);
  put(root, 'uc-bdd.json', scenarios(2));
  put(root, 'acceptance.json', scenarios(1));
  const run = (args = [], env = {}) => {
    const r = spawnSync(process.execPath, [SCRIPT, '--cwd', root, ...(args.includes('--base') ? [] : ['--base', baseRev]), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* 引数の誤りのときは JSON が無い */ }
    const by = Object.fromEntries(((json && json.checks) || []).map((c) => [c.id, c]));
    return { code: r.status, json, by, stderr: r.stderr };
  };
  return { base, root, baseRev, run };
}

test('全部の条件を満たす基盤は通る。条件ごとに合否と理由を JSON で出し、同じものを実行の記録に残す', () => {
  const r = makeRepo();
  const out = r.run();
  assert.equal(out.code, 0, JSON.stringify(out.json, null, 1) + out.stderr);
  assert.equal(out.json.ok, true);
  assert.equal(out.json.partial, false);
  assert.equal(out.json.base, r.baseRev);
  assert.equal(out.json.sample, 'foundation-sample');
  assert.deepEqual(out.json.checks.map((c) => c.id), C.CHECK_IDS);
  assert.deepEqual(out.json.checks.map((c) => c.status), C.CHECK_IDS.map(() => 'pass'));
  for (const c of out.json.checks) { assert.ok(c.title, c.id); assert.equal(c.reason, null, c.id); }
  // ゲートは基盤の受理の厳しさ (全要素・保留でもよい)。5 つとも通る
  assert.deepEqual(out.by.gates.details.gates.map((x) => [x.name, x.status]), [['static', 'pass'], ['unit', 'pass'], ['contract', 'pass'], ['uc-bdd', 'pass'], ['acceptance', 'pass']]);
  assert.deepEqual([out.by.gates.details.contract_elements.scope, out.by.gates.details.contract_elements.level], ['all', 'present']);
  assert.deepEqual(out.by.gates.details.contract_elements.on_hold, [{ type: 'cli-command', id: 'stock-receive' }], 'コマンドの契約テストは保留でよい');
  assert.deepEqual(out.by.ci.details.delivery, 'local');
  // 実行の記録 (git の管理外) に同じ結果がある
  const saved = JSON.parse(fs.readFileSync(path.join(r.root, '.distillery/runs/foundation-sample/reports/foundation.json'), 'utf8'));
  assert.deepEqual(saved, out.json);
  assert.equal(g(r.root, 'status', '--porcelain', '--', '.distillery'), '', '実行の記録は git に見えない');
  // 2 回回しても同じ (前の実行の記録が、作業ツリーの比較を狂わせない)
  assert.equal(r.run().code, 0);
});

test('契約テストはカタログに載った契約の提供側にだけ求める', () => {
  const r = makeRepo();
  const config = configYaml().replace('datastore_owner:', [
    '  - id: worker',
    '    dir: worker',
    '    provides: [future-db]',
    '    commands: {unit: "node tools/tap.js unit.tap {report}"}',
    '    reports: {unit: tap}',
    '    unit_tests: ["test/**/*.bats"]',
    'datastore_owner:',
  ].join('\n'));
  put(r.root, '.distillery/config.yaml', config);
  const args = ['--only', 'commands,contract_test_files,gates'];
  const pending = r.run(args);
  assert.deepEqual(pending.json.checks.map((x) => x.status), ['pass', 'pass', 'pass'], JSON.stringify(pending.json));
  assert.deepEqual(pending.by.contract_test_files.details.tiers.map((x) => x.tier), ['tool']);

  put(r.root, '.distillery/config.yaml', config.replace('contracts:\n', 'contracts:\n  - {id: future-db, type: rdb-schema, provider: worker}\n'));
  const registered = r.run(args);
  assert.deepEqual(registered.json.checks.map((x) => x.status), ['fail', 'fail', 'fail']);
  assert.match(registered.by.commands.reason, /worker: 契約を提供するのに/);
  assert.match(registered.by.contract_test_files.reason, /worker \(glob なし\)/);
  assert.match(registered.by.gates.reason, /worker:contract/);

  // ADR の provides と違っていても、カタログに載る CLI 契約のコマンドごとの提供側を検査する
  put(r.root, '.distillery/config.yaml', config);
  put(r.root, 'contracts/generated/cli-command.bundle.yaml', 'commands:\n  - name: stock-receive\n    tier: worker\n');
  const cli = r.run(args);
  assert.deepEqual(cli.json.checks.map((x) => x.status), ['fail', 'fail', 'fail']);
  assert.match(cli.by.gates.reason, /worker:contract/);
});

test('基盤の再検査は設定に控えた見本を使い、明示の指定があれば優先する', () => {
  const r = makeRepo({ sampleSteps: 'features/step_definitions/send-notice.steps.ts' });
  const config = path.join(r.root, '.distillery/config.yaml');
  fs.appendFileSync(config, 'foundation_sample: send-notice\n');
  const stored = r.run(['--only', 'sample_steps']);
  assert.equal(stored.code, 0, stored.stderr);
  assert.equal(stored.json.sample, 'send-notice');
  assert.equal(stored.by.sample_steps.details.expected, 'features/step_definitions/send-notice.steps.ts');
  const explicit = r.run(['--only', 'sample_steps', '--sample', 'foundation-sample']);
  assert.equal(explicit.code, 1);
  assert.equal(explicit.json.sample, 'foundation-sample');
  fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('foundation_sample: send-notice', 'foundation_sample: ../outside'));
  const invalid = r.run(['--only', 'sample_steps']);
  assert.equal(invalid.code, 2);
  assert.match(invalid.stderr, /foundation_sample は kebab-case の slug/);
});

test('範囲: 担当が、distillery2 が作るファイル (決定の記録・契約・開発ルール・実行設定・一括チェックと hook) を変えていたら落とす。入口の文書は進行役が作り直すので数えない', () => {
  const r = makeRepo();
  assert.equal(r.run(['--only', 'scope']).by.scope.status, 'pass');
  put(r.root, 'docs/README.md', '# 文書の入口 (進行役が作り直した)\n');
  put(r.root, 'docs/feedback/20261117_x.md', '# 課題\n');
  assert.equal(r.run(['--only', 'scope']).by.scope.status, 'pass', '入口の文書と課題のファイルは、進行役が書く');
  const cases = [
    ['docs/adr/0001-tiers.md', '決定の記録'],
    ['docs/rules/common.md', '開発ルール'],
    ['contracts/cli/cli-commands.yaml', '契約'],
    ['contracts/generated/cli-command.bundle.yaml', '契約'],
    ['.distillery/config.yaml', '実行設定'],
    ['scripts/check.mjs', 'distillery2 の生成物 (check-script)'],
    ['.githooks/commit-msg', 'commit のときの hook'],
  ];
  for (const [rel, kind] of cases) {
    const before = fs.readFileSync(path.join(r.root, rel), 'utf8');
    fs.appendFileSync(path.join(r.root, rel), '\n# 担当が足した行\n');
    const out = r.run(['--only', 'scope']);
    assert.equal(out.code, 1, rel);
    assert.equal(out.json.partial, true);
    assert.deepEqual(out.by.scope.details.violations, [{ path: rel, kind }]);
    assert.match(out.by.scope.reason, /担当が変えてはいけないファイルが変わっている/);
    fs.writeFileSync(path.join(r.root, rel), before);
  }
  // 消しても、新しく足しても (決定の記録のフォルダに) 落ちる。担当が commit していても同じ (base からの差で見る)
  put(r.root, 'docs/adr/0009-extra.md', '---\nid: "0009"\n---\n');
  g(r.root, 'add', '-A');
  g(r.root, 'commit', '-q', '-m', 'foundation: skeleton');
  assert.deepEqual(r.run(['--only', 'scope']).by.scope.details.violations, [{ path: 'docs/adr/0009-extra.md', kind: '決定の記録' }]);
  assert.equal(C.protectedKind('scripts/db/migrate.sh', []), null, '担当が作る道具は範囲の中');
  assert.equal(C.protectedKind('.dependency-cruiser.cjs', require(path.join(SKILLS, 'd2-common/scripts/lib/generators.js')).GENERATORS), 'distillery2 の生成物 (arch-tests)');
});

test('.gitignore の管理ブロック: 1 行消すと落ちる。実行の記録が git に見えるので、検査の後の作業ツリーの確かめも落ちる', () => {
  const r = makeRepo();
  const p = path.join(r.root, '.gitignore');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('.distillery/runs/*/reports/\n', ''));
  const out = r.run();
  assert.equal(out.code, 1);
  assert.equal(out.by.gitignore.status, 'fail');
  assert.match(out.by.gitignore.reason, /管理ブロックが無いか、行が変えられている/);
  assert.equal(out.by.clean_tree.status, 'fail');
  assert.ok(out.by.clean_tree.details.files.some((f) => f.startsWith('.distillery/runs/foundation-sample/reports/')), out.by.clean_tree.reason);
  // 担当が管理ブロックの外に行を足すのはよい
  const ok = makeRepo();
  fs.appendFileSync(path.join(ok.root, '.gitignore'), '\n# 道具が作るもの\ndist/\n');
  assert.equal(ok.run(['--only', 'gitignore']).by.gitignore.status, 'pass');
});

test('コマンド: 単体・契約・シナリオ・受入・秘密情報のコマンドと、単体テストの glob が実行設定に無ければ落とす。テストのコマンドに {report} が無くても落とす', () => {
  assert.equal(makeRepo().run(['--only', 'commands']).by.commands.status, 'pass');
  const cases = [
    [{ unitCmd: null }, /ティア tool: 単体テストのコマンド \(commands\.unit\) が無い/],
    [{ unitCmd: 'node tools/ok.js' }, /ティア tool の unit: コマンドに \{report\} が無い/],
    [{ unitTests: false }, /ティア tool: 単体テストのファイルの glob \(unit_tests\) が無い/],
    [{ contractCmd: null }, /ティア tool: 契約を提供するのに、契約テストのコマンド \(commands\.contract\) が無い/],
    [{ ucBdd: null }, /機能のシナリオのコマンド \(commands\.uc_bdd\) が無い/],
    [{ ucBdd: 'node tools/ok.js' }, /commands\.uc_bdd: コマンドに \{report\} が無い/],
    [{ secrets: false }, /秘密情報の検出のコマンド \(commands\.secrets\) が無い/],
  ];
  for (const [config, re] of cases) {
    const out = makeRepo({ config }).run(['--only', 'commands']);
    assert.equal(out.code, 1, JSON.stringify(config));
    assert.match(out.by.commands.reason, re);
    assert.match(out.by.commands.reason, /戻し先は決定/);
  }
  // 回さないと決めた観点は、誤りにせず結果に残す
  assert.deepEqual(makeRepo().run(['--only', 'commands']).by.commands.details.not_run, ['generate', 'format', 'quality', 'arch_test']);
});

test('テストのファイル: 単体テスト・契約テストの glob に当たるファイルが 1 つも無いティアがあれば落とす', () => {
  const r = makeRepo();
  const ok = r.run(['--only', 'unit_test_files,contract_test_files']);
  assert.deepEqual([ok.by.unit_test_files.status, ok.by.contract_test_files.status], ['pass', 'pass']);
  assert.deepEqual(ok.by.unit_test_files.details.tiers, [{ tier: 'tool', globs: ['test/unit/**/*.bats'], count: 1, files: ['tool/test/unit/sample.bats'] }]);
  assert.equal(ok.by.contract_test_files.details.tiers[0].count, 2);
  // 置き場が違う (glob に当たらない) 単体テストは数えない
  fs.renameSync(path.join(r.root, 'tool/test/unit/sample.bats'), path.join(r.root, 'tool/test/sample.bats'));
  const unit = r.run(['--only', 'unit_test_files']);
  assert.equal(unit.code, 1);
  assert.match(unit.by.unit_test_files.reason, /単体テストの glob に当たるファイルが 1 つも無いティア: tool \(test\/unit\/\*\*\/\*\.bats\)/);
  rm(r.root, 'tool/test/contract');
  const contract = r.run(['--only', 'contract_test_files']);
  assert.equal(contract.code, 1);
  assert.match(contract.by.contract_test_files.reason, /契約テストの glob に当たるファイルが 1 つも無いティア: tool/);
});

test('移行ファイル: DB の契約に表があるのに移行ファイルが無い・glob が実行設定に無いなら落とす。表が無ければ対象外', () => {
  const r = makeRepo();
  const ok = r.run(['--only', 'migration_files']);
  assert.equal(ok.by.migration_files.status, 'pass');
  assert.deepEqual(ok.by.migration_files.details.files, ['tool/migrations/0001_create_stock_movements.sql']);
  rm(r.root, 'tool/migrations');
  const none = r.run(['--only', 'migration_files']);
  assert.equal(none.code, 1);
  assert.match(none.by.migration_files.reason, /DB の契約に表が 1 件あるのに、移行ファイルが無い \(glob: tool\/migrations\/\*\*\)/);
  const noGlob = makeRepo({ config: { migrations: false } }).run(['--only', 'migration_files']);
  assert.match(noGlob.by.migration_files.reason, /実行設定に移行ファイルの glob \(test_db\.migrations\) が無い/);
  const noTables = makeRepo({ tables: false }).run(['--only', 'migration_files']);
  assert.equal(noTables.code, 0);
  assert.equal(noTables.by.migration_files.status, 'skipped');
  assert.match(noTables.by.migration_files.reason, /DB の契約に表が無い/);
});

test('hook: core.hooksPath が .githooks でない・commit-msg が無いなら落とす', () => {
  const r = makeRepo();
  assert.equal(r.run(['--only', 'hook']).by.hook.status, 'pass');
  g(r.root, 'config', '--unset', 'core.hooksPath');
  const unset = r.run(['--only', 'hook']);
  assert.equal(unset.code, 1);
  assert.match(unset.by.hook.reason, /git config core\.hooksPath が \.githooks でない \(今の値: 未設定\)/);
  g(r.root, 'config', 'core.hooksPath', '.githooks');
  rm(r.root, '.githooks/commit-msg');
  assert.match(r.run(['--only', 'hook']).by.hook.reason, /\.githooks\/commit-msg が無い/);
});

test('CI (取り込みの方式が local): 定義を読み、PR で起動すること・一括チェックを絞らずに呼ぶこと・決定の記録の準備の手順 (uses) があることを確かめる', () => {
  const r = makeRepo();
  const ok = r.run(['--only', 'ci']);
  assert.equal(ok.by.ci.status, 'pass');
  assert.deepEqual(ok.by.ci.details.workflows, [{ file: '.github/workflows/ci.yml', pull_request: true, calls: 1, narrowed: 0 }]);
  assert.equal('pr_check' in ok.by.ci.details, false, 'local では gh を呼ばない');
  const cases = [
    [CI_OK.replace('  pull_request:\n', '  push:\n    branches: [main]\n'), /PR で起動する CI の定義が無い \(起動条件に pull_request が要る\)/],
    [CI_OK.replace('--mode ci', '--mode ci --only test'), /一括チェックを絞らずに呼んでいない/],
    [CI_OK.replace('      - run: node scripts/check.mjs --mode ci\n', '      - run: bats -r tool/test\n'), /一括チェックを絞らずに呼んでいない/],
    [CI_OK.replace('      - run: node scripts/check.mjs --mode ci\n', '      # - run: node scripts/check.mjs --mode ci\n'), /一括チェックを絞らずに呼んでいない/],
    [CI_OK.replace('      - uses: actions/setup-node@v4\n', ''), /決定の記録の CI の準備の手順が、CI の定義に無い: actions\/setup-node@v4/],
  ];
  for (const [text, re] of cases) {
    put(r.root, '.github/workflows/ci.yml', text);
    const out = r.run(['--only', 'ci']);
    assert.equal(out.code, 1, text);
    assert.match(out.by.ci.reason, re);
  }
  rm(r.root, '.github');
  assert.match(r.run(['--only', 'ci']).by.ci.reason, /CI の定義 \(\.github\/workflows\/\*\.yml\) が無い/);
});

test('CI (取り込みの方式が pr): PR の流れが使えることも確かめる (deliverPr.js check --require-ci)。gh が使えなければ落とす', () => {
  const r = makeRepo({ config: { delivery: 'pr' } });
  const bare = path.join(r.base, 'origin.git');
  g(r.base, 'init', '-q', '--bare', '-b', 'main', bare);
  g(r.root, 'remote', 'add', 'origin', bare);
  g(r.root, 'push', '-q', 'origin', 'main');
  const stateFile = path.join(r.base, 'gh-state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ auth: true, repo: true, bare, prs: [], checks: {} }));
  const env = { D2_GH: FAKE_GH, FAKE_GH_STATE: stateFile };
  const ok = r.run(['--only', 'ci'], env);
  assert.equal(ok.code, 0, JSON.stringify(ok.json));
  assert.deepEqual(ok.by.ci.details.pr_check, { exit: 0, reason: null, error: null });
  // PR で起動しない定義: 自分の読み取りでも、取り込みのスクリプトでも落ちる
  put(r.root, '.github/workflows/ci.yml', CI_OK.replace('  pull_request:\n', '  push:\n'));
  const noPr = r.run(['--only', 'ci'], env);
  assert.equal(noPr.code, 1);
  assert.equal(noPr.by.ci.details.pr_check.reason, 'ci_not_on_pull_request');
  put(r.root, '.github/workflows/ci.yml', CI_OK);
  // gh が無い
  const noGh = r.run(['--only', 'ci'], { D2_GH: path.join(r.base, 'no-such-gh') });
  assert.equal(noGh.code, 1);
  assert.equal(noGh.by.ci.details.pr_check.exit, 3);
  assert.match(noGh.by.ci.reason, /PR の流れが使えない \(deliverPr\.js check --require-ci が exit 3/);
});

test('ゲート: 契約の要素に契約テストが無い・表の契約テストが保留・見本のシナリオが 0 本・テストが落ちる、のどれでも落とす', () => {
  // 契約のまとめに要素を足したのに、契約テストが無い
  const missing = makeRepo();
  put(missing.root, 'contracts/generated/cli-command.bundle.yaml', 'commands:\n  - name: stock-receive\n  - name: stock-issue\n');
  const m = missing.run(['--only', 'gates']);
  assert.equal(m.code, 1);
  assert.match(m.by.gates.reason, /通らなかったゲート: contract \(fail。契約テストが無い契約の要素: stock-issue/);
  assert.deepEqual(m.by.gates.details.contract_elements.missing, [{ type: 'cli-command', id: 'stock-issue' }]);
  // 表の契約テストを保留にしている (ゲートは「保留でもよい」で通るが、表は通っていなければならない)
  const held = makeRepo();
  put(held.root, 'contract.tap', TAP_OK.replace('ok 1 - stock_movements\n', 'ok 1 - stock_movements # TODO 後で\n'));
  const h = held.run(['--only', 'gates']);
  assert.equal(h.code, 1);
  assert.deepEqual(h.by.gates.details.gates.find((x) => x.name === 'contract').status, 'pass');
  assert.match(h.by.gates.reason, /表の契約テストが通っていない \(保留か、飛ばしている\): stock_movements/);
  // 見本のシナリオが 1 本も回らない (タグの打ち間違い)
  const none = makeRepo();
  put(none.root, 'uc-bdd.json', '[]');
  const n = none.run(['--only', 'gates']);
  assert.equal(n.code, 1);
  assert.match(n.by.gates.reason, /uc-bdd \(fail。タグに当たるシナリオが 0 本/);
  // 単体テストが落ちる: 落ちたジョブと出力の末尾が結果に出る
  const red = makeRepo();
  put(red.root, 'unit.tap', 'TAP version 13\nnot ok 1 - 入口のスタブ\n1..1\n');
  put(red.root, 'tools/tap.js', "const fs=require('fs');fs.writeFileSync(process.argv[3],fs.readFileSync(process.argv[2],'utf8'));if(process.argv[2]==='unit.tap'){console.error('1 test failed');process.exit(1);}\n");
  const u = red.run(['--only', 'gates']);
  assert.equal(u.code, 1);
  assert.deepEqual(u.by.gates.details.failed_jobs.map((j) => [j.gate, j.name, j.tier, j.exit]), [['unit', 'unit', 'tool', 1]]);
  assert.match(u.by.gates.details.failed_jobs[0].output_tail, /1 test failed/);
  // 見本の名前は --sample で変えられる (ゲートに渡る)
  const named = makeRepo().run(['--only', 'gates', '--sample', 'smoke']);
  assert.equal(named.json.sample, 'smoke');
  assert.equal(named.code, 0);
});

test('理由付きで受入基準が 0 件の見本は、機能のシナリオが回れば基盤の再検査を通る', (t) => {
  const r = makeRepo({ sampleSteps: 'features/step_definitions/send-notice.steps.ts' });
  t.after(() => fs.rmSync(r.base, { recursive: true, force: true }));
  fs.appendFileSync(path.join(r.root, '.distillery/config.yaml'),
    'foundation_sample: send-notice\ntesting:\n  scenarios:\n    acceptance_steps: features/acceptance_steps/<slug>.steps.ts\n');
  put(r.root, 'docs/requirements/use-cases.yaml', 'use_cases:\n  - slug: send-notice\n    status: done\n    acceptance_ids: []\n    no_acceptance_reason: 受入基準 0 件を確認済み\n');
  rm(r.root, 'acceptance.json');
  const passed = r.run(['--only', 'gates,sample_steps']);
  assert.equal(passed.by.gates.status, 'pass', JSON.stringify(passed.by));
  assert.equal(passed.by.sample_steps.status, 'pass', JSON.stringify(passed.by));
  assert.deepEqual(passed.by.gates.details.gates.find(g => g.name === 'acceptance'),
    { name: 'acceptance', status: 'not_applicable', note: '受入基準 0 件を確認済み' });
  put(r.root, 'uc-bdd.json', '[]');
  const rejected = r.run(['--only', 'gates']);
  assert.equal(rejected.by.gates.status, 'fail');
  assert.match(rejected.by.gates.reason, /uc-bdd \(fail/);
});

test('一括チェック: 絞らずに回して落ちれば落とす。検査が無視されないファイルを残したら、作業ツリーの確かめが落とす', () => {
  const r = makeRepo();
  put(r.root, 'fail-check', '');
  // fail-check 自身は検査の前からあるので、作業ツリーの比較には出ない
  const failed = r.run(['--only', 'full_check,clean_tree']);
  assert.equal(failed.code, 1);
  assert.match(failed.by.full_check.reason, /一括チェック \(node scripts\/check\.mjs --mode ci\) が exit 1/);
  assert.equal(failed.by.clean_tree.status, 'pass');
  rm(r.root, 'fail-check');
  put(r.root, 'dirty-check', '');
  const dirty = r.run(['--only', 'full_check,clean_tree']);
  assert.equal(dirty.code, 1);
  assert.equal(dirty.by.full_check.status, 'pass');
  assert.match(dirty.by.clean_tree.reason, /検査を回したら、作業ツリーに新しい変更が出た .*: left-by-check\.txt/);
  assert.deepEqual(dirty.by.clean_tree.details.files, ['left-by-check.txt']);
  // 一括チェックが無い
  rm(r.root, 'scripts/check.mjs');
  assert.match(r.run(['--only', 'full_check']).by.full_check.reason, /scripts\/check\.mjs が無い/);
  // 検査を回していなければ、作業ツリーの確かめは対象外
  assert.equal(makeRepo().run(['--only', 'clean_tree']).by.clean_tree.status, 'skipped');
});

test('引数と設定の誤りは exit 2 (検査できない)。--only で絞った結果は partial で、受理には使えない', () => {
  const r = makeRepo();
  const noBase = spawnSync(process.execPath, [SCRIPT, '--cwd', r.root], { encoding: 'utf8' });
  assert.equal(noBase.status, 2);
  assert.match(noBase.stderr, /--base <担当を派遣する前の commit> が要る/);
  const badBase = r.run(['--base', 'no-such-rev']);
  assert.equal(badBase.code, 2);
  assert.match(badBase.stderr, /--base の commit が見つからない: no-such-rev/);
  assert.equal(r.run(['--only', 'no-such-check']).code, 2);
  assert.equal(r.run(['--sample', 'Bad Name']).code, 2);
  assert.equal(r.run(['--config', 'no/config.yaml']).code, 2);
  assert.throws(() => C.parseArgs(['--base', 'x', '--zzz']), /不明な引数/);
  const partial = r.run(['--only', 'hook']);
  assert.deepEqual([partial.code, partial.json.partial, partial.json.checks.length], [0, true, 1]);
});

test('CI: 定義を YAML として読み、PR で動く job の手順 (steps[].run) が一括チェックを呼ぶことを確かめる。文字列がどこかにあるだけでは通さない (外部レビュー 指摘 8)', () => {
  const CALL = '      - run: node scripts/check.mjs --mode ci\n';
  const r = makeRepo();
  const notCalled = [
    ['env の値に書いただけ', CI_OK.replace('jobs:\n', 'env:\n  NOTE: "node scripts/check.mjs --mode ci"\njobs:\n').replace(CALL, '      - run: bats -r tool/test\n')],
    ['手順の名前に書いただけ', CI_OK.replace(CALL, '      - name: node scripts/check.mjs --mode ci\n        run: bats -r tool/test\n')],
    ['手順の env に書いただけ', CI_OK.replace(CALL, '      - run: bats -r tool/test\n        env:\n          CMD: node scripts/check.mjs --mode ci\n')],
    ['PR では動かない job', CI_OK.replace('    runs-on: ubuntu-latest\n', "    runs-on: ubuntu-latest\n    if: github.event_name == 'push'\n")],
    ['PR では動かない手順', CI_OK.replace(CALL, "      - if: github.event_name != 'pull_request'\n        run: node scripts/check.mjs --mode ci\n")],
    ['落ちても CI を落とさない手順', CI_OK.replace(CALL, '      - continue-on-error: true\n        run: node scripts/check.mjs --mode ci\n')],
    ['手順の中のコメント', CI_OK.replace(CALL, '      - run: |\n          # node scripts/check.mjs --mode ci\n          bats -r tool/test\n')],
  ];
  for (const [label, text] of notCalled) {
    put(r.root, '.github/workflows/ci.yml', text);
    const out = r.run(['--only', 'ci']);
    assert.equal(out.code, 1, label);
    assert.match(out.by.ci.reason, /一括チェックを絞らずに呼んでいない/, label);
    assert.deepEqual(out.by.ci.details.workflows.map((w) => w.calls), [0], label);
  }
  // 一括チェックだけを実行する手順 (名前・env・1 行だけのブロックは付けてよい) は通る
  const called = [
    CI_OK.replace(CALL, '      - name: 一括チェック\n        run: node scripts/check.mjs --mode ci\n        env:\n          DATABASE_URL: postgresql://127.0.0.1:54329/t\n'),
    CI_OK.replace(CALL, '      - run: |\n          node scripts/check.mjs --mode ci\n'),
    CI_OK.replace(CALL, '      - run: DATABASE_URL=postgresql://127.0.0.1:54329/t node ./scripts/check.mjs --mode=ci\n'),
  ];
  for (const text of called) {
    put(r.root, '.github/workflows/ci.yml', text);
    const out = r.run(['--only', 'ci']);
    assert.equal(out.by.ci.status, 'pass', `${text}\n${out.by.ci.reason}`);
    assert.deepEqual(out.by.ci.details.workflows, [{ file: '.github/workflows/ci.yml', pull_request: true, calls: 1, narrowed: 0 }]);
  }
  assert.deepEqual(C.checkCalls({ jobs: { a: { steps: [{ run: 'node scripts/check.mjs --mode ci --only test' }, { run: 'node scripts/check.mjs --mode ci' }] }, b: { if: false, steps: [{ run: 'node scripts/check.mjs --mode ci' }] } } }), { calls: 2, narrowed: 1, jobs: ['a'], shallow: [{ job: 'a', reason: '一括チェックの手順の前に、リポを取り出す手順 (uses: actions/checkout) が無い' }] });
  assert.deepEqual(C.checkCalls(null), { calls: 0, narrowed: 0, jobs: [], shallow: [] });
});

test('.gitignore の管理ブロック: 管理外にする置き場 (実行の記録など) の下に、git が追跡しているファイルがあれば落とす (外部レビュー 指摘 10)', () => {
  const r = makeRepo();
  assert.equal(r.run(['--only', 'gitignore']).by.gitignore.status, 'pass');
  // 無視の規則があっても、追跡済みのファイルには効かない (git add -f や、規則を足す前の commit で入る)
  put(r.root, '.distillery/logs/pr-status.json', '{}\n');
  put(r.root, '.distillery/runs/foundation-sample/reports/gates.json', '{}\n');
  g(r.root, 'add', '-f', '.distillery/logs/pr-status.json', '.distillery/runs/foundation-sample/reports/gates.json');
  const out = r.run(['--only', 'gitignore']);
  assert.equal(out.code, 1);
  assert.equal(out.by.gitignore.status, 'fail');
  assert.match(out.by.gitignore.reason, /管理外にする置き場に、git が追跡しているファイルがある .*\.distillery\/logs\/pr-status\.json/);
  assert.deepEqual(out.by.gitignore.details.tracked, ['.distillery/logs/pr-status.json', '.distillery/runs/foundation-sample/reports/gates.json']);
  // 追跡を外せば通る (ファイルは残っていてよい)。追跡する置き場 (attempt-*/) のファイルは数えない
  g(r.root, 'rm', '-q', '--cached', '.distillery/logs/pr-status.json', '.distillery/runs/foundation-sample/reports/gates.json');
  put(r.root, '.distillery/runs/foundation-sample/attempt-1/handoff.md', 'x\n');
  g(r.root, 'add', '.distillery/runs/foundation-sample/attempt-1/handoff.md');
  assert.equal(r.run(['--only', 'gitignore']).by.gitignore.status, 'pass');
});

test('CI: 一括チェックの呼び出しに数えるのは、それだけを実行する、条件の無い手順だけ (外部レビュー 2 回目 指摘 3・3 回目 指摘 4)', () => {
  const W = require(path.join(SKILLS, 'd2-common/scripts/lib/ciWorkflows.js'));
  const count = (run, step = {}, job = {}) => { const c = W.checkCalls({ jobs: { a: { ...job, steps: [{ run, ...step }] } } }); return [c.calls, c.narrowed]; };
  // ほかのコマンドと一緒に書いた・条件でつないだ・実行されない書き方は、どれも数えない (シェルを解析しないで済む形だけを認める)
  for (const run of ['echo node scripts/check.mjs --mode ci', 'echo "node scripts/check.mjs --mode ci"', 'cat scripts/check.mjs --mode ci',
    'false && node scripts/check.mjs --mode ci\ntrue', 'false && node scripts/check.mjs --mode ci', 'true || node scripts/check.mjs --mode ci', 'if false; then node scripts/check.mjs --mode ci; fi',
    'npm ci && node scripts/check.mjs --mode ci', 'npm ci; node scripts/check.mjs --mode ci', 'npm ci\nnode scripts/check.mjs --mode ci\n', 'node scripts/check.mjs --mode ci || true', 'node scripts/check.mjs --mode ci | tee log',
    'node scripts/check.mjs --mode ci > /dev/null', 'node scripts/check.mjs --mode ci &', 'node scripts/check.mjs \\\n  --mode ci', 'node scripts/check.mjs --mode ci # 一括チェック', 'exit 0\nnode scripts/check.mjs --mode ci',
    'npx node scripts/check.mjs --mode ci', 'env CI=true node scripts/check.mjs --mode ci', 'node scripts/check.mjs --mode hook', 'node other/scripts/check.mjs --mode ci', '# node scripts/check.mjs --mode ci']) {
    assert.deepEqual(count(run), [0, 0], run);
  }
  for (const run of ['node scripts/check.mjs --mode ci', '\n  node ./scripts/check.mjs --mode ci\n\n', 'DATABASE_URL=postgresql://x/y node scripts/check.mjs --mode ci', 'node scripts/check.mjs --mode=ci']) {
    assert.deepEqual(count(run), [1, 0], run);
  }
  assert.deepEqual(count('node scripts/check.mjs --mode ci --only test'), [1, 1]);
  assert.deepEqual(count('node scripts/check.mjs --mode ci --no-codegen'), [1, 1]);
  // 手順と job の条件: 式は評価しない。付いていれば数えない (PR のときに動く式でも)
  const CALL_RUN = 'node scripts/check.mjs --mode ci';
  for (const step of [{ if: 'always()' }, { if: "github.event_name == 'pull_request'" }, { if: false }, { 'continue-on-error': true }, { 'continue-on-error': false }, { shell: 'bash -c "exit 0" {0}' }, { shell: 'bash' }]) {
    assert.deepEqual(count(CALL_RUN, step), [0, 0], JSON.stringify(step));
  }
  for (const job of [{ if: "github.event.pull_request.base.ref == 'release'" }, { if: "github.event_name == 'pull_request'" }, { 'continue-on-error': true }]) {
    assert.deepEqual(count(CALL_RUN, {}, job), [0, 0], JSON.stringify(job));
  }
  assert.deepEqual(count(CALL_RUN, { name: '一括チェック', env: { DATABASE_URL: 'x' }, 'working-directory': '.' }, { name: 'check', 'runs-on': 'ubuntu-latest' }), [1, 0]);
  // 絞らない呼び出しを持つ job の表示名 (CI の結果の name と照合する)
  assert.deepEqual(W.checkCalls({ jobs: { label: { steps: [{ run: 'echo x' }] }, check: { name: '一括チェック', steps: [{ run: CALL_RUN }] }, lint: { steps: [{ run: `${CALL_RUN} --only lint` }] }, all: { steps: [{ run: CALL_RUN }] } } }).jobs, ['一括チェック', 'all']);
  assert.ok(W.isJobCheck('check', 'check') && W.isJobCheck('check (20, ubuntu)', 'check') && !W.isJobCheck('check-all', 'check') && !W.isJobCheck('other / check', 'check'));
  // 受理の検査でも落ちる
  const r = makeRepo();
  for (const run of ['echo node scripts/check.mjs --mode ci', '|\n          false && node scripts/check.mjs --mode ci\n          true']) {
    put(r.root, '.github/workflows/ci.yml', CI_OK.replace('      - run: node scripts/check.mjs --mode ci\n', `      - run: ${run}\n`));
    const out = r.run(['--only', 'ci']);
    assert.equal(out.code, 1, run);
    assert.match(out.by.ci.reason, /一括チェックを絞らずに呼んでいない \(一括チェックは、それだけを実行する手順に書く/);
  }
  // 受理の検査の読み手は、PR の取り込みと同じもの
  assert.equal(C.checkCalls, W.checkCalls);
});

test('基盤の決めごと: 文書が無い・欄が欠ける・頼る段の値が違う・根拠のファイルが無い、のどれでも落とす。担当が書く文書なので、範囲の検査には掛からない', () => {
  const none = makeRepo({ conventions: false });
  const a = none.run(['--only', 'conventions']);
  assert.equal(a.code, 1);
  assert.match(a.by.conventions.reason, /基盤の決めごとの文書が無い: docs\/foundation\/conventions\.md/);
  const ok = makeRepo();
  const b = ok.run(['--only', 'scope,conventions']);
  assert.equal(b.code, 0, JSON.stringify(b.json));
  assert.equal(b.by.scope.status, 'pass', '担当が docs/foundation/ に書いても、範囲の誤りにしない');
  assert.deepEqual(b.by.conventions.details.entries, [{ id: 'F1', title: '未実装の入口のふるまい', stages: ['scaffold', 'tier'] }, { id: 'F2', title: '契約テストの保留の外し方', stages: ['tier'] }]);
  assert.equal(C.protectedKind('docs/foundation/conventions.md', []), null);
  assert.equal(C.protectedKind('docs/other/x.md', []), '文書', 'docs/ のほかの場所は今までどおり');
  const bad = makeRepo({ conventions: ['# 基盤の決めごと', '', '## F1 入口', '', '- 決めたこと: スタブは 1 で終わる', '- 頼る段: tier, deploy', '- 根拠のファイル: tool/bin/none.sh', '', '## 見出しだけ', '', '## F1 重なり', '', '- 決めたこと: x', '- 理由: y', '- 頼る段: tier', '- 根拠のファイル: tool/bin/stock.sh', ''].join('\n') });
  const c = bad.run(['--only', 'conventions']);
  assert.equal(c.code, 1);
  const errors = c.by.conventions.details.errors.join('\n');
  assert.match(errors, /F1: 欄「理由」が無いか空/);
  assert.match(errors, /F1: 頼る段に書けない値: deploy/);
  assert.match(errors, /F1: 根拠のファイルが無い: tool\/bin\/none\.sh/);
  assert.match(errors, /見出しが「## F<n> <題>」の形でない: ## 見出しだけ/);
  assert.match(errors, /F1: 見出しの ID が重なっている/);
});

test('基盤の決めごと: --handoff を渡すと、担当が決めたことのうち後の段が頼るものが、文書の見出しを指していることを照合する', () => {
  const r = makeRepo();
  const handoff = (decisions) => { put(r.root, '.distillery/handoff/foundation-1.yaml', JSON.stringify({ schema_version: 'distillery2.handoff/v1', step: 'foundation', asks: [], upstream_issues: [], decisions })); return ['--only', 'conventions', '--handoff', '.distillery/handoff/foundation-1.yaml']; };
  const d = (id, convention) => ({ id, topic: 't', choice: 'c', reason: 'r', ...(convention === undefined ? {} : { convention }) });
  const ok = r.run(handoff([d('D1', 'F1'), d('D2', 'none'), d('D3', 'F2')]));
  assert.equal(ok.code, 0, JSON.stringify(ok.json));
  assert.deepEqual(ok.by.conventions.details.referenced, ['F1', 'F2']);
  assert.deepEqual(ok.by.conventions.details.handoffs, ['.distillery/handoff/foundation-1.yaml']);
  const bad = r.run(handoff([d('D1', 'F9'), d('D2')]));
  assert.equal(bad.code, 1);
  assert.match(bad.by.conventions.reason, /decisions の D1: convention の F9 が文書の見出しに無い/);
  assert.match(bad.by.conventions.reason, /decisions の D2: convention が無い/);
  // 引き継ぎファイルが無いのは、検査できない誤り (黙って通さない)
  assert.equal(r.run(['--only', 'conventions', '--handoff', 'none.yaml']).code, 2);
});

test('基盤の決めごと: 頼る段と根拠のファイルが区切りの記号だけ (項目が 1 つも無い) なら落とす', () => {
  const Conv = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/conventions');
  const doc = (stages, files) => ['# 基盤の決めごと', '', '## F1 入口', '', '- 決めたこと: x', '- 理由: y', `- 頼る段: ${stages}`, `- 根拠のファイル: ${files}`, ''].join('\n');
  const empty = Conv.parse(doc(',', '、')).errors.join('\n');
  assert.match(empty, /F1: 頼る段に項目が無い/);
  assert.match(empty, /F1: 根拠のファイルに項目が無い/);
  assert.deepEqual(Conv.parse(doc('tier', '`a.sh`')).errors, []);
});

test('基盤の決めごと: 根拠にフォルダは書けない (実装のファイルが消えても、親のフォルダを根拠にして通ることが無い)', () => {
  const Conv = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/conventions');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-conv-dir-'));
  fs.mkdirSync(path.join(root, 'docs/foundation'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tool/bin'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tool/bin/stock.sh'), '#!/bin/sh\n');
  const doc = (files) => ['# 基盤の決めごと', '', '## F1 入口', '', '- 決めたこと: x', '- 理由: y', '- 頼る段: tier', `- 根拠のファイル: ${files}`, ''].join('\n');
  fs.writeFileSync(path.join(root, 'docs/foundation/conventions.md'), doc('`tool/bin`'));
  assert.match(Conv.check(root).errors.join('\n'), /F1: 根拠はファイルで書く.*tool\/bin/);
  fs.writeFileSync(path.join(root, 'docs/foundation/conventions.md'), doc('`tool/bin/stock.sh`'));
  assert.deepEqual(Conv.check(root).errors, []);
});

test('CI: 一括チェックを呼ぶ job が、リポを全履歴で取り出していなければ落とす (履歴 1 commit の取り方では、生成物の鮮度の検査が CI で必ず落ちる。実地確認 T1 問題 1)', () => {
  const r = makeRepo();
  const FULL = "      - uses: actions/checkout@v4\n        with:\n          fetch-depth: 0\n";
  assert.ok(CI_OK.includes(FULL));
  const ok = r.run(['--only', 'ci']);
  assert.equal(ok.by.ci.status, 'pass');
  assert.deepEqual(ok.by.ci.details.shallow, []);
  const cases = [
    [CI_OK.replace(FULL, '      - uses: actions/checkout@v4\n'), /job check: リポを取り出す手順に with\.fetch-depth が無い \(既定は履歴 1 commit\)/],
    [CI_OK.replace('fetch-depth: 0', 'fetch-depth: 1'), /with\.fetch-depth が 0 でない \(1\)/],
    [CI_OK.replace(FULL, '      - run: git clone --depth 1 "$REPO" .\n'), /リポを取り出す手順 \(uses: actions\/checkout\) が無い/],
    [CI_OK.replace(FULL, "      - uses: actions/checkout@v4\n        if: github.event_name == 'pull_request'\n        with:\n          fetch-depth: 0\n"), /リポを取り出す手順に if がある/],
  ];
  for (const [text, re] of cases) {
    put(r.root, '.github/workflows/ci.yml', text);
    const out = r.run(['--only', 'ci']);
    assert.equal(out.code, 1, text);
    assert.match(out.by.ci.reason, /一括チェックを呼ぶ job が、リポを全履歴で取り出していない .*fetch-depth: 0 を書く/);
    assert.match(out.by.ci.reason, re);
    assert.equal(out.by.ci.details.shallow.length, 1);
  }
});

test('見本の step 定義: 実行設定の step 定義の置き場に無ければ落とす (拡張子だけが違うファイルを、別の場所にあるものとして示す。実地確認 T1 問題 5)', () => {
  const ok = makeRepo();
  const pass = ok.run(['--only', 'sample_steps']);
  assert.equal(pass.by.sample_steps.status, 'pass', JSON.stringify(pass.by.sample_steps));
  assert.deepEqual([pass.by.sample_steps.details.expected, pass.by.sample_steps.details.exists, pass.by.sample_steps.details.loaded], ['features/step_definitions/foundation-sample.steps.ts', true, null]);
  assert.match(pass.by.sample_steps.details.note, /ゲートを回していない/);
  // シナリオの道具の設定は .mjs だけを読み、担当は見本を .mjs で置いた。実行設定の置き場は既定の .ts のまま
  const r = makeRepo({ sampleSteps: 'features/step_definitions/foundation-sample.steps.mjs' });
  const out = r.run(['--only', 'sample_steps']);
  assert.equal(out.code, 1);
  assert.match(out.by.sample_steps.reason, /見本の step 定義のファイルが、実行設定の step 定義の置き場に無い: features\/step_definitions\/foundation-sample\.steps\.ts \(置き場のひな形は features\/step_definitions\/<slug>\.steps\.ts/);
  assert.match(out.by.sample_steps.reason, /別の場所に見本の step 定義らしいファイルがある: features\/step_definitions\/foundation-sample\.steps\.mjs/);
  assert.match(out.by.sample_steps.reason, /決定の記録の testing\.scenarios\.steps を直す \(戻し先は決定\)/);
  assert.deepEqual(out.by.sample_steps.details.candidates, ['features/step_definitions/foundation-sample.steps.mjs']);
  // 実行設定が置き場を決めていれば、そのひな形で見る (拡張子や道具の名前は決め打ちしない)
  fs.appendFileSync(path.join(r.root, '.distillery/config.yaml'), 'testing:\n  scenarios:\n    steps: features/step_definitions/<slug>.steps.mjs\n');
  const fixed = r.run(['--only', 'sample_steps']);
  assert.equal(fixed.by.sample_steps.status, 'pass', JSON.stringify(fixed.by.sample_steps));
  assert.equal(fixed.by.sample_steps.details.expected, 'features/step_definitions/foundation-sample.steps.mjs');
  // ほかの言語の step 定義の置き場でも同じ
  const py = makeRepo({ sampleSteps: 'tests/bdd/steps/foundation-sample_steps.py' });
  fs.appendFileSync(path.join(py.root, '.distillery/config.yaml'), 'testing:\n  scenarios:\n    steps: tests/bdd/steps/<slug>_steps.py\n');
  assert.equal(py.run(['--only', 'sample_steps']).by.sample_steps.status, 'pass');
});

test('見本の step 定義: 受入の step 定義の置き場を別にした構成では、そちらにも見本が無ければ落とす', () => {
  const r = makeRepo();
  fs.appendFileSync(path.join(r.root, '.distillery/config.yaml'), 'testing:\n  scenarios:\n    acceptance_steps: features/atdd/steps/<slug>.steps.ts\n');
  const out = r.run(['--only', 'sample_steps']);
  assert.equal(out.code, 1);
  assert.match(out.by.sample_steps.reason, /見本の受入の step 定義のファイルが、実行設定の受入の step 定義の置き場に無い: features\/atdd\/steps\/foundation-sample\.steps\.ts/);
  assert.match(out.by.sample_steps.reason, /testing\.scenarios\.acceptance_steps を直す \(戻し先は決定\)/);
  fs.mkdirSync(path.join(r.root, 'features/atdd/steps'), { recursive: true });
  fs.writeFileSync(path.join(r.root, 'features/atdd/steps/foundation-sample.steps.ts'), '// 見本の受入の step 定義\n');
  spawnSync('git', ['add', '-A'], { cwd: r.root });
  const fixed = r.run(['--only', 'sample_steps']);
  assert.equal(fixed.by.sample_steps.status, 'pass', JSON.stringify(fixed.by.sample_steps));
  assert.deepEqual([fixed.by.sample_steps.details.expected_acceptance, fixed.by.sample_steps.details.acceptance_exists], ['features/atdd/steps/foundation-sample.steps.ts', true]);
});

test('見本の step 定義: ゲートを回したら、シナリオの道具がそのファイルを読んだことを、レポートの step の定義の場所で確かめる。場所を持たないレポートでは、ファイルがあることだけで通す', () => {
  const withLocations = (root, file) => {
    const doc = [{ name: '基盤の見本', elements: [1, 2].map((i) => ({ name: `見本 ${i}`, steps: [{ name: '空の DB を用意する', match: { location: `${file}:${i + 3}` }, result: { status: 'passed' } }] })) }];
    put(root, 'uc-bdd.json', JSON.stringify(doc));
  };
  const r = makeRepo();
  // 場所を持たないレポート (代役の既定): 確かめられない
  const plain = r.run(['--only', 'gates,sample_steps']);
  assert.equal(plain.by.sample_steps.status, 'pass', JSON.stringify(plain.by));
  assert.equal(plain.by.sample_steps.details.loaded, null);
  assert.match(plain.by.sample_steps.details.note, /確かめられない形/);
  // 見本の step が、置き場のファイルの定義で動いた (相対パスでも絶対パスでも)
  for (const file of ['features/step_definitions/foundation-sample.steps.ts', path.join(r.root, 'features/step_definitions/foundation-sample.steps.ts')]) {
    withLocations(r.root, file);
    const out = r.run(['--only', 'gates,sample_steps']);
    assert.equal(out.by.sample_steps.status, 'pass', JSON.stringify(out.by.sample_steps));
    assert.deepEqual([out.by.sample_steps.details.loaded, out.by.sample_steps.details.step_files], [true, ['features/step_definitions/foundation-sample.steps.ts']]);
  }
  // 置き場にファイルはあるが、道具は別のファイルの定義で動いた (置き場のファイルを読んでいない)
  put(r.root, 'features/support/steps.mjs', '// 実際に読まれている step 定義\n');
  withLocations(r.root, 'features/support/steps.mjs');
  const out = r.run(['--only', 'gates,sample_steps']);
  assert.equal(out.code, 1);
  assert.equal(out.by.gates.status, 'pass');
  assert.match(out.by.sample_steps.reason, /シナリオの道具が、見本の step 定義のファイル \(features\/step_definitions\/foundation-sample\.steps\.ts\) を読んでいない。見本のシナリオの step は、別のファイルの定義で動いた: features\/support\/steps\.mjs/);
  assert.equal(out.by.sample_steps.details.loaded, false);
});

test('見本の step 定義: 受入の置き場を別にした構成では、受入のシナリオのレポートの定義の場所でも、そのファイルが読まれたことを確かめる', () => {
  const STEPS = 'features/step_definitions/foundation-sample.steps.ts';
  const ACC = 'features/atdd/steps/foundation-sample.steps.ts';
  const report = (file) => JSON.stringify([{ name: '基盤の見本', elements: [{ name: '見本', steps: [{ name: '空の DB を用意する', match: { location: `${file}:3` }, result: { status: 'passed' } }] }] }]);
  const r = makeRepo();
  fs.appendFileSync(path.join(r.root, '.distillery/config.yaml'), 'testing:\n  scenarios:\n    acceptance_steps: features/atdd/steps/<slug>.steps.ts\n');
  put(r.root, ACC, '// 見本の受入の step 定義\n');
  put(r.root, 'uc-bdd.json', report(STEPS));
  // 受入のレポートが場所を持たない: 確かめられない
  const plain = r.run(['--only', 'gates,sample_steps']);
  assert.equal(plain.by.sample_steps.status, 'pass', JSON.stringify(plain.by));
  assert.equal(plain.by.sample_steps.details.unverified, true);
  assert.match(plain.by.sample_steps.details.note, /受入の step 定義は、ファイルがあることだけを確かめた/);
  // 受入の見本は、通常の置き場の定義だけで動いた (受入の置き場のファイルを、道具が読んでいない)
  put(r.root, 'acceptance.json', report(STEPS));
  const out = r.run(['--only', 'gates,sample_steps']);
  assert.equal(out.code, 1, JSON.stringify(out.by.sample_steps));
  assert.match(out.by.sample_steps.reason, /見本の受入の step 定義のファイル \(features\/atdd\/steps\/foundation-sample\.steps\.ts\) を読んでいない/);
  assert.equal(out.by.sample_steps.details.acceptance_loaded, false);
  // 機能のレポートが場所を持たない形でも、受入のレポートで読んでいないと分かれば落とす (別々に判定する)
  put(r.root, 'uc-bdd.json', scenarios(2));
  const mixed = r.run(['--only', 'gates,sample_steps']);
  assert.equal(mixed.code, 1, JSON.stringify(mixed.by.sample_steps));
  assert.equal(mixed.by.sample_steps.details.acceptance_loaded, false);
  // 画面を通す受入を回さない構成では、前の実行の古いレポート (画面を通す受入) を根拠にしない
  put(r.root, '.distillery/runs/foundation-sample/reports/acceptance-browser.json', report(ACC));
  const stale = r.run(['--only', 'gates,sample_steps']);
  assert.equal(stale.code, 1, JSON.stringify(stale.by.sample_steps));
  assert.equal(stale.by.sample_steps.details.acceptance_loaded, false);
  put(r.root, 'uc-bdd.json', report(STEPS));
  // 受入の置き場の定義で動いた
  put(r.root, 'acceptance.json', report(ACC));
  const ok = r.run(['--only', 'gates,sample_steps']);
  assert.equal(ok.by.sample_steps.status, 'pass', JSON.stringify(ok.by.sample_steps));
  assert.equal(ok.by.sample_steps.details.acceptance_loaded, true);
});
