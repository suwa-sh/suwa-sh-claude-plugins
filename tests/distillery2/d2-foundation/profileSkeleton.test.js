'use strict';
// 骨格・CI・一括チェック・qlty・依存の導入を、言語ごとの組 (d2-common/profiles) に従って作る (0.5.0)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require('yaml');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const SCRIPTS = path.join(SKILLS, 'd2-foundation/scripts');
const GOLDEN = path.join(__dirname, 'fixtures/typescript-output.golden.json');
const genCi = require(path.join(SCRIPTS, 'genCi.js'));
const { buildPlan } = require(path.join(SCRIPTS, 'genCheck.js'));
const { loadProfiles } = require(path.join(SKILLS, 'd2-common/scripts/lib/profiles.js'));
const { parseYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml.js'));

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-prof-')));
function node(script, cwd, args = []) {
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), '--cwd', cwd, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function w(root, rel, text) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const json = (root, rel) => JSON.parse(read(root, rel));

/** リポの中身 ({dirs, files})。docs / contracts と、プラグインの commit の記録は除く */
function snapshot(root, skip = ['docs', 'contracts']) {
  const dirs = [], files = {};
  (function walk(rel) {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (!rel && skip.includes(e.name)) continue;
      if (r === '.distillery/distillery2.lock.json') continue;
      if (e.isDirectory()) { dirs.push(r); walk(r); } else files[r] = fs.readFileSync(path.join(root, r), 'utf8');
    }
  })('');
  return { dirs, files };
}

const { checksForTiers } = require('../checksFixture');

/**
 * ティア構成の ADR と機械チェックの ADR を置いたリポ。
 * 検査のコマンドは決定の記録に全部書く (言語ごとの既定は無い) ので、TypeScript と bash のティアの分はテストの入力 (checksFixture.js) で補い、
 * checks に渡した分で上書きする。checks に null を渡すと、機械チェックの ADR を置かない
 */
function repo(tiers, checks = {}) {
  const root = tmp();
  const line = (t) => `  - ${JSON.stringify(t)}`;
  w(root, 'docs/adr/0001-tiers.md', ['---', 'id: "0001"', 'title: ティア構成', 'status: accepted', 'scope: [system]', 'tiers:', ...tiers.map(line), `datastore_owner: ${tiers[0].id}`, '---', '', '# ティア構成', ''].join('\n'));
  if (checks) w(root, 'docs/adr/0002-checks.md', ['---', 'id: "0002"', 'title: 機械チェック', 'status: accepted', 'scope: [system]', `checks: ${JSON.stringify(checksForTiers(tiers, checks))}`, '---', '', '# 機械チェック', ''].join('\n'));
  return root;
}
/** 骨格 → 設定 → CI → 一括チェック → qlty (予備の検査器) の順に回す */
function generate(root) {
  const steps = [['genSkeleton.js', ['--adr', 'docs/adr']], ['genConfig.js', ['--adr', 'docs/adr']], ['genCi.js', []], ['genCheck.js', []], ['genQlty.js', ['--fallback']]];
  const out = {};
  for (const [script, args] of steps) out[script] = node(script, root, args);
  return out;
}
const pluginsOf = (toml) => [...toml.matchAll(/^\[\[plugin\]\]\nname = "([^"]+)"/gm)].map((m) => m[1]);
const BASH = (id, dir = id) => ({ id, dir, kind: 'cli', lang: 'bash' });
const GO_CHECKS = { format: { cmd: 'gofmt -l {dir}' }, lint: { cmd: 'go vet ./{dir}/...' }, build: { cmd: 'go build ./{dir}/...' }, test: { cmd: 'go test -json ./{dir}/... >{report}', report: 'junit-xml', files: ['**/*_test.go'] }, contract: 'none', security: ['sast'] };

test('TypeScript の出力は 0.4.0 と 1 バイトも変わらない (骨格・設定・CI・一括チェック・qlty の予備の検査器。作業の前の出力を控えた golden と比べる)', () => {
  const root = tmp();
  fs.cpSync(path.join(__dirname, 'fixtures/adr'), path.join(root, 'docs/adr'), { recursive: true });
  w(root, 'contracts/contracts.json', fs.readFileSync(path.join(__dirname, 'fixtures/contracts.json'), 'utf8'));
  for (const r of Object.values(generate(root))) assert.equal(r.code, 0, r.err);
  const actual = snapshot(root);
  // 0.5.0 で意図して変えた所: .gitignore の管理ブロックから、実行の記録 (traces/) の行を外し、最後に終わりの印の行を足した。
  // 検査のコマンドは fixture の ADR に明示で書いた (言語ごとの既定をやめた)。コマンドは同じで、設定には delivery・レポートの形・
  // テストのファイルの glob が必ず出る。一括チェックは、契約テストと移行ファイルを生成物として比べず、生成のコマンドとテスト用の DB を扱う
  // 意図して出力を変えたときだけ: D2_UPDATE_GOLDEN=1 で golden を書き直す
  if (process.env.D2_UPDATE_GOLDEN === '1') fs.writeFileSync(GOLDEN, JSON.stringify(actual, null, 2) + '\n');
  const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(actual.dirs, golden.dirs, '作られるフォルダ');
  assert.deepEqual(Object.keys(actual.files), Object.keys(golden.files), '作られるファイル');
  for (const [rel, text] of Object.entries(golden.files)) assert.equal(actual.files[rel], text, rel);
  // 2 回目は何も作らず、何も変えない
  const again = node('genSkeleton.js', root, ['--adr', 'docs/adr', '--migrate']);
  assert.match(again.out, /^genSkeleton: created 0, skipped 27\n {2}画面の土台: frontend\n/);
  assert.match(again.out, /migrate: 0 change\(s\)/);
  assert.deepEqual(snapshot(root), actual);
});

test('bash だけのリポ (ティアがリポの直下): ティアに src/ と test/ だけを作り、TypeScript の設定・workspaces・検査器を入れない', () => {
  const root = repo([BASH('facade'), BASH('ops')]);
  const r = generate(root);
  for (const [k, v] of Object.entries(r)) assert.equal(v.code, 0, `${k}: ${v.err}`);
  assert.equal(r['genSkeleton.js'].out, 'genSkeleton: created 11, skipped 0\n', '画面の土台の行は TypeScript の組だけが出す');
  const snap = snapshot(root);
  assert.deepEqual(snap.dirs, ['.distillery', '.githooks', '.github', '.github/workflows', '.qlty', 'facade', 'facade/src', 'facade/test', 'features', 'ops', 'ops/src', 'ops/test', 'scripts']);
  assert.deepEqual(Object.keys(snap.files), [
    '.distillery/config.yaml', '.githooks/commit-msg', '.github/workflows/ci.yml', '.gitignore', '.qlty/qlty.toml',
    'facade/src/.gitkeep', 'facade/test/.gitkeep', 'ops/src/.gitkeep', 'ops/test/.gitkeep', 'package.json', 'scripts/check.mjs',
  ], 'apps/・packages/・tsconfig.base.json・biome.json・ティアの package.json は無い');
  // ルートの package.json はシナリオの道具と一括チェックのスクリプトだけ
  assert.deepEqual(json(root, 'package.json'), {
    name: 'workspace-root', private: true, version: '0.0.0',
    scripts: { bdd: 'cucumber-js', check: 'node scripts/check.mjs --mode ci', prepare: 'git config core.hooksPath .githooks || true' },
    devDependencies: { '@cucumber/cucumber': '^13.2.1' },
  });
  assert.ok(!read(root, '.gitignore').includes('dist/'), 'dist/ は TypeScript の組が足す行');
  assert.match(read(root, '.gitignore'), /^node_modules\/\n\*\.log\n\n# distillery2 実行状態/);
  // 設定: フォルダは ADR の dir そのまま
  const config = parseYaml(read(root, '.distillery/config.yaml'));
  assert.deepEqual(config.tiers.map((t) => t.dir), ['facade', 'ops']);
  // CI: Node (一括チェックとシナリオ) の後に bash の道具。TypeScript の手順は増えない
  const ci = YAML.parse(read(root, '.github/workflows/ci.yml'));
  const steps = ci.jobs.check.steps;
  assert.deepEqual(steps.map((s) => s.uses || s.name || s.run), [
    'actions/checkout@v4', 'actions/setup-node@v4', 'npm ci', 'bash の道具を入れる (shellcheck / bats / shfmt)',
    'qltysh/qlty-action/install@08a0a862c159eae9b9003081da6663d96efef637', 'node scripts/check.mjs --mode ci',
  ]);
  assert.match(steps[3].run, /apt-get install -y -qq shellcheck bats\n/);
  assert.match(steps[3].run, /releases\/download\/v[\d.]+\/shfmt_v[\d.]+_linux_amd64/);
  // 一括チェック: 全ティアを回す条件に TypeScript の設定ファイルが無い。テストが 0 件のティアは回さない
  const plan = buildPlan(config);
  assert.deepEqual(plan.all_tiers_on, ['^\\.shellcheckrc$', '^\\.editorconfig$', '^package(-lock)?\\.json$', '^\\.distillery/config\\.yaml$']);
  assert.equal(plan.tiers[0].unit, "find facade -name '*.bats' | grep -q . || exit 0; bats -r --formatter tap facade/test", 'レポートへの書き出しは落とす');
  assert.equal(plan.tiers[0].contract, null);
  assert.equal(spawnSync('sh', ['-c', plan.tiers[0].unit], { cwd: root }).status, 0, 'テストのファイルが無いティアは bats を呼ばずに通る');
  assert.ok(read(root, 'scripts/check.mjs').includes('"^\\\\.shellcheckrc$"'));
  // qlty の予備の検査器: shellcheck と shfmt。biome と radarlint-js は入れず、版の固定もしない
  const toml = read(root, '.qlty/qlty.toml');
  assert.deepEqual(pluginsOf(toml), ['shellcheck', 'shfmt', 'actionlint', 'zizmor', 'trufflehog', 'osv-scanner']);
  assert.ok(!/biome/.test(toml), toml.split('\n').slice(0, 3).join('\n'));
  assert.match(r['genQlty.js'].out, /^genQlty: \.qlty\/qlty\.toml \(土台: fallback, --fallback\)\n/);
  // 2 回目は何も作らない (.gitkeep を置いたフォルダは空でない)
  assert.equal(node('genSkeleton.js', root, ['--adr', 'docs/adr', '--migrate']).out.split('\n')[0], 'genSkeleton: created 0, skipped 2');
  // 中身のあるフォルダには .gitkeep を置かない
  const root2 = repo([BASH('facade')]);
  w(root2, 'facade/src/main.sh', '#!/usr/bin/env bash\n');
  node('genSkeleton.js', root2, ['--adr', 'docs/adr']);
  assert.ok(!fs.existsSync(path.join(root2, 'facade/src/.gitkeep')));
  assert.ok(fs.existsSync(path.join(root2, 'facade/test/.gitkeep')));
});

test('TypeScript と bash が混ざるリポ: ティアごとに自分の組の骨格を作り、リポ直下は使っている組を合わせる', () => {
  const root = repo([
    { id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'typescript' },
    { id: 'gateway', dir: 'gateway', kind: 'backend', lang: 'ts' },
    BASH('ops', 'tools/ops'),
  ]);
  const r = generate(root);
  for (const [k, v] of Object.entries(r)) assert.equal(v.code, 0, `${k}: ${v.err}`);
  const snap = snapshot(root);
  const under = (dir) => Object.keys(snap.files).filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1));
  const tsFiles = ['package.json', 'src/index.ts', 'src/test-app.ts', 'tsconfig.json', 'vitest.config.ts', 'vitest.contract.config.ts'];
  assert.deepEqual(under('apps/backend-api'), tsFiles);
  assert.deepEqual(under('gateway'), tsFiles, 'apps/ の外の TypeScript のティアも同じ骨格 (apps/ を付け足さない)');
  assert.deepEqual(under('tools/ops'), ['src/.gitkeep', 'test/.gitkeep'], 'bash のティアに package.json や tsconfig を作らない');
  assert.ok(!fs.existsSync(path.join(root, 'apps/gateway')) && !fs.existsSync(path.join(root, 'apps/ops')));
  // ティアの tsconfig は、フォルダの深さに合わせてルートの設定を継承する
  assert.equal(json(root, 'apps/backend-api/tsconfig.json').extends, '../../tsconfig.base.json');
  assert.equal(json(root, 'gateway/tsconfig.json').extends, '../tsconfig.base.json');
  assert.equal(json(root, 'gateway/package.json').name, '@app/gateway');
  // リポ直下: TypeScript のティアがあるので workspaces・tsconfig.base.json・biome.json を作る。スクリプトは TypeScript のティアの分だけ
  const pkg = json(root, 'package.json');
  assert.deepEqual(pkg.workspaces, ['apps/*', 'packages/*', 'gateway'], 'apps/ の直下でないティアは workspaces に足す');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts['test:backend-api'], 'npm run test -w apps/backend-api');
  assert.equal(pkg.scripts['test:gateway'], 'npm run test -w gateway');
  assert.ok(!Object.keys(pkg.scripts).some((k) => /ops/.test(k)), 'bash のティアに npm のスクリプトは無い');
  assert.ok(pkg.devDependencies.typescript && pkg.devDependencies['@cucumber/cucumber']);
  for (const f of ['tsconfig.base.json', 'biome.json']) assert.ok(snap.files[f], f);
  assert.ok(read(root, '.gitignore').startsWith('node_modules/\ndist/\n*.log\n'));
  // CI・一括チェック・qlty は 2 つの組を合わせる
  const steps = YAML.parse(read(root, '.github/workflows/ci.yml')).jobs.check.steps;
  assert.equal(steps.filter((s) => /bash の道具/.test(s.name || '')).length, 1);
  const plan = buildPlan(parseYaml(read(root, '.distillery/config.yaml')));
  assert.deepEqual(plan.all_tiers_on, ['^packages/', '^package(-lock)?\\.json$', '^tsconfig\\.base\\.json$', '^biome\\.json$', '^\\.shellcheckrc$', '^\\.editorconfig$', '^\\.distillery/config\\.yaml$']);
  const unitOf = (id) => plan.tiers.find((t) => t.id === id).unit;
  assert.equal(unitOf('gateway'), 'npm run test -w gateway -- --run --passWithNoTests');
  assert.match(unitOf('ops'), /^find tools\/ops -name '\*\.bats' \| grep -q \. \|\| exit 0; bats /);
  const toml = read(root, '.qlty/qlty.toml');
  assert.deepEqual(pluginsOf(toml), ['biome', 'radarlint-js', 'shellcheck', 'shfmt', 'actionlint', 'zizmor', 'trufflehog', 'osv-scanner']);
  assert.match(toml, /name = "biome"\nversion = "\d+\.\d+\.\d+"/);
  // 依存の導入は npm を使う組のティアだけ。bash のティアは飛ばす
  const dry = node('installTierPackages.js', root, ['--adr', 'docs/adr', '--dry-run']);
  assert.deepEqual(JSON.parse(dry.out).skipped, ['backend-api', 'gateway']);
});

test('組が無い言語のティア: フォルダだけ作る。CI の準備は機械チェックの ADR の checks.ci.setup から取り、無ければ誤りで止める', () => {
  const tiers = [{ id: 'svc', dir: 'services/svc', kind: 'backend', lang: 'go' }, BASH('ops')];
  const setup = [
    { name: 'Go を入れる', uses: 'actions/setup-go@v5', with: { 'go-version': '1.23', cache: false } },
    { run: 'sudo apt-get install -y -qq postgresql\necho "/usr/lib/postgresql/16/bin" >> "$GITHUB_PATH"' },
  ];
  const root = repo(tiers, { tiers: { svc: GO_CHECKS }, ci: { setup } });
  const r = generate(root);
  for (const [k, v] of Object.entries(r)) assert.equal(v.code, 0, `${k}: ${v.err}`);
  const snap = snapshot(root);
  assert.ok(snap.dirs.includes('services/svc'));
  assert.deepEqual(Object.keys(snap.files).filter((f) => f.startsWith('services/')), [], '組が無い言語のティアはフォルダだけ');
  assert.ok(!snap.files['tsconfig.base.json'] && !snap.files['biome.json'] && !snap.dirs.includes('packages'), 'TypeScript の骨格に落とさない');
  assert.equal(json(root, 'package.json').workspaces, undefined);
  // 設定に写した手順を、組の手順の後に並べる
  const config = parseYaml(read(root, '.distillery/config.yaml'));
  assert.deepEqual(config.ci, { setup });
  const steps = YAML.parse(read(root, '.github/workflows/ci.yml')).jobs.check.steps;
  assert.deepEqual(steps.slice(3, 6), [
    { name: 'bash の道具を入れる (shellcheck / bats / shfmt)', run: loadProfiles().bash.ci.setup[0].run + '\n' },
    { name: 'Go を入れる', uses: 'actions/setup-go@v5', with: { 'go-version': '1.23', cache: false } },
    { run: setup[1].run + '\n' },
  ]);
  assert.ok(!/TODO|FIXME|人が埋める/.test(read(root, '.github/workflows/ci.yml')));
  // 組が無い言語のコマンドには、テスト 0 件の引数を足さない
  assert.equal(buildPlan(config).tiers[0].unit, 'go test -json ./services/svc/...', 'CI では、レポートを書き出す部分 (>{report}) だけを落とす');
  assert.deepEqual(pluginsOf(read(root, '.qlty/qlty.toml')), ['shellcheck', 'shfmt', 'actionlint', 'zizmor', 'trufflehog', 'osv-scanner']);

  // checks.ci.setup が無い設定では CI を書かずに止める (空の並びなら準備なしで作る)
  const { ci: _ci, ...noCi } = config;
  assert.throws(() => genCi.render(noCi), (e) => e instanceof genCi.CiError && /言語 go \(ティア svc\) に同梱の組が無く、CI の準備の手順が決まっていない/.test(e.message));
  const root2 = tmp();
  w(root2, '.distillery/config.yaml', read(root, '.distillery/config.yaml').replace(/^ci:\n(?: {2}.*\n)+/m, ''));
  const failed = node('genCi.js', root2);
  assert.equal(failed.code, 1);
  assert.match(failed.err, /checks\.ci\.setup に書く/);
  assert.ok(!fs.existsSync(path.join(root2, '.github/workflows/ci.yml')));
  assert.equal(YAML.parse(genCi.render({ ...noCi, ci: { setup: [] } })).jobs.check.steps.filter((s) => s.uses === 'actions/setup-go@v5').length, 0);
  assert.throws(() => genCi.render({ ...noCi, ci: { setup: [{ run: 'a', uses: 'b' }] } }), /CI の準備の手順 2: run か uses のどちらか 1 つ/);
});

test('installTierPackages: npm を使わない組 (bash) と、組が無い言語のティアに packages があれば誤り', () => {
  const { plan } = require(path.join(SCRIPTS, 'installTierPackages.js'));
  const root = tmp();
  assert.deepEqual(plan(root, [BASH('ops'), { id: 'svc', dir: 'services/svc', lang: 'go' }]), [], '入れるものが無ければ飛ばす (package.json が無くてもよい)');
  assert.throws(() => plan(root, [{ ...BASH('ops'), packages: ['yaml'] }]), /ティア ops \(言語 bash\) の packages \/ dev_packages は入れられない \(npm を使う組のティアだけ。bash の組/);
  assert.throws(() => plan(root, [{ id: 'svc', dir: 'services/svc', lang: 'go', dev_packages: ['x'] }]), /ティア svc \(言語 go\).*組が無い言語/);
  const bad = repo([{ ...BASH('ops'), packages: ['yaml'] }]);
  const r = node('installTierPackages.js', bad, ['--adr', 'docs/adr', '--dry-run']);
  assert.equal(r.code, 1);
  assert.match(r.err, /ティア ops/);
});

test('組の定義: CI のコマンドの整え方 (レポートの引数を落とす・テスト 0 件を通す) は profile.json から引く', () => {
  const { typescript, bash } = loadProfiles();
  // 0.4.0 までの呼び方 (組を渡さない) は TypeScript の組
  assert.equal(genCi.passWithNoTests('npm run test -w apps/api'), 'npm run test -w apps/api -- --passWithNoTests');
  assert.equal(genCi.passWithNoTests('npm run test -w apps/api -- --run', typescript), 'npm run test -w apps/api -- --run --passWithNoTests');
  assert.equal(genCi.passWithNoTests('npx vitest run --passWithNoTests', typescript), 'npx vitest run --passWithNoTests', '既に付いていれば足さない');
  assert.equal(genCi.passWithNoTests('bats -r t/test', typescript), 'bats -r t/test', '当てはまる決まりが無ければそのまま');
  assert.equal(genCi.passWithNoTests('bats -r t/test', bash, 't'), "find t -name '*.bats' | grep -q . || exit 0; bats -r t/test");
  assert.equal(genCi.passWithNoTests('npx vitest run', null), 'npx vitest run', '組が無い言語には足さない');
  assert.equal(genCi.stripReport('npm run test -w a -- --run --reporter=json --outputFile={report}'), 'npm run test -w a -- --run');
  assert.equal(genCi.stripReport('bats -r --formatter tap a/test >{report}'), 'bats -r --formatter tap a/test');
  assert.equal(genCi.stripReport('go test -json ./... > {report}'), 'go test -json ./...');
  assert.equal(genCi.stripReport('npx cucumber-js --format json:{report}'), 'npx cucumber-js');
  // 組が指すひな形とモジュールは、組のフォルダの中に実在する
  for (const p of Object.values(loadProfiles())) {
    const sk = p.skeleton || {};
    const refs = [...((sk.tier || {}).files || []), ...((sk.repo || {}).files || [])].map((f) => f.template);
    if (sk.module) refs.push(sk.module);
    for (const rel of refs) assert.ok(fs.existsSync(path.join(SKILLS, 'd2-common/profiles', p.name, rel)), `${p.name}: ${rel}`);
    for (const st of (p.ci || {}).setup || []) assert.equal(genCi.setupStepError(st), null, `${p.name}: ci.setup`);
    for (const re of [...((p.ci || {}).strip_report || []), ...((p.check || {}).all_tiers_on || []), ...((p.ci || {}).no_tests_ok || []).map((x) => x.when)]) assert.doesNotThrow(() => new RegExp(re), `${p.name}: ${re}`);
  }
});

// ---- テストの方式 (testing: {steps, drivers, db}) に合わせた依存・CI の準備・生成物の除外 ----

/** テスト方針の ADR (testing と capabilities) を足す */
function withTesting(root, testing, capabilities = null) {
  w(root, 'docs/adr/0003-testing.md', ['---', 'id: "0003"', 'title: テスト方針', 'status: accepted', 'scope: [testing]', `testing: ${JSON.stringify(testing)}`, ...(capabilities ? [`capabilities: ${JSON.stringify(capabilities)}`] : []), '---', '', '# テスト方針', ''].join('\n'));
  return root;
}
const TS_ONLY_DEPS = ['tsx', 'typescript', '@types/node', '@electric-sql/pglite', 'supertest', '@types/supertest', 'vitest', '@biomejs/biome'];
const PG_STEP = 'テスト用の PostgreSQL を入れる (initdb / pg_ctl / psql)';

test('テストの方式と依存: JavaScript の step の構成 (bash だけのリポ) には tsx・pglite・supertest・typescript を入れず、cucumber-js だけを入れる', () => {
  // 既定 (ADR に testing が無い): bash だけのリポは JavaScript の step・コマンドのドライバ・一時の PostgreSQL
  const root = repo([BASH('facade'), BASH('ops')]);
  assert.equal(node('genSkeleton.js', root, ['--adr', 'docs/adr']).code, 0);
  assert.deepEqual(json(root, 'package.json').devDependencies, { '@cucumber/cucumber': '^13.2.1' });
  // ADR に書いても同じ
  const declared = withTesting(repo([BASH('facade')]), { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' });
  node('genSkeleton.js', declared, ['--adr', 'docs/adr']);
  const deps = json(declared, 'package.json').devDependencies;
  assert.ok(deps['@cucumber/cucumber']);
  for (const n of TS_ONLY_DEPS) assert.equal(deps[n], undefined, n);
  // bash のティアでも、step を TypeScript で書くと決めたら、ローダと型だけ入る (TypeScript の組の道具は入らない)
  const tsSteps = withTesting(repo([BASH('facade')]), { steps: 'typescript', drivers: ['command'], db: 'none' });
  node('genSkeleton.js', tsSteps, ['--adr', 'docs/adr']);
  assert.deepEqual(Object.keys(json(tsSteps, 'package.json').devDependencies), ['@cucumber/cucumber', 'tsx', 'typescript', '@types/node']);
});

test('テストの方式と依存: TypeScript のティアでも、http のドライバがあるときだけ supertest、db が pglite のときだけ pglite、step が typescript のときだけ tsx', () => {
  const { testingPackages } = require(path.join(SCRIPTS, 'genSkeleton.js'));
  assert.deepEqual(Object.keys(testingPackages({ steps: 'typescript', drivers: ['http', 'browser'], db: 'pglite' })), ['tsx', 'typescript', '@types/node', 'supertest', '@types/supertest', '@electric-sql/pglite']);
  assert.deepEqual(testingPackages({ steps: 'javascript', drivers: ['command'], db: 'postgres-temp' }), {});
  // コマンドだけの TypeScript のティア (backend が無い): supertest と pglite を入れない。tsx と TypeScript の組の道具は入る
  const cli = withTesting(repo([{ id: 'tool', dir: 'apps/tool', kind: 'cli', lang: 'typescript' }]), { steps: 'typescript', drivers: ['command'], db: 'none' });
  node('genSkeleton.js', cli, ['--adr', 'docs/adr']);
  const d = json(cli, 'package.json').devDependencies;
  for (const n of ['supertest', '@types/supertest', '@electric-sql/pglite']) assert.equal(d[n], undefined, n);
  for (const n of ['@cucumber/cucumber', 'tsx', 'typescript', 'vitest', '@biomejs/biome']) assert.ok(d[n], n);
  // 一時の PostgreSQL を使う TypeScript の backend: pglite を入れない。supertest は入る (http のドライバ。生成される契約テストも使う)
  const pg = withTesting(repo([{ id: 'api', dir: 'apps/api', kind: 'backend', lang: 'typescript' }]), { db: 'postgres-temp' });
  node('genSkeleton.js', pg, ['--adr', 'docs/adr']);
  const e = json(pg, 'package.json').devDependencies;
  assert.equal(e['@electric-sql/pglite'], undefined);
  assert.ok(e.supertest && e['@types/supertest'] && e.tsx);
  // JavaScript の step にした TypeScript のティア: tsx を入れない (typescript そのものは組の道具として残る)
  const js = withTesting(repo([{ id: 'tool', dir: 'apps/tool', kind: 'cli', lang: 'typescript' }]), { steps: 'javascript', drivers: ['command'], db: 'none' });
  node('genSkeleton.js', js, ['--adr', 'docs/adr']);
  assert.equal(json(js, 'package.json').devDependencies.tsx, undefined);
  assert.ok(json(js, 'package.json').devDependencies.typescript);
});

test('CI の準備: テスト用の DB が postgres-temp の構成では PostgreSQL を入れて bin を PATH に載せる。ほかの構成には出さない', () => {
  const root = withTesting(repo([BASH('facade')], { ci: { setup: [{ run: 'echo own' }] } }), { steps: 'javascript', drivers: ['command'], db: 'postgres-temp' });
  const r = generate(root);
  for (const [k, v] of Object.entries(r)) assert.equal(v.code, 0, `${k}: ${v.err}`);
  const config = parseYaml(read(root, '.distillery/config.yaml'));
  assert.equal(config.testing.db, 'postgres-temp');
  const steps = YAML.parse(read(root, '.github/workflows/ci.yml')).jobs.check.steps;
  // 並び: Node → 言語の組 → テストの方式 → 機械チェックの ADR
  assert.deepEqual(steps.slice(1, 6).map((s) => s.uses || s.name || s.run), ['actions/setup-node@v4', 'npm ci', 'bash の道具を入れる (shellcheck / bats / shfmt)', PG_STEP, 'echo own\n']);
  const pg = steps.find((s) => s.name === PG_STEP);
  assert.match(pg.run, /apt-get install -y -qq postgresql\n/);
  assert.match(pg.run, /echo "\/usr\/lib\/postgresql\/\$\(ls \/usr\/lib\/postgresql \| sort -V \| tail -1\)\/bin" >> "\$GITHUB_PATH"/);
  // 表から引く (種類を足すときは表に 1 行)
  assert.deepEqual(genCi.testingSetup({ steps: 'javascript', drivers: ['command'], db: 'postgres-temp' }), genCi.TESTING_SETUP.db['postgres-temp']);
  assert.deepEqual(genCi.testingSetup({ steps: 'typescript', drivers: ['http'], db: 'pglite' }), []);
  for (const st of Object.values(genCi.TESTING_SETUP).flatMap((m) => Object.values(m)).flat()) {
    assert.equal(genCi.setupStepError(st), null);
    if (/\b(curl|wget)\b/.test(st.run || '')) assert.match(st.run, /sha256sum -c/, 'ダウンロードする手順はハッシュを確かめる');
  }
  // DB を起こさない構成と、pglite の構成 (TypeScript の既定) には出ない
  const none = withTesting(repo([BASH('facade')]), { steps: 'javascript', drivers: ['command'], db: 'none' });
  generate(none);
  assert.ok(!read(none, '.github/workflows/ci.yml').includes('postgresql'));
  assert.ok(!JSON.parse(fs.readFileSync(GOLDEN, 'utf8')).files['.github/workflows/ci.yml'].includes('postgresql'));
  // TypeScript の backend でも、postgres-temp を選べば出る
  const ts = { tiers: [{ id: 'api', dir: 'apps/api', kind: 'backend', lang: 'typescript' }], testing: { steps: 'typescript', drivers: ['http'], db: 'postgres-temp' } };
  assert.ok(genCi.render(ts).includes(PG_STEP));
});

test('生成物の除外: 文字ベースの依存の検査器 (scripts/arch-text-check.mjs) を作る構成だけ、biome と qlty の対象から外す', () => {
  const tiers = [{ id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'typescript' }, BASH('ops', 'tools/ops')];
  const TEXT = 'scripts/arch-text-check.mjs';
  // 混ざるリポで、依存の向きの検査に 2 つの道具を選んだ
  const root = repo(tiers, { repo: { arch: ['dependency-cruiser', 'text'] } });
  const r = generate(root);
  for (const [k, v] of Object.entries(r)) assert.equal(v.code, 0, `${k}: ${v.err}`);
  assert.match(parseYaml(read(root, '.distillery/config.yaml')).commands.arch_test, /arch-text-check\.mjs/);
  const includes = json(root, 'biome.json').files.includes;
  assert.equal(includes.at(-1), `!${TEXT}`);
  assert.ok(includes.includes('!scripts/check.mjs'), '既存の生成物の除外はそのまま');
  const scoped = read(root, '.qlty/qlty.toml').split('\n[[exclude]]\n')[1];
  assert.ok(scoped.includes(`"${TEXT}"`), scoped);
  assert.ok(!read(root, '.qlty/qlty.toml').split('\n[[exclude]]\n')[0].includes(TEXT), 'exclude_patterns には書かない (秘密の検出は見る)');
  // 作り直しても増えない
  node('genQlty.js', root, ['--force', '--fallback']);
  assert.equal(read(root, '.qlty/qlty.toml').split(TEXT).length - 1, 1);

  // 混ざるリポは、既定でも検査器を作る (bash の組の既定)
  const mixed = repo(tiers);
  generate(mixed);
  assert.ok(json(mixed, 'biome.json').files.includes.includes('!' + TEXT));
  // 検査器を作らない構成 (TypeScript だけ = dependency-cruiser だけ) には足さない
  const plain = repo([tiers[0]]);
  generate(plain);
  assert.ok(!read(plain, 'biome.json').includes('arch-text-check'));
  assert.ok(!read(plain, '.qlty/qlty.toml').includes('arch-text-check'));
  // 後から検査器を選んだら、既にある biome.json に除外だけを足す (ほかは変えない)。2 回目は何もしない
  const before = json(plain, 'biome.json');
  w(plain, 'docs/adr/0002-checks.md', read(root, 'docs/adr/0002-checks.md'));
  const again = node('genSkeleton.js', plain, ['--adr', 'docs/adr']);
  assert.equal(again.code, 0, again.err);
  const after = json(plain, 'biome.json');
  assert.deepEqual(after.files.includes, [...before.files.includes, `!${TEXT}`]);
  assert.deepEqual({ ...after, files: null }, { ...before, files: null });
  const text = read(plain, 'biome.json');
  node('genSkeleton.js', plain, ['--adr', 'docs/adr']);
  assert.equal(read(plain, 'biome.json'), text);
  // bash だけのリポ (biome を使わない) は qlty の除外だけ
  const sh = repo([BASH('facade')], { repo: { arch: 'text' } });
  generate(sh);
  assert.ok(!fs.existsSync(path.join(sh, 'biome.json')));
  assert.ok(read(sh, '.qlty/qlty.toml').split('\n[[exclude]]\n')[1].includes(`"${TEXT}"`));
});
