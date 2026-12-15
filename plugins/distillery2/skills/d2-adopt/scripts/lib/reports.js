'use strict';

const path = require('node:path');
const { demand, disk, relative } = require('./io');
const { summarize } = require('../../../d2-common/scripts/lib/testReport');

// TAP の宣言は節ごとの結果行を数える。共通の読み取りが集計する葉の件数とは単位が異なる。
function completeTap(text, suite) {
  const fail = () => new Error('TAP の宣言と結果の行が一致しないか、途中で切れています: ' + suite);
  const levels = [{ indent: 0, results: 0 }];
  const subtests = new Set();
  let diagnostic = null;
  for (const line of text.split(/\r?\n/)) {
    const indent = /^ */.exec(line)[0].length;
    const content = line.trim();
    if (diagnostic !== null) {
      if (indent === diagnostic && content === '...') diagnostic = null;
      continue;
    }
    if (content === '---') { diagnostic = indent; continue; }
    if (/^Bail out!/i.test(content)) throw fail();
    if (/^# Subtest:/.test(content)) {
      if (subtests.has(indent)) throw fail();
      subtests.add(indent);
      continue;
    }
    const plan = /^1\.\.(\d+)(?:\s*#.*)?$/.exec(content);
    const result = /^(?:not )?ok(?:\s+(\d+)(?=\s|$))?(?:\s|$)/.exec(content);
    if (!plan && !result) continue;
    if (indent < levels.at(-1).indent) {
      const child = levels.pop();
      if (child.plan !== child.results || !result || levels.at(-1).indent !== indent) throw fail();
    }
    if (indent > levels.at(-1).indent) levels.push({ indent, results: 0 });
    const current = levels.at(-1);
    if (plan) {
      if (current.plan !== undefined) throw fail();
      current.plan = Number(plan[1]);
    } else {
      current.results++;
      if (result[1] && Number(result[1]) !== current.results) throw fail();
      subtests.delete(indent);
    }
  }
  const root = levels[0];
  if (diagnostic !== null || subtests.size || levels.length !== 1 || !root.results || root.plan !== root.results) throw fail();
}

function completeJunit(text, suite) {
  const fail = () => new Error('JUnit の宣言と結果の件数が一致しないか、途中で切れています: ' + suite);
  const groups = [];
  const source = text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  for (const [, closing, tag, attrs] of source.matchAll(/<(\/?)(testsuites|testsuite|testcase)\b([^<>]*?)>/g)) {
    const parent = groups.at(-1);
    if (closing) {
      if (parent?.tag !== tag) throw fail();
      groups.pop();
      if (parent.count !== undefined && parent.count !== parent.results) throw fail();
      if (groups.length && tag !== 'testcase') groups.at(-1).results += parent.results;
    } else {
      if (tag === 'testcase' && parent) parent.results++;
      const count = /(?:^|\s)tests=(?:"(\d+)"|'(\d+)')/.exec(attrs);
      const group = { tag, count: count ? Number(count[1] ?? count[2]) : undefined, results: 0 };
      if (attrs.endsWith('/')) {
        if (group.count) throw fail();
      } else groups.push(group);
    }
  }
  if (groups.length) throw fail();
}

function capture(root, manifestFile) {
  const tree = disk(root);
  const manifest = JSON.parse(tree.read(manifestFile));
  demand(Array.isArray(manifest) && manifest.length, 'レポート一覧を 1 件以上指定してください');
  const seen = new Set();
  const suites = manifest.map(({ suite, file, format }) => {
    demand(typeof suite === 'string' && suite && !seen.has(suite), `レポートの識別名が空か重複しています: ${suite}`);
    seen.add(suite);
    const text = tree.read(path.posix.join(path.posix.dirname(manifestFile), relative(file))).toString('utf8');
    const report = summarize(text, format);
    demand(report?.total > 0 && report.tests.length === report.total && report.tests.every(({ name }) => typeof name === 'string' && name),
      `名前付きのテスト結果をすべて読めません: ${suite}`);
    demand(report.tests.filter((test) => test.status === 'failed').length === report.failed
      && report.tests.filter((test) => test.status === 'skipped').length === report.skipped,
    `件数と個別のテスト結果が一致しません: ${suite}`);
    if (report.format === 'tap') completeTap(text, suite);
    if (report.format === 'junit-xml') completeJunit(text, suite);
    return { suite, tests: report.tests };
  });
  return { version: 1, suites, total: suites.reduce((sum, suite) => sum + suite.tests.length, 0) };
}

function compare(root, beforeFile, manifestFile) {
  const before = JSON.parse(disk(root).read(beforeFile));
  demand(before.version === 1 && Array.isArray(before.suites) && before.suites.length, '前の結果は capture の JSON を指定してください');
  demand(before.suites.every(({ suite, tests }) => typeof suite === 'string' && suite && Array.isArray(tests) && tests.length)
    && new Set(before.suites.map(({ suite }) => suite)).size === before.suites.length
    && before.total === before.suites.reduce((sum, { tests }) => sum + tests.length, 0),
  '前の結果の件数または識別名が不正です');
  const after = capture(root, manifestFile);
  const errors = [];
  const index = new Map(after.suites.map(({ suite, tests }) => [suite, tests]));
  for (const { suite, tests } of before.suites) {
    if (!index.has(suite)) { errors.push(`後のレポートにありません: ${suite}`); continue; }
    const remaining = new Map();
    for (const test of index.get(suite)) {
      const key = JSON.stringify([test.name, test.status]);
      remaining.set(key, (remaining.get(key) || 0) + 1);
    }
    for (const test of tests) {
      demand(typeof test.name === 'string' && ['passed', 'failed', 'skipped'].includes(test.status), `前の記録のテスト結果が不正です: ${suite}`);
      const key = JSON.stringify([test.name, test.status]);
      const count = remaining.get(key) || 0;
      if (!count) errors.push(`${suite} / ${test.name} の結果が変わったか消えました (前: ${test.status})`);
      else remaining.set(key, count - 1);
    }
  }
  return { ok: !errors.length, errors, before: before.total, after: after.total };
}

module.exports = { capture, compare };
