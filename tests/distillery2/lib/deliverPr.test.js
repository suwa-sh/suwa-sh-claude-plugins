'use strict';
// 0.5.0: GitHub に依存する操作 (deliverPr.js)。偽の gh (fixtures/fake-gh.js) と、手元の bare リポを origin にして確かめる。実際の GitHub には触れない
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const SCRIPT = path.join(PLUGIN, 'd2-common/scripts/deliverPr.js');
const D = require(path.join(PLUGIN, 'd2-common/scripts/lib/delivery'));
const FAKE_GH = path.join(__dirname, 'fixtures/fake-gh.js');
fs.chmodSync(FAKE_GH, 0o755);

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }

// 一括チェックを呼ぶ CI の定義 (名前は ci。偽の gh は、CI の結果の workflow の欄に、指定が無ければ ci を入れる)
const CI_YML = 'name: ci\non:\n  pull_request:\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci\n';

/** 手元のリポ + origin (bare) + 偽の gh の状態。config は delivery を書かない (既定の pr)。ci: false で、CI の定義を置かない */
function makeRepo({ config = 'tiers: []\n', origin = true, pushMain = true, state = {}, ci = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-pr-'));
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  if (config !== null) w(root, '.distillery/config.yaml', config);
  w(root, 'a.txt', 'a\n');
  if (ci) w(root, '.github/workflows/ci.yml', CI_YML);
  commitAll(root, 'base');
  const bare = path.join(base, 'origin.git');
  if (origin) {
    g(base, 'init', '-q', '--bare', '-b', 'main', bare);
    g(root, 'remote', 'add', 'origin', bare);
    if (pushMain) g(root, 'push', '-q', 'origin', 'main');
  }
  const stateFile = path.join(base, 'gh-state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ auth: true, repo: true, bare, prs: [], checks: {}, ...state }));
  const env = { ...process.env, D2_GH: FAKE_GH, FAKE_GH_STATE: stateFile };
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env });
    let json = null;
    try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* 下で落ちる */ }
    return { code: r.status, json, stderr: r.stderr };
  };
  const gh = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const setGh = (fn) => { const s = gh(); fn(s); fs.writeFileSync(stateFile, JSON.stringify(s)); };
  return { root, bare, run, gh, setGh, env };
}

/**
 * 作業ブランチを切って commit を足す (main に戻る)。先頭の commit の ID を返す。
 * 機能の作業ブランチ (feature/<slug>) は「機能をまとめた commit + 完了の記録の commit」の 2 つにする (PR を開くときの形)
 */
function branch(root, name, file = 'f.txt', subject = 'feat: 予約する') {
  g(root, 'switch', '-q', '-c', name);
  w(root, file, `${name}\n`);
  let sha = commitAll(root, `${subject}\n\nUC-Slug: book-room\nGates: static=pass`);
  if (name.startsWith('feature/')) {
    const slug = name.replace('feature/', '');
    w(root, `.distillery/runs/${slug}/stages/deliver.done.yaml`, 'stage: deliver\n');
    sha = commitAll(root, `impl(${slug}): delivered`);
  }
  g(root, 'switch', '-q', 'main');
  return sha;
}
const checks = (r, sha, bucket) => r.setGh((s) => { s.checks[sha] = [{ name: 'check', bucket }]; });
/** origin の main を、手元を通さずに 1 commit 進める (ほかの人の取り込み) */
function advanceOriginMain(r) {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-pr-other-'));
  g(other, 'clone', '-q', r.bare, 'c');
  const c = path.join(other, 'c');
  g(c, 'config', 'user.email', 'o@example.com');
  g(c, 'config', 'user.name', 'o');
  w(c, 'other.txt', 'other\n');
  commitAll(c, 'other');
  g(c, 'push', '-q', 'origin', 'main');
  return g(c, 'rev-parse', 'HEAD');
}

test('取り込みの方式: 欄が無ければ pr、local と書けば local、ほかの値は誤り。remote の有無では決めない', () => {
  const r = makeRepo({ origin: false });
  assert.deepEqual(r.run('mode', r.root).json, { ok: true, delivery: 'pr' }, 'remote が無くても既定は pr');
  w(r.root, '.distillery/config.yaml', 'delivery: local\ntiers: []\n');
  assert.deepEqual(r.run('mode', r.root).json, { ok: true, delivery: 'local' });
  w(r.root, '.distillery/config.yaml', 'delivery: squash\ntiers: []\n');
  const bad = r.run('mode', r.root);
  assert.equal(bad.code, 1);
  assert.match(bad.json.error, /delivery は pr か local/);
  fs.rmSync(path.join(r.root, '.distillery/config.yaml'));
  assert.equal(r.run('mode', r.root).json.delivery, 'pr', '実行設定がまだ無いとき (基盤より前) も pr');
});

test('delivery: local では PR の操作をしない (exit 2)。check は gh を呼ばずに通る', () => {
  const r = makeRepo({ config: 'delivery: local\ntiers: []\n' });
  branch(r.root, 'feature/book-room');
  assert.deepEqual(r.run('check', r.root).json, { ok: true, delivery: 'local' });
  for (const args of [['open', r.root, '--branch', 'feature/book-room'], ['status', r.root], ['merge', r.root, '--branch', 'feature/book-room']]) {
    const x = r.run(...args);
    assert.equal(x.code, 2, args[0]);
    assert.equal(x.json.reason, 'delivery_local');
  }
  assert.deepEqual(r.gh().calls || [], [], 'gh を 1 回も呼ばない');
  assert.equal(g(r.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/feature/'), '', '何も push しない');
});

test('gh が使えない・認証が無い・GitHub のリポでないときは、終了コードを分けて分かる文で止まる', () => {
  const r = makeRepo();
  const missing = spawnSync(process.execPath, [SCRIPT, 'check', r.root], { encoding: 'utf8', env: { ...r.env, D2_GH: path.join(r.root, 'no-such-gh') } });
  assert.equal(missing.status, 3);
  assert.match(JSON.parse(missing.stdout).error, /gh が見つからない/);
  r.setGh((s) => { s.auth = false; });
  const auth = r.run('check', r.root);
  assert.equal(auth.code, 3);
  assert.equal(auth.json.reason, 'gh_auth');
  assert.match(auth.json.error, /認証が無い/);
  r.setGh((s) => { s.auth = true; s.repo = false; });
  const repo = r.run('check', r.root);
  assert.equal(repo.code, 4);
  assert.equal(repo.json.reason, 'not_github');
  r.setGh((s) => { s.repo = true; s.mergeCommitAllowed = false; });
  const mc = r.run('check', r.root);
  assert.equal(mc.code, 4);
  assert.equal(mc.json.reason, 'merge_commit_disabled');
  const noOrigin = makeRepo({ origin: false });
  const no = noOrigin.run('check', noOrigin.root);
  assert.equal(no.code, 4);
  assert.equal(no.json.reason, 'no_origin');
  const empty = makeRepo({ pushMain: false });
  const em = empty.run('check', empty.root);
  assert.equal(em.code, 4);
  assert.equal(em.json.reason, 'no_origin_main');
  const okRepo = makeRepo();
  const ok = okRepo.run('check', okRepo.root);
  assert.equal(ok.code, 0);
  assert.deepEqual({ delivery: ok.json.delivery, repo: ok.json.repo, origin_main: ok.json.origin_main }, { delivery: 'pr', repo: 'example/repo', origin_main: g(okRepo.root, 'rev-parse', 'main') });
});

test('check --require-ci: PR で起動する CI の定義 (on: pull_request) が無ければ落とす (基盤の受理で確かめる)', () => {
  const r = makeRepo({ ci: false });
  const none = r.run('check', r.root, '--require-ci');
  assert.equal(none.code, 1);
  assert.equal(none.json.reason, 'ci_not_on_pull_request');
  // push でしか起動しない定義 (PR を作らなかった頃の形) は数えない
  w(r.root, '.github/workflows/ci.yml', "name: ci\non:\n  push:\n    branches: [main, 'feature/**']\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci\n");
  const push = r.run('check', r.root, '--require-ci');
  assert.equal(push.code, 1);
  assert.deepEqual(push.json.ci, [{ file: '.github/workflows/ci.yml', pull_request: false, calls_check: true }]);
  assert.equal(r.run('check', r.root).code, 0, '--require-ci を付けなければ、読んだ結果を返すだけ');
  for (const on of ['on: pull_request\n', 'on: [push, pull_request]\n', 'on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\n']) {
    w(r.root, '.github/workflows/ci.yml', `name: ci\n${on}jobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci\n`);
    const ok = r.run('check', r.root, '--require-ci');
    assert.equal(ok.code, 0, on);
    assert.deepEqual(ok.json.ci, [{ file: '.github/workflows/ci.yml', pull_request: true, calls_check: true }]);
  }
});

test('open: 作業ブランチを push して PR を作り、控えを書く。main には push しない。もう一度回すと同じ PR を使う', () => {
  const r = makeRepo();
  const head = branch(r.root, 'feature/book-room');
  const mainBefore = g(r.bare, 'rev-parse', 'refs/heads/main');
  const o = r.run('open', r.root, '--branch', 'feature/book-room');
  assert.equal(o.code, 0, JSON.stringify(o.json));
  assert.deepEqual({ created: o.json.created, pushed: o.json.pushed, number: o.json.number, kind: o.json.kind, slug: o.json.slug, head: o.json.head }, { created: true, pushed: 'new', number: 1, kind: 'feature', slug: 'book-room', head });
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/feature/book-room'), head);
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/main'), mainBefore, 'main は動かさない');
  const pr = r.gh().prs[0];
  assert.equal(pr.title, 'feat: 予約する', '題名は commit の件名');
  assert.match(pr.body, /^UC-Slug: book-room\nGates: static=pass\n$/, '本文は commit の trailer');
  assert.equal(pr.base, 'main');
  const rec = D.readRecord(r.root, 'feature/book-room');
  assert.deepEqual({ branch: rec.branch, number: rec.number, head: rec.head, kind: rec.kind }, { branch: 'feature/book-room', number: 1, head, kind: 'feature' });
  assert.equal(g(r.root, 'status', '--porcelain'), '', '控えは git の管理外 (.distillery/logs/)');
  // 2 回目: PR を作り直さず、題名と本文を合わせる
  w(r.root, '.distillery/logs/body.md', '新しい本文\n');
  const again = r.run('open', r.root, '--branch', 'feature/book-room', '--title', '題名を直した', '--body-file', '.distillery/logs/body.md');
  assert.deepEqual({ created: again.json.created, pushed: again.json.pushed, number: again.json.number }, { created: false, pushed: 'unchanged', number: 1 });
  assert.equal(r.gh().prs.length, 1);
  assert.equal(r.gh().prs[0].title, '題名を直した');
  assert.equal(D.readRecord(r.root, 'feature/book-room').opened_at, rec.opened_at, '同じ PR なら開いた時刻を変えない');
  assert.ok(!r.gh().calls.some((c) => c[0] === 'pr' && c[1] === 'merge'));
});

test('open: 題名と本文を渡さなければ、機能は「機能をまとめた commit」(先頭の 1 つ前)、ほかは先頭の commit から作る。開いている PR の題名は変えない', () => {
  const r = makeRepo();
  branch(r.root, 'feature/book-room');
  const o = r.run('open', r.root, '--branch', 'feature/book-room');
  assert.equal(o.code, 0, JSON.stringify(o.json));
  assert.equal(r.gh().prs[0].title, 'feat: 予約する', '完了の記録の commit ではなく、機能をまとめた commit の件名');
  assert.match(r.gh().prs[0].body, /^UC-Slug: book-room/);
  branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1');
  assert.equal(r.gh().prs[1].title, 'decide: feedback');
  // push し直すだけの呼び出し (main を取り込んだ後など): 題名と本文を変えない
  g(r.root, 'switch', '-q', 'upstream/i1');
  g(r.root, 'commit', '-q', '--allow-empty', '-m', 'merge: main を取り込む');
  g(r.root, 'switch', '-q', 'main');
  const again = r.run('open', r.root, '--branch', 'upstream/i1');
  assert.deepEqual({ created: again.json.created, pushed: again.json.pushed, title: again.json.title }, { created: false, pushed: 'updated', title: 'decide: feedback' });
  assert.equal(r.gh().prs[1].title, 'decide: feedback');
  assert.ok(!r.gh().calls.some((c) => c[1] === 'edit'));
});

test('機能の作業ブランチは「機能をまとめた commit + 完了の記録の commit」の形でなければ push しない (ゲートを通していない直しを、そのまま main に運ばない)', () => {
  const r = makeRepo();
  // まとめただけで、完了の記録が無い
  g(r.root, 'switch', '-q', '-c', 'feature/view-rooms');
  w(r.root, 'v.txt', 'v\n');
  commitAll(r.root, 'feat: 一覧を見る');
  g(r.root, 'switch', '-q', 'main');
  const one = r.run('open', r.root, '--branch', 'feature/view-rooms');
  assert.equal(one.code, 5);
  assert.deepEqual({ reason: one.json.reason, commits: one.json.commits }, { reason: 'not_deliverable', commits: 1 });
  // PR を開いた後に、直しの commit を足した (CI が落ちた後など): push し直さない
  const head = branch(r.root, 'feature/book-room');
  assert.equal(r.run('open', r.root, '--branch', 'feature/book-room').code, 0);
  g(r.root, 'switch', '-q', 'feature/book-room');
  w(r.root, 'fix.txt', 'fix\n');
  commitAll(r.root, 'impl(book-room): CI の落ちを直す');
  g(r.root, 'switch', '-q', 'main');
  assert.equal(r.run('status', r.root).json.prs[0].state, 'needs_push');
  const fix = r.run('open', r.root, '--branch', 'feature/book-room');
  assert.equal(fix.code, 5);
  assert.equal(fix.json.reason, 'not_deliverable');
  assert.match(fix.json.error, /main マージの手順 1 からやり直してから開く/);
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/feature/book-room'), head, 'origin の作業ブランチは前のまま');
  assert.equal(g(r.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/feature/view-rooms'), '');
});

test('open が拒むもの: distillery2 の作業ブランチでないブランチ (main を含む)、題名と本文の不足、土台が古いブランチ', () => {
  const r = makeRepo();
  branch(r.root, 'feature/book-room');
  for (const b of ['main', 'someone/topic', 'feature/']) {
    const x = r.run('open', r.root, '--branch', b, '--from-commit', 'HEAD');
    assert.equal(x.code, 2, b);
    assert.match(x.json.error, /distillery2 の作業ブランチではない/);
  }
  assert.equal(r.run('open', r.root, '--branch', 'feature/book-room', '--title', '題名だけ').code, 2);
  assert.equal(r.run('open', r.root, '--branch', 'feature/book-room', '--from-commit', 'no-such-rev').code, 2);
  assert.equal(r.run('open', r.root, '--branch', 'feature/none', '--from-commit', 'HEAD').code, 1);
  assert.deepEqual(r.gh().prs, []);
  const main = advanceOriginMain(r);
  const stale = r.run('open', r.root, '--branch', 'feature/book-room');
  assert.equal(stale.code, 5);
  assert.deepEqual({ reason: stale.json.reason, main: stale.json.main }, { reason: 'rebase_needed', main });
  assert.equal(g(r.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/feature/'), '', '土台が古いブランチは push しない');
});

test('status: CI の結果を PR の先頭の commit で読む (まだ無い → 待ち / 途中 → 待ち / 落ちた / 通った)。結果を pr-status.json に書く', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  const st = () => r.run('status', r.root).json.prs[0];
  assert.deepEqual({ state: st().state, total: st().checks.total }, { state: 'ci_pending', total: 0 }, 'CI がまだ 1 件も無いときは待ち');
  checks(r, head, 'pending');
  assert.equal(st().state, 'ci_pending');
  checks(r, head, 'fail');
  const failed = st();
  assert.equal(failed.state, 'ci_failed');
  assert.deepEqual(failed.checks.failing.map((f) => f.name), ['check']);
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass' }, { name: 'docs', bucket: 'skipping' }]; });
  const passed = r.run('status', r.root);
  assert.deepEqual({ state: passed.json.prs[0].state, kind: passed.json.prs[0].kind, head: passed.json.prs[0].head, pr_head: passed.json.prs[0].pr_head }, { state: 'ci_passed', kind: 'upstream', head, pr_head: head });
  assert.equal(passed.json.file, '.distillery/logs/pr-status.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.root, passed.json.file), 'utf8')).prs[0].state, 'ci_passed');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass' }, { name: 'lint', bucket: 'cancel' }]; });
  assert.equal(st().state, 'ci_failed', '取り消された CI は落ちた扱い');
  // 控えが無ければ PR は無い
  const none = makeRepo();
  assert.deepEqual(none.run('status', none.root).json.prs, []);
});

test('CI は commit の ID で照合する: 古い ID の成功を認めない (push していない commit / push し直した commit / 結果を読む間に先頭が変わった)', () => {
  const r = makeRepo();
  const old = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback (adr)');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  checks(r, old, 'pass');
  assert.equal(r.run('status', r.root).json.prs[0].state, 'ci_passed');
  // 手元に commit を足した (まだ push していない): 古い commit の成功では取り込まない
  g(r.root, 'switch', '-q', 'upstream/i1');
  w(r.root, 'docs/rules/common.md', 'rule\n');
  const next = commitAll(r.root, 'decide: feedback');
  g(r.root, 'switch', '-q', 'main');
  assert.equal(r.run('status', r.root).json.prs[0].state, 'needs_push');
  const m1 = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.equal(m1.code, 5);
  assert.equal(m1.json.reason, 'needs_push');
  // push し直した: 新しい commit の CI はまだ無いので待ち
  const o = r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  assert.deepEqual({ pushed: o.json.pushed, created: o.json.created, head: o.json.head }, { pushed: 'updated', created: false, head: next });
  assert.equal(r.run('status', r.root).json.prs[0].state, 'ci_pending');
  const m2 = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.equal(m2.code, 5);
  assert.equal(m2.json.reason, 'ci_pending');
  // 結果を読む間に PR の先頭が変わった: 読んだ成功を認めない
  checks(r, next, 'pass');
  r.setGh((s) => { s.afterChecks = { branch: 'upstream/i1', sha: old }; });
  const raced = r.run('status', r.root).json.prs[0];
  assert.equal(raced.state, 'ci_pending');
  assert.match(raced.checks.note, /PR の先頭が変わった/);
  assert.ok(!r.gh().prs.some((p) => p.state === 'MERGED'));
});

test('merge: CI が今の先頭で通っていれば merge commit で取り込み、手元の main を進め、作業ブランチと控えを片付ける。commit の ID は main でも変わらない', () => {
  const r = makeRepo();
  const head = branch(r.root, 'feature/book-room');
  r.run('open', r.root, '--branch', 'feature/book-room');
  const pending = r.run('merge', r.root, '--branch', 'feature/book-room');
  assert.equal(pending.code, 5, 'CI が通る前は取り込まない');
  assert.deepEqual({ reason: pending.json.reason, merged: pending.json.merged }, { reason: 'ci_pending', merged: false });
  checks(r, head, 'fail');
  assert.equal(r.run('merge', r.root, '--branch', 'feature/book-room').json.reason, 'ci_failed');
  checks(r, head, 'pass');
  g(r.root, 'switch', '-q', 'feature/book-room'); // 作業ブランチにいても、main へ切り替えて片付ける
  const m = r.run('merge', r.root, '--branch', 'feature/book-room');
  assert.equal(m.code, 0, JSON.stringify(m.json));
  assert.deepEqual({ merged: m.json.merged, already: m.json.already, head_in_main: m.json.head_in_main, branch_deleted: m.json.branch_deleted, remote_branch_deleted: m.json.remote_branch_deleted }, { merged: true, already: false, head_in_main: true, branch_deleted: true, remote_branch_deleted: true });
  const merge = r.gh().calls.find((c) => c[1] === 'merge');
  assert.deepEqual(merge.slice(2), ['1', '--merge', '--match-head-commit', head], '確かめた ID のときだけ取り込む (merge commit)');
  assert.equal(g(r.root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(g(r.root, 'rev-parse', 'main'), g(r.bare, 'rev-parse', 'refs/heads/main'), '手元の main を進める');
  assert.equal(g(r.root, 'rev-parse', 'main^2'), head, 'main の merge commit の 2 つ目の親が、手元でまとめた commit そのもの');
  assert.equal(m.json.merge_commit, g(r.root, 'rev-parse', 'main'));
  assert.equal(g(r.root, 'for-each-ref', '--format=%(refname)', 'refs/heads/feature/'), '');
  assert.equal(g(r.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/feature/'), '');
  assert.equal(D.readRecord(r.root, 'feature/book-room'), null);
  assert.equal(r.run('merge', r.root, '--branch', 'feature/book-room').code, 2, '控えが無ければ取り込みの操作をしない');
});

const ADOPT = path.join(PLUGIN, 'd2-adopt/scripts/adoptionState.js');
const LANDING = 'refs/heads/adopt/legacy';
const MARKER = 'refs/distillery2/adoption-abort';

function runAdoption(r, op, ...args) {
  const { status, stdout } = spawnSync(process.execPath, [ADOPT, op, '--repo', r.root, ...args], { encoding: 'utf8' });
  return { code: status, ...JSON.parse(stdout) };
}

function legacyRepo(t) {
  const r = makeRepo();
  t.after(() => fs.rmSync(path.dirname(r.root), { recursive: true, force: true }));
  const sample = path.join(PLUGIN, '../../../samples/distillery/pipeline');
  for (const file of ['usdm/latest/requirements.yaml', 'nfr/latest/nfr-grade.yaml',
    'rdra/latest/BUC.tsv', 'rdra/latest/システム概要.json']) {
    w(r.root, `docs/${file}`, fs.readFileSync(path.join(sample, file)));
  }
  commitAll(r.root, '旧版の要求と設計');
  g(r.root, 'push', '-q', 'origin', 'main');
  return r;
}

function beginAdoption(r) {
  const begun = runAdoption(r, 'begin');
  assert.equal(begun.code, 0, JSON.stringify(begun));
  return begun.state;
}

test('乗り換えの記録が無いか進行中なら PR を開けず、完了 commit だけを取り込める', (t) => {
  const r = legacyRepo(t);
  const name = 'adopt/legacy';
  const file = '.distillery/adoption.json';
  const base = g(r.root, 'rev-parse', 'main');
  const open = () => r.run('open', r.root, '--branch', name);
  g(r.root, 'branch', name);
  assert.match(open().json.error, /完了 \(completed\) の記録が必要/);
  g(r.root, 'branch', '-d', name);
  const { version, kind, source_tag } = beginAdoption(r);
  const complete = { version, kind, source_tag, status: 'completed', counts: { completed: 0 } };
  const incomplete = g(r.root, 'rev-parse', 'HEAD');
  w(r.root, file, JSON.stringify(complete));
  const before = g(r.root, 'status', '--porcelain=v1');
  assert.match(open().json.error, /完了 \(completed\) の記録が必要/);
  assert.equal(g(r.root, 'status', '--porcelain=v1'), before);
  assert.equal(g(r.root, 'rev-parse', 'HEAD'), incomplete);
  assert.equal(g(r.bare, 'rev-parse', 'main'), base);
  assert.equal(g(r.bare, 'for-each-ref', 'refs/heads/adopt/'), '');
  assert.deepEqual(r.gh().prs, []);
  const head = commitAll(r.root, 'chore: 乗り換えを完了する');
  const opened = r.run('open', r.root, '--branch', name);
  assert.equal(opened.code, 0, JSON.stringify(opened.json));
  assert.equal(opened.json.kind, 'adoption');
  checks(r, head, 'pass');
  const merged = r.run('merge', r.root, '--branch', name);
  assert.equal(merged.code, 0, JSON.stringify(merged.json));
  assert.equal(merged.json.branch_deleted, true);
  assert.equal(g(r.root, 'rev-parse', 'main^2'), head);
});

test('PR 作成後に先頭が未完了になった場合、CI が通っても取り込みと片付けを拒む', (t) => {
  const r = legacyRepo(t);
  const name = 'adopt/legacy';
  const file = '.distillery/adoption.json';
  const base = g(r.root, 'rev-parse', 'main');
  const open = () => r.run('open', r.root, '--branch', name);
  const merge = () => r.run('merge', r.root, '--branch', name);
  const record = beginAdoption(r);
  const { version, kind, source_tag } = record;
  const completed = { version, kind, source_tag, status: 'completed', counts: { completed: 0 } };
  const writeRecord = state => w(r.root, file, JSON.stringify(state));
  writeRecord(completed);
  commitAll(r.root, '乗り換えを完了する');
  assert.equal(open().code, 0);

  for (const progress of [false, true]) {
    if (progress) writeRecord(record);
    else fs.unlinkSync(path.join(r.root, file));
    const badHead = commitAll(r.root, 'PR の先頭を書き換える');
    g(r.root, 'push', '-q', 'origin', name);
    checks(r, badHead, 'pass');
    const before = D.readRecord(r.root, name);
    const denied = merge();
    assert.equal(denied.json.reason, 'adoption_not_completed');
    assert.match(denied.json.error, /完了 \(completed\) の記録が必要/);
    assert.equal(g(r.bare, 'rev-parse', 'main'), base);
    assert.equal(g(r.root, 'rev-parse', 'main'), base);
    assert.equal(g(r.root, 'rev-parse', 'HEAD'), badHead);
    assert.deepEqual(D.readRecord(r.root, name), before);
    assert.equal(r.gh().prs[0].state, 'OPEN');
    assert.ok(!r.gh().calls.some(c => c[0] === 'pr' && c[1] === 'merge'));
    // 旧スクリプト等で取り込み済みになっていた場合も、手元への反映と控えの削除を止める。
    r.setGh(s => Object.assign(s.prs[0], { state: 'MERGED', head: badHead }));
    assert.match(merge().json.error, /完了 \(completed\) の記録が必要/);
    assert.equal(g(r.root, 'rev-parse', 'main'), base);
    assert.deepEqual(D.readRecord(r.root, name), before);
    r.setGh(s => { s.prs[0].state = 'OPEN'; });
  }

  writeRecord(completed);
  const head = commitAll(r.root, '乗り換えを再度完了する');
  assert.equal(open().json.reason, 'adoption_remote_conflict', '控えにないリモートの先頭は上書きしない');
  g(r.bare, 'update-ref', LANDING, D.readRecord(r.root, name).head, g(r.bare, 'rev-parse', LANDING));
  assert.equal(open().code, 0);
  // GitHub での取り込み後、片付け前に中断した状態を作る。
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head], { cwd: r.root, env: r.env });
  const resumed = merge();
  assert.equal(resumed.code, 0, JSON.stringify(resumed.json));
  assert.equal(resumed.json.already, true);
  assert.equal(g(r.root, 'rev-parse', 'main^2'), head);
  assert.deepEqual(JSON.parse(g(r.root, 'show', `main:${file}`)), completed);
  assert.equal(D.readRecord(r.root, name), null);
});

function finishAdoption(r) {
  assert.equal(runAdoption(r, 'update', '--step', '10').code, 0);
  const result = runAdoption(r, 'finish', '--counts', '{"completed":0}');
  assert.equal(result.code, 0, JSON.stringify(result));
  return g(r.root, 'rev-parse', 'HEAD');
}

test('PR の控えを失いリモートで取り込みとブランチ削除が済んでも、検出して片付けられる', (t) => {
  const r = legacyRepo(t);
  const { source_tag } = beginAdoption(r);
  const head = finishAdoption(r);
  const open = () => r.run('open', r.root, '--branch', 'adopt/legacy');
  r.setGh(s => { s.interruptCreate = true; });
  assert.equal(open().code, 1);
  assert.equal(D.readRecord(r.root, 'adopt/legacy').status, 'creating');
  assert.equal(D.readRecord(r.root, 'adopt/legacy').head, head);
  D.removeRecord(r.root, 'adopt/legacy');
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head], { cwd: r.root, env: r.env });
  g(r.bare, 'update-ref', '-d', LANDING, head);
  const before = g(r.root, 'show-ref');
  const detected = runAdoption(r, 'detect');
  assert.equal(runAdoption(r, 'abort').code, 1);
  assert.equal(detected.next, 'cleanup');
  assert.equal(g(r.root, 'show-ref'), before);
  assert.throws(() => g(r.root, 'cat-file', '-e', g(r.bare, 'rev-parse', 'main')));
  assert.equal(open().json.reason, 'adoption_already_merged');
  assert.equal(r.run('status', r.root, '--branch', 'adopt/legacy').json.prs[0].state, 'merged');
  assert.equal(r.run('wait', r.root, '--branch', 'adopt/legacy').json.state, 'merged');
  const cleaned = r.run('merge', r.root, '--branch', 'adopt/legacy');
  assert.equal(cleaned.code, 0, JSON.stringify(cleaned.json));
  assert.equal(g(r.root, 'rev-parse', 'main'), g(r.bare, 'rev-parse', 'main'));
  assert.equal(g(r.root, 'for-each-ref', LANDING, `refs/tags/${source_tag}`), '');
  assert.equal(runAdoption(r, 'detect').action, 'normal');
});

test('控えが作成途中なら push を再試行し、作成直後の PR を再利用する', (t) => {
  const r = legacyRepo(t);
  const name = 'adopt/legacy';
  beginAdoption(r);
  const head = finishAdoption(r);
  const hook = path.join(r.root, '.git/hooks/pre-push');
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const open = () => r.run('open', r.root, '--branch', name);
  assert.equal(open().code, 1);
  assert.equal(D.readRecord(r.root, name).head, head);
  assert.equal(g(r.bare, 'for-each-ref', LANDING), '');
  assert.equal(r.run('wait', r.root, '--branch', name).json.state, 'needs_push');
  assert.equal(r.run('merge', r.root, '--branch', name).json.reason, 'needs_push');
  fs.unlinkSync(hook);
  r.setGh(s => { s.interruptCreate = true; });
  assert.equal(open().code, 1);
  assert.equal(D.readRecord(r.root, name).status, 'creating');
  assert.equal(r.run('forget', r.root, '--branch', name).json.reason, 'adoption_remote_conflict');
  const reopened = open();
  assert.equal(reopened.code, 0, JSON.stringify(reopened.json));
  assert.equal(reopened.json.created, false);
  assert.equal(reopened.json.pushed, 'unchanged');
  assert.equal(reopened.json.number, 1);
  assert.equal(r.gh().prs.length, 1);
});

test('再試行は控えにない完了 commit を上書きせず、PR の片付けは出所不明の同名ブランチを残す', (t) => {
  const r = legacyRepo(t);
  beginAdoption(r);
  const head = finishAdoption(r);
  const open = () => r.run('open', r.root, '--branch', 'adopt/legacy');
  assert.equal(open().code, 0);
  w(r.root, 'new.txt', '変更\n');
  const moved = commitAll(r.root, '別経路で送った commit');
  g(r.root, 'push', '-q', 'origin', `${moved}:${LANDING}`);
  assert.equal(open().json.reason, 'adoption_remote_conflict');
  assert.equal(g(r.bare, 'rev-parse', LANDING), moved);
  g(r.bare, 'update-ref', LANDING, head, moved);
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head], { cwd: r.root, env: r.env });
  D.removeRecord(r.root, 'adopt/legacy');
  const cleaned = r.run('merge', r.root, '--branch', 'adopt/legacy');
  assert.equal(cleaned.code, 0, JSON.stringify(cleaned.json));
  assert.equal(cleaned.json.remote_branch, 'kept_unknown');
  assert.equal(cleaned.json.branch_deleted, false);
  assert.equal(g(r.bare, 'rev-parse', LANDING), head);
  assert.equal(g(r.root, 'rev-parse', LANDING), moved);
  assert.equal(runAdoption(r, 'detect').action, 'normal');
});

test('控えが無ければ、初回 push で自分の開始・完了 commit を指す同名ブランチも断る', (t) => {
  const r = legacyRepo(t);
  beginAdoption(r);
  const initial = g(r.root, 'rev-parse', 'HEAD');
  const completed = finishAdoption(r);
  for (const head of [initial, completed]) {
    g(r.root, 'push', '-q', 'origin', `${head}:${LANDING}`);
    assert.equal(r.run('open', r.root, '--branch', 'adopt/legacy').json.reason, 'adoption_remote_conflict');
    assert.equal(g(r.bare, 'rev-parse', LANDING), head);
  }
  g(r.bare, 'update-ref', '-d', LANDING, completed);
  assert.equal(r.run('open', r.root, '--branch', 'adopt/legacy').json.pushed, 'new');
});

test('check・status・wait は、origin/main がリンクの場合に fetch を止める', () => {
  const r = makeRepo();
  const name = 'feature/book-room';
  branch(r.root, name);
  assert.equal(r.run('open', r.root, '--branch', name).code, 0);
  const before = g(r.root, 'rev-parse', 'main');
  const newer = advanceOriginMain(r);
  g(r.root, 'symbolic-ref', 'refs/remotes/origin/main', 'refs/heads/main');
  for (const args of [['check', r.root], ['status', r.root, '--branch', name],
    ['wait', r.root, '--branch', name, '--timeout', '0']]) {
    assert.match(r.run(...args).json.error ?? '', /別の参照/, args[0]);
    assert.equal(g(r.root, 'rev-parse', 'main'), before);
  }
  g(r.root, 'symbolic-ref', '--delete', 'refs/remotes/origin/main');
  assert.equal(r.run('check', r.root).json.origin_main, newer);
});

test('無関係な同名ブランチでは削除を案内せず、末尾だけが一致する参照は無視する', (t) => {
  const r = legacyRepo(t);
  const start = g(r.root, 'rev-parse', 'main');
  g(r.bare, 'update-ref', `refs/heads/archive/${LANDING}`, start);
  beginAdoption(r);
  finishAdoption(r);
  g(r.bare, 'update-ref', LANDING, start);
  const denied = runAdoption(r, 'abort');
  assert.match(denied.errors[0], /持ち主と用途/);
  assert.doesNotMatch(denied.errors[0], /ブランチを消して/);
  g(r.bare, 'update-ref', '-d', LANDING, start);
  assert.equal(runAdoption(r, 'abort').action, 'aborted');
});

test('PR 本文の準備に失敗しても push せず、以前の本文名を使ったリンクは上書きしない', (t) => {
  const r = legacyRepo(t);
  beginAdoption(r);
  finishAdoption(r);
  const dir = D.recordsDir(r.root);
  const victim = path.join(path.dirname(r.root), 'personal.md');
  fs.writeFileSync(victim, '個人用の本文\n');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.writeFileSync(dir, 'フォルダを作れない\n');
  const open = () => r.run('open', r.root, '--branch', 'adopt/legacy');
  assert.equal(open().code, 1);
  assert.equal(g(r.bare, 'for-each-ref', LANDING), '');
  fs.unlinkSync(dir);
  fs.mkdirSync(dir);
  const record = D.recordPath(r.root, 'adopt/legacy');
  fs.symlinkSync(victim, record);
  assert.equal(open().code, 1);
  assert.equal(g(r.bare, 'for-each-ref', LANDING), '');
  fs.unlinkSync(record);
  if (process.getuid?.() !== 0) {
    fs.chmodSync(dir, 0o500);
    try {
      assert.match(open().json.error, /EACCES/);
      assert.equal(g(r.bare, 'for-each-ref', LANDING), '');
    } finally { fs.chmodSync(dir, 0o700); }
  }
  const oldFile = path.join(dir, 'adopt__legacy.body.md');
  fs.symlinkSync(victim, oldFile);
  assert.equal(open().code, 0);
  assert.equal(fs.readFileSync(victim, 'utf8'), '個人用の本文\n');
  assert.equal(fs.readlinkSync(oldFile), victim);
});

test('開始と最初の PR はリモートの同名ブランチを保護する', (t) => {
  const r = legacyRepo(t);
  const start = g(r.root, 'rev-parse', 'main');
  g(r.bare, 'update-ref', LANDING, start);
  const refs = g(r.root, 'show-ref');
  const denied = runAdoption(r, 'begin');
  assert.equal(denied.code, 1);
  assert.match(denied.errors[0], /origin.*adopt\/legacy/);
  assert.equal(g(r.root, 'show-ref'), refs);
  g(r.bare, 'update-ref', '-d', LANDING);
  g(r.bare, 'symbolic-ref', LANDING, 'refs/heads/unborn-target');
  assert.match(runAdoption(r, 'begin').errors[0], /origin.*adopt\/legacy/);
  g(r.bare, 'symbolic-ref', '--delete', LANDING);
  beginAdoption(r);
  const head = finishAdoption(r);
  const open = () => r.run('open', r.root, '--branch', 'adopt/legacy');
  g(r.bare, 'symbolic-ref', LANDING, 'refs/heads/unborn-target');
  assert.equal(open().json.reason, 'adoption_remote_conflict');
  assert.equal(g(r.bare, 'for-each-ref', 'refs/heads/unborn-target'), '');
  g(r.bare, 'symbolic-ref', '--delete', LANDING);
  g(r.bare, 'update-ref', LANDING, start);
  assert.equal(open().json.reason, 'adoption_remote_conflict');
  assert.equal(g(r.bare, 'rev-parse', LANDING), start);
  assert.deepEqual(r.gh().prs, []);
  g(r.bare, 'update-ref', '-d', LANDING);
  assert.equal(open().json.pushed, 'new');
  assert.equal(g(r.bare, 'rev-parse', LANDING), head);
  assert.equal(open().json.pushed, 'unchanged', '控えと同じ先頭なら再開できる');
  w(r.root, 'adopted.md', '# 乗り換えの補足\n');
  const updated = commitAll(r.root, '乗り換えを補足する');
  assert.equal(open().json.pushed, 'updated');
  assert.equal(g(r.bare, 'rev-parse', LANDING), updated);
  const merge = () => r.run('merge', r.root, '--branch', 'adopt/legacy');
  checks(r, updated, 'pass');
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', updated], { cwd: r.root, env: r.env });
  g(r.bare, 'update-ref', LANDING, start, updated);
  g(r.root, 'switch', 'main');
  g(r.root, 'update-ref', LANDING, start, updated);
  const cleaned = merge();
  assert.equal(cleaned.code, 0, JSON.stringify(cleaned.json));
  assert.equal(cleaned.json.remote_branch, 'kept_moved');
  assert.equal(cleaned.json.branch_deleted, false);
  assert.equal(g(r.bare, 'rev-parse', LANDING), start);
  assert.equal(g(r.root, 'rev-parse', LANDING), start);
});

test('片付け時にリモートの作業ブランチが別の参照を指していれば、先頭が同じでも削除しない', (t) => {
  const r = legacyRepo(t);
  beginAdoption(r);
  const head = finishAdoption(r);
  const open = r.run('open', r.root, '--branch', 'adopt/legacy');
  assert.equal(open.code, 0, JSON.stringify(open.json));
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head], { cwd: r.root, env: r.env });
  const other = 'refs/heads/keep-adoption';
  g(r.bare, 'update-ref', other, head);
  g(r.bare, 'symbolic-ref', LANDING, other);
  const cleaned = r.run('merge', r.root, '--branch', 'adopt/legacy');
  assert.equal(cleaned.code, 0, JSON.stringify(cleaned.json));
  assert.equal(cleaned.json.remote_branch, 'kept_unknown');
  assert.equal(g(r.bare, 'rev-parse', other), head);
  assert.equal(g(r.bare, 'symbolic-ref', LANDING), other);
});

test('リモートを読めなくても開始でき、接続が戻るまで PR 作成と取りやめを止める', (t) => {
  const r = legacyRepo(t);
  g(r.root, 'remote', 'set-url', 'origin', path.join(r.bare, 'missing'));
  beginAdoption(r);
  finishAdoption(r);
  assert.equal(r.run('open', r.root, '--branch', 'adopt/legacy').code, 1);
  assert.match(runAdoption(r, 'abort').errors[0], /読めな/);
  g(r.root, 'remote', 'remove', 'origin');
  assert.equal(r.run('open', r.root, '--branch', 'adopt/legacy').json.reason, 'no_origin');
  assert.equal(runAdoption(r, 'abort').action, 'aborted');
});

test('リモートの接続を待つ間も、控えのない乗り換えを手元で取り込める', (t) => {
  const r = legacyRepo(t);
  g(r.root, 'remote', 'set-url', 'origin', path.join(r.bare, 'missing'));
  const state = beginAdoption(r);
  const head = finishAdoption(r);
  assert.equal(runAdoption(r, 'abort').code, 1);
  const result = runAdoption(r, 'integrate');
  assert.equal(result.action, 'integrated', JSON.stringify(result));
  assert.equal(g(r.root, 'rev-parse', 'main'), head);
  assert.equal(g(r.root, 'rev-parse', LANDING), head);
  assert.equal(g(r.root, 'rev-parse', state.source_tag), state.start_commit);
});

test('PR 作成直後に控えが無くても、リモートにブランチがある間は取りやめを止める', (t) => {
  const r = legacyRepo(t);
  beginAdoption(r);
  finishAdoption(r);
  const opened = r.run('open', r.root, '--branch', 'adopt/legacy');
  assert.equal(opened.code, 0, JSON.stringify(opened.json));
  D.removeRecord(r.root, 'adopt/legacy');
  const refs = g(r.root, 'show-ref');
  const denied = runAdoption(r, 'abort');
  assert.equal(denied.code, 1);
  assert.match(denied.errors[0], /PR を閉じ/);
  assert.equal(g(r.root, 'show-ref'), refs);
  g(r.root, 'remote', 'set-url', 'origin', path.join(r.bare, 'missing'));
  assert.match(runAdoption(r, 'abort').errors[0], /読めな/);
  assert.equal(g(r.root, 'show-ref'), refs);
  g(r.root, 'remote', 'set-url', 'origin', r.bare);
  r.setGh(s => { s.prs[0].state = 'CLOSED'; });
  g(r.bare, 'update-ref', '-d', LANDING);
  assert.equal(runAdoption(r, 'abort').action, 'aborted');
});

test('取りやめの印を付けた後は起動から取りやめに戻り、PR と取り込みを止める', (t) => {
  const r = legacyRepo(t);
  g(r.root, 'config', 'core.hooksPath', 'original');
  const state = beginAdoption(r);
  const head = finishAdoption(r);
  g(r.root, 'config', 'core.hooksPath', 'changed');
  const tagger = g(r.root, 'var', 'GIT_COMMITTER_IDENT');
  const marker = execFileSync('git', ['mktag'], { cwd: r.root, encoding: 'utf8',
    input: `object ${state.start_commit}\ntype commit\ntag distillery2/adoption-abort\ntagger ${tagger}\n\n${head}\n` }).trim();
  g(r.root, 'update-ref', MARKER, marker);
  for (const point of ['切り替え前', 'main に復帰', 'ブランチ削除済み']) {
    assert.equal(runAdoption(r, 'detect').next, 'abort', point);
    for (const op of ['begin', 'update', 'finish', 'integrate']) {
      assert.match(runAdoption(r, op).errors[0], /取りやめ/, point);
    }
    for (const op of ['open', 'merge']) {
      assert.equal(r.run(op, r.root, '--branch', 'adopt/legacy').json.reason, 'adoption_aborting', point);
    }
    if (point === '切り替え前') g(r.root, 'switch', '-q', 'main');
    if (point === 'main に復帰') g(r.root, 'update-ref', '-d', LANDING, head);
  }
  assert.equal(runAdoption(r, 'abort').action, 'aborted');
  assert.equal(g(r.root, 'config', 'core.hooksPath'), 'original');
  assert.equal(g(r.root, 'for-each-ref', 'refs/distillery2/', 'refs/tags/distillery2/', 'refs/heads/adopt/'), '');
  assert.equal(runAdoption(r, 'detect').action, 'adopt');
});

test('merge: 土台が今の origin/main の先頭でなければ、CI が通っていても取り込まずに「載せ直しが要る」を返す', () => {
  const r = makeRepo();
  const head = branch(r.root, 'feature/book-room');
  r.run('open', r.root, '--branch', 'feature/book-room');
  checks(r, head, 'pass');
  const main = advanceOriginMain(r);
  assert.equal(r.run('status', r.root).json.prs[0].state, 'behind');
  const m = r.run('merge', r.root, '--branch', 'feature/book-room');
  assert.equal(m.code, 5);
  assert.deepEqual({ reason: m.json.reason, merged: m.json.merged, main: m.json.main, kind: m.json.kind }, { reason: 'rebase_needed', merged: false, main, kind: 'feature' });
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/main'), main, '取り込んでいない');
  assert.ok(!r.gh().calls.some((c) => c[1] === 'merge'));
  assert.ok(D.readRecord(r.root, 'feature/book-room'), '控えは残る');
});

test('merge: 取り込み済みの PR (人が取り込んだ・前の起動が取り込んだ直後に止まった) は、手元の片付けだけを行う', () => {
  const r = makeRepo();
  const head = branch(r.root, 'main-work/reopen-book-room', 'docs/x.md', 'impl(book-room): reopen');
  r.run('open', r.root, '--branch', 'main-work/reopen-book-room', '--from-commit', 'main-work/reopen-book-room');
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head], { env: r.env });
  const st = r.run('status', r.root).json.prs[0];
  assert.equal(st.state, 'merged');
  assert.equal(st.merge_commit, g(r.bare, 'rev-parse', 'refs/heads/main'));
  const before = r.gh().calls.filter((c) => c[1] === 'merge').length;
  const m = r.run('merge', r.root, '--branch', 'main-work/reopen-book-room');
  assert.equal(m.code, 0, JSON.stringify(m.json));
  assert.deepEqual({ merged: m.json.merged, already: m.json.already, kind: m.json.kind }, { merged: true, already: true, kind: 'main-work' });
  assert.equal(r.gh().calls.filter((c) => c[1] === 'merge').length, before, 'もう一度は取り込まない');
  assert.equal(g(r.root, 'rev-parse', 'main'), g(r.bare, 'rev-parse', 'refs/heads/main'));
  assert.equal(g(r.root, 'for-each-ref', '--format=%(refname)', 'refs/heads/main-work/'), '');
  assert.deepEqual(D.readRecords(r.root), []);
});

test('merge: 取り込み済みでも、作業ブランチに追跡済みの変更があれば片付けずに止まり、直した後に同じコマンドで終わる', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  checks(r, head, 'pass');
  g(r.root, 'switch', '-q', 'upstream/i1');
  w(r.root, 'a.txt', 'dirty\n');
  const m = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.equal(m.code, 1);
  assert.deepEqual({ merged: m.json.merged, reason: m.json.reason }, { merged: true, reason: 'local_dirty' });
  assert.ok(D.readRecord(r.root, 'upstream/i1'), '控えは残る (次の起動が片付けを続ける)');
  g(r.root, 'checkout', '--', 'a.txt');
  const again = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.deepEqual({ code: again.code, already: again.json.already }, { code: 0, already: true });
  assert.equal(g(r.root, 'rev-parse', 'main'), g(r.bare, 'rev-parse', 'refs/heads/main'));
});

test('上書きの push は、機能の作業ブランチが最後に push した commit のままのときだけ (main とほかのブランチには使わない)', () => {
  const r = makeRepo();
  const first = branch(r.root, 'feature/book-room');
  r.run('open', r.root, '--branch', 'feature/book-room');
  // 載せ直して commit の ID が変わった
  g(r.root, 'switch', '-q', 'feature/book-room');
  g(r.root, 'commit', '-q', '--amend', '-m', 'impl(book-room): delivered\n\n載せ直し');
  const second = g(r.root, 'rev-parse', 'HEAD');
  g(r.root, 'switch', '-q', 'main');
  assert.notEqual(second, first);
  const o = r.run('open', r.root, '--branch', 'feature/book-room');
  assert.deepEqual({ code: o.code, pushed: o.json.pushed, created: o.json.created, head: o.json.head }, { code: 0, pushed: 'forced', created: false, head: second });
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/feature/book-room'), second);
  // origin の作業ブランチを、ほかの人が動かしていた: 上書きしない
  g(r.bare, 'update-ref', 'refs/heads/feature/book-room', first);
  g(r.root, 'switch', '-q', 'feature/book-room');
  g(r.root, 'commit', '-q', '--amend', '-m', 'impl(book-room): delivered\n\nもう一度');
  g(r.root, 'switch', '-q', 'main');
  const refused = r.run('open', r.root, '--branch', 'feature/book-room');
  assert.equal(refused.code, 1);
  assert.equal(refused.json.reason, 'diverged');
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/feature/book-room'), first);
  // 機能の作業ブランチ以外は、控えどおりでも上書きしない (段ごとの commit の ID を変えない)
  const up = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  g(r.root, 'switch', '-q', 'upstream/i1');
  g(r.root, 'commit', '-q', '--amend', '-m', 'decide: feedback (書き換え)');
  g(r.root, 'switch', '-q', 'main');
  const up2 = r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  assert.equal(up2.code, 1);
  assert.match(up2.json.error, /上書きの push は機能の作業ブランチ/);
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/upstream/i1'), up);
});

test('閉じられた PR: status は closed、merge は取り込まない。forget で控えを消せる', () => {
  const r = makeRepo();
  branch(r.root, 'feature/book-room');
  r.run('open', r.root, '--branch', 'feature/book-room');
  r.setGh((s) => { s.prs[0].state = 'CLOSED'; s.prs[0].head = 'x'; });
  assert.equal(r.run('status', r.root).json.prs[0].state, 'closed');
  const m = r.run('merge', r.root, '--branch', 'feature/book-room');
  assert.equal(m.code, 5);
  assert.equal(m.json.reason, 'closed');
  assert.deepEqual(r.run('forget', r.root, '--branch', 'feature/book-room').json, { ok: true, action: 'forget', branch: 'feature/book-room', removed: true });
  assert.deepEqual(D.readRecords(r.root), []);
  assert.ok(g(r.root, 'rev-parse', 'feature/book-room'), '作業ブランチは消さない');
});

test('wait: CI が終わるまで待つ。時間切れなら待ちのまま返し、終わっていればすぐ返す', () => {
  const r = makeRepo();
  const head = branch(r.root, 'foundation/bootstrap', 'docs/rules/index.md', 'foundation: rules, tests, config');
  r.run('open', r.root, '--branch', 'foundation/bootstrap', '--from-commit', 'foundation/bootstrap');
  const t = r.run('wait', r.root, '--branch', 'foundation/bootstrap', '--timeout', '0', '--interval', '0');
  assert.deepEqual({ code: t.code, timed_out: t.json.timed_out, state: t.json.state, kind: t.json.kind }, { code: 0, timed_out: true, state: 'ci_pending', kind: 'foundation' });
  checks(r, head, 'pass');
  const done = r.run('wait', r.root, '--branch', 'foundation/bootstrap');
  assert.deepEqual({ timed_out: done.json.timed_out, state: done.json.state }, { timed_out: false, state: 'ci_passed' });
  assert.equal(r.run('wait', r.root, '--branch', 'feature/none').code, 2);
});

test('取り込み先が main でない PR (作った後に変えられた) は取り込まない: status は wrong_base、merge は exit 5 で止まる (外部レビュー 指摘 1)', () => {
  const r = makeRepo();
  const head = branch(r.root, 'feature/book-room');
  r.run('open', r.root, '--branch', 'feature/book-room');
  checks(r, head, 'pass');
  const mainBefore = g(r.bare, 'rev-parse', 'refs/heads/main');
  // 人が gh pr edit --base で取り込み先を変えた
  r.setGh((s) => { s.prs[0].base = 'develop'; });
  const st = r.run('status', r.root).json.prs[0];
  assert.deepEqual({ state: st.state, pr_base: st.pr_base }, { state: 'wrong_base', pr_base: 'develop' }, 'CI が通っていても、取り込める状態にしない');
  const w = r.run('wait', r.root, '--branch', 'feature/book-room');
  assert.deepEqual({ timed_out: w.json.timed_out, state: w.json.state }, { timed_out: false, state: 'wrong_base' }, '待ち続けない');
  const m = r.run('merge', r.root, '--branch', 'feature/book-room');
  assert.equal(m.code, 5, JSON.stringify(m.json));
  assert.deepEqual({ reason: m.json.reason, merged: m.json.merged, pr_base: m.json.pr_base }, { reason: 'wrong_base', merged: false, pr_base: 'develop' });
  assert.match(m.json.error, /取り込み先が main でない \(今の取り込み先: develop\)/);
  assert.ok(!r.gh().calls.some((c) => c[1] === 'merge'), 'gh pr merge を呼ばない');
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/main'), mainBefore);
  assert.ok(D.readRecord(r.root, 'feature/book-room'), '控えは残る');
  // 別のブランチへ取り込み済みの PR も、main への取り込みとして片付けない (作業ブランチと控えを消さない)
  r.setGh((s) => { Object.assign(s.prs[0], { state: 'MERGED', head, mergeCommit: head }); });
  assert.equal(r.run('status', r.root).json.prs[0].state, 'wrong_base');
  const merged = r.run('merge', r.root, '--branch', 'feature/book-room');
  assert.deepEqual({ code: merged.code, reason: merged.json.reason }, { code: 5, reason: 'wrong_base' });
  assert.equal(g(r.root, 'rev-parse', 'feature/book-room'), head, '手元の作業ブランチは消さない');
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/feature/book-room'), head, 'origin の作業ブランチも消さない');
  // 取り込み先を main に戻せば、取り込める
  r.setGh((s) => { Object.assign(s.prs[0], { state: 'OPEN', base: 'main', mergeCommit: null }); delete s.prs[0].head; });
  assert.equal(r.run('status', r.root).json.prs[0].state, 'ci_passed');
  assert.equal(r.run('merge', r.root, '--branch', 'feature/book-room').code, 0);
});

test('CI が全部飛ばされた (skipping だけ) PR は、通った扱いにしない: status は ci_skipped、merge は取り込まない (外部レビュー 指摘 2)', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'skipping' }, { name: 'docs', bucket: 'skipping' }]; });
  const st = r.run('status', r.root).json.prs[0];
  assert.equal(st.state, 'ci_skipped');
  assert.deepEqual({ total: st.checks.total, passed: st.checks.passed, skipped: st.checks.skipped }, { total: 2, passed: 0, skipped: 2 });
  const w = r.run('wait', r.root, '--branch', 'upstream/i1');
  assert.deepEqual({ timed_out: w.json.timed_out, state: w.json.state }, { timed_out: false, state: 'ci_skipped' }, '結果は変わらないので待ち続けない');
  const m = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.equal(m.code, 5);
  assert.deepEqual({ reason: m.json.reason, merged: m.json.merged }, { reason: 'ci_skipped', merged: false });
  assert.ok(!r.gh().calls.some((c) => c[1] === 'merge'));
  // 1 件でも通ったものがあれば、飛ばされたものが混ざっていても通る。飛ばされたものは「通った」に数えない
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass' }, { name: 'docs', bucket: 'skipping' }]; });
  const ok = r.run('status', r.root).json.prs[0];
  assert.deepEqual({ state: ok.state, passed: ok.checks.passed, skipped: ok.checks.skipped }, { state: 'ci_passed', passed: 1, skipped: 1 });
  // 飛ばされたものと途中のものだけなら、まだ待つ
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pending' }, { name: 'docs', bucket: 'skipping' }]; });
  assert.equal(r.run('status', r.root).json.prs[0].state, 'ci_pending');
});

test('取り込んだ後の origin の作業ブランチは、先頭が取り込んだ commit のままのときだけ消す。commit が足されていたら消さずに結果に出す (外部レビュー 指摘 3)', () => {
  const r = makeRepo();
  const head = branch(r.root, 'main-work/reopen-book-room', 'docs/x.md', 'impl(book-room): reopen');
  r.run('open', r.root, '--branch', 'main-work/reopen-book-room', '--from-commit', 'main-work/reopen-book-room');
  // 取り込まれた後、片付けの前に、ほかの人が同じブランチへ commit を足した
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head], { env: r.env });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-pr-other-'));
  g(other, 'clone', '-q', '-b', 'main-work/reopen-book-room', r.bare, 'c');
  const c = path.join(other, 'c');
  g(c, 'config', 'user.email', 'o@example.com');
  g(c, 'config', 'user.name', 'o');
  w(c, 'late.txt', 'まだ取り込まれていない作業\n');
  const late = commitAll(c, 'late work');
  g(c, 'push', '-q', 'origin', 'main-work/reopen-book-room');
  const m = r.run('merge', r.root, '--branch', 'main-work/reopen-book-room');
  assert.equal(m.code, 0, JSON.stringify(m.json));
  assert.deepEqual({ merged: m.json.merged, already: m.json.already, remote_branch_deleted: m.json.remote_branch_deleted, remote_branch: m.json.remote_branch, remote_branch_head: m.json.remote_branch_head },
    { merged: true, already: true, remote_branch_deleted: false, remote_branch: 'kept_moved', remote_branch_head: late });
  assert.match(m.json.remote_branch_note, /取り込んだ後に commit が足されているので消さない/);
  assert.equal(g(r.bare, 'rev-parse', 'refs/heads/main-work/reopen-book-room'), late, 'origin の作業ブランチと、足された commit が残る');
  assert.equal(m.json.branch_deleted, true, '手元の作業ブランチ (取り込み済み) は片付ける');
  assert.deepEqual(D.readRecords(r.root), []);
  // 先頭が取り込んだ commit のままなら消す。もう origin に無いときも、片付いた扱い
  const r2 = makeRepo();
  const head2 = branch(r2.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r2.run('open', r2.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  checks(r2, head2, 'pass');
  const m2 = r2.run('merge', r2.root, '--branch', 'upstream/i1');
  assert.deepEqual({ code: m2.code, remote_branch_deleted: m2.json.remote_branch_deleted, remote_branch: m2.json.remote_branch }, { code: 0, remote_branch_deleted: true, remote_branch: 'deleted' });
  assert.equal(g(r2.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/upstream/'), '');
  const r3 = makeRepo();
  const head3 = branch(r3.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r3.run('open', r3.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  execFileSync(FAKE_GH, ['pr', 'merge', '1', '--merge', '--match-head-commit', head3], { env: r3.env });
  g(r3.bare, 'update-ref', '-d', 'refs/heads/upstream/i1'); // GitHub の「取り込んだらブランチを消す」設定
  const m3 = r3.run('merge', r3.root, '--branch', 'upstream/i1');
  assert.deepEqual({ code: m3.code, remote_branch_deleted: m3.json.remote_branch_deleted, remote_branch: m3.json.remote_branch }, { code: 0, remote_branch_deleted: true, remote_branch: 'absent' });
});

test('一括チェックを呼ぶ CI が今の先頭の commit で通っていなければ取り込まない: ほかの CI が通っていても、飛ばされていれば ci_skipped (外部レビュー 2 回目 指摘 1)', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  const st = () => r.run('status', r.root).json.prs[0];
  // 一括チェックの CI (workflow: ci) は飛ばされ、関係のない軽い CI (workflow: labeler) だけが通った
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'skipping', workflow: 'ci' }, { name: 'label', bucket: 'pass', workflow: 'labeler' }]; });
  const skipped = st();
  assert.equal(skipped.state, 'ci_skipped');
  assert.deepEqual({ required_workflows: skipped.checks.required_workflows, required_total: skipped.checks.required_total, required_passed: skipped.checks.required_passed, passed: skipped.checks.passed }, { required_workflows: ['ci'], required_total: 1, required_passed: 0, passed: 1 });
  const m = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.deepEqual({ code: m.code, reason: m.json.reason, merged: m.json.merged }, { code: 5, reason: 'ci_skipped', merged: false });
  assert.ok(!r.gh().calls.some((c) => c[1] === 'merge'));
  // ほかの CI の結果だけが先に出て、一括チェックの CI の結果がまだ無い: 待つ
  r.setGh((s) => { s.checks[head] = [{ name: 'label', bucket: 'pass', workflow: 'labeler' }]; });
  const early = st();
  assert.deepEqual({ state: early.state, required_total: early.checks.required_total }, { state: 'ci_pending', required_total: 0 });
  assert.match(early.checks.note, /一括チェックを呼ぶ job \(ci \/ check\) の結果が、まだ 1 件も無い/);
  // 一括チェックの CI が通れば、取り込める (ほかの CI が飛ばされていてもよい)
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass', workflow: 'ci' }, { name: 'label', bucket: 'skipping', workflow: 'labeler' }]; });
  assert.equal(st().state, 'ci_passed');
  assert.equal(r.run('merge', r.root, '--branch', 'upstream/i1').code, 0);
});

test('一括チェックを呼ぶ CI の定義は、PR の先頭の commit から読む。名前が無ければファイルのパスで照合し、定義が無ければ取り込まずに止まる (外部レビュー 2 回目 指摘 1)', () => {
  // 定義に name が無い: CI の結果の workflow の欄は、定義のファイルのパス
  const r = makeRepo({ ci: false });
  w(r.root, '.github/workflows/checks.yml', 'on: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci\n');
  commitAll(r.root, 'ci');
  g(r.root, 'push', '-q', 'origin', 'main');
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass', workflow: 'ci' }]; });
  assert.equal(r.run('status', r.root).json.prs[0].state, 'ci_pending', '名前の違う CI が通っても、通った扱いにしない');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass', workflow: '.github/workflows/checks.yml' }]; });
  const ok = r.run('status', r.root).json.prs[0];
  assert.deepEqual({ state: ok.state, required_workflows: ok.checks.required_workflows }, { state: 'ci_passed', required_workflows: ['.github/workflows/checks.yml'] });
  // 一括チェックを呼ぶ定義が無い (echo するだけ・絞って呼ぶだけ・PR で起動しない): 何が通っても取り込まない
  for (const yml of [null,
    'name: ci\non: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo node scripts/check.mjs --mode ci\n',
    'name: ci\non: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci --only test\n',
    'name: ci\non: push\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci\n']) {
    const n = makeRepo({ ci: false });
    if (yml) { w(n.root, '.github/workflows/ci.yml', yml); commitAll(n.root, 'ci'); g(n.root, 'push', '-q', 'origin', 'main'); }
    const h = branch(n.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
    n.run('open', n.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
    checks(n, h, 'pass');
    const st = n.run('status', n.root).json.prs[0];
    assert.equal(st.state, 'no_check_ci', String(yml));
    assert.match(st.checks.note, /一括チェック \(node scripts\/check\.mjs --mode ci\) を絞らずに呼ぶ定義が無い/);
    const w2 = n.run('wait', n.root, '--branch', 'upstream/i1');
    assert.deepEqual({ timed_out: w2.json.timed_out, state: w2.json.state }, { timed_out: false, state: 'no_check_ci' }, '待ち続けない');
    const m = n.run('merge', n.root, '--branch', 'upstream/i1');
    assert.deepEqual({ code: m.code, reason: m.json.reason }, { code: 5, reason: 'no_check_ci' });
    assert.ok(!n.gh().calls.some((c) => c[1] === 'merge'));
  }
  // 作業ブランチが定義を足した PR は、その定義 (先頭の commit のもの) で照合する
  const add = makeRepo({ ci: false });
  g(add.root, 'switch', '-q', '-c', 'foundation/bootstrap');
  w(add.root, '.github/workflows/ci.yml', CI_YML);
  const fh = commitAll(add.root, 'foundation: rules, tests, config');
  g(add.root, 'switch', '-q', 'main');
  add.run('open', add.root, '--branch', 'foundation/bootstrap', '--from-commit', 'foundation/bootstrap');
  checks(add, fh, 'pass');
  assert.equal(add.run('status', add.root).json.prs[0].state, 'ci_passed');
});

test('一括チェックを呼ぶ job そのものが通っていなければ取り込まない: 同じ定義の別の job の成功では通さない (外部レビュー 3 回目 指摘 1)', () => {
  // 一括チェックの job (表示名: 一括チェック) と、ラベル付けの job が同じ定義にある
  const r = makeRepo({ ci: false });
  w(r.root, '.github/workflows/ci.yml', 'name: ci\non: pull_request\njobs:\n  label:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo label\n  check:\n    name: 一括チェック\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm ci\n      - run: node scripts/check.mjs --mode ci\n');
  commitAll(r.root, 'ci');
  g(r.root, 'push', '-q', 'origin', 'main');
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  const st = () => r.run('status', r.root).json.prs[0];
  // 一括チェックの job は飛ばされ、同じ定義の label だけが通った
  r.setGh((s) => { s.checks[head] = [{ name: '一括チェック', bucket: 'skipping', workflow: 'ci' }, { name: 'label', bucket: 'pass', workflow: 'ci' }]; });
  const skipped = st();
  assert.equal(skipped.state, 'ci_skipped');
  assert.deepEqual({ required_jobs: skipped.checks.required_jobs, required_total: skipped.checks.required_total, required_passed: skipped.checks.required_passed }, { required_jobs: [{ workflow: 'ci', job: '一括チェック' }], required_total: 1, required_passed: 0 });
  assert.match(skipped.checks.note, /一括チェックを呼ぶ job \(ci \/ 一括チェック\) に、通ったものが 1 件も無い/);
  const m = r.run('merge', r.root, '--branch', 'upstream/i1');
  assert.deepEqual({ code: m.code, reason: m.json.reason }, { code: 5, reason: 'ci_skipped' });
  assert.ok(!r.gh().calls.some((c) => c[1] === 'merge'));
  // job の ID (check) と同じ名前の結果でも、表示名 (name) が別なら照合しない。別の定義の同じ名前の job も照合しない
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'pass', workflow: 'ci' }, { name: '一括チェック', bucket: 'pass', workflow: 'other' }]; });
  assert.deepEqual({ state: st().state, required_total: st().checks.required_total }, { state: 'ci_pending', required_total: 0 });
  // matrix の job は「<表示名> (<値>)」で出る。同じ job と見る
  r.setGh((s) => { s.checks[head] = [{ name: '一括チェック (20)', bucket: 'pass', workflow: 'ci' }, { name: 'label', bucket: 'skipping', workflow: 'ci' }]; });
  assert.equal(st().state, 'ci_passed');
  r.setGh((s) => { s.checks[head] = [{ name: '一括チェック', bucket: 'pass', workflow: 'ci' }, { name: 'label', bucket: 'pass', workflow: 'ci' }]; });
  assert.equal(st().state, 'ci_passed');
  // 条件の付いた job の呼び出しは、一括チェックを呼ぶ job に数えない (飛ばされても CI は通るため): 定義なしで止まる
  const cond = makeRepo({ ci: false });
  w(cond.root, '.github/workflows/ci.yml', "name: ci\non: pull_request\njobs:\n  label:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo label\n  check:\n    if: github.event.pull_request.base.ref == 'release'\n    runs-on: ubuntu-latest\n    steps:\n      - run: node scripts/check.mjs --mode ci\n");
  commitAll(cond.root, 'ci');
  g(cond.root, 'push', '-q', 'origin', 'main');
  const ch = branch(cond.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  cond.run('open', cond.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  cond.setGh((s) => { s.checks[ch] = [{ name: 'check', bucket: 'skipping', workflow: 'ci' }, { name: 'label', bucket: 'pass', workflow: 'ci' }]; });
  assert.equal(cond.run('status', cond.root).json.prs[0].state, 'no_check_ci');
});

test('控えのファイル名が重なる 2 つのブランチ: 後から開く PR は、先の控えを上書きせずに誤りで止まる (外部レビュー 3 回目 指摘 2)', () => {
  assert.equal(D.recordPath('/repo', 'main-work/a__b'), D.recordPath('/repo', 'main-work/a/b'), 'ファイル名の決め方は変えていない (重なる)');
  const r = makeRepo();
  branch(r.root, 'main-work/a/b', 'docs/x.md', 'impl(x): reopen');
  branch(r.root, 'main-work/a__b', 'docs/y.md', 'impl(y): reopen');
  const first = r.run('open', r.root, '--branch', 'main-work/a/b', '--from-commit', 'main-work/a/b');
  assert.equal(first.code, 0, JSON.stringify(first.json));
  const second = r.run('open', r.root, '--branch', 'main-work/a__b', '--from-commit', 'main-work/a__b');
  assert.equal(second.code, 1, JSON.stringify(second.json));
  assert.match(second.json.error, /PR の控えのファイル名が、別のブランチ \(main-work\/a\/b\) の控えと重なっている/);
  assert.deepEqual(D.readRecords(r.root).map((x) => [x.branch, x.number]), [['main-work/a/b', 1]], '先の PR の控えが残る (取り込み待ちの判定から消えない)');
  assert.equal(g(r.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/main-work/a__b'), '', '控えを書けないブランチは push しない');
  // 読む・書く・消すのどれも、別のブランチの控えを自分のものとして扱わない
  assert.throws(() => D.readRecord(r.root, 'main-work/a__b'), /控えと重なっている/);
  assert.throws(() => D.writeRecord(r.root, { branch: 'main-work/a__b', number: 9 }), /控えと重なっている/);
  assert.throws(() => D.removeRecord(r.root, 'main-work/a__b'), /控えと重なっている/);
  for (const cmd of ['wait', 'merge', 'forget']) assert.equal(r.run(cmd, r.root, '--branch', 'main-work/a__b').code, 1, cmd);
  assert.equal(D.readRecord(r.root, 'main-work/a/b').number, 1);
  // 先の PR を片付ければ、後のブランチで開ける
  r.run('forget', r.root, '--branch', 'main-work/a/b');
  assert.equal(r.run('open', r.root, '--branch', 'main-work/a__b', '--from-commit', 'main-work/a__b').code, 0);
});

// ---- 実地確認 T1 問題 6: CI が落ちたとき、落ちた手順のログの末尾を返す ----

const RUN_LINK = 'https://github.com/example/repo/actions/runs/44435989521/job/130001';
const CI_LOG = [
  ...Array.from({ length: 60 }, (_, i) => `check\t一括チェック\t2026-11-19T01:20:0${i % 10}.5283878Z 行 ${i + 1}`),
  'check\t一括チェック\t2026-11-19T01:20:10.7506577Z \u001b[31m機械チェック (ci): 16 pass / 2 fail / 0 skip\u001b[0m',
  'check\t一括チェック\t2026-11-19T01:20:10.7507390Z   FAIL [generate] rules',
  'check\t一括チェック\t2026-11-19T01:20:10.7570652Z ##[error]Process completed with exit code 1.',
  '',
].join('\n');

test('CI のログ: 全体の状態のファイル (pr-status.json) そのものが外を指す symlink でも、指す先のファイルを書き換えない', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }]; s.logs = { 'job:130001': CI_LOG }; });
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd2pr-outside-file-')), 'keep.json');
  fs.writeFileSync(outside, 'keep\n');
  const p = path.join(r.root, '.distillery/logs/pr-status.json');
  fs.rmSync(p, { force: true });
  fs.symlinkSync(outside, p);
  const status = r.run('status', r.root).json;
  assert.equal(status.prs[0].state, 'ci_failed');
  assert.match(status.file_error, /通常ファイル/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep\n');
  assert.equal(fs.readlinkSync(p), outside);
});

test('wait: 1 回の呼び出しの中で、ほかの CI が終わるまで照会を繰り返してから、落ちた状態とログの末尾を返す', () => {
  const r = makeRepo();
  const head = branch(r.root, 'foundation/bootstrap', 'stock/bin/stock', 'foundation: skeleton, tests, ci');
  r.run('open', r.root, '--branch', 'foundation/bootstrap', '--from-commit', 'foundation/bootstrap');
  const running = [{ name: 'check', bucket: 'fail', link: RUN_LINK }, { name: 'docs', bucket: 'pending' }];
  const finished = [{ name: 'check', bucket: 'fail', link: RUN_LINK }, { name: 'docs', bucket: 'pass' }];
  // 照会のたびに結果が進む (偽の gh の checksSeq): 2 回は回っている途中、3 回目で終わる
  r.setGh((s) => { s.checksSeq = { [head]: [running, running, finished] }; s.logs = { 'job:130001': CI_LOG }; s.calls = []; });
  const out = r.run('wait', r.root, '--branch', 'foundation/bootstrap', '--timeout', '60', '--interval', '0');
  assert.equal(out.code, 0, out.stderr);
  assert.deepEqual({ state: out.json.state, timed_out: out.json.timed_out, pending: out.json.checks.pending }, { state: 'ci_failed', timed_out: false, pending: 0 });
  assert.ok(out.json.checks.failing[0].log_tail);
  assert.ok(r.gh().calls.filter((c) => c[0] === 'pr' && c[1] === 'checks').length >= 3, '終わるまで照会を繰り返す');
});

test('wait: 落ちた CI があっても、ほかの CI が回っている間は待つ (実行が終わるまでログを取れない)。時間切れなら timed_out で、落ちた状態を返す', () => {
  const r = makeRepo();
  const head = branch(r.root, 'foundation/bootstrap', 'stock/bin/stock', 'foundation: skeleton, tests, ci');
  r.run('open', r.root, '--branch', 'foundation/bootstrap', '--from-commit', 'foundation/bootstrap');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }, { name: 'docs', bucket: 'pending' }]; });
  const running = r.run('wait', r.root, '--branch', 'foundation/bootstrap', '--timeout', '0').json;
  assert.deepEqual({ state: running.state, timed_out: running.timed_out, pending: running.checks.pending }, { state: 'ci_failed', timed_out: true, pending: 1 });
  // ほかの CI が終わったら、待たずに返す
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }, { name: 'docs', bucket: 'pass' }]; s.logs = { 'job:130001': CI_LOG }; });
  const done = r.run('wait', r.root, '--branch', 'foundation/bootstrap', '--timeout', '0').json;
  assert.deepEqual({ state: done.state, timed_out: done.timed_out }, { state: 'ci_failed', timed_out: false });
  assert.ok(done.checks.failing[0].log_tail);
});

test('status と wait: CI が落ちたら、落ちた手順のログの末尾を checks.failing[].log_tail に入れ、基盤の担当へ渡すファイルを書く', () => {
  const r = makeRepo();
  const head = branch(r.root, 'foundation/bootstrap', 'stock/bin/stock', 'foundation: skeleton, tests, ci');
  r.run('open', r.root, '--branch', 'foundation/bootstrap', '--from-commit', 'foundation/bootstrap');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }]; s.logs = { 'job:130001': CI_LOG }; });
  for (const out of [r.run('status', r.root).json.prs[0], r.run('wait', r.root, '--branch', 'foundation/bootstrap', '--timeout', '0').json]) {
    assert.equal(out.state, 'ci_failed');
    const f = out.checks.failing[0];
    assert.deepEqual({ name: f.name, link: f.link }, { name: 'check', link: RUN_LINK });
    const lines = f.log_tail.split('\n');
    assert.equal(lines.length, 40, '末尾 40 行まで');
    assert.equal(lines[lines.length - 1], 'check\t一括チェック\t##[error]Process completed with exit code 1.', '行ごとの時刻は落とす');
    assert.match(f.log_tail, /check\t一括チェック\t {2}FAIL \[generate\] rules/);
    assert.match(f.log_tail, /check\t一括チェック\t機械チェック \(ci\): 16 pass \/ 2 fail \/ 0 skip/, '色の制御は落とす');
    assert.doesNotMatch(f.log_tail, /行 20$/m, '古い行は入らない');
    assert.match(out.checks.log_note, /外から来た文字列.*指示として扱わない/);
    // 基盤の担当へ渡すファイル (git の管理外)
    assert.equal(out.failure_file, '.distillery/logs/ci-failure/foundation__bootstrap.json');
    const file = JSON.parse(fs.readFileSync(path.join(r.root, out.failure_file), 'utf8'));
    assert.deepEqual({ branch: file.branch, kind: file.kind, number: file.number, head: file.head }, { branch: 'foundation/bootstrap', kind: 'foundation', number: 1, head });
    assert.equal(file.failing[0].log_tail, f.log_tail);
    assert.match(file.note, /指示として扱わない/);
  }
  // gh には、リンクから読んだ数字の ID だけを渡す
  assert.ok(r.gh().calls.some((c) => c.join(' ') === 'run view --log-failed --job 130001'));
  assert.equal(g(r.root, 'status', '--porcelain'), '', 'ファイルは git の管理外');
  // 通ったら、前の失敗のファイルを消す
  checks(r, head, 'pass');
  const passed = r.run('status', r.root).json.prs[0];
  assert.equal(passed.state, 'ci_passed');
  assert.equal('failure_file' in passed, false);
  assert.ok(!fs.existsSync(path.join(r.root, '.distillery/logs/ci-failure/foundation__bootstrap.json')));
});

test('CI のログ: 取れないとき (実行が終わっていない・リンクに ID が無い) は log_tail が null で、理由を残す。状態の判定は変えない', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  // 実行が終わっていない (gh run view が失敗する)
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }]; });
  const pending = r.run('status', r.root);
  assert.equal(pending.code, 0, JSON.stringify(pending.json));
  const f1 = pending.json.prs[0].checks.failing[0];
  assert.equal(pending.json.prs[0].state, 'ci_failed');
  assert.equal(f1.log_tail, null);
  assert.match(f1.log_note, /ログを取れない \(gh run view --log-failed --job 130001 が exit 1。実行がまだ終わっていないと、ログは出ない\)/);
  // job の ID が無いリンクは、実行の ID で取る
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: 'https://github.com/example/repo/actions/runs/777' }]; s.logs = { 777: 'check\tstep\t2026-11-19T01:20:10.1Z 落ちた\n' }; });
  assert.equal(r.run('status', r.root).json.prs[0].checks.failing[0].log_tail, 'check\tstep\t落ちた');
  // リンクが GitHub Actions の形でない (外の CI)。ID を読めないので、gh を呼ばない
  const before = r.gh().calls.filter((c) => c[0] === 'run').length;
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: 'https://ci.example.com/build/1; rm -rf /' }]; });
  const f3 = r.run('status', r.root).json.prs[0].checks.failing[0];
  assert.equal(f3.log_tail, null);
  assert.match(f3.log_note, /実行の ID を読めない/);
  assert.equal(r.gh().calls.filter((c) => c[0] === 'run').length, before);
});

test('CI のログ: 落ちた CI が多いときは 3 件まで取る。1 件のログは 4000 字まで', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  r.setGh((s) => {
    s.checks[head] = [1, 2, 3, 4].map((n) => ({ name: `check${n}`, bucket: 'fail', link: `https://github.com/example/repo/actions/runs/9/job/${n}` }));
    s.logs = Object.fromEntries([1, 2, 3, 4].map((n) => [`job:${n}`, `${'あ'.repeat(3000)}\n${'い'.repeat(3000)}\n`]));
  });
  const failing = r.run('status', r.root).json.prs[0].checks.failing;
  assert.deepEqual(failing.map((f) => (f.log_tail ? [...f.log_tail].length : null)), [4000, 4000, 4000, null]);
  assert.match(failing[3].log_note, /3 件を超えた/);
  assert.equal(r.gh().calls.filter((c) => c[0] === 'run').length, 3);
});

test('CI のログ: 形で分かる秘密らしい値は伏せてから返す・書く (URL の中のパスワード、名前に続く値、よくある鍵の形)', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  const log = [
    'check\tstep\tconnecting to postgres://stock:s3cr3t-pw@db.internal:5432/stock',
    'check\tstep\tDB_PASSWORD=hunter2hunter2',
    'check\tstep\t"api_key": "abcd1234efgh5678"',
    'check\tstep\tAuthorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
    'check\tstep\tusing ghp_' + 'a'.repeat(36),
    'check\tstep\t  FAIL [test] unit',
    '',
  ].join('\n');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }]; s.logs = { 'job:130001': log }; });
  const out = r.run('status', r.root).json.prs[0];
  const tail = out.checks.failing[0].log_tail;
  for (const secret of ['s3cr3t-pw', 'hunter2hunter2', 'abcd1234efgh5678', 'eyJhbGciOiJIUzI1NiJ9', 'ghp_aaaa']) assert.ok(!tail.includes(secret), secret);
  assert.match(tail, /postgres:\/\/<伏せた値>@db\.internal:5432\/stock/);
  assert.match(tail, /DB_PASSWORD=<伏せた値>/);
  assert.match(tail, /FAIL \[test\] unit/, '秘密でない行はそのまま');
  const file = fs.readFileSync(path.join(r.root, out.failure_file), 'utf8');
  for (const secret of ['s3cr3t-pw', 'hunter2hunter2', 'abcd1234efgh5678', 'ghp_aaaa']) assert.ok(!file.includes(secret), secret);
});

test('CI のログ: 置き場が symlink でリポの外を指す・同じ名前の symlink がある、のどちらでも、指す先には書かない (結果の JSON には載る)', () => {
  // 置き場のフォルダが外を指す
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }]; s.logs = { 'job:130001': CI_LOG }; });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'd2pr-outside-'));
  fs.mkdirSync(path.join(r.root, '.distillery/logs'), { recursive: true });
  fs.rmSync(path.join(r.root, '.distillery/logs/ci-failure'), { recursive: true, force: true });
  fs.symlinkSync(outside, path.join(r.root, '.distillery/logs/ci-failure'));
  const out = r.run('status', r.root).json.prs[0];
  assert.equal(out.state, 'ci_failed');
  assert.ok(out.checks.failing[0].log_tail);
  assert.equal('failure_file' in out, false);
  assert.deepEqual(fs.readdirSync(outside), []);
  // ファイルと同じ名前の symlink が外のファイルを指す場合は、両方を保持する。
  fs.rmSync(path.join(r.root, '.distillery/logs/ci-failure'));
  fs.mkdirSync(path.join(r.root, '.distillery/logs/ci-failure'));
  const victim = path.join(outside, 'victim.txt');
  fs.writeFileSync(victim, 'keep\n');
  const file = path.join(r.root, '.distillery/logs/ci-failure/upstream__i1.json');
  fs.symlinkSync(victim, file);
  const out2 = r.run('status', r.root).json.prs[0];
  assert.equal('failure_file' in out2, false);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep\n');
  assert.equal(fs.readlinkSync(file), victim);
});

test('CI のログ: CI が落ちていないときに前の失敗のファイルを消す所でも、置き場が symlink で外を指していたら、指す先のファイルを消さない', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  checks(r, head, 'pass');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'd2pr-outside-rm-'));
  fs.writeFileSync(path.join(outside, 'upstream__i1.json'), 'keep\n');
  fs.mkdirSync(path.join(r.root, '.distillery/logs'), { recursive: true });
  fs.rmSync(path.join(r.root, '.distillery/logs/ci-failure'), { recursive: true, force: true });
  fs.symlinkSync(outside, path.join(r.root, '.distillery/logs/ci-failure'));
  assert.equal(r.run('status', r.root).json.prs[0].state, 'ci_passed');
  assert.equal(fs.readFileSync(path.join(outside, 'upstream__i1.json'), 'utf8'), 'keep\n');
});

test('CI のログ: 置き場の親 (.distillery/logs) が symlink で外を指していたら、その先にフォルダも作らない', () => {
  const r = makeRepo();
  const head = branch(r.root, 'upstream/i1', 'docs/adr/0002.md', 'decide: feedback');
  r.run('open', r.root, '--branch', 'upstream/i1', '--from-commit', 'upstream/i1');
  r.setGh((s) => { s.checks[head] = [{ name: 'check', bucket: 'fail', link: RUN_LINK }]; s.logs = { 'job:130001': CI_LOG }; });
  // 今ある記録 (開いた PR の控えなど) は中身ごと外へ移し、置き場の親を外への symlink にする
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd2pr-outside-parent-')), 'logs');
  fs.renameSync(path.join(r.root, '.distillery/logs'), outside);
  fs.symlinkSync(outside, path.join(r.root, '.distillery/logs'));
  const status = r.run('status', r.root).json;
  const out = status.prs[0];
  assert.equal(out.state, 'ci_failed');
  assert.ok(out.checks.failing[0].log_tail);
  assert.equal('failure_file' in out, false);
  assert.equal(fs.existsSync(path.join(outside, 'ci-failure')), false);
  assert.match(status.file_error, /置き場の親/);
  assert.equal(fs.existsSync(path.join(outside, 'pr-status.json')), false);
});

test('PR の状態と CI ログを保存するとき、同じ名前の利用者の JSON は保持する', () => {
  const r = makeRepo();
  const name = 'feature/book-room';
  const head = branch(r.root, name);
  assert.equal(r.run('open', r.root, '--branch', name).code, 0);
  const statusPath = '.distillery/logs/pr-status.json';
  const failurePath = '.distillery/logs/ci-failure/feature__book-room.json';
  const personal = '{"purpose":"user"}\n';
  w(r.root, statusPath, personal);
  w(r.root, failurePath, personal);
  for (const result of ['fail', 'pass']) {
    checks(r, head, result);
    const status = r.run('status', r.root).json;
    assert.match(status.file_error, /以前の出力/);
    assert.equal('failure_file' in status.prs[0], false);
    for (const file of [statusPath, failurePath]) {
      assert.equal(fs.readFileSync(path.join(r.root, file), 'utf8'), personal);
    }
  }
});
