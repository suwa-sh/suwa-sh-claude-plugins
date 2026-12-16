'use strict';

const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { demand, disk, inside, lstat, relative, rootDir } = require('./io');
const { summarize } = require('../../../d2-common/scripts/lib/testReport');

const hasName = (value) => typeof value === 'string' && Boolean(value.trim());
const statuses = new Set(['passed', 'failed', 'skipped']);

// 節ごとの宣言を検査しながら、子を直後の親の結果行に結び付ける。
function tapTests(text, suite) {
  const fail = () => new Error('TAP の宣言と結果の行が一致しないか、途中で切れています: ' + suite);
  const levels = [{ indent: 0, results: [] }];
  const subtests = new Map();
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
      subtests.set(indent, content.slice('# Subtest:'.length).trim());
      continue;
    }
    const plan = /^1\.\.(\d+)(?:\s*#.*)?$/.exec(content);
    const result = /^(ok|not ok)(?:\s+(\d+)(?=\s|$))?(?:\s+(.*))?$/.exec(content);
    if (!plan && !result) continue;
    let children = null;
    if (indent < levels.at(-1).indent) {
      const child = levels.pop();
      if (child.plan !== child.results.length || !result || levels.at(-1).indent !== indent) throw fail();
      children = child.results;
    }
    if (indent > levels.at(-1).indent) levels.push({ indent, results: [] });
    const current = levels.at(-1);
    if (plan) {
      if (current.plan !== undefined) throw fail();
      current.plan = Number(plan[1]);
    } else {
      const description = (result[3] || '').replace(/^-\s+/, '');
      const directive = /(?:^|\s)#\s*(?:skip|todo)\b/i;
      const name = description.split(directive)[0].trim();
      demand(hasName(name), 'TAP のテスト名を読めません: ' + suite);
      if (result[2] && Number(result[2]) !== current.results.length + 1) throw fail();
      if (subtests.has(indent) && subtests.get(indent) !== name) throw fail();
      subtests.delete(indent);
      current.results.push({ name, children, held: directive.test(description), ok: result[1] === 'ok' });
    }
  }
  const root = levels[0];
  if (diagnostic !== null || subtests.size || levels.length !== 1 || !root.results.length || root.plan !== root.results.length) throw fail();
  const flatten = (nodes, prefix = [], inheritedHold = false) => nodes.flatMap(({ name, children, held, ok }) => {
    const path = [...prefix, name];
    const status = inheritedHold || held ? 'skipped' : ok ? 'passed' : 'failed';
    const test = { name: path.join(' > '), status, path };
    if (!children) return [test];
    return [{ ...test, kind: 'group' }, ...flatten(children, path, inheritedHold || held)];
  });
  return flatten(root.results);
}

function xmlAttributes(text) {
  const decode = (value) => value.replace(/&(#x[\da-fA-F]+|#\d+|lt|gt|amp|apos|quot);/g, (_, entity) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number(entity.slice(1)));
    return { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' }[entity];
  });
  return Object.fromEntries([...text.matchAll(/(?:^|\s)([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map(([, key, double, single]) => [key, decode(double ?? single)]));
}

function junitTests(text, suite) {
  const fail = () => new Error('JUnit の宣言と結果の件数が一致しないか、途中で切れています: ' + suite);
  const groups = [];
  const elements = [];
  const tests = [];
  const source = text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g, '');
  const tags = /<(\/?)([a-zA-Z_:][\w.:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
  let end = 0;
  for (const match of source.matchAll(tags)) {
    const [markup, closing, tag, attrs] = match;
    if (source.slice(end, match.index).includes('<')) throw fail();
    end = match.index + markup.length;
    const selfClosing = attrs.endsWith('/');
    const parentTag = elements.at(-1);
    if (closing) {
      if (attrs.trim() || elements.pop() !== tag) throw fail();
    } else if (!selfClosing) elements.push(tag);
    const parent = groups.at(-1);
    if (['failure', 'error', 'skipped'].includes(tag)) {
      if (!closing && parentTag === 'testcase' && parent?.test) {
        if (tag !== 'skipped') parent.test.status = 'failed';
        else if (parent.test.status === 'passed') parent.test.status = 'skipped';
      }
      continue;
    }
    if (!['testsuites', 'testsuite', 'testcase'].includes(tag)) continue;
    if (closing) {
      if (parent?.tag !== tag) throw fail();
      groups.pop();
      if (parent.count !== undefined && parent.count !== parent.results) throw fail();
      if (groups.length && !parent.test) groups.at(-1).results += parent.results;
      continue;
    }
    if (parent?.test) throw fail();
    const { tests: count, name, classname } = xmlAttributes(attrs);
    if (count !== undefined && !/^\d+$/.test(count)) throw fail();
    const group = { tag, name, count: count === undefined ? undefined : Number(count), results: 0 };
    if (tag === 'testcase') {
      demand(hasName(name), 'JUnit のテスト名を読めません: ' + suite);
      const suites = groups.filter((group) => group.tag === 'testsuite').map((group) => group.name ?? null);
      const testPath = [...suites, classname ?? null, name];
      group.test = { name: testPath.filter(Boolean).join(' > '), path: testPath, status: 'passed' };
      tests.push(group.test);
      if (parent) parent.results++;
    }
    if (selfClosing) {
      if (group.count) throw fail();
    } else groups.push(group);
  }
  if (groups.length || elements.length || source.slice(end).includes('<')) throw fail();
  return tests;
}

function cucumberTests(text, suite, root) {
  const features = JSON.parse(text);
  demand(Array.isArray(features), 'Cucumber の機能を読めません: ' + suite);
  return features.flatMap((feature) => {
    demand(Array.isArray(feature?.elements) && (!feature.elements.length || hasName(feature.name)),
      'Cucumber の機能名またはシナリオを読めません: ' + suite);
    const uri = hasName(feature.uri) ? reportPath(root, feature.uri) : null;
    return feature.elements.map((scenario) => {
      demand(hasName(scenario?.name), 'Cucumber のシナリオ名を読めません: ' + suite + ' / ' + feature.name);
      const name = feature.name + ' > ' + scenario.name;
      const results = Array.isArray(scenario.steps) ? Array.from(scenario.steps, (step) => step?.result?.status) : [];
      demand(results.length && results.every((status) =>
        ['passed', 'failed', 'ambiguous', 'skipped', 'pending', 'undefined'].includes(status)),
      'Cucumber の step の結果を確定できません: ' + suite + ' / ' + name);
      const status = results.some((value) => ['failed', 'ambiguous'].includes(value)) ? 'failed'
        : results.every((value) => value === 'passed') ? 'passed' : 'skipped';
      const steps = scenario.steps.map((step) => step.name ?? null);
      return { name, status, path: [uri, feature.name, scenario.name, steps] };
    });
  });
}

function reportPath(root, file) {
  let absolute = path.resolve(root, file.startsWith('file:') ? fileURLToPath(file) : file);
  if (!inside(root, absolute)) {
    let ancestor = absolute;
    while (!lstat(ancestor)) ancestor = path.dirname(ancestor);
    absolute = path.resolve(rootDir(ancestor), path.relative(ancestor, absolute));
  }
  return relative(path.relative(root, absolute));
}

function checkedTests(text, inputFormat, suite, root) {
  if (inputFormat === 'cucumber-json' || (!inputFormat && text.trimStart().startsWith('['))) {
    return { format: 'cucumber-json', tests: cucumberTests(text, suite, root) };
  }
  const report = summarize(text, inputFormat);
  demand(report, 'テストレポートを読めません: ' + suite);
  const { format } = report;
  if (format === 'tap') return { format, tests: tapTests(text, suite) };
  if (format === 'junit-xml') return { format, tests: junitTests(text, suite) };
  const files = JSON.parse(text).testResults;
  const reason = 'Vitest/Jest の結果またはテストのファイル名を読めません: ' + suite;
  demand(Array.isArray(files), reason);
  const identities = files.flatMap((file) => {
    demand(hasName(file?.name) && Array.isArray(file.assertionResults)
      && file.assertionResults.every((test) => ['passed', 'failed', 'skipped', 'pending', 'todo'].includes(test?.status)), reason);
    const filename = reportPath(root, file.name);
    return file.assertionResults.map(({ ancestorTitles, title }) => ({
      filename, hierarchy: Array.isArray(ancestorTitles) && ancestorTitles.every(hasName) && hasName(title)
        ? [...ancestorTitles, title] : null,
    }));
  });
  demand(report.tests.length === report.total && report.tests.filter((test) => test.status === 'failed').length === report.failed
    && report.tests.filter((test) => test.status === 'skipped').length === report.skipped,
  '件数と個別のテスト結果が一致しません: ' + suite);
  return { format, tests: report.tests.map((test, i) => ({
    ...test, path: [identities[i].filename, identities[i].hierarchy ?? [test.name]],
  })) };
}

function capture(root, manifestFile) {
  const tree = disk(root);
  const manifest = JSON.parse(tree.read(manifestFile));
  demand(Array.isArray(manifest) && manifest.length, 'レポート一覧を 1 件以上指定してください');
  const seen = new Set();
  const suites = manifest.map(({ suite, file, format }) => {
    demand(hasName(suite) && !seen.has(suite), 'レポートの識別名が空か重複しています: ' + suite);
    seen.add(suite);
    const text = tree.read(path.posix.join(path.posix.dirname(manifestFile), relative(file))).toString('utf8');
    const checked = checkedTests(text, format, suite, root);
    const { tests } = checked;
    demand(tests.length && tests.every(({ name }) => hasName(name)),
      '名前付きのテスト結果をすべて読めません: ' + suite);
    return { suite, ...checked };
  });
  return { version: 3, suites, total: suites.reduce((sum, suite) => sum + suite.tests.length, 0) };
}

function testsByIdentity(tests) {
  const groups = new Map();
  for (const test of tests) {
    const key = JSON.stringify([test.path ?? test.name, test.kind]);
    const matches = groups.get(key) ?? [];
    matches.push(test);
    groups.set(key, matches);
  }
  return groups;
}

function compare(root, beforeFile, manifestFile, retryFile) {
  const before = JSON.parse(disk(root).read(beforeFile));
  demand(before.version === 3 && Array.isArray(before.suites) && before.suites.length,
    '前の結果は現在の capture の JSON を指定してください');
  demand(before.suites.every(({ suite, tests }) => hasName(suite) && Array.isArray(tests) && tests.length)
    && new Set(before.suites.map(({ suite }) => suite)).size === before.suites.length
    && before.total === before.suites.reduce((sum, { tests }) => sum + tests.length, 0),
  '前の結果の件数または識別名が不正です');
  const after = capture(root, manifestFile);
  const retry = retryFile ? capture(root, retryFile) : null;
  const errors = [];
  const retryRequired = [];
  const flaky = [];
  const previouslyFailed = [];
  const added = [];
  const ambiguous = [];
  const beforeSuites = new Set(before.suites.map(({ suite }) => suite));
  const index = new Map(after.suites.map((report) => [report.suite, report]));
  const retryIndex = new Map(retry?.suites.map(({ suite, format, tests }) =>
    [suite, { format, tests: testsByIdentity(tests) }]));
  for (const { suite, tests } of after.suites) {
    if (!beforeSuites.has(suite)) added.push(...tests.map((test) => ({ suite, ...test })));
  }
  for (const { suite, tests, format } of before.suites) {
    if (!index.has(suite)) { errors.push(`${suite}: 後のレポートにありません`); continue; }
    const current = index.get(suite);
    if (current.format !== format) { errors.push(`${suite}: レポートの形式が変わりました`); continue; }
    for (const test of tests) {
      demand(hasName(test.name) && statuses.has(test.status), '前の記録のテスト結果が不正です: ' + suite);
    }
    const currentGroups = testsByIdentity(current.tests);
    const originalGroups = testsByIdentity(tests);
    const rerun = retryIndex.get(suite);
    for (const [key, originals] of originalGroups) {
      const matches = currentGroups.get(key) ?? [];
      const remaining = new Map();
      for (const { status } of matches) remaining.set(status, (remaining.get(status) ?? 0) + 1);
      if (matches.length > originals.length && remaining.size > 1) {
        const { name, path, kind } = originals[0];
        ambiguous.push({
          suite, name, path, kind, before: originals.length, after: Object.fromEntries(remaining),
        });
        errors.push(`${suite} / ${name}: 同名のテストが増え、旧版の結果を特定できません`);
        continue;
      }
      const changed = originals.filter(({ status }) => {
        const count = remaining.get(status) ?? 0;
        if (count) remaining.set(status, count - 1);
        return !count;
      });
      for (const { name, status, path, kind } of changed) {
        const details = { suite, name, path, kind };
        if (status === 'failed' && remaining.get('passed')) {
          remaining.set('passed', remaining.get('passed') - 1);
          previouslyFailed.push({ ...details, before: 'failed', after: 'passed' });
        } else if (status === 'passed' && remaining.get('failed') && originals.length === 1 && matches.length === 1) {
          remaining.set('failed', remaining.get('failed') - 1);
          if (!retryFile) {
            retryRequired.push({ ...details, before: 'passed', after: 'failed' });
          } else {
            const results = rerun?.tests.get(key);
            if (rerun?.format === format && results?.length === 1 && results[0].status === 'passed') {
              flaky.push({ ...details, before: 'passed', after: 'failed', retry: 'passed' });
            } else {
              errors.push(`${suite} / ${name} の再実行で成功を確認できません`);
            }
          }
        } else {
          errors.push(`${suite} / ${name} の結果が変わったか消えました (前: ${status})`);
        }
      }
      // 同名の結果は、変更の無かった行を先に対応づける。余りは追加分だけを数える。
      let extras = matches.length - originals.length;
      for (const test of matches) {
        const count = remaining.get(test.status) ?? 0;
        if (extras <= 0 || count === 0) continue;
        added.push({ suite, ...test });
        extras--;
        remaining.set(test.status, count - 1);
      }
    }
    for (const [key, matches] of currentGroups) {
      if (!originalGroups.has(key)) added.push(...matches.map((test) => ({ suite, ...test })));
    }
  }
  const list = (items) => ({ count: items.length, items });
  return {
    ok: !errors.length && !retryRequired.length, errors, before: before.total, after: after.total,
    retry_required: list(retryRequired), flaky: list(flaky), previously_failed: list(previouslyFailed), added: list(added),
    ambiguous: list(ambiguous),
  };
}

module.exports = { capture, compare };
