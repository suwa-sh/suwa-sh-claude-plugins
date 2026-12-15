'use strict';
// 変更ファイルの一覧: 日本語のパスを引用符と八進数の文字列にせず、そのまま返す
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { changedFilesFromGit } = require('../../../plugins/distillery2/skills/d2-asbuilt/scripts/changedFiles');

function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
}

test('changedFilesFromGit は日本語のパスをそのまま返す', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2cf-'));
  git(dir, ['init', '-q']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--no-verify', '-m', 'base']);
  const base = git(dir, ['rev-parse', 'HEAD']);
  fs.mkdirSync(path.join(dir, 'features', '会議室予約'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'features', '会議室予約', '予約 する.feature'), 'Feature: x\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--no-verify', '-m', 'change']);
  assert.deepEqual(changedFilesFromGit(dir, base).sort(), ['b.txt', 'features/会議室予約/予約 する.feature']);
  assert.equal(changedFilesFromGit(dir, null), null);
});

// ---- 0.5.0: 載せ直した機能の変更ファイルは、最後の載せ直しの分岐元から引く ----
test('changedFilesOfRun: 載せ直した機能は、最後の載せ直しの base_head (載せ直した先の main) から引く。最初の分岐元から引くと、上流の直しのファイルが混ざる', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const { changedFilesOfRun } = require('../../../plugins/distillery2/skills/d2-asbuilt/scripts/changedFiles');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-changed-'));
  const g = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (rel, text, msg) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD'); };
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  const first = commit('docs/base.md', 'base\n', 'base');
  const upstream = commit('docs/adr/0002-上流の直し.md', '# 上流\n', 'decide: feedback');
  g('switch', '-q', '-c', 'feature/x');
  commit('apps/backend/src/予約.go', 'package x\n', 'impl(x): resume after upstream');
  const started = { type: 'branch_started', base_head: first };
  assert.deepEqual(changedFilesOfRun(root, [started]), ['apps/backend/src/予約.go', 'docs/adr/0002-上流の直し.md'], '載せ直しの記録が無ければ、分岐元から');
  assert.deepEqual(changedFilesOfRun(root, [started, { type: 'resumed_after_upstream', base_head: upstream, from_head: first }]), ['apps/backend/src/予約.go']);
  assert.equal(changedFilesOfRun(root, []), null, '分岐元の記録が無ければ null');
});
