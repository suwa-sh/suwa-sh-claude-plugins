'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { demand } = require('./io');
const { summarize } = require('../../../d2-common/scripts/lib/testReport');

function capture(manifestFile) {
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  demand(Array.isArray(manifest) && manifest.length, 'レポート一覧を 1 件以上指定してください');
  const seen = new Set();
  const suites = manifest.map(({ suite, file, format }) => {
    demand(typeof suite === 'string' && suite && !seen.has(suite), `レポートの識別名が空か重複しています: ${suite}`);
    seen.add(suite);
    const text = fs.readFileSync(path.resolve(path.dirname(manifestFile), file), 'utf8');
    const report = summarize(text, format);
    demand(report?.tests.length === report?.total && report?.tests.every(({ name }) => typeof name === 'string' && name),
      `名前付きのテスト結果をすべて読めません: ${suite}`);
    demand(report.tests.filter((test) => test.status === 'failed').length === report.failed
      && report.tests.filter((test) => test.status === 'skipped').length === report.skipped,
    `件数と個別のテスト結果が一致しません: ${suite}`);
    return { suite, tests: report.tests };
  });
  return { version: 1, suites, total: suites.reduce((sum, suite) => sum + suite.tests.length, 0) };
}

function compare(beforeFile, manifestFile) {
  const before = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
  demand(before.version === 1 && Array.isArray(before.suites) && before.suites.length, '前の結果は capture の JSON を指定してください');
  const after = capture(manifestFile);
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
