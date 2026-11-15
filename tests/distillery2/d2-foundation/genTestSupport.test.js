'use strict';
// テストの土台の作り分け (0.5.0): step の言語・ドライバ・テスト用の DB を、テスト方針の ADR の testing とティアの構成から決める。
// - 0.4.0 までの構成 (TypeScript・HTTP・pglite) の出力は 1 バイトも変えない (fixtures の sha256 と比べる)
// - JavaScript + コマンドのドライバの土台は、cucumber-js があれば実際に回す (無ければ skip)
// - 一時の PostgreSQL は、initdb があれば実際に起こす (無ければ skip)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');

const REPO = path.resolve(__dirname, '../../..');
const SKILLS = path.join(REPO, 'plugins/distillery2/skills');
const GEN = path.join(SKILLS, 'd2-foundation/scripts/genTestSupport.js');
const GEN_CONFIG = path.join(SKILLS, 'd2-foundation/scripts/genConfig.js');
const TEMPLATES = path.join(SKILLS, 'd2-foundation/templates');
const { renderTemplate, holds } = require(GEN);

// TMPDIR が深い環境でも UNIX ソケットの長さに収まるよう、実パスにしておく
function tmp(prefix = 'd2-ts-') { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); }
function node(script, args, opts = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', ...opts });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')])).sort();
}
function write(root, rel, text, mode) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  if (mode) fs.chmodSync(p, mode);
}
const has = (tool) => { const r = spawnSync(tool, ['--version'], { encoding: 'utf8' }); return !r.error && r.status === 0; };

/** ADR を書く。tiers は [{id, dir, kind, lang}]、testing は front matter の testing の行 (字下げ済みの YAML) か null */
function writeAdrs(root, { tiers, owner, browser = false, testing = null }) {
  const tierLines = tiers.map((t) => `  - { id: ${t.id}, dir: ${t.dir}, kind: ${t.kind}, lang: ${t.lang}, provides: [], consumes: [] }`).join('\n');
  write(root, 'docs/adr/0001-tiers.md', `---\nid: "0001"\ntitle: ティア構成\nstatus: accepted\nscope: [system]\nnfr_refs: []\ntiers:\n${tierLines}\ndatastore_owner: ${owner}\nrules:\n  - scope: common\n    text: "ティアをまたぐ呼び出しは契約を通す。"\n---\n\n# ティア構成\n`);
  write(root, 'docs/adr/0003-testing.md', `---\nid: "0003"\ntitle: テスト方針\nstatus: accepted\nscope: [testing]\nnfr_refs: []\ncapabilities: { browser: ${browser} }\n${testing ? `testing:\n${testing}\n` : ''}rules:\n  - scope: testing\n    text: "機能のシナリオは features/ に書く。"\n---\n\n# テスト方針\n`);
}
const BASH_TIERS = [{ id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' }, { id: 'ops', dir: 'tools/ops', kind: 'cli', lang: 'sh' }];
const TS_TIERS = [{ id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'typescript' }];

/** 外付けの計装を持つ言語の組 (同梱の bash の組に trace の欄と trace/ のフォルダを足した写し) */
function profilesWithTrace() {
  const dir = tmp('d2-profiles-');
  const bash = JSON.parse(fs.readFileSync(path.join(SKILLS, 'd2-common/profiles/bash/profile.json'), 'utf8'));
  bash.trace = { mode: 'external', env: { BASH_ENV: '{profile_dir}/trace/d2-trace.bash' } };
  write(dir, 'bash/profile.json', JSON.stringify(bash));
  // 計装の代わり: 起動された bash が、渡された環境変数を記録の出力先に 1 行書く
  write(dir, 'bash/trace/d2-trace.bash', 'if [ -n "${D2_TRACE_FILE:-}" ]; then printf \'{"scenario":"%s","tiers":"%s","source":"%s"}\\n\' "$D2_TRACE_SCENARIO" "$D2_TRACE_TIERS" "$0" >>"$D2_TRACE_FILE"; fi\n');
  fs.cpSync(path.join(SKILLS, 'd2-common/profiles/typescript'), path.join(dir, 'typescript'), { recursive: true });
  return dir;
}

/** cucumber-js の入っている node_modules (D2_TEST_NODE_MODULES → このリポの node_modules)。無ければ null */
function cucumberModules() {
  for (const dir of [process.env.D2_TEST_NODE_MODULES, path.join(REPO, 'node_modules')]) {
    if (dir && fs.existsSync(path.join(dir, '@cucumber/cucumber/package.json'))) return fs.realpathSync(dir);
  }
  return null;
}
function runCucumber(root, modules, args = []) {
  fs.symlinkSync(modules, path.join(root, 'node_modules'), 'dir');
  const bin = path.join(modules, '@cucumber/cucumber/bin/cucumber.js');
  return spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, D2_TRACE_DIR: '' } });
}

// ---- 0.4.0 までの構成 ----

test('TypeScript・HTTP・pglite の構成の出力は 0.4.0 と 1 バイトも違わない (ADR が無いとき・TypeScript のティアだけのとき)', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/test-support-typescript.sha256.json'), 'utf8'));
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const bare = tmp();
  assert.equal(node(GEN, ['--cwd', bare]).code, 0);
  const withAdr = tmp();
  writeAdrs(withAdr, { tiers: TS_TIERS, owner: 'backend-api' });
  const r = node(GEN, ['--cwd', withAdr]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /steps=typescript drivers=http db=pglite/);
  for (const root of [bare, withAdr]) {
    const files = walk(root).filter((f) => !f.startsWith('docs/'));
    assert.deepEqual(files, Object.keys(golden.files).sort(), '置くファイルの一覧');
    for (const f of files) assert.equal(sha(path.join(root, f)), golden.files[f], `${f} の中身が変わった。意図した変更なら fixtures/test-support-typescript.sha256.json を直す`);
  }
});

test('TypeScript の構成で browser を足しても (capabilities.browser: true)、置くファイルは同じ', () => {
  const a = tmp(), b = tmp();
  writeAdrs(a, { tiers: TS_TIERS, owner: 'backend-api' });
  writeAdrs(b, { tiers: TS_TIERS, owner: 'backend-api', browser: true });
  node(GEN, ['--cwd', a]);
  assert.match(node(GEN, ['--cwd', b]).out, /drivers=http,browser/);
  const files = (root) => walk(root).filter((f) => !f.startsWith('docs/'));
  assert.deepEqual(files(b), files(a));
  for (const f of files(a)) assert.equal(fs.readFileSync(path.join(b, f), 'utf8'), fs.readFileSync(path.join(a, f), 'utf8'), f);
});

// ---- ひな形の条件 ----

test('ひな形の条件: @d2:if 〜 @d2:end は条件が合うときだけ残り、目印の行は出ない (入れ子・または・かつ・否定)', () => {
  const t = { steps: 'javascript', drivers: ['command'], db: 'none' };
  const src = ['a', '// @d2:if command', 'b', '  // @d2:if db:pglite', 'c', '  // @d2:end', '// @d2:end', '<!-- @d2:if http|steps:javascript&!db:pglite -->', 'd', '<!-- @d2:end -->', 'e', ''].join('\n');
  assert.equal(renderTemplate(src, t), 'a\nb\nd\ne\n');
  assert.equal(holds('http|browser', t), false);
  assert.equal(holds('command&db:none', t), true);
  assert.equal(holds('', t), true);
  assert.throws(() => holds('htpp', t), /知らないドライバ/);
  assert.throws(() => holds('db:mysql', t), /知らない項/);
  assert.throws(() => renderTemplate('// @d2:if command\nx', t), /閉じていない/);
  assert.throws(() => renderTemplate('// @d2:end', t), /対応する @d2:if の無い/);
});

test('どの組み合わせで作っても、目印が残らず、構文が壊れない (TypeScript は transpile、JavaScript は node --check)', () => {
  const combos = [
    ['typescript', ['http'], 'pglite'], ['typescript', ['http'], 'postgres-temp'], ['typescript', ['http'], 'none'],
    ['typescript', ['command'], 'none'], ['typescript', ['command'], 'postgres-temp'], ['typescript', ['http', 'command'], 'pglite'],
    ['typescript', ['http', 'command', 'browser'], 'postgres-temp'], ['typescript', ['browser'], 'none'],
    ['javascript', ['command'], 'none'], ['javascript', ['command'], 'postgres-temp'],
  ];
  for (const [steps, drivers, db] of combos) {
    const c = tmp();
    writeAdrs(c, { tiers: [...TS_TIERS, ...BASH_TIERS], owner: 'backend-api', browser: drivers.includes('browser'), testing: `  steps: ${steps}\n  drivers: [${drivers.join(', ')}]\n  db: ${db}` });
    const r = node(GEN, ['--cwd', c]);
    const label = `${steps} / ${drivers.join(',')} / ${db}`;
    assert.equal(r.code, 0, `${label}: ${r.out}`);
    const files = walk(c).filter((f) => !f.startsWith('docs/'));
    for (const f of files) {
      const text = fs.readFileSync(path.join(c, f), 'utf8');
      assert.doesNotMatch(text, /@d2:(if|end)/, `${label}: ${f} に目印が残っている`);
      if (/\.ts$/.test(f)) {
        const out = ts.transpileModule(text, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
        assert.deepEqual(out.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [], `${label}: ${f}`);
      }
      if (/\.(js|cjs)$/.test(f) && steps === 'javascript') {
        const chk = spawnSync(process.execPath, ['--check', path.join(c, f)], { encoding: 'utf8' });
        assert.equal(chk.status, 0, `${label}: ${f}: ${chk.stderr}`);
      }
    }
    // 設定にあるドライバと DB の部品だけを置く
    const hasFile = (f) => files.includes(f);
    assert.equal(hasFile('features/support/drivers/command.cjs'), drivers.includes('command'), label);
    assert.equal(hasFile('features/support/db/postgres-temp.cjs'), db === 'postgres-temp', label);
    assert.equal(hasFile('features/support/drivers/api.ts'), drivers.includes('http'), label);
    assert.equal(hasFile('cucumber.cjs'), steps === 'javascript', label);
    assert.equal(hasFile('cucumber.js'), steps === 'typescript', label);
    assert.equal(hasFile('tsx-register.js'), steps === 'typescript', label);
    assert.equal(hasFile('features/package.json'), steps === 'javascript', label);
    const world = fs.readFileSync(path.join(c, `features/support/world.${steps === 'typescript' ? 'ts' : 'js'}`), 'utf8');
    const hooks = fs.readFileSync(path.join(c, `features/support/hooks.${steps === 'typescript' ? 'ts' : 'js'}`), 'utf8');
    if (!drivers.includes('http')) {
      // HTTP のドライバが無い構成では、テスト用の composition root も supertest も読み込まない
      assert.doesNotMatch(world + hooks, /ApiDriver|drivers\/api|test-app|supertest/, label);
    }
    assert.equal(/PgHarness/.test(world + hooks), db === 'pglite', `${label}: pglite を読むのは db: pglite のときだけ`);
    assert.equal(/PostgresTemp|TempDatabase/.test(world + hooks), db === 'postgres-temp', label);
    assert.equal(/CommandDriver/.test(world), drivers.includes('command'), label);
  }
});

test('ひな形が無い組み合わせは誤りで止まる (知らない値・JavaScript の step と HTTP のドライバ)', () => {
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade', testing: '  steps: javascript\n  drivers: [http]\n  db: none' });
  const r = node(GEN, ['--cwd', c]);
  assert.equal(r.code, 1);
  assert.match(r.out, /http ドライバのひな形は steps: typescript にだけある/);
  assert.deepEqual(walk(c).filter((f) => !f.startsWith('docs/')), [], '何も置かない');
  const d = tmp();
  writeAdrs(d, { tiers: BASH_TIERS, owner: 'facade', testing: '  steps: ruby\n  db: mysql' });
  const r2 = node(GEN, ['--cwd', d]);
  assert.equal(r2.code, 1);
  assert.match(r2.out, /testing\.steps に知らない値: "ruby"/);
  assert.match(r2.out, /testing\.db に知らない値: "mysql"/);
});

// ---- 既定と、外付けの計装 ----

test('bash のティアだけの構成: 既定は JavaScript・コマンド・一時の PostgreSQL。TypeScript の部品 (tsx・pglite・test-app) を置かない', () => {
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade' });
  const r = node(GEN, ['--cwd', c]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /steps=javascript drivers=command db=postgres-temp/);
  assert.deepEqual(walk(c).filter((f) => !f.startsWith('docs/')), [
    'cucumber.cjs', 'features/package.json', 'features/support/db/postgres-temp.cjs', 'features/support/drivers/command.cjs',
    'features/support/hooks.js', 'features/support/lib/runtime.cjs', 'features/support/world.js', 'packages/test-support/README.md',
    // 外付けの計装 (bash の組の trace/) と、その環境変数の定義
    'packages/test-support/profiles/bash/trace/d2-trace.bash', 'packages/test-support/profiles/trace.json',
  ]);
  const all = walk(c).filter((f) => !f.startsWith('docs/')).map((f) => fs.readFileSync(path.join(c, f), 'utf8')).join('\n');
  assert.doesNotMatch(all, /tsx-register|tsx\/esm|@electric-sql\/pglite|@repo\/test-support|test-app|supertest/);
  // 既存のファイルは上書きしない
  fs.writeFileSync(path.join(c, 'cucumber.cjs'), 'CUSTOM');
  const again = node(GEN, ['--cwd', c]);
  assert.match(again.out, /created 0, skipped 10/);
  assert.equal(fs.readFileSync(path.join(c, 'cucumber.cjs'), 'utf8'), 'CUSTOM');
});

test('外付けの計装: 組の trace が external なら、組の trace/ を対象リポに写し、環境変数の定義を書く。欄が無い組では何もしない', () => {
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade', testing: '  db: none' });
  // 同梱の bash の組は trace が external なので、計装を写して定義を書く
  node(GEN, ['--cwd', c]);
  const bundled = JSON.parse(fs.readFileSync(path.join(SKILLS, 'd2-common/profiles/bash/profile.json'), 'utf8'));
  assert.equal(fs.existsSync(path.join(c, 'packages/test-support/profiles/trace.json')), Boolean(bundled.trace && bundled.trace.mode === 'external'));

  const d = tmp();
  writeAdrs(d, { tiers: BASH_TIERS, owner: 'facade', testing: '  db: none' });
  const profiles = profilesWithTrace();
  const r = node(GEN, ['--cwd', d, '--profiles', profiles]);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(d, 'packages/test-support/profiles/bash/trace/d2-trace.bash')));
  const manifest = JSON.parse(fs.readFileSync(path.join(d, 'packages/test-support/profiles/trace.json'), 'utf8'));
  assert.deepEqual(manifest, { bash: { aliases: ['sh', 'shell', 'shellscript'], dir: 'packages/test-support/profiles/bash', env: { BASH_ENV: '{profile_dir}/trace/d2-trace.bash' } } });
  assert.doesNotMatch(JSON.stringify(manifest), /plugins\/distillery2/, 'プラグインのパスを指さない');

  // 組に trace/ のフォルダがまだ無くても、定義だけ書く
  const e = tmp();
  writeAdrs(e, { tiers: BASH_TIERS, owner: 'facade', testing: '  db: none' });
  fs.rmSync(path.join(profiles, 'bash/trace'), { recursive: true });
  assert.equal(node(GEN, ['--cwd', e, '--profiles', profiles]).code, 0);
  assert.ok(fs.existsSync(path.join(e, 'packages/test-support/profiles/trace.json')));
  assert.ok(!fs.existsSync(path.join(e, 'packages/test-support/profiles/bash')));
});

// ---- 実行時の部品 ----

test('runtime.cjs: genConfig が書いた設定からティアのフォルダと DB の移行ファイルの置き場を引く', () => {
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'ops' });
  assert.equal(node(GEN_CONFIG, ['--cwd', c, '--adr', 'docs/adr', '--out', '.distillery/config.yaml']).code, 0);
  const runtime = require(path.join(TEMPLATES, 'features-support-shared/lib/runtime.cjs'));
  const cfg = runtime.readConfig(c);
  assert.deepEqual(cfg.tiers.map((t) => [t.id, t.dir, t.lang]), [['facade', 'facade', 'bash'], ['ops', 'tools/ops', 'sh']]);
  assert.equal(cfg.datastoreOwner, 'ops');
  assert.equal(runtime.migrationsDir(c), path.join(c, 'tools/ops/migrations'));
  assert.equal(runtime.tierDir('ops', { repoRoot: c }), path.join(c, 'tools/ops'));
  assert.throws(() => runtime.tierDir('nope', { repoRoot: c }), /ティア nope が \.distillery\/config\.yaml に無い/);
  assert.equal(runtime.tierOfPath(path.join(c, 'tools/ops/bin/x'), { repoRoot: c }).id, 'ops');
  assert.equal(runtime.tierOfPath(path.join(c, 'elsewhere/x'), { repoRoot: c }), null);
  // 設定が無いリポでは空
  assert.deepEqual(runtime.readConfig(tmp()), { tiers: [], datastoreOwner: null });
});

test('runtime.cjs: シナリオの名前のファイル名は TypeScript の計装 (tracer.ts) と同じ決まり', () => {
  const runtime = require(path.join(TEMPLATES, 'features-support-shared/lib/runtime.cjs'));
  const src = fs.readFileSync(path.join(TEMPLATES, 'test-support/src/tracer.ts'), 'utf8');
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'tracer.cjs'), ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
  const tracer = require(path.join(dir, 'tracer.cjs'));
  for (const id of ['register-loan#貸出を受け付ける', 'uc#a b/c', '#', 'x'.repeat(300)]) assert.equal(runtime.sanitizeScenarioId(id), tracer.sanitizeScenarioId(id), id);
});

test('pglite のハーネス: 移行ファイルの置き場は設定のティアのフォルダ (無ければ apps/<ティア>)', () => {
  const src = fs.readFileSync(path.join(TEMPLATES, 'test-support/src/pglite-harness.ts'), 'utf8');
  const dir = tmp();
  write(dir, 'node_modules/@electric-sql/pglite/index.js', 'exports.PGlite = class {};\n');
  fs.writeFileSync(path.join(dir, 'harness.cjs'), ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
  const h = require(path.join(dir, 'harness.cjs'));
  const repo = tmp();
  assert.equal(h.migrationsDirFor('backend-api', repo), path.join(repo, 'apps/backend-api/migrations'), '設定が無ければ 0.4.0 までと同じ');
  writeAdrs(repo, { tiers: [{ id: 'api', dir: 'services/api', kind: 'backend', lang: 'typescript' }, { id: 'web', dir: 'apps/web', kind: 'frontend', lang: 'typescript' }], owner: 'api' });
  node(GEN_CONFIG, ['--cwd', repo, '--adr', 'docs/adr', '--out', '.distillery/config.yaml']);
  assert.equal(h.tierDirOf('api', repo), 'services/api');
  assert.equal(h.migrationsDirFor('api', repo), path.join(repo, 'services/api/migrations'));
  assert.equal(h.migrationsDirFor(h.datastoreOwner(repo), repo), path.join(repo, 'services/api/migrations'));
  assert.equal(h.tierDirOf('unknown', repo), path.join('apps', 'unknown'));
});

test('コマンドのドライバ: 終了コードと出力を返し、標準入力・環境変数・作業フォルダを渡し、sandbox を消す (ESM からも読める)', async () => {
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade', testing: '  db: none' });
  node(GEN, ['--cwd', c, '--profiles', profilesWithTrace()]);
  node(GEN_CONFIG, ['--cwd', c, '--adr', 'docs/adr', '--out', '.distillery/config.yaml']);
  write(c, 'facade/bin/echo-all', '#!/usr/bin/env bash\necho "args:$*"\necho "stdin:$(cat)"\necho "pwd:$PWD"\necho "extra:${EXTRA:-}"\necho "oops" >&2\nexit 3\n', 0o755);
  const { CommandDriver } = require(path.join(c, 'features/support/drivers/command.cjs'));
  const driver = new CommandDriver({ repoRoot: c });
  const r = await driver.run(['bin/echo-all', 'a', 'b'], { tier: 'facade', stdin: 'hello', env: { EXTRA: 'x' } });
  assert.equal(r.exit, 3);
  assert.equal(r.stderr, 'oops\n');
  const sandbox = driver.sandbox;
  assert.equal(r.stdout, `args:a b\nstdin:hello\npwd:${fs.realpathSync(sandbox)}\nextra:x\n`);
  assert.equal(driver.last, r);
  assert.equal(driver.tierPath('ops', 'bin/x'), path.join(c, 'tools/ops/bin/x'));
  // ティアのフォルダに無い名前は PATH のコマンド
  assert.equal((await driver.run(['bash', '-c', 'echo ok'], { tier: 'facade' })).stdout, 'ok\n');
  await assert.rejects(driver.run(['no-such-command-d2']), /コマンドを起動できない: no-such-command-d2/);
  // シナリオの外では、記録用の環境変数を付けない
  assert.equal((await driver.run(['bash', '-c', 'echo "${D2_TRACE_FILE:-none}"'])).stdout, 'none\n');
  // 土台の環境に残った D2_TRACE_PARENT は渡さない (起動するコマンドの根の親になってしまう)。run の env で渡したときだけ付く
  process.env.D2_TRACE_PARENT = '42';
  try {
    assert.equal((await driver.run(['bash', '-c', 'echo "${D2_TRACE_PARENT:-none}"'])).stdout, 'none\n');
    assert.equal((await driver.run(['bash', '-c', 'echo "${D2_TRACE_PARENT:-none}"'], { env: { D2_TRACE_PARENT: '7' } })).stdout, '7\n');
  } finally {
    delete process.env.D2_TRACE_PARENT;
  }
  await driver.teardown();
  assert.ok(!fs.existsSync(sandbox), 'sandbox が消える');

  // 記録用の環境変数: シナリオの文脈があるとき。計装のファイルは、ティアが分かるコマンドにだけ付く
  const traced = new CommandDriver({ repoRoot: c });
  traced.scenario = { id: 'uc-x#シナリオ', traceFile: path.join(c, 'trace.jsonl') };
  const show = 'echo "$D2_TRACE_FILE|$D2_TRACE_SCENARIO|$D2_TRACE_TIERS|${BASH_ENV:-none}"';
  write(c, 'tools/ops/run.sh', `#!/usr/bin/env bash\n${show}\n`, 0o755);
  const want = `${path.join(c, 'trace.jsonl')}|uc-x#シナリオ|facade=${path.join(c, 'facade')},ops=${path.join(c, 'tools/ops')}`;
  const bashEnv = path.join(c, 'packages/test-support/profiles/bash/trace/d2-trace.bash');
  assert.equal((await traced.run(['run.sh'], { tier: 'ops' })).stdout, `${want}|${bashEnv}\n`, 'tier の指定 (言語の別の書き方 sh も bash の組)');
  assert.equal((await traced.run(['bash', traced.tierPath('ops', 'run.sh')])).stdout, `${want}|${bashEnv}\n`, 'argv の絶対パスからティアを決める');
  assert.equal((await traced.run(['bash', '-c', show])).stdout, `${want}|none\n`, 'ティアが分からないコマンドには計装を付けない');
  // 計装 (ここでは代わりのスクリプト) が、記録の出力先に書ける
  const line = JSON.parse(fs.readFileSync(path.join(c, 'trace.jsonl'), 'utf8').trim().split('\n')[0]);
  assert.equal(line.scenario, 'uc-x#シナリオ');
  await traced.teardown();

  // TypeScript の step (ESM) からも、名前付きで読める
  write(c, 'esm-check.mjs', "import { CommandDriver } from './features/support/drivers/command.cjs';\nconsole.log(typeof CommandDriver);\n");
  assert.equal(node(path.join(c, 'esm-check.mjs'), []).out.trim(), 'function');
});

// ---- cucumber-js で実際に回す ----

const FEATURE = `@uc:greet
Feature: あいさつ

  Scenario: 名前を渡すとあいさつを返す
    Given sandbox にファイル "name.txt" があり、中身は "world"
    When コマンド "bin/greet" を引数 "name.txt" で実行する
    Then 終了コードは 0 である
    And 標準出力は "hello world" である
    And 記録用の環境変数がコマンドに渡っている

  Scenario: ファイルが無いと失敗する
    When コマンド "bin/greet" を引数 "missing.txt" で実行する
    Then 終了コードは 2 である
`;
const STEPS = `'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Given, When, Then, After } = require('@cucumber/cucumber');

Given('sandbox にファイル {string} があり、中身は {string}', function (name, body) {
  fs.writeFileSync(path.join(this.command.sandbox, name), body);
});
When('コマンド {string} を引数 {string} で実行する', async function (cmd, arg) {
  await this.command.run([cmd, arg], { tier: 'facade' });
});
Then('終了コードは {int} である', function (code) {
  assert.equal(this.command.last.exit, code, this.command.last.stderr);
});
Then('標準出力は {string} である', function (text) {
  assert.equal(this.command.last.stdout.trim(), text);
});
Then('記録用の環境変数がコマンドに渡っている', function () {
  const env = JSON.parse(fs.readFileSync(path.join(this.command.sandbox, 'env.json'), 'utf8'));
  fs.writeFileSync(path.join(process.cwd(), 'seen-env.json'), JSON.stringify({ ...env, scenarioId: this.scenarioId, sandbox: this.command.sandbox }));
});
`;
const GREET = `#!/usr/bin/env bash
set -euo pipefail
printf '{"file":"%s","scenario":"%s","tiers":"%s","bash_env":"%s"}' "\${D2_TRACE_FILE:-}" "\${D2_TRACE_SCENARIO:-}" "\${D2_TRACE_TIERS:-}" "\${BASH_ENV:-}" >env.json
[ -f "$1" ] || { echo "no such file: $1" >&2; exit 2; }
echo "hello $(cat "$1")"
`;

test('JavaScript の step + コマンドのドライバ + DB なしの土台を cucumber-js で回す: bash のコマンド (ティアはリポ直下) のシナリオが通り、sandbox が消え、記録用の環境変数が渡る', (t) => {
  const modules = cucumberModules();
  if (!modules) return t.skip('cucumber-js が無い (D2_TEST_NODE_MODULES に、@cucumber/cucumber の入った node_modules を渡すと回る)');
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade', testing: '  steps: javascript\n  drivers: [command]\n  db: none' });
  assert.equal(node(GEN, ['--cwd', c, '--profiles', profilesWithTrace()]).code, 0);
  assert.equal(node(GEN_CONFIG, ['--cwd', c, '--adr', 'docs/adr', '--out', '.distillery/config.yaml']).code, 0);
  // リポルートが ESM でも、features/ の下は CommonJS として読める
  write(c, 'package.json', '{ "name": "d2-e2e", "private": true, "type": "module" }\n');
  write(c, 'facade/bin/greet', GREET, 0o755);
  write(c, 'features/greet.feature', FEATURE);
  write(c, 'features/step_definitions/greet.steps.js', STEPS);
  // 設定の uc_bdd のコマンドと同じ形 (設定ファイルを --config で渡さない)
  const r = runCucumber(c, modules, ['--tags', '@uc:greet', '--format', 'json:report.json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /2 scenarios \(2 passed\)/);
  const seen = JSON.parse(fs.readFileSync(path.join(c, 'seen-env.json'), 'utf8'));
  assert.equal(seen.scenarioId, 'greet#名前を渡すとあいさつを返す');
  assert.equal(seen.scenario, 'greet#名前を渡すとあいさつを返す');
  const traceDir = path.join(c, '.distillery/runs/greet/traces');
  assert.equal(path.dirname(seen.file), traceDir, 'D2_TRACE_DIR が未設定なら .distillery/runs/<slug>/traces/');
  assert.match(path.basename(seen.file), /^greet#[A-Za-z0-9._#-]*-[0-9a-f]{8}\.jsonl$/);
  assert.equal(seen.tiers, `facade=${path.join(c, 'facade')},ops=${path.join(c, 'tools/ops')}`);
  assert.equal(seen.bash_env, path.join(c, 'packages/test-support/profiles/bash/trace/d2-trace.bash'), '計装のファイルは対象リポに写したもの');
  assert.ok(!fs.existsSync(seen.sandbox), 'sandbox はシナリオの後に消える');
  // 計装 (代わりのスクリプト) が書いた記録が、シナリオごとのファイルにある
  const files = fs.readdirSync(traceDir);
  assert.equal(files.length, 2, 'シナリオごとに 1 ファイル');
  assert.match(fs.readFileSync(seen.file, 'utf8'), /"scenario":"greet#名前を渡すとあいさつを返す"/);
  // dryrun プロファイル (step との結線の検査) も通る
  const dry = spawnSync(process.execPath, [path.join(modules, '@cucumber/cucumber/bin/cucumber.js'), '--dry-run', '-p', 'dryrun'], { cwd: c, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
});

// ---- 一時の PostgreSQL ----

test('一時の PostgreSQL: initdb が無い環境では、分かる文で落ちる (黙って飛ばさない)', () => {
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade' });
  node(GEN, ['--cwd', c]);
  write(c, 'check.cjs', "const { PostgresTemp } = require('./features/support/db/postgres-temp.cjs');\nPostgresTemp.start({ migrationsDir: __dirname }).then(() => { console.log('started'); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); });\n");
  const empty = tmp();
  const r = spawnSync(process.execPath, [path.join(c, 'check.cjs')], { encoding: 'utf8', env: { ...process.env, PATH: empty } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /postgres-temp: initdb が見つからない。PostgreSQL の initdb \/ pg_ctl \/ psql を入れて PATH を通す/);
});

test('一時の PostgreSQL: 起こして移行ファイルを流し、シナリオごとの DB を作り、止めて消す', async (t) => {
  if (!['initdb', 'pg_ctl', 'psql'].every(has)) return t.skip('initdb / pg_ctl / psql が無い');
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'ops' });
  node(GEN, ['--cwd', c]);
  node(GEN_CONFIG, ['--cwd', c, '--adr', 'docs/adr', '--out', '.distillery/config.yaml']);
  const { PostgresTemp } = require(path.join(c, 'features/support/db/postgres-temp.cjs'));
  assert.equal(PostgresTemp.hasMigrations({ repoRoot: c }), false, '移行ファイルのフォルダが無ければ DB を起こさない');
  // 移行ファイルは、設定のティアのフォルダ (tools/ops) の migrations/ を名前の昇順で
  write(c, 'tools/ops/migrations/0002_seed.sql', "INSERT INTO items (name) VALUES ('seed');\n");
  write(c, 'tools/ops/migrations/0001_schema.sql', 'CREATE TABLE items (id serial PRIMARY KEY, name text NOT NULL);\n');
  assert.equal(PostgresTemp.hasMigrations({ repoRoot: c }), true);
  const server = await PostgresTemp.start({ repoRoot: c });
  const base = server.baseDir;
  try {
    const a = await server.createDatabase();
    assert.deepEqual(Object.keys(a.env).sort(), ['PGDATABASE', 'PGHOST', 'PGPORT', 'PGUSER']);
    assert.equal(a.psql('SELECT name FROM items'), 'seed', '移行ファイルの初期データが入る');
    a.psql("INSERT INTO items (name) VALUES ('from-a')");
    assert.equal(a.psql('SELECT count(*) FROM items'), '2');
    // 接続先は環境変数で、ほかの道具 (ここでは psql) にそのまま渡せる
    const viaEnv = spawnSync('psql', ['-X', '-A', '-t', '-c', 'SELECT current_database()'], { encoding: 'utf8', env: { ...process.env, ...a.env } });
    assert.equal(viaEnv.stdout.trim(), a.name);
    const b = await server.createDatabase();
    assert.equal(b.psql('SELECT count(*) FROM items'), '1', '前のシナリオの書込は残らない');
    assert.throws(() => b.psql('SELECT * FROM no_such_table'), /postgres-temp: psql .* が落ちた/s);
    await a.drop();
    await b.drop();
  } finally {
    await server.stop();
  }
  assert.ok(!fs.existsSync(base), '一時フォルダが消える');
  const alive = spawnSync('pg_ctl', ['-D', path.join(base, 'data'), 'status'], { encoding: 'utf8' });
  assert.notEqual(alive.status, 0, 'インスタンスが止まっている');
});

test('JavaScript の step + コマンドのドライバ + 一時の PostgreSQL を cucumber-js で回す: 接続先がコマンドに渡り、シナリオごとに新しい DB になる', (t) => {
  const modules = cucumberModules();
  if (!modules) return t.skip('cucumber-js が無い');
  if (!['initdb', 'pg_ctl', 'psql'].every(has)) return t.skip('initdb / pg_ctl / psql が無い');
  const c = tmp();
  writeAdrs(c, { tiers: BASH_TIERS, owner: 'facade' });
  assert.equal(node(GEN, ['--cwd', c]).code, 0);
  node(GEN_CONFIG, ['--cwd', c, '--adr', 'docs/adr', '--out', '.distillery/config.yaml']);
  write(c, 'facade/migrations/0001_schema.sql', 'CREATE TABLE notes (body text NOT NULL);\n');
  write(c, 'facade/bin/add-note', '#!/usr/bin/env bash\nset -euo pipefail\npsql -X -q -v ON_ERROR_STOP=1 -c "INSERT INTO notes (body) VALUES (\'$1\')"\npsql -X -A -t -c "SELECT count(*) FROM notes"\n', 0o755);
  write(c, 'features/notes.feature', '@uc:notes\nFeature: メモ\n\n  Scenario: 1 件目を足す\n    When メモ "a" を足す\n    Then メモは 1 件である\n\n  Scenario: 前提が 1 件あるところに足す\n    Given メモ "seed" がある\n    When メモ "b" を足す\n    Then メモは 2 件である\n');
  write(c, 'features/step_definitions/notes.steps.js', "'use strict';\nconst assert = require('node:assert/strict');\nconst { Given, When, Then } = require('@cucumber/cucumber');\nGiven('メモ {string} がある', function (body) { this.db.psql(`INSERT INTO notes (body) VALUES ('${body}')`); });\nWhen('メモ {string} を足す', async function (body) { await this.command.run(['bin/add-note', body], { tier: 'facade' }); });\nThen('メモは {int} 件である', function (n) { assert.equal(this.command.last.exit, 0, this.command.last.stderr); assert.equal(this.command.last.stdout.trim(), String(n)); assert.equal(this.db.psql('SELECT count(*) FROM notes'), String(n)); });\n");
  const r = runCucumber(c, modules);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /2 scenarios \(2 passed\)/);
});
