'use strict';
// 0.3.0: 機械チェックの一括実行 (genCheck.js が生成する scripts/check.mjs と .githooks/commit-msg)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const GC = require(path.join(SKILLS, 'd2-foundation/scripts/genCheck'));
const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks'));
const { stringifyYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }

/**
 * 使い捨てのリポ。ティアのコマンドは「マーカーのファイルがあれば落ちる」代役 (ログに名前を追記する)。
 * fail: { '<名前>': true } で、その名前のコマンドを落とす
 */
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  const cmd = (name) => `node -e "require('fs').appendFileSync('check.log','${name}\\n'); process.exit(require('fs').existsSync('fail-${name}') ? 1 : 0)"`;
  const tier = (id) => ({ id, dir: `apps/${id}`, commands: { format_check: cmd(`format-${id}`), lint: cmd(`lint-${id}`), build: cmd(`build-${id}`), unit: cmd(`unit-${id}`), contract: cmd(`contract-${id}`), security: cmd(`security-${id}`) } });
  const config = {
    tiers: [{ ...tier('backend-api'), provides: ['api'] }, tier('frontend')],
    contracts: [{ id: 'api', provider: 'backend-api', consumers: ['frontend'] }],
    commands: { format: cmd('format-repo'), quality: cmd('lint-repo'), secrets: cmd('secrets'), arch_test: cmd('arch'), uc_bdd: cmd('uc-bdd'), acceptance_api: cmd('acceptance') },
    capabilities: { browser: false },
  };
  w(root, '.distillery/config.yaml', stringifyYaml(config));
  w(root, '.gitignore', 'check.log\nfail-*\n.distillery/logs/\n');
  w(root, 'apps/backend-api/src/a.ts', 'export const a = 1;\n');
  w(root, 'apps/frontend/src/b.ts', 'export const b = 1;\n');
  w(root, 'docs/notes.md', '# notes\n');
  // 機能のシナリオが 1 つある (一括チェックは、機能のシナリオの置き場のタグから機能の一覧を取る)
  w(root, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: 予約する\n  Scenario: 部屋を予約する\n');
  const r = GC.run({ cwd: root, config: '.distillery/config.yaml' });
  assert.equal(r.code, 0);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'base');
  return root;
}
const log = (root) => (fs.existsSync(path.join(root, 'check.log')) ? fs.readFileSync(path.join(root, 'check.log'), 'utf8').trim().split('\n') : []);
const check = (root, args, env = {}) => spawnSync(process.execPath, ['scripts/check.mjs', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root, ...env } });

test('一括チェックは生成元のリポのルートでだけ回り、別の場所では検査もログの生成もしない', (t) => {
  const root = repo();
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-other-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }); });
  const invoke = (cwd) => spawnSync(process.execPath, [path.join(root, 'scripts/check.mjs'), '--only', 'format'], { cwd, encoding: 'utf8' });
  const reject = (cwd) => {
    const result = invoke(cwd);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /一括チェックは対象リポのルートで実行してください/);
    assert.equal(result.stdout, '');
  };
  reject(other);
  g(other, 'init', '-q');
  reject(other);
  reject(path.join(root, 'docs'));
  assert.deepEqual(log(root), []);
  assert.ok(!fs.existsSync(path.join(other, '.distillery')));
  const ok = invoke(root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(log(root).includes('format-repo'));
});

test('生成物: check.mjs は構文が正しく、依存なしで動く。hook が入り (core.hooksPath)、--check は最新なら 0、config が変われば 1', () => {
  const root = repo();
  assert.equal(spawnSync(process.execPath, ['--check', path.join(root, 'scripts/check.mjs')]).status, 0);
  assert.equal(g(root, 'config', 'core.hooksPath'), '.githooks');
  assert.ok(fs.statSync(path.join(root, '.githooks/commit-msg')).mode & 0o100, '実行できる');
  assert.equal(GC.run({ cwd: root, config: '.distillery/config.yaml', check: true }).code, 0);
  fs.appendFileSync(path.join(root, '.distillery/config.yaml'), '\n# x\n');
  assert.equal(GC.run({ cwd: root, config: '.distillery/config.yaml', check: true }).code, 0, 'コメントだけなら同じ');
  w(root, '.distillery/config.yaml', fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8').replace('format-repo', 'format-repo2'));
  assert.deepEqual(GC.run({ cwd: root, config: '.distillery/config.yaml', check: true }).stale, ['scripts/check.mjs']);
});

test('ci モード: 6 観点の順 (generate → format → lint → build → test → security) で全ティア・全テスト・ティアごとの security を回す。落ちたものを最後にまとめて exit 1', () => {
  const root = repo();
  w(root, 'fail-build-frontend', '');
  const r = check(root, ['--mode', 'ci']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(log(root), ['format-repo', 'format-backend-api', 'format-frontend', 'lint-repo', 'arch', 'lint-backend-api', 'lint-frontend', 'build-backend-api', 'build-frontend',
    'unit-backend-api', 'unit-frontend', 'contract-backend-api', 'uc-bdd', 'acceptance', 'secrets', 'security-backend-api', 'security-frontend']);
  assert.match(r.stdout, /FAIL \[build\] frontend/);
  assert.match(r.stdout, /\[generate\] contracts: FAIL|\[generate\] [a-z-]+: FAIL/, 'ci で distillery2 のスクリプトが無ければ generate は落ちる');
});

test('generate: distillery2 のスクリプトで生成物の鮮度を確かめる (古い README は落ち、作り直せば通る。一括チェック自身も確かめる)', () => {
  const root = repo();
  const r1 = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r1.status, 1, r1.stdout);
  assert.match(r1.stdout, /FAIL \[generate\] docs-readme/);
  assert.doesNotMatch(r1.stdout, /FAIL \[generate\] check-script/, '一括チェック自身は最新');
  assert.match(r1.stdout, /\[generate\] check-script: /);
  assert.doesNotMatch(r1.stdout, /\[generate\] contracts/, '契約が無ければ回さない');
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  const r2 = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
});

test('ci モード --only: 1 つの観点だけ回す', () => {
  const root = repo();
  const r = check(root, ['--mode', 'ci', '--only', 'build']);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(log(root), ['build-backend-api', 'build-frontend']);
});

test('機能で絞れない受入は、すべての機能が対象外のときだけ飛ばす', () => {
  const root = repo();
  w(root, 'docs/requirements/use-cases.yaml', stringifyYaml({ use_cases: [
    { slug: 'book-room', acceptance_ids: [], no_acceptance_reason: '初期設定の割り当て' },
  ] }));
  w(root, 'fail-acceptance', '');
  const args = ['--mode', 'ci', '--only', 'test'];
  const exempt = check(root, args);
  assert.equal(exempt.status, 0, exempt.stdout + exempt.stderr);
  assert.match(exempt.stdout, /acceptance: skip \(対象なし/);
  assert.ok(log(root).includes('uc-bdd'));
  assert.ok(!log(root).includes('acceptance'));
  w(root, 'features/rooms/cancel-booking.feature', '@uc:cancel-booking\nFeature: 予約を取り消す\n');
  const mixed = check(root, args);
  assert.equal(mixed.status, 1, mixed.stdout + mixed.stderr);
  assert.equal(log(root).filter(l => l === 'acceptance').length, 1);
});

test('{slug} 付きの受入は対象外の機能だけを飛ばし、通常の機能の失敗は一括チェックを落とす', (t) => {
  const root = repo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  w(root, 'scenarios.cjs', `const fs = require('node:fs');
const [kind, slug] = process.argv.slice(2);
const name = kind + ' ' + slug;
fs.appendFileSync('check.log', name + '\\n');
if (fs.existsSync('fail-' + kind + '-' + slug)) process.exit(1);
`);
  reconfigure(root, (cfg) => {
    cfg.commands.uc_bdd = 'node scenarios.cjs bdd {slug}';
    cfg.commands.acceptance_api = 'node scenarios.cjs acceptance {slug}';
  });
  w(root, 'docs/requirements/use-cases.yaml', stringifyYaml({ use_cases: [
    { slug: 'book-room', acceptance_ids: ['SPEC-001-01-1'] },
    { slug: 'set-default', acceptance_ids: [], no_acceptance_reason: '既定値の割り当てだけ' },
  ] }));
  w(root, 'features/rooms/set-default.feature', '@uc:set-default\nFeature: 初期化\n  Scenario: 既定値を割り当てる\n');
  w(root, 'features/acceptance/book-room.feature', '@uc:book-room @acceptance @acceptance:SPEC-001-01-1\nFeature: 受入\n  Scenario: 部屋を予約する\n');
  for (const slug of ['book-room', 'set-default']) w(root, `.distillery/runs/${slug}/stages/deliver.done.yaml`, 'stage: deliver\n');
  const expected = ['bdd book-room', 'bdd set-default', 'acceptance book-room'];
  const scenarios = () => log(root).filter(line => /^(bdd|acceptance) /.test(line));
  const run = () => check(root, ['--mode', 'ci', '--only', 'test']);
  const ok = run();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.deepEqual(scenarios(), expected);
  w(root, 'fail-acceptance-book-room', '');
  const failed = run();
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /FAIL \[test\] acceptance book-room/);
  assert.deepEqual(scenarios(), [...expected, ...expected]);
  fs.unlinkSync(path.join(root, 'fail-acceptance-book-room'));
  fs.unlinkSync(path.join(root, 'features/acceptance/book-room.feature'));
  const missing = run();
  assert.equal(missing.status, 1, missing.stdout + missing.stderr);
  assert.match(missing.stdout, /FAIL \[test\] acceptance delivered — 取り込み済みの機能の受入のシナリオが無い: book-room \(/);
  assert.doesNotMatch(missing.stdout, /FAIL \[test\] acceptance book-room/);
  assert.deepEqual(scenarios(), [...expected, ...expected, ...expected]);
});

test('同じ slug の行が重複すると、片方だけの理由で受入を飛ばさない', () => {
  const root = repo();
  const uc = { slug: 'book-room', acceptance_ids: [], no_acceptance_reason: '初期設定の割り当て' };
  const update = rows => w(root, 'docs/requirements/use-cases.yaml', stringifyYaml({ use_cases: rows }));
  const args = ['--mode', 'ci', '--only', 'test'];
  w(root, 'fail-acceptance', '');
  update([uc]);
  assert.equal(check(root, args).status, 0);
  for (const rows of [[uc, { slug: uc.slug }], [{ slug: uc.slug }, uc], [uc, uc]]) {
    update(rows);
    const result = check(root, args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /FAIL \[test\] acceptance/);
  }
  assert.equal(log(root).filter(name => name === 'acceptance').length, 3);
});

test('hook モード: 変えたティアだけ format・lint・build・単体テスト。文書類はコミットするファイルだけ。契約・シナリオ・ティアの security は回さない', () => {
  const root = repo();
  w(root, 'apps/frontend/src/b.ts', 'export const b = 2;\n');
  g(root, 'add', 'apps/frontend/src/b.ts');
  const r = check(root, ['--mode', 'hook']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log(root), ['format-frontend', 'arch', 'lint-frontend', 'build-frontend', 'unit-frontend', 'secrets']);
  assert.match(r.stdout, /\[format\] repo: skip/);
  assert.match(r.stdout, /\[secrets\]|secrets/);
});

test('hook モード: 共有パッケージやルートの設定を変えたら全ティア。distillery2 のスクリプトが無ければ generate は「確かめられない」で通す', () => {
  const root = repo();
  w(root, 'package.json', '{}\n');
  g(root, 'add', 'package.json');
  const r = check(root, ['--mode', 'hook']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(log(root).includes('unit-backend-api') && log(root).includes('unit-frontend'));
});

test('commit-msg の hook: 人の red の commit は止め、d2-run の commit (scaffold の red を含む・main マージの squash) は通す', () => {
  const root = repo();
  w(root, 'fail-unit-backend-api', '');
  w(root, 'apps/backend-api/src/a.test.ts', 'red\n');
  g(root, 'add', 'apps/backend-api/src/a.test.ts');
  const human = spawnSync('git', ['commit', '-q', '-m', 'wip: テストを足した'], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root } });
  assert.notEqual(human.status, 0, '人の red の commit は止まる');
  assert.match(human.stdout + human.stderr, /FAIL \[test\] backend-api unit/);
  const d2 = spawnSync('git', ['commit', '-q', '-m', 'impl(book-room): scaffold'], { cwd: root, encoding: 'utf8' });
  assert.equal(d2.status, 0, d2.stderr);
  w(root, 'apps/backend-api/src/a.ts', 'export const a = 3;\n');
  g(root, 'add', '-A');
  const human2 = spawnSync('git', ['commit', '-q', '-m', 'docs: update', '-m', 'UC-Slug: book-room'], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root } });
  assert.notEqual(human2.status, 0, 'trailer の UC-Slug: だけでは通さない (人の commit)');
  const squash = spawnSync('git', ['commit', '-q', '-m', 'feat: 会議室を予約する', '-m', 'UC-Slug: book-room\nGates: static=pass'], { cwd: root, encoding: 'utf8' });
  assert.equal(squash.status, 0, squash.stderr);
  for (const s of GC.D2_SUBJECTS) assert.match(GC.renderHook(), new RegExp(`"${s.replace(/[()]/g, '\\$&')}"\\*`));
});

test('hook モード: ステージした内容と作業ツリーが違うファイル (部分ステージ) があれば止める。文書類の format はコミットするファイルだけ', () => {
  const root = repo();
  w(root, 'docs/notes.md', '# staged\n');
  g(root, 'add', 'docs/notes.md');
  w(root, 'docs/notes.md', '# worktree\n');
  const r = check(root, ['--mode', 'hook']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /ステージした内容と作業ツリーの内容が違うファイルがある[^\n]*docs\/notes\.md/);
  g(root, 'add', 'docs/notes.md');
  const cfg = fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8');
  w(root, '.distillery/config.yaml', cfg.replace(/format: [^\n]*format-repo[^\n]*/, 'format: echo FORMAT .'));
  GC.run({ cwd: root, config: '.distillery/config.yaml' });
  g(root, 'add', 'docs/notes.md');
  const r2 = check(root, ['--mode', 'hook', '--only', 'format']);
  // . で終わるコマンドでも、道具ごとの引数を足さない ({files} が無ければ hook では飛ばす)
  assert.match(r2.stdout, /\[format\] repo: skip \(format のコマンドにファイルを渡せない/);
  assert.doesNotMatch(r2.stdout, /no-errors-on-unmatched|files-ignore-unknown/);
  assert.doesNotMatch(GC.renderCheck(GC.buildPlan({ tiers: [], commands: {} })), /no-errors-on-unmatched|files-ignore-unknown/);
});

test('hook モード: 独自の format のコマンドは {files} にコミットするファイルが入る。{files} が無ければ飛ばす。ci は {files} に . が入る', () => {
  const root = repo();
  const cfg = fs.readFileSync(path.join(root, '.distillery/config.yaml'), 'utf8');
  w(root, '.distillery/config.yaml', cfg.replace(/format: [^\n]*format-repo[^\n]*/, 'format: echo CUSTOM {files}'));
  GC.run({ cwd: root, config: '.distillery/config.yaml' });
  w(root, 'docs/notes.md', '# x\n');
  g(root, 'add', 'docs/notes.md');
  assert.match(check(root, ['--mode', 'hook', '--only', 'format']).stdout, /\[format\] repo: echo CUSTOM 'docs\/notes\.md'/);
  assert.match(check(root, ['--mode', 'ci', '--only', 'format']).stdout, /\[format\] repo: echo CUSTOM \./);
  w(root, '.distillery/config.yaml', cfg.replace(/format: [^\n]*format-repo[^\n]*/, 'format: echo CUSTOM'));
  GC.run({ cwd: root, config: '.distillery/config.yaml' });
  g(root, 'add', 'docs/notes.md');
  assert.match(check(root, ['--mode', 'hook', '--only', 'format']).stdout, /\[format\] repo: skip \(format のコマンドにファイルを渡せない/);
});

test('hook モード: 実行設定 (.distillery/config.yaml) の変更は全ティア。config が無いと generate は一括チェックの鮮度を確かめられず落ちる', () => {
  const root = repo();
  fs.appendFileSync(path.join(root, '.distillery/config.yaml'), '\n# x\n');
  g(root, 'add', '.distillery/config.yaml');
  check(root, ['--mode', 'hook', '--only', 'build']);
  assert.deepEqual(log(root), ['build-backend-api', 'build-frontend']);
  fs.rmSync(path.join(root, '.distillery/config.yaml'));
  const r = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /\[generate\] check-script: FAIL \(\.distillery\/config\.yaml が無い\)/);
});

test('commit-msg の hook: 本文の途中に UC-Slug: と Gates: の行があるだけの人の feat: commit は通さない (trailer として解析する)', () => {
  const root = repo();
  w(root, 'fail-unit-backend-api', '');
  w(root, 'apps/backend-api/src/c.ts', 'x\n');
  g(root, 'add', 'apps/backend-api/src/c.ts');
  const msg = path.join(root, '.git', 'MSG');
  fs.writeFileSync(msg, 'feat: human\n\nUC-Slug: book-room\nGates: static=pass\n\n本文の続き\n');
  const r = spawnSync('git', ['commit', '-q', '-F', msg], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root } });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
});


// ---- 0.5.0: 生成のコマンド・テスト用の DB・担当が書くファイルを生成物として比べない ----

const { parseYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));
/** 使い捨てのリポの実行設定を書き換えて、一括チェックを作り直し、commit する */
function reconfigure(root, edit) {
  const p = path.join(root, '.distillery/config.yaml');
  const cfg = parseYaml(fs.readFileSync(p, 'utf8'));
  edit(cfg);
  fs.writeFileSync(p, stringifyYaml(cfg));
  assert.equal(GC.run({ cwd: root, config: '.distillery/config.yaml' }).code, 0);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'reconfigure');
}

test('0.5.0 generate: 一括チェックが作り直して比べるのは distillery2 が作るものだけ。契約テスト・移行ファイル・契約からのコードの生成器は回さない', () => {
  const plan = GC.buildPlan({ tiers: [{ id: 'tool', dir: 'tool', commands: {} }], contracts: [{ id: 'db', type: 'rdb-schema', provider: 'tool' }], commands: {} });
  assert.deepEqual(plan.generators.map((x) => x.id), ['contracts', 'rules', 'arch-tests', 'adr-index', 'check-script', 'docs-readme']);
  const scripts = plan.generators.flatMap((x) => x.check.map((c) => path.basename(c[0])));
  assert.ok(!scripts.includes('genContractTests.js') && !scripts.includes('genRdbDdl.js'), scripts.join(', '));
  const contracts = plan.generators.find((x) => x.id === 'contracts');
  assert.deepEqual(contracts.outputs, ['^contracts\\/generated\\/'], '契約の生成物は、まとめと切り出しだけ');
  // 担当が書いた契約テストと移行ファイルを置いても、generate は落ちない (0.4.0 までは「古い生成物」として落ちた)
  const root = repo();
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  w(root, 'apps/backend-api/test/contract/createLoan.test.mjs', '// 担当が書いた契約テスト\n');
  w(root, 'apps/backend-api/migrations/0001_create_loans.sql', 'create table loans (id uuid primary key);\n');
  w(root, 'packages/contracts/api/client.ts', '// 担当が組み込んだ生成器の出力\n');
  const r = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('0.5.0 generate: 決定の記録の生成のコマンド (commands.generate) を ci で回し、作業ツリーに差分が出たら落とす。hook と --no-codegen では回さない', () => {
  const root = repo();
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  w(root, 'gen.js', "require('fs').mkdirSync('gen', { recursive: true }); require('fs').writeFileSync('gen/code.txt', 'v1\\n'); require('fs').appendFileSync('check.log', 'codegen\\n');\n");
  reconfigure(root, (cfg) => { cfg.commands.generate = 'node gen.js'; });
  // 生成物がコミットされていない → 差分が出て落ちる
  const stale = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(stale.status, 1, stale.stdout);
  assert.match(stale.stdout, /\[generate\] codegen: FAIL \(生成のコマンドで差分が出た: gen\/code\.txt\)/);
  // コミットすれば通る (回しても差分が出ない)
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'generated');
  const fresh = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /\[generate\] codegen: node gen\.js/);
  // 生成のコマンドが古い中身を直す場合も差分 (追跡済みのファイルの変更)
  w(root, 'gen/code.txt', 'old\n');
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'stale');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS }).status, 1);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'regenerated');
  // 生成のコマンドそのものが落ちれば落ちる
  w(root, 'gen.js', 'process.exit(3);\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS }).status, 1);
  g(root, 'checkout', '-q', '--', 'gen.js');
  // --no-codegen (ゲートが自分で回すとき) と hook では回さない
  fs.rmSync(path.join(root, 'check.log'), { force: true });
  const skipped = check(root, ['--mode', 'ci', '--only', 'generate', '--no-codegen'], { D2_SKILLS: SKILLS });
  assert.equal(skipped.status, 0, skipped.stdout);
  assert.ok(!log(root).includes('codegen'));
  w(root, 'docs/notes.md', '# hook\n');
  g(root, 'add', 'docs/notes.md');
  const hook = check(root, ['--mode', 'hook', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.match(hook.stdout, /\[generate\] codegen: skip \(生成のコマンドは ci とゲートで確かめる\)/);
  assert.ok(!log(root).includes('codegen'));
});

test('0.5.0 テスト用の DB: ci では、DB の契約のまとめがあれば 用意 → 移行 → 契約テストとシナリオ → 停止 の順で回し、同じ接続先の環境変数を渡す', () => {
  const root = repo();
  const probe = (name) => `node -e "require('fs').appendFileSync('check.log','${name}:'+(process.env.DATABASE_URL||'-')+'\\n'); process.exit(require('fs').existsSync('fail-${name}') ? 1 : 0)"`;
  reconfigure(root, (cfg) => {
    cfg.test_db = { prepare: probe('db-prepare'), migrate: probe('db-migrate'), stop: probe('db-stop'), env: { DATABASE_URL: 'postgresql://127.0.0.1:54329/t' }, migrations: ['apps/backend-api/migrations/**'] };
    cfg.tiers[0].commands.contract = probe('contract');
    cfg.tiers[0].commands.unit = probe('unit');
    cfg.commands.uc_bdd = probe('uc-bdd');
    cfg.commands.acceptance_api = probe('acceptance');
  });
  // DB の契約のまとめが無い (表が無い) 間は、用意と移行を回さない。接続先の変数は渡す
  check(root, ['--mode', 'ci', '--only', 'test']);
  assert.deepEqual(log(root).filter((l) => !l.startsWith('unit-')), ['unit:-', 'contract:postgresql://127.0.0.1:54329/t', 'uc-bdd:postgresql://127.0.0.1:54329/t', 'acceptance:postgresql://127.0.0.1:54329/t']);
  // まとめがあれば、用意 → 移行 → テスト → 停止
  fs.rmSync(path.join(root, 'check.log'));
  w(root, 'contracts/generated/rdb-schema.bundle.yaml', 'tables:\n  - name: loans\n');
  const r = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const url = 'postgresql://127.0.0.1:54329/t';
  assert.deepEqual(log(root).filter((l) => !l.startsWith('unit-')), ['unit:-', `db-prepare:${url}`, `db-migrate:${url}`, `contract:${url}`, `uc-bdd:${url}`, `acceptance:${url}`, `db-stop:${url}`], '単体テストには接続先を渡さない');
  // 移行が落ちたら、契約テストとシナリオは回さずに落とす (停止は回す)
  fs.rmSync(path.join(root, 'check.log'));
  w(root, 'fail-db-migrate', '');
  const bad = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL \[test\] test-db migrate/);
  assert.deepEqual(log(root).filter((l) => !l.startsWith('unit')), [`db-prepare:${url}`, `db-migrate:${url}`, `db-stop:${url}`]);
  // hook では DB を触らない
  fs.rmSync(path.join(root, 'check.log'));
  fs.rmSync(path.join(root, 'fail-db-migrate'));
  w(root, 'apps/backend-api/src/a.ts', 'export const a = 2;\n');
  g(root, 'add', 'apps/backend-api/src/a.ts');
  check(root, ['--mode', 'hook', '--only', 'test']);
  assert.deepEqual(log(root), ['unit:-']);
});

test('0.5.0 format: qlty の整形の検査は、hook では --all を外して (か {files} に) コミットするファイルを渡す。ci は全体。lint の {files} も同じ決まりで置き換える', () => {
  const root = repo();
  // qlty の代役: 受け取った引数を記録するだけ
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-bin-'));
  fs.writeFileSync(path.join(bin, 'qlty'), '#!/bin/sh\necho "qlty $*" >> check.log\n');
  fs.chmodSync(path.join(bin, 'qlty'), 0o755);
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const set = (format) => reconfigure(root, (cfg) => { cfg.commands.format = format; cfg.commands.quality = 'echo LINT {files}'; });
  const touch = (text) => { w(root, 'docs/notes.md', text); w(root, 'docs/a b.md', text); g(root, 'add', 'docs'); fs.rmSync(path.join(root, 'check.log'), { force: true }); };
  // --all 付き: hook は --all を外してファイルを渡し、ci はそのまま
  set('qlty check --all --no-fix --filter shfmt --fail-level fmt');
  touch('# 1\n');
  check(root, ['--mode', 'hook', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --no-fix --filter shfmt --fail-level fmt docs/a b.md docs/notes.md']);
  fs.rmSync(path.join(root, 'check.log'));
  check(root, ['--mode', 'ci', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --all --no-fix --filter shfmt --fail-level fmt']);
  // {files} 付き: hook はファイル、ci は全体を表す .
  set('qlty check --no-fix --filter shfmt --fail-level fmt {files}');
  touch('# 2\n');
  check(root, ['--mode', 'hook', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --no-fix --filter shfmt --fail-level fmt docs/a b.md docs/notes.md']);
  fs.rmSync(path.join(root, 'check.log'));
  check(root, ['--mode', 'ci', '--only', 'format'], env);
  assert.deepEqual(log(root).filter((l) => l.startsWith('qlty')), ['qlty check --no-fix --filter shfmt --fail-level fmt .']);
  // lint の {files}
  assert.match(check(root, ['--mode', 'hook', '--only', 'lint'], env).stdout, /\[lint\] repo: echo LINT 'docs\/a b\.md' 'docs\/notes\.md'/);
  assert.match(check(root, ['--mode', 'ci', '--only', 'lint'], env).stdout, /\[lint\] repo: echo LINT \./);
});

// ---- 0.5.0: 言語ごとの決まりを持たない (コマンドは決定の記録のまま) ----

test('0.5.0 計画: config のコマンドから組む。{report} と {slug} を残さず、契約テストは提供側だけ、browser 有効のときだけブラウザの受入。テストが 0 件のときの足し方は持たない', () => {
  const config = {
    tiers: [{ id: 'api', dir: 'apps/api', lang: 'typescript', provides: ['api'], commands: {
      format_check: 'npm run format:check -w apps/api', lint: 'npm run lint -w apps/api', build: 'npm run build -w apps/api',
      unit: 'npm run test -w apps/api -- --run --reporter=json --outputFile={report}',
      contract: 'npm run test:contract -w apps/api -- --run --reporter=json --outputFile={report}',
    } }, { id: 'web', dir: 'apps/web', lang: 'typescript', commands: { unit: 'npm run test -w apps/web', contract: 'npm run test:contract -w apps/web' } },
    { id: 'tool', dir: 'tool', lang: 'bash', provides: ['cli'], commands: { unit: 'bats -r --formatter tap tool/test >{report}', contract: 'node --test --test-reporter=tap tool/test/contract/*.test.mjs > {report}' } },
    { id: 'svc', dir: 'services/svc', lang: 'python', commands: { unit: 'pytest services/svc --junitxml={report}' } }],
    commands: {
      arch_test: 'npx depcruise apps',
      uc_bdd: 'npx cucumber-js --tags "@uc:{slug}" --format json:{report}',
      acceptance_api: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and not @browser" --format json:{report}',
      acceptance_browser: 'npx cucumber-js --tags "@uc:{slug} and @acceptance and @browser" --format json:{report}',
    },
    capabilities: { browser: true },
  };
  const plan = GC.buildPlan(config);
  const text = JSON.stringify(plan);
  // 道具ごとの引数の落とし方は持たない: {report} は残し、一括チェックが回すときに管理外の置き場に置き換える (どの言語のティアも同じ扱い)
  assert.equal(plan.tiers[0].unit, 'npm run test -w apps/api -- --run --reporter=json --outputFile={report}');
  assert.equal(plan.tiers[0].contract, 'npm run test:contract -w apps/api -- --run --reporter=json --outputFile={report}');
  assert.equal(plan.tiers[3].unit, 'pytest services/svc --junitxml={report}');
  // 標準出力をレポートへ書く形は、画面に出す
  assert.equal(plan.tiers[2].unit, 'bats -r --formatter tap tool/test');
  assert.equal(plan.tiers[2].contract, 'node --test --test-reporter=tap tool/test/contract/*.test.mjs');
  // テストが 0 件のときの足し方 (--passWithNoTests など) は足さない。決定の記録のコマンドのまま
  assert.equal(plan.tiers[1].unit, 'npm run test -w apps/web');
  assert.doesNotMatch(text, /passWithNoTests|grep -q \. \|\| exit 0/);
  assert.equal(plan.tiers[1].contract, null, '消費側には契約テストが無い');
  // シナリオと受入は、ゲートと同じコマンドのまま ({slug} と {report} は、一括チェックが機能ごとに回すときに入れる。道具の引数は読み替えない)
  assert.equal(plan.scenarios.uc_bdd, config.commands.uc_bdd);
  assert.deepEqual(plan.scenarios.acceptance, [{ name: 'acceptance', cmd: config.commands.acceptance_api }, { name: 'acceptance-browser', cmd: config.commands.acceptance_browser }]);
  assert.equal(GC.buildPlan({ ...config, capabilities: { browser: false } }).scenarios.acceptance.length, 1);
  assert.equal(GC.stripReport('go test -json ./... > {report}'), 'go test -json ./...');
  assert.equal(GC.stripReport('npx cucumber-js --format json:{report}'), 'npx cucumber-js --format json:{report}', '道具の引数は落とさない');
  assert.equal(GC.ciCucumber, undefined, 'cucumber の引数の読み替えは持たない');
  // 機能の一覧の取り先は、機能のシナリオの置き場 (受入のシナリオの置き場は除く)
  assert.deepEqual(plan.scenarios.features, { place: 'features/<業務>/<slug>.feature', root: 'features', include: '^features\\/(?:.*\\/)?[^/]*\\.feature$', exclude: ['^features\\/acceptance\\/(?:.*\\/)?[^/]*\\.feature$'] });
  const custom = GC.buildPlan({ ...config, testing: { scenarios: { uc: 'spec/uc/<slug>.feature', acceptance: ['spec/atdd/**/*.feature'], steps: 'spec/steps/<slug>.py' } } });
  assert.deepEqual(custom.scenarios.features, { place: 'spec/uc/<slug>.feature', root: 'spec/uc', include: '^spec\\/uc\\/[^/]*\\.feature$', exclude: ['^spec\\/atdd\\/(?:.*\\/)?[^/]*\\.feature$'] });
});

test('シナリオの検査を回さない構成 (設定にコマンドが無い) では、一括チェックもシナリオを回さない (既定のコマンドを持たない)', () => {
  const none = GC.buildPlan({ tiers: [], commands: {} }).scenarios;
  assert.equal(none.uc_bdd, null);
  assert.deepEqual(none.acceptance, []);
  assert.doesNotMatch(GC.renderCheck(GC.buildPlan({ tiers: [], commands: {} })), /cucumber/, '生成物に cucumber の既定のコマンドが無い');
  // ブラウザの受入は、browser が有効でも、コマンドが無ければ回さない
  assert.deepEqual(GC.buildPlan({ tiers: [], commands: { acceptance_api: 'a {slug}' }, capabilities: { browser: true } }).scenarios.acceptance, [{ name: 'acceptance', cmd: 'a {slug}' }]);
  const root = repo();
  reconfigure(root, (cfg) => { delete cfg.commands.uc_bdd; delete cfg.commands.acceptance_api; });
  const r = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log(root), ['unit-backend-api', 'unit-frontend', 'contract-backend-api']);
  assert.doesNotMatch(r.stdout, /uc-bdd|acceptance|scenarios/);
});

test('ci のシナリオと受入: ゲートと同じコマンドを、機能ごとに {slug} を入れて回す (引用符の形や道具を問わない)。{report} は管理外の置き場', () => {
  const root = repo();
  const echo = (name, rest) => `node -e "require('fs').appendFileSync('check.log', process.argv.slice(1).join(' ')+'\\n')" ${name} ${rest}`;
  reconfigure(root, (cfg) => {
    cfg.commands.uc_bdd = echo('uc', "--tags '@uc:{slug}' --format json:{report}");
    cfg.commands.acceptance_api = echo('acc', '-m "uc_{slug} and acceptance" --junitxml={report}');
    cfg.commands.acceptance_browser = echo('browser', '{slug}');
    cfg.capabilities.browser = true;
  });
  // タグの行だけを読む (コメントと doc string の中の @uc: は機能に数えない)
  w(root, 'features/rooms/cancel-room.feature', '# 取り消し @uc:in-comment\n\n@smoke @uc:cancel-room\nFeature: 取り消す\n\n  Scenario: x\n    Given 次の文\n      """\n      @uc:in-doc-string\n      """\n');
  // 受入のシナリオの置き場だけにあるタグ (まだ実装していない機能) は、機能の一覧に入れない
  w(root, 'features/acceptance/SPEC-001.feature', '@uc:not-yet\nFeature: 受入\n');
  fs.rmSync(path.join(root, 'check.log'), { force: true });
  const r = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const dir = fs.realpathSync(path.join(root, '.distillery/logs/check'));
  assert.deepEqual(log(root).filter((l) => /^(uc|acc|browser) /.test(l)), [
    `uc --tags @uc:book-room --format json:${dir}/test-uc-bdd-book-room`,
    `uc --tags @uc:cancel-room --format json:${dir}/test-uc-bdd-cancel-room`,
    `acc -m uc_book-room and acceptance --junitxml=${dir}/test-acceptance-book-room`,
    `acc -m uc_cancel-room and acceptance --junitxml=${dir}/test-acceptance-cancel-room`,
    'browser book-room',
    'browser cancel-room',
  ]);
  assert.match(r.stdout, /\[test\] uc-bdd cancel-room: /);
  assert.match(r.stdout, /\[test\] acceptance-browser book-room: /);
  // kebab-case でない slug のタグは、コマンドに入れずに落とす
  w(root, 'features/rooms/bad.feature', '@uc:Bad_Slug\nFeature: x\n');
  const bad = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL \[test\] scenarios Bad_Slug/);
});

test('ci のシナリオ: シナリオのコマンドがあるのに、機能のシナリオの置き場にタグが 1 つも無ければ落とす (黙って通さない)。基盤の見本のシナリオ (機能のシナリオと同じ置き場) は回す。hook は対象外', () => {
  const root = repo();
  reconfigure(root, (cfg) => { cfg.commands.uc_bdd = `node -e "require('fs').appendFileSync('check.log','uc '+process.argv[1]+'\\n')" {slug}`; });
  fs.rmSync(path.join(root, 'features'), { recursive: true });
  fs.rmSync(path.join(root, 'check.log'), { force: true });
  const none = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(none.status, 1, none.stdout + none.stderr);
  assert.match(none.stdout, /FAIL \[test\] scenarios — 機能のシナリオの置き場 \(features\/<業務>\/<slug>\.feature\) に、タグ @uc:<slug> を持つシナリオのファイルが 1 つも無い/);
  // ほかの観点だけを回すとき (--only) と、hook (シナリオを回さない) では落とさない
  assert.equal(check(root, ['--mode', 'ci', '--only', 'build']).status, 0);
  g(root, 'add', '-A');
  const hook = check(root, ['--mode', 'hook']);
  assert.equal(hook.status, 0, hook.stdout + hook.stderr);
  assert.doesNotMatch(hook.stdout, /scenarios/);
  fs.rmSync(path.join(root, 'check.log'), { force: true });
  assert.ok(!log(root).some((l) => l.startsWith('uc ') || l === 'acceptance'), '{slug} の無いコマンドも、機能が無ければ回さない');
  w(root, 'features/sample/smoke.feature', '@uc:foundation-sample\nFeature: 見本\n');
  fs.rmSync(path.join(root, 'check.log'), { force: true });
  const sample = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(sample.status, 0, sample.stdout + sample.stderr);
  assert.deepEqual(log(root).filter((l) => l.startsWith('uc ') || l === 'acceptance'), ['uc foundation-sample', 'acceptance']);
});

test('ci: レポートをファイルに書くコマンドが落ちたら、レポートの末尾を画面に出す', () => {
  const root = repo();
  reconfigure(root, (cfg) => { cfg.commands.uc_bdd = `node -e "require('fs').writeFileSync(process.argv[1], 'FAILED-SCENARIO-DETAIL'); process.exit(1)" {report} {slug}`; });
  const r = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /\[test\] uc-bdd book-room: レポートの末尾 \([^\n]*test-uc-bdd-book-room\)\nFAILED-SCENARIO-DETAIL/);
});

test('hook: ファイルを渡せない独自のコマンドに引数を足さない。lint は飛ばし、秘密情報の検出は全体で回す', () => {
  const root = repo();
  reconfigure(root, (cfg) => { cfg.commands.quality = 'echo LINT-WHOLE'; cfg.commands.secrets = 'echo SECRETS-WHOLE'; });
  w(root, 'docs/notes.md', '# hook\n');
  g(root, 'add', 'docs/notes.md');
  const r = check(root, ['--mode', 'hook']);
  assert.match(r.stdout, /\[lint\] repo: skip \(lint のコマンドにファイルを渡せない/);
  assert.match(r.stdout, /\[security\] secrets: echo SECRETS-WHOLE\n/);
  const ci = check(root, ['--mode', 'ci', '--only', 'lint']);
  assert.match(ci.stdout, /\[lint\] repo: echo LINT-WHOLE\n/);
});

test('0.5.0 hook: ティアのフォルダの外が変われば全ティア (共有のコード・ルートの設定・シナリオ。言語ごとの一覧は持たない)。文書のフォルダだけの変更は数えない', () => {
  // 計画: ティアの言語で変わらない。除くのは文書のフォルダ (設定の docs_root) だけ
  const tiersOfLang = (lang) => [{ id: 'a', dir: 'apps/a', lang, commands: {} }];
  for (const lang of ['typescript', 'bash', 'go']) assert.deepEqual(GC.buildPlan({ tiers: tiersOfLang(lang), commands: {} }).all_tiers_except, ['^docs/'], lang);
  assert.deepEqual(GC.buildPlan({ tiers: [], commands: {} }).all_tiers_except, ['^docs/'], 'ティアが無い設定でも、言語を決め打ちしない');
  assert.deepEqual(GC.buildPlan({ docs_root: './doc.s/', tiers: [], commands: {} }).all_tiers_except, ['^doc\\.s/']);
  assert.equal('all_tiers_on' in GC.buildPlan({ tiers: [], commands: {} }), false);
  const root = repo();
  const builds = (files) => {
    fs.rmSync(path.join(root, 'check.log'), { force: true });
    for (const f of files) w(root, f, `${Date.now()}-${Math.random()}\n`);
    g(root, 'add', '-A');
    const r = check(root, ['--mode', 'hook', '--only', 'build']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    g(root, 'commit', '-q', '--no-verify', '-m', 'x');
    return log(root);
  };
  // どの言語の「ルートの設定」でも同じ: 一覧に無いファイルでも全ティア
  for (const f of ['packages/shared/index.ts', 'lib/common.sh', 'go.work', 'biome.json', '.shellcheckrc', 'Cargo.toml', 'features/uc/a.feature', 'contracts/openapi/openapi.yaml']) {
    assert.deepEqual(builds([f]), ['build-backend-api', 'build-frontend'], f);
  }
  // ティアの中だけ → そのティアだけ
  assert.deepEqual(builds(['apps/frontend/src/b.ts']), ['build-frontend']);
  // 文書だけ → ティアは回さない。文書とティアの外のファイルが混ざれば全ティア
  assert.deepEqual(builds(['docs/notes.md', 'docs/adr/x.md']), []);
  assert.deepEqual(builds(['docs/notes.md', 'apps/backend-api/src/a.ts']), ['build-backend-api']);
  assert.deepEqual(builds(['docs/notes.md', 'go.work']), ['build-backend-api', 'build-frontend']);
});

test('0.5.0 レポートの出力先: コマンドに残った {report} は、回すときにリポのルートの .distillery/logs/check/ の下の絶対パスになる (別のフォルダで回るコマンドでも、ティアの中にファイルを残さない)', () => {
  const root = repo();
  // ティアのフォルダへ移ってからレポートを書くコマンド (workspace を指定して回す道具と同じ動き)
  const writer = "node -e \"process.chdir('apps/backend-api'); require('fs').writeFileSync(process.argv[1], 'report')\" {report}";
  reconfigure(root, (cfg) => { cfg.tiers[0].commands.unit = writer; cfg.tiers[1].commands.unit = 'node -e "process.exit(0)" -- --out={report}'; });
  const r = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.match(r.stdout, /\[test\] backend-api unit: node -e [^\n]* '[^'\n]*\/\.distillery\/logs\/check\/test-backend-api-unit'\n/);
  assert.match(r.stdout, /\[test\] frontend unit: [^\n]*--out='[^'\n]*\/\.distillery\/logs\/check\/test-frontend-unit'\n/);
  assert.doesNotMatch(r.stdout, /FAIL \[test\] (backend-api|frontend) unit/);
  assert.equal(fs.readFileSync(path.join(root, '.distillery/logs/check/test-backend-api-unit'), 'utf8'), 'report');
  assert.ok(!fs.existsSync(path.join(root, 'apps/backend-api/.distillery')), 'ティアの中には書かない');
  assert.equal(g(root, 'status', '--porcelain'), '', '追跡されないファイルを残さない (.distillery/logs/ は管理外)');
});

test('0.5.0 lock: プラグインの commit を決められなければ、何も書かずに exit 2 で止まる (commit が null の lock を黙って書かない)。D2_PLUGIN_COMMIT で渡せる', () => {
  const sha = 'a'.repeat(40);
  // プラグインのリポの作業ツリーから回すと、その HEAD
  assert.match(GC.pluginCommit({}), /^[0-9a-f]{40}$/);
  assert.equal(GC.pluginCommit({ D2_PLUGIN_COMMIT: sha }), sha);
  assert.equal(GC.pluginCommit({ D2_PLUGIN_COMMIT: 'main' }), null, '40 桁の commit でなければ使わない');
  // 固定の写し (git の写しでもインストール済みでもない場所) から回す
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-plugin-copy-'));
  fs.cpSync(SKILLS, path.join(copy, 'skills'), { recursive: true });
  const script = path.join(copy, 'skills/d2-foundation/scripts/genCheck.js');
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-lock-'));
  w(target, '.distillery/config.yaml', stringifyYaml({ tiers: [{ id: 'a', dir: 'apps/a', commands: {} }], commands: {} }));
  const runCopy = (env) => spawnSync(process.execPath, [script, '--cwd', target], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: target, ...env } });
  const stopped = runCopy({});
  assert.equal(stopped.status, 2, stopped.stdout + stopped.stderr);
  assert.match(stopped.stderr, /genCheck: プラグインの commit を決められない[^\n]*一括チェックと lock を書かずに止まる。[^\n]*D2_PLUGIN_COMMIT に公開済みの commit \(40 桁\) を渡す/);
  for (const rel of ['scripts/check.mjs', '.githooks/commit-msg', '.distillery/distillery2.lock.json']) assert.ok(!fs.existsSync(path.join(target, rel)), `${rel} を書かない`);
  const bad = runCopy({ D2_PLUGIN_COMMIT: 'HEAD' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /D2_PLUGIN_COMMIT の値が 40 桁の commit でない/);
  // commit を渡せば書く。--check は lock を書かないので、commit が無くても回る
  const ok = runCopy({ D2_PLUGIN_COMMIT: sha });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, '.distillery/distillery2.lock.json'), 'utf8')).commit, sha);
  const chk = spawnSync(process.execPath, [script, '--cwd', target, '--check'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: target } });
  assert.equal(chk.status, 0, chk.stdout + chk.stderr);
});

test('ci のシナリオ: 取り込み済みの機能 (完了の記録がある) のタグが欠けていたら落とす。見本のタグが残っていても通さない。取り込み中の機能・開き直した機能では落ちない', () => {
  const root = repo();
  reconfigure(root, (cfg) => { cfg.commands.uc_bdd = `node -e "require('fs').appendFileSync('check.log','uc '+process.argv[1]+'\\n')" {slug}`; });
  const done = (slug) => w(root, `.distillery/runs/${slug}/stages/deliver.done.yaml`, 'stage: deliver\n');
  w(root, 'features/sample/smoke.feature', '@uc:foundation-sample\nFeature: 見本\n');
  // 取り込み済みの機能が 1 つ (book-room)。取り込み中の機能 (cancel-room) は、完了の記録とシナリオが同じ作業ブランチにある
  done('book-room');
  done('cancel-room');
  w(root, 'features/rooms/cancel-room.feature', '@uc:cancel-room\nFeature: 取り消す\n  Scenario: 予約を取り消す\n');
  // 記録の途中の run (完了の記録が無い) と、開き直した機能 (run を退避したので完了の記録が無い) は数えない
  w(root, '.distillery/runs/extend-room/stages/tier.done.yaml', 'stage: tier\n');
  w(root, '.distillery/archive/runs/reopened-room/20261118T000000Z/stages/deliver.done.yaml', 'stage: deliver\n');
  const ok = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.deepEqual(log(root).filter((l) => l.startsWith('uc ')), ['uc book-room', 'uc cancel-room', 'uc foundation-sample']);
  // 取り込み済みの機能のシナリオを消す (見本と、ほかの機能は残る)
  fs.rmSync(path.join(root, 'features/rooms/book-room.feature'));
  const bad = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /FAIL \[test\] scenarios delivered — 取り込み済みの機能のシナリオが無い: book-room \(完了の記録 [^\n]*features\/<業務>\/<slug>\.feature/);
  // タグだけを消しても同じ
  w(root, 'features/rooms/book-room.feature', 'Feature: 予約する\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 1);
  // hook と、ほかの観点だけの --only は対象外
  assert.equal(check(root, ['--mode', 'ci', '--only', 'build']).status, 0);
  // タグを戻せば通る
  w(root, 'features/rooms/book-room.feature', '@uc:book-room\nFeature: 予約する\n  Scenario: 部屋を予約する\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 0);
});

// ---- 実地確認 T4: 一括チェックの穴 2 つ ----

test('T4 hook: 整形や lint のコマンドを持たないティアのファイルは、リポ全体の整形と lint に渡す (持つティアのファイルは渡さない)', () => {
  const root = repo();
  // backend-api は整形と lint をリポ全体の道具に任せる。frontend は自分のコマンドを持つ
  reconfigure(root, (cfg) => {
    cfg.commands.format = 'echo FORMAT {files}';
    cfg.commands.quality = 'echo LINT {files}';
    delete cfg.tiers[0].commands.format_check;
    delete cfg.tiers[0].commands.lint;
  });
  w(root, 'apps/backend-api/src/a.ts', '// a\n');
  w(root, 'apps/frontend/src/b.ts', '// b\n');
  g(root, 'add', 'apps');
  const f = check(root, ['--mode', 'hook', '--only', 'format']).stdout;
  assert.match(f, /\[format\] repo: echo FORMAT 'apps\/backend-api\/src\/a\.ts'\n/);
  const l = check(root, ['--mode', 'hook', '--only', 'lint']).stdout;
  assert.match(l, /\[lint\] repo: echo LINT 'apps\/backend-api\/src\/a\.ts'\n/);
  // 自分のコマンドを持つティアのファイルだけなら、リポ全体のコマンドは飛ばす
  g(root, 'commit', '-q', '--no-verify', '-m', 'x');
  w(root, 'apps/frontend/src/b.ts', '// b2\n');
  g(root, 'add', 'apps');
  assert.match(check(root, ['--mode', 'hook', '--only', 'lint']).stdout, /\[lint\] repo: skip \(リポ全体のファイルの変更なし\)/);
});

test('取り込み済みの機能にはデータ行のあるアウトラインか通常のシナリオが必要', (t) => {
  const root = repo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  w(root, '.distillery/runs/book-room/stages/deliver.done.yaml', 'stage: deliver\n');
  w(root, 'docs/requirements/use-cases.yaml', 'use_cases:\n  - slug: book-room\n    acceptance_ids: []\n    no_acceptance_reason: 予約枠の初期化だけ\n');
  const header = '@uc:book-room\nFeature: 予約\n';
  const outline = `${header}  Scenario Outline: 予約する\n    Given 利用者 <name>\n      | step の表 |\n      | データ |\n    Examples:\n      | name |\n`;
  const cases = [header, outline, `${outline}      | 甲 |\n`,
    `${outline}    Examples:\n      | name |\n`];
  const statuses = cases.map(feature => {
    w(root, 'features/rooms/book-room.feature', feature);
    return check(root, ['--mode', 'ci', '--only', 'test']).status;
  });
  assert.deepEqual(statuses, [1, 1, 0, 1]);
});

test('取り込み済みの機能の実行レポートを読み、0 本・欠落は落とす', (t) => {
  const root = repo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  w(root, '.distillery/runs/book-room/stages/deliver.done.yaml', 'stage: deliver\n');
  w(root, 'report.cjs', "const fs = require('node:fs'); if (fs.existsSync('scenario.json')) process.stdout.write(fs.readFileSync('scenario.json'));\n");
  reconfigure(root, (cfg) => { cfg.commands.uc_bdd = 'node report.cjs {slug} > {report}'; });
  const run = () => check(root, ['--mode', 'ci', '--only', 'test']);
  const reportWith = (status) => JSON.stringify([{ elements: [{ type: 'scenario', name: '予約する', steps: [{ result: { status } }] }] }]);
  w(root, 'scenario.json', reportWith('passed'));
  assert.equal(run().status, 0);
  w(root, 'scenario.json', reportWith('skipped'));
  const skipped = run();
  assert.equal(skipped.status, 1);
  assert.match(skipped.stdout, /通った機能のシナリオが 0 本/);
  w(root, 'scenario.json', '[]');
  const empty = run();
  assert.equal(empty.status, 1, empty.stdout);
  assert.match(empty.stdout, /タグに当たる機能のシナリオが 0 本/);
  fs.unlinkSync(path.join(root, 'scenario.json'));
  const missing = run();
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stdout, /レポートが書かれていないか読めない/);
  reconfigure(root, (cfg) => { cfg.reports = { uc_bdd: 'tap' }; });
  w(root, 'scenario.json', 'TAP version 13\nok 1 - 予約する # SKIP\n1..1\n');
  assert.equal(run().status, 1);
  w(root, 'scenario.json', 'TAP version 13\nok 1 - 予約する\n1..1\n');
  assert.equal(run().status, 0);
});

test('T4 ci のシナリオ: 取り込み済みの機能の受入のシナリオが消えたら落とす (機能のシナリオのタグが残っていても通さない)。受入のコマンドが機能で絞らない構成では見ない', () => {
  const root = repo();
  const accCmd = `node -e "require('fs').appendFileSync('check.log','acc '+process.argv[1]+'\\n')" {slug}`;
  reconfigure(root, (cfg) => { cfg.commands.acceptance_api = accCmd; });
  w(root, '.distillery/runs/book-room/stages/deliver.done.yaml', 'stage: deliver\n');
  const acceptance = 'features/acceptance/book-room.feature';
  const header = '@uc:book-room @acceptance\nFeature: 予約の受入\n';
  const outline = `${header}  Scenario Outline: 予約する\n    Given <room>\n    Examples:\n      | room |\n`;
  for (const contents of [header, outline]) {
    w(root, acceptance, contents);
    const result = check(root, ['--mode', 'ci', '--only', 'test']);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /FAIL \[test\] acceptance delivered/);
  }
  w(root, acceptance, `${outline}      | 甲   |\n`);
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 0);
  // 設定の置き場の下でも、リポ内の共通ディレクトリへのリンクをたどる。
  const source = path.join(root, acceptance);
  const shared = path.join(root, 'shared-acceptance');
  const link = path.join(root, 'features/acceptance/shared');
  fs.mkdirSync(shared);
  fs.renameSync(source, path.join(shared, 'book-room.feature'));
  fs.symlinkSync('../../shared-acceptance', link);
  const linked = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(linked.status, 0, linked.stdout + linked.stderr);
  fs.symlinkSync('.', path.join(shared, 'loop'));
  const circular = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(circular.status, 1, circular.stdout + circular.stderr);
  assert.match(circular.stderr, /循環.*features\/acceptance\/shared\/loop/);
  fs.unlinkSync(path.join(shared, 'loop'));
  fs.unlinkSync(link);
  fs.renameSync(path.join(shared, 'book-room.feature'), source);
  // 受入のシナリオを消す (機能のシナリオ features/rooms/book-room.feature は残る)
  fs.rmSync(path.join(root, 'features/acceptance/book-room.feature'));
  const bad = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /FAIL \[test\] acceptance delivered — 取り込み済みの機能の受入のシナリオが無い: book-room /);
  // 実地確認 T5: 受入のシナリオを機能のシナリオのファイルに置く構成 (タグ @acceptance) は、受入があると数える
  const ucFeature = path.join(root, 'features/rooms/book-room.feature');
  const before = fs.readFileSync(ucFeature, 'utf8');
  fs.writeFileSync(ucFeature, `${before}\n  @acceptance @acceptance:SPEC-001-01-1\n  Scenario: 受入\n    Given x\n`);
  const inUc = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.equal(inUc.status, 0, inUc.stdout + inUc.stderr);
  assert.doesNotMatch(inUc.stdout, /acceptance delivered/, inUc.stdout);
  // 同じファイルの別の機能のシナリオに @acceptance があっても、この機能の受入には数えない (シナリオごとに見る)
  fs.writeFileSync(ucFeature, 'Feature: 共有\n\n  @uc:book-room\n  Scenario: 予約\n    Given x\n\n  @uc:other-uc @acceptance\n  Scenario: ほかの機能の受入\n    Given x\n');
  w(root, '.distillery/runs/other-uc/stages/deliver.done.yaml', 'stage: deliver\n');
  const mixed = check(root, ['--mode', 'ci', '--only', 'test']);
  assert.match(mixed.stdout, /acceptance delivered — 取り込み済みの機能の受入のシナリオが無い: book-room \(/, mixed.stdout);
  fs.rmSync(path.join(root, '.distillery/runs/other-uc'), { recursive: true });
  // Feature のタグと見出しだけが残ったファイル・タグの行のコメントの中の @acceptance は、受入に数えない。続けて書いたタグは分けて読む
  fs.writeFileSync(ucFeature, '@uc:book-room @acceptance\nFeature: 予約\n');
  assert.match(check(root, ['--mode', 'ci', '--only', 'test']).stdout, /scenarios delivered — 取り込み済みの機能のシナリオが無い: book-room /);
  // Feature に付けた @acceptance は、タグの無いシナリオが継ぐ (日本語の見出しでも)
  fs.writeFileSync(ucFeature, '@uc:book-room @acceptance\nFeature: 予約\n\n  Scenario: 受入\n    Given x\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 0);
  fs.writeFileSync(ucFeature, `${before}\n  Scenario Outline: 受入のタグがない\n    Given <x>\n    Examples:\n      | x |\n      | 1 |\n`);
  assert.match(check(root, ['--mode', 'ci', '--only', 'test']).stdout, /FAIL \[test\] acceptance delivered/);
  fs.writeFileSync(ucFeature, `${before}\n  @acceptance\n  Scenario Outline: 例のデータがない\n    Given <x>\n    Examples:\n      | x |\n`);
  assert.match(check(root, ['--mode', 'ci', '--only', 'test']).stdout, /FAIL \[test\] acceptance delivered/);
  fs.writeFileSync(ucFeature, '# language: ja\n@uc:book-room\n機能: 予約\n\n  @acceptance\n  テンプレ: 受入\n    前提 <x>\n    例:\n      | x |\n      | 甲 |\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 0);
  fs.writeFileSync(ucFeature, '@uc:book-room # 受入は @acceptance の専用のファイルに置く\nFeature: 予約\n\n  Scenario: 予約\n    Given x\n');
  assert.match(check(root, ['--mode', 'ci', '--only', 'test']).stdout, /acceptance delivered — 取り込み済みの機能の受入のシナリオが無い: book-room /);
  fs.writeFileSync(ucFeature, '@uc:book-room\nFeature: 予約\n\n  @acceptance@acceptance:SPEC-001-1\n  Scenario: 受入\n    Given x\n');
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 0);
  fs.writeFileSync(ucFeature, before);
  // 機能で絞らない受入のコマンドでは見ない
  reconfigure(root, (cfg) => { cfg.commands.acceptance_api = 'node -e "process.exit(0)"'; });
  assert.equal(check(root, ['--mode', 'ci', '--only', 'test']).status, 0);
});

// ---- 実地確認 T1 問題 4: 入っているプラグインの版が lock と違えば使わない ----

/** 入っているプラグインの代役: skills の下に、鮮度の検査が呼ぶスクリプトの代わり (呼ばれたことを used-installed.log に残して通る) を置き、installed_plugins.json に載せる */
function fakeInstalled(root, gitCommitSha, { asArray = true } = {}) {
  const installPath = path.join(root, '.claude', 'plugins', 'cache', 'm', 'distillery2', '0.4.0');
  for (const rel of ['d2-foundation/scripts/genCheck.js', 'd2-common/scripts/genDocsReadme.js']) {
    w(installPath, `skills/${rel}`, `require('fs').appendFileSync(${JSON.stringify(path.join(root, 'used-installed.log'))}, ${JSON.stringify(rel)} + '\\n');\n`);
  }
  const entry = { scope: 'user', installPath, version: '0.4.0', gitCommitSha };
  w(root, '.claude/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'distillery2@suwa-sh-claude-plugins': asArray ? [entry] : entry } }));
  fs.appendFileSync(path.join(root, '.gitignore'), '.claude/\nused-installed.log\n');
  return installPath;
}
const LOCK_COMMIT = 'a'.repeat(40);
const OTHER_COMMIT = 'b'.repeat(40);
/** lock を、決まった commit と、取れない repo (通信しない) に書き換える */
const setLock = (root, commit = LOCK_COMMIT) => w(root, '.distillery/distillery2.lock.json', JSON.stringify({ repo: path.join(root, 'no-such-plugin-repo'), path: 'plugins/distillery2/skills', ...(commit ? { commit } : {}) }) + '\n');
const usedInstalled = (root) => fs.existsSync(path.join(root, 'used-installed.log'));

test('generate: 入っているプラグインの commit が lock と同じなら、それを使う (D2_SKILLS なし)', () => {
  for (const asArray of [true, false]) {
    const root = repo();
    setLock(root);
    fakeInstalled(root, LOCK_COMMIT, { asArray });
    const r = check(root, ['--mode', 'ci', '--only', 'generate']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(usedInstalled(root));
  }
});

test('generate (ci): 入っているプラグインの commit が lock と違えば使わず、lock の commit を取りに行く。取れなければ理由を付けて落とす', () => {
  const root = repo();
  setLock(root);
  fakeInstalled(root, OTHER_COMMIT);
  const r = check(root, ['--mode', 'ci', '--only', 'generate']);
  assert.equal(r.status, 1, r.stdout);
  assert.ok(!usedInstalled(root), '別の版の生成器で鮮度を比べない');
  assert.match(r.stdout, new RegExp(`プラグインの commit ${LOCK_COMMIT} を .* から取れない`));
});

test('generate (ci): lock の commit の写しが .distillery/logs/d2-plugin/<commit>/ にあれば、入っている別の版ではなく、それを使う', () => {
  const root = repo();
  setLock(root);
  fakeInstalled(root, OTHER_COMMIT);
  fs.mkdirSync(path.join(root, '.distillery/logs/d2-plugin', LOCK_COMMIT, 'plugins/distillery2'), { recursive: true });
  fs.symlinkSync(SKILLS, path.join(root, '.distillery/logs/d2-plugin', LOCK_COMMIT, 'plugins/distillery2/skills'));
  const r = check(root, ['--mode', 'ci', '--only', 'generate']);
  assert.ok(!usedInstalled(root));
  assert.match(r.stdout, /\[generate\] check-script: 'node' '[^']*\.distillery\/logs\/d2-plugin\/a{40}\/plugins\/distillery2\/skills\/d2-foundation\/scripts\/genCheck\.js'/);
  assert.doesNotMatch(r.stdout, /取れない/);
});

test('generate (hook): 入っているプラグインの版が lock と違えば「確かめられない」で通し、理由に版の違いを出す', () => {
  const root = repo();
  setLock(root);
  fakeInstalled(root, OTHER_COMMIT);
  w(root, 'docs/notes.md', '# notes 2\n');
  g(root, 'add', '-A');
  const r = check(root, ['--mode', 'hook', '--only', 'generate']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!usedInstalled(root));
  assert.match(r.stdout, new RegExp(`skip \\(distillery2 のスクリプトが見つからない。入っているプラグインの版 \\(${OTHER_COMMIT}\\) が、一括チェックを作ったときの版 .* と違う。同じ版の場所を D2_SKILLS で渡す\\)`));
});

test('generate: D2_SKILLS を明示したら、入っている版や lock より優先する。lock に commit が無ければ、入っているものを使う (比べられない)', () => {
  const root = repo();
  setLock(root);
  fakeInstalled(root, OTHER_COMMIT);
  spawnSync(process.execPath, [path.join(SKILLS, 'd2-common/scripts/genDocsReadme.js'), '--cwd', root], { encoding: 'utf8' });
  const explicit = check(root, ['--mode', 'ci', '--only', 'generate'], { D2_SKILLS: SKILLS });
  assert.equal(explicit.status, 0, explicit.stdout + explicit.stderr);
  assert.ok(!usedInstalled(root));
  setLock(root, null);
  const noCommit = check(root, ['--mode', 'ci', '--only', 'generate']);
  assert.equal(noCommit.status, 0, noCommit.stdout + noCommit.stderr);
  assert.ok(usedInstalled(root));
});
