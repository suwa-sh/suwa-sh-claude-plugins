'use strict';
// main が進んだときの載せ直しが、関係の無い変更で実装の段まで戻らないこと (実地確認 T1 の問題 2)。
// 原因: 載せ直すと機能の変更が 1 commit にまとまり、機能が変えた上流のフォルダ (契約) を最後に変えた commit の ID が変わる。
// 実装の記録 (as-built) は基準に契約の commit の ID を持つので、ID だけで比べると必ず古く見え、そのパスが実装の段 (tier) に振られていた。
//  - 古いかどうかは、上流のフォルダの内容が載せ直しの前後で変わったかで決める
//  - 上流の内容が変わって古くなったら、実装の記録だけでも実装の段まで戻す (人レビューの承認も退避する)
//  - 衝突しなくても、機能が変えたファイルを main も変えていたら、検証からやり直す
//  - 衝突が無く、機能が変えたファイルに main の差分が掛からない載せ直しは、回数に数えない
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

const SLUG = 'record-stock-in';
const TABLE = [];
const ASBUILT = 'docs/as-built/在庫/入庫を記録する/index.md';

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }

/**
 * 実装の記録まで済み、PR を開いた後の機能 (契約を変え、実装の記録が基準に契約の commit を持つ) と、その後に 1 commit 進んだ main。
 * mainEdit で、main の側の変更を決める
 */
function makeRepo(mainEdit, opts = {}) { return makeRepoWith(null, mainEdit, opts); }
function makeRepoWith(baseEdit, mainEdit, { priorResumes = 0, featureEdit = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-unrelated-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  w(root, '.distillery/config.yaml', 'tiers:\n  - id: stock\n    dir: stock\n');
  w(root, 'docs/requirements/requirements.md', '# 要求\n');
  w(root, 'docs/adr/0001-x.md', '# x\n');
  w(root, 'contracts/cli/cli-commands.yaml', 'commands: []\n');
  w(root, 'stock/src/main.sh', 'echo base\n');
  if (baseEdit) baseEdit(root);
  const base = commitAll(root, 'base');
  g(root, 'switch', '-q', '-c', `feature/${SLUG}`);
  const run = rs.openRun(root, SLUG);
  rs.appendEvent(run, 'branch_started', { base_branch: 'main', base_head: base, feature_branch: `feature/${SLUG}` });
  for (let i = 0; i < priorResumes; i++) rs.appendEvent(run, 'resumed_after_upstream', { base_head: base, from_head: base, from_stage: 'tier' });
  w(root, 'contracts/cli/cli-commands.yaml', 'commands:\n  - name: stock-in\n');
  const contractCommit = commitAll(root, `impl(${SLUG}): contract`);
  w(root, 'stock/src/in.sh', 'echo in\n');
  // 実装の記録: 基準は、要求と決定は分岐元、契約は機能の中の commit
  w(root, ASBUILT, `---\nbasis: requirements@${base} adr@${base} contracts@${contractCommit}\nuc: 入庫を記録する\n---\n# 入庫を記録する\n`);
  for (const s of rs.STAGES.slice(0, -1)) rs.markDone(run, s);
  // 機能をまとめる commit が変えるもの (機能の一覧の自分の行の status など)
  if (featureEdit) featureEdit(root);
  const squash = commitAll(root, `impl(${SLUG}): asbuilt`);
  rs.markDone(run, 'deliver', { squash, base_head: base });
  const delivered = commitAll(root, `impl(${SLUG}): delivered`);
  g(root, 'switch', '-q', 'main');
  mainEdit(root);
  const main = commitAll(root, 'chore: main が進む');
  return { root, base, run, delivered, main };
}
const lastResume = (r) => rs.readEvents(r.run).filter((e) => e.type === 'resumed_after_upstream').pop();

test('main の変更が関係の無いファイルだけなら、実装の記録を古いとせず、完了の記録だけを退避する (人レビューの承認は残る)。回数に数えない', () => {
  const r = makeRepo((root) => w(root, 'NOTICE.txt', 'notice\n'));
  const out = R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ from_stage: out.from_stage, stale: out.stale, conflicts: out.conflicts, counted: out.counted, overlap: out.overlap, resumes: out.resumes },
    { from_stage: 'deliver', stale: [], conflicts: [], counted: false, overlap: [], resumes: 0 });
  const st = rs.status(r.run);
  assert.deepEqual({ next: st.next_stage, tier: st.stages.tier, verify: st.stages.verify, review: st.stages.review, asbuilt: st.stages.asbuilt, resumes: st.resumes },
    { next: 'deliver', tier: 'done', verify: 'done', review: 'done', asbuilt: 'done', resumes: 0 });
  assert.equal(lastResume(r).counted, false);
  assert.equal(st.base_head, r.main, '数えない載せ直しでも、分岐元は新しい main になる');
});

test('main が決定の記録を変えたら、それを基準に持つ実装の記録は古い。実装が新しい決定に合うかを確かめ直すので、続きの段は tier で、人レビューの承認も退避する。回数に数える', () => {
  const r = makeRepo((root) => w(root, 'docs/adr/0002-y.md', '# y\n'));
  const out = R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ from_stage: out.from_stage, stale: out.stale, counted: out.counted }, { from_stage: 'tier', stale: [ASBUILT], counted: true });
  const st = rs.status(r.run);
  assert.deepEqual({ next: st.next_stage, contract: st.stages.contract, tier: st.stages.tier, verify: st.stages.verify, review: st.stages.review, asbuilt: st.stages.asbuilt },
    { next: 'tier', contract: 'done', tier: 'pending', verify: 'pending', review: 'pending', asbuilt: 'pending' });
  assert.equal(st.resumes, 1);
});

test('古くなった生成物の段: そのパスを書く段 (実装の記録も tier。記録だけを作り直して取り込まない)', () => {
  assert.equal(R.stageOfStale(ASBUILT), 'tier');
  assert.equal(R.stageOfStale('docs/as-built/_system/trace.md'), 'tier');
  assert.equal(R.stageOfStale('contracts/cli/cli-commands.yaml'), 'contract');
  assert.equal(R.stageOfStale('stock/src/in.sh'), 'tier');
  // 衝突したパスの段は変えない (差分を受け持つ担当の決め方)
  assert.equal(R.stageOfPath(ASBUILT), 'tier');
});

test('機能が変えたファイルを main も変えていたら (衝突しなくても)、回数に数える', () => {
  const r = makeRepo((root) => w(root, 'stock/src/in.sh', 'echo in\n'));
  const out = R.resume(r.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ counted: out.counted, overlap: out.overlap, conflicts: out.conflicts, resumes: out.resumes }, { counted: true, overlap: ['stock/src/in.sh'], conflicts: [], resumes: 1 });
  assert.equal('counted' in lastResume(r), false);
  assert.equal(rs.status(r.run).resumes, 1);
  // 組み合わせた結果は、検証も人レビューもまだ見ていない: 検証からやり直す (実装は済んだまま)
  const st = rs.status(r.run);
  assert.deepEqual({ from_stage: out.from_stage, next: st.next_stage, tier: st.stages.tier, verify: st.stages.verify, review: st.stages.review },
    { from_stage: 'verify', next: 'verify', tier: 'done', verify: 'pending', review: 'pending' });
});

test('回数の上限に達していても、数えない載せ直しは回せる。数える載せ直し (衝突・同じファイルの変更) は exit 3 で人に返す', () => {
  const light = makeRepo((root) => w(root, 'NOTICE.txt', 'notice\n'), { priorResumes: 3 });
  const ok = spawnSync(process.execPath, [SCRIPT, 'run', light.root, SLUG, '--reason', 'main-advanced'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout);
  assert.deepEqual((({ counted, resumes, limit }) => ({ counted, resumes, limit }))(JSON.parse(ok.stdout)), { counted: false, resumes: 3, limit: 3 });
  assert.equal(rs.status(light.run).resumes, 3);
  // 差分の置き場の番号は通し番号 (数えない載せ直しも 1 つ進む)
  assert.equal(rs.readEvents(light.run).filter((e) => e.type === 'resumed_after_upstream').length, 4);

  for (const edit of [(root) => w(root, 'contracts/cli/cli-commands.yaml', 'commands:\n  - name: other\n'), (root) => w(root, 'stock/src/in.sh', 'echo in\n')]) {
    const heavy = makeRepo(edit, { priorResumes: 3 });
    const cli = spawnSync(process.execPath, [SCRIPT, 'run', heavy.root, SLUG, '--reason', 'main-advanced'], { encoding: 'utf8' });
    assert.equal(cli.status, 3, cli.stdout);
    assert.equal(JSON.parse(cli.stdout).limit_reached, true);
    assert.equal(g(heavy.root, 'rev-parse', `feature/${SLUG}`), heavy.delivered, '何も変えない');
    assert.ok(!fs.existsSync(R.journalPath(heavy.root, SLUG)));
  }
});

test('上流で止めた機能の写し直しは、今までどおり回数に数える (衝突が無くても)', () => {
  const events = [{ type: 'resumed_after_upstream' }, { type: 'resumed_after_upstream', reason: 'main_advanced', counted: false }, { type: 'resumed_after_upstream', reason: 'main_advanced' }, { type: 'branch_started' }];
  assert.equal(rs.countedResumes(events), 2);
});

test('回数の上限に達しているとき、main が上流 (決定の記録) の内容を変えた載せ直しは、入口で人に返す (始めてから数えるに変わって、上限を越えない)', () => {
  const heavy = makeRepo((root) => w(root, 'docs/adr/0002-y.md', '# y\n'), { priorResumes: 3 });
  const cli = spawnSync(process.execPath, [SCRIPT, 'run', heavy.root, SLUG, '--reason', 'main-advanced'], { encoding: 'utf8' });
  assert.equal(cli.status, 3, cli.stdout);
  assert.equal(JSON.parse(cli.stdout).limit_reached, true);
  assert.equal(g(heavy.root, 'rev-parse', `feature/${SLUG}`), heavy.delivered, '何も変えない');
});

test('機能の一覧の、この機能の行 (受入基準の割り当て) を main が変えたら、シナリオからやり直し、回数に数える。status だけ・ほかの機能の行だけの変更では戻さない', () => {
  const UCS = (acc, status = 'planned', other = 'planned') => `use_cases:\n  - slug: ${SLUG}\n    name: 入庫を記録する\n    status: ${status}\n    acceptance_ids: [${acc}]\n  - slug: other\n    name: ほか\n    status: ${other}\n    acceptance_ids: [AC-9]\n`;
  const make = (mainEdit, opts) => {
    const r0 = makeRepoWith((root) => w(root, 'docs/requirements/use-cases.yaml', UCS('AC-1')), mainEdit, opts);
    return r0;
  };
  // 受入基準の割り当てが変わった
  const moved = make((root) => w(root, 'docs/requirements/use-cases.yaml', UCS('AC-1, AC-2')));
  const out = R.resume(moved.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ from_stage: out.from_stage, counted: out.counted }, { from_stage: 'scenario', counted: true });
  assert.equal(rs.status(moved.run).stages.review, 'pending');
  // ほかの機能の status だけが変わった (取り込みのたびに起きる): 取り込みだけをやり直す
  const same = make((root) => w(root, 'docs/requirements/use-cases.yaml', UCS('AC-1', 'planned', 'done')));
  const out2 = R.resume(same.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ from_stage: out2.from_stage, counted: out2.counted }, { from_stage: 'deliver', counted: false });
  // PR を開いた機能は、自分の行の status を done にしている (main マージの手順 3)。その後にほかの機能が取り込まれて、
  // main が別の行の status を変えても、同じファイルの重なりに数えず、取り込みだけをやり直す (上限に達していても回せる)
  const ownDone = (root) => w(root, 'docs/requirements/use-cases.yaml', UCS('AC-1', 'done', 'planned'));
  const otherDone = (root) => w(root, 'docs/requirements/use-cases.yaml', UCS('AC-1', 'planned', 'done'));
  const both = make(otherDone, { featureEdit: ownDone });
  const out3 = R.resume(both.root, SLUG, { reason: 'main-advanced', table: TABLE });
  assert.deepEqual({ from_stage: out3.from_stage, counted: out3.counted, overlap: out3.overlap, conflicts: out3.conflicts }, { from_stage: 'deliver', counted: false, overlap: [], conflicts: [] });
  assert.match(g(both.root, 'show', `feature/${SLUG}:docs/requirements/use-cases.yaml`), /status: done\n    acceptance_ids: \[AC-1\]\n  - slug: other\n    name: ほか\n    status: done/, '両方の行の変更が残る');
  const bothAtLimit = make(otherDone, { featureEdit: ownDone, priorResumes: 3 });
  const cliOk = spawnSync(process.execPath, [SCRIPT, 'run', bothAtLimit.root, SLUG, '--reason', 'main-advanced'], { encoding: 'utf8' });
  assert.equal(cliOk.status, 0, cliOk.stdout);
  assert.equal(JSON.parse(cliOk.stdout).counted, false);
  // 上限に達していれば、入口で人に返す
  const heavy = make((root) => w(root, 'docs/requirements/use-cases.yaml', UCS('AC-1, AC-2')), { priorResumes: 3 });
  const cli = spawnSync(process.execPath, [SCRIPT, 'run', heavy.root, SLUG, '--reason', 'main-advanced'], { encoding: 'utf8' });
  assert.equal(cli.status, 3, cli.stdout);
});
