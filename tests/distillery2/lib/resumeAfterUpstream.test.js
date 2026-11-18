'use strict';
// 0.3.0: 上流で止めた機能を、上流を直した後の main の上に写し直す (resumeAfterUpstream.js)。使い捨てのリポで衝突の組み合わせ・途中で止まる・main が進む・回数の上限を確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const SCRIPT = path.join(PLUGIN, 'd2-common/scripts/resumeAfterUpstream.js');
const R = require(SCRIPT);
const rs = require(path.join(PLUGIN, 'd2-common/scripts/lib/runState'));

const SLUG = 'book-room';

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function rd(root, rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }
const lines = (n, tag = '') => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag}`).join('\n') + '\n';

/** 作り直しのテスト用の表: docs/README.md を「README regenerated from <ファイル数>」で作り直す */
function table(tmp, { fail = false } = {}) {
  const gen = path.join(tmp, 'gen-readme.js');
  fs.writeFileSync(gen, fail
    ? "process.stderr.write('boom'); process.exit(1);\n"
    : "const fs=require('fs');const n=fs.readdirSync('apps/backend/src').length;fs.writeFileSync('docs/README.md','README regenerated from '+n+'\\n');\n");
  return [{ id: 'docs-readme', outputs: [/^docs\/README\.md$/], inputs: [], needs: 'docs', gen: [[gen]] }];
}

/**
 * main: 基になる commit → feature/<slug> を切って tier まで進め、決定の課題で止める → main に課題ファイルを入れ、決定の差分で消す。
 * featureEdit / mainEdit で衝突の組み合わせを作る
 */
function makeRepo({ featureEdit = () => {}, mainEdit = () => {}, resumeFrom = null, priorResumes = 0, stopStage = 'tier', target = 'decide' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-resume-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  w(root, 'docs/requirements/use-cases.yaml', `use_cases:\n  - slug: ${SLUG}\n    status: planned\n`);
  w(root, 'docs/README.md', 'README v0\n');
  w(root, 'apps/backend/src/a.ts', lines(10));
  w(root, 'apps/backend/src/b.ts', lines(5, 'b'));
  const base = commitAll(root, 'base');
  g(root, 'switch', '-q', '-c', `feature/${SLUG}`);
  const run = rs.openRun(root, SLUG);
  rs.appendEvent(run, 'branch_started', { base_branch: 'main', base_head: base, feature_branch: `feature/${SLUG}` });
  for (const s of ['scenario', 'contract', 'scaffold']) rs.markDone(run, s);
  if (stopStage !== 'tier') rs.markDone(run, 'tier');
  w(root, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: 予約する\n');
  fs.mkdirSync(path.join(run, 'reviews', 'contract', '1'), { recursive: true });
  w(root, `.distillery/runs/${SLUG}/reviews/contract/1/round1.md`, 'old review\n');
  w(root, 'docs/README.md', 'README feature\n');
  featureEdit(root);
  commitAll(root, `impl(${SLUG}): tier`);
  // 前の写し直しの回数 (上限の確かめ用)
  for (let i = 0; i < priorResumes; i++) {
    rs.appendEvent(run, 'blocked_on_upstream', { issues: [{ id: `old-${i}`, target }] });
    rs.appendEvent(run, 'resumed_after_upstream', { base_head: base, from_head: base, from_stage: 'tier' });
  }
  const issue = { id: '20261104_000000_tier_i1', target, ...(resumeFrom ? { resume_from: resumeFrom } : {}) };
  rs.appendEvent(run, 'blocked_on_upstream', { issues: [issue] });
  commitAll(root, `impl(${SLUG}): tier (blocked)`);
  g(root, 'switch', '-q', 'main');
  w(root, `docs/feedback/${issue.id}.md`, '---\ntarget_step: decide\n---\n課題\n');
  commitAll(root, `impl(${SLUG}): issues to feedback`);
  fs.rmSync(path.join(root, 'docs/feedback'), { recursive: true });
  w(root, 'docs/adr/0002-new.md', '# 新しい決定\n');
  mainEdit(root);
  commitAll(root, 'decide: feedback');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-resume-gen-'));
  return { root, base, run, tmp, issue };
}

const featureTip = (root) => g(root, 'rev-parse', `feature/${SLUG}`);
const eventsOf = (root) => rs.readEvents(rs.runDirOf(root, SLUG));

function assertResumedHistory(root, mainSha) {
  // main の上に non-merge の commit だけが載り、件名がすべて impl(<slug>): (main マージの件名の検査と squash が通る形)
  const log = g(root, 'log', '--format=%P%x09%s', `${mainSha}..feature/${SLUG}`).split('\n').filter(Boolean);
  assert.ok(log.length >= 2);
  for (const l of log) {
    const [parents, subject] = l.split('\t');
    assert.equal(parents.split(' ').length, 1, `merge commit が無い: ${l}`);
    assert.match(subject, new RegExp(`^impl\\(${SLUG}\\): `));
  }
  assert.ok(g(root, 'merge-base', '--is-ancestor', mainSha, `feature/${SLUG}`) === '');
  assert.equal(rs.status(rs.runDirOf(root, SLUG)).base_head, mainSha);
}

test('merge-tree の -z の出力: 衝突の記録のパスをすべて拾い、rename/delete の旧名も入る。Auto-merging は衝突に入れない', () => {
  const parts = ['T', 'addadd.txt', 'ren2.txt', '', '1', 'addadd.txt', 'Auto-merging', 'Auto-merging addadd.txt\n', '1', 'addadd.txt', 'CONFLICT (contents)', 'CONFLICT (add/add): x\n', '2', 'ren2.txt', 'ren.txt', 'CONFLICT (rename/delete)', 'y\n', ''];
  const buf = Buffer.from(parts.join(String.fromCharCode(0)));
  const m = R.parseMergeTree(buf);
  assert.equal(m.tree, 'T');
  assert.deepEqual(m.conflicts, ['addadd.txt', 'ren.txt', 'ren2.txt']);
  assert.deepEqual(m.groups.map((x) => x.paths), [['addadd.txt'], ['ren2.txt', 'ren.txt']]);
});

test('作り直せる生成物の表: 契約の分割ファイルは入らず、distillery2 が作る生成物 (bundle・slice・ルール・アーキテスト・README) は入る。契約テスト・移行ファイル・契約からのコードは入らない', () => {
  const t = R.REGENERABLE;
  for (const p of ['contracts/openapi/paths/rooms.yaml', 'contracts/contracts.json', 'contracts/uc-index.yaml', 'contracts/db/domains/room.yaml', 'apps/backend/src/x.ts', 'docs/adr/0001-x.md']) assert.equal(R.isRegenerable(p, t), false, p);
  for (const p of ['contracts/generated/openapi.bundle.yaml', 'contracts/generated/slices/book-room/contract-slice.json', 'docs/rules/common.md', '.dependency-cruiser.cjs', 'docs/README.md', 'docs/adr/index.md']) assert.equal(R.isRegenerable(p, t), true, p);
  assert.equal(R.stageOfPath('features/rooms/book-room.feature'), 'scenario');
  assert.equal(R.stageOfPath('contracts/openapi/paths/rooms.yaml'), 'contract');
  assert.equal(R.stageOfPath('apps/backend/src/a.ts'), 'tier');
  const CP = require(path.join(PLUGIN, 'd2-common/scripts/lib/contractPaths')).contractPathsOf({
    tiers: [{ id: 'backend', dir: 'service/api', contract_tests: ['tests/contracts/**'] }], test_db: { migrations: ['service/api/db/migrations/**'] },
  });
  const tiersCP = [{ id: 'backend', dir: 'service/api' }];
  assert.equal(R.stageOfPath('service/api/db/migrations/001.sql', tiersCP, null, CP), 'contract', '移行ファイル (実行設定の test_db.migrations) は契約の段が書く');
  assert.equal(R.stageOfPath('service/api/tests/contracts/createBooking.test.js', tiersCP, null, CP), 'contract', '契約テスト (実行設定の tiers[].contract_tests) は契約の段');
  assert.equal(R.stageOfPath('service/api/migrations/001.sql', tiersCP, null, CP), 'tier', '設定に無い置き場は、移行ファイルとみなさない');
  assert.equal(R.stageOfPath('service/api/test/contract/createBooking.test.ts', tiersCP, null, CP), 'tier', '設定に無い置き場は、契約テストとみなさない');
  assert.equal(R.stageOfPath('apps/backend/migrations/001.sql'), 'tier', '実行設定が無ければ、既定の置き場で補わない');
  assert.equal(R.stageOfPath('apps/backend/test/contract/createBooking.test.ts'), 'tier');
  assert.equal(R.stageOfPath('packages/contracts/api/client.ts', tiersCP, null, CP), 'tier', '契約から作るコードの置き場は決め打ちにしない');
  assert.equal(R.stageOfPath('features/step_definitions/book-room.steps.ts'), 'integrate', 'step 定義は結合に渡す (scaffold は red が前提)');
  assert.equal(R.stageOfPath('features/support/world.ts'), 'integrate');
  // 0.5.0: 契約テスト・移行ファイル・契約からのコードは担当が書くファイル。作り直せる生成物に数えると、写し直しが main の側で置き換えて担当の作業が消える
  for (const p of ['packages/contracts/api/client.ts', 'packages/contracts/api/server.ts', 'packages/contracts/api/types.ts', 'packages/contracts/db/tables.ts',
    'apps/backend/migrations/0001_schema.sql', 'apps/backend/migrations/0002_seed_rooms.sql', 'apps/backend/test/contract/db-schema.test.ts', 'apps/backend/test/contract/createBooking.test.ts']) assert.equal(R.isRegenerable(p, t), false, p);
  const gen = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/generators').GENERATORS.find((e) => e.id === 'contracts');
  assert.ok(![...gen.gen, ...gen.check].some((c) => /genRdbDdl\.js|genContractTests\.js/.test(c[0])), '契約テストと移行ファイルの生成器は回さない');
});

test('0.5.0: 機能が書いた契約テスト・移行ファイル・契約からのコードは、写し直しの後もそのまま残る (本物の生成物の表で回す。main の側で置き換えない)', () => {
  const mine = { 'apps/backend/test/contract/createBooking.test.mjs': '// 機能の担当が書いた契約テスト\n', 'apps/backend/migrations/0002_bookings.sql': 'create table bookings (id uuid primary key);\n', 'packages/contracts/api/client.ts': '// 生成のコマンドの出力\n' };
  const { root } = makeRepo({
    featureEdit: (r) => { for (const [rel, text] of Object.entries(mine)) w(r, rel, text); },
    mainEdit: (r) => { w(r, 'apps/backend/test/contract/listRooms.test.mjs', '// main に入った別の機能の契約テスト\n'); },
  });
  const out = R.resume(root, SLUG);
  assert.deepEqual(out.conflicts, []);
  for (const [rel, text] of Object.entries(mine)) assert.equal(rd(root, rel), text, rel);
  assert.equal(rd(root, 'apps/backend/test/contract/listRooms.test.mjs'), '// main に入った別の機能の契約テスト\n');
  assert.ok(!out.regenerated.includes('contracts'), '契約のカタログが無いので、契約の生成物は作り直さない');
});

test('両方が別のファイルを変えた: 両方残る。衝突 0、続きは決定の課題なので tier。契約のレビューは残り、tier 以降の done が退避される', () => {
  const { root, run, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/feat.ts', 'export const f = 1;\n'),
    mainEdit: (r) => w(r, 'apps/backend/src/main-only.ts', 'export const m = 1;\n'),
  });
  const mainSha = g(root, 'rev-parse', 'main');
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.from_stage, 'tier');
  assert.deepEqual(out.conflicts, []);
  assert.equal(g(root, 'rev-parse', '--abbrev-ref', 'HEAD'), `feature/${SLUG}`);
  assert.ok(fs.existsSync(path.join(root, 'apps/backend/src/feat.ts')));
  assert.ok(fs.existsSync(path.join(root, 'apps/backend/src/main-only.ts')));
  assert.ok(fs.existsSync(path.join(root, 'docs/adr/0002-new.md')));
  assert.equal(rd(root, 'docs/README.md'), 'README regenerated from 4\n');
  assert.ok(rs.isDone(run, 'contract'));
  assert.ok(!rs.isDone(run, 'tier'));
  assert.ok(fs.existsSync(path.join(run, 'reviews', 'contract', '1', 'round1.md')));
  const ev = eventsOf(root).filter((e) => e.type === 'resumed_after_upstream');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].base_head, mainSha);
  assert.ok(g(root, 'show-ref', '--verify', out.paused_ref.replace(/^/, '')));
  assert.equal(g(root, 'status', '--porcelain', '--untracked-files=no'), '');
  assert.ok(!fs.existsSync(R.journalPath(root, SLUG)));
  assertResumedHistory(root, mainSha);
  const st = rs.status(run);
  assert.equal(st.paused, false);
  assert.equal(st.resumes, 1);
});

test('同じファイルの別の箇所: 両方の変更が残る', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 2\n', 'line 2 FEATURE\n')),
    mainEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 9\n', 'line 9 MAIN\n')),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, []);
  const a = rd(root, 'apps/backend/src/a.ts');
  assert.match(a, /line 2 FEATURE/);
  assert.match(a, /line 9 MAIN/);
});

test('同じ箇所 (内容の衝突): main の側を採り、機能側の差分ファイルができ、その段 (tier) から', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n')),
    mainEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n')),
    target: 'requirements', resumeFrom: 'contract',
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, ['apps/backend/src/a.ts']);
  assert.match(rd(root, 'apps/backend/src/a.ts'), /line 5 MAIN/);
  assert.doesNotMatch(rd(root, 'apps/backend/src/a.ts'), /FEATURE|<<<<<<</);
  assert.equal(out.diffs.length, 1);
  assert.match(rd(root, out.diffs[0]), /\+line 5 FEATURE/);
  assert.equal(out.from_stage, 'contract', '課題の resume_from (contract) が衝突の段 (tier) より早い');
  // 差分ファイルは run の中にあり、commit に入る
  assert.equal(g(root, 'ls-files', out.diffs[0]), out.diffs[0]);
});

test('add/add: main の側。差分ファイルに機能側の中身', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/new.ts', 'feature version\n'),
    mainEdit: (r) => w(r, 'apps/backend/src/new.ts', 'main version\n'),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, ['apps/backend/src/new.ts']);
  assert.equal(rd(root, 'apps/backend/src/new.ts'), 'main version\n');
  assert.match(rd(root, out.diffs[0]), /\+feature version/);
});

test('rename/delete: 旧名・新名の両方を main の側 (どちらも無い) にし、差分ファイルに機能側の rename と変更が出る', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => { g(r, 'mv', 'apps/backend/src/b.ts', 'apps/backend/src/c.ts'); w(r, 'apps/backend/src/c.ts', rd(r, 'apps/backend/src/c.ts') + 'added in feature\n'); },
    mainEdit: (r) => g(r, 'rm', '-q', 'apps/backend/src/b.ts'),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, ['apps/backend/src/b.ts', 'apps/backend/src/c.ts']);
  assert.ok(!fs.existsSync(path.join(root, 'apps/backend/src/b.ts')));
  assert.ok(!fs.existsSync(path.join(root, 'apps/backend/src/c.ts')));
  assert.equal(out.diffs.length, 1);
  const d = rd(root, out.diffs[0]);
  assert.match(d, /rename from apps\/backend\/src\/b\.ts/);
  assert.match(d, /rename to apps\/backend\/src\/c\.ts/);
  assert.match(d, /\+added in feature/);
});

test('modify/delete: main の側 (消える)。差分ファイルに機能側の変更', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/b.ts', rd(r, 'apps/backend/src/b.ts').replace('line 3b', 'line 3b FEATURE')),
    mainEdit: (r) => g(r, 'rm', '-q', 'apps/backend/src/b.ts'),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, ['apps/backend/src/b.ts']);
  assert.ok(!fs.existsSync(path.join(root, 'apps/backend/src/b.ts')));
  assert.match(rd(root, out.diffs[0]), /\+line 3b FEATURE/);
});

test('生成物だけが両方で変わった: 衝突に数えず、main の側を採って作り直す', () => {
  const { root, tmp } = makeRepo({ mainEdit: (r) => w(r, 'docs/README.md', 'README main\n') });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, []);
  assert.deepEqual(out.regenerated, ['docs-readme']);
  assert.equal(rd(root, 'docs/README.md'), 'README regenerated from 2\n');
});

test('シナリオのファイルが衝突したら scenario から。scenario 以降の done とレビューの置き場が退避される', () => {
  const { root, run, tmp } = makeRepo({
    mainEdit: (r) => w(r, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: main 側\n'),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.from_stage, 'scenario');
  assert.ok(!rs.isDone(run, 'scenario'));
  assert.ok(!fs.existsSync(path.join(run, 'reviews', 'contract')));
  assert.ok(fs.readdirSync(path.join(run, 'invalidated')).some((n) => /_reviews_contract$/.test(n)));
});

test('機能の run の記録が main 側と衝突したら写し直さずに止まる (run の履歴を main の側で上書きしない)', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, `.distillery/runs/${SLUG}/learnings/x.md`, 'feature\n'),
    mainEdit: (r) => w(r, `.distillery/runs/${SLUG}/learnings/x.md`, 'main\n'),
  });
  const tip = featureTip(root);
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /run の記録が main 側と衝突/);
  assert.equal(featureTip(root), tip);
});

test('衝突の印が残る tree は作らない', () => {
  const { root, tmp } = makeRepo({ mainEdit: (r) => w(r, 'apps/backend/src/weird.ts', '<<<<<<< HEAD\nx\n') });
  const tip = featureTip(root);
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /衝突の印が残っている/);
  assert.equal(featureTip(root), tip);
});

test('4 回目の写し直し: 何も変えずに上限 (exit 3)。--override-limit なら進む', () => {
  const { root, tmp } = makeRepo({ priorResumes: 3 });
  const tip = featureTip(root);
  const evBefore = g(root, 'show', `feature/${SLUG}:.distillery/runs/${SLUG}/events.jsonl`);
  const r = spawnSync(process.execPath, [SCRIPT, 'run', root, SLUG], { encoding: 'utf8' });
  assert.equal(r.status, 3);
  assert.equal(JSON.parse(r.stdout).limit_reached, true);
  assert.equal(featureTip(root), tip);
  assert.equal(g(root, 'show', `feature/${SLUG}:.distillery/runs/${SLUG}/events.jsonl`), evBefore);
  assert.ok(!fs.existsSync(R.journalPath(root, SLUG)));
  const out = R.resume(root, SLUG, { table: table(tmp), overrideLimit: true });
  assert.equal(out.resumes, 4);
});

test('止めた課題が main に残っていれば写し直さない', () => {
  const { root, tmp, issue } = makeRepo();
  w(root, `docs/feedback/${issue.id}.md`, '---\n---\n');
  commitAll(root, 'back');
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /まだ main に残っている/);
});

test('未追跡のファイルが作業ツリーにあれば写し直しを始めない (commit に混ぜない・後始末で消さない)', () => {
  const { root, tmp } = makeRepo();
  w(root, 'docs/draft.md', '下書き\n');
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /未追跡のファイルがある[^\n]*docs\/draft\.md/);
  assert.equal(rd(root, 'docs/draft.md'), '下書き\n');
});

for (const step of [2, 3, 4, 5, 6, 7, 8, 9]) {
  test(`写し直しの途中で止まる (${step} の後): 次の起動が続きから行い、写し直しは 1 回だけ記録される`, () => {
    const { root, tmp } = makeRepo({
      featureEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n')),
      mainEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n')),
    });
    const mainSha = g(root, 'rev-parse', 'main');
    assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: step }), /で止めた/);
    assert.ok(fs.existsSync(R.journalPath(root, SLUG)));
    const out = R.resume(root, SLUG, { table: table(tmp) });
    assert.equal(out.resumes, 1);
    assert.equal(eventsOf(root).filter((e) => e.type === 'resumed_after_upstream').length, 1);
    assert.equal(g(root, 'log', '--format=%s', `${mainSha}..feature/${SLUG}`).split('\n').length, 2);
    assert.ok(!fs.existsSync(R.journalPath(root, SLUG)));
    assert.match(rd(root, 'apps/backend/src/a.ts'), /line 5 MAIN/);
    assertResumedHistory(root, mainSha);
  });
}

test('3 回目の写し直しの途中で止まっても、続きは回数の判定で止まらない', () => {
  const { root, tmp } = makeRepo({ priorResumes: 2 });
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 7 }), /で止めた/);
  // 7 の後の記録には 3 回目の写し直しが入っていない (9 で記録する) ので、回数の判定を先にすると止まらない。記録があれば判定しない
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.resumes, 3);
});

test('生成物の作り直しが落ちたら止まり、直した後の起動で続きから終わる', () => {
  const { root, tmp } = makeRepo();
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp, { fail: true }) }), /作り直しが失敗/);
  const j = JSON.parse(rd(root, '.distillery/logs/resume-book-room.json'));
  assert.deepEqual(j.done_steps, [2, 3, 4, 5, 6]);
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.from_stage, 'tier');
});

test('付け替えの前に main が進んだ: 新しい main で作り直し、新しい main の変更が tree に入る', () => {
  const { root, tmp } = makeRepo();
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 4 }), /で止めた/);
  w(root, 'apps/backend/src/late.ts', 'late\n');
  const late = commitAll(root, 'human commit on main');
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.base_head, late);
  assert.ok(fs.existsSync(path.join(root, 'apps/backend/src/late.ts')));
  assertResumedHistory(root, late);
});

test('付け替えの後に main が進んだ: 止まって報告する (main の変更を黙って捨てない)', () => {
  const { root, tmp } = makeRepo();
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 6 }), /で止めた/);
  const mainSha = g(root, 'rev-parse', 'main');
  // feature にいるので main は worktree なしで進める
  const tree = g(root, 'rev-parse', 'main^{tree}');
  const late = execFileSync('git', ['commit-tree', tree, '-p', mainSha, '-m', 'human'], { cwd: root, encoding: 'utf8' }).trim();
  g(root, 'update-ref', 'refs/heads/main', late);
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /main が進んだ/);
  assert.ok(fs.existsSync(R.journalPath(root, SLUG)));
});

test('check-diffs: applied は追加行がファイルにあれば通り、無ければ差し戻す。dropped は理由が要る。全件が要る', () => {
  const { root, run, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n')),
    mainEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n')),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  const h = path.join(run, 'handoff', 'tier-backend.json');
  w(root, path.relative(root, h), JSON.stringify({ resume_diffs: [{ diff: out.diffs[0], result: 'applied', where: 'apps/backend/src/a.ts', reason: '反映した' }] }));
  let r = R.checkDiffs(run, h);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /追加行が apps\/backend\/src\/a\.ts に無い/);
  w(root, 'apps/backend/src/a.ts', rd(root, 'apps/backend/src/a.ts').replace('line 5 MAIN\n', 'line 5 MAIN\n  line   5 FEATURE\n'));
  r = R.checkDiffs(run, h);
  assert.equal(r.ok, true, r.errors.join('\n'));
  w(root, path.relative(root, h), JSON.stringify({ resume_diffs: [{ diff: out.diffs[0], result: 'dropped', reason: '' }] }));
  assert.match(R.checkDiffs(run, h).errors[0], /理由が要る/);
  w(root, path.relative(root, h), JSON.stringify({ resume_diffs: [] }));
  assert.match(R.checkDiffs(run, h).errors[0], /resume_diffs に無い/);
});

test('作り直した一括チェック (scripts/check.mjs) も写し直しの commit に入り、作業ツリーに追跡済みの変更が残らない', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, '.distillery/config.yaml', 'tiers: [feature]\n'),
    mainEdit: (r) => w(r, 'docs/adr/0003-x.md', '# x\n'),
  });
  const gen = path.join(tmp, 'gen-check.js');
  fs.writeFileSync(gen, "const fs=require('fs');fs.mkdirSync('scripts',{recursive:true});fs.writeFileSync('scripts/check.mjs','// from '+fs.readFileSync('.distillery/config.yaml','utf8'));\n");
  const t = [...table(tmp), { id: 'check-script', outputs: [/^scripts\/check\.mjs$/], inputs: [/^\.distillery\/config\.yaml$/], needs: '.distillery/config.yaml', gen: [[gen]] }];
  const out = R.resume(root, SLUG, { table: t });
  assert.ok(out.regenerated.includes('check-script'));
  assert.equal(g(root, 'status', '--porcelain', '--untracked-files=all'), '');
  assert.equal(g(root, 'show', `${out.commit}:scripts/check.mjs`), '// from tiers: [feature]');
});

test('作り直しが commit の対象の外の追跡済みファイルを変えたら、黙って残さずに止まる', () => {
  const { root, tmp } = makeRepo({ featureEdit: (r) => w(r, 'apps/backend/src/feat.ts', 'x\n'), mainEdit: (r) => w(r, 'other/x.txt', 'main\n') });
  const gen = path.join(tmp, 'gen-other.js');
  fs.writeFileSync(gen, "require('fs').writeFileSync('other/x.txt','changed by generator\\n');\n");
  const t = [{ id: 'other', outputs: [/^other\//], inputs: [/^apps\//], needs: 'other', gen: [[gen]] }];
  assert.throws(() => R.resume(root, SLUG, { table: t }), /追跡済みの変更が残った[^\n]*other\/x\.txt/);
});

test('step 定義の衝突は integrate の受け持ち。課題の戻し先 (implementation) の方が早ければ tier から', () => {
  const { root, tmp } = makeRepo({
    stopStage: 'integrate',
    featureEdit: (r) => w(r, 'features/step_definitions/book-room.steps.ts', 'feature\n'),
    mainEdit: (r) => w(r, 'features/step_definitions/book-room.steps.ts', 'main\n'),
    target: 'decide', resumeFrom: 'implementation',
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.from_stage, 'tier', '課題の戻し先 (implementation) が早ければそちら');
  assert.deepEqual(out.conflicts, ['features/step_definitions/book-room.steps.ts']);
});

test('9 の commit の後に追跡済みの変更が残って止まった写し直しは、再開しても検査を飛ばさずに止まる', () => {
  const { root, tmp } = makeRepo({ featureEdit: (r) => w(r, 'apps/backend/src/feat.ts', 'x\n'), mainEdit: (r) => w(r, 'other/x.txt', 'main\n') });
  const gen = path.join(tmp, 'gen-other.js');
  fs.writeFileSync(gen, "require('fs').writeFileSync('other/x.txt','changed by generator\\n');\n");
  const t = [{ id: 'other', outputs: [/^other\//], inputs: [/^apps\//], needs: 'other', gen: [[gen]] }];
  assert.throws(() => R.resume(root, SLUG, { table: t }), /追跡済みの変更が残った/);
  assert.throws(() => R.resume(root, SLUG, { table: t }), /追跡済みの変更が残っている/, '再開でも止まる');
  assert.ok(fs.existsSync(R.journalPath(root, SLUG)), '処理の記録を消さない');
});

test('付け替えの後で止まっている間に、写し直しが作らない追跡済みの変更が足されたら、commit に混ぜずに止まる', () => {
  const { root, tmp } = makeRepo();
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 6 }), /で止めた/);
  w(root, 'apps/backend/src/b.ts', 'human edit\n');
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /写し直しが作らない変更[^\n]*apps\/backend\/src\/b\.ts/);
  g(root, 'checkout', '--', 'apps/backend/src/b.ts');
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.resumes, 1, '戻せば続きから終わる');
});

test('付け替えの後で止まっている間に、未追跡のファイルが足されても、commit に混ぜずに止まる', () => {
  const { root, tmp } = makeRepo();
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 6 }), /で止めた/);
  w(root, 'docs/draft.md', '下書き\n');
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /写し直しが作らない変更[^\n]*docs\/draft\.md/);
  fs.rmSync(path.join(root, 'docs/draft.md'));
  assert.equal(R.resume(root, SLUG, { table: table(tmp) }).resumes, 1, '退避すれば続きから終わる');
});

test('処理の記録が読めない (書く途中で壊れた) ときは、新しい写し直しとして始めずに止まる', () => {
  const { root, tmp } = makeRepo();
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 3 }), /で止めた/);
  fs.writeFileSync(R.journalPath(root, SLUG), '{"slug": "book-ro');
  const tip = featureTip(root);
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), /処理の記録が読めない/);
  assert.equal(featureTip(root), tip);
});

test('check-diffs --stage / --tier: 段ごとの受理はその段 (とティア) の差分だけを見る。全件は全担当の引き継ぎファイルを渡して確かめる', () => {
  const { root, run, tmp } = makeRepo({
    featureEdit: (r) => {
      w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n'));
      w(r, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: 予約する (機能側)\n');
    },
    mainEdit: (r) => {
      w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n'));
      w(r, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: 予約する (main 側)\n');
    },
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.diffs.length, 2);
  const scenarioDiff = out.diffs.find((d) => d.includes('features'));
  const tierDiff = out.diffs.find((d) => d.includes('apps'));
  const hs = path.join(run, 'handoff', 'scenario-1.json');
  w(root, path.relative(root, hs), JSON.stringify({ resume_diffs: [{ diff: scenarioDiff, result: 'dropped', reason: 'main 側の文面で足りる' }] }));
  assert.equal(R.checkDiffs(run, [hs], { stage: 'scenario' }).ok, true, 'scenario の受理は tier の差分を求めない');
  assert.equal(R.checkDiffs(run, [hs], { stage: 'tier', tier: 'backend' }).ok, false);
  const ht = path.join(run, 'handoff', 'tier-backend-1.json');
  w(root, path.relative(root, ht), JSON.stringify({ resume_diffs: [{ diff: tierDiff, result: 'dropped', reason: '要らなくなった' }] }));
  assert.equal(R.checkDiffs(run, [ht], { stage: 'tier', tier: 'backend' }).ok, true);
  assert.equal(R.checkDiffs(run, [hs]).ok, false, '全件の確認は 1 つの引き継ぎファイルでは足りない');
  const all = R.checkDiffs(run, [hs, ht]);
  assert.equal(all.ok, true, all.errors.join('\n'));
  assert.equal(all.of_all, 2);
});

test('中身の無い attempt-<n> (branch を切り替えた後に残る空のディレクトリ) は currentAttempt が数えない。rewind が開いた attempt は数える', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-attempt-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  const run = rs.openRun(root, 'x');
  commitAll(root, 'base');
  g(root, 'switch', '-q', '-c', 'feature/x');
  rs.appendEvent(run, 'rewound', {});
  rs.attemptDir(run, 2);
  w(root, '.distillery/runs/x/attempt-3/.gitkeep-not', '');
  fs.rmSync(path.join(run, 'attempt-3'), { recursive: true });
  fs.mkdirSync(path.join(run, 'attempt-3'));
  commitAll(root, 'feature');
  assert.equal(rs.currentAttempt(run), 2, '空の attempt-3 は数えない');
  g(root, 'switch', '-q', 'main');
  // main に戻ると attempt-2 は消えるが、空の attempt-3 は作業ツリーに残る
  assert.ok(fs.existsSync(path.join(run, 'attempt-3')));
  assert.equal(rs.currentAttempt(run), 1);
  g(root, 'switch', '-q', 'feature/x');
  assert.equal(rs.currentAttempt(run), 2);
});

// ---- 0.5.0: 行き詰まりの直し (言語が混ざる構成の実地確認) ----

/** 契約のまとめの代わり: 機能の一覧 (uc-index) が指す操作が契約の入口に無ければ落ちる (本物の compileContracts.js の「Unknown openapi operation」と同じ形) */
function contractTable(tmp) {
  const gen = path.join(tmp, 'gen-bundle.js');
  fs.writeFileSync(gen, [
    "const fs=require('fs');",
    "const entry=fs.readFileSync('contracts/openapi/openapi.yaml','utf8');",
    "const ops=fs.readFileSync('contracts/uc-index.yaml','utf8').split('\\n').filter((l)=>l.startsWith('  - ')).map((l)=>l.slice(4).trim());",
    "fs.mkdirSync('contracts/generated',{recursive:true});",
    "fs.writeFileSync('contracts/generated/openapi.bundle.yaml','# 作りかけ\\n');",
    "for(const op of ops) if(!entry.includes(op)){process.stderr.write('Unknown openapi operation: '+op);process.exit(1);}",
    "fs.writeFileSync('contracts/generated/openapi.bundle.yaml','# bundle\\n'+entry);",
  ].join('\n') + '\n');
  return [{ id: 'contracts', outputs: [/^contracts\/generated\//], inputs: [/^contracts\/(?!generated\/)/], needs: 'contracts/uc-index.yaml', gen: [[gen]] }];
}
test('契約の入口が衝突して、契約のまとめの作り直しが落ちても止まらない: main の側のまとめを残し、差分を契約の担当へ渡す段まで進む', () => {
  const { root, tmp } = makeRepo({
    stopStage: 'integrate',
    featureEdit: (r) => {
      w(r, 'contracts/openapi/openapi.yaml', 'paths:\n  /bookings:\n    post: createBooking\nerrors:\n  - start_date_in_past\n');
      w(r, 'contracts/uc-index.yaml', 'operations:\n  - createBooking\n');
      w(r, 'contracts/generated/openapi.bundle.yaml', '# bundle (feature)\n');
    },
    mainEdit: (r) => {
      // main だけを見る基盤の直しが、同じ入口を別の中身で足した (add/add の衝突)
      w(r, 'contracts/openapi/openapi.yaml', 'paths: {}\nerrors:\n  - start_date_in_past\n');
      w(r, 'contracts/generated/openapi.bundle.yaml', '# bundle (main)\n');
    },
  });
  const mainSha = g(root, 'rev-parse', 'main');
  const out = R.resume(root, SLUG, { table: contractTable(tmp) });
  assert.deepEqual(out.conflicts, ['contracts/openapi/openapi.yaml']);
  assert.equal(out.from_stage, 'contract', '衝突した契約の入口を書く段から続ける');
  assert.deepEqual(out.regenerated, []);
  assert.equal(out.regenerate_failed.length, 1);
  assert.equal(out.regenerate_failed[0].id, 'contracts');
  assert.match(out.regenerate_failed[0].error, /Unknown openapi operation: createBooking/);
  assert.equal(out.diffs.length, 1, '機能側の差分は今までどおり残る');
  assert.match(rd(root, out.diffs[0]), /\+    post: createBooking/);
  assert.equal(rd(root, 'contracts/openapi/openapi.yaml'), 'paths: {}\nerrors:\n  - start_date_in_past\n', '入口は main の側');
  assert.equal(rd(root, 'contracts/generated/openapi.bundle.yaml'), '# bundle (main)\n', '作りかけのまとめを残さない (main の側に戻す)');
  assert.equal(g(root, 'status', '--porcelain', '--untracked-files=all'), '');
  assert.ok(!fs.existsSync(R.journalPath(root, SLUG)));
  const ev = eventsOf(root).filter((e) => e.type === 'resumed_after_upstream');
  assert.deepEqual(ev[0].regenerate_failed.map((x) => x.id), ['contracts']);
  assertResumedHistory(root, mainSha);
});

test('作り直しの失敗が衝突したファイルと関係ない生成物なら、今までどおり止まる', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n')),
    mainEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n')),
  });
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp, { fail: true }) }), /作り直しが失敗/);
});

test('止まって報告した後、処理の記録の conflicts に載ったファイルを人が直して同じコマンドを回すと続きから終わり、手直しは続きの commit に入る', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => { w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n')); w(r, 'notes/plan.txt', 'feature\n'); },
    mainEdit: (r) => { w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n')); w(r, 'notes/plan.txt', 'main\n'); },
  });
  const mainSha = g(root, 'rev-parse', 'main');
  // 進行役が見るのと同じ形 (CLI の exit 1 と error) で止まる
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp, { fail: true }) }), /作り直しが失敗/);
  const j = JSON.parse(rd(root, '.distillery/logs/resume-book-room.json'));
  assert.deepEqual(j.conflicts, ['apps/backend/src/a.ts', 'notes/plan.txt']);
  // 人の手直し: 衝突したファイル 2 つ (片方はティアのフォルダの外)
  w(root, 'apps/backend/src/a.ts', rd(root, 'apps/backend/src/a.ts').replace('line 5 MAIN\n', 'line 5 MAIN\nline 5 FEATURE (人が足した)\n'));
  w(root, 'notes/plan.txt', 'main + feature (人が合わせた)\n');
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.equal(out.resumes, 1);
  assert.equal(g(root, 'status', '--porcelain', '--untracked-files=all'), '', '手直しが作業ツリーに残らない');
  assert.match(g(root, 'show', `${out.commit}:apps/backend/src/a.ts`), /line 5 FEATURE \(人が足した\)/);
  assert.equal(g(root, 'show', `${out.commit}:notes/plan.txt`), 'main + feature (人が合わせた)');
  assertResumedHistory(root, mainSha);
});

test('conflicts に載っていないファイルへの手直しは、今までどおり commit に混ぜずに止まる (衝突したファイルの手直しと一緒でも)', () => {
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 FEATURE\n')),
    mainEdit: (r) => w(r, 'apps/backend/src/a.ts', rd(r, 'apps/backend/src/a.ts').replace('line 5\n', 'line 5 MAIN\n')),
  });
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp), stopAfter: 6 }), /で止めた/);
  w(root, 'apps/backend/src/a.ts', rd(root, 'apps/backend/src/a.ts') + 'human\n');
  w(root, 'apps/backend/src/b.ts', 'human edit\n');
  assert.throws(() => R.resume(root, SLUG, { table: table(tmp) }), (e) => /写し直しが作らない変更/.test(e.message) && /b\.ts/.test(e.message) && !/a\.ts/.test(e.message));
});

test('上流の段の決めたことの記録 (.distillery/decisions.jsonl。追記だけ) を両方が足していても衝突に数えない: main の行の後に機能の側の行を残す (担当に渡す差分を作らない)', () => {
  const line = (id) => `${JSON.stringify({ at: '2026-11-18T00:00:00Z', id, answer: 'x', by: 'human' })}\n`;
  const { root, tmp } = makeRepo({
    featureEdit: (r) => w(r, '.distillery/decisions.jsonl', line('page:workaround:feature-side')),
    mainEdit: (r) => w(r, '.distillery/decisions.jsonl', line('page:upstream:i1') + line('page:foundation:approve')),
  });
  const out = R.resume(root, SLUG, { table: table(tmp) });
  assert.deepEqual(out.conflicts, []);
  assert.deepEqual(out.diffs, []);
  assert.equal(rd(root, '.distillery/decisions.jsonl'), line('page:upstream:i1') + line('page:foundation:approve') + line('page:workaround:feature-side'));
  assert.equal(g(root, 'status', '--porcelain', '--untracked-files=all'), '');
});

test('機能が共通の画面部品の置き場に足したファイルは、載せ直しの後も残る。main の側の取り込み直し (取り込んだ部品と一覧の更新) と衝突しない', () => {
  const added = { 'packages/ui/components/DateRange.tsx': 'export const DateRange = () => null; // 機能が足した\n', 'packages/ui/stories/DateRange.stories.tsx': 'export default {};\n' };
  const { root } = makeRepo({
    featureEdit: (r) => { for (const [rel, text] of Object.entries(added)) w(r, rel, text); },
    mainEdit: (r) => {
      w(r, 'packages/ui/.imported.yaml', 'files:\n  - path: components/Button.tsx\n  - path: components/Badge.tsx\n');
      w(r, 'packages/ui/components/Button.tsx', 'export const Button = () => 1; // 基盤の差分で直した\n');
      w(r, 'packages/ui/components/Badge.tsx', 'export const Badge = () => null;\n');
    },
  });
  const out = R.resume(root, SLUG);
  assert.deepEqual(out.conflicts, []);
  for (const [rel, text] of Object.entries(added)) assert.equal(rd(root, rel), text, rel);
  assert.equal(rd(root, 'packages/ui/components/Button.tsx'), 'export const Button = () => 1; // 基盤の差分で直した\n');
  assert.equal(R.stageOfPath('packages/ui/components/DateRange.tsx'), 'tier', '足した部品の差分は、ティアの担当が受け持つ');
});
