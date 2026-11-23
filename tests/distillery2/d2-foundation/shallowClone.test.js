'use strict';
// 浅い clone (履歴の一部だけ) と生成物の鮮度の検査 (実地確認 T1 の問題 1)。
// 生成物は、基準の commit の ID を git の履歴から引いて持つ。CI の既定の取り方 (履歴 1 commit) では必ず食い違い、最初の PR の CI が落ちた。
//  - CI の定義の読み手が、一括チェックを呼ぶ job がリポを全履歴で取り出すことを確かめる (基盤の受理の検査の ci)
//  - 鮮度の検査 (--check) と一括チェックが、浅い clone を見分けて、理由の分かる文を出す
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const W = require(path.join(SKILLS, 'd2-common/scripts/lib/ciWorkflows.js'));
const basis = require(path.join(SKILLS, 'd2-common/scripts/lib/basis.js'));
const GC = require(path.join(SKILLS, 'd2-foundation/scripts/genCheck'));
const { stringifyYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));
const ADR_FIXTURE = path.join(__dirname, 'fixtures/adr');

const g = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const node = (cwd, script, args, env = {}) => spawnSync(process.execPath, [path.join(SKILLS, script), ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });

const CALL = { run: 'node scripts/check.mjs --mode ci' };
const jobOf = (...steps) => W.checkCalls({ jobs: { check: { steps } } });

test('CI の定義: 一括チェックを呼ぶ job が、手順の前でリポを全履歴で取り出していれば shallow は空', () => {
  for (const depth of [0, '0']) {
    const c = jobOf({ uses: 'actions/checkout@v4', with: { 'fetch-depth': depth, 'persist-credentials': false } }, { run: 'npm ci' }, CALL);
    assert.deepEqual([c.jobs, c.shallow], [['check'], []], String(depth));
  }
  // commit で固定した書き方、名前付きの手順でも同じ
  assert.deepEqual(jobOf({ name: '取り出し', uses: 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683', with: { 'fetch-depth': 0 } }, CALL).shallow, []);
  // 別のリポを取り出す手順 (with.repository) は数えない。自分のリポの手順が全履歴なら通る
  assert.deepEqual(jobOf({ uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } }, { uses: 'actions/checkout@v4', with: { repository: 'o/tools', path: 'tools' } }, CALL).shallow, []);
});

test('CI の定義: 全履歴で取り出していない job は、理由を付けて shallow に入る', () => {
  const reason = (...steps) => { const c = jobOf(...steps); assert.deepEqual(c.jobs, ['check']); return c.shallow.map((s) => s.reason).join(''); };
  assert.match(reason({ uses: 'actions/checkout@v4' }, CALL), /with\.fetch-depth が無い \(既定は履歴 1 commit\)/);
  assert.match(reason({ uses: 'actions/checkout@v4', with: { 'persist-credentials': false } }, CALL), /with\.fetch-depth が無い/);
  assert.match(reason({ uses: 'actions/checkout@v4', with: { 'fetch-depth': 1 } }, CALL), /fetch-depth が 0 でない \(1\)/);
  assert.match(reason({ uses: 'actions/checkout@v4', with: { 'fetch-depth': 50 } }, CALL), /fetch-depth が 0 でない \(50\)/);
  assert.match(reason({ run: 'git clone --depth 1 "$REPO" .' }, CALL), /リポを取り出す手順 \(uses: actions\/checkout\) が無い/);
  // 一括チェックの後で取り出しても、検査の時点では浅い
  assert.match(reason(CALL, { uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } }), /リポを取り出す手順 \(uses: actions\/checkout\) が無い/);
  // 条件の付いた手順は、動くと限らない
  assert.match(reason({ uses: 'actions/checkout@v4', if: "github.event_name == 'push'", with: { 'fetch-depth': 0 } }, CALL), /if がある/);
  // 後から浅く取り出し直していれば、浅い
  assert.match(reason({ uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } }, { uses: 'actions/checkout@v4' }, CALL), /with\.fetch-depth が無い/);
  // 別のリポだけを全履歴で取り出していても、自分のリポは浅い
  assert.match(reason({ uses: 'actions/checkout@v4' }, { uses: 'actions/checkout@v4', with: { repository: 'o/tools', 'fetch-depth': 0 } }, CALL), /with\.fetch-depth が無い/);
  // 絞った呼び出しだけの job と、呼び出しの無い job は対象外
  const c = W.checkCalls({ jobs: { lint: { steps: [{ uses: 'actions/checkout@v4' }, { run: 'node scripts/check.mjs --mode ci --only lint' }] }, label: { steps: [{ uses: 'actions/checkout@v4' }] } } });
  assert.deepEqual([c.jobs, c.shallow], [[], []]);
});

/** 決定の記録と、そこから作った開発ルール・決定の索引・依存の向きの検査の設定を commit したリポ。commit は 2 つ (生成物の基準は 1 つ目) */
function sourceRepo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-shallow-'));
  const root = path.join(base, 'src');
  fs.mkdirSync(root);
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  fs.cpSync(ADR_FIXTURE, path.join(root, 'docs/adr'), { recursive: true });
  put(root, 'docs/requirements/requirements.md', '# 要求\n');
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'decide: adr');
  assert.equal(node(root, 'd2-foundation/scripts/genRules.js', ['--adr', 'docs/adr', '--out', 'docs/rules', '--cwd', '.']).status, 0);
  assert.equal(node(root, 'd2-decide/scripts/genAdrIndex.js', ['docs/adr', 'docs/adr/index.md', 'requirements=docs/requirements']).status, 0);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'foundation: rules');
  const clone = (name, ...opts) => { const dir = path.join(base, name); g(base, 'clone', '-q', ...opts, `file://${root}`, dir); return dir; };
  return { base, root, clone };
}
const rulesCheck = (cwd) => node(cwd, 'd2-foundation/scripts/genRules.js', ['--adr', 'docs/adr', '--out', 'docs/rules', '--cwd', '.', '--check']);
const indexCheck = (cwd) => node(cwd, 'd2-decide/scripts/genAdrIndex.js', ['docs/adr', 'docs/adr/index.md', 'requirements=docs/requirements', '--check']);

test('鮮度の検査: 全履歴の clone では最新で、浅い clone の文は出ない', () => {
  const s = sourceRepo();
  const full = s.clone('full');
  assert.equal(basis.isShallow(full), false);
  for (const r of [rulesCheck(full), indexCheck(full)]) {
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /up to date/);
    assert.doesNotMatch(r.stdout, /浅い clone/);
  }
});

test('鮮度の検査: 履歴 1 commit の clone では古いと判定し、浅い clone が理由だと分かる文を出す', () => {
  const s = sourceRepo();
  const shallow = s.clone('shallow', '--depth', '1');
  assert.equal(basis.isShallow(shallow), true);
  const rules = rulesCheck(shallow);
  assert.equal(rules.status, 1, rules.stdout);
  assert.match(rules.stdout, /STALE docs\/rules\/common\.md/);
  assert.match(rules.stdout, /genRules --check: 浅い clone \(履歴の一部だけを取ったリポ\) なので、基準の commit を git の履歴から引けず/);
  const index = indexCheck(shallow);
  assert.equal(index.status, 1, index.stdout);
  assert.match(index.stdout, /genAdrIndex --check: 浅い clone/);
  // 全履歴を取り直せば通る (生成物そのものは古くない)
  g(shallow, 'fetch', '-q', '--unshallow');
  assert.equal(rulesCheck(shallow).status, 0);
  assert.equal(indexCheck(shallow).status, 0);
});

test('鮮度の検査: 全履歴のリポで本当に古い生成物には、浅い clone の文を出さない', () => {
  const s = sourceRepo();
  fs.appendFileSync(path.join(s.root, 'docs/rules/common.md'), '\n手で足した行\n');
  const r = rulesCheck(s.root);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /浅い clone/);
});

test('一括チェック: 浅い clone で生成物の鮮度が落ちたら、最後のまとめに理由を添える。全履歴の clone では添えない', () => {
  const s = sourceRepo();
  put(s.root, '.distillery/config.yaml', stringifyYaml({ tiers: [], commands: {}, capabilities: { browser: false } }));
  put(s.root, '.gitignore', '.distillery/logs/\n');
  assert.equal(GC.run({ cwd: s.root, config: '.distillery/config.yaml' }).code, 0);
  g(s.root, 'add', '-A');
  g(s.root, 'commit', '-q', '--no-verify', '-m', 'foundation: check');
  const check = (cwd) => spawnSync(process.execPath, ['scripts/check.mjs', '--mode', 'ci', '--only', 'generate'], { cwd, encoding: 'utf8', env: { ...process.env, D2_SKILLS: SKILLS } });
  const shallow = check(s.clone('shallow', '--depth', '1'));
  assert.equal(shallow.status, 1, shallow.stdout);
  assert.match(shallow.stdout, /FAIL \[generate\] rules — 浅い clone \(履歴の一部だけを取ったリポ\) では、生成物の基準の commit を git の履歴から引けない/);
  assert.match(shallow.stdout, /FAIL \[generate\] adr-index — 浅い clone/);
  const full = check(s.clone('full'));
  assert.doesNotMatch(full.stdout, /浅い clone/);
  assert.doesNotMatch(full.stdout, /FAIL \[generate\] (rules|adr-index)/);
});

test('別の場所 (with.path) へ全履歴で取り出していても、一括チェックを回すルートの取り出しが浅ければ落とす', () => {
  const CI = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/ciWorkflows');
  const doc = (steps) => ({ name: 'ci', on: { pull_request: null }, jobs: { check: { 'runs-on': 'ubuntu-latest', steps: [...steps, { run: 'node scripts/check.mjs --mode ci' }] } } });
  const shallowRoot = CI.checkCalls(doc([{ uses: 'actions/checkout@v4' }, { uses: 'actions/checkout@v4', with: { 'fetch-depth': 0, path: 'other' } }]));
  assert.equal(shallowRoot.shallow.length, 1);
  assert.match(shallowRoot.shallow[0].reason, /fetch-depth が無い/);
  const fullRoot = CI.checkCalls(doc([{ uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } }, { uses: 'actions/checkout@v4', with: { path: 'other' } }]));
  assert.deepEqual(fullRoot.shallow, []);
  // with.path がルートを指す書き方 ("."・"./"・空) は、ルートへの取り出しとして見る
  for (const root of ['.', './', '']) {
    assert.deepEqual(CI.checkCalls(doc([{ uses: 'actions/checkout@v4', with: { 'fetch-depth': 0, path: root } }])).shallow, [], root);
    const later = CI.checkCalls(doc([{ uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } }, { uses: 'actions/checkout@v4', with: { path: root } }]));
    assert.match(later.shallow[0].reason, /fetch-depth が無い/, `${root}: 後からルートへ浅く取り出し直した`);
  }
});
