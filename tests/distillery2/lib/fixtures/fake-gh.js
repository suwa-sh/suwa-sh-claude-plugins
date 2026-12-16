#!/usr/bin/env node
'use strict';
// テスト用の偽の gh。実際の GitHub には触れない。deliverPr.js が呼ぶ引数 (gh 2.95.0 の --help で確かめた形) だけを受け付ける。
// 状態は環境変数 FAKE_GH_STATE の JSON ファイルに持つ:
//   { auth: true, repo: true, mergeCommitAllowed: true, bare: '<origin の bare リポ>', next: 1,
//     prs: [{number, branch, base, state, title, body, head, mergeCommit}],
//     checks: { '<commit の ID>': [{name, bucket, state, workflow}] },
//     checksSeq: { '<commit の ID>': [[...1 回目の結果], [...2 回目の結果]] }   // pr checks の照会ごとに次へ進む (最後は残る)
//     afterChecks: {branch, sha}   // pr checks に答えた直後に origin のブランチを動かす (結果を読む間に PR の先頭が変わる場面)
//     logs: { '<実行の ID>' | 'job:<job の ID>': '<落ちた手順のログ>' }   // run view --log-failed の答え (無ければ、実行が終わっていない扱いで失敗)
//     calls: [[...引数]] }
// PR の先頭 (headRefOid) は、開いている間は origin のブランチの先頭をその都度読む (GitHub と同じ)。
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const file = process.env.FAKE_GH_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
(st.calls = st.calls || []).push(args);
const save = () => fs.writeFileSync(file, JSON.stringify(st, null, 2));
const fail = (msg, code = 1) => { save(); process.stderr.write(msg + '\n'); process.exit(code); };
const ok = (out) => { save(); if (out !== undefined) process.stdout.write(typeof out === 'string' ? out + '\n' : JSON.stringify(out) + '\n'); process.exit(0); };
const g = (...a) => execFileSync('git', ['-C', st.bare, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tip = (branch) => { try { return g('rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`); } catch { return null; } };
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const url = (n) => `https://github.com/example/repo/pull/${n}`;
const headOf = (pr) => (pr.state === 'OPEN' ? tip(pr.branch) : pr.head);
const view = (pr) => ({ number: pr.number, url: url(pr.number), state: pr.state, mergedAt: pr.state === 'MERGED' ? '2026-11-17T00:00:00Z' : null, headRefOid: headOf(pr), headRefName: pr.branch, isCrossRepository: pr.crossRepository ?? false, baseRefName: pr.base, mergeCommit: pr.mergeCommit ? { oid: pr.mergeCommit } : null });
const byNumber = () => { const pr = (st.prs || []).find((p) => String(p.number) === String(args[2])); if (!pr) fail(`no pull requests found for ${args[2]}`); return pr; };

const [a, b] = args;
if (a === 'auth' && b === 'status') { if (st.auth === false) fail('You are not logged into any GitHub hosts. To log in, run: gh auth login'); ok('github.com\n  ✓ Logged in to github.com'); }
if (a === 'repo' && b === 'view') { if (st.repo === false) fail('none of the git remotes configured for this repository point to a known GitHub host'); ok({ nameWithOwner: 'example/repo', mergeCommitAllowed: st.mergeCommitAllowed !== false }); }
if (st.auth === false) fail('To get started with GitHub CLI, please run:  gh auth login', 4);
if (st.repo === false) fail('none of the git remotes configured for this repository point to a known GitHub host');
if (a === 'run' && b === 'view') {
  if (!args.includes('--log-failed')) fail('fake gh: run view は --log-failed だけを受け付ける', 2);
  const job = opt('--job');
  const key = job ? `job:${job}` : args[2];
  const log = (st.logs || {})[key];
  if (log === undefined) fail(`run ${key} is still in progress; logs will be available when it is complete`);
  ok(log);
}
if (a !== 'pr') fail(`fake gh: 知らないコマンド: ${args.join(' ')}`, 2);

if (b === 'list') {
  const head = opt('--head');
  ok((st.prs || []).filter((p) => p.branch === head && p.state === 'OPEN').map(view));
}
if (b === 'create') {
  const branch = opt('--head');
  if (!tip(branch)) fail(`pull request create failed: Head sha can't be blank (${branch} が origin に無い)`);
  if ((st.prs || []).some((p) => p.branch === branch && p.state === 'OPEN')) fail(`a pull request for branch "${branch}" into branch "main" already exists`);
  const number = st.next || 1;
  st.next = number + 1;
  (st.prs = st.prs || []).push({ number, branch, base: opt('--base'), state: 'OPEN', title: opt('--title'), body: fs.readFileSync(opt('--body-file'), 'utf8') });
  if (st.interruptCreate) { delete st.interruptCreate; fail('PR を作った直後に中断'); }
  ok(url(number));
}
if (b === 'edit') { const pr = byNumber(); pr.title = opt('--title'); pr.body = fs.readFileSync(opt('--body-file'), 'utf8'); ok(url(pr.number)); }
if (b === 'view') ok(view(byNumber()));
if (b === 'checks') {
  const pr = byNumber();
  // checksSeq があれば、照会のたびに次の結果へ進む (最後の結果は残る)。1 回の wait の中で CI の状態が変わる場面
  const seq = (st.checksSeq || {})[headOf(pr)];
  const rows = seq && seq.length ? (seq.length > 1 ? seq.shift() : seq[0]) : (st.checks || {})[headOf(pr)];
  if (st.afterChecks) { g('update-ref', `refs/heads/${st.afterChecks.branch}`, st.afterChecks.sha); delete st.afterChecks; }
  if (!rows || !rows.length) fail(`no checks reported on the '${pr.branch}' branch`);
  save();
  process.stdout.write(JSON.stringify(rows.map((r) => ({ name: r.name, bucket: r.bucket, state: r.state || r.bucket.toUpperCase(), workflow: r.workflow || 'ci', link: r.link || `${url(pr.number)}/checks` }))) + '\n');
  process.exit(rows.some((r) => ['fail', 'cancel'].includes(r.bucket)) ? 1 : rows.some((r) => r.bucket === 'pending') ? 8 : 0);
}
if (b === 'merge') {
  const pr = byNumber();
  if (!args.includes('--merge')) fail('fake gh: --merge (merge commit) だけを受け付ける');
  if (pr.state !== 'OPEN') fail(`Pull request #${pr.number} is not open`);
  const head = tip(pr.branch);
  if (opt('--match-head-commit') !== head) fail('Head branch was modified. Review and try the merge again.');
  const tree = g('merge-tree', '--write-tree', `refs/heads/${pr.base}`, head).split('\n')[0];
  const env = { ...process.env, GIT_AUTHOR_NAME: 'gh', GIT_AUTHOR_EMAIL: 'gh@example.com', GIT_COMMITTER_NAME: 'gh', GIT_COMMITTER_EMAIL: 'gh@example.com' };
  const merge = execFileSync('git', ['-C', st.bare, 'commit-tree', tree, '-p', `refs/heads/${pr.base}`, '-p', head, '-m', `Merge pull request #${pr.number} from example/${pr.branch}`], { encoding: 'utf8', env }).trim();
  g('update-ref', `refs/heads/${pr.base}`, merge);
  Object.assign(pr, { state: 'MERGED', head, mergeCommit: merge });
  ok(`Merged pull request #${pr.number}`);
}
fail(`fake gh: 知らないコマンド: ${args.join(' ')}`, 2);
