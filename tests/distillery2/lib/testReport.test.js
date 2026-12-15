'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const { summarize, summarizeJson, summarizeScenarioReport, toVitestJson, reportExt } = require(path.join(SCRIPTS, 'lib/testReport'));
const { runGate, applyExpectRed } = require(path.join(SCRIPTS, 'runGates'));

const TAP = ['TAP version 13', '1..4', 'ok 1 parse a row', 'not ok 2 reject a bad header', '# (in test file test/domain/job_map.bats, line 12)', 'ok 3 skip on old bash # skip needs bash 5', 'not ok 4 later # TODO not yet', ''].join('\n');
const JUNIT = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<testsuites time="0.1"><testsuite name="job_map.bats" tests="3" failures="1" skipped="1">',
  '<testcase classname="job_map.bats" name="parse a row" time="0.01"/>',
  '<testcase classname="job_map.bats" name="reject &lt;bad&gt; header" time="0.02"><failure type="failure">expected 2</failure></testcase>',
  '<testcase classname="job_map.bats" name="skip on old bash"><skipped>needs bash 5</skipped></testcase>',
  '</testsuite></testsuites>',
].join('\n');
const VITEST = { numTotalTests: 2, numFailedTests: 1, numPendingTests: 0, testResults: [{ assertionResults: [{ status: 'passed', fullName: 'a works' }, { status: 'failed', ancestorTitles: ['b'], title: 'breaks' }] }] };
const CUCUMBER = [{ name: '予約', elements: [{ name: '通る', steps: [{ result: { status: 'passed' } }] }, { name: '落ちる', steps: [{ result: { status: 'failed' } }] }, { name: '未実装', steps: [{ result: { status: 'undefined' } }] }] }];

test('0.5.0 testReport: 4 つの形から、数と落ちたテストの名前を同じ要約で読む', () => {
  const tap = summarize(TAP, 'tap');
  assert.deepEqual([tap.total, tap.failed, tap.skipped], [4, 1, 2], 'SKIP と TODO は落ちた数に入れない');
  assert.deepEqual(tap.failedNames, ['reject a bad header']);
  const junit = summarize(JUNIT, 'junit-xml');
  assert.deepEqual([junit.total, junit.failed, junit.skipped], [3, 1, 1]);
  assert.deepEqual(junit.failedNames, ['job_map.bats > reject <bad> header']);
  const vitest = summarize(JSON.stringify(VITEST), 'vitest-json');
  assert.deepEqual([vitest.total, vitest.failed], [2, 1]);
  assert.deepEqual(vitest.failedNames, ['b > breaks']);
  const cucumber = summarize(JSON.stringify(CUCUMBER), 'cucumber-json');
  assert.deepEqual([cucumber.total, cucumber.failed, cucumber.skipped], [3, 1, 1]);
  assert.deepEqual(cucumber.failedNames, ['予約 > 落ちる']);
});

test('背景と実行結果が空のシナリオは、機能・受入用の成功数から除く', () => {
  const report = [{ elements: [
    { type: 'background', steps: [{ result: { status: 'passed' } }] },
    { type: 'scenario', steps: [] },
  ] }];
  assert.deepEqual(summarizeScenarioReport(JSON.stringify(report)), { total: 1, passed: 0 });
  assert.deepEqual(summarizeScenarioReport(JSON.stringify(CUCUMBER)), { total: 3, passed: 1 });
  assert.deepEqual(summarizeScenarioReport(TAP, 'tap'), { total: 4, passed: 1 });
  assert.deepEqual(summarizeJson(report).tests.map(t => t.status), ['passed', 'passed']);
});

test('0.5.0 testReport: 形の指定が無ければ中身から見分ける。読めない中身は null', () => {
  assert.equal(summarize(TAP).format, 'tap');
  assert.equal(summarize(JUNIT).format, 'junit-xml');
  assert.equal(summarize(JSON.stringify(VITEST)).format, 'vitest-json');
  assert.equal(summarize(JSON.stringify(CUCUMBER)).format, 'cucumber-json');
  assert.equal(summarize('bash: bats: command not found\n'), null);
  assert.equal(summarize('{"hello": 1}'), null);
  assert.equal(summarize(TAP, 'junit-xml'), null, '指定した形で読めなければ null');
  assert.equal(summarizeJson({ hello: 1 }), null);
  assert.equal(reportExt('tap'), 'tap');
  assert.equal(reportExt('junit-xml'), 'xml');
  assert.equal(reportExt('vitest-json'), 'json');
});

test('0.5.0 testReport: vitest の JSON の最小の形に直すと、同じ数と名前で読み直せる', () => {
  const back = summarizeJson(toVitestJson(summarize(TAP, 'tap')));
  assert.deepEqual([back.total, back.failed, back.skipped], [4, 1, 2]);
  assert.deepEqual(back.failedNames, ['reject a bad header']);
  assert.equal(toVitestJson(summarize(TAP, 'tap')).d2_normalized_from, 'tap');
});

function tmpRun() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-report-'));
  const reportsDir = path.join(cwd, 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  return { cwd, reportsDir };
}

test('0.5.0 runGates: TAP のレポートを書くコマンドでも、落ちたテストの名前が付き、<名前>.json に直した形が置かれる', async () => {
  const { cwd, reportsDir } = tmpRun();
  fs.writeFileSync(path.join(cwd, 'out.tap'), TAP);
  const config = { tiers: [{ id: 'facade', dir: 'facade', commands: { unit: 'cp out.tap {report}; exit 1' }, reports: { unit: 'tap' } }], commands: {} };
  const r = await runGate('unit', config, { cwd, slug: 'x', reportsDir, tiers: null });
  const job = r.jobs[0];
  assert.equal(job.status, 'fail');
  assert.deepEqual(job.failed_tests, ['reject a bad header']);
  assert.ok(fs.existsSync(path.join(reportsDir, 'unit.facade.tap')), '元のレポートを残す');
  const normalized = JSON.parse(fs.readFileSync(path.join(reportsDir, 'unit.facade.json'), 'utf8'));
  assert.equal(normalized.numFailedTests, 1);
  assert.equal(normalized.numTotalTests, 4);
});

test('0.5.0 runGates: 必須の契約テストが 0 件で exit 0 を返しても通さない (単体テストの 0 件は今までどおり)', async () => {
  const { cwd, reportsDir } = tmpRun();
  const empty = 'TAP version 13\n1..0\n';
  fs.writeFileSync(path.join(cwd, 'empty.tap'), empty);
  const config = { tiers: [{ id: 'ops', dir: 'ops', provides: ['management-db'], commands: { contract: 'cp empty.tap {report}', unit: 'cp empty.tap {report}' }, reports: { contract: 'tap', unit: 'tap' } }], contracts: [{ id: 'management-db', provider: 'ops' }], commands: {} };
  const c = await runGate('contract', config, { cwd, slug: 'x', reportsDir, tiers: null });
  assert.equal(c.jobs[0].status, 'fail');
  assert.match(c.jobs[0].note, /ran 0 tests/);
  const u = await runGate('unit', config, { cwd, slug: 'x', reportsDir, tiers: null });
  assert.equal(u.jobs[0].status, 'pass');
});

test('0.5.0 runGates: --expect-red は TAP と JUnit のレポートでも「テストが落ちた」ことを確かめられる。読めないレポートは red と認めない', async () => {
  for (const [format, body, ext] of [['tap', TAP, 'tap'], ['junit-xml', JUNIT, 'xml']]) {
    const { cwd, reportsDir } = tmpRun();
    fs.writeFileSync(path.join(cwd, `out.${ext}`), body);
    const config = { tiers: [{ id: 'facade', dir: 'facade', commands: { unit: `cp out.${ext} {report}; exit 1` }, reports: { unit: format } }], commands: {} };
    const r = await runGate('unit', config, { cwd, slug: 'x', reportsDir, tiers: null });
    applyExpectRed(r);
    assert.equal(r.status, 'pass', `${format}: ${r.note}`);
    assert.match(r.note, /1 failing test/);
  }
  const { cwd, reportsDir } = tmpRun();
  const config = { tiers: [{ id: 'facade', dir: 'facade', commands: { unit: 'echo "bats: command not found" >{report}; exit 127' }, reports: { unit: 'tap' } }], commands: {} };
  const r = await runGate('unit', config, { cwd, slug: 'x', reportsDir, tiers: null });
  applyExpectRed(r);
  assert.equal(r.status, 'fail');
  assert.match(r.note, /no report written/);
});

// ---- 0.5.0: TAP の入れ子 (まとまりの中のテスト) ----

// node:test (Node 22) の --test-reporter=tap の出力の形。診断の YAML には "ok" で始まる行も混ぜてある
const NESTED_TAP = [
  'TAP version 13',
  '# Subtest: stock_movements',
  '    # Subtest: stock_movements: 列 quantity は integer',
  '    ok 1 - stock_movements: 列 quantity は integer',
  '      ---',
  '      duration_ms: 0.5',
  '      ok: true',
  '      ...',
  '    # Subtest: stock_movements: 主キー',
  '    not ok 2 - stock_movements: 主キー # TODO',
  '      ---',
  "      error: 'not ok 9 - これは診断の中の文で、結果の行ではない'",
  '      ...',
  '    # Subtest: stock_movements: 既定値',
  '    ok 3 - stock_movements: 既定値 # SKIP あとで',
  '    1..3',
  'ok 1 - stock_movements',
  '  ---',
  '  type: suite',
  '  ...',
  '# Subtest: stock-receive',
  '    # Subtest: 例 ok',
  '    not ok 1 - 例 ok # TODO',
  '    # Subtest: 例 入力の誤り',
  '    ok 2 - 例 入力の誤り # TODO',
  '    1..2',
  'ok 2 - stock-receive # TODO 実装の後で外す',
  '# Subtest: orders',
  '    # Subtest: orders: 落ちる',
  '    not ok 1 - orders: 落ちる',
  '    # Subtest: 深いまとまり',
  '        # Subtest: orders: 深い所で通る',
  '        ok 1 - orders: 深い所で通る',
  '        1..1',
  '    ok 2 - 深いまとまり',
  '    1..2',
  'not ok 3 - orders',
  '# Subtest: まとまりの前処理が落ちた',
  '    # Subtest: 中は通った',
  '    ok 1 - 中は通った',
  '    1..1',
  'not ok 4 - まとまりの前処理が落ちた',
  '# Subtest: まとまりの外の 1 件',
  'ok 5 - まとまりの外の 1 件',
  '1..5',
  '',
].join('\n');

test('0.5.0 testReport: TAP の入れ子のテストを葉まで拾い、名前を外側から > でつなぐ (まとまりの名前にだけ要素の ID があっても照合できる)', () => {
  const s = summarize(NESTED_TAP, 'tap');
  assert.deepEqual(s.tests, [
    { name: 'stock_movements > stock_movements: 列 quantity は integer', status: 'passed' },
    { name: 'stock_movements > stock_movements: 主キー', status: 'skipped' },
    { name: 'stock_movements > stock_movements: 既定値', status: 'skipped' },
    { name: 'stock-receive > 例 ok', status: 'skipped' },
    { name: 'stock-receive > 例 入力の誤り', status: 'skipped' },
    { name: 'orders > orders: 落ちる', status: 'failed' },
    { name: 'orders > 深いまとまり > orders: 深い所で通る', status: 'passed' },
    { name: 'まとまりの前処理が落ちた > 中は通った', status: 'passed' },
    { name: 'まとまりの前処理が落ちた', status: 'failed' },
    { name: 'まとまりの外の 1 件', status: 'passed' },
  ]);
  assert.deepEqual({ total: s.total, failed: s.failed, skipped: s.skipped }, { total: 10, failed: 2, skipped: 4 });
  assert.deepEqual(s.failedNames, ['orders > orders: 落ちる', 'まとまりの前処理が落ちた'], '中に落ちたテストが無いのに落ちたまとまりは、まとまりを落ちたテストに数える');
});

test('0.5.0 testReport: 外側のまとまりの保留は中のテストに及ぶ。中のテストにだけ保留が付いているとき、外側を「通った」テストに数えない', () => {
  // 外側に # TODO: 中の 2 件 (片方は ok) はどちらも保留
  const outer = summarize(['# Subtest: stock-receive', '    ok 1 - 例 1', '    not ok 2 - 例 2', '    1..2', 'ok 1 - stock-receive # TODO', '1..1', ''].join('\n'), 'tap');
  assert.deepEqual(outer.tests.map((t) => t.status), ['skipped', 'skipped']);
  assert.equal(outer.failed, 0);
  // 中にだけ # TODO: 外側の行は ok だが、通ったテストは 0 件 (0.4.0 までは外側の 1 件を「通った」と数えていた)
  const inner = summarize(['# Subtest: stock-receive', '    not ok 1 - 例 1 # TODO', '    ok 2 - 例 2 # SKIP', '    1..2', 'ok 1 - stock-receive', '1..1', ''].join('\n'), 'tap');
  assert.deepEqual(inner.tests, [{ name: 'stock-receive > 例 1', status: 'skipped' }, { name: 'stock-receive > 例 2', status: 'skipped' }]);
  assert.equal(inner.tests.filter((t) => t.status === 'passed').length, 0);
  // 入れ子の無い TAP (bats) は今までどおり
  const flat = summarize('1..3\nok 1 a\nnot ok 2 b\nok 3 c # skip later\n', 'tap');
  assert.deepEqual(flat.tests, [{ name: 'a', status: 'passed' }, { name: 'b', status: 'failed' }, { name: 'c', status: 'skipped' }]);
  // vitest の JSON の形に直しても、入れ子の名前と保留が残る
  const back = summarizeJson(toVitestJson(summarize(NESTED_TAP, 'tap')));
  assert.deepEqual(back.tests.find((t) => t.name === 'stock-receive > 例 ok'), { name: 'stock-receive > 例 ok', status: 'skipped' });
  assert.equal(back.failed, 2);
});
