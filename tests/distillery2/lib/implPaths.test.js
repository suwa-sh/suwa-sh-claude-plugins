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
