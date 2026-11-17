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
