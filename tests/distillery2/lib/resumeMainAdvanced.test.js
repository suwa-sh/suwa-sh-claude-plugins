'use strict';
// 0.5.0: 写し直しの「main が進んだ」ことを理由にした入口 (resumeAfterUpstream.js run --reason main-advanced)。
// PR で取り込む前に、ほかの取り込みで main が進んだ機能を、新しい main の上に載せ直す。止めた課題が無くても回せる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const SCRIPT = path.join(PLUGIN, 'd2-common/scripts/resumeAfterUpstream.js');
const R = require(SCRIPT);
const NA = require(path.join(PLUGIN, 'd2-common/scripts/nextAction'));
const DLV = require(path.join(PLUGIN, 'd2-common/scripts/lib/delivery'));
const rs = require(path.join(PLUGIN, 'd2-common/scripts/lib/runState'));

const SLUG = 'book-room';
const TABLE = []; // 作り直す生成物は無い (写し直しの段だけを確かめる)

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }
const lines = (n, tag = '') => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag}`).join('\n') + '\n';

/**
 * main: 基になる commit → feature/<slug> を doneUntil の段まで進める (delivered なら、機能をまとめた commit の上に完了の記録の commit を足した、PR を開いた後の形)
 * → main を 1 commit 進める (ほかの取り込み。mainEdit で衝突を作る)
 */
function makeRepo({ doneUntil = 'deliver', mainEdit = (root) => w(root, 'apps/backend/src/other.ts', 'other\n'), advance = true, blocked = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-rebase-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  w(root, '.distillery/config.yaml', 'tiers:\n  - id: backend\n    dir: apps/backend\n');
  w(root, 'docs/requirements/use-cases.yaml', `use_cases:\n  - slug: ${SLUG}\n    status: planned\n`);
  w(root, 'docs/adr/0001-x.md', '# x\n');
  w(root, 'apps/backend/src/a.ts', lines(10));
  const base = commitAll(root, 'base');
  g(root, 'switch', '-q', '-c', `feature/${SLUG}`);
  const run = rs.openRun(root, SLUG);
  rs.appendEvent(run, 'branch_started', { base_branch: 'main', base_head: base, feature_branch: `feature/${SLUG}` });
  const until = doneUntil === 'deliver' ? rs.STAGES.length - 1 : rs.STAGES.indexOf(doneUntil);
  for (const s of rs.STAGES.slice(0, until)) rs.markDone(run, s);
  w(root, 'apps/backend/src/a.ts', lines(10).replace('line 3', 'line 3 (feature)'));
  w(root, 'apps/backend/src/booking.ts', 'booking\n');
  if (blocked) rs.appendEvent(run, 'blocked_on_upstream', { issues: [{ id: 'i1', target: 'decide' }] });
  const squash = commitAll(root, doneUntil === 'deliver' ? 'feat: 予約する' : `impl(${SLUG}): tier`);
  let delivered = null;
  if (doneUntil === 'deliver') {
    rs.markDone(run, 'deliver', { squash, base_head: base });
    delivered = commitAll(root, `impl(${SLUG}): delivered`);
  }
  g(root, 'switch', '-q', 'main');
  let main = base;
  if (advance) { mainEdit(root); main = commitAll(root, 'feat: ほかの機能'); }
  return { root, base, run, squash, delivered, main };
}
const eventsOf = (root) => rs.readEvents(rs.runDirOf(root, SLUG));

test('main が進んだ機能 (PR を開いた後): 新しい main の上に載せ直し、完了の記録を退避して main マージからやり直す', () => {
  const r = makeRepo();
  const out = R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE, coAuthor: 'Tester <t@example.com>' });
  assert.deepEqual({ reason: out.reason, from_stage: out.from_stage, conflicts: out.conflicts, base_head: out.base_head, from_head: out.from_head, resumes: out.resumes, counted: out.counted }, { reason: 'main_advanced', from_stage: 'deliver', conflicts: [], base_head: r.main, from_head: r.delivered, resumes: 0, counted: false });
  assert.equal(g(r.root, 'rev-parse', '--abbrev-ref', 'HEAD'), `feature/${SLUG}`);
  // 履歴: 新しい main の上に merge でない commit だけが載り、件名はすべて impl(<slug>): (件名の検査と、1 commit にまとめ直す操作がそのまま通る)
  const log = g(r.root, 'log', '--format=%P%x09%s', `${r.main}..feature/${SLUG}`).split('\n');
  assert.equal(log.length, 2);
  for (const l of log) { assert.equal(l.split('\t')[0].split(' ').length, 1, l); assert.match(l.split('\t')[1], new RegExp(`^impl\\(${SLUG}\\): `)); }
  // 中身: 機能の変更と main の変更の両方がある
  assert.match(fs.readFileSync(path.join(r.root, 'apps/backend/src/a.ts'), 'utf8'), /line 3 \(feature\)/);
  assert.equal(fs.readFileSync(path.join(r.root, 'apps/backend/src/other.ts'), 'utf8'), 'other\n');
  // 状態: 完了の記録だけが退避され (載せ直すと commit の ID が変わるので作り直す)、ほかの段は済んだまま。分岐元は新しい main
  const st = rs.status(r.run);
  assert.deepEqual({ next: st.next_stage, base: st.base_head, review: st.stages.review, asbuilt: st.stages.asbuilt, paused: st.paused }, { next: 'deliver', base: r.main, review: 'done', asbuilt: 'done', paused: false });
  assert.ok(!fs.existsSync(path.join(r.run, 'stages/deliver.done.yaml')));
  const ev = eventsOf(r.root).filter((e) => e.type === 'resumed_after_upstream').pop();
  assert.deepEqual({ reason: ev.reason, issues: ev.issues, from_stage: ev.from_stage }, { reason: 'main_advanced', issues: [], from_stage: 'deliver' });
  assert.match(eventsOf(r.root).filter((e) => e.type === 'stage_invalidated').pop().reason, /main が進んだので載せ直した/);
  assert.equal(g(r.root, 'rev-parse', out.paused_ref), r.delivered, '載せ直す前の作業ブランチは控えに残る');
  assert.equal(g(r.root, 'status', '--porcelain'), '');
});

test('PR の控えがあっても、載せ直した後 (完了の記録が無い) は機能の続きを返す。完了の記録を作り直すと取り込み待ちに戻る', () => {
  const r = makeRepo();
  DLV.writeRecord(r.root, { branch: `feature/${SLUG}`, kind: 'feature', slug: SLUG, number: 7, head: r.delivered, opened_at: '2026-11-17T00:00:00Z' });
  assert.equal(NA.decide(r.root).action, 'pr', '載せ直す前は取り込み待ち');
  R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual(NA.decide(r.root), { action: 'continue-feature', slug: SLUG });
  rs.markDone(r.run, 'deliver', { squash: g(r.root, 'rev-parse', 'HEAD'), base_head: r.main });
  commitAll(r.root, `impl(${SLUG}): delivered`);
  assert.deepEqual(NA.decide(r.root), { action: 'pr', step: 'check', prs: [{ branch: `feature/${SLUG}`, number: 7, kind: 'feature', slug: SLUG }] });
});

test('まだ途中の機能 (1 commit にまとめる前に main が進んだ): 続きの段は、終わっていない最初の段', () => {
  const r = makeRepo({ doneUntil: 'verify' });
  const out = R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ reason: out.reason, from_stage: out.from_stage }, { reason: 'main_advanced', from_stage: 'verify' });
  assert.equal(rs.status(r.run).stages.integrate, 'done');
});

test('main の変更と衝突したら、main の側を採って差分を残し、そのファイルを書く段からやり直す', () => {
  const r = makeRepo({ mainEdit: (root) => w(root, 'apps/backend/src/a.ts', lines(10).replace('line 3', 'line 3 (main)')) });
  const out = R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ from_stage: out.from_stage, conflicts: out.conflicts }, { from_stage: 'tier', conflicts: ['apps/backend/src/a.ts'] });
  assert.match(fs.readFileSync(path.join(r.root, 'apps/backend/src/a.ts'), 'utf8'), /line 3 \(main\)/);
  assert.equal(out.diffs.length, 1);
  assert.match(fs.readFileSync(path.join(r.root, out.diffs[0]), 'utf8'), /\+line 3 \(feature\)/);
  const st = rs.status(r.run);
  assert.deepEqual({ next: st.next_stage, scaffold: st.stages.scaffold }, { next: 'tier', scaffold: 'done' });
});

test('入口の前提: main が進んでいなければ回さない。上流で止めた機能は --reason を付けても回さない。止めていない機能は --reason が無ければ回さない', () => {
  const same = makeRepo({ advance: false });
  assert.throws(() => R.resume(same.root, SLUG, { reason: 'main-advanced', table: TABLE }), /main は feature\/book-room の分岐元 .* から進んでいない/);
  const blocked = makeRepo({ doneUntil: 'tier', blocked: true });
  assert.throws(() => R.resume(blocked.root, SLUG, { reason: 'main-advanced', table: TABLE }), /上流で止まっている/);
  const plain = makeRepo();
  assert.throws(() => R.resume(plain.root, SLUG, { table: TABLE }), /上流で止まっていない/);
  assert.equal(g(plain.root, 'rev-parse', `feature/${SLUG}`), plain.delivered, '何も変えない');
  const cli = spawnSync(process.execPath, [SCRIPT, 'run', plain.root, SLUG, '--reason', 'whatever'], { encoding: 'utf8' });
  assert.equal(cli.status, 2);
  assert.match(JSON.parse(cli.stdout).error, /--reason は main-advanced だけ/);
});

test('途中で止まった載せ直しは、--reason を付けずに回しても同じ理由で続きから終わる (自動選択の finish-resume)', () => {
  const r = makeRepo();
  // PR の控えがあり、付け替えた直後の先頭には完了の記録がまだ残っている。それでも PR の続きではなく、途中の載せ直しを先に終える
  DLV.writeRecord(r.root, { branch: `feature/${SLUG}`, kind: 'feature', slug: SLUG, number: 7, head: r.delivered, opened_at: '2026-11-17T00:00:00Z' });
  assert.throws(() => R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE, stopAfter: 5 }), /\(テスト\) 5 の後で止めた/);
  assert.ok(g(r.root, 'cat-file', '-e', `feature/${SLUG}:.distillery/runs/${SLUG}/stages/deliver.done.yaml`) === '');
  assert.deepEqual(NA.decide(r.root), { action: 'finish-resume', slug: SLUG });
  const cli = spawnSync(process.execPath, [SCRIPT, 'run', r.root, SLUG], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout);
  const out = JSON.parse(cli.stdout);
  assert.deepEqual({ reason: out.reason, from_stage: out.from_stage, base_head: out.base_head }, { reason: 'main_advanced', from_stage: 'deliver', base_head: r.main });
  assert.ok(!fs.existsSync(R.journalPath(r.root, SLUG)));
});

test('衝突のある載せ直しは写し直しの回数に数える (3 回まで。超えたら exit 3 で人に返す。衝突も同じファイルの変更も無い載せ直しは数えない: resumeUnrelatedMain.test.js)', () => {
  const r = makeRepo({ mainEdit: (root) => w(root, 'apps/backend/src/a.ts', lines(10).replace('line 3', 'line 3 (main)')) });
  g(r.root, 'switch', '-q', `feature/${SLUG}`);
  for (let i = 0; i < 3; i++) rs.appendEvent(r.run, 'resumed_after_upstream', { reason: 'main_advanced', base_head: r.base, from_head: r.base, from_stage: 'deliver' });
  commitAll(r.root, `impl(${SLUG}): resume records`);
  g(r.root, 'switch', '-q', 'main');
  const cli = spawnSync(process.execPath, [SCRIPT, 'run', r.root, SLUG, '--reason', 'main-advanced'], { encoding: 'utf8' });
  assert.equal(cli.status, 3);
  assert.equal(JSON.parse(cli.stdout).limit_reached, true);
});
