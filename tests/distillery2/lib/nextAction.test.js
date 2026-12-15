'use strict';
// 0.3.0: 起動時の自動選択 (nextAction.js) の 11 段の順と、名指しの拒否
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const NA = require(path.join(PLUGIN, 'd2-common/scripts/nextAction'));
const rs = require(path.join(PLUGIN, 'd2-common/scripts/lib/runState'));

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }

const UCS = (status = {}) => `use_cases:\n${['view-rooms', 'book-room', 'cancel-booking'].map((s) => `  - slug: ${s}\n    status: ${status[s] || 'planned'}\n`).join('')}`;

function repo({ initial = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-next-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  if (initial) {
    w(root, 'docs/requirements/use-cases.yaml', UCS());
    w(root, 'docs/adr/0001-x.md', '# x\n');
    w(root, '.distillery/config.yaml', 'tiers: []\n');
  }
  commitAll(root, 'base');
  return root;
}

/** feature/<slug> を切って run を開く。blocked があれば上流で止める (issues は課題の id) */
function feature(root, slug, { blocked = null, resumed = false } = {}) {
  const base = g(root, 'rev-parse', 'main');
  g(root, 'switch', '-q', '-c', `feature/${slug}`);
  const run = rs.openRun(root, slug);
  rs.appendEvent(run, 'branch_started', { base_head: base });
  if (blocked) rs.appendEvent(run, 'blocked_on_upstream', { issues: blocked.map((id) => ({ id, target: 'decide' })) });
  if (resumed) rs.appendEvent(run, 'resumed_after_upstream', { base_head: base, from_head: base });
  commitAll(root, `impl(${slug}): x`);
  g(root, 'switch', '-q', 'main');
}

function issue(root, id, fm = 'target_step: decide') { w(root, `docs/feedback/${id}.md`, `---\n${fm}\n---\n本文\n`); }

test('1 最初の段: 要求 → 決定 → 基盤', () => {
  const root = repo({ initial: false });
  assert.deepEqual(NA.decide(root), { action: 'requirements' });
  // 要求を書いたが commit の前 (確認ページで止まった後の起動): まだ要求。次の段へ進まない
  w(root, 'docs/requirements/use-cases.yaml', UCS());
  assert.deepEqual(NA.decide(root), { action: 'requirements', uncommitted: true });
  commitAll(root, 'req: initial requirements');
  assert.deepEqual(NA.decide(root), { action: 'decide' });
  // 決定を書いたが commit の前: まだ決定
  w(root, 'docs/adr/0001-x.md', '# x\n');
  assert.deepEqual(NA.decide(root), { action: 'decide', uncommitted: true });
  commitAll(root, 'decide: nfr and adr');
  assert.equal(NA.decide(root).action, 'foundation');
  // 基盤が config を書いたが commit の前に止まった: まだ基盤
  w(root, '.distillery/config.yaml', 'tiers: []\n');
  assert.equal(NA.decide(root).action, 'foundation', 'config が main に無ければ基盤の途中');
  commitAll(root, 'foundation');
  assert.notEqual(NA.decide(root).action, 'foundation');
});

test('1 最初の段: mid-harness の実物のひな形を展開したリポでも、決定の段を飛ばさない (docs/adr/README.md は決定の記録ではない)', () => {
  const root = repo({ initial: false });
  // 実物のひな形 (toolbox の mid-harness が展開する木) を写す。前提の確認もこの形を「そろっている」と見る
  const tree = path.resolve(__dirname, '../../../plugins/toolbox/skills/mid-harness/templates/tree');
  fs.cpSync(tree, root, { recursive: true });
  w(root, '.agents/harness.yaml', 'targets: [claude-code]\n');
  assert.equal(fs.existsSync(path.join(root, 'docs/adr/README.md')), true, 'ひな形が docs/adr/ を作る');
  commitAll(root, 'chore: mid-harness');
  const prereq = require(path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/prereq.js'));
  assert.deepEqual(prereq.check(root).harness, { applied: true, missing: [], untracked: [] });
  assert.deepEqual(NA.decide(root), { action: 'requirements' });
  w(root, 'docs/requirements/use-cases.yaml', UCS());
  commitAll(root, 'req: initial requirements');
  assert.deepEqual(NA.decide(root), { action: 'decide' }, '決定の記録 (NNNN-<slug>.md) が無ければ、決定の段');
  w(root, 'docs/adr/0001-x.md', '# x\n');
  assert.deepEqual(NA.decide(root), { action: 'decide', uncommitted: true });
  commitAll(root, 'decide: nfr and adr');
  assert.equal(NA.decide(root).action, 'foundation');
});

test('2 片付け: main の run に main マージの done がある feature と、main に入った upstream/*', () => {
  const root = repo();
  feature(root, 'book-room');
  w(root, '.distillery/runs/book-room/stages/deliver.done.yaml', 'stage: deliver\n');
  commitAll(root, 'delivered');
  g(root, 'branch', 'upstream/i1');
  const r = NA.decide(root);
  assert.equal(r.action, 'cleanup');
  assert.deepEqual(r.features, [{ slug: 'book-room', legacy: false }]);
  assert.deepEqual(r.upstream, ['upstream/i1']);
});

test('3 進行中の機能は、写し直し待ちより・上流の課題より先', () => {
  const root = repo();
  issue(root, 'd1');
  commitAll(root, 'issue');
  feature(root, 'view-rooms', { blocked: ['gone'] });
  feature(root, 'book-room');
  assert.deepEqual(NA.decide(root), { action: 'continue-feature', slug: 'book-room' });
});

test('3 写し直した後に再び止めた機能は止まっている (最後の止まりで判定する)', () => {
  const root = repo();
  const base = g(root, 'rev-parse', 'main');
  g(root, 'switch', '-q', '-c', 'feature/book-room');
  const run = rs.openRun(root, 'book-room');
  rs.appendEvent(run, 'branch_started', { base_head: base });
  rs.appendEvent(run, 'blocked_on_upstream', { issues: [{ id: 'a', target: 'decide' }] });
  rs.appendEvent(run, 'resumed_after_upstream', { base_head: base, from_head: base });
  rs.appendEvent(run, 'blocked_on_upstream', { issues: [{ id: 'b', target: 'decide' }] });
  commitAll(root, 'x');
  g(root, 'switch', '-q', 'main');
  issue(root, 'b');
  commitAll(root, 'issue b');
  const r = NA.decide(root);
  assert.equal(r.action, 'decide-diff');
  assert.deepEqual(r.notes.paused, [{ slug: 'book-room', waiting_on: ['b'] }]);
});

test('4 途中の写し直し (処理の記録) と、main に入っていない upstream/*', () => {
  const root = repo();
  feature(root, 'book-room', { blocked: ['gone'] });
  w(root, '.distillery/logs/resume-book-room.json', '{}');
  assert.deepEqual(NA.decide(root), { action: 'finish-resume', slug: 'book-room' });
  fs.rmSync(path.join(root, '.distillery/logs'), { recursive: true });
  g(root, 'switch', '-q', '-c', 'upstream/i9');
  w(root, 'docs/adr/0002-y.md', '# y\n');
  commitAll(root, 'decide: wip');
  g(root, 'switch', '-q', 'main');
  assert.deepEqual(NA.decide(root), { action: 'continue-upstream', branch: 'upstream/i9', issue: 'i9' });
});

test('5 以降は main の作業ツリーを読むので、main でなければ切り替えを返す', () => {
  const root = repo();
  g(root, 'switch', '-q', '-c', 'scratch');
  assert.deepEqual(NA.decide(root), { action: 'switch-main', from: 'scratch' });
});

/** origin (bare) を付けて main を push する */
function withOrigin(root) {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-next-remote-'));
  g(remote, 'init', '-q', '--bare', '-b', 'main');
  g(root, 'remote', 'add', 'origin', remote);
  g(root, 'push', '-q', 'origin', 'main');
  return remote;
}

test('5 push のやり直しは写し直しより先 (手元で main を早送りする方式 delivery: local)', () => {
  const root = repo();
  w(root, '.distillery/config.yaml', 'delivery: local\ntiers: []\n');
  commitAll(root, 'local');
  withOrigin(root);
  feature(root, 'book-room', { blocked: ['gone'] });
  w(root, 'x.txt', 'x');
  commitAll(root, 'ahead');
  assert.deepEqual(NA.decide(root), { action: 'push', ahead: 1 });
});

test('0.5.0: PR で取り込む方式 (delivery の欄が無い = 既定の pr) では、main が origin より進んでいても push を返さない', () => {
  const root = repo();
  withOrigin(root);
  feature(root, 'book-room', { blocked: ['gone'] });
  w(root, 'x.txt', 'x');
  commitAll(root, 'ahead');
  assert.deepEqual(NA.decide(root), { action: 'resume', slug: 'book-room' }, 'push を飛ばして次の判定 (写し直し待ち) へ進む');
});

// ---- 0.5.0: 取り込み待ちの PR (控え .distillery/logs/pr/)。gh は呼ばず、deliverPr.js status の出力を読む ----

const DLV = require(path.join(PLUGIN, 'd2-common/scripts/lib/delivery'));
function record(root, branch, number, extra = {}) {
  const kind = DLV.kindOf(branch);
  DLV.writeRecord(root, { branch, kind, slug: kind === 'feature' ? branch.replace('feature/', '') : null, number, opened_at: `2026-11-17T00:00:0${number}Z`, ...extra });
}
const statusOf = (branch, number, state, extra = {}) => ({ ok: true, prs: [{ branch, number, state, url: `https://github.com/example/repo/pull/${number}`, ...extra }] });

test('0 取り込み待ちの PR は、ほかのどの判定より先。状態が渡されていなければ、状態の照合 (step: check) を返す', () => {
  // 基盤の PR: config は作業ブランチにしか無い (main に無い) ので、控えを見なければ基盤をやり直してしまう
  const root = repo({ initial: false });
  w(root, 'docs/requirements/use-cases.yaml', UCS());
  w(root, 'docs/adr/0001-x.md', '# x\n');
  commitAll(root, 'decide: nfr and adr');
  g(root, 'switch', '-q', '-c', 'foundation/bootstrap');
  w(root, '.distillery/config.yaml', 'tiers: []\n');
  commitAll(root, 'foundation: rules, tests, config');
  assert.equal(NA.decide(root).action, 'foundation', '控えが無ければ基盤の途中');
  record(root, 'foundation/bootstrap', 1);
  assert.deepEqual(NA.decide(root), { action: 'pr', step: 'check', prs: [{ branch: 'foundation/bootstrap', number: 1, kind: 'foundation' }] });
  assert.equal(NA.decide(root, { stage: 'foundation' }).action, 'pr', '名指しでも同じ段を作り直さない');
  g(root, 'switch', '-q', 'main');
  assert.equal(NA.decide(root).action, 'pr', 'main にいても (設定が main に無くても) 同じ');
  assert.deepEqual(NA.decide(root, { prStatus: statusOf('foundation/bootstrap', 1, 'ci_pending') }), { action: 'pr', step: 'wait', state: 'ci_pending', branch: 'foundation/bootstrap', number: 1, kind: 'foundation', url: 'https://github.com/example/repo/pull/1' });
});

test('0 PR の状態ごとの次の手順: 取り込み済み → 片付け / CI 待ち → 待つ / CI が通った → 取り込む / CI が落ちた・閉じられた → 止まる / main が進んだ → 載せ直す / push していない → 開き直す', () => {
  const root = repo();
  issue(root, 'd1'); // 上流の課題があっても、PR が先
  commitAll(root, 'issue');
  g(root, 'branch', 'upstream/d1');
  record(root, 'upstream/d1', 3);
  const step = (state, extra) => NA.decide(root, { prStatus: statusOf('upstream/d1', 3, state, extra) });
  assert.deepEqual(['merged', 'ci_pending', 'ci_passed', 'ci_failed', 'closed', 'behind', 'needs_push', 'no_local_branch'].map((s) => step(s).step), ['finish', 'wait', 'merge', 'failed', 'closed', 'rebase', 'open', 'stop']);
  // 取り込み先が main でない PR と、CI が全部飛ばされた PR は、取り込まず・待たずに止まる (外部レビュー 指摘 1・2)
  assert.deepEqual(['wrong_base', 'ci_skipped', 'no_check_ci'].map((s) => [step(s).step, step(s).state]), [['stop', 'wrong_base'], ['stop', 'ci_skipped'], ['stop', 'no_check_ci']]);
  const failed = step('ci_failed', { checks: { total: 2, failed: 1, failing: [{ name: 'check', workflow: 'ci', link: 'https://example/checks' }] } });
  assert.deepEqual(failed.failing, [{ name: 'check', workflow: 'ci', link: 'https://example/checks' }], '落ちた CI を報告に載せられる');
  assert.equal(failed.kind, 'upstream');
  // 渡された状態に、控えた PR が載っていない (別の PR の結果・番号が違う): 照合からやり直す
  assert.equal(NA.decide(root, { prStatus: statusOf('upstream/d1', 9, 'merged') }).step, 'check');
  assert.equal(NA.decide(root, { prStatus: statusOf('upstream/other', 3, 'merged') }).step, 'check');
  // 2 つ開いていれば、先に開いたものから。残りは others に載る
  g(root, 'branch', 'main-work/reopen-book-room');
  record(root, 'main-work/reopen-book-room', 4);
  const two = NA.decide(root);
  assert.deepEqual(two.prs.map((p) => p.number), [3, 4]);
  assert.deepEqual(step('ci_pending').others, [{ branch: 'main-work/reopen-book-room', number: 4, kind: 'main-work' }]);
});

test('0 機能の PR: 完了の記録が作業ブランチの先頭にある間は取り込み待ち。載せ直して作り直しの途中 (完了の記録が無い) なら、機能の続きを返す', () => {
  const root = repo();
  feature(root, 'book-room');
  record(root, 'feature/book-room', 2);
  assert.deepEqual(NA.decide(root), { action: 'continue-feature', slug: 'book-room' }, '完了の記録が無い (main マージをやり直している) ので、PR ではなく機能の続き');
  g(root, 'switch', '-q', 'feature/book-room');
  w(root, '.distillery/runs/book-room/stages/deliver.done.yaml', 'stage: deliver\n');
  commitAll(root, 'impl(book-room): delivered');
  g(root, 'switch', '-q', 'main');
  assert.deepEqual(NA.decide(root), { action: 'pr', step: 'check', prs: [{ branch: 'feature/book-room', number: 2, kind: 'feature', slug: 'book-room' }] }, '取り込み待ち (機能の段を作り直さない)');
  assert.equal(NA.decide(root, { uc: 'view-rooms' }).action, 'pr', 'ほかの機能の名指しでも PR が先');
  const merge = NA.decide(root, { prStatus: statusOf('feature/book-room', 2, 'ci_passed') });
  assert.deepEqual({ step: merge.step, slug: merge.slug }, { step: 'merge', slug: 'book-room' });
  // 取り込んだ後に手元の作業ブランチが無くても (片付けの途中で止まった)、控えがあれば照合する
  g(root, 'branch', '-q', '-D', 'feature/book-room');
  assert.equal(NA.decide(root, { prStatus: statusOf('feature/book-room', 2, 'merged') }).step, 'finish');
});

test('0 手元で main を早送りする方式 (delivery: local) では、控えが残っていても見ない', () => {
  const root = repo();
  w(root, '.distillery/config.yaml', 'delivery: local\ntiers: []\n');
  commitAll(root, 'local');
  g(root, 'branch', 'upstream/d1');
  record(root, 'upstream/d1', 3);
  assert.notEqual(NA.decide(root).action, 'pr');
});

test('2 main へ直接入れる commit の作業ブランチ (main-work/*): 取り込み済みは片付け、commit した後に PR を開く前で止まったものは開く', () => {
  const root = repo();
  g(root, 'switch', '-q', '-c', 'main-work/reopen-book-room');
  w(root, 'docs/x.md', 'x\n');
  commitAll(root, 'impl(book-room): reopen');
  g(root, 'switch', '-q', 'main');
  assert.deepEqual(NA.decide(root), { action: 'pr', step: 'open', branch: 'main-work/reopen-book-room', kind: 'main-work' });
  g(root, 'merge', '-q', '--ff-only', 'main-work/reopen-book-room');
  assert.deepEqual(NA.decide(root), { action: 'cleanup', features: [], upstream: ['main-work/reopen-book-room'] });
});

test('CLI: --pr-status に deliverPr.js status の出力のファイルを渡す。無いファイルは誤り', () => {
  const root = repo();
  g(root, 'branch', 'upstream/d1');
  record(root, 'upstream/d1', 3);
  const script = path.join(PLUGIN, 'd2-common/scripts/nextAction.js');
  const run = (...args) => { try { return JSON.parse(execFileSync(process.execPath, [script, root, ...args], { encoding: 'utf8' })); } catch (e) { return JSON.parse(e.stdout); } };
  assert.equal(run().step, 'check');
  w(root, '.distillery/logs/pr-status.json', JSON.stringify(statusOf('upstream/d1', 3, 'merged')));
  assert.deepEqual(run('--pr-status', path.join(root, '.distillery/logs/pr-status.json')), { action: 'pr', step: 'finish', state: 'merged', branch: 'upstream/d1', number: 3, kind: 'upstream', url: 'https://github.com/example/repo/pull/3' });
  assert.equal(run('--pr-status', path.join(root, 'nope.json')).action, 'error');
});

test('6 写し直し待ち (止めた課題がすべて main から消えた) は、旧形式・上流の課題・次の機能より先', () => {
  const root = repo();
  feature(root, 'book-room', { blocked: ['i1'] });
  issue(root, 'd2');
  commitAll(root, 'other issue');
  assert.deepEqual(NA.decide(root), { action: 'resume', slug: 'book-room' });
});

test('7 移行: main マージ済みで課題ファイルにしていない run', () => {
  const root = repo();
  const run = rs.openRun(root, 'view-rooms');
  rs.markDone(run, 'deliver');
  w(root, '.distillery/runs/view-rooms/issues/x.md', '---\ntarget_step: decide\n---\n');
  commitAll(root, 'x');
  assert.equal(NA.decide(root).action, 'migrate');
});

test('8 連鎖の上限超えは上流の課題より先。人が「続ける」と答えた連鎖は上流の課題に戻る', () => {
  const root = repo();
  issue(root, 'deep', 'target_step: decide\nchain: root1\nchain_depth: 4');
  issue(root, 'other', 'target_step: foundation');
  commitAll(root, 'issues');
  const r = NA.decide(root);
  assert.equal(r.action, 'limit-chain');
  assert.deepEqual(r.chains, [{ chain: 'root1', depth: 4, issues: ['deep'] }]);
  w(root, '.distillery/decisions.jsonl', JSON.stringify({ id: 'page:limit:chain:root1', answer: '続ける (上限を超えて直す)' }) + '\n');
  assert.deepEqual(NA.decide(root).issues, ['deep']);
});

test('9 上流の課題は 要求 → 決定 → 基盤 の順。上流で止めた機能の課題が残る間は写し直さない', () => {
  const root = repo();
  feature(root, 'book-room', { blocked: ['f1'] });
  issue(root, 'f1', 'target_step: foundation');
  issue(root, 'd1', 'target_step: decide');
  issue(root, 'r1', 'kind: requirement\ntarget_step: requirements');
  commitAll(root, 'issues');
  assert.equal(NA.decide(root).action, 'requirements-diff');
  fs.rmSync(path.join(root, 'docs/feedback/r1.md'));
  assert.deepEqual(NA.decide(root).issues, ['d1']);
  fs.rmSync(path.join(root, 'docs/feedback/d1.md'));
  assert.deepEqual(NA.decide(root).issues, ['f1']);
});

test('11 開き直しは次の機能より先。12 次の機能は上流で止めた機能を飛ばす', () => {
  const root = repo();
  w(root, 'docs/requirements/use-cases.yaml', UCS({ 'view-rooms': 'done' }));
  rs.markDone(rs.openRun(root, 'view-rooms'), 'deliver');
  issue(root, 'c1', 'target_step: contract\nfrom_uc: view-rooms');
  commitAll(root, 'x');
  feature(root, 'book-room', { blocked: ['waiting'] });
  issue(root, 'waiting', 'target_step: contract\nfrom_uc: book-room');
  commitAll(root, 'waiting stays (carried)');
  assert.equal(NA.decide(root).action, 'reopen');
  fs.rmSync(path.join(root, 'docs/feedback/c1.md'));
  assert.deepEqual({ ...NA.decide(root), notes: undefined }, { action: 'uc', slug: 'cancel-booking', notes: undefined });
});

test('10 回避していないプラグイン宛の課題が残るときは、開き直しも次の機能も始めず人に返す。回避済みに変えると進む', () => {
  const root = repo();
  w(root, 'docs/requirements/use-cases.yaml', UCS({ 'view-rooms': 'done' }));
  rs.markDone(rs.openRun(root, 'view-rooms'), 'deliver');
  issue(root, 'c1', 'target_step: contract\nfrom_uc: view-rooms');
  issue(root, 'p1', 'kind: plugin\ntitle: 道具の不具合');
  commitAll(root, 'issues');
  const r = NA.decide(root);
  assert.equal(r.action, 'plugin-blocked');
  assert.deepEqual(r.issues, ['p1']);
  assert.deepEqual(r.notes.plugin, ['p1']);
  // 名指しは人の指示なので進める (人が「このまま進める」と答えたときの道)
  assert.equal(NA.decide(root, { uc: 'book-room' }).action, 'uc');
  // 上流の課題は、プラグイン宛の課題より先に直す (止めない)
  issue(root, 'd1', 'target_step: decide');
  assert.equal(NA.decide(root).action, 'decide-diff');
  fs.rmSync(path.join(root, 'docs/feedback/d1.md'));
  // 回避済みに変えると、開き直し → 次の機能へ進む
  issue(root, 'p1', 'kind: plugin\nworkaround: true\ntitle: 道具の不具合');
  commitAll(root, 'workaround');
  assert.equal(NA.decide(root).action, 'reopen');
  fs.rmSync(path.join(root, 'docs/feedback/c1.md'));
  assert.equal(NA.decide(root).action, 'uc');
});

test('プラグイン宛の課題で止めた機能は、課題を回避済みに変えると写し直し待ちになる (課題ファイルは main に残る)', () => {
  const root = repo();
  feature(root, 'book-room', { blocked: ['p1'] });
  issue(root, 'p1', 'kind: plugin');
  commitAll(root, 'plugin issue');
  assert.equal(NA.decide(root).action, 'plugin-blocked');
  assert.deepEqual(NA.features(root).find((f) => f.slug === 'book-room').waiting_on, ['p1']);
  issue(root, 'p1', 'kind: plugin\nworkaround: true');
  commitAll(root, 'workaround');
  assert.deepEqual(NA.decide(root), { action: 'resume', slug: 'book-room' });
  assert.equal(rs.issueStillBlocks(null), false);
  assert.equal(rs.issueStillBlocks('---\nkind: rule\nworkaround: true\n---\n'), true, 'プラグイン宛でない課題は、消えるまで止める');
  assert.equal(rs.issueStillBlocks('本文だけ'), true);
});

test('答え待ちの確認ページの控えがあれば、どの action にも pending_page を添える (担当を派遣し直さず、答えを記録してから続ける)', () => {
  const DL = require(path.join(PLUGIN, 'd2-common/scripts/decisionLog'));
  const root = repo({ initial: false });
  w(root, 'docs/requirements/use-cases.yaml', UCS());
  w(root, '.distillery/logs/reviews/requirements-20261118T000000Z.html', '<html></html>');
  DL.pageOpen({ root, stage: 'requirements', file: path.join(root, '.distillery/logs/reviews/requirements-20261118T000000Z.html'), asks: ['page:requirements:approve'] });
  const r = NA.decide(root);
  assert.equal(r.action, 'requirements');
  assert.equal(r.uncommitted, true);
  assert.equal(r.pending_page.stage, 'requirements');
  assert.equal(r.pending_page.file, '.distillery/logs/reviews/requirements-20261118T000000Z.html');
  assert.deepEqual(r.pending_page.asks, ['page:requirements:approve']);
  // 答えを記録して閉じると、添えなくなる
  DL.add({ root, page: 'page:requirements:approve', question: 'この要求で進めてよいか', answer: '承認', by: 'human' });
  DL.pageClose({ root });
  assert.equal(NA.decide(root).pending_page, undefined);
  assert.equal(g(root, 'status', '--porcelain', '--', '.distillery/logs'), '', '控えと確認ページは git 管理外');
});

test('名指し: 進行中・途中・写し直し待ちが名指しと別にあれば拒む。名指し自身なら続ける。反映待ちの機能は課題を示して拒む', () => {
  const root = repo();
  feature(root, 'book-room');
  assert.equal(NA.decide(root, { uc: 'cancel-booking' }).action, 'refuse');
  assert.equal(NA.decide(root, { stage: 'requirements' }).action, 'refuse');
  assert.deepEqual(NA.decide(root, { uc: 'book-room' }), { action: 'continue-feature', slug: 'book-room' });
  const root2 = repo();
  feature(root2, 'book-room', { blocked: ['b1'] });
  issue(root2, 'b1');
  commitAll(root2, 'issue');
  // 反映待ちの課題が上流の差分で直せるなら、名指しのままその差分を選ぶ (拒まない)
  const r2 = NA.decide(root2, { uc: 'book-room' });
  assert.equal(r2.action, 'decide-diff');
  assert.deepEqual(r2.issues, ['b1']);
  assert.equal(NA.decide(root2, { uc: 'cancel-booking' }).action, 'uc');
  // 選べる上流の差分が無い (プラグインの課題を待っている) ときだけ、課題を示して拒む
  const root3 = repo();
  feature(root3, 'book-room', { blocked: ['p1'] });
  issue(root3, 'p1', 'kind: plugin');
  commitAll(root3, 'plugin issue');
  assert.deepEqual(NA.decide(root3, { uc: 'book-room' }), { action: 'refuse', reason: '上流の課題の反映待ち', slug: 'book-room', waiting_on: ['p1'] });
});

test('UC の名指しは、途中の上流の直しを拒まずに続ける (名指しのまま呼び直せる)。段の名指しは拒む', () => {
  const root = repo();
  feature(root, 'book-room', { blocked: ['i9'] });
  issue(root, 'i9');
  commitAll(root, 'issue');
  g(root, 'switch', '-q', '-c', 'upstream/i9');
  w(root, 'docs/adr/0002-y.md', '# y\n');
  commitAll(root, 'decide: wip');
  assert.deepEqual(NA.decide(root, { uc: 'book-room' }), { action: 'continue-upstream', branch: 'upstream/i9', issue: 'i9', for_uc: 'book-room' });
  // 点検で上流の課題が出た UC (feature がまだ無い) も同じ
  assert.equal(NA.decide(root, { uc: 'cancel-booking' }).action, 'continue-upstream');
  assert.equal(NA.decide(root, { stage: 'decide' }).action, 'refuse');
  // 名指しと別の機能が進行中なら、上流の直しより先に拒む
  g(root, 'switch', '-q', 'main');
  feature(root, 'view-rooms');
  assert.equal(NA.decide(root, { uc: 'book-room' }).action, 'refuse');
});

test('名指しした UC が反映待ちで main にいないときは、切り替えを返す', () => {
  const root = repo();
  feature(root, 'book-room', { blocked: ['b1'] });
  issue(root, 'b1');
  commitAll(root, 'issue');
  g(root, 'switch', '-q', 'feature/book-room');
  assert.deepEqual(NA.decide(root, { uc: 'book-room' }), { action: 'switch-main', from: 'feature/book-room' });
});

// ---- 0.5.0: 答え待ちの控えがあるときは、控えが指す段を返す (言語が混ざる構成の実地確認) ----

const DL = require(path.join(PLUGIN, 'd2-common/scripts/decisionLog'));
function openPage(root, stage, asks, extra = {}) {
  const rel = `.distillery/logs/reviews/${stage}-20261118T000000Z.html`;
  w(root, rel, '<html></html>');
  return DL.pageOpen({ root, stage, file: path.join(root, rel), asks, ...extra }).opened;
}

test('答え待ち (a): 手元で取り込む方式で、基盤が確認ページで止まっている。実行設定が先に main に入っていて上流の課題があっても、基盤を返す (要求の直しを返さない)', () => {
  const root = repo();
  w(root, '.distillery/config.yaml', 'delivery: local\ntiers: []\n');
  // 基盤の担当が返した、決定・要求への課題 (確認ページで「直すか」を聞いている)
  issue(root, '20261118_000000_foundation_i1', 'target_step: requirements');
  issue(root, '20261118_000000_foundation_i2', 'target_step: decide');
  commitAll(root, 'foundation: rules and config');
  // 基盤の残りの成果物は未 commit のまま、確認ページで止まった
  w(root, 'apps/backend/main.go', 'package main\n');
  assert.equal(NA.decide(root).action, 'requirements-diff', '控えが無ければ、上流の課題を選ぶ (今までどおり)');
  const opened = openPage(root, 'foundation', ['page:foundation:approve', 'page:upstream:20261118_000000_foundation_i1']);
  assert.equal(opened.branch, 'main', '控えは、開いたときの branch を持つ');
  const r = NA.decide(root);
  assert.equal(r.action, 'foundation');
  assert.equal(r.pending_page.stage, 'foundation');
  // 答えを記録して閉じると、上流の課題へ進む
  for (const id of opened.asks) DL.add({ root, page: id, question: 'q', answer: '承認', by: 'human' });
  DL.pageClose({ root });
  commitAll(root, 'foundation');
  assert.equal(NA.decide(root).action, 'requirements-diff');
});

test('答え待ち (b): 上流の一時の branch に commit がまだ無く、未 commit の直しと答え待ちがある。片付けではなく、その branch の続きを返す', () => {
  const root = repo();
  issue(root, '20261118_000000_decide_i1', 'target_step: requirements');
  commitAll(root, 'issues');
  g(root, 'switch', '-q', '-c', 'upstream/20261118_000000_decide_i1');
  w(root, 'docs/requirements/use-cases.yaml', UCS() + '# 直した\n');
  openPage(root, 'requirements', ['page:requirements:approve']);
  const r = NA.decide(root);
  assert.equal(r.action, 'continue-upstream');
  assert.equal(r.branch, 'upstream/20261118_000000_decide_i1');
  assert.equal(r.issue, '20261118_000000_decide_i1');
  assert.equal(r.pending_page.branch, 'upstream/20261118_000000_decide_i1');
});

test('答え待ちが無くても、今いる上流の一時の branch に未 commit の直しがあれば片付けない (commit の前に起動が切れた)', () => {
  const root = repo();
  issue(root, '20261118_000000_decide_i1', 'target_step: requirements');
  commitAll(root, 'issues');
  g(root, 'switch', '-q', '-c', 'upstream/20261118_000000_decide_i1');
  assert.equal(NA.decide(root).action, 'cleanup', '直しが何も無い空の branch は片付ける');
  w(root, 'docs/requirements/use-cases.yaml', UCS() + '# 直した\n');
  const r = NA.decide(root);
  assert.equal(r.action, 'continue-upstream');
  assert.equal(r.branch, 'upstream/20261118_000000_decide_i1');
});

test('答え待ち: 機能の中の確認ページは、片付けるものがあっても、その機能の続きを返す', () => {
  const root = repo();
  feature(root, 'view-rooms');
  w(root, '.distillery/runs/view-rooms/stages/deliver.done.yaml', 'stage: deliver\n');
  commitAll(root, 'delivered');
  feature(root, 'book-room');
  g(root, 'switch', '-q', 'feature/book-room');
  assert.equal(NA.decide(root).action, 'cleanup');
  openPage(root, 'scenario', ['page:scenario:approve'], { run: path.join(root, '.distillery/runs/book-room') });
  const r = NA.decide(root);
  assert.equal(r.action, 'continue-feature');
  assert.equal(r.slug, 'book-room');
});

test('答え待ち: 上流で止めた機能が出した確認ページは、片付けを返さず、今までどおり main への切り替えから上流の直しへ進む', () => {
  const root = repo();
  feature(root, 'view-rooms');
  w(root, '.distillery/runs/view-rooms/stages/deliver.done.yaml', 'stage: deliver\n');
  issue(root, 'i1', 'target_step: requirements');
  commitAll(root, 'delivered');
  feature(root, 'book-room', { blocked: ['i1'] });
  g(root, 'switch', '-q', 'feature/book-room');
  openPage(root, 'verify', ['page:upstream:i1'], { run: path.join(root, '.distillery/runs/book-room') });
  assert.equal(NA.decide(root).action, 'switch-main');
  g(root, 'switch', '-q', 'main');
  assert.equal(NA.decide(root).action, 'requirements-diff');
});

// ---- 後回しの課題: 上流の差分のきっかけにせず、次に機能へ入るときにまとめて扱う ----
test('記憶に置いた指摘だけでは上流の差分を始めない。機能の入口では待たせず (due: false)、人が途中で直すと頼んだとき (fixNotes) だけ、入口でまとめて直す (due: true)', () => {
  const root = repo();
  // 記憶の置き場 (.agents/memory/upstream-notes/) の指摘は、印が無くても後回しとして読む。課題の置き場の印付き (古い形) も同じに扱う
  w(root, '.agents/memory/upstream-notes/p1.md', '---\ntype: Upstream Note\nkind: rule\ntarget_step: decide\ntitle: p1\n---\n\n本文\n');
  issue(root, 'p2', 'target_step: requirements\nkind: requirement\npostponed: true');
  commitAll(root, 'decide: feedback');
  const a = NA.decide(root);
  assert.equal(a.action, 'uc');
  assert.equal(a.slug, 'view-rooms');
  // 機能の入口では待たせない (点検の担当へ、既知の指摘として渡すだけ)
  assert.deepEqual(a.postponed, { due: false, issues: ['p2', 'p1'], handled: [] });
  // 名指しでも同じ
  assert.deepEqual(NA.decide(root, { uc: 'book-room' }).postponed, { due: false, issues: ['p2', 'p1'], handled: [] });
  // 機能を 1 つ取り込んだ後の、次の機能の入口でも待たせない (予定の機能をすべて作り終えた後に 1 回で直す)
  w(root, 'docs/requirements/use-cases.yaml', UCS({ 'view-rooms': 'done' }));
  commitAll(root, 'delivered');
  const n = NA.decide(root);
  assert.deepEqual([n.action, n.slug, n.postponed], ['uc', 'book-room', { due: false, issues: ['p2', 'p1'], handled: [] }]);
  // 人が途中で直すと頼んだときだけ、その入口でまとめて直す (機能を 1 つも取り込んでいなくても同じ)
  const f = NA.decide(root, { fixNotes: true });
  assert.deepEqual([f.action, f.slug, f.postponed], ['uc', 'book-room', { due: true, issues: ['p2', 'p1'], handled: [] }]);
  assert.equal(NA.decide(root, { uc: 'book-room', fixNotes: true }).postponed.due, true);
  // 印の無い上流の課題があれば、今までどおり上流の差分が先
  issue(root, 'i1', 'target_step: foundation');
  commitAll(root, 'issue');
  assert.equal(NA.decide(root).action, 'foundation-diff');
});

test('人に頼まれて機能の入口で後回しの課題をまとめて直した後は、その直しのレビューでまた後回しが出ても、同じ頼みのままその機能は待たずに始める (due: false)', () => {
  const root = repo();
  issue(root, 'p-new', 'target_step: foundation\npostponed: true');
  w(root, '.distillery/postponed/view-rooms.json', '{"uc":"view-rooms","issues":["p1"]}\n');
  commitAll(root, 'foundation: feedback');
  const a = NA.decide(root, { fixNotes: true });
  // 開いたままの新しい後回し (issues) と、この入口で扱い済みのもの (handled) を分けて返す (点検の担当へ、開いたままのものを既知の課題として渡す。実地確認 T1 問題 7)
  assert.deepEqual([a.action, a.slug, a.postponed], ['uc', 'view-rooms', { due: false, issues: ['p-new'], handled: ['p1'] }]);
  // 次の機能の入口は、頼まれていれば扱い、頼まれていなければ扱わない
  w(root, 'docs/requirements/use-cases.yaml', UCS({ 'view-rooms': 'done' }));
  commitAll(root, 'delivered');
  const b = NA.decide(root, { fixNotes: true });
  assert.deepEqual([b.action, b.slug, b.postponed], ['uc', 'book-room', { due: true, issues: ['p-new'], handled: [] }]);
  assert.equal(NA.decide(root).postponed.due, false);
  // この機能の入口で扱った控えがあれば、また出た指摘で待たせない (同じ入口で直しを繰り返さない)
  w(root, '.distillery/postponed/book-room.json', '{"uc":"book-room","issues":["p0"]}\n');
  commitAll(root, 'handled at book-room');
  assert.deepEqual(NA.decide(root, { fixNotes: true }).postponed, { due: false, issues: ['p-new'], handled: ['p0'] });
  fs.rmSync(path.join(root, '.distillery/postponed/book-room.json'));
  commitAll(root, 'marker removed');
  // 名指しでも、この機能の入口でまとめて直すと決めた課題が課題の置き場に残っていれば、先に直す (要求だけ直した時点で機能を始めない)
  w(root, '.distillery/postponed/book-room.json', '{"uc":"book-room","issues":["dec1"]}\n');
  issue(root, 'dec1', 'target_step: decide');
  commitAll(root, 'batch half done');
  assert.equal(NA.decide(root, { uc: 'book-room' }).action, 'decide-diff');
  fs.rmSync(path.join(root, 'docs/feedback/dec1.md'));
  commitAll(root, 'batch done');
  assert.equal(NA.decide(root, { uc: 'book-room' }).action, 'uc');
  fs.rmSync(path.join(root, '.distillery/postponed/book-room.json'));
  commitAll(root, 'marker removed again');
  // この機能の点検が出した止める課題 (控えに載らない。名前に点検の引き継ぎファイルの名前が入る) が残っていても、名指しで追い越さない
  issue(root, '20261124_000000_precheck_precheck-book-room-api_U1', 'target_step: decide');
  commitAll(root, 'precheck issue left');
  assert.equal(NA.decide(root, { uc: 'book-room' }).action, 'decide-diff');
  // その課題が、回避していないプラグイン宛の課題に変わって残るなら、名指しでも始めない
  w(root, 'docs/feedback/20261124_000000_precheck_precheck-book-room-api_U1.md', '---\nkind: plugin\n---\n本文\n');
  commitAll(root, 'reclassified');
  const blocked = NA.decide(root, { uc: 'book-room' });
  assert.deepEqual([blocked.action, blocked.for_uc, blocked.issues], ['plugin-blocked', 'book-room', ['20261124_000000_precheck_precheck-book-room-api_U1']]);
  fs.rmSync(path.join(root, 'docs/feedback/20261124_000000_precheck_precheck-book-room-api_U1.md'));
  commitAll(root, 'precheck issue done');
  // 取り込み済みの機能を開き直した入口でも、頼まれなければ直さない (作り直しの入口で、たまった指摘をまとめて直す 2 回目に入らない)
  w(root, 'docs/requirements/use-cases.yaml', UCS({}));
  w(root, '.distillery/archive/runs/view-rooms-1/events.jsonl', '{}\n');
  commitAll(root, 'reopened');
  const c = NA.decide(root);
  assert.deepEqual([c.action, c.postponed.due], ['uc', false]);
  w(root, 'docs/requirements/use-cases.yaml', UCS({ 'view-rooms': 'done' }));
  fs.rmSync(path.join(root, '.distillery/archive'), { recursive: true });
  commitAll(root, 'back');
  // 後回しの課題が無ければ、欄を付けない
  fs.rmSync(path.join(root, 'docs/feedback'), { recursive: true });
  commitAll(root, 'cleared');
  assert.equal('postponed' in NA.decide(root), false);
});

test('機能がもう無いとき: 残った後回しの課題があれば、none に postponed (ask: true) を添える (人に 1 回だけ聞く)。「載せて終える」印 (kept) が付いた後は聞かない。人が直すと頼んだとき (fixNotes) は聞かずに直す (requested)', () => {
  const root = repo();
  w(root, 'docs/requirements/use-cases.yaml', UCS({ 'view-rooms': 'done', 'book-room': 'done', 'cancel-booking': 'done' }));
  issue(root, 'p1', 'target_step: decide\npostponed: true');
  commitAll(root, 'all delivered');
  const a = NA.decide(root);
  assert.equal(a.action, 'none');
  assert.deepEqual(a.postponed, { ask: true, issues: ['p1'] });
  assert.deepEqual(NA.decide(root, { fixNotes: true }).postponed, { ask: false, requested: true, issues: ['p1'] });
  issue(root, 'p1', 'target_step: decide\npostponed: kept');
  commitAll(root, 'feedback: keep postponed');
  const b = NA.decide(root);
  assert.equal(b.action, 'none');
  assert.deepEqual(b.postponed, { ask: false, issues: ['p1'] });
  // 載せて終えると決めた後でも、人が直すと頼めば直す
  assert.deepEqual(NA.decide(root, { fixNotes: true }).postponed, { ask: false, requested: true, issues: ['p1'] });
});
