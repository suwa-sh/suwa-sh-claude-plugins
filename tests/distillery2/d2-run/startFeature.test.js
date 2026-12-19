'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { readEvents } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/runState');

const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/startFeature.js');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const start = (root, slug) => spawnSync(process.execPath, [script, root, slug], { encoding: 'utf8' });

function repo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-start-feature-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-qb', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'commit', '--allow-empty', '-qm', '最初の commit');
  return root;
}

test('feature の起点は現在の branch の HEAD を使い、再実行で記録を変えない', (t) => {
  const root = repo(t);
  git(root, 'switch', '-qc', 'upstream/room-rules');
  git(root, 'commit', '--allow-empty', '-qm', '部屋のルール');
  const base = git(root, 'rev-parse', 'HEAD');
  const result = start(root, 'book-room');
  assert.equal(result.status, 0, result.stderr);
  const { run, event } = JSON.parse(result.stdout);
  assert.equal(git(root, 'branch', '--show-current'), 'feature/book-room');
  assert.deepEqual([event.base_branch, event.base_head, event.feature_branch], ['upstream/room-rules', base, 'feature/book-room']);
  assert.deepEqual(readEvents(run).map((e) => e.type), ['run_opened', 'branch_started']);
  git(root, 'commit', '--allow-empty', '-qm', '機能の変更');
  assert.deepEqual(JSON.parse(start(root, 'book-room').stdout).event, event);
  assert.equal(readEvents(run).length, 2);
});

test('開始条件を満たさないときは feature と branch_started を作らない', (t) => {
  const root = repo(t);
  const invalid = start(root, '../elsewhere');
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /slug/);
  git(root, 'switch', '--detach', '-q');
  const detached = start(root, 'book-room');
  assert.equal(detached.status, 2);
  assert.match(detached.stderr, /detached HEAD/);
  git(root, 'switch', '-q', 'main');
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, 'docs', 'draft.md'), '未確定');
  const dirty = start(root, 'book-room');
  assert.equal(dirty.status, 2);
  assert.match(dirty.stderr, /未確定の変更/);
  assert.equal(git(root, 'branch', '--list', 'feature/*'), '');
  assert.ok(!fs.existsSync(path.join(root, '.distillery')));
});

test('再実行は最後の有効な訂正と載せ直しを runState と同じ順で選び、記録を追加しない', (t) => {
  const root = repo(t);
  const { run, event } = JSON.parse(start(root, 'book-room').stdout);
  const file = path.join(run, 'events.jsonl');
  git(root, 'commit', '--allow-empty', '-qm', '訂正した起点');
  const corrected = { ...event, seq: event.seq + 1, base_head: git(root, 'rev-parse', 'HEAD') };
  const withoutBase = { ...corrected, seq: corrected.seq + 1, base_head: undefined };
  fs.appendFileSync(file, JSON.stringify(corrected) + '\n' + JSON.stringify(withoutBase) + '\n');
  const restart = () => {
    const result = start(root, 'book-room');
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).event;
  };
  const { effectiveBaseHead } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/runState');
  const expected = () => effectiveBaseHead(readEvents(run));
  assert.deepEqual(restart(), corrected);
  assert.equal(restart().base_head, expected());
  git(root, 'commit', '--allow-empty', '-qm', '載せ直した起点');
  const resumed = { type: 'resumed_after_upstream', seq: withoutBase.seq + 1, base_head: git(root, 'rev-parse', 'HEAD') };
  fs.appendFileSync(file, JSON.stringify(resumed) + '\n');
  assert.deepEqual(restart(), resumed);
  assert.equal(restart().base_head, expected());
  assert.equal(readEvents(run).length, 5);
});
