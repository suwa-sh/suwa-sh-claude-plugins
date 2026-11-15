'use strict';
/**
 * testReport.js — テストのレポートを、形を問わず同じ要約にする (0.5.0)
 *
 * 形 (機械チェックの ADR の {cmd, report} か、言語の組の道具が決める。設定の tiers[].reports / reports):
 *   vitest-json   vitest / jest の JSON (numTotalTests, testResults[].assertionResults[])
 *   cucumber-json cucumber の JSON (feature の配列。elements[].steps[].result.status)
 *   junit-xml     JUnit の XML (<testcase> と、その中の <failure> / <error> / <skipped>)
 *   tap           TAP (行頭の "ok" / "not ok"。"# SKIP" と "# TODO" は落ちた数に入れない)
 * 形の指定が無ければ中身から見分ける (0.4.0 までの設定は vitest と cucumber の JSON だけなので、指定が無くても読める)。
 *
 * 要約: { format, total, failed, skipped, failedNames[], tests[{name, status}] }。status は passed / failed / skipped。
 * 読めなければ null (呼び出し側は「レポートが読めない」として扱う)。
 * toVitestJson は要約を vitest の JSON の最小の形にする。runGates は JSON でない形のレポートをこの形に直して
 * `<名前>.json` に置くので、後ろの読み手 (実装の記録の抽出など) は形を気にしなくてよい。
 * 形を足すときは PARSERS に 1 つ足す。
 */

const REPORT_EXT = { 'vitest-json': 'json', 'cucumber-json': 'json', 'junit-xml': 'xml', tap: 'tap' };

function safeJson(text) { try { return JSON.parse(text); } catch { return null; } }

function fromVitest(rep) {
  if (!rep || typeof rep !== 'object' || Array.isArray(rep)) return null;
  if (typeof rep.numFailedTests !== 'number' && !Array.isArray(rep.testResults)) return null;
  const failedNames = [];
  const tests = [];
  let counted = 0, failedCount = 0, skipped = 0;
  for (const f of rep.testResults || []) for (const a of f.assertionResults || []) {
    counted++;
    const name = a.fullName || [...(a.ancestorTitles || []), a.title].filter(Boolean).join(' > ');
    if (a.status === 'failed') { failedCount++; failedNames.push(name); tests.push({ name, status: 'failed' }); }
    else if (a.status === 'skipped' || a.status === 'pending' || a.status === 'todo') { skipped++; tests.push({ name, status: 'skipped' }); }
    else tests.push({ name, status: 'passed' });
  }
  return {
    tests,
    format: 'vitest-json',
    total: typeof rep.numTotalTests === 'number' ? rep.numTotalTests : counted,
    failed: typeof rep.numFailedTests === 'number' ? rep.numFailedTests : failedCount,
    skipped: typeof rep.numPendingTests === 'number' ? rep.numPendingTests + (rep.numTodoTests || 0) : skipped,
    failedNames: failedNames.filter(Boolean),
  };
}

function fromCucumber(rep) {
  if (!Array.isArray(rep)) return null;
  const failedNames = [];
  const tests = [];
  let total = 0, skipped = 0;
  for (const f of rep) for (const el of (f && f.elements) || []) {
    total++;
    const name = `${f.name || '(feature)'} > ${el.name || '(scenario)'}`;
    const statuses = (el.steps || []).map((s) => s.result && s.result.status);
    if (statuses.includes('failed')) { failedNames.push(name); tests.push({ name, status: 'failed' }); }
    else if (statuses.some((s) => s === 'pending' || s === 'undefined' || s === 'skipped')) { skipped++; tests.push({ name, status: 'skipped' }); }
    else tests.push({ name, status: 'passed' });
  }
  return { format: 'cucumber-json', total, failed: failedNames.length, skipped, failedNames, tests };
}

const unescapeXml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const attr = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag); return m ? unescapeXml(m[1]) : null; };

function fromJunit(text) {
  if (!/<testsuites?\b/.test(text) && !/<testcase\b/.test(text)) return null;
  const failedNames = [];
  const tests = [];
  let total = 0, skipped = 0;
  // <testcase ... /> か <testcase ...> ... </testcase>
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(text))) {
    total++;
    const body = m[3] || '';
    const name = [attr(m[1], 'classname'), attr(m[1], 'name')].filter(Boolean).join(' > ') || '(testcase)';
    if (/<(failure|error)\b/.test(body)) { failedNames.push(name); tests.push({ name, status: 'failed' }); }
    else if (/<skipped\b/.test(body)) { skipped++; tests.push({ name, status: 'skipped' }); }
    else tests.push({ name, status: 'passed' });
  }
  return { format: 'junit-xml', total, failed: failedNames.length, skipped, failedNames, tests };
}

function fromTap(text) {
  const lines = String(text).split(/\r?\n/);
  if (!lines.some((l) => /^(ok|not ok)\b/.test(l) || /^1\.\.\d+/.test(l) || /^TAP version/.test(l))) return null;
  const failedNames = [];
  const tests = [];
  let total = 0, skipped = 0;
  for (const l of lines) {
    const m = /^(ok|not ok)\b\s*(\d+)?\s*-?\s*(.*)$/.exec(l); // 入れ子 (字下げした行) は数えない
    if (!m) continue;
    total++;
    const directive = /#\s*(skip|todo)\b/i.exec(m[3]);
    const name = m[3].replace(/\s+#\s*(skip|todo)\b.*$/i, '').trim() || `(test ${m[2] || total})`;
    if (directive) { skipped++; tests.push({ name, status: 'skipped' }); }
    else if (m[1] === 'not ok') { failedNames.push(name); tests.push({ name, status: 'failed' }); }
    else tests.push({ name, status: 'passed' });
  }
  return { format: 'tap', total, failed: failedNames.length, skipped, failedNames, tests };
}

const PARSERS = {
  'vitest-json': (text) => fromVitest(safeJson(text)),
  'cucumber-json': (text) => fromCucumber(safeJson(text)),
  'junit-xml': fromJunit,
  tap: fromTap,
};

/** レポートの本文を要約する。format が無ければ中身から見分ける */
function summarize(text, format = null) {
  if (typeof text !== 'string') return null;
  if (format) {
    const p = PARSERS[format];
    return p ? p(text) : null;
  }
  const t = text.trimStart();
  if (t.startsWith('{') || t.startsWith('[')) return PARSERS['vitest-json'](text) || PARSERS['cucumber-json'](text);
  if (t.startsWith('<')) return PARSERS['junit-xml'](text);
  return PARSERS.tap(text);
}

/** 解析済みの JSON (vitest / cucumber) を要約する (0.4.0 までの呼び出し方) */
function summarizeJson(rep) { return fromVitest(rep) || fromCucumber(rep); }

/** 要約を vitest の JSON の最小の形にする (numTotalTests / numFailedTests / numPassedTests / numPendingTests / testResults[].assertionResults[]) */
function toVitestJson(summary) {
  return {
    d2_normalized_from: summary.format,
    numTotalTests: summary.total,
    numFailedTests: summary.failed,
    numPendingTests: summary.skipped,
    numPassedTests: Math.max(0, summary.total - summary.failed - summary.skipped),
    success: summary.failed === 0,
    testResults: [{ assertionResults: (summary.tests || []).map((t) => ({ status: t.status === 'skipped' ? 'pending' : t.status, title: t.name, fullName: t.name, ancestorTitles: [] })) }],
  };
}

/** レポートのファイルの拡張子 */
function reportExt(format) { return REPORT_EXT[format] || 'json'; }

/** JSON でそのまま後ろの読み手が読める形か (vitest / cucumber) */
const isNativeJson = (format) => !format || format === 'vitest-json' || format === 'cucumber-json';

module.exports = { summarize, summarizeJson, toVitestJson, reportExt, isNativeJson, REPORT_EXT, PARSERS };
