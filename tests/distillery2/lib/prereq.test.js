'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/prereq.js');

function run(root, { home, skillDirs = '' }) {
  const r = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, D2_SKILL_DIRS: skillDirs } });
  return { code: r.status, json: JSON.parse(r.stdout.trim()) };
}

function skill(dir, name) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: x\n---\n`);
}

function harness(root) {
  for (const f of ['.agents/harness.yaml', '.agents/memory/index.md', 'AGENTS.md', 'docs/README.md']) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), 'x\n');
  }
}

test('prereq: 要るスキル (human-html-review・mid-harness) が無ければ install-skills。review-refute-loop は無くても止めない', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-'));
  harness(root);
  const none = run(root, { home });
  assert.equal(none.code, 1);
  assert.equal(none.json.next, 'install-skills');
  assert.deepEqual(none.json.skills.map((s) => [s.name, s.required, s.found]), [['human-html-review', true, null], ['mid-harness', true, null], ['review-refute-loop', false, null]]);
  // プラグインの置き場 (版のフォルダの下) から見つける
  const cache = path.join(home, '.claude/plugins/cache/mk/toolbox/0.12.1/skills');
  skill(cache, 'human-html-review');
  const half = run(root, { home });
  assert.equal(half.json.next, 'install-skills', 'mid-harness が無い');
  skill(cache, 'mid-harness');
  const ok = run(root, { home });
  assert.deepEqual([ok.code, ok.json.ok, ok.json.next], [0, true, 'ok']);
  assert.equal(ok.json.skills.find((s) => s.name === 'review-refute-loop').found, null);
});

test('prereq: スキルがそろっていて、リポに中ハーネスが無ければ mid-harness-init (足りないファイルを返す)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-'));
  const dirs = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-skills-'));
  for (const n of ['human-html-review', 'mid-harness', 'review-refute-loop']) skill(dirs, n);
  const a = run(root, { home, skillDirs: dirs });
  assert.deepEqual([a.code, a.json.next, a.json.harness.applied], [1, 'mid-harness-init', false]);
  assert.deepEqual(a.json.harness.missing, ['.agents/harness.yaml', '.agents/memory/index.md', 'AGENTS.md', 'docs/README.md']);
  harness(root);
  fs.rmSync(path.join(root, '.agents/memory/index.md'));
  assert.deepEqual(run(root, { home, skillDirs: dirs }).json.harness.missing, ['.agents/memory/index.md'], '記憶の入口だけ無くても、そろっていない');
  harness(root);
  assert.equal(run(root, { home, skillDirs: dirs }).code, 0);
  // リポの中に平置きしたスキルも見つける
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-'));
  harness(root2);
  skill(path.join(root2, '.agents/skills'), 'human-html-review');
  skill(path.join(root2, '.claude/skills'), 'mid-harness');
  const inRepo = run(root2, { home });
  assert.equal(inRepo.code, 0);
  // リポの中にしか無いスキルは、在ることは認めるが、スクリプトを実行してよい場所 (trusted) には数えない
  assert.deepEqual(inRepo.json.skills.map((s) => [s.name, Boolean(s.found), s.trusted]), [['human-html-review', true, null], ['mid-harness', true, null], ['review-refute-loop', false, null]]);
  // レビューの runner も、リポの中からは選ばない (置かれたスクリプトを確認なしで実行しない)。利用者の側の場所からは選ぶ
  const prereq = require(SCRIPT);
  const runnerRel = path.join('review-refute-loop', 'scripts', 'codex-review-job.sh');
  skill(path.join(root2, '.agents/skills'), 'review-refute-loop');
  fs.mkdirSync(path.dirname(path.join(root2, '.agents/skills', runnerRel)), { recursive: true });
  fs.writeFileSync(path.join(root2, '.agents/skills', runnerRel), '#!/bin/sh\n');
  const saved = process.env.D2_SKILL_DIRS;
  try {
    delete process.env.D2_SKILL_DIRS;
    const trusted = prereq.trustedSkillDir(root2, 'review-refute-loop');
    assert.ok(trusted === null || !trusted.startsWith(root2), `リポの中を返さない: ${trusted}`);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-skills-'));
    skill(outside, 'review-refute-loop');
    process.env.D2_SKILL_DIRS = outside;
    assert.equal(prereq.trustedSkillDir(root2, 'review-refute-loop'), path.join(outside, 'review-refute-loop'));
  } finally { if (saved === undefined) delete process.env.D2_SKILL_DIRS; else process.env.D2_SKILL_DIRS = saved; }
});

test('prereq: ひな形を展開しただけで commit していない (git が追跡していない) リポは、そろっていると見ない', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-'));
  const dirs = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prereq-skills-'));
  for (const n of ['human-html-review', 'mid-harness']) skill(dirs, n);
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  harness(root);
  const half = run(root, { home, skillDirs: dirs });
  assert.deepEqual([half.code, half.json.next], [1, 'mid-harness-init']);
  assert.deepEqual(half.json.harness, { applied: false, missing: [], untracked: ['.agents/harness.yaml', '.agents/memory/index.md', 'AGENTS.md', 'docs/README.md'] });
  // stage しただけ (commit の前に切れた) も、そろっていない (次の段の commit に、中ハーネスの一式が混ざらない)
  git('add', '-A');
  assert.equal(run(root, { home, skillDirs: dirs }).json.harness.untracked.length, 4);
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'chore: mid-harness');
  const done = run(root, { home, skillDirs: dirs });
  assert.deepEqual([done.code, done.json.harness.untracked], [0, []]);
});

test('prereq: 引数が無ければ exit 2', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});
