'use strict';
// 決定の直しの結果ファイルの形と、機能へ運ぶ課題の記録の形 (実地確認 T1 の問題 8・15)。
// 担当と進行役が、スクリプトの中を読まずに済むように、形を手引きに書き、スクリプトが同じ形を確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const ADR_DIFF = path.join(SKILLS, 'd2-decide/scripts/checkAdrDiff.js');
const RUN_STATE = path.join(SKILLS, 'd2-common/scripts/lib/runState.js');
const rs = require(RUN_STATE);
const read = (rel) => fs.readFileSync(path.join(SKILLS, rel), 'utf8');

function checkResult(result, handoff = { upstream_issues: [] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-result-shape-'));
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(result));
  fs.writeFileSync(path.join(root, 'handoff.json'), JSON.stringify(handoff));
  const r = spawnSync(process.execPath, [ADR_DIFF, '--result', 'result.json', '--handoff', 'handoff.json', '--cwd', root], { encoding: 'utf8' });
  return { code: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop()) };
}

test('結果ファイルの形: 手引きに書いた欄がそろっていれば通る (applied と blocked)', () => {
  assert.deepEqual(checkResult({ status: 'applied', targets: ['docs/adr/0016-x.md'], reason: '既定値の照合を外した', foundation_work: [] }), { code: 0, json: { ok: true, errors: [] } });
  assert.equal(checkResult({ status: 'applied', targets: ['docs/nfr/nfr-grade.yaml'], reason: 'r', foundation_work: [{ what: '版を固定する', issue: 'pin' }] }, { upstream_issues: [{ id: 'pin', target_step: 'foundation', blocking: true }] }).code, 0);
  assert.equal(checkResult({ status: 'blocked', reason: 'スクリプトの直しが要る', reason_kind: 'plugin' }).code, 0);
  assert.equal(checkResult({ status: 'blocked', reason: 'ティア構成が変わる', reason_kind: 'scope' }).code, 0);
});

test('決定の差分: 止める基盤への課題を foundation_work から外すと落ちる', () => {
  const result = { status: 'applied', targets: ['docs/adr/0016-x.md'], reason: '版を固定する', foundation_work: [] };
  const note = { id: 'later', target_step: 'foundation', blocking: false, assumption: '現在の版を使う' };
  const required = { id: 'pin', target_step: 'foundation', blocking: true, blocking_reason: '決定と設定が食い違う' };
  const handoff = { upstream_issues: [note, required] };
  const bad = checkResult(result, handoff);
  assert.equal(bad.code, 1);
  assert.match(bad.json.errors.join('\n'), /foundation_work に止める基盤への課題 pin が無い/);
  assert.equal(checkResult({ ...result, foundation_work: [{ what: '版を固定する', issue: 'pin' }] }, handoff).code, 0);
  assert.equal(checkResult(result, { upstream_issues: [note] }).code, 0);
});

test('結果ファイルの形: 欄が欠ける・値が違う結果は、理由を付けて exit 1', () => {
  const cases = [
    [{ targets: ['a'], reason: 'r', foundation_work: [] }, /status は applied か blocked/],
    [{ status: 'done', targets: ['a'], reason: 'r', foundation_work: [] }, /status は applied か blocked: "done"/],
    [{ status: 'applied', targets: ['a'], foundation_work: [] }, /reason \(1 行の文\) が無い/],
    [{ status: 'applied', reason: 'r', foundation_work: [] }, /targets は、足した・書き足した決定の記録/],
    [{ status: 'applied', targets: [], reason: 'r', foundation_work: [] }, /targets は/],
    [{ status: 'applied', targets: 'docs/adr/0016-x.md', reason: 'r', foundation_work: [] }, /targets は/],
    [{ status: 'applied', targets: ['a'], reason: 'r' }, /foundation_work が無い/],
    [{ status: 'blocked', reason: 'r' }, /reason_kind は plugin か scope \(blocked のとき必須\)/],
    [{ status: 'blocked', reason: 'r', reason_kind: 'other' }, /reason_kind は plugin か scope/],
    [{ status: 'blocked', reason_kind: 'scope' }, /reason \(1 行の文\) が無い/],
    [[], /JSON のオブジェクト 1 つ/],
  ];
  for (const [result, re] of cases) {
    const r = checkResult(result);
    assert.equal(r.code, 1, JSON.stringify(result));
    assert.match(r.json.errors.join('\n'), re, JSON.stringify(result));
  }
});

test('checkAdrDiff.js --help: 使い方を出して exit 0 (担当が、使い方を知るためにスクリプトを読まなくて済む)', () => {
  const r = spawnSync(process.execPath, [ADR_DIFF, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /node checkAdrDiff\.js <adr-dir> --base <直しを始める前の commit>/);
  assert.match(r.stdout, /node checkAdrDiff\.js --result <決定の直しの結果ファイル> --handoff <その担当の引き継ぎファイル>/);
  assert.match(r.stdout, /"status": "applied" \| "blocked"/);
  // 引数の誤りでも、使い方を出す
  const bad = spawnSync(process.execPath, [ADR_DIFF, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Usage:/);
});

test('手引きとスクリプトの一致: 担当の手引きに、結果ファイルの欄・確かめるコマンド・終了コードがある', () => {
  const doc = read('d2-decide/references/feedback.md');
  for (const field of ['status', 'reason', 'targets', 'foundation_work', 'reason_kind']) assert.match(doc, new RegExp(`\\| \`${field}\` \\|`), field);
  assert.match(doc, /`node <skills>\/d2-decide\/scripts\/checkAdrDiff\.js docs\/adr --base <派遣文の「直しを始める前の commit」>`/);
  assert.match(doc, /`node <skills>\/d2-decide\/scripts\/checkAdrDiff\.js --result <結果ファイル> --handoff <自分の引き継ぎファイル>`/);
  assert.match(doc, /スクリプトの中を読まない/);
  // 進行役の派遣文が、担当に基準の commit を渡す
  assert.match(read('d2-run/references/subagent-template.md'), /`直しを始める前の commit: <この差分の branch を切ったときの main の commit>`/);
  assert.match(read('d2-run/references/routing.md'), /派遣文には `直しを始める前の commit: <1 で branch を切ったときの main の commit>` を添える/);
  // 作りかけの UC への波及 (戻し先が契約など) の扱いが、担当の手引きと進行役の手順の両方にある
  assert.match(doc, /\| 作りかけの UC \(この課題で上流に止めている機能\) \| 課題ファイルの front matter の `from_uc` \|/);
  assert.match(read('d2-run/references/routing.md'), /担当が引き継ぎファイルで返した機能の中への課題 \(戻し先が scenario \/ contract \/ implementation で、`uc` を持つ。[^\n]*人に聞かずに `<H> file-drafts <引き継ぎファイル> --root \. --chain-from <直している課題ファイル>` で課題ファイルにする/);
});

// ---- 機能へ運ぶ課題の記録 (carried_issues) ----

function runDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-carried-'));
  return rs.openRun(root, 'record-stock-in');
}
const event = (run, data) => spawnSync(process.execPath, [RUN_STATE, 'event', run, 'carried_issues', JSON.stringify(data)], { encoding: 'utf8' });

test('carried_issues: scan の carried の items の形 ({issue, target_step, resume_from}) を受け付ける。実装の記録が読む形と同じ', () => {
  const run = runDir();
  const items = [{ issue: '20261119_040855_decide_x_usage-when-contract', target_step: 'contract', resume_from: null }, { issue: '20261119_041437_refute_y', target_step: 'implementation', resume_from: 'tier' }];
  const r = event(run, { issues: items });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const ev = rs.readEvents(run).find((e) => e.type === 'carried_issues');
  assert.deepEqual(ev.issues, items);
  // 実装の記録 (extractAsBuilt.js) は issues[].issue を読む
  assert.match(read('d2-asbuilt/scripts/extractAsBuilt.js'), /e\.type === 'carried_issues'\) for \(const i of e\.issues \|\| \[\]\) if \(i && i\.issue\)/);
});

test('carried_issues: 課題の名前だけの配列・パス・知らない戻し先は、形の説明を付けて拒む (記録しない)', () => {
  const cases = [
    [{ issues: ['20261119_040855_decide_x'] }, /issues\[0\] がオブジェクトでない \(課題の名前だけの配列は読めない\)/],
    [{ issues: [] }, /issues が配列でないか空/],
    [{}, /issues が配列でないか空/],
    [{ issues: [{ id: 'x', target: 'contract' }] }, /issues\[0\]\.issue は課題ファイルの名前/],
    [{ issues: [{ issue: 'docs/feedback/x.md', target_step: 'contract' }] }, /issues\[0\]\.issue は課題ファイルの名前 \(パスと \.md を付けない\)/],
    [{ issues: [{ issue: 'x', target_step: 'decide' }] }, /issues\[0\]\.target_step は scenario \/ contract \/ implementation/],
  ];
  for (const [data, re] of cases) {
    const run = runDir();
    const r = event(run, data);
    assert.notEqual(r.status, 0, JSON.stringify(data));
    assert.match(r.stdout + r.stderr, re, JSON.stringify(data));
    assert.match(r.stdout + r.stderr, /scan の carried の、その UC の items をそのまま渡す/);
    assert.ok(!rs.readEvents(run).some((e) => e.type === 'carried_issues'));
  }
});

test('carried_issues: 手順書に、記録の形とコマンドがある (進行役がスクリプトを読んで合わせなくて済む)', () => {
  const routing = read('d2-run/references/routing.md');
  assert.match(routing, /`items` は `\[\{issue, target_step, resume_from\}\]`/);
  assert.match(routing, /`<RS> event <run> carried_issues --data-file <json>` で記録する/);
  assert.match(read('d2-run/references/run-state.md'), /\| carried_issues \| [^|]*`\{issues: \[\{issue, target_step, resume_from\}\]\}`/);
});
