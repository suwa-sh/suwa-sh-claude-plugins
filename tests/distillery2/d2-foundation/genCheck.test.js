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
  const r = GC.run({ cwd: root, config: '.distillery/config.yaml' });
  assert.equal(r.code, 0);
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--no-verify', '-m', 'base');
  return root;
}
const log = (root) => (fs.existsSync(path.join(root, 'check.log')) ? fs.readFileSync(path.join(root, 'check.log'), 'utf8').trim().split('\n') : []);
const check = (root, args, env = {}) => spawnSync(process.execPath, ['scripts/check.mjs', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_SKILLS: '/nonexistent', HOME: root, ...env } });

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

test('checks.js: 機械チェックの ADR の checks から、ティアの build・security とリポの format・lint・秘密情報のコマンドを作る。知らない道具は誤り', () => {
  const c = checks.tierCheckCommands(null, 'backend-api', 'backend-api');
  assert.equal(c.build, 'npm run build -w apps/backend-api');
  assert.match(c.security, /^\(r=0; npm audit -w apps\/backend-api --audit-level=high --omit=dev \|\| r=1; qlty check [^;]* apps\/backend-api \|\| r=1; exit \$r\)$/, '依存の検査が落ちても SAST を回す');
  assert.equal(checks.validateChecks({ tiers: { '*': { security: [] } } }).length, 1, 'security を空にしない');
  const custom = { tiers: { '*': { security: ['dependency-audit'] }, frontend: { build: { cmd: 'npm run build:web -w {dir}' } } } };
  assert.equal(checks.tierCheckCommands(custom, 'frontend', 'web').build, 'npm run build:web -w apps/web');
  assert.equal(checks.tierCheckCommands(custom, 'backend-api', 'api').security, 'npm audit -w apps/api --audit-level=high --omit=dev');
  assert.match(checks.repoCheckCommands(null).secrets, /--filter trufflehog$/);
  assert.deepEqual(checks.validateChecks({ tiers: { '*': { build: 'make' } } }).length, 1);
  assert.deepEqual(checks.validateChecks({ tiers: { ghost: {} } }, ['backend-api']).length, 1);
  assert.deepEqual(checks.validateChecks(checks.DEFAULTS), []);
  assert.equal(checks.validateChecks({ repo: { securty: [] }, tiers: { '*': { buid: 'tsc' } } }).length, 2, '観点名の書き間違いは誤り');
});

test('0.5.0 checks.js: ティアの言語の組から既定の道具を決める。フォルダは ADR の dir をそのまま使う', () => {
  const facade = { id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' };
  const c = checks.tierCheckCommands(null, facade);
  assert.equal(c.format_check, 'shfmt -d facade');
  assert.match(c.lint, /^find facade .* shellcheck -x$/);
  assert.equal(c.unit, 'bats -r --formatter tap facade/test >{report}');
  assert.equal(c.contract, 'node --test --test-reporter=tap facade/test/contract/*.test.mjs >{report}', 'bash の組の契約テストは node:test (コマンドの契約)');
  assert.match(c.security, /^qlty check .* facade$/, 'SAST はどの言語でも使える');
  assert.deepEqual(checks.tierCheckReports(null, facade), { unit: 'tap', contract: 'tap' });
  // TypeScript のティアは 0.4.0 までと同じコマンド
  const api = { id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'typescript' };
  assert.equal(checks.tierCheckCommands(null, api).unit, 'npm run test -w apps/backend-api -- --run --reporter=json --outputFile={report}');
  assert.match(checks.tierCheckCommands(null, api).contract, /^npm run test:contract -w apps\/backend-api /);
  // ティアごとの上書きと none
  const custom = { tiers: { facade: { build: 'none', test: { cmd: 'bats --formatter junit {dir}/test >{report}', report: 'junit-xml' }, contract: { cmd: 'node --test {dir}/test/contract', report: 'tap' } } } };
  const f = checks.tierCheckCommands(custom, facade);
  assert.equal(f.build, undefined);
  assert.equal(f.contract, 'node --test facade/test/contract');
  assert.deepEqual(checks.tierCheckReports(custom, facade), { unit: 'junit-xml', contract: 'tap' });
});

test('0.5.0 checks.js: 同梱の組が無い言語は、全部の観点を書かないと誤り (黙って TypeScript の道具に落とさない)', () => {
  const svc = { id: 'svc', dir: 'services/svc', kind: 'backend', lang: 'go' };
  assert.throws(() => checks.tierCheckCommands(null, svc), /同梱の組が無く、観点 format \/ lint \/ build \/ test \/ contract \/ security/);
  const partial = { tiers: { svc: { format: { cmd: 'gofmt -l {dir}' }, test: { cmd: 'go test ./{dir}/...' } } } };
  assert.match(checks.validateChecks(partial, [svc]).join('\n'), /観点 lint \/ build \/ contract \/ security が決まっていない/);
  const noCi = { tiers: { svc: { format: { cmd: 'gofmt -l {dir}' }, lint: { cmd: 'go vet ./{dir}/...' }, build: { cmd: 'go build ./{dir}/...' }, test: { cmd: 'go test -json ./{dir}/... >{report}', files: ['**/*_test.go'] }, contract: 'none', security: ['sast'] } } };
  // CI の準備の手順も、組が無い言語では書かないと誤り (準備が要らなければ空の並び)
  assert.match(checks.validateChecks(noCi, [svc]).join('\n'), /^checks\.ci\.setup: 言語 "go" \(ティア svc\) に同梱の組が無く、CI の準備の手順が決まっていない/);
  assert.deepEqual(checks.validateChecks({ ...noCi, ci: { setup: [] } }, [svc]), []);
  const full = { ...noCi, ci: { setup: [{ name: 'Go を入れる', uses: 'actions/setup-go@v5', with: { 'go-version': '1.23' } }] } };
  assert.deepEqual(checks.validateChecks(full, [svc]), []);
  assert.deepEqual(checks.collectCiSetup(full), full.ci.setup);
  assert.equal(checks.collectCiSetup(noCi), null);
  // 手順の形の誤り
  const bad = (setup) => checks.validateChecks({ ...noCi, ci: { setup } }, [svc]).join('\n');
  assert.match(bad([{ run: 'a', uses: 'b' }]), /checks\.ci\.setup\[0\]: run か uses のどちらか 1 つ/);
  assert.match(bad([{ name: 'x' }]), /run か uses のどちらか 1 つ/);
  assert.match(bad([{ run: 'a', shell: 'bash' }]), /使えるキーは name \/ run \/ uses \/ with \(shell\)/);
  assert.match(bad('apt-get install go'), /checks\.ci\.setup は並び/);
  assert.match(checks.validateChecks({ ci: { install: [] } }).join('\n'), /checks\.ci\.install: setup だけ/);
  assert.equal(checks.tierCheckCommands(full, svc).build, 'go build ./services/svc/...');
  assert.match(checks.validateChecks({ tiers: { svc: { ...full.tiers.svc, test: { cmd: 'go test', report: 'xunit', files: ['**/*_test.go'] } } } }, [svc]).join('\n'), /report は vitest-json/);
});

test('0.5.0 checks.js: 単体テストのファイルの glob は組の tier.unit_tests。組が無い言語は test の files に書かないと誤り', () => {
  const ts = { id: 'backend-api', dir: 'apps/backend-api', lang: 'typescript' };
  const facade = { id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' };
  const svc = { id: 'svc', dir: 'services/svc', kind: 'backend', lang: 'go' };
  assert.deepEqual(checks.tierUnitTests(null, ts), { globs: ['src/**/*.test.ts', 'src/**/*.test.tsx'], declared: false });
  assert.deepEqual(checks.tierUnitTests(null, facade), { globs: ['test/**/*.bats', 'test/**/*.bash'], declared: false });
  // 組がある言語でも、ADR の files が優先する
  assert.deepEqual(checks.tierUnitTests({ tiers: { facade: { test: { cmd: 'bats {dir}/spec', files: ['spec/**/*.bats'] } } } }, facade), { globs: ['spec/**/*.bats'], declared: true });
  // 単体テストを回さないティアには glob が無い
  assert.equal(checks.tierUnitTests({ tiers: { facade: { test: 'none' } } }, facade), null);
  const go = (test) => ({ tiers: { svc: { format: 'none', lint: 'none', build: 'none', test, contract: 'none', security: ['sast'] } }, ci: { setup: [] } });
  assert.match(checks.validateChecks(go({ cmd: 'go test ./{dir}/...' }), [svc]).join('\n'), /checks の tiers\.svc\.test: 言語 "go" に同梱の組が無く、単体テストのファイルの glob が決まっていない/);
  assert.deepEqual(checks.validateChecks(go({ cmd: 'go test ./{dir}/...', files: ['**/*_test.go'] }), [svc]), []);
  assert.deepEqual(checks.validateChecks(go('none'), [svc]), []);
  assert.deepEqual(checks.tierUnitTests(go({ cmd: 'go test ./{dir}/...', files: ['./**/*_test.go'] }), svc), { globs: ['**/*_test.go'], declared: true });
  // files の形の誤りと、書けない場所
  for (const files of ['**/*_test.go', [], ['/abs/*_test.go'], ['../x/*_test.go'], [1]]) {
    assert.match(checks.validateChecks(go({ cmd: 'go test', files }), [svc]).join('\n'), /files は、ティアのフォルダからの相対の glob の並び/, JSON.stringify(files));
  }
  assert.match(checks.validateChecks({ tiers: { facade: { lint: { cmd: 'shellcheck', files: ['**/*.sh'] } } } }, [facade]).join('\n'), /files \(単体テストのファイルの glob\) を書けるのは、ティアの test だけ/);
  assert.match(checks.validateChecks({ repo: { format: { cmd: 'x', files: ['a'] } } }, [facade]).join('\n'), /ティアの test だけ/);
});

test('0.5.0 checks.js: リポ全体のコマンド。依存の向きの検査・シナリオ・取り込む前のコマンドも ADR から決まる', () => {
  const ts = [{ id: 'backend-api', dir: 'apps/backend-api', lang: 'typescript' }];
  const r = checks.repoCheckCommands(null, ts);
  assert.equal(r.arch_test, 'npx depcruise --config .dependency-cruiser.cjs --output-type err apps packages');
  assert.equal(r.format, 'npx biome format .');
  assert.equal(r.uc_bdd, 'npx cucumber-js --tags "@uc:{slug}" --format json:{report}');
  assert.equal(r.pre_merge, undefined);
  const sh = [{ id: 'facade', dir: 'facade', lang: 'bash' }, { id: 'ops', dir: 'ops', lang: 'bash' }];
  const b = checks.repoCheckCommands(null, sh);
  assert.equal(b.arch_test, 'node scripts/arch-text-check.mjs', 'bash だけのリポは、既定で文字ベースの検査を回す');
  assert.equal(b.format, undefined);
  assert.match(b.quality, /^qlty check --all/);
  const custom = { repo: { uc_bdd: { cmd: 'npx cucumber-js --config cucumber.cjs features/uc --tags "@uc:{slug}" --format json:{report}', report: 'cucumber-json' }, pre_merge: { cmd: 'scripts/wait-ci.sh {sha}' } } };
  const cc = checks.repoCheckCommands(custom, sh);
  assert.match(cc.uc_bdd, /--config cucumber\.cjs features\/uc/);
  assert.equal(cc.pre_merge, 'scripts/wait-ci.sh {sha}');
  assert.deepEqual(checks.validateChecks({ repo: { arch: 'depcruise' } }, sh).length, 1, '知らない道具は誤り');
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
  assert.match(r2.stdout, /\[format\] repo: echo FORMAT --no-errors-on-unmatched --files-ignore-unknown=true [^\n]*'docs\/notes\.md'/);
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

