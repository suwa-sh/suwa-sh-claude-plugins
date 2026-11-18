'use strict';
// 開発ルールは、決定の記録の rules と、どの言語・どの構成でも同じひな形だけから作る (0.5.0)。
// 0.5.0 の途中までは、ひな形の言語ごとに違う所を言語の組の断片 (d2-common/profiles/<組>/rules.md) で埋めていた。
// 断片の文 (単体テストの置き場、整形器を直接回す、契約テストは機械生成、など) が決定の記録と食い違ったので、断片を読むのをやめた。
// 言語に固有の決まりは、決定の担当が決定の記録の rules に書き、「決定ごとのルール」に出る。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const script = path.join(SKILLS, 'd2-foundation/scripts/genRules.js');
const G = require(script);
const TEMPLATES = path.join(SKILLS, 'd2-foundation/references/rule-templates');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'd2-rules-prof-'));
/** ティア構成の ADR (と、渡せば機械チェックの ADR・依存の向きの決まり) を置いて、開発ルールを作る。{ファイル名: 本文 (basis の行を除く)} */
function generate(tiers, { checks = null, archRule = null, extraRules = [] } = {}) {
  const root = tmp();
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  const arch = archRule ? [`  - scope: "tier:${archRule.kind}"`, '    text: "domain は repository に依存しない。"', `    arch_test: {from: "${archRule.dir}/src/domain/**", to: "${archRule.dir}/src/repository/**", effect: forbid, level: layer}`] : [];
  const plain = extraRules.flatMap((r) => [`  - scope: "${r.scope}"`, `    text: ${JSON.stringify(r.text)}`]);
  const rules = arch.length || plain.length ? ['rules:', ...arch, ...plain] : [];
  w('docs/adr/0001-tiers.md', ['---', 'id: "0001"', 'title: ティア構成', 'status: accepted', 'scope: [system]', 'tiers:', ...tiers.map((t) => `  - ${JSON.stringify(t)}`), ...rules, '---', '', '# ティア構成', ''].join('\n'));
  if (checks) w('docs/adr/0002-checks.md', ['---', 'id: "0002"', 'title: 機械チェック', 'status: accepted', 'scope: [system]', `checks: ${JSON.stringify(checks)}`, '---', '', '# 機械チェック', ''].join('\n'));
  execFileSync(process.execPath, [script, '--cwd', root, '--adr', 'docs/adr', '--out', 'docs/rules'], { encoding: 'utf8' });
  const out = {};
  for (const f of fs.readdirSync(path.join(root, 'docs/rules')).sort()) out[f] = fs.readFileSync(path.join(root, 'docs/rules', f), 'utf8').split('\n').slice(1).join('\n');
  return out;
}
const all = (files) => Object.values(files).join('\n');
// 特定の言語の道具・置き場 (どのひな形にも、どの構成の出力にも出さない)
const LANGUAGE_WORDS = /vitest|biome|pglite|\.test\.ts|\bapps\/|tracer|dependency-cruiser|\btsx\b|supertest|packages\/contracts|\bbats\b|shfmt|shellcheck|test-app|npm run/;
const MARKERS = /<!-- \/?(?:profile|profiles|profiles-when-mixed|fragment)[: ]/;
const templates = () => fs.readdirSync(TEMPLATES).filter((n) => n.endsWith('.md'));

test('ひな形: 言語の組の断片を差し込む印が無く、特定の言語の道具・置き場を書かない', () => {
  for (const f of templates()) {
    const t = fs.readFileSync(path.join(TEMPLATES, f), 'utf8');
    assert.doesNotMatch(t, MARKERS, `${f}: 印が残っている`);
    assert.doesNotMatch(t, LANGUAGE_WORDS, `${f}: 特定の言語の道具・置き場`);
  }
  // 生成器は、言語の組を読まない
  const src = fs.readFileSync(script, 'utf8');
  assert.doesNotMatch(src, /require\([^)]*lib\/profiles/);
  for (const name of ['loadFragments', 'profileScope', 'applyProfileSlots']) assert.equal(name in G, false, `${name} は外した`);
});

test('TypeScript の構成の開発ルール (golden): ひな形と決定の記録の rules だけでできている (basis の行を除いて比べる)', () => {
  // golden は、tests/distillery2/d2-foundation/fixtures/adr を今の生成器に渡した出力。ひな形を変えたら、意図して作り直す
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/rules-typescript.golden.json'), 'utf8'));
  const root = tmp();
  fs.cpSync(path.join(__dirname, 'fixtures/adr'), path.join(root, 'docs/adr'), { recursive: true });
  execFileSync(process.execPath, [script, '--cwd', root, '--adr', 'docs/adr', '--out', 'docs/rules'], { encoding: 'utf8' });
  const out = {};
  for (const f of fs.readdirSync(path.join(root, 'docs/rules')).sort()) out[f] = fs.readFileSync(path.join(root, 'docs/rules', f), 'utf8').split('\n').slice(1).join('\n');
  assert.deepEqual(out, golden);
});

test('どの言語の構成でも、決まった文は同じ (ティアの言語を変えても、開発ルールは 1 バイトも変わらない)', () => {
  const tiersOf = (lang) => [{ id: 'facade', dir: 'facade', kind: 'cli', lang }, { id: 'api', dir: 'services/api', kind: 'backend', lang }];
  const base = generate(tiersOf('bash'));
  assert.deepEqual(Object.keys(base), ['common.md', 'index.md', 'testing.md', 'tier-backend.md', 'tier-cli.md']);
  for (const lang of ['typescript', 'go', 'python']) assert.deepEqual(generate(tiersOf(lang)), base, lang);
  assert.doesNotMatch(all(base), LANGUAGE_WORDS);
  assert.doesNotMatch(all(base), MARKERS);
});

test('試行で決定の記録と食い違った文が出ない: 契約テストは機械生成・単体テストの置き場の決め打ち・整形器を直接回す・自前で DB を起こす・skip の環境変数', () => {
  const out = generate([{ id: 'tool', dir: 'tool', kind: 'cli', lang: 'bash' }]);
  const text = all(out);
  assert.doesNotMatch(text, /機械生成|契約テストは生成物|手で書かない/, '契約テストは担当が書く');
  assert.doesNotMatch(text, /test\/<レイヤ>|src\/\*\*\/\*\.test/, '単体テストの置き場は決定の記録が決める');
  assert.doesNotMatch(text, /`shfmt -w|biome format|`format_check` \/ `lint`/, '整形は qlty で行う (整形器を直接回さない)');
  assert.doesNotMatch(text, /テストが自前で起動・破棄/, 'テスト用の DB は、実行設定のコマンドで用意する');
  assert.doesNotMatch(text, /明示 skip の環境変数/, '飛ばすための環境変数は決めていない');
  assert.doesNotMatch(text, /コミットは d2-run のみ/);
  assert.doesNotMatch(text, /契約のコマンド 1 つにつき 1 つ|使い方を標準エラーに出し/, 'コマンドライン型の入口と誤りの文の形は、契約と決定の記録が決める');
  // 代わりに出る文
  assert.match(out['common.md'], /整形は `qlty fmt <自分が変えたファイル>` で行う。\*\*`qlty check --fix` は使わない\*\*/);
  assert.match(out['common.md'], /リポ全体の検査は `commands\.format` \(整形\)・`commands\.quality` \(lint と SAST\)・`commands\.secrets` \(秘密情報\)/);
  assert.deepEqual([...out['common.md'].matchAll(/^(\d+)\. \*\*([^*]+)\*\*/gm)].map((m) => `${m[1]} ${m[2]}`), ['1 契約から作るコードの直接編集禁止', '2 仕様を実装側で曲げない', '3 整形・lint・セキュリティの検査を通過する', '4 Conventional Commits']);
  assert.match(out['testing.md'], /\| ④ \| 単体 \| [^|]+ \| 決定の記録が決めた置き場 \(`\.distillery\/config\.yaml` の `tiers\[\]\.unit_tests`\) \| unit \|/);
  assert.match(out['testing.md'], /\| ③ \| 契約 \| 契約 \(OpenAPI \/ AsyncAPI \/ RDB \/ コマンド\) の要素ごとに書く \(テストの名前に要素の ID を入れる\) \| 決定の記録が決めた置き場 [^|]*\| contract \|/);
  assert.match(out['testing.md'], /\| ① \| 受入 \| [^|]+ \| 決定の記録が決めたシナリオの置き場 \(`\.distillery\/config\.yaml` の `testing\.scenarios`。/);
  assert.match(out['testing.md'], /契約テストは担当が書く。基盤の担当が、基盤の時点の要素の分を書く。機能の担当が、機能が足した・変えた要素の分を書く・直す。/);
  assert.match(out['testing.md'], /実装がまだ無い要素 \(コマンド・operation・メッセージ\) の契約テストは、中身を全部書いて保留にする。保留は、要素のまとまり \(外側\) に付ける。/);
  assert.match(out['testing.md'], /DB の契約テストは、渡された接続先 .* の DB を契約と照合するだけにする。自分で DB を起こさない・移行を流さない/);
  assert.match(out['testing.md'], /テスト用の DB のコマンド \(`\.distillery\/config\.yaml` の `test_db`: 空の DB を用意する・移行を流す\)/);
  assert.match(out['testing.md'], /環境不足は fail にする \(暗黙 skip 禁止\)。接続先の環境変数が無いときも、飛ばさずに落とす。/);
  // 決まった文と決定の記録が食い違うときの優先
  for (const f of ['common.md', 'testing.md', 'index.md']) assert.match(out[f], /食い違うときは、決定ごとのルール/, f);
  // 共通: ブランチ戦略と配備は、どの構成でも同じ方針 (選ばせない)
  assert.match(out['common.md'], /\*\*ブランチは GitHub flow\*\*: 機能ごとに作業ブランチを切り、PR を作り、CI .* が通ってから main に取り込む/);
  assert.match(out['common.md'], /\*\*配備 \(CD\) はこのリポの範囲外\*\*: 配備の定義と実行は別のリポが持つ/);
});

test('言語に固有の決まりは、決定の記録の rules に書けば「決定ごとのルール」に出る', () => {
  const out = generate([{ id: 'tool', dir: 'tool', kind: 'cli', lang: 'bash' }], {
    extraRules: [{ scope: 'testing', text: '単体テストは tool/test/unit/ の下に置き、bats で書く。' }, { scope: 'common', text: '整形は shfmt (qlty fmt) で行う。' }],
  });
  assert.match(out['testing.md'], /^- 単体テストは tool\/test\/unit\/ の下に置き、bats で書く。$/m);
  assert.match(out['common.md'], /^- 整形は shfmt \(qlty fmt\) で行う。$/m);
  // 決まった文の側には出ない (決定ごとのルールの節より前)
  const fixed = out['testing.md'].slice(0, out['testing.md'].indexOf('## 決定ごとのルール'));
  assert.doesNotMatch(fixed, /bats/);
});

test('依存の向きの表の前置きは、機械チェックの決定が選んだ道具で決まる (ティアのひな形は道具の名前を持たない)', () => {
  const tiers = [{ id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' }];
  const archRule = { kind: 'cli', dir: 'facade' };
  const text = generate(tiers, { archRule, checks: { repo: { arch: { cmd: 'bash scripts/arch-check.sh' } } } })['tier-cli.md'];
  assert.match(text, /^## 依存の向き$/m);
  assert.match(text, /違反は静的ゲート \(決定の記録が決めた検査のコマンド\) で落ちる。/);
  assert.match(generate(tiers, { archRule, checks: { repo: { arch: 'dependency-cruiser' } } })['tier-cli.md'], /違反は静的ゲート \(dependency-cruiser\) で落ちる。/);
  assert.match(text, /機械で検査するかどうかは、機械チェックの決定が決める \(「依存の向き」の表の前置きに出る\)/);
  const none = generate(tiers, { archRule, checks: { repo: { arch: 'none' } } })['tier-cli.md'];
  assert.match(none, /この構成は、依存の向きを機械で検査しない/);
  assert.doesNotMatch(none, /アーキテストが強制/);
});

test('コマンドライン型のティアのひな形は、入口・引数・終了コード・標準出力と標準エラー・設定ファイル・テストのしかたを、言語を問わずに決める (契約と決定の記録が別の形を決めていれば、そちらが正)', () => {
  const tpl = fs.readFileSync(path.join(TEMPLATES, 'tier-cli.md'), 'utf8');
  assert.deepEqual([...tpl.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['入口', '引数', '終了コード', '標準出力と標準エラー', '設定ファイルと環境変数', 'テストのしかた']);
  assert.match(tpl, /この下の節は、契約と決定の記録が決めていないときの既定である。/);
  assert.match(tpl, /入口の置き場・名前・分け方 \(コマンドごとに入口を分けるか、1 つの入口をサブコマンドで分けるか\) は、契約と決定の記録のとおりにする/);
  assert.match(tpl, /失敗の種類ごとの番号は契約の `exit_codes` のとおりにし、番号の意味を実装で足さない・変えない/);
  assert.match(tpl, /結果のデータは標準出力、ログ・診断・進み具合・誤りの文は標準エラーに分ける/);
  assert.match(tpl, /黙って既定値で進めない/);
  assert.match(tpl, /コマンドを子プロセスで起動し、終了コード・標準出力・標準エラーを見る/);
  assert.doesNotMatch(tpl, /\.ts\b|\.sh\b|npm /);
});

test('取り込みの方式 (決定の記録の delivery) が local なら、共通ルールに「PR を作り、CI が通ってから」と書かない (手元で取り込む決まりを書く)。pr と無指定は今までどおり', () => {
  const tiers = [{ id: 'backend', kind: 'backend', lang: 'go', dir: 'apps/backend-api' }];
  const withDelivery = (delivery) => {
    const root = tmp();
    const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    w('docs/adr/0001-tiers.md', ['---', 'id: "0001"', 'title: ティア構成', 'status: accepted', 'scope: [system]', ...(delivery ? [`delivery: ${delivery}`] : []), 'tiers:', ...tiers.map((t) => `  - ${JSON.stringify(t)}`), '---', '', '# ティア構成', ''].join('\n'));
    execFileSync(process.execPath, [script, '--cwd', root, '--adr', 'docs/adr', '--out', 'docs/rules'], { encoding: 'utf8' });
    return fs.readFileSync(path.join(root, 'docs/rules/common.md'), 'utf8');
  };
  const local = withDelivery('local');
  assert.doesNotMatch(local, /PR を作り/);
  assert.doesNotMatch(local, /GitHub flow/);
  assert.match(local, /\*\*取り込みは手元で行う\*\*: 機能ごとに作業ブランチを切り、ゲートと一括チェック \(`node scripts\/check\.mjs --mode ci`\) が通ってから、手元で main を早送りして取り込む。PR は作らない。/);
  assert.match(local, /\*\*配備 \(CD\) はこのリポの範囲外\*\*/);
  assert.doesNotMatch(local, /<!-- rules:delivery -->/);
  for (const d of ['pr', null]) {
    const pr = withDelivery(d);
    assert.match(pr, /\*\*ブランチは GitHub flow\*\*: 機能ごとに作業ブランチを切り、PR を作り、CI .* が通ってから main に取り込む。main へ直接 push しない。/);
    assert.doesNotMatch(pr, /取り込みは手元で行う|<!-- rules:delivery -->/);
  }
});
