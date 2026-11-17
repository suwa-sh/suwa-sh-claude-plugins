'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const D = require(path.join(SCRIPTS, 'decisionLog'));

function handoff(dir) {
  const f = path.join(dir, 'foundation-1.json');
  fs.writeFileSync(f, JSON.stringify({
    schema_version: 'distillery2.handoff/v1', step: 'foundation', upstream_issues: [],
    asks: [
      { id: 'audit-store', kind: 'choice', question: '監査ログの保存先', options: [{ label: 'DB の表', impact: 'a' }, { label: 'ファイル', impact: 'b' }], recommended: 'DB の表' },
      { id: 'headcount', kind: 'unknown_fact', question: '社員数', options: [{ label: '100 人以下', impact: 'a' }, { label: '1000 人以上', impact: 'b' }], recommended: '100 人以下' },
    ],
  }));
  return f;
}

test('add --handoff: 問い・選択肢・推奨を写して記録し、事実の問いを推奨で決めたら仮置きにする', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const f = handoff(root);
  D.add({ root, handoff: f, ask: 'audit-store', answer: 'DB の表', by: 'recommended' });
  D.add({ root, handoff: f, ask: 'headcount', answer: '100 人以下', by: 'recommended' });
  const lines = fs.readFileSync(path.join(root, '.distillery', 'decisions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].id, 'handoff:foundation:audit-store');
  assert.deepEqual(lines[0].options, ['DB の表', 'ファイル']);
  assert.equal(lines[0].provisional, false);
  assert.equal(lines[1].provisional, true, 'unknown_fact を推奨で決めたら仮置き');
});

test('add: 答えが選択肢に無い・推奨と違うのに recommended と書く・page の形が違うを拒む', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const f = handoff(root);
  assert.throws(() => D.add({ root, handoff: f, ask: 'audit-store', answer: 'クラウド', by: 'human' }), /選択肢に無い/);
  assert.throws(() => D.add({ root, handoff: f, ask: 'audit-store', answer: 'ファイル', by: 'recommended' }), /推奨と違う/);
  assert.throws(() => D.add({ root, page: 'requirements-approve', question: 'q', answer: '承認', by: 'human' }), /page:<step>:<question>/);
  assert.throws(() => D.add({ root, page: 'page:requirements:approve', question: 'q', answer: '承認', by: 'guess' }), /--by/);
});

test('add --page --run と list: 確認ページの問いを機能の記録に残し、上流と run の記録を時刻順にまとめる', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const run = path.join(root, '.distillery', 'runs', 'submit-expense');
  fs.mkdirSync(run, { recursive: true });
  D.add({ root, page: 'page:requirements:approve', question: 'この要求で進めてよいか', answer: '承認', by: 'recommended' });
  D.add({ run, page: 'page:review:approve', question: 'この実装で進めてよいか', answer: '進める', by: 'human' });
  const archived = path.join(root, '.distillery', 'archive', 'runs', 'submit-expense', '20261103T000000Z');
  fs.mkdirSync(archived, { recursive: true });
  fs.writeFileSync(path.join(archived, 'decisions.jsonl'), `${JSON.stringify({ at: '2000-01-01T00:00:00Z', id: 'page:scenario:approve', question: '古い', answer: '承認', by: 'human' })}\n`);
  const all = D.list({ root });
  assert.equal(all.length, 3);
  assert.equal(all[0].question, '古い', '時刻順');
  assert.deepEqual(all.map((e) => e.where), ['.distillery/archive/runs/submit-expense/20261103T000000Z', 'upstream', '.distillery/runs/submit-expense']);
  assert.equal(D.list({ root, since: '2001-01-01T00:00:00Z' }).length, 2);
  const md = D.toMarkdown(all);
  assert.match(md, /\| この要求で進めてよいか \| 承認 \| 推奨 \|/);
  assert.match(md, /\| この実装で進めてよいか \| 進める \| 人 \|/);
});

test('CLI: list --format md と、引数の誤りは exit 2', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  execFileSync(process.execPath, [path.join(SCRIPTS, 'decisionLog.js'), 'add', '--root', root, '--page', 'page:decide:approve', '--question', 'この決定で進めてよいか', '--answer', '承認', '--by', 'recommended', '--provisional'], { encoding: 'utf8' });
  const md = execFileSync(process.execPath, [path.join(SCRIPTS, 'decisionLog.js'), 'list', '--root', root, '--format', 'md'], { encoding: 'utf8' });
  assert.match(md, /推奨 \(仮置き\)/);
  let code = 0;
  try { execFileSync(process.execPath, [path.join(SCRIPTS, 'decisionLog.js'), 'add', '--root', root], { encoding: 'utf8' }); } catch (e) { code = e.status; }
  assert.equal(code, 2);
});

test('add --handoff <findings>: 検証役の findings の問いも記録できる (3 ラウンド目)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const run = path.join(root, '.distillery', 'runs', 'submit-expense');
  fs.mkdirSync(run, { recursive: true });
  const f = path.join(root, 'findings.frontend.json');
  fs.writeFileSync(f, JSON.stringify({ findings: [], upstream_issues: [], asks: [{ id: 'tz', kind: 'unknown_fact', question: '時刻の基準', options: [{ label: 'JST', impact: 'a' }, { label: 'UTC', impact: 'b' }], recommended: 'JST', reason: '利用者は国内' }] }));
  D.add({ run, handoff: f, ask: 'tz', answer: 'JST', by: 'recommended' });
  const e = JSON.parse(fs.readFileSync(path.join(run, 'decisions.jsonl'), 'utf8').trim());
  assert.equal(e.id, 'handoff:verify:tz');
  assert.equal(e.provisional, true);
});

// ---- 答え待ちの確認ページの控え ----

function cli(...args) {
  try { return { code: 0, json: JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'decisionLog.js'), ...args], { encoding: 'utf8' })) }; }
  catch (e) { return { code: e.status, json: JSON.parse(String(e.stdout || '{}').trim() || '{}') }; }
}

test('page-open: 確認ページは .distillery/logs/reviews/ の下だけ。ほかの場所・無いファイル・問いなしを拒む', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  fs.mkdirSync(path.join(root, 'tmp/reviews'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tmp/reviews/decide.html'), '<html></html>');
  const bad = cli('page-open', '--root', root, '--stage', 'decide', '--file', path.join(root, 'tmp/reviews/decide.html'), '--ask', 'page:decide:approve');
  assert.equal(bad.code, 1);
  assert.match(bad.json.error, /確認ページは \.distillery\/logs\/reviews\/ の下に置く/);
  const page = path.join(root, '.distillery/logs/reviews/decide-20261118T000000Z.html');
  assert.equal(cli('page-open', '--root', root, '--stage', 'decide', '--file', page, '--ask', 'page:decide:approve').code, 1, '無いファイル');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, '<html></html>');
  assert.equal(cli('page-open', '--root', root, '--stage', 'decide', '--file', page).code, 2, '問いなし');
  assert.equal(cli('page-open', '--root', root, '--file', page, '--ask', 'page:decide:approve').code, 2, '段なし');
  assert.deepEqual(cli('page-status', '--root', root).json, { pending: null });
});

test('page-open → page-close: 控えた問いすべてに、控えた後の答えが記録されるまで閉じない。前の答えは数えない', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const page = path.join(root, '.distillery/logs/reviews/decide-20261118T000000Z.html');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, '<html></html>');
  // 控える前に記録された答えは、この確認ページの答えではない
  const log = path.join(root, '.distillery/decisions.jsonl');
  fs.writeFileSync(log, `${JSON.stringify({ at: '2020-01-01T00:00:00Z', id: 'page:decide:approve', answer: '承認', by: 'human' })}\n`);
  const open = cli('page-open', '--root', root, '--stage', 'decide', '--file', page, '--ask', 'page:decide:approve', '--ask', 'handoff:decide:retention');
  assert.equal(open.code, 0, JSON.stringify(open.json));
  assert.equal(open.json.opened.file, '.distillery/logs/reviews/decide-20261118T000000Z.html');
  assert.deepEqual(open.json.opened.asks, ['page:decide:approve', 'handoff:decide:retention']);
  assert.deepEqual(open.json.opened.log_lines, { '.distillery/decisions.jsonl': 1 }, '開いた時点の記録の行数を控える');
  const st = cli('page-status', '--root', root);
  assert.deepEqual(st.json.missing, ['page:decide:approve', 'handoff:decide:retention']);
  assert.equal(cli('page-close', '--root', root).code, 1);
  D.add({ root, page: 'page:decide:approve', question: 'この決定で進めてよいか', answer: '承認', by: 'human' });
  const half = cli('page-close', '--root', root);
  assert.equal(half.code, 1);
  assert.match(half.json.error, /答えが記録されていない問いがある[^\n]*handoff:decide:retention/);
  assert.ok(fs.existsSync(path.join(root, '.distillery/logs/reviews/pending.json')), '足りなければ控えを残す');
  fs.appendFileSync(log, `${JSON.stringify({ at: new Date(Date.now() + 1000).toISOString().replace(/\.\d+Z$/, 'Z'), id: 'handoff:decide:retention', answer: '1 年', by: 'human' })}\n`);
  const done = cli('page-close', '--root', root);
  assert.equal(done.code, 0, JSON.stringify(done.json));
  assert.equal(done.json.closed, 'decide');
  assert.deepEqual(done.json.answers.map((a) => a.answer), ['承認', '1 年']);
  assert.ok(!fs.existsSync(path.join(root, '.distillery/logs/reviews/pending.json')));
  assert.deepEqual(cli('page-close', '--root', root).json, { closed: null }, '控えが無ければ何もしない');
});

test('page-open --run: 機能の中の確認ページは、その run の記録の答えも数える', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const run = path.join(root, '.distillery/runs/book-room');
  fs.mkdirSync(run, { recursive: true });
  const page = path.join(root, '.distillery/logs/reviews/book-room-review-20261118T000000Z.html');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, '<html></html>');
  const open = D.pageOpen({ root, run, stage: 'review', file: page, asks: ['page:review:approve'] });
  assert.equal(open.opened.run, '.distillery/runs/book-room');
  assert.deepEqual(D.pageStatus({ root }).missing, ['page:review:approve']);
  D.add({ run, page: 'page:review:approve', question: 'この実装で進めてよいか', answer: '進める', by: 'human' });
  assert.equal(D.pageClose({ root }).closed, 'review');
  // 開き直し: 前の控えが残っていたら、置き換えたことを返す
  D.pageOpen({ root, stage: 'scenario', file: page, asks: ['page:scenario:approve'] });
  assert.equal(D.pageOpen({ root, stage: 'review', file: page, asks: ['page:review:approve'] }).replaced.stage, 'scenario');
});

test('page-open を同じ秒に開き直しても、開き直す前の答えで閉じない (時刻でなく、開いた時点の記録の位置で数える)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-dlog-'));
  const run = path.join(root, '.distillery/runs/book-room');
  fs.mkdirSync(run, { recursive: true });
  const page = path.join(root, '.distillery/logs/reviews/review-1.html');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, '<html></html>');
  const ask = 'page:review:approve';
  const open1 = D.pageOpen({ root, run, stage: 'review', file: page, asks: [ask] });
  assert.deepEqual(open1.opened.log_lines, { '.distillery/decisions.jsonl': 0, '.distillery/runs/book-room/decisions.jsonl': 0 });
  // 1 回目のページへの答え。開き直した後の控えと同じ秒 (どちらも秒の単位) になるように、時刻は控えから写す
  const sameSecond = (file, at) => fs.appendFileSync(file, `${JSON.stringify({ at, id: ask, answer: '承認', by: 'human' })}\n`);
  // 中身を直して、同じ問いの ID で開き直す
  const page2 = path.join(root, '.distillery/logs/reviews/review-2.html');
  fs.writeFileSync(page2, '<html>v2</html>');
  const future = new Date(Date.now() + 5000).toISOString().replace(/\.\d+Z$/, 'Z');
  sameSecond(path.join(run, 'decisions.jsonl'), future);
  sameSecond(path.join(root, '.distillery/decisions.jsonl'), future);
  const open2 = D.pageOpen({ root, run, stage: 'review', file: page2, asks: [ask] });
  assert.deepEqual(open2.opened.log_lines, { '.distillery/decisions.jsonl': 1, '.distillery/runs/book-room/decisions.jsonl': 1 });
  assert.ok(future >= open2.opened.opened_at, '前の答えの時刻が、開き直した時刻以後 (時刻では区別できない状況)');
  assert.deepEqual(D.pageStatus({ root }).missing, [ask], '開き直す前の答えは数えない');
  assert.throws(() => D.pageClose({ root }), /答えが記録されていない問いがある/);
  D.add({ run, page: ask, question: 'この内容で進めてよいか', answer: '承認', by: 'human' });
  assert.equal(D.pageClose({ root }).closed, 'review');
});
