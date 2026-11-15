'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const read = (rel) => fs.readFileSync(path.join(SKILLS, rel), 'utf8');

test('0.5.0: main へ取り込む前のコマンド (pre_merge) は、squash の直後・main の早送りの前に回し、落ちたら取り込まない', () => {
  const d = read('d2-run/references/main-merge.md');
  const squash = d.indexOf('`git commit -F <本文>` (exactly 1 commit)');
  const pre = d.indexOf('実行設定に `commands.pre_merge`');
  const ff = d.indexOf('`git merge --ff-only feature/<slug>`');
  assert.ok(squash >= 0 && pre > squash && ff > pre, 'squash → pre_merge → 早送り の順');
  assert.match(d, /`\{sha\}` を squash commit のフル sha \(`git rev-parse HEAD`\)、`\{branch\}` を `feature\/<slug>` に置き換えて実行する/);
  assert.match(d, /exit 0 でなければ main に取り込まずに止まって報告する/);
});

test('0.5.0: pre_merge は機械チェックの ADR から設定に出る (書かなければ出ない)', () => {
  const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks'));
  const tiers = [{ id: 'facade', dir: 'facade', lang: 'bash' }];
  assert.equal(checks.repoCheckCommands(null, tiers).pre_merge, undefined);
  assert.equal(checks.repoCheckCommands({ repo: { pre_merge: { cmd: 'scripts/wait-ci.sh {branch} {sha}' } } }, tiers).pre_merge, 'scripts/wait-ci.sh {branch} {sha}');
});
