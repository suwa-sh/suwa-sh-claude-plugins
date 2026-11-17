'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { validateAdrDir, misnamedAdrFiles, parseFrontMatter, tierStructureErrors, testingCapabilityErrors, testingStackErrors, ruleCoverageErrors, checksErrors, deliveryErrors } = require('../../../plugins/distillery2/skills/d2-decide/scripts/validateAdr');

// tierStructureErrors / testingCapabilityErrors / ruleCoverageErrors はメモリ上の adrs
// ([{file, fm}]) を受ける。fixture を増やさず個別ルールを直接検証する。
const tiersFm = (over = {}) => ({
  id: '0001', status: 'accepted', scope: ['system', 'app'], datastore_owner: 'backend-api',
  tiers: [{ id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'ts' }],
  rules: [
    { scope: 'common', text: 't', arch_test: { from: 'a/**', to: 'b/**', effect: 'forbid', level: 'tier' } },
    { scope: 'tier:backend', text: 'l', arch_test: { from: 'a/**', to: 'c/**', effect: 'forbid', level: 'layer' } },
  ],
  ...over,
});
const adr = (file, fm) => ({ file, fm });

const FIX = path.resolve(__dirname, '../../fixtures/distillery2');

test('parseFrontMatter は先頭の --- ブロックだけを取り出す', () => {
  const fm = parseFrontMatter('---\nid: "0007"\nstatus: accepted\n---\n\n# 背景\n---\nこれは本文\n');
  assert.equal(fm.id, '0007');
  assert.equal(fm.status, 'accepted');
});

test('正常な ADR 3 件 (superseded pair 含む) はエラー 0', () => {
  const { adrs, errors } = validateAdrDir(path.join(FIX, 'adr-pass'));
  assert.equal(adrs.length, 3);
  assert.deepEqual(errors, [], `unexpected errors: ${JSON.stringify(errors)}`);
});

test('id 重複を検出する', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-dup-id'));
  assert.ok(errors.some(e => /重複/.test(e.message)), JSON.stringify(errors));
});

test('dangling な superseded_by を検出する', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-dangling'));
  assert.ok(errors.some(e => /dangling/.test(e.message)), JSON.stringify(errors));
});

test('rules[].scope の書式違反を検出する', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-bad-scope'));
  assert.ok(errors.some(e => /rules\[0\]\.scope/.test(e.message) && /pattern/.test(e.message)), JSON.stringify(errors));
});

test('tiers[] を宣言する accepted ADR が無いとエラー', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-missing-tiers'));
  assert.ok(errors.some(e => /ティア構成の ADR が無い/.test(e.message)), JSON.stringify(errors));
});

test('tiers[].kind が enum 外だとスキーマエラー', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-bad-tier-kind'));
  assert.ok(errors.some(e => /tiers\[0\]\.kind/.test(e.message) && /enum/.test(e.message)), JSON.stringify(errors));
});

test('ティア構成 ADR + tiers 無しの system/app scope accepted ADR は PASS (指摘1)', () => {
  const { adrs, errors } = validateAdrDir(path.join(FIX, 'adr-two-accepted-system'));
  assert.equal(adrs.length, 2);
  assert.deepEqual(errors, [], `unexpected errors: ${JSON.stringify(errors)}`);
});

test('rules[] が無い accepted ADR を検出する (指摘4)', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-no-rules'));
  assert.ok(errors.some(e => /rules\[\] を最低 1 つ持つ必要がある/.test(e.message)), JSON.stringify(errors));
});

test('ティア構成 ADR に arch_test.level: tier を持つ rule が無いと検出する', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-tiers-no-archtest'));
  assert.ok(errors.some(e => /ティア構成 ADR は arch_test/.test(e.message)), JSON.stringify(errors));
});

// ---- 指摘1: ティア構成 ADR は system scope 必須 / 他 ADR は tiers キー禁止 ----

test('ティア構成 ADR が system scope を持たないとエラー (指摘1)', () => {
  const errors = tierStructureErrors([adr('0001.md', tiersFm({ scope: ['app'] }))]);
  assert.ok(errors.some(e => /scope に system を含む/.test(e.message)), JSON.stringify(errors));
});

test('ティア構成 ADR 以外が空の tiers[] を持つとエラー (指摘1)', () => {
  const errors = tierStructureErrors([
    adr('0001.md', tiersFm()),
    adr('0002.md', { id: '0002', status: 'accepted', scope: ['system'], tiers: [] }),
  ]);
  assert.ok(errors.some(e => /tiers\[\] はティア構成 ADR/.test(e.message)), JSON.stringify(errors));
});

test('非 accepted の ADR が tiers キーを持つとエラー (指摘1)', () => {
  const errors = tierStructureErrors([
    adr('0001.md', tiersFm()),
    adr('0002.md', { id: '0002', status: 'proposed', scope: ['system'], tiers: [{ id: 'x', dir: 'd', kind: 'backend', lang: 'ts' }] }),
  ]);
  assert.ok(errors.some(e => /tiers\[\] はティア構成 ADR/.test(e.message)), JSON.stringify(errors));
});

test('置き換えられた (superseded) ティア構成 ADR は tiers を残してよい (d2-decide mode=feedback は status と superseded_by だけを変える。0.3.0)', () => {
  const errors = tierStructureErrors([
    adr('0001.md', tiersFm({ status: 'superseded', superseded_by: '0014' })),
    adr('0014.md', tiersFm({ id: '0014', supersedes: ['0001'] })),
  ]);
  assert.deepEqual(errors, [], JSON.stringify(errors));
});

test('adr-two-accepted-system の正当な 2 本目 (tiers キー無し) はティア構成エラー 0 (指摘1)', () => {
  const errors = tierStructureErrors([
    adr('0001.md', tiersFm()),
    adr('0002.md', { id: '0002', status: 'accepted', scope: ['system', 'app'], rules: [{ scope: 'common', text: 'x' }] }),
  ]);
  assert.deepEqual(errors, [], JSON.stringify(errors));
});

// ---- 指摘3: arch_test.level tier / layer のカバレッジ ----

test('ティア構成 ADR の arch_test が layer だけだと tier 不足を検出する (指摘3)', () => {
  const fm = tiersFm({ rules: [
    { scope: 'tier:backend', text: 'l', arch_test: { from: 'a/**', to: 'c/**', effect: 'forbid', level: 'layer' } },
  ] });
  const errors = ruleCoverageErrors([adr('0001.md', fm)]);
  assert.ok(errors.some(e => /arch_test\.level: tier/.test(e.message)), JSON.stringify(errors));
});

test('app scope の accepted ADR があるのに layer 規則がどこにも無いと検出する (指摘3)', () => {
  const fm = tiersFm({ rules: [
    { scope: 'common', text: 't', arch_test: { from: 'a/**', to: 'b/**', effect: 'forbid', level: 'tier' } },
  ] });
  const errors = ruleCoverageErrors([adr('0001.md', fm)]);
  assert.ok(errors.some(e => /arch_test\.level: layer/.test(e.message)), JSON.stringify(errors));
});

test('tier + layer 両方あればカバレッジエラー 0 (指摘3)', () => {
  const errors = ruleCoverageErrors([adr('0001.md', tiersFm())]);
  assert.deepEqual(errors, [], JSON.stringify(errors));
});

// ---- 指摘4: testing scope の capabilities ----

test('正常な testing + capabilities の ADR 群は PASS (指摘4)', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-testing-caps-pass'));
  assert.deepEqual(errors, [], JSON.stringify(errors));
});

test('capabilities を宣言しない testing ADR を検出する (指摘4)', () => {
  const { errors } = validateAdrDir(path.join(FIX, 'adr-testing-no-caps'));
  assert.ok(errors.some(e => /capabilities: \{ browser/.test(e.message)), JSON.stringify(errors));
});

test('capabilities を宣言する accepted ADR が 2 本あるとエラー (指摘4)', () => {
  const errors = testingCapabilityErrors([
    adr('0001.md', { id: '0001', status: 'accepted', scope: ['testing'], capabilities: { browser: true } }),
    adr('0002.md', { id: '0002', status: 'accepted', scope: ['testing'], capabilities: { browser: false } }),
  ]);
  assert.ok(errors.some(e => /capabilities を宣言する accepted ADR は 1 つだけ/.test(e.message)), JSON.stringify(errors));
});

test('testing 以外の scope が capabilities を宣言するとエラー (指摘4)', () => {
  const errors = testingCapabilityErrors([
    adr('0001.md', { id: '0001', status: 'accepted', scope: ['app'], capabilities: { browser: true } }),
  ]);
  assert.ok(errors.some(e => /capabilities は scope に testing を含む ADR だけ/.test(e.message)), JSON.stringify(errors));
});

test('0.5.0: 機械チェックの ADR: checks を宣言する accepted ADR はちょうど 1 つ・scope に system・全部の観点が書いてある・tiers のキーは * かティア構成のティア', () => {
  const { tsChecks, checksOf, TS_TIER } = require('../checksFixture');
  const tiersAdr = adr('0001-tiers.md', tiersFm());
  const ok = adr('0010-checks.md', { status: 'accepted', scope: ['system'], checks: tsChecks() });
  assert.deepEqual(checksErrors([tiersAdr, ok]), []);
  const bad = adr('0011-checks.md', { status: 'accepted', scope: ['app'], checks: checksOf({ tiers: { '*': TS_TIER, ghost: { build: 'make' } } }) });
  const msgs = checksErrors([tiersAdr, ok, bad]).map((e) => e.message).join('\n');
  assert.match(msgs, /1 つだけにする/);
  assert.match(msgs, /scope に system/);
  assert.match(msgs, /ティア構成の ADR に無いティア/);
  assert.match(msgs, /知らない道具/);
  assert.deepEqual(checksErrors([tiersAdr, ok, { ...bad, fm: { ...bad.fm, status: 'proposed' } }]), [], 'accepted でなければ見ない');
  // 機械チェックの ADR が無ければ誤り (言語ごとの既定は無い。TypeScript のティアだけでも同じ)
  const none = checksErrors([tiersAdr]).map((e) => e.message);
  assert.equal(none.length, 1);
  assert.match(none[0], /機械チェックの ADR が無い/);
  // 書き忘れた観点・テスト用の DB・CI の準備は、それぞれ誤りに出る
  const partial = adr('0010-checks.md', { status: 'accepted', scope: ['system'], checks: { repo: { lint: 'qlty' }, tiers: { '*': { build: { cmd: 'tsc' } } } } });
  const pm = checksErrors([tiersAdr, partial]).map((e) => e.message).join('\n');
  assert.match(pm, /checks の repo: 観点 generate \/ format \/ security \/ uc_bdd \/ acceptance_api が決まっていない/);
  assert.match(pm, /checks の tiers\.backend-api: 観点 format \/ lint \/ test \/ contract \/ security が決まっていない/);
  assert.match(pm, /checks の test_db: テスト用の DB が決まっていない/);
  assert.match(pm, /checks\.ci\.setup: CI の準備の手順/);
  // ブラウザの受入を使う構成 (テスト方針の capabilities.browser) では、ブラウザの受入のコマンドが要る
  const noBrowser = tsChecks();
  delete noBrowser.repo.acceptance_browser;
  const caps = adr('0003-testing.md', { status: 'accepted', scope: ['testing'], capabilities: { browser: true } });
  assert.match(checksErrors([tiersAdr, caps, adr('0010-checks.md', { status: 'accepted', scope: ['system'], checks: noBrowser })]).map((e) => e.message).join('\n'), /acceptance_browser: capabilities\.browser が true/);
});

test('0.5.0: 取り込みの方式 (delivery) は pr か local。宣言する accepted ADR は 1 つまでで、scope に system を含む', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  assert.deepEqual(deliveryErrors([adr('0006-delivery.md', { status: 'accepted', scope: ['system'], delivery: 'local' })]), []);
  assert.deepEqual(deliveryErrors([adr('0001-tiers.md', tiersFm())]), [], '書かなければ pr (誤りではない)');
  const two = deliveryErrors([adr('a.md', { status: 'accepted', scope: ['system'], delivery: 'pr' }), adr('b.md', { status: 'accepted', scope: ['system'], delivery: 'local' })]);
  assert.match(two.map((e) => e.message).join('\n'), /delivery \(取り込みの方式\) を宣言する accepted ADR は 1 つだけにする/);
  assert.match(deliveryErrors([adr('a.md', { status: 'accepted', scope: ['app'], delivery: 'pr' })])[0].message, /scope に system を含む ADR だけ/);
  assert.deepEqual(deliveryErrors([adr('a.md', { status: 'proposed', scope: ['app'], delivery: 'pr' })]), [], 'accepted でなければ見ない');
  // 値の誤りと、知らない欄 (書いたつもりの決定が黙って無視されない) はスキーマで落ちる
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adr-delivery-'));
  for (const f of fs.readdirSync(path.join(FIX, 'adr-pass'))) fs.copyFileSync(path.join(FIX, 'adr-pass', f), path.join(dir, f));
  const write = (line) => fs.writeFileSync(path.join(dir, '0009-delivery.md'), ['---', 'id: "0009"', 'title: 取り込みの方式', 'status: accepted', 'date: 2026-11-17', 'basis: requirements@0000000', 'scope: [system]', line, 'rules:', '  - scope: common', '    text: "取り込みは決めた方式で行う"', '---', ''].join('\n'));
  write('delivery: local');
  assert.deepEqual(validateAdrDir(dir).errors, []);
  write('delivery: squash');
  assert.match(validateAdrDir(dir).errors.map((e) => e.message).join('\n'), /\$\.delivery: Value "squash" not in enum \[pr, local\]/);
  write('delivery_mode: local');
  assert.match(validateAdrDir(dir).errors.map((e) => e.message).join('\n'), /\$\.delivery_mode: Unexpected property: delivery_mode/);
});

test('名前の決まり (NNNN-<slug>.md) に合わない .md が決定の記録として読まれるなら誤りにする。生成側が読み飛ばすもの (索引・front matter の無い文書) は数えない (外部レビュー 指摘 11)', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { loadAdrs } = require('../../../plugins/distillery2/skills/d2-foundation/scripts/adr');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adr-names-'));
  fs.cpSync(path.join(FIX, 'adr-pass'), dir, { recursive: true });
  // 生成側が読み飛ばすもの: 索引、front matter の無い構成図とメモ、id の無い front matter
  fs.writeFileSync(path.join(dir, 'index.md'), '# 索引\n');
  fs.writeFileSync(path.join(dir, 'architecture.md'), '# 構成図\n');
  fs.writeFileSync(path.join(dir, 'notes.md'), '---\ntitle: メモ\n---\n本文\n');
  assert.deepEqual(validateAdrDir(dir).errors, [], '読み飛ばすものだけなら誤りにしない');
  // 番号の桁を間違えた accepted の決定の記録: 生成側は読むので、検査が読み飛ばしてはいけない
  fs.writeFileSync(path.join(dir, '012-machine-checks.md'), '---\nid: "0012"\ntitle: 機械チェック\nstatus: accepted\nscope: [system]\nchecks:\n  tiers: {}\n---\n本文\n');
  assert.ok(loadAdrs(dir).some((a) => a.file === '012-machine-checks.md'), '生成側 (adr.js) は、この名前のファイルを決定の記録として読む');
  const { errors } = validateAdrDir(dir);
  assert.deepEqual(errors.filter((e) => e.file === '012-machine-checks.md').map((e) => e.message.slice(0, 44)), ['ファイル名が決まり (NNNN-<slug>.md。番号は 4 桁) に合わない。このま']);
  assert.deepEqual(misnamedAdrFiles(dir, fs.readdirSync(dir)), ['012-machine-checks.md']);
  // 検査が誤りにするものと、生成側が読むものがそろう: 生成側が読むファイルは、名前の決まりに合うか、誤りとして挙がる
  const flagged = new Set(misnamedAdrFiles(dir, fs.readdirSync(dir)));
  for (const a of loadAdrs(dir)) assert.ok(/^[0-9]{4}-.+\.md$/.test(a.file) || flagged.has(a.file), a.file);
  // front matter が読めないものは、決定の記録かもしれないので誤りにする
  fs.rmSync(path.join(dir, '012-machine-checks.md'));
  fs.writeFileSync(path.join(dir, 'draft.md'), '---\n{"id": \n---\n');
  assert.deepEqual(misnamedAdrFiles(dir, fs.readdirSync(dir)), ['draft.md']);
});

// ---- 0.5.0: 言語ごとの既定をプラグインに持たない (外した欄は、書いてあれば誤りにして伝える) ----

test('0.5.0: tiers[] の profile / packages / dev_packages は外した。書いてあれば、代わりに書く所を添えて誤りにする', () => {
  const tier = (extra) => adr('0001-tiers.md', tiersFm({ tiers: [{ id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang: 'ts', ...extra }] }));
  assert.deepEqual(tierStructureErrors([tier({})]), []);
  const msgs = (extra) => tierStructureErrors([tier(extra)]).map((e) => `${e.file}: ${e.message}`).join('\n');
  assert.match(msgs({ packages: ['hono'] }), /0001-tiers\.md: tiers\[backend-api\]\.packages は 0\.5\.0 で外した \(依存は基盤が入れない。担当が、ティアの定義のファイルに書いて入れる/);
  assert.match(msgs({ dev_packages: ['vitest'] }), /tiers\[backend-api\]\.dev_packages は 0\.5\.0 で外した/);
  assert.match(msgs({ profile: 'typescript' }), /tiers\[backend-api\]\.profile は 0\.5\.0 で外した \(言語ごとの組は外した。検査のコマンドは、機械チェックの ADR の checks\.tiers に書く\)/);
  // 置き換えられたティア構成の ADR (履歴) は見ない
  const old = adr('0000-old.md', { ...tiersFm({ tiers: [{ id: 'x', dir: 'x', kind: 'backend', lang: 'ts', packages: ['a'] }] }), id: '0000', status: 'superseded', superseded_by: '0001' });
  assert.deepEqual(tierStructureErrors([old, tier({})]), []);
});

test('0.5.0: testing の欄は steps と scenarios だけ。テスト方針の ADR は step 定義の置き場を必ず決める (ティアの言語から推し量らない)', () => {
  const tiers = (lang) => adr('0001-tiers.md', tiersFm({ tiers: [{ id: 'backend-api', dir: 'apps/backend-api', kind: 'backend', lang }] }));
  const testingAdr = (extra = {}) => adr('0002-testing.md', { id: '0002', status: 'accepted', scope: ['testing'], capabilities: { browser: false }, ...extra });
  const msgs = (adrs) => testingStackErrors(adrs).map((e) => `${e.file}: ${e.message}`).join('\n');
  for (const lang of ['typescript', 'bash', 'go']) {
    // どの言語のティアでも同じ: 書いていなければ誤り、書いてあれば通る
    assert.match(msgs([tiers(lang), testingAdr()]), /0002-testing\.md: testing: step 定義の置き場が決まっていない。テスト方針の ADR の testing に、steps \(step 定義の言語: typescript \/ javascript\) か scenarios\.steps/, lang);
    assert.equal(msgs([tiers(lang), testingAdr({ testing: { steps: 'javascript' } })]), '', lang);
    assert.equal(msgs([tiers(lang), testingAdr({ testing: { scenarios: { steps: 'features/steps/<slug>_steps.py' } } })]), '', lang);
  }
  // テスト方針の ADR そのものが無い構成は、ここでは問わない (実行設定を作るときに止まる)
  assert.equal(msgs([tiers('go')]), '');
  // 置き場だけ決めて step 定義を決めていない
  assert.match(msgs([tiers('go'), testingAdr({ testing: { scenarios: { uc: 'features/uc/<slug>.feature' } } })]), /step 定義の置き場が決まっていない/);
  // 外した欄と、知らない欄・値
  const removed = msgs([tiers('typescript'), testingAdr({ testing: { steps: 'typescript', drivers: ['http'], db: 'pglite' } })]);
  assert.match(removed, /0002-testing\.md: testing\.drivers は 0\.5\.0 で外した \(テストの土台は担当が作る/);
  assert.match(removed, /0002-testing\.md: testing\.db は 0\.5\.0 で外した/);
  assert.match(msgs([tiers('go'), testingAdr({ testing: { steps: 'go' } })]), /testing\.steps に知らない値: "go" \(typescript \/ javascript。ほかの言語の step 定義は、testing\.scenarios\.steps に置き場のひな形を書く\)/);
  assert.match(msgs([tiers('go'), testingAdr({ testing: { step: 'javascript' } })]), /testing に知らない欄: step \(使える欄: steps \/ scenarios\)/);
  assert.match(msgs([tiers('go'), testingAdr({ testing: { steps: 'javascript', scenarios: { uc: 'x/*.feature' } } })]), /testing\.scenarios\.uc はひな形で、glob \(\*\) は書けない/);
  // 宣言できるのは、テスト方針の ADR 1 本だけ
  const two = msgs([tiers('go'), testingAdr({ testing: { steps: 'javascript' } }), adr('0005.md', { id: '0005', status: 'accepted', scope: ['testing'], testing: { steps: 'javascript' } })]);
  assert.match(two, /testing を宣言する accepted ADR は 1 つだけにする/);
  assert.match(msgs([tiers('go'), adr('0005.md', { id: '0005', status: 'accepted', scope: ['system'], testing: { steps: 'javascript' } })]), /testing \(step 定義の言語とシナリオの置き場\) は scope に testing を含む ADR だけが宣言できる/);
  // 採用していない ADR の testing は見ない
  assert.equal(msgs([tiers('go'), testingAdr({ testing: { steps: 'javascript' } }), adr('0006.md', { id: '0006', status: 'proposed', scope: ['testing'], testing: { steps: 'ruby' } })]), '');
});

test('0.5.0: front matter に書いた testing (ブロックの YAML) を読んで検査する。外した欄はファイルを添えて誤りに出る', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { checksForTiers, checksLine } = require('../checksFixture');
  const { loadAdrs, collectTesting } = require('../../../plugins/distillery2/skills/d2-foundation/scripts/adr');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adr-testing-'));
  const common = 'status: accepted\ndate: "2026-11-16"\nbasis: "requirements@abc"\nnfr_refs: []\n';
  fs.writeFileSync(path.join(dir, '0001-tiers.md'), `---\nid: "0001"\ntitle: ティア構成\n${common}scope: [system]\ntiers:\n  - { id: facade, dir: facade, kind: cli, lang: bash }\ndatastore_owner: facade\n${checksLine(checksForTiers([{ id: 'facade', lang: 'bash' }]))}\nrules:\n  - scope: common\n    text: "ティアはほかのティアの中を読み込まない。"\n    arch_test: { from: "facade/**", to: "other/**", effect: forbid, level: tier }\n---\n`);
  const testing = (body) => fs.writeFileSync(path.join(dir, '0002-testing.md'), `---\nid: "0002"\ntitle: テスト方針\n${common}scope: [testing]\ncapabilities: { browser: false }\ntesting:\n${body}rules:\n  - scope: testing\n    text: "機能のシナリオは features/ に書く。"\n---\n`);
  testing('  steps: javascript\n  scenarios:\n    uc: features/uc/<slug>.feature\n');
  assert.deepEqual(validateAdrDir(dir).errors, []);
  assert.deepEqual(collectTesting(loadAdrs(dir)), { steps: 'javascript', scenarios: { uc: 'features/uc/<slug>.feature' } });
  testing('  steps: javascript\n  drivers: [command]\n  db: postgres-temp\n');
  const errors = validateAdrDir(dir).errors.map((e) => `${e.file}: ${e.message}`).join('\n');
  assert.match(errors, /0002-testing\.md: testing\.drivers は 0\.5\.0 で外した/);
  assert.match(errors, /0002-testing\.md: testing\.db は 0\.5\.0 で外した/);
});

test('arch_test の from / to の glob に、読めない書き方 (?・[...]・先頭の !) があれば誤り。波括弧の並びは読める', () => {
  const withGlob = (from) => [adr('0001-tiers.md', tiersFm({ rules: [{ scope: 'common', text: 't', arch_test: { from, to: 'b/**', effect: 'forbid', level: 'tier' } }, { scope: 'tier:backend', text: 'l', arch_test: { from: 'a/**', to: 'c/**', effect: 'forbid', level: 'layer' } }] }))];
  assert.deepEqual(ruleCoverageErrors(withGlob('apps/api/src/{domain,usecase}/**')), []);
  for (const g of ['apps/api/src/[du]*/**', 'apps/?/src/**', '!apps/api/**']) {
    assert.ok(ruleCoverageErrors(withGlob(g)).some((e) => /arch_test\.from の glob に、読めない書き方がある/.test(e.message)), g);
  }
});
