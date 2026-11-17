'use strict';
// 0.5.0: .gitignore の distillery2 の管理ブロックを、骨格の生成器の外で作る (genGitignore.js)。
// 骨格を担当が作る構成でも、実行の記録の置き場を git の管理外にできる (基盤の条件 C6)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation/scripts/genGitignore.js');
const G = require(SCRIPT);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'd2-gitignore-'));
const run = (cwd, args = []) => spawnSync(process.execPath, [SCRIPT, '--cwd', cwd, ...args], { encoding: 'utf8' });
const read = (cwd) => fs.readFileSync(path.join(cwd, '.gitignore'), 'utf8');
const BLOCK = [...G.MANAGED, ''].join('\n');

test('genGitignore: .gitignore が無ければ管理ブロックだけのファイルを作る。実行の記録・qlty の作業フォルダ・一時の worktree を管理外にする', () => {
  const c = tmp();
  assert.equal(run(c, ['--check']).status, 1, '無ければ古い扱い');
  assert.ok(!fs.existsSync(path.join(c, '.gitignore')), '--check は書かない');
  const r = run(c);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(c), BLOCK);
  for (const line of ['.distillery/runs/*/reports/', '.distillery/logs/', '.qlty/logs', '.qlty/plugin_cachedir', '.distillery/worktrees/', 'node_modules']) assert.ok(read(c).split('\n').includes(line), line);
  assert.equal(run(c, ['--check']).status, 0);
  // 2 回目は何も変えない
  run(c);
  assert.equal(read(c), BLOCK);
});

test('genGitignore: 担当が書いた行は変えず、管理ブロックが無ければ末尾に足す。あれば、その範囲だけを最新に置き換える', () => {
  const c = tmp();
  fs.writeFileSync(path.join(c, '.gitignore'), '__pycache__/\n*.pyc');
  run(c);
  assert.equal(read(c), `__pycache__/\n*.pyc\n\n${BLOCK}`);
  // 古い管理ブロック (行が足りない・余計な行がある) は、ブロックの範囲だけ置き換える
  const stale = ['dist/', '', G.MANAGED[0], '.distillery/runs/*/reports/', '.distillery/runs/*/attempt-*/', '', '# 担当が足した行', 'coverage/', ''].join('\n');
  fs.writeFileSync(path.join(c, '.gitignore'), stale);
  assert.equal(run(c, ['--check']).status, 1);
  run(c);
  assert.equal(read(c), ['dist/', '', ...G.MANAGED, '', '# 担当が足した行', 'coverage/', ''].join('\n'));
  assert.equal(run(c, ['--check']).status, 0);
  // 骨格の生成器 (genSkeleton.js) が作る .gitignore も、同じ管理ブロックを持つ
  assert.equal(G.replaceManaged(['node_modules/', '*.log', '', ...G.MANAGED, ''].join('\n')), ['node_modules/', '*.log', '', ...G.MANAGED, ''].join('\n'));
  assert.equal(G.replaceManaged('dist/\n'), null, '管理ブロックが無ければ null');
  assert.equal(run(c, ['--nope']).status, 2);
});
