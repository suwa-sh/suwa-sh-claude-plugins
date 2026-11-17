'use strict';
// 0.5.0: 機械チェックの ADR の checks → コマンド (checks.js)。言語ごとの既定は無く、決定の記録に全部書く
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks'));
const { TS_TIER, BASH_TIER, PLAIN_REPO, checksOf, tsChecks, clone } = require('../checksFixture');

const api = { id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'typescript' };
const facade = { id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' };
const svc = { id: 'svc', dir: 'services/svc', kind: 'backend', lang: 'go' };
const GO = { format: { cmd: 'gofmt -l {dir}' }, lint: { cmd: 'go vet ./{dir}/...' }, build: { cmd: 'go build ./{dir}/...' }, test: { cmd: 'go test -json ./{dir}/... >{report}', report: 'junit-xml', files: ['**/*_test.go'] }, contract: 'none', security: ['sast'] };
const errs = (c, tiers, opts) => checks.validateChecks(c, tiers, opts).join('\n');

test('ティアのコマンド: 決定の記録に書いたコマンドの {dir} と {name} を置き換える。security は複数を全部回す。none の観点は出さない', () => {
  const c = checks.tierCheckCommands(tsChecks(), api);
  assert.equal(c.build, 'npm run build -w apps/backend-api');
  assert.equal(c.unit, 'npm run test -w apps/backend-api -- --run --reporter=json --outputFile={report}');
  assert.match(c.security, /^\(r=0; npm audit -w apps\/backend-api --audit-level=high --omit=dev \|\| r=1; qlty check [^;]* apps\/backend-api \|\| r=1; exit \$r\)$/, '依存の検査が落ちても SAST を回す');
  const f = checks.tierCheckCommands(checksOf({ tiers: { facade: { ...BASH_TIER, build: 'none', lint: { cmd: 'shellcheck {dir}/{name}.sh' } } } }), facade);
  assert.equal(f.build, undefined);
  assert.equal(f.lint, 'shellcheck facade/facade.sh');
  assert.match(f.security, /^qlty check .* facade$/, 'sast はどの言語でも名前で書ける');
  assert.deepEqual(checks.tierCheckReports(checksOf({ tiers: { facade: BASH_TIER } }), facade), { unit: 'tap', contract: 'tap' });
  // ティア id の欄は、"*" の欄を観点ごとに上書きする
  const over = tsChecks({ tiers: { frontend: { build: { cmd: 'npm run build:web -w {dir}' } } } });
  assert.equal(checks.tierCheckCommands(over, { id: 'frontend', dir: 'apps/web' }).build, 'npm run build:web -w apps/web');
  assert.equal(checks.tierCheckCommands(over, { id: 'frontend', dir: 'apps/web' }).lint, 'npm run lint -w apps/web');
});

test('言語ごとの既定は無い: どの言語のティアも、6 観点を書かないと誤り (TypeScript も同じ。黙って別の言語の道具に落とさない)', () => {
  for (const tier of [api, facade, svc]) {
    assert.throws(() => checks.tierCheckCommands(null, tier), /観点 format \/ lint \/ build \/ test \/ contract \/ security が決まっていない/, tier.lang);
    assert.throws(() => checks.tierCheckCommands({ tiers: {} }, tier), /が決まっていない/, tier.lang);
  }
  const partial = checksOf({ tiers: { svc: { format: GO.format, test: GO.test } } });
  assert.match(errs(partial, [svc]), /tiers\.svc: 観点 lint \/ build \/ contract \/ security が決まっていない/);
  // 道具の名前で書けるのは、どの言語でも使えるものだけ (言語の道具は {cmd} で書く)
  assert.match(errs(checksOf({ tiers: { 'backend-api': { ...TS_TIER, format: 'biome' } } }), [api]), /tiers\.backend-api\.format に知らない道具: "biome"/);
  assert.match(errs(checksOf({ tiers: { 'backend-api': { ...TS_TIER, security: ['dependency-audit'] } } }), [api]), /security に知らない道具: "dependency-audit"/);
  assert.deepEqual(checks.validateChecks(checksOf({ tiers: { svc: GO } }), [svc]), []);
  assert.deepEqual(checks.validateChecks(tsChecks(), [api]), []);
});

test('ティアの format / lint / security は none にできる (qlty をリポ全体で 1 回だけ回す形)。リポ全体の security は空にできない', () => {
  const tool = { id: 'tool', dir: 'tool', kind: 'cli', lang: 'bash' };
  const c = checksOf({ tiers: { tool: { ...BASH_TIER, format: 'none', lint: 'none', security: 'none' } } });
  assert.deepEqual(checks.validateChecks(c, [tool]), []);
  const cmds = checks.tierCheckCommands(c, tool);
  assert.equal(cmds.security, undefined);
  assert.equal(cmds.format_check, undefined);
  assert.equal(cmds.lint, undefined);
  assert.deepEqual(checks.validateChecks(checksOf({ tiers: { tool: { ...BASH_TIER, security: [] } } }), [tool]), [], '空の並びも none と同じ');
  for (const security of ['none', []]) {
    assert.match(errs(checksOf({ repo: { ...PLAIN_REPO, security }, tiers: { tool: BASH_TIER } }), [tool]), /checks\.repo\.security: 空にしない/);
  }
});

test('テストのコマンドは、レポートを {report} に書き、形 (report) を決める。無ければ誤り (条件 C2)', () => {
  const t = (test) => errs(checksOf({ tiers: { svc: { ...GO, test } } }), [svc]);
  assert.match(t({ cmd: 'go test ./{dir}/...', report: 'junit-xml', files: ['**/*_test.go'] }), /tiers\.svc\.test: コマンドに \{report\} が無い/);
  assert.match(t({ cmd: 'go test ./{dir}/... >{report}', files: ['**/*_test.go'] }), /tiers\.svc\.test: report \(レポートの形: vitest-json \/ cucumber-json \/ junit-xml \/ tap\) が無い/);
  assert.match(t({ cmd: 'go test >{report}', report: 'xunit', files: ['**/*_test.go'] }), /report は vitest-json/);
  const contract = (contract) => errs(checksOf({ tiers: { svc: { ...GO, contract } } }), [svc]);
  assert.match(contract({ cmd: 'go test ./{dir}/contract/...', report: 'tap', files: ['contract/**'] }), /tiers\.svc\.contract: コマンドに \{report\} が無い/);
  // シナリオと受入も同じ
  for (const aspect of ['uc_bdd', 'acceptance_api', 'acceptance_browser']) {
    const repo = { ...PLAIN_REPO, [aspect]: { cmd: 'npx cucumber-js --tags "@uc:{slug}"' } };
    assert.match(errs(checksOf({ repo, tiers: { svc: GO } }), [svc]), new RegExp(`repo\\.${aspect}: コマンドに \\{report\\} が無い`), aspect);
  }
  // ビルドや lint には要らない
  assert.deepEqual(checks.validateChecks(checksOf({ tiers: { svc: GO } }), [svc]), []);
});

test('単体テストと契約テストのファイルの glob (files) は必須 (条件 C7)。ティアのフォルダからの相対で、test と contract にだけ書ける', () => {
  assert.deepEqual(checks.tierUnitTests(tsChecks(), api), { globs: ['src/**/*.test.ts', 'src/**/*.test.tsx'] });
  assert.deepEqual(checks.tierContractTests(tsChecks(), api), { globs: ['test/contract/**'] });
  const go = (test) => checksOf({ tiers: { svc: { ...GO, test } } });
  assert.match(errs(go({ cmd: 'go test ./{dir}/... >{report}', report: 'tap' }), [svc]), /tiers\.svc\.test: files \(単体テストのファイルの glob。ティアのフォルダからの相対\) が無い/);
  assert.match(errs(checksOf({ tiers: { facade: { ...BASH_TIER, contract: { cmd: 'node --test >{report}', report: 'tap' } } } }), [facade]), /tiers\.facade\.contract: files \(契約テストのファイルの glob/);
  // 契約テストを回さないティアには、契約テストの glob が無い
  assert.equal(checks.tierContractTests(go(GO.test), svc), null);
  assert.deepEqual(checks.tierUnitTests(go({ cmd: 'go test >{report}', report: 'tap', files: ['./**/*_test.go'] }), svc), { globs: ['**/*_test.go'] });
  // files の形の誤りと、書けない場所
  for (const files of ['**/*_test.go', [], ['/abs/*_test.go'], ['../x/*_test.go'], [1]]) {
    assert.match(errs(go({ cmd: 'go test >{report}', report: 'tap', files }), [svc]), /tiers\.svc\.test\.files: ティアのフォルダからの相対の glob の並びで書く/, JSON.stringify(files));
  }
  assert.match(errs(checksOf({ tiers: { facade: { ...BASH_TIER, lint: { cmd: 'shellcheck', files: ['**/*.sh'] } } } }), [facade]), /files \(テストのファイルの glob\) を書けるのは、ティアの test と contract だけ/);
  assert.match(errs(checksOf({ repo: { ...PLAIN_REPO, format: { cmd: 'x', files: ['a'] } }, tiers: { facade: BASH_TIER } }), [facade]), /ティアの test と contract だけ/);
  assert.match(errs(checksOf({ tiers: { facade: { ...BASH_TIER, build: { cmd: 'x', fiels: ['a'] } } } }), [facade]), /使える欄は cmd \/ report \/ files \(fiels\)/);
});

test('ゲートが必ず回す検査は none にできない: ティアの単体テスト、機能のシナリオ、受入 (API)。ほかの観点は none にできる', () => {
  const tierNone = (aspect) => errs(checksOf({ tiers: { facade: { ...BASH_TIER, [aspect]: 'none' } } }), [facade]);
  assert.match(tierNone('test'), /tiers\.facade\.test: none にできない \(単体テストのゲートは、どのティアでも必ず回す。\{cmd: [^\n]*report[^\n]*files/);
  assert.match(errs(checksOf({ tiers: { '*': { ...BASH_TIER, test: 'none' } } }), [facade]), /tiers\.facade\.test: none にできない/, '"*" に書いても同じ');
  for (const aspect of ['format', 'lint', 'build', 'security', 'contract']) assert.equal(tierNone(aspect), '', `ティアの ${aspect} は none にできる`);
  const repoNone = (aspect) => errs(checksOf({ repo: { ...PLAIN_REPO, [aspect]: 'none' }, tiers: { '*': BASH_TIER } }), [facade]);
  assert.match(repoNone('uc_bdd'), /repo\.uc_bdd: none にできない \(機能のシナリオのゲートは必ず回す。\{cmd: [^\n]*\{slug\}[^\n]*\{report\}/);
  assert.match(repoNone('acceptance_api'), /repo\.acceptance_api: none にできない \(受入のゲートは必ず回す/);
  for (const aspect of ['generate', 'format', 'lint', 'arch', 'acceptance_browser']) assert.equal(repoNone(aspect), '', `リポ全体の ${aspect} は none にできる`);
  assert.match(repoNone('security'), /repo\.security: 空にしない/);
  // false も none と同じ扱い
  assert.match(errs(checksOf({ repo: { ...PLAIN_REPO, uc_bdd: false }, tiers: { '*': BASH_TIER } }), [facade]), /repo\.uc_bdd: none にできない/);
});

test('契約を提供するティア (ADR の provides) は、契約テストを none にできない (条件 C1)', () => {
  const provider = { ...facade, provides: ['cli', 'db'] };
  assert.match(errs(checksOf({ tiers: { facade: { ...BASH_TIER, contract: 'none' } } }), [provider]), /tiers\.facade\.contract: 契約 \(cli, db\) を提供するティアなのに none/);
  assert.deepEqual(checks.validateChecks(checksOf({ tiers: { facade: BASH_TIER } }), [provider]), []);
  assert.deepEqual(checks.validateChecks(checksOf({ tiers: { facade: { ...BASH_TIER, contract: 'none' } } }), [{ ...facade, provides: [] }]), []);
});

test('リポ全体のコマンド: generate / format / lint / security / uc_bdd / acceptance_api は必ず書く。arch と acceptance_browser は、書かなければ回さない', () => {
  const tiers = [facade, { id: 'ops', dir: 'tools/ops', lang: 'bash' }];
  const r = checks.repoCheckCommands(checksOf({ tiers: { '*': BASH_TIER } }), tiers);
  assert.deepEqual(Object.keys(r), ['quality', 'uc_bdd', 'acceptance_api', 'secrets'], 'generate と format は none、arch と acceptance_browser は書いていない');
  assert.match(r.quality, /^qlty check --all .* --no-formatters --fail-level medium$/);
  assert.match(r.secrets, /--filter trufflehog$/);
  assert.equal(r.uc_bdd, 'npx cucumber-js --tags "@uc:{slug}" --format json:{report}');
  assert.deepEqual(checks.repoCheckReports(checksOf({ tiers: { '*': BASH_TIER } }), tiers), { uc_bdd: 'cucumber-json', acceptance_api: 'cucumber-json' });
  for (const aspect of ['generate', 'format', 'lint', 'security', 'uc_bdd', 'acceptance_api']) {
    const repo = clone(PLAIN_REPO);
    delete repo[aspect];
    assert.match(errs(checksOf({ repo, tiers: { '*': BASH_TIER } }), tiers), new RegExp(`checks の repo: 観点 ${aspect} が決まっていない`), aspect);
  }
  // 生成のコマンドと、整形・lint を分けた qlty のコマンド
  const custom = checksOf({
    repo: {
      ...PLAIN_REPO,
      generate: { cmd: 'npm run codegen' },
      format: { cmd: 'qlty check --no-fix --no-progress --no-upgrade-check --filter shfmt --fail-level fmt {files}' },
      arch: ['dependency-cruiser', { cmd: 'bash scripts/arch-check.sh' }],
      uc_bdd: { cmd: 'npx cucumber-js --config cucumber.cjs features/uc --tags "@uc:{slug}" --format json:{report}', report: 'cucumber-json' },
    },
    tiers: { '*': BASH_TIER },
  });
  const cc = checks.repoCheckCommands(custom, tiers);
  assert.equal(cc.generate, 'npm run codegen');
  assert.match(cc.format, /--filter shfmt --fail-level fmt \{files\}$/, '{files} は、回す側 (ゲート・一括チェック) が置き換える');
  assert.equal(cc.arch_test, '(r=0; npx depcruise --config .dependency-cruiser.cjs --output-type err facade tools || r=1; bash scripts/arch-check.sh || r=1; exit $r)');
  assert.match(cc.uc_bdd, /--config cucumber\.cjs features\/uc/);
  // 機能のシナリオと受入のコマンドは、{slug} でその機能だけを選ぶ (ゲートと一括チェックが、同じコマンドに機能の slug を入れて回す)
  for (const aspect of ['uc_bdd', 'acceptance_api', 'acceptance_browser']) {
    const repo = { ...PLAIN_REPO, [aspect]: { cmd: 'pytest -m acceptance --junitxml={report}', report: 'junit-xml' } };
    assert.match(errs(checksOf({ repo, tiers: { '*': BASH_TIER } }), tiers), new RegExp(`checks の repo\\.${aspect}: コマンドに \\{slug\\} が無い`), aspect);
  }
  assert.equal(checks.repoCheckCommands(checksOf({ repo: { ...PLAIN_REPO, uc_bdd: { cmd: "pytest -m 'uc_{slug}' --junitxml={report}", report: 'junit-xml' } }, tiers: { '*': BASH_TIER } }), tiers).uc_bdd, "pytest -m 'uc_{slug}' --junitxml={report}");
  assert.deepEqual(checks.repoArchSelection(custom), ['dependency-cruiser', { cmd: 'bash scripts/arch-check.sh' }]);
  assert.deepEqual(checks.repoArchSelection(null), [], '書いていなければ、依存の向きは検査しない');
  assert.deepEqual(checks.repoArchSelection({ repo: { arch: 'none' } }), []);
  assert.match(errs(checksOf({ repo: { ...PLAIN_REPO, arch: 'depcruise' }, tiers: { '*': BASH_TIER } }), tiers), /repo\.arch に知らない道具/);
});

test('観点の名前の書き間違い・外した観点 (pre_merge)・知らない欄は誤り', () => {
  const base = () => checksOf({ tiers: { '*': BASH_TIER } });
  const c1 = base(); c1.repo.securty = ['secrets']; c1.tiers['*'].buid = { cmd: 'x' };
  const e1 = errs(c1, [facade]);
  assert.match(e1, /checks\.repo\.securty: 観点は generate \/ format \/ lint \/ security \/ arch \/ uc_bdd \/ acceptance_api \/ acceptance_browser/);
  assert.match(e1, /checks\.tiers\.\*\.buid: 観点は format \/ lint \/ build \/ test \/ contract \/ security/);
  const c2 = base(); c2.repo.pre_merge = { cmd: 'scripts/wait-ci.sh' };
  assert.match(errs(c2, [facade]), /checks\.repo\.pre_merge: 観点は .*\(pre_merge は 0\.5\.0 で外した。PR の CI が同じ役割を果たす\)/);
  const c3 = base(); c3.extra = {};
  assert.match(errs(c3, [facade]), /checks\.extra: repo \/ tiers \/ test_db \/ ci だけ/);
  const c4 = base(); c4.tiers.ghost = BASH_TIER;
  assert.match(errs(c4, [facade]), /checks\.tiers\.ghost: ティア構成の ADR に無いティア/);
  assert.match(errs(checksOf({ repo: { ...PLAIN_REPO }, tiers: { '*': BASH_TIER } }), [facade], { browser: true }), /checks\.repo\.acceptance_browser: capabilities\.browser が true なのに、ブラウザの受入のコマンドが無い/);
  assert.deepEqual(checks.validateChecks(checksOf({ repo: { ...PLAIN_REPO, acceptance_browser: 'cucumber-js' }, tiers: { '*': BASH_TIER } }), [facade], { browser: true }), []);
});

test('CI の準備 (checks.ci.setup) は必ず書く (条件 C10)。準備が要らなければ空の並び。手順の形も見る', () => {
  const base = checksOf({ tiers: { svc: GO } });
  const noCi = clone(base); delete noCi.ci;
  assert.match(errs(noCi, [svc]), /checks\.ci\.setup: CI の準備の手順 .* が決まっていない .*準備が要らなければ空の並び \[\]/);
  // TypeScript だけのリポでも同じ (言語ごとの既定は無い)
  const tsNoCi = tsChecks(); delete tsNoCi.ci;
  assert.match(errs(tsNoCi, [api]), /checks\.ci\.setup: CI の準備の手順/);
  const full = { ...base, ci: { setup: [{ name: 'Go を入れる', uses: 'actions/setup-go@v5', with: { 'go-version': '1.23' } }] } };
  assert.deepEqual(checks.validateChecks(full, [svc]), []);
  assert.deepEqual(checks.collectCiSetup(full), full.ci.setup);
  assert.deepEqual(checks.collectCiSetup(base), []);
  assert.equal(checks.collectCiSetup(noCi), null);
  const bad = (setup) => errs({ ...base, ci: { setup } }, [svc]);
  assert.match(bad([{ run: 'a', uses: 'b' }]), /checks\.ci\.setup\[0\]: run か uses のどちらか 1 つ/);
  assert.match(bad([{ name: 'x' }]), /run か uses のどちらか 1 つ/);
  assert.match(bad([{ run: 'a', shell: 'bash' }]), /使えるキーは name \/ run \/ uses \/ with \(shell\)/);
  assert.match(bad('apt-get install go'), /checks\.ci\.setup は並び/);
  assert.match(errs({ ...base, ci: { install: [] } }, [svc]), /checks\.ci\.install: setup だけ/);
});

test('テスト用の DB (checks.test_db) は必ず書く (条件 C8)。使わなければ none。用意・移行のコマンド、接続先の環境変数、移行ファイルの glob', () => {
  const db = {
    prepare: { cmd: 'bash scripts/db/test-db.sh prepare' }, migrate: { cmd: 'bash scripts/db/migrate.sh' }, stop: { cmd: 'bash scripts/db/test-db.sh stop' },
    env: { DATABASE_URL: 'postgresql://127.0.0.1:54329/stock_test' }, migrations: ['tool/migrations/**'],
  };
  const of = (test_db) => { const c = checksOf({ tiers: { '*': BASH_TIER } }); if (test_db === undefined) delete c.test_db; else c.test_db = test_db; return c; };
  assert.match(errs(of(undefined), [facade]), /checks の test_db: テスト用の DB が決まっていない .*DB を使わなければ none/);
  assert.deepEqual(checks.validateChecks(of('none'), [facade]), []);
  assert.equal(checks.testDbSpec(of('none')), null);
  assert.deepEqual(checks.validateChecks(of(db), [facade]), []);
  assert.deepEqual(checks.testDbSpec(of(db)), {
    prepare: 'bash scripts/db/test-db.sh prepare', migrate: 'bash scripts/db/migrate.sh', stop: 'bash scripts/db/test-db.sh stop',
    env: { DATABASE_URL: 'postgresql://127.0.0.1:54329/stock_test' }, migrations: ['tool/migrations/**'],
  });
  // 止めるコマンドは無くてよい
  const { stop: _stop, ...noStop } = db;
  assert.equal(checks.testDbSpec(of(noStop)).stop, null);
  assert.equal(checks.testDbSpec(of({ ...db, stop: 'none' })).stop, null);
  // 欠けと形の誤り
  const { prepare: _p, ...noPrepare } = db;
  assert.match(errs(of(noPrepare), [facade]), /test_db\.prepare: 空の DB を用意するコマンドが無い/);
  const { migrate: _m, ...noMigrate } = db;
  assert.match(errs(of(noMigrate), [facade]), /test_db\.migrate: 移行を流すコマンドが無い/);
  assert.match(errs(of({ ...db, prepare: 'bash prepare.sh' }), [facade]), /test_db\.prepare: \{cmd: "\.\.\."\} で書く/);
  const { env: _e, ...noEnv } = db;
  assert.match(errs(of(noEnv), [facade]), /test_db\.env: 接続先を渡す環境変数を/);
  assert.match(errs(of({ ...db, env: {} }), [facade]), /test_db\.env: 接続先を渡す環境変数を/);
  assert.match(errs(of({ ...db, env: { 'DATABASE-URL': 'x' } }), [facade]), /test_db\.env: 変数の名前が不正/);
  const { migrations: _g, ...noMigrations } = db;
  assert.match(errs(of(noMigrations), [facade]), /test_db\.migrations: 移行ファイルの glob が無い/);
  assert.match(errs(of({ ...db, migrations: ['/abs/**'] }), [facade]), /test_db\.migrations: リポのルートからの相対の glob の並びで書く/);
  assert.match(errs(of({ ...db, start: { cmd: 'x' } }), [facade]), /test_db: 使える欄は prepare \/ migrate \/ stop \/ env \/ migrations \(start\)/);
  assert.match(errs(of('postgres-temp'), [facade]), /test_db: \{prepare, migrate, stop, env, migrations\} か none/);
});
