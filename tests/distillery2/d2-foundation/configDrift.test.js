'use strict';
// 決定の直しで実行設定に出る欄が変わったことを機械で見つけ、基盤への課題を機械で作る (進行役が気づくことに頼らない)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILL = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation');
const DRIFT = path.join(SKILL, 'scripts/configDrift.js');
const GEN = path.join(SKILL, 'scripts/genConfig.js');
const { diffPaths } = require(DRIFT);

function repo() {
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-drift-'));
  fs.cpSync(path.join(__dirname, 'fixtures/adr'), path.join(c, 'docs/adr'), { recursive: true });
  fs.mkdirSync(path.join(c, 'contracts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fixtures/contracts.json'), path.join(c, 'contracts/contracts.json'));
  const g = spawnSync(process.execPath, [GEN, '--cwd', c, '--adr', 'docs/adr', '--contracts', 'contracts/contracts.json', '--out', '.distillery/config.yaml'], { encoding: 'utf8' });
  assert.equal(g.status, 0, g.stdout + g.stderr);
  return c;
}
function drift(cwd, ...args) {
  const r = spawnSync(process.execPath, [DRIFT, '--cwd', cwd, ...args], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* 出力なし */ }
  return { code: r.status, json, err: r.stderr };
}
function editAdr(cwd, from, to) {
  const f = path.join(cwd, 'docs/adr/0001-tiers.md');
  const t = fs.readFileSync(f, 'utf8');
  assert.ok(t.includes(from), `見本の決定の記録に ${from} がある`);
  fs.writeFileSync(f, t.replace(from, to));
}

test('決定の記録が変わっていなければ差は無い。今の実行設定は書き換えない', () => {
  const c = repo();
  const before = fs.readFileSync(path.join(c, '.distillery/config.yaml'), 'utf8');
  const r = drift(c, '--file-issue');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json, { changed: false, paths: [], issue: null, duplicate: false, updated: false });
  assert.equal(fs.readFileSync(path.join(c, '.distillery/config.yaml'), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(c, 'docs/feedback')), '差が無ければ課題を書かない');
});

test('見本を指定しても同じ決定の記録からの再生成には差が出ない', (t) => {
  const c = repo();
  t.after(() => fs.rmSync(c, { recursive: true, force: true }));
  fs.appendFileSync(path.join(c, '.distillery/config.yaml'), '\nfoundation_sample: send-notice\n');
  const unchanged = drift(c, '--file-issue');
  assert.equal(unchanged.code, 0, unchanged.err);
  assert.deepEqual(unchanged.json.paths, []);
  assert.equal(unchanged.json.issue, null);
  editAdr(c, '"build":{"cmd":"npm run build -w {dir}"}', '"build":{"cmd":"npm run build:all -w {dir}"}');
  assert.deepEqual(drift(c).json.paths, [
    'tiers[backend-api].commands.build', 'tiers[frontend].commands.build', 'tiers[worker].commands.build',
  ]);
});

test('決定の記録が CI の準備とコマンドを変えたら、変わった欄を出す。--file-issue で基盤への課題を 1 件書き、回し直しても重ねない', () => {
  const c = repo();
  editAdr(c, '"ci":{"setup":[]}', '"ci":{"setup":[{"name":"Node.js を入れる","uses":"actions/setup-node@v4"}]}');
  editAdr(c, '"build":{"cmd":"npm run build -w {dir}"}', '"build":{"cmd":"npm run build:all -w {dir}"}');
  const before = fs.readFileSync(path.join(c, '.distillery/config.yaml'), 'utf8');
  // 調べるだけ (--file-issue なし)
  const dry = drift(c);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(dry.json.changed, true);
  assert.ok(dry.json.paths.includes('ci.setup'), JSON.stringify(dry.json.paths));
  assert.ok(dry.json.paths.includes('tiers[backend-api].commands.build'), JSON.stringify(dry.json.paths));
  assert.equal(dry.json.issue, null);
  assert.ok(!fs.existsSync(path.join(c, 'docs/feedback')));
  // 課題にする
  fs.mkdirSync(path.join(c, 'docs/feedback'), { recursive: true });
  fs.writeFileSync(path.join(c, 'docs/feedback/20261118_000000_ci-setup.md'), '---\nkind: rule\ntarget_step: decide\ntitle: CI の準備を直す\nchain: root-issue\nchain_depth: 1\n---\n本文\n');
  const r = drift(c, '--file-issue', '--chain-from', 'docs/feedback/20261118_000000_ci-setup.md');
  assert.equal(r.code, 0, r.err);
  assert.match(r.json.issue, /^docs\/feedback\/\d{8}_\d{6}_decide_config-drift_config-drift\.md$/);
  const t = fs.readFileSync(path.join(c, r.json.issue), 'utf8');
  assert.match(t, /^kind: foundation$/m);
  assert.match(t, /^target_step: foundation$/m);
  assert.match(t, /^chain: root-issue$/m, '連鎖の元を引き継ぐ');
  assert.match(t, /^chain_depth: 2$/m);
  assert.match(t, /- `ci\.setup`/);
  assert.match(t, /## 推奨の直し方\n\n進行役が、実行設定と一括チェックを作り直す/);
  assert.equal(fs.readFileSync(path.join(c, '.distillery/config.yaml'), 'utf8'), before, '今の実行設定は書き換えない');
  // 回し直し: 課題が既にあるので書かない。既にある課題を返す (差があれば、課題は必ず返る)
  const again = drift(c, '--file-issue');
  assert.equal(again.json.changed, true);
  assert.equal(again.json.issue, r.json.issue);
  assert.equal(again.json.duplicate, true);
  assert.equal(again.json.updated, false, '差が同じなら、課題を書き換えない');
  assert.equal(fs.readdirSync(path.join(c, 'docs/feedback')).length, 2);
  // 差が増えた後の回し直しも、既にある課題を返す (題名は変わるが、課題は重ねない)
  editAdr(c, '"cmd":"npm run build:all -w {dir}"', '"cmd":"npm run build:every -w {dir}"');
  const more = drift(c, '--file-issue');
  assert.deepEqual([more.json.changed, more.json.issue, more.json.duplicate], [true, r.json.issue, true]);
  assert.equal(fs.readdirSync(path.join(c, 'docs/feedback')).length, 2);
  // 後から増えた差 (lint) は、既にある課題の題名と「変わる欄」に入る。ほかの欄 (連鎖・推奨の直し方) は残る
  editAdr(c, '"lint":{"cmd":"npm run lint -w {dir}"}', '"lint":{"cmd":"npm run lint:strict -w {dir}"}');
  const grown = drift(c, '--file-issue');
  assert.equal(grown.code, 0, grown.err);
  assert.deepEqual([grown.json.issue, grown.json.duplicate, grown.json.updated], [r.json.issue, true, true]);
  assert.ok(grown.json.paths.includes('tiers[backend-api].commands.lint'), JSON.stringify(grown.json.paths));
  const t2 = fs.readFileSync(path.join(c, r.json.issue), 'utf8');
  for (const p of grown.json.paths) assert.ok(t2.includes(`- \`${p}\``), `本文の変わる欄に ${p}`);
  assert.match(t2, /^chain: root-issue$/m);
  assert.match(t2, /## 推奨の直し方\n\n進行役が、実行設定と一括チェックを作り直す/);
  assert.equal(drift(c, '--file-issue').json.updated, false, '同じ差で回し直しても、書き換えない');
});

test('実行設定を作り直せない・今の実行設定が無い・引数の誤りは、差なしにしない', () => {
  const c = repo();
  editAdr(c, 'checks: {', 'checks_removed: {');
  const r = drift(c);
  assert.equal(r.code, 1);
  assert.match(r.err, /実行設定を作り直せない/);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-drift-'));
  assert.equal(drift(empty).code, 1);
  assert.equal(drift(c, '--chain-from', 'x.md').code, 2);
  assert.equal(drift(c, '--nope').code, 2);
});

test('diffPaths: 入れ子の表は中まで辿り、id を持つ一覧は id で辿る。手順の並びは欄ごと比べる', () => {
  const a = { delivery: 'pr', tiers: [{ id: 'a', commands: { unit: 'x', build: 'b' } }, { id: 'b', commands: {} }], ci: { setup: [{ name: '1' }] }, models: { verifier: 'opus' } };
  const b = { delivery: 'local', tiers: [{ id: 'a', commands: { unit: 'y', build: 'b' } }], ci: { setup: [{ name: '1' }, { name: '2' }] }, models: { verifier: 'opus' }, test_db: { prepare: 'p' } };
  assert.deepEqual(diffPaths(a, b), ['ci.setup', 'delivery', 'test_db', 'tiers[a].commands.unit', 'tiers[b]']);
  assert.deepEqual(diffPaths(a, JSON.parse(JSON.stringify(a))), []);
  assert.deepEqual(diffPaths({ tiers: [{ id: 'a' }, { id: 'b' }] }, { tiers: [{ id: 'b' }, { id: 'a' }] }), ['tiers'], '並びだけの違いも出す');
});
