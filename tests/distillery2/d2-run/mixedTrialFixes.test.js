'use strict';
// 0.5.0: 言語が混ざる構成 (画面 + 別の言語のバックエンド) の実地確認で見つかった問題の直しのうち、
// 手順書の決まりと、ほかのテストのファイルに置き場の無い振る舞いを固定する
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2');
const SKILLS = path.join(PLUGIN, 'skills');
const raw = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-mixed-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  return root;
}
const node = (root, script, ...args) => spawnSync(process.execPath, [path.join(SKILLS, script), ...args], { cwd: root, encoding: 'utf8' });

test('要求の直しの後は決定の記録の索引が古くなる (basis が要求の commit を指す)。直しの commit の後に作り直せば鮮度の検査が通る。手順書はこの作り直しと検査を必須にする', () => {
  const root = repo();
  w(root, 'docs/requirements/requirements.yaml', 'requirements: []\n');
  w(root, 'docs/adr/0001-tier-structure.md', '---\nid: "0001"\ntitle: ティア構成\nstatus: accepted\n---\n# ティア構成\n');
  commitAll(root, 'req and decide');
  const INDEX = ['d2-decide/scripts/genAdrIndex.js', 'docs/adr', 'docs/adr/index.md', 'requirements=docs/requirements'];
  assert.equal(node(root, ...INDEX).status, 0);
  commitAll(root, 'decide: index');
  assert.equal(node(root, ...INDEX, '--check').status, 0);
  // 要求の直し
  w(root, 'docs/requirements/requirements.yaml', 'requirements: []\n# 直した\n');
  commitAll(root, 'req: feedback');
  assert.equal(node(root, ...INDEX, '--check').status, 1, '要求の直しの commit の後は、索引が古い');
  assert.equal(node(root, ...INDEX).status, 0);
  commitAll(root, 'req: feedback (adr index)');
  assert.equal(node(root, ...INDEX, '--check').status, 0);

  const doc = raw('skills/d2-run/references/stage-requirements.md');
  assert.match(doc, /決定の記録の索引 \(`docs\/adr\/index\.md`\) があれば、この commit の後に作り直して、もう 1 つ commit する/);
  assert.match(doc, /`node <skills>\/d2-decide\/scripts\/genAdrIndex\.js docs\/adr docs\/adr\/index\.md requirements=docs\/requirements` → `git add -- docs\/adr\/index\.md` → `req: feedback \(adr index\)` で commit/);
  assert.match(doc, /受理: `node <skills>\/d2-decide\/scripts\/genAdrIndex\.js docs\/adr docs\/adr\/index\.md requirements=docs\/requirements --check` が exit 0 \(exit 1 のまま main へ確定しない\)/);
});

test('足場のやり直しの基準の commit (runState.js scaffold-base): 載せ直しで機能の commit が 1 つにまとまった後も、控えの ref から前回の足場の commit を引く', () => {
  const rs = require(path.join(SKILLS, 'd2-common/scripts/lib/runState'));
  const R = require(path.join(SKILLS, 'd2-common/scripts/resumeAfterUpstream'));
  const root = repo();
  w(root, 'docs/requirements/use-cases.yaml', 'use_cases:\n  - slug: book-room\n    status: planned\n');
  w(root, 'docs/README.md', 'README\n');
  const base = commitAll(root, 'base');
  g(root, 'switch', '-q', '-c', 'feature/book-room');
  const run = rs.openRun(root, 'book-room');
  rs.appendEvent(run, 'branch_started', { base_branch: 'main', base_head: base, feature_branch: 'feature/book-room' });
  w(root, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: 予約する\n');
  rs.markDone(run, 'scenario');
  commitAll(root, 'impl(book-room): scenario');
  rs.markDone(run, 'contract');
  commitAll(root, 'impl(book-room): contract');
  w(root, 'features/step_definitions/book-room.steps.js', '// steps\n');
  rs.markDone(run, 'scaffold');
  const scaffold = commitAll(root, 'impl(book-room): scaffold');
  const cli = () => JSON.parse(node(root, 'd2-common/scripts/lib/runState.js', 'scaffold-base', run).stdout);
  assert.deepEqual(cli(), { commit: scaffold, source: 'branch' }, '載せ直しの前は、今の branch の履歴から');
  // 実装まで進めてから、上流の課題で止める → 上流の直し → 載せ直し
  w(root, 'apps/backend/src/a.go', 'package a\n');
  rs.markDone(run, 'tier');
  rs.appendEvent(run, 'blocked_on_upstream', { issues: [{ id: 'i1', target: 'requirements' }] });
  commitAll(root, 'impl(book-room): tier (blocked)');
  g(root, 'switch', '-q', 'main');
  w(root, 'docs/requirements/requirements.yaml', 'requirements: []\n');
  commitAll(root, 'req: feedback');
  const out = R.resume(root, 'book-room', { table: [] });
  assert.equal(out.from_stage, 'scenario');
  assert.equal(g(root, 'log', '--format=%s', '--fixed-strings', '--grep', 'impl(book-room): scaffold', 'HEAD'), '', '載せ直した後の branch の履歴には、足場の commit が無い');
  const r = cli();
  assert.equal(r.commit, scaffold);
  assert.equal(r.source, 'paused_ref');
  assert.equal(r.ref, out.paused_ref);
  // 足場の commit がどこにも無い run (開き直した機能など) は、有効な分岐元を返す
  const fresh = repo();
  const b2 = commitAll(fresh, 'base');
  const run2 = rs.openRun(fresh, 'x');
  rs.appendEvent(run2, 'branch_started', { base_head: b2 });
  assert.deepEqual(JSON.parse(node(fresh, 'd2-common/scripts/lib/runState.js', 'scaffold-base', run2).stdout), { commit: b2, source: 'base_head' });

  const doc = raw('skills/d2-run/references/stage-uc.md');
  assert.match(doc, /前回の scaffold の commit は `node <skills>\/d2-common\/scripts\/lib\/runState\.js scaffold-base <run>` の `commit`/);
  assert.doesNotMatch(doc, /git log -1 --format=%H --grep "\^impl\(<slug>\): scaffold"/, '載せ直しの後に引けない引き方を残さない');
});

test('要求の担当の書き込み範囲に、RDRA のフルビルドの一時フォルダ (リポのルートの直下の 0_RDRAZeroOne/ と 1_RDRA/) が入っている', () => {
  const tpl = raw('skills/d2-run/references/subagent-template.md');
  const row = tpl.split('\n').find((l) => l.startsWith('| ① 要求 | `docs/requirements/**`'));
  assert.ok(row, '派遣ごとの書き込み範囲に ① 要求の行がある');
  for (const p of ['`0_RDRAZeroOne/**`', '`1_RDRA/**`']) assert.ok(row.includes(p), p);
  // 手順書が一時フォルダを作る場所と同じ (リポのルートの直下)
  assert.match(raw('skills/d2-requirements/references/rdra/rdra-initial-build.md'), /rm -rf 0_RDRAZeroOne\/\nrm -rf 1_RDRA\//);
});

test('決定の段の受理の検査と確認ページを作る人、決定の直しの中の反証と要求への課題の扱いが、手順書にある', () => {
  const decide = raw('skills/d2-run/references/stage-decide.md');
  assert.match(decide, /受理の検査 \(1 コマンドずつ。[^)]*\): `node <skills>\/d2-decide\/scripts\/validateAdr\.js docs\/adr` が exit 0、`node <skills>\/d2-decide\/scripts\/validateNfrGrade\.js docs\/nfr\/nfr-grade\.yaml` が exit 0/);
  const routing = raw('skills/d2-run/references/routing.md');
  assert.match(routing, /確認ページは、進行役が自分で作る \(進行役が human-html-review を呼ぶ\)。派遣表に無い担当を立てて任せない/);
  assert.match(routing, /\| `page:refute:<場所>:<指摘の番号>` \(`<場所>` はレビューの場所の名前/);
  assert.match(routing, /決定の差分の反証して直すは、sub `d2-decide mode=feedback issue=<指摘された決定の記録を足した課題ファイル。/);
  assert.match(routing, /戻し先が requirements の指摘と、担当が引き継ぎファイルで返した要求への課題は、この branch では直さない/);
  assert.match(raw('skills/d2-common/references/review-points.md'), /\| 決定 \(決定の差分の中\) \| — \| `d2-decide mode=feedback issue=/);
});

// ---- 0.5.0: 許可の検査で止まる書き方のコマンドを、決定の記録に書かせない ----

test('checks のコマンド: cd でつなぐ・環境変数を前に置く・終了コードを echo する書き方は誤りにする (担当が手元で回すと、対話なしの実行の許可の検査で止まる)', () => {
  const { tierCheckSpecs, repoCheckSpecs, testDbSpec, ChecksError } = require(path.join(SKILLS, 'd2-foundation/scripts/checks.js'));
  const tier = { id: 'api', kind: 'backend', lang: 'go', dir: 'apps/api' };
  const tiers = (build) => ({ tiers: { api: { format: 'none', lint: 'none', security: 'none', contract: 'none', build, test: { cmd: 'go -C {dir} test ./... >{report}', report: 'tap', files: ['**/*_test.go'] } } } });
  for (const [cmd, why] of [
    ['cd {dir} && go vet ./...', /cd でフォルダを移ってつなぐ/],
    ['cd "packages/my ui" && npm test', /cd でフォルダを移ってつなぐ/],
    ["cd 'packages/my ui'; npm test", /cd でフォルダを移ってつなぐ/],
    ['GOFLAGS=-mod=mod go -C {dir} build ./...', /環境変数をコマンドの前に置く/],
    ['go -C {dir} build ./...; echo exit=$?', /終了コードを echo/],
  ]) {
    assert.throws(() => tierCheckSpecs(tiers({ cmd }), tier), (e) => e instanceof ChecksError && why.test(e.message) && /tiers\.api\.build/.test(e.message), cmd);
  }
  // 書ける形: 道具の作業フォルダの指定、スクリプト、パイプ、出力の書き出し、`--flag=値`
  for (const cmd of ['go -C {dir} vet ./...', 'bash scripts/check/unit.sh {dir}', "find {dir} -name '*.sh' -print0 | xargs -0 -n1 bash -n", 'npm --prefix {dir} run build -- --mode=production', 'node tools/check.mjs --dir={dir}']) {
    assert.equal(tierCheckSpecs(tiers({ cmd }), tier).build.cmd, cmd.replace(/\{dir\}/g, 'apps/api'), cmd);
  }
  const repo = (arch) => ({ repo: { generate: 'none', format: 'none', lint: 'qlty', security: ['secrets'], uc_bdd: 'cucumber-js', acceptance_api: 'cucumber-js', arch } });
  assert.throws(() => repoCheckSpecs(repo([{ cmd: 'cd apps/api && go run ./tools/archcheck' }]), [tier]), /repo\.arch[^\n]*cd でフォルダを移ってつなぐ/);
  assert.ok(repoCheckSpecs(repo([{ cmd: 'go -C apps/api run ./tools/archcheck' }]), [tier]).arch.cmd);
  assert.throws(() => testDbSpec({ test_db: { prepare: { cmd: 'PGPORT=54329 bash scripts/db/test-db.sh prepare' }, migrate: { cmd: 'bash scripts/db/migrate.sh' }, env: { DATABASE_URL: 'x' }, migrations: ['db/**'] } }), /test_db\.prepare[^\n]*環境変数をコマンドの前に置く/);
});

test('レビューの既知: 課題ファイルの無い既知のこと (止めている機能が持つ契約の変更) を --known-note で依頼文に載せる。基盤の差分のレビューでの選び方が手順書にある', () => {
  const root = repo();
  w(root, 'docs/feedback/a.md', '---\ntitle: エラーの一覧に start_date_in_past が無い\ntarget_step: contract\n---\n');
  const r = node(root, 'd2-common/scripts/reviewStep.js', 'prompt', '--point', 'foundation', '--target', 'contracts/', '--out', '.distillery/reviews/foundation', '--cwd', root,
    '--known', 'docs/feedback/a.md', '--known-note', '止めている機能 reserve-equipment が、契約を変えている (載せ直しで main に載る。main の側に無いことを指摘しない): contracts/openapi/openapi.yaml');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const text = fs.readFileSync(path.join(root, JSON.parse(r.stdout).prompt), 'utf8');
  assert.match(text, /【既知 \(報告不要\)】[\s\S]*- エラーの一覧に start_date_in_past が無い \(docs\/feedback\/a\.md\)\n- 止めている機能 reserve-equipment が、契約を変えている [^\n]*contracts\/openapi\/openapi\.yaml/);
  const routing = raw('skills/d2-run/references/routing.md');
  assert.match(routing, /- `--known`: `docs\/feedback\/\*\.md` の課題ファイルをすべて/);
  assert.match(routing, /- `--known-note`: 上流で止めている機能 \(`feature\/<slug>`\) ごとに `git diff --name-only main\.\.\.feature\/<slug> -- contracts` を回し/);
});

test('派遣文と止まり方の決まり: 検証役に引き継ぎの書き方の文書を渡す。コマンドをつながない。止まる前に待ちの予約を消す', () => {
  const tpl = raw('skills/d2-run/references/subagent-template.md');
  const verify = tpl.split('\n').find((l) => l.startsWith('| ④ verify (ティアごと並列) |'));
  assert.match(verify, /`引き継ぎの書き方: <パス>` \(`<skills>\/d2-common\/references\/handoff\.md` を絶対パスに展開して渡す/);
  assert.match(tpl, /- コマンドを `cd <フォルダ> && \.\.\.` や `;` でつながないでください。終了コードを見るための `; echo exit=\$\?` も付けないでください/);
  const routing = raw('skills/d2-run/references/routing.md');
  assert.match(routing, /\| 3 \| 待ちの予約を消す \(下の「止まる前に」\) \|/);
  assert.match(routing, /人に返して止まるとき・止まって報告するとき・完了報告を書くときは、その前に、待ちの予約をすべて取り消す。/);
});
