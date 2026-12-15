'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const script = path.join(SCRIPTS, 'implPaths.js');

function repo(configYaml) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-implpaths-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  if (configYaml) { fs.mkdirSync(path.join(root, '.distillery'), { recursive: true }); fs.writeFileSync(path.join(root, '.distillery/config.yaml'), configYaml); }
  const write = (rel, body = 'x\n') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  return { root, git, write };
}
const run = (root, ...args) => spawnSync(process.execPath, [script, ...args, '--cwd', root], { encoding: 'utf8' });

test('0.5.0 implPaths: 直下のティアのフォルダを、実装のフォルダとして扱う (list / add / changed)', () => {
  const { root, git, write } = repo('tiers:\n  - id: tier-facade\n    dir: facade\n  - id: tier-ops\n    dir: ops\n');
  write('facade/src/domain/a.sh');
  write('features/uc/a.feature');
  write('docs/README.md');
  write('other/notes.txt');
  assert.deepEqual(run(root, 'list').stdout.trim().split('\n'), ['facade', 'features'], '在るフォルダだけ (ops・packages・contracts は無い)');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD').trim();
  write('facade/src/domain/a.sh', 'changed\n');
  write('other/notes.txt', 'changed\n');
  write('.distillery/runs/define-slot-job-maps/events.jsonl', '{}\n');
  const added = run(root, 'add', '--slug', 'define-slot-job-maps');
  assert.equal(added.status, 0, added.stderr);
  const staged = git('diff', '--cached', '--name-only').trim().split('\n').sort();
  assert.deepEqual(staged, ['.distillery/runs/define-slot-job-maps/events.jsonl', 'facade/src/domain/a.sh'], '実装のフォルダと機能の実行状態だけ (ほかのフォルダは入れない)');
  git('commit', '-q', '-m', 'impl');
  assert.deepEqual(run(root, 'changed', '--since', base).stdout.trim().split('\n'), ['facade/src/domain/a.sh']);
  assert.equal(run(root, 'changed', '--since', git('rev-parse', 'HEAD').trim()).stdout, '', '変更が無ければ空 (exit 0)');
});

test('0.5.0 implPaths: 設定が無ければ apps/ を実装のフォルダとして扱う。引数の誤りは exit 2', () => {
  const { root, write } = repo(null);
  write('apps/backend-api/src/a.ts');
  write('packages/contracts/api/types.ts');
  assert.deepEqual(run(root, 'list').stdout.trim().split('\n'), ['apps', 'packages']);
  assert.equal(run(root, 'add').status, 2);
  assert.equal(run(root, 'changed', '--since', 'HEAD; rm -rf x').status, 2, 'commit の ID の形だけ通す');
  assert.equal(run(root, 'nope').status, 2);
});

test('implPaths dirty: clean 判定は 1 か所。追跡済みの変更と、distillery2 が扱う場所の未追跡だけを数える', () => {
  const { root, git, write } = repo('tiers:\n  - id: tier-facade\n    dir: facade\n');
  write('facade/src/a.sh');
  write('docs/README.md');
  write('package.json', '{}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const dirty = () => JSON.parse(run(root, 'dirty').stdout);
  assert.deepEqual(dirty(), { clean: true, targets: [], ignored: [] });
  // 数えない: ルート直下の未追跡、扱わないフォルダの下の未追跡、git 管理外の作業の置き場 (確認ページ・控え)
  write('run-stage.sh');
  write('tmp/reviews/old-page.html');
  write('.distillery/logs/reviews/decide-20261118T000000Z.html');
  write('.distillery/logs/reviews/pending.json');
  write('.distillery/worktrees/x/y');
  let d = dirty();
  assert.equal(d.clean, true);
  assert.deepEqual(d.targets, []);
  assert.ok(d.ignored.includes('run-stage.sh') && d.ignored.includes('tmp/reviews/old-page.html'));
  // 数える: 追跡済みの変更 (どこにあっても)、扱う場所の未追跡
  write('package.json', '{"a":1}\n');
  write('docs/adr/0001-x.md');
  write('facade/src/b.sh');
  write('.distillery/handoff/decide-1.yaml');
  d = dirty();
  assert.equal(d.clean, false);
  assert.deepEqual(d.targets.sort(), ['.distillery/handoff/decide-1.yaml', 'docs/adr/0001-x.md', 'facade/src/b.sh', 'package.json']);
  // 名前の変更は、新しい名前で 1 件
  git('add', '-A', '--', 'package.json', 'docs', 'facade', '.distillery/handoff');
  git('commit', '-q', '-m', 'more');
  git('mv', 'facade/src/b.sh', 'facade/src/c.sh');
  assert.deepEqual(dirty().targets, ['facade/src/c.sh']);
});

test('implPaths: エージェントの記憶 (.agents/memory) を、機能と上流の commit に入れ、未 commit なら clean でないと見る', () => {
  const { root, git, write } = repo('tiers:\n  - id: tier-api\n    dir: api\n');
  write('.agents/memory/index.md', '# メモリー\n');
  write('docs/README.md');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  // 追跡済みの記憶の入口の変更と、未追跡の指摘
  write('.agents/memory/index.md', '# メモリー\n- 追記\n');
  write('.agents/memory/upstream-notes/n1.md', '---\ntitle: n1\n---\n');
  const dirty = JSON.parse(run(root, 'dirty').stdout);
  assert.equal(dirty.clean, false);
  assert.ok(dirty.targets.includes('.agents/memory/index.md') && dirty.targets.includes('.agents/memory/upstream-notes/n1.md'), JSON.stringify(dirty));
  // 機能の commit に入る
  assert.equal(run(root, 'add', '--slug', 'book-room').status, 0);
  const staged = () => git('diff', '--cached', '--name-only').trim().split('\n').sort();
  assert.deepEqual(staged(), ['.agents/memory/index.md', '.agents/memory/upstream-notes/n1.md']);
  git('reset', '-q');
  // 上流の段の commit にも入る
  assert.equal(run(root, 'add-upstream').status, 0);
  assert.deepEqual(staged(), ['.agents/memory/index.md', '.agents/memory/upstream-notes/n1.md']);
});

test('implPaths dirty --resume-pending: 同じ機能・段の進行役の記録だけを clean 判定から外す', () => {
  const { root, git, write } = repo(null);
  const dir = '.distillery/runs/book-room';
  const decision = `${dir}/decisions.jsonl`;
  const review = `${dir}/reviews/contract/1/prompt-round1.md`;
  const pending = '.distillery/logs/reviews/pending.json';
  const dirty = (...args) => {
    const r = run(root, 'dirty', ...args);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const opts = ['--resume-pending'];
  write(decision, '{}\n');
  git('add', '--', decision);
  git('commit', '-qm', '記録');
  git('switch', '-qc', 'feature/book-room');
  write(decision, '{}\n{}\n');
  write(review);
  const targets = [decision, review];
  assert.deepEqual(dirty(...opts).targets, targets, '控えがなければ除外しない');
  write('.distillery/logs/reviews/contract.html');
  const open = spawnSync(process.execPath, [path.join(SCRIPTS, 'decisionLog.js'), 'page-open', '--root', root,
    '--run', path.join(root, dir), '--stage', 'contract', '--file', path.join(root, '.distillery/logs/reviews/contract.html'),
    '--ask', 'page:review-unavailable:contract'], { encoding: 'utf8' });
  assert.equal(open.status, 0, open.stderr);
  assert.equal(dirty(...opts).clean, true);
  assert.deepEqual(dirty().targets, targets, '通常の clean 判定には例外を適用しない');
  write('docs/README.md');
  write(`${dir}/reviews/scenario/1/round1.md`);
  write(`${dir}/reviews/contract/1/notes.md`);
  write('.distillery/runs/cancel-booking/decisions.jsonl');
  const outside = dirty(...opts);
  assert.equal(outside.clean, false);
  assert.deepEqual(outside.targets.sort(), [`${dir}/reviews/contract/1/notes.md`,
    `${dir}/reviews/scenario/1/round1.md`, '.distillery/runs/cancel-booking/decisions.jsonl', 'docs/README.md']);
  git('switch', '-qc', 'feature/cancel-booking');
  assert.deepEqual(dirty(...opts).targets.slice(0, 1), [decision], '開いた branch が違えば除外しない');
  git('switch', '-q', 'feature/book-room');
  const page = path.join(root, pending);
  const entry = JSON.parse(fs.readFileSync(page, 'utf8'));
  write(pending, JSON.stringify({ ...entry, stage: 'verify', asks: ['page:review-unavailable:implementation'] }));
  write(`${dir}/reviews/implementation-api/2/round1.failed.md`);
  assert.ok(!dirty(...opts).targets.includes(`${dir}/reviews/implementation-api/2/round1.failed.md`));
  assert.ok(dirty(...opts).targets.includes(review), '検証の段では実装レビューだけを除外する');
});
