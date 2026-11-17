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

test('0.5.0: pre_merge は機械チェックの ADR の観点から外した (PR の CI が同じ役割を果たす)。書けば誤りで、実行設定には出ない', () => {
  const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks'));
  const { checksOf, PLAIN_REPO, BASH_TIER } = require('../checksFixture');
  const tiers = [{ id: 'facade', dir: 'facade', lang: 'bash' }];
  assert.ok(!checks.REPO_ASPECTS.includes('pre_merge'));
  assert.equal(checks.repoCheckCommands(checksOf({ tiers: { '*': BASH_TIER } }), tiers).pre_merge, undefined);
  const declared = checksOf({ repo: { ...PLAIN_REPO, pre_merge: { cmd: 'scripts/wait-ci.sh {branch} {sha}' } }, tiers: { '*': BASH_TIER } });
  assert.match(checks.validateChecks(declared, tiers).join('\n'), /checks\.repo\.pre_merge: 観点は .*pre_merge は 0\.5\.0 で外した/);
  assert.equal(checks.repoCheckCommands(declared, tiers).pre_merge, undefined);
});
