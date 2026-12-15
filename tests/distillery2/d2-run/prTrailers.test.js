'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const rs = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/runState');
const { buildTrailers, render, strictProblems } = require('../../../plugins/distillery2/skills/d2-common/scripts/prTrailers');

function git(cwd, ...args) { return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } }).trim(); }

test('trailers are built from use-cases, gates.json, basis and events', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-trailers-'));
  git(repo, 'init', '-q');
  fs.mkdirSync(path.join(repo, 'docs/requirements'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/requirements/requirements.yaml'), 'requirements: []\n');
  fs.mkdirSync(path.join(repo, 'docs/adr'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/requirements/use-cases.yaml'), ['use_cases:', '  - business: 貸出業務', '    buc: 書籍を貸し出すフロー', '    uc: 貸出を登録する', '    slug: register-loan', '    spec_ids: [SPEC-002]'].join('\n'));
  fs.writeFileSync(path.join(repo, 'docs/adr/0001-x.md'), '# x');
  git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'init');
  const sha = git(repo, 'rev-parse', 'HEAD');

  const run = rs.openRun(repo, 'register-loan');
  fs.writeFileSync(path.join(run, 'reports/gates.json'), JSON.stringify({ gates: [{ name: 'static', status: 'pass' }, { name: 'unit', status: 'pass' }] }));
  rs.appendEvent(run, 'review_approved', { assumption_decisions: [{ id: 'A-001', decision: 'confirmed' }, { id: 'A-002', decision: 'auto_confirmed' }] });
  // 還流の記録は trailer に出さない (0.1.26: 還流は main マージの後なので、squash commit の時点で記録が無い。旧記録が残っていても出さない)
  rs.appendEvent(run, 'feedback_filed', { kind: 'rule', url: 'https://example/pr/1' });
  rs.appendEvent(run, 'feedback_filed', { kind: 'contract', ref: '0123abc', issue_path: 'issues/y.md' });
  rs.appendEvent(run, 'feedback_deferred', { kind: 'requirement', issue_path: 'issues/x.md', reason: 'headless' });

  const t = buildTrailers({ cwd: repo, runDir: run });
  const text = render(t);
  assert.doesNotMatch(text, /^Feedback/m, 'Feedback trailer は出さない');
  assert.match(text, /^UC: 貸出業務\/書籍を貸し出すフロー\/貸出を登録する$/m);
  assert.match(text, /^UC-Slug: register-loan$/m);
  assert.match(text, new RegExp(`^Basis-Requirements: ${sha}$`, 'm'));
  assert.match(text, new RegExp(`^Basis-Adr: ${sha}$`, 'm'));
  assert.doesNotMatch(text, /Basis-Contracts/);
  assert.doesNotMatch(text, /Basis-Changed/, 'base branch が無ければ Basis-Changed は出ない');
  assert.doesNotMatch(text, /Co-Authored-By/);
  assert.match(text, /^Gates: static=pass unit=pass$/m);
  assert.match(text, /^Assumptions: confirmed=1 auto=1 rejected=0$/m);
  assert.match(text, /^As-Built: docs\/as-built\/貸出業務\/貸出を登録する\/index.md$/m);

  // この commit で消した課題ファイルは、渡したものだけ Feedback-Consumed に出る (共著の前)
  const withConsumed = render(buildTrailers({ cwd: repo, runDir: run, consumed: ['docs/feedback/a.md', 'docs/feedback/b.md'], coAuthors: ['X <x@example.invalid>'] }));
  assert.match(withConsumed, /^Feedback-Consumed: docs\/feedback\/a\.md\nFeedback-Consumed: docs\/feedback\/b\.md\nCo-Authored-By: X <x@example\.invalid>$/m);

  // 値を渡し損ねた --feedback-consumed は、次の引数 (--strict) を食べずに、引数の誤りで止まる
  const SCRIPT = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/prTrailers.js');
  for (const args of [['--run', run, '--feedback-consumed', '--strict'], ['--run', run, '--feedback-consumed'], ['--run', run, '--feedback-consumed', '']]) {
    let code = 0; let err = '';
    try { execFileSync(process.execPath, [SCRIPT, '--cwd', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { code = e.status; err = e.stderr; }
    assert.equal(code, 2, args.join(' '));
    assert.match(err, /--feedback-consumed .* の値が無い/);
  }

  // strict: gates.json covers only 2 gates → not deliverable
  const problems = strictProblems(t, repo);
  assert.ok(problems.some(p => /must list contract exactly once \(found 0\)/.test(p)), problems.join(';'));
  assert.ok(problems.some(p => /As-Built file not found/.test(p)));
});

test('strict mode rejects missing UC / gates / approval', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-trailers-'));
  git(repo, 'init', '-q');
  const run = rs.openRun(repo, 'unknown-uc');
  const problems = strictProblems(buildTrailers({ cwd: repo, runDir: run }));
  for (const key of ['UC', 'Basis-Requirements', 'Gates', 'Assumptions', 'As-Built']) assert.ok(problems.includes(`missing ${key}`), key);
  fs.writeFileSync(path.join(run, 'reports/gates.json'), JSON.stringify({ gates: ['static', 'unit', 'contract', 'uc-bdd', 'acceptance'].map(name => ({ name, status: name === 'unit' ? 'fail' : 'pass' })) }));
  assert.ok(strictProblems(buildTrailers({ cwd: repo, runDir: run })).some(p => /Gates not all pass: unit=fail/.test(p)));
  // five "x=pass" entries are not five gates
  const fake = strictProblems([['Gates', 'x=pass x=pass x=pass x=pass x=pass']], repo);
  assert.ok(fake.some(p => /must list static exactly once/.test(p)) && fake.some(p => /unknown gate/.test(p)), fake.join(';'));
  // As-Built must exist on disk
  assert.ok(strictProblems([['As-Built', 'docs/as-built/x/y/index.md']], repo).some(p => /As-Built file not found/.test(p)));
  fs.mkdirSync(path.join(repo, 'docs/as-built/x/y'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/as-built/x/y/index.md'), '# ok');
  assert.ok(!strictProblems([['As-Built', 'docs/as-built/x/y/index.md']], repo).some(p => /As-Built/.test(p)));
});

test('Basis-* は base branch との merge-base から遡り、UC branch で変えた上流は Basis-Changed に出る (0.1.10 実走 ④-6 / ④-7)', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-trailers-'));
  git(repo, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, 'docs/requirements'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/requirements/requirements.yaml'), 'requirements: []\n');
  fs.mkdirSync(path.join(repo, 'docs/adr'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.distillery/runs/loan'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/requirements/use-cases.yaml'), 'use_cases:\n  - slug: loan\n    business: b\n    buc: f\n    uc: u\n');
  fs.writeFileSync(path.join(repo, 'docs/adr/0001.md'), '# adr\n');
  fs.writeFileSync(path.join(repo, '.distillery/runs/loan/events.jsonl'), JSON.stringify({ type: 'opened', slug: 'loan' }) + '\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'base');
  const baseSha = git(repo, 'rev-parse', 'HEAD');
  // UC branch で requirements を変える (squash で消える commit)
  git(repo, 'checkout', '-q', '-b', 'feature/loan');
  fs.writeFileSync(path.join(repo, 'docs/requirements/use-cases.yaml'), 'use_cases:\n  - slug: loan\n    business: b\n    buc: f\n    uc: u\n    status: doing\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'impl(loan): scenario');
  const branchSha = git(repo, 'rev-parse', 'HEAD');
  const text = render(buildTrailers({ cwd: repo, runDir: path.join(repo, '.distillery/runs/loan'), coAuthors: ['Bot <bot@example.com>'] }));
  assert.match(text, new RegExp(`^Basis-Requirements: ${baseSha}$`, 'm'), text);
  assert.doesNotMatch(text, new RegExp(branchSha), 'branch 上の commit を指さない');
  assert.match(text, /^Basis-Changed: requirements$/m);
  assert.match(text, /^Co-Authored-By: Bot <bot@example.com>$/m);
  // --base で起点を明示できる
  const explicit = render(buildTrailers({ cwd: repo, runDir: path.join(repo, '.distillery/runs/loan'), base: 'main' }));
  assert.match(explicit, new RegExp(`^Basis-Adr: ${baseSha}$`, 'm'));
});

test('squash 手順どおり reset --soft の後でも Basis-Changed が出る。--base の解決失敗はエラー。strict は Basis-Base 必須 (Codex 0.1.13 指摘 3 / 4)', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-trailers-'));
  git(repo, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, 'docs/requirements'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/requirements/requirements.yaml'), 'requirements: []\n');
  fs.mkdirSync(path.join(repo, '.distillery/runs/loan'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/requirements/use-cases.yaml'), 'use_cases: []\n');
  fs.writeFileSync(path.join(repo, '.distillery/runs/loan/events.jsonl'), JSON.stringify({ type: 'opened', slug: 'loan' }) + '\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'base');
  const baseSha = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', '-b', 'feature/loan');
  fs.writeFileSync(path.join(repo, 'docs/requirements/use-cases.yaml'), 'use_cases: [x]\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'impl(loan): scenario');
  // git-delivery.md の手順: reset --soft <base> で変更を staged に残してから trailer を作る
  git(repo, 'reset', '-q', '--soft', baseSha);
  const runDir = path.join(repo, '.distillery/runs/loan');
  const text = render(buildTrailers({ cwd: repo, runDir }));
  assert.match(text, /^Basis-Changed: requirements$/m, text);
  assert.match(text, new RegExp(`^Basis-Base: ${baseSha}$`, 'm'));
  assert.match(text, new RegExp(`^Basis-Requirements: ${baseSha}$`, 'm'));
  // 存在しない --base は黙って HEAD に戻さずエラー
  assert.throws(() => buildTrailers({ cwd: repo, runDir, base: 'no-such-branch' }), /--base no-such-branch/);
  // base branch が無いリポでは Basis-Base が出ず、strict が止める
  const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-trailers-'));
  git(lone, 'init', '-q', '-b', 'trunk');
  fs.mkdirSync(path.join(lone, '.distillery/runs/loan'), { recursive: true });
  fs.writeFileSync(path.join(lone, '.distillery/runs/loan/events.jsonl'), JSON.stringify({ type: 'opened', slug: 'loan' }) + '\n');
  git(lone, 'add', '.'); git(lone, 'commit', '-q', '-m', 'only');
  const problems = strictProblems(buildTrailers({ cwd: lone, runDir: path.join(lone, '.distillery/runs/loan') }), lone);
  assert.ok(problems.some(p => /missing Basis-Base/.test(p)), problems.join(';'));
});
