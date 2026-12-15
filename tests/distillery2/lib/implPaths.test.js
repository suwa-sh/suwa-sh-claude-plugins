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

function openPage(root, runDir, stage, ask = `page:${stage}:approve`) {
  const file = path.join(root, '.distillery/logs/reviews/page.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '確認');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'decisionLog.js'), 'page-open', '--root', root,
    '--run', path.join(root, runDir), '--stage', stage, '--file', file, '--ask', ask], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
}

test('implPaths dirty --resume-pending: シナリオ・契約の確認までに正規のコマンドが作る未追跡の記録を除く', () => {
  const { root, git, write } = repo(null);
  write('README.md');
  git('add', 'README.md');
  git('commit', '-qm', '起点');
  const dir = '.distillery/runs/book-room';
  const start = spawnSync(process.execPath, [path.join(SCRIPTS, 'startFeature.js'), root, 'book-room'], { encoding: 'utf8' });
  assert.equal(start.status, 0, start.stderr);
  for (const stage of ['scenario', 'contract']) {
    const prompt = spawnSync(process.execPath, [path.join(SCRIPTS, 'reviewStep.js'), 'prompt',
      '--cwd', root, '--point', stage, '--target', 'README.md', '--run', dir], { encoding: 'utf8' });
    assert.equal(prompt.status, 0, prompt.stdout);
    openPage(root, dir, stage, `page:review-unavailable:${stage}`);
    const d = JSON.parse(run(root, 'dirty', '--resume-pending').stdout);
    assert.equal(d.clean, true, JSON.stringify(d));
    assert.ok(d.ignored.includes(JSON.parse(prompt.stdout).prompt));
    if (stage === 'scenario') {
      assert.ok(d.ignored.includes(`${dir}/events.jsonl`));
      assert.equal(git('rev-list', '--count', 'HEAD').trim(), '1', 'シナリオの commit より前');
      git('add', '--', dir);
      git('commit', '-qm', 'シナリオを確定');
    }
  }
});

test('implPaths dirty --resume-pending: 点検の下書きと決定を許し、run 外の記憶は確定してから再開する', () => {
  const { root, git, write } = repo(null);
  write('.agents/memory/index.md', '# 記憶\n');
  git('add', '.agents/memory/index.md');
  git('commit', '-qm', '起点');
  const dir = '.distillery/runs/book-room';
  const d2 = (name, ...args) => JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, name), ...args], { cwd: root, encoding: 'utf8' }));
  d2('startFeature.js', root, 'book-room');
  const handoff = '.distillery/logs/precheck-book-room/api.handoff.json';
  write(handoff, JSON.stringify({
    schema_version: 'distillery2.handoff/v1',
    step: 'precheck',
    asks: [],
    upstream_issues: [
      { id: 'U1', target_step: 'decide', title: '時刻の丸め', detail: '詳細', evidence: '根拠', recommended_fix: '修正案', blocking: false, assumption: '分単位' },
      { id: 'U2', target_step: 'plugin', title: '検査の入口', detail: '詳細', evidence: '根拠', recommended_fix: '修正案', workaround: '既存の検査を使う' },
    ],
  }));
  const { written, notes } = d2('handoff.js', 'file-drafts', path.join(root, handoff), '--run', path.join(root, dir));
  const drafts = written.filter((file) => !notes.includes(file));
  assert.equal(drafts.length, 1);
  assert.equal(notes.length, 1);
  d2('decisionLog.js', 'add', '--run', path.join(root, dir), '--page', 'page:precheck:precision',
    '--question', '時刻の単位は何か', '--answer', '分単位', '--by', 'rule');
  openPage(root, dir, 'scenario', 'page:review-unavailable:scenario');
  const dirty = () => JSON.parse(run(root, 'dirty', '--resume-pending').stdout);
  assert.deepEqual(dirty().targets.sort(), ['.agents/memory/index.md', path.relative(root, notes[0])]);
  git('add', '--', '.agents/memory');
  git('commit', '--only', '-qm', 'impl(book-room): records', '--', '.agents/memory');
  const resumed = dirty();
  assert.equal(resumed.clean, true);
  assert.ok(resumed.ignored.includes(path.relative(root, drafts[0])));
  assert.ok(resumed.ignored.includes(`${dir}/decisions.jsonl`));
});

test('implPaths dirty --resume-pending: 正規のファイルでも追跡済みの変更を止める', () => {
  const { root, git, write } = repo(null);
  const dir = '.distillery/runs/book-room';
  const decision = `${dir}/decisions.jsonl`;
  const review = `${dir}/reviews/contract/1/round1.md`;
  const prompt = `${dir}/reviews/contract/1/prompt-round2.md`;
  const dirty = (...args) => {
    const r = run(root, 'dirty', ...args);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const opts = ['--resume-pending'];
  write(decision, '{}\n');
  write(review);
  git('add', '--', decision, review);
  git('commit', '-qm', '記録');
  git('switch', '-qc', 'feature/book-room');
  write(decision, '{}\n{}\n');
  write(review, '書き換え\n');
  write(prompt);
  assert.deepEqual(dirty(...opts).targets, [decision, review, prompt], '控えがなければ除外しない');
  openPage(root, dir, 'contract');
  assert.deepEqual(dirty(...opts).targets, [decision, review]);
  git('add', '--', decision, review);
  assert.deepEqual(dirty(...opts).targets, [decision, review], 'ステージ済みの変更も止める');
  git('commit', '-qm', '記録を確定');
  assert.equal(dirty(...opts).clean, true);
  assert.deepEqual(dirty().targets, [prompt], '通常の clean 判定には例外を適用しない');
  git('switch', '-qc', 'feature/cancel-booking');
  assert.deepEqual(dirty(...opts).targets, [prompt], '開いた branch が違えば除外しない');
});

test('implPaths dirty --resume-pending: 各段の記録を許し、正規の名前のリンクやほかの機能・任意のファイルを止める', () => {
  const { root, git, write } = repo(null);
  write('README.md');
  git('add', 'README.md');
  git('commit', '-qm', '起点');
  git('switch', '-qc', 'feature/book-room');
  const dir = '.distillery/runs/book-room';
  for (const [stage, files] of [
    ['scenario', ['events.jsonl', 'handoff/scenario-20261216T013000Z.yaml', 'issues/20261216T013000Z_contract_fix-schema.md']],
    ['contract', ['reviews/contract/1/prompt-round2.md', 'reviews/contract/1/round2.failed-2.md']],
    ['scaffold', ['reports/gates.json', 'reports/unit.api.json']],
    ['tier', ['attempt-1/attempt.json', 'attempt-1/assumptions.api.yaml']],
    ['contract-gate', ['reports/contract.api.json']],
    ['integrate', ['reports/uc-bdd.json', 'reports/acceptance-api.json']],
    ['verify', ['attempt-1/findings.api.yaml', 'reviews/implementation-api/2/round1.late.md']],
    ['review', ['reports/gates.failed-2.json']],
    ['asbuilt', ['reviews/asbuilt/1/round1.md', 'reports/asbuilt.json', 'reports/depcruise.json']],
    ['deliver', ['reports/gates.prev.json', 'stages/deliver.done.yaml']],
  ]) {
    for (const file of files) write(`${dir}/${file}`);
    openPage(root, dir, stage);
    const d = JSON.parse(run(root, 'dirty', '--resume-pending').stdout);
    assert.equal(d.clean, true, `${stage}: ${JSON.stringify(d)}`);
    for (const file of files) assert.ok(d.ignored.includes(`${dir}/${file}`));
  }
  const outside = [`${dir}/notes.md`, `${dir}/reviews/asbuilt/1/notes.md`,
    `${dir}/reviews/asbuilt/1/round2.md.invalid.md`, '.distillery/runs/cancel-booking/decisions.jsonl', 'docs/README.md'];
  for (const file of outside) write(file);
  const link = `${dir}/reviews/asbuilt/1/round3.md`;
  fs.symlinkSync(path.join(root, 'README.md'), path.join(root, link));
  const d = JSON.parse(run(root, 'dirty', '--resume-pending').stdout);
  assert.deepEqual(d.targets.sort(), [...outside, link].sort());
});
