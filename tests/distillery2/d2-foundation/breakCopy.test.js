'use strict';
// 壊して確かめるための写し: commit 済みの中身に、commit していない変更を重ねる。対象リポは変えない
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation/scripts/breakCopy.js');

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-breakcopy-')));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  const write = (rel, body = 'x\n') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  write('.gitignore', '.distillery/logs/\nnode_modules/\n');
  write('docs/adr/0001-x.md', '# x\n');
  write('apps/api/src/a.ts', 'export const a = 1;\n');
  write('apps/api/src/gone.ts', 'export const gone = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  return { root, git, write };
}
const run = (root, ...args) => spawnSync(process.execPath, [script, '--cwd', root, ...args], { encoding: 'utf8' });

test('breakCopy: commit 済みの中身に、担当の commit していない変更 (変更・新規・削除) を重ねた写しを作る。対象リポは変えない', () => {
  const { root, git, write } = repo();
  // 担当の作業 (commit していない)
  write('apps/api/src/a.ts', 'export const a = 2;\n');
  write('apps/api/test/a.test.ts', 'test\n');
  write('scripts/db/test-db.sh', '#!/bin/sh\n');
  fs.chmodSync(path.join(root, 'scripts/db/test-db.sh'), 0o755);
  fs.rmSync(path.join(root, 'apps/api/src/gone.ts'));
  write('node_modules/x/index.js', 'ignored\n');
  const before = git('status', '--porcelain', '--untracked-files=all');
  const r = run(root, '--name', 'format');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out, { dir: '.distillery/logs/break-check/format', overlaid: 3, removed: 1 });
  const copy = path.join(root, out.dir);
  assert.equal(fs.readFileSync(path.join(copy, 'apps/api/src/a.ts'), 'utf8'), 'export const a = 2;\n', '変えたファイル');
  assert.ok(fs.existsSync(path.join(copy, 'apps/api/test/a.test.ts')), '新しいファイル');
  assert.ok(fs.statSync(path.join(copy, 'scripts/db/test-db.sh')).mode & 0o100, '実行の権限を保つ');
  assert.ok(!fs.existsSync(path.join(copy, 'apps/api/src/gone.ts')), '消したファイル');
  assert.ok(fs.existsSync(path.join(copy, 'docs/adr/0001-x.md')), 'commit 済みのファイル');
  assert.ok(!fs.existsSync(path.join(copy, 'node_modules')), 'git 管理外のものは写さない');
  // 写しは git のリポ (検査の道具が動く)。対象リポの状態は変わらない
  assert.equal(execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: copy, encoding: 'utf8' }).trim(), 'true');
  assert.equal(fs.realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: copy, encoding: 'utf8' }).trim()), fs.realpathSync(copy));
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), before, '対象リポの作業ツリーと index は変えない');
  // 写しを壊しても、対象リポは変わらない
  fs.writeFileSync(path.join(copy, 'apps/api/src/a.ts'), 'broken\n');
  assert.equal(fs.readFileSync(path.join(root, 'apps/api/src/a.ts'), 'utf8'), 'export const a = 2;\n');
  // 回し直すと、前の写しを捨てて作り直す (壊した中身が残らない)
  assert.equal(run(root, '--name', 'format').status, 0);
  assert.equal(fs.readFileSync(path.join(copy, 'apps/api/src/a.ts'), 'utf8'), 'export const a = 2;\n');
});

test('breakCopy: 名前が無い・形が違う・git のリポでないときは、写しを作らない', () => {
  const { root } = repo();
  assert.equal(run(root).status, 2);
  assert.equal(run(root, '--name', '../x').status, 2);
  assert.equal(run(root, '--nope').status, 2);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-breakcopy-plain-'));
  assert.equal(run(plain, '--name', 'x').status, 1);
});

test('breakCopy: stage した変更 (新しいファイル・削除・名前の付け替え・変更) も写る。stage の有無で写しが変わらない', () => {
  const { root, git, write } = repo();
  write('apps/api/src/a.ts', 'export const a = 2;\n');
  write('apps/api/test/contract/new.test.ts', 'staged new\n');
  write('apps/api/migrations/0001.sql', 'create table t (id int);\n');
  git('add', '-A');
  git('rm', '-q', 'apps/api/src/gone.ts');
  git('mv', 'docs/adr/0001-x.md', 'docs/adr/0001-renamed.md');
  // stage した後で、さらに作業ツリーを変えたファイル (写すのは作業ツリーの中身)
  write('apps/api/test/contract/new.test.ts', 'staged new, then edited\n');
  // stage した新しいファイルを、作業ツリーで消した (写しには出ない)
  write('apps/api/src/tmp.ts', 'tmp\n');
  git('add', 'apps/api/src/tmp.ts');
  fs.rmSync(path.join(root, 'apps/api/src/tmp.ts'));
  const before = git('status', '--porcelain', '--untracked-files=all');
  const r = run(root, '--name', 'staged');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual({ overlaid: out.overlaid, removed: out.removed }, { overlaid: 4, removed: 2 });
  const copy = path.join(root, out.dir);
  assert.equal(fs.readFileSync(path.join(copy, 'apps/api/src/a.ts'), 'utf8'), 'export const a = 2;\n', 'stage した変更');
  assert.equal(fs.readFileSync(path.join(copy, 'apps/api/test/contract/new.test.ts'), 'utf8'), 'staged new, then edited\n', 'stage した新しいファイル (中身は作業ツリー)');
  assert.ok(fs.existsSync(path.join(copy, 'apps/api/migrations/0001.sql')), 'stage した新しいファイル');
  assert.ok(!fs.existsSync(path.join(copy, 'apps/api/src/gone.ts')), 'stage した削除');
  assert.ok(!fs.existsSync(path.join(copy, 'docs/adr/0001-x.md')), '名前の付け替えの元');
  assert.equal(fs.readFileSync(path.join(copy, 'docs/adr/0001-renamed.md'), 'utf8'), '# x\n', '名前の付け替えの先');
  assert.ok(!fs.existsSync(path.join(copy, 'apps/api/src/tmp.ts')), 'stage した後に消したファイル');
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), before, '対象リポの作業ツリーと index は変えない');
});
