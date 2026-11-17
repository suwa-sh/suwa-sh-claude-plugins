'use strict';
// 依存の向きの、言語に依存しない文字ベースの検査器 (0.5.0)。
// genArchTests.js が checks.repo.arch の値で作る生成物を選び、text のとき scripts/arch-text-check.mjs を作る。
// 小さな bash のツリーで、作った検査器を実際に回して確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const GEN = path.join(SKILLS, 'd2-foundation/scripts/genArchTests.js');
const gen = require(GEN);
const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks.js'));
const { loadAdrs } = require(path.join(SKILLS, 'd2-foundation/scripts/adr.js'));
const { checksErrors } = require(path.join(SKILLS, 'd2-decide/scripts/validateAdr.js'));
const { buildDependencyGraph } = require(path.join(SKILLS, 'd2-asbuilt/scripts/extractAsBuilt.js'));
const FIXTURE_ADR = path.join(__dirname, 'fixtures/adr');

const BASH_TIER = '{ id: cli, dir: tool, kind: cli, lang: bash, provides: [], consumes: [] }';
const TS_TIER = '{ id: backend-api, dir: apps/backend-api, kind: backend, lang: typescript, provides: [api], consumes: [] }';

function w(root, rel, text) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

/**
 * ティア構成・レイヤの規則・(あれば) 機械チェックの ADR を書く。
 * 依存の向きの検査の道具は、機械チェックの ADR に書いたものだけ (言語ごとの既定は無い)。arch を省くと text、null で機械チェックの ADR を書かない
 */
function writeAdrs(root, { tiers = [BASH_TIER], arch = 'text', layerRules } = {}) {
  w(root, 'docs/adr/0001-tiers.md', `---
id: "0001"
title: ティア構成
status: accepted
scope: [system]
tiers:
${tiers.map((t) => `  - ${t}`).join('\n')}
datastore_owner: ${tiers[0].match(/id: ([^,]+)/)[1]}
rules:
  - scope: common
    text: "ティアはほかのティアの中を読み込まない"
    arch_test: { from: "tool/**", to: "other/**", effect: forbid, level: tier }
---
`);
  w(root, 'docs/adr/0002-layers.md', `---
id: "0002"
title: レイヤの依存の向き
status: accepted
scope: [app]
rules:
${layerRules || `  - scope: tier:cli
    text: "domain は repository に依存しない"
    arch_test: { from: "tool/src/domain/**", to: "tool/src/repository/**", effect: forbid, level: layer }
  - scope: tier:cli
    text: "presentation は repository を直接読まない"
    arch_test: { from: "tool/src/presentation/**", to: "tool/src/repository/**", effect: forbid, level: layer }
  - scope: tier:cli
    text: "usecase は presentation に依存しない"
    arch_test: { from: "tool/src/usecase/**", to: "tool/src/presentation/**", effect: forbid, level: layer }`}
---
`);
  fs.rmSync(path.join(root, 'docs/adr/0003-checks.md'), { force: true });
  if (arch !== null) {
    w(root, 'docs/adr/0003-checks.md', `---
id: "0003"
title: 機械チェック
status: accepted
scope: [system]
checks:
  repo:
    arch: ${arch}
rules:
  - scope: common
    text: "コミットの前に一括チェックを通す"
---
`);
  }
}

const FILES = {
  'tool/src/domain/price.sh': ['#!/usr/bin/env bash', '# domain: 金額の計算', 'price_total() {', '  echo $(( $1 * $2 ))', '}'],
  'tool/src/repository/store.sh': ['#!/usr/bin/env bash', 'source "${BASH_SOURCE[0]%/*}/../domain/price.sh"', 'store_load() {', '  price_total 2 3', '}'],
  'tool/src/usecase/order.sh': ['#!/usr/bin/env bash', 'source "$TOOL_SRC_DIR/domain/price.sh"', 'source "$TOOL_SRC_DIR/repository/store.sh"', 'function order_run {', '  store_load', '  price_total 1 1', '}'],
  'tool/src/presentation/main.sh': ['#!/usr/bin/env bash', 'TOOL_SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"', 'source "$(dirname "${BASH_SOURCE[0]}")/../usecase/order.sh"', '# store_load はコメントなので数えない', 'order_run "$@"'],
  // テストのフォルダは対象にしない (言語の組の exclude)
  'tool/test/helper.sh': ['source "$NOWHERE/missing.sh"', 'store_load'],
};

/** bash のツリーと ADR を作り、検査器を生成する。overrides はファイルごとの行の差し替え (関数なら元の行を受け取る) */
function setup(overrides = {}, adrOpts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-arch-text-'));
  for (const [rel, lines] of Object.entries(FILES)) {
    const o = overrides[rel];
    w(root, rel, `${(typeof o === 'function' ? o([...lines]) : o || lines).join('\n')}\n`);
  }
  writeAdrs(root, adrOpts);
  const g = runGen(root);
  assert.equal(g.status, 0, g.out);
  return root;
}
function runGen(root, extra = []) {
  const r = spawnSync(process.execPath, [GEN, '--adr', 'docs/adr', '--cwd', root, ...extra], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
function runCheck(root, extra = []) {
  const r = spawnSync(process.execPath, ['scripts/arch-text-check.mjs', ...extra], { cwd: root, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const exists = (root, rel) => fs.existsSync(path.join(root, rel));

test('文字ベースの検査器: text を選ぶと検査器を作り、規則どおりのツリーは exit 0 (読み込み文はすべて解決し、テストのフォルダとコメントは読まない)', () => {
  const root = setup();
  assert.ok(exists(root, 'scripts/arch-text-check.mjs'));
  assert.ok(!exists(root, '.dependency-cruiser.cjs'), 'text だけのときは dependency-cruiser の設定を作らない');
  const head = fs.readFileSync(path.join(root, 'scripts/arch-text-check.mjs'), 'utf8').split('\n').slice(0, 2);
  assert.match(head[0], /^\/\/ basis:/, '生成物の印 (basis) は 1 行目');
  assert.match(head[1], /generated by d2-foundation genArchTests\.js/);
  const r = runCheck(root);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /ファイル 4 \/ 読み込み文 4 \(解決 4・未解決 0・検査しない印 0\)/);
  assert.match(r.out, /arch-text-check: OK/);
});

test('文字ベースの検査器: domain から repository の関数を参照すると exit 1 で、規則・ファイル・行・参照した名前が出る', () => {
  const root = setup({ 'tool/src/domain/price.sh': (l) => [...l, 'price_cached() {', '  :', '}', 'store_load'] });
  const r = runCheck(root);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /error adr-0002-1: tool\/src\/domain\/price\.sh:9 → tool\/src\/repository\/store\.sh \(参照 store_load\) — domain は repository に依存しない/);
  assert.match(r.out, /FAIL \(規則の違反 1 件・解決できない読み込み文 0 件\)/);
});

test('文字ベースの検査器: 読み込み文だけの違反 (関数を参照しない) も検出する', () => {
  const root = setup({ 'tool/src/presentation/main.sh': (l) => [...l, 'source "$TOOL_SRC_DIR/repository/store.sh"'] });
  const r = runCheck(root);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /error adr-0002-2: tool\/src\/presentation\/main\.sh:6 → tool\/src\/repository\/store\.sh \(読み込み \$TOOL_SRC_DIR\/repository\/store\.sh\)/);
  assert.doesNotMatch(r.out, /参照 store_load/);
});

test('文字ベースの検査器: 解決できない読み込み文は失敗にする (ファイルと行と理由を出す)。検査しない印を付けた行だけは飛ばし、件数を出す', () => {
  const broken = (l) => [...l, 'source "$TOOL_SRC_DIR/domain/missing.sh"', '. "$PLUGIN_FILE"', '[[ -f x ]] && source "${BASH_SOURCE[0]%/*}/nothing.sh"'];
  const root = setup({ 'tool/src/usecase/order.sh': broken });
  const r = runCheck(root);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /error 解決できない読み込み文: tool\/src\/usecase\/order\.sh:8: source "\$TOOL_SRC_DIR\/domain\/missing\.sh" — 末尾 \/domain\/missing\.sh に合うファイルが無い/);
  assert.match(r.out, /tool\/src\/usecase\/order\.sh:9: \. "\$PLUGIN_FILE" — 変数だけで、固定の末尾が無い/);
  assert.match(r.out, /tool\/src\/usecase\/order\.sh:10: .* — 自分のフォルダからの相対で見つからない \(tool\/src\/usecase\/nothing\.sh\)/);
  assert.match(r.out, /解決できない読み込み文 3 件/);

  const marked = setup({ 'tool/src/usecase/order.sh': (l) => [...l, '# arch-text-ignore: 利用者の設定ファイル', '. "$PLUGIN_FILE"', '. "$OTHER_FILE" # arch-text-ignore'] });
  const ok = runCheck(marked);
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /検査しない印 2/);
});

test('文字ベースの検査器: 変数入りの読み込み文は、固定の末尾をティアの中のファイルのパスの末尾と突き合わせて解決する (2 件に合えば失敗)', () => {
  const root = setup();
  const j = JSON.parse(runCheck(root, ['--output', 'json']).stdout);
  const order = j.modules.find((m) => m.source === 'tool/src/usecase/order.sh');
  const price = order.dependencies.find((d) => d.resolved === 'tool/src/domain/price.sh');
  assert.deepEqual(price.via.find((v) => v.kind === 'import'), { line: 2, kind: 'import', what: '$TOOL_SRC_DIR/domain/price.sh' });
  assert.deepEqual(j.summary.imports, { total: 4, resolved: 4, ignored: 0 });

  // 同じ末尾のファイルが 2 つあると、どちらか決められないので失敗
  const twin = setup({ 'tool/src/usecase/order.sh': (l) => [...l, 'source "$ANY_DIR/price.sh"'] });
  w(twin, 'tool/src/usecase/price.sh', 'usecase_price() {\n  :\n}\n');
  const r = runCheck(twin);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /末尾 \/price\.sh に合うファイルが 2 件 \(tool\/src\/domain\/price\.sh, tool\/src\/usecase\/price\.sh\)/);
});

test('文字ベースの検査器: --output json は dependency-cruiser の JSON の最小の形で、実装からの文書抽出の依存グラフが読める', () => {
  const root = setup({ 'tool/src/domain/price.sh': (l) => [...l, 'store_load'] });
  const r = runCheck(root, ['--output', 'json']);
  assert.equal(r.status, 1, '違反があれば json でも exit 1');
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.modules.map((m) => m.source), ['tool/src/domain/price.sh', 'tool/src/presentation/main.sh', 'tool/src/repository/store.sh', 'tool/src/usecase/order.sh']);
  for (const m of j.modules) for (const d of m.dependencies) assert.equal(typeof d.resolved, 'string');
  const deps = (src) => j.modules.find((m) => m.source === src).dependencies.map((d) => d.resolved);
  assert.deepEqual(deps('tool/src/usecase/order.sh'), ['tool/src/domain/price.sh', 'tool/src/repository/store.sh']);
  assert.deepEqual(deps('tool/src/presentation/main.sh'), ['tool/src/usecase/order.sh']);
  assert.deepEqual(j.summary.violations.map((v) => [v.from, v.to, v.rule.name, v.rule.severity]), [['tool/src/domain/price.sh', 'tool/src/repository/store.sh', 'adr-0002-1', 'error']]);
  const md = buildDependencyGraph({ depcruise: j, config: { tiers: [], contracts: [] } });
  assert.match(md, /## 実態 \(dependency-cruiser\)/);
  assert.match(md, /\| tool\/src\/domain\/price\.sh \| tool\/src\/repository\/store\.sh \| adr-0002-1 \| error \|/);
});

test('文字ベースの検査器: effect: allow の規則は dependency-cruiser と同じ扱い (許可の一覧に無い辺は警告で、落とさない)', () => {
  const layerRules = `  - scope: tier:cli
    text: "presentation は usecase だけを読む"
    arch_test: { from: "tool/src/presentation/**", to: "tool/src/usecase/**", effect: allow, level: layer }`;
  const root = setup({}, { layerRules });
  const r = runCheck(root);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /warn not-in-allowed: tool\/src\/usecase\/order\.sh:2 → tool\/src\/domain\/price\.sh/);
  assert.doesNotMatch(r.out, /not-in-allowed: tool\/src\/presentation/);
});

test('genArchTests: arch が dependency-cruiser のときの出力は今までと同じ (文字ベースの検査器は作らない)', () => {
  // 既定 (TypeScript のティアだけ。機械チェックの ADR なし)
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-arch-text-'));
  fs.cpSync(FIXTURE_ADR, path.join(a, 'docs/adr'), { recursive: true });
  const ga = runGen(a, ['--out', '.dependency-cruiser.cjs']);
  assert.equal(ga.status, 0, ga.out);
  assert.match(ga.out, /^genArchTests: 2 forbidden \+ 0 allowed → \.dependency-cruiser\.cjs\n$/);
  assert.ok(!exists(a, 'scripts'));
  const expected = gen.render(gen.collectArchTests(loadAdrs(FIXTURE_ADR)), 'basis: ');
  assert.equal(fs.readFileSync(path.join(a, '.dependency-cruiser.cjs'), 'utf8'), expected);
  assert.equal(expected.split('\n')[1], '// generated by d2-foundation genArchTests.js — 手で直さず ADR の arch_test を変える');
  // bash のティアでも、ADR で dependency-cruiser を選べば同じ形だけを作る
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-arch-text-'));
  writeAdrs(b, { arch: 'dependency-cruiser' });
  assert.equal(runGen(b).status, 0);
  assert.ok(exists(b, '.dependency-cruiser.cjs') && !exists(b, 'scripts/arch-text-check.mjs'));
  assert.equal(fs.readFileSync(path.join(b, '.dependency-cruiser.cjs'), 'utf8'), gen.render(gen.collectArchTests(loadAdrs(path.join(b, 'docs/adr'))), 'basis: '));
});

test('genArchTests: arch の値で作る生成物が決まる (text / none / 配列)。選ばなかった方の生成物は消し、--check は残り物と古さを見る', () => {
  const root = setup({}, { arch: 'dependency-cruiser' });
  assert.ok(exists(root, '.dependency-cruiser.cjs'));
  // text に替えると、文字ベースだけになる
  writeAdrs(root, { arch: 'text' });
  const stale = runGen(root, ['--check']);
  assert.equal(stale.status, 1, stale.out);
  assert.match(stale.out, /STALE \.dependency-cruiser\.cjs, scripts\/arch-text-check\.mjs/);
  const g = runGen(root);
  assert.match(g.out, /→ scripts\/arch-text-check\.mjs\n/);
  assert.match(g.out, /選ばなかった道具の生成物を消した: \.dependency-cruiser\.cjs/);
  assert.ok(!exists(root, '.dependency-cruiser.cjs') && exists(root, 'scripts/arch-text-check.mjs'));
  assert.equal(runGen(root, ['--check']).status, 0);
  // 規則を変えると古くなる
  const before = fs.readFileSync(path.join(root, 'scripts/arch-text-check.mjs'), 'utf8');
  writeAdrs(root, { arch: 'text', layerRules: '  - scope: tier:cli\n    text: "domain は usecase に依存しない"\n    arch_test: { from: "tool/src/domain/**", to: "tool/src/usecase/**", effect: forbid, level: layer }' });
  assert.equal(runGen(root, ['--check']).status, 1);
  assert.equal(fs.readFileSync(path.join(root, 'scripts/arch-text-check.mjs'), 'utf8'), before, '--check は書かない');
  // 言語が混ざるリポは配列で両方
  for (const arch of ['[dependency-cruiser, text]']) {
    const mixed = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-arch-text-'));
    writeAdrs(mixed, { tiers: [TS_TIER, BASH_TIER], arch });
    assert.equal(runGen(mixed).status, 0);
    assert.ok(exists(mixed, '.dependency-cruiser.cjs') && exists(mixed, 'scripts/arch-text-check.mjs'), String(arch));
    const plan = fs.readFileSync(path.join(mixed, 'scripts/arch-text-check.mjs'), 'utf8');
    assert.match(plan, /"id": "cli"/);
    assert.doesNotMatch(plan, /"id": "backend-api"/, '文字ベースが読むのは、言語の組に arch.text があるティアだけ');
  }
  // 書かなければ (機械チェックの ADR に arch が無い)、none と同じでどちらも作らない (言語ごとの既定は無い)
  const unset = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-arch-text-'));
  writeAdrs(unset, { tiers: [TS_TIER, BASH_TIER], arch: null });
  assert.equal(runGen(unset).status, 0);
  assert.ok(!exists(unset, '.dependency-cruiser.cjs') && !exists(unset, 'scripts/arch-text-check.mjs'));
  // none はどちらも作らず、残っていた生成物を消す。人が書いたファイルは消さない
  writeAdrs(root, { arch: 'none' });
  w(root, '.dependency-cruiser.cjs', 'module.exports = {}; // 手書き\n');
  const n = runGen(root);
  assert.match(n.out, /作らない \(checks\.repo\.arch が none\)/);
  assert.ok(!exists(root, 'scripts/arch-text-check.mjs') && exists(root, '.dependency-cruiser.cjs'));
  assert.equal(runGen(root, ['--check']).status, 0);
});

test('checks.js: 依存の向きの検査のコマンド。書いた道具だけを回し、配列なら両方を回す。書かなければ回さない', () => {
  const { checksOf, PLAIN_REPO, BASH_TIER: SH } = require('../checksFixture');
  const sh = [{ id: 'cli', dir: 'tool', lang: 'bash' }];
  const ts = [{ id: 'backend-api', dir: 'apps/backend-api', lang: 'typescript' }];
  const of = (arch) => checksOf({ repo: arch === undefined ? PLAIN_REPO : { ...PLAIN_REPO, arch }, tiers: { '*': SH } });
  assert.equal(checks.repoCheckCommands(of('text'), sh).arch_test, 'node scripts/arch-text-check.mjs');
  const both = '(r=0; npx depcruise --config .dependency-cruiser.cjs --output-type err apps tool packages || r=1; node scripts/arch-text-check.mjs || r=1; exit $r)';
  assert.equal(checks.repoCheckCommands(of(['dependency-cruiser', 'text']), [...ts, ...sh]).arch_test, both);
  assert.equal(checks.repoCheckCommands(of('none'), sh).arch_test, undefined);
  assert.equal(checks.repoCheckCommands(of(undefined), sh).arch_test, undefined, '書かなければ回さない (bash でも text にならない)');
  assert.deepEqual(checks.validateChecks(of(['dependency-cruiser', 'text']), [...ts, ...sh]), []);
  assert.match(checks.validateChecks(of(['text', 'depcruise']), sh).join('\n'), /repo\.arch に知らない道具: "depcruise" \(名前で書ける道具: dependency-cruiser, text/);
});

test('text を選んだとき、ティアの言語の組に文字ベースの設定 (arch.text) が無ければ誤り (ADR の検査と生成時)', () => {
  const { checksOf, PLAIN_REPO, BASH_TIER: SH } = require('../checksFixture');
  const tierAdr = (tiers) => ({ file: '0001-tiers.md', fm: { id: '0001', status: 'accepted', scope: ['system'], tiers } });
  const checksAdr = (arch) => ({ file: '0003-checks.md', fm: { id: '0003', status: 'accepted', scope: ['system'], checks: checksOf({ repo: { ...PLAIN_REPO, arch }, tiers: { '*': SH } }) } });
  const sh = { id: 'cli', dir: 'tool', kind: 'cli', lang: 'bash' };
  const ts = { id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'typescript' };
  const msgs = (adrs) => checksErrors(adrs).map((e) => `${e.file}: ${e.message}`).join('\n');
  assert.equal(msgs([tierAdr([sh]), checksAdr('text')]), '');
  assert.equal(msgs([tierAdr([ts, sh]), checksAdr(['dependency-cruiser', 'text'])]), '');
  assert.equal(msgs([tierAdr([ts, sh]), checksAdr('none')]), '', '検査しないと決めるのは誤りではない');
  assert.match(msgs([tierAdr([ts]), checksAdr('text')]), /0003-checks\.md: checks\.repo\.arch: text \(文字ベースの検査\) を選んだが、その設定 .* を持つ言語のティアが無い: backend-api \(言語 "typescript"\)/);
  assert.match(msgs([tierAdr([ts, sh]), checksAdr('text')]), /text だけでは、言語の組に arch\.text が無いティアの依存の向きを検査できない: backend-api \(言語 "typescript"\)/);
  assert.equal(msgs([tierAdr([ts]), checksAdr('dependency-cruiser')]), '');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-arch-text-'));
  writeAdrs(root, { tiers: [TS_TIER], arch: 'text' });
  const g = runGen(root);
  assert.equal(g.status, 1, g.out);
  assert.match(g.out, /genArchTests: checks\.repo\.arch: text \(文字ベースの検査\) を選んだが/);
  assert.ok(!exists(root, 'scripts/arch-text-check.mjs') && !exists(root, '.dependency-cruiser.cjs'));
});
