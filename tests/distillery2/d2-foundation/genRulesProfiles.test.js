'use strict';
// 開発ルールのひな形の、言語ごとの出し分け (0.5.0)。
// ひな形の中の言語ごとに違う所は、ティアの言語の組の断片 (d2-common/profiles/<組>/rules.md) で埋める。
// TypeScript の組だけのリポの出力は 0.4.0 までと 1 バイトも変えない。bash の組だけのリポには TypeScript の道具の話を出さない。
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
function generate(tiers, { checks = null, archRule = null } = {}) {
  const root = tmp();
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  const rules = archRule ? ['rules:', `  - scope: "tier:${archRule.kind}"`, '    text: "domain は repository に依存しない。"', `    arch_test: {from: "${archRule.dir}/src/domain/**", to: "${archRule.dir}/src/repository/**", effect: forbid, level: layer}`] : [];
  w('docs/adr/0001-tiers.md', ['---', 'id: "0001"', 'title: ティア構成', 'status: accepted', 'scope: [system]', 'tiers:', ...tiers.map((t) => `  - ${JSON.stringify(t)}`), ...rules, '---', '', '# ティア構成', ''].join('\n'));
  if (checks) w('docs/adr/0002-checks.md', ['---', 'id: "0002"', 'title: 機械チェック', 'status: accepted', 'scope: [system]', `checks: ${JSON.stringify(checks)}`, '---', '', '# 機械チェック', ''].join('\n'));
  execFileSync(process.execPath, [script, '--cwd', root, '--adr', 'docs/adr', '--out', 'docs/rules'], { encoding: 'utf8' });
  const out = {};
  for (const f of fs.readdirSync(path.join(root, 'docs/rules')).sort()) out[f] = fs.readFileSync(path.join(root, 'docs/rules', f), 'utf8').split('\n').slice(1).join('\n');
  return out;
}
const all = (files) => Object.values(files).join('\n');
const TS_WORDS = /vitest|biome|pglite|\.test\.ts|\bapps\/|tracer|dependency-cruiser|packages\/ui|\btsx\b|supertest|packages\/contracts` \/ 契約 bundle/;
const MARKERS = /<!-- \/?(?:profile|profiles|profiles-when-mixed|fragment)[: ]/;

test('TypeScript の組だけのリポの開発ルールは、0.4.0 までの出力と 1 バイトも違わない (basis の行を除いて golden と比べる)', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/rules-typescript.golden.json'), 'utf8'));
  // golden は、0.4.0 の生成器 (この変更の前の commit) に同じ ADR を渡して作った。0.5.0 で、実行の記録 (計装) を前提にした worker の 1 行を外し、
  // 共通のひな形に「取り込みと配備」(GitHub flow・配備は範囲外) を足し、契約から作るコード・契約テストの節の題・移行ファイルの文を、担当が書く形に合わせた
  const root = tmp();
  fs.cpSync(path.join(__dirname, 'fixtures/adr'), path.join(root, 'docs/adr'), { recursive: true });
  execFileSync(process.execPath, [script, '--cwd', root, '--adr', 'docs/adr', '--out', 'docs/rules'], { encoding: 'utf8' });
  const out = {};
  for (const f of fs.readdirSync(path.join(root, 'docs/rules')).sort()) out[f] = fs.readFileSync(path.join(root, 'docs/rules', f), 'utf8').split('\n').slice(1).join('\n');
  assert.deepEqual(out, golden);
});

test('bash のティアだけのリポの開発ルールに、TypeScript の道具の話が出ない。bash の道具 (bats・shfmt・shellcheck・文字ベースの検査) で書かれる', () => {
  const out = generate([{ id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' }, { id: 'ops', dir: 'ops', kind: 'cli', lang: 'sh' }], { archRule: { kind: 'cli', dir: 'facade' }, checks: { repo: { arch: 'text' } } });
  assert.deepEqual(Object.keys(out), ['common.md', 'index.md', 'testing.md', 'tier-cli.md']);
  assert.doesNotMatch(all(out), TS_WORDS);
  assert.doesNotMatch(all(out), MARKERS, '印が出力に残らない');
  // 共通: 画面部品の決まり (typescript の組の断片) が出ず、番号が飛ばない
  assert.deepEqual([...out['common.md'].matchAll(/^(\d+)\. \*\*([^*]+)\*\*/gm)].map((m) => `${m[1]} ${m[2]}`), ['1 契約型の直接編集禁止', '2 仕様を実装側で曲げない', '3 formatter / linter / SAST を通過する', '4 Conventional Commits']);
  assert.match(out['common.md'], /`format_check` \(shfmt\) \/ `lint` \(shellcheck\) \/ `build` \(`bash -n` の構文の検査\)/);
  assert.match(out['common.md'], /\*\*`qlty check --fix` は使わない\*\*/);
  // テスト: 単体テストの置き場と命名は bats。契約テストと DB は言語を問わない書き方
  assert.match(out['testing.md'], /\| ④ \| 単体 \| [^|]+ \| `<ティアのフォルダ>\/test\/<レイヤ>\/\*\.bats` \(bats。実装 `src\/` とは別のフォルダ\) \| unit \|/);
  assert.match(out['testing.md'], /bats では `@test "貸出登録_在庫が0の場合_貸出不可エラーを返すこと" \{ … \}` と書く。/);
  assert.match(out['testing.md'], /\| ③ \| 契約 \| 契約 \(OpenAPI \/ AsyncAPI \/ RDB \/ コマンド\) の要素ごとに書く \(テストの名前に要素の ID を入れる\) \| 決定の記録が決めた置き場 [^|]*\| contract \|/);
  assert.match(out['testing.md'], /DB の契約テストは、渡された接続先 .* の DB を契約と照合するだけにする。自分で DB を起こさない・移行を流さない/);
  assert.match(out['testing.md'], /テスト用の DB のコマンド \(`\.distillery\/config\.yaml` の `test_db`: 空の DB を用意する・移行を流す\)/);
  assert.doesNotMatch(all(out), /機械生成|契約テストは生成物/, '契約テストは担当が書く (0.5.0)');
  // 共通: ブランチ戦略と配備は、どの構成でも同じ方針 (選ばせない)
  assert.match(out['common.md'], /\*\*ブランチは GitHub flow\*\*: 機能ごとに作業ブランチを切り、PR を作り、CI .* が通ってから main に取り込む/);
  assert.match(out['common.md'], /\*\*配備 \(CD\) はこのリポの範囲外\*\*: 配備の定義と実行は別のリポが持つ/);
  assert.doesNotMatch(out['testing.md'], /のティアの単体テスト/, '組が 1 つのときは、言語ごとの節を足さない');
  // ティア: 依存の向きの検査は文字ベース (表の前置きも)
  assert.match(out['tier-cli.md'], /アーキテスト \(文字ベースの検査 `scripts\/arch-text-check\.mjs`\) が正/);
  assert.match(out['tier-cli.md'], /違反は静的ゲート \(文字ベースの検査 `scripts\/arch-text-check\.mjs`\) で落ちる。/);
});

test('コマンドライン型のティアのひな形は、入口・引数・終了コード・標準出力と標準エラー・設定ファイル・テストのしかたを、言語を問わずに決める', () => {
  const tpl = fs.readFileSync(path.join(TEMPLATES, 'tier-cli.md'), 'utf8');
  assert.deepEqual([...tpl.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['入口', '引数', '終了コード', '標準出力と標準エラー', '設定ファイルと環境変数', 'テストのしかた']);
  assert.match(tpl, /失敗の種類ごとの番号は契約の `exit_codes` のとおりにし、番号の意味を実装で足さない・変えない/);
  assert.match(tpl, /結果のデータは標準出力、ログ・診断・進み具合・誤りの文は標準エラーに分ける/);
  assert.match(tpl, /黙って既定値で進めない/);
  assert.match(tpl, /コマンドを子プロセスで起動し、終了コード・標準出力・標準エラーを見る/);
  // 既定の文 (印の間) にも、特定の言語の道具を書かない
  assert.doesNotMatch(tpl, /vitest|biome|bats|shellcheck|\.ts\b|\.sh\b|npm /);
  // TypeScript のコマンドライン型のティアでも同じ節が出る (依存の向きの検査だけ組で変わる)
  const ts = generate([{ id: 'tool', kind: 'cli', lang: 'typescript' }])['tier-cli.md'];
  assert.match(ts, /^## 終了コード$/m);
  assert.match(ts, /アーキテスト \(`\.dependency-cruiser\.cjs`\) が正/);
});

test('言語が混ざるリポ: 言語を問わない既定の文になり、テストの決まりの末尾に言語ごとの節が並ぶ。ティアごとのファイルは、その種類のティアの組で決まる', () => {
  const out = generate([{ id: 'frontend', kind: 'frontend', lang: 'typescript' }, { id: 'facade', dir: 'facade', kind: 'cli', lang: 'bash' }]);
  assert.doesNotMatch(all(out), MARKERS);
  assert.match(out['common.md'], /^2\. \*\*共通 UI 部品は `packages\/ui\/` のみ使用\*\*/m, '画面部品の決まりは、typescript の組のティアがあれば出る');
  assert.match(out['common.md'], /整形は、自ティアの `format_check` の道具の書き換えのモードで、自分が変えたファイルにだけ行う/);
  assert.match(out['testing.md'], /\| ④ \| 単体 \| [^|]+ \| ティアの言語ごとの置き場 /);
  const sections = [...out['testing.md'].matchAll(/^## (.+のティアの単体テスト)$/gm)].map((m) => m[1]);
  assert.deepEqual(sections, ['TypeScript のティアの単体テスト', 'bash のティアの単体テスト'], 'ティア構成の ADR に出てきた順');
  assert.match(out['testing.md'], /`<ティアのフォルダ>\/src\/\*\*\/\*\.test\.ts`/);
  assert.match(out['testing.md'], /`<ティアのフォルダ>\/test\/<レイヤ>\/\*\.bats`/);
  assert.match(out['tier-cli.md'], /文字ベースの検査 `scripts\/arch-text-check\.mjs`/, 'cli のティアは bash だけ');
  assert.doesNotMatch(out['tier-cli.md'], TS_WORDS);
});

test('同梱の組が無い言語だけのリポ: 言語を問わない既定の文だけが出る (別の言語の道具に落とさない)', () => {
  const checks = { repo: { arch: 'none' }, tiers: { svc: { format: 'none', lint: 'none', build: 'none', test: { cmd: 'go test ./{dir}/...', files: ['**/*_test.go'] }, contract: 'none', security: ['sast'] } }, ci: { setup: [] } };
  const out = generate([{ id: 'svc', dir: 'services/svc', kind: 'worker', lang: 'go' }], { checks, archRule: { kind: 'worker', dir: 'services/svc' } });
  assert.doesNotMatch(all(out), TS_WORDS);
  assert.doesNotMatch(all(out), /bats|shfmt|shellcheck/);
  assert.doesNotMatch(all(out), MARKERS);
  assert.match(out['testing.md'], /ティアの言語ごとの置き場 \(機械チェックの決定の、単体テストのファイルの決まり\)/);
  assert.doesNotMatch(all(out), /トレース|実行の記録|計装/, '実行の記録 (計装) を前提にした決まりは出ない');
  assert.match(out['tier-worker.md'], /この構成は、依存の向きを機械で検査しない/);
});

test('applyProfileSlots: 印の 3 つの形。閉じていない印は誤り。番号付きの箇条書きは見出しごとに振り直す', () => {
  const tpl = ['# t', '1. a', '<!-- profiles:x -->', '<!-- profile:y -->', '3. 既定', '<!-- /profile -->', '## h', '5. b', '<!-- profiles-when-mixed:z -->'].join('\n');
  const frags = { p: { 't.x': ['2. px'], 't.y': ['3. py'], 't.z': ['pz'] }, q: { 't.z': ['qz'] } };
  const of = (n) => frags[n] || {};
  assert.equal(G.applyProfileSlots(tpl, 't', ['p'], of), ['# t', '1. a', '2. px', '3. py', '## h', '1. b'].join('\n'));
  assert.equal(G.applyProfileSlots(tpl, 't', ['q'], of), ['# t', '1. a', '2. 既定', '## h', '1. b'].join('\n'));
  assert.equal(G.applyProfileSlots(tpl, 't', ['p', 'q', null], of), ['# t', '1. a', '2. px', '3. 既定', '## h', '1. b', 'pz', '', 'qz'].join('\n'));
  assert.equal(G.applyProfileSlots(tpl, 't', [null], of), ['# t', '1. a', '2. 既定', '## h', '1. b'].join('\n'));
  assert.throws(() => G.applyProfileSlots('<!-- profile:y -->\nx', 't', ['p'], of), /対応する <!-- \/profile --> が無い/);
});

test('profileScope: 共通とテストは全ティア、ティアごとのファイルはその種類のティア。ティアの宣言が無ければ typescript', () => {
  const tiers = [{ id: 'a', kind: 'backend', lang: 'ts' }, { id: 'b', kind: 'cli', lang: 'bash' }, { id: 'c', kind: 'cli', lang: 'go' }, { id: 'd', kind: 'backend' }];
  assert.deepEqual(G.profileScope(tiers, 'common.md'), ['typescript', 'bash', null]);
  assert.deepEqual(G.profileScope(tiers, 'tier-backend.md'), ['typescript']);
  assert.deepEqual(G.profileScope(tiers, 'tier-cli.md'), ['bash', null]);
  assert.deepEqual(G.profileScope([], 'testing.md'), ['typescript']);
  assert.deepEqual(G.profileScope(tiers, 'tier-worker.md'), ['typescript']);
});

test('組の断片: 同梱の組の rules.md の断片は、どれもひな形の印に対応する (使われない断片・印の書き間違いを残さない)', () => {
  const slots = new Set();
  for (const f of fs.readdirSync(TEMPLATES).filter((n) => n.endsWith('.md'))) {
    for (const m of fs.readFileSync(path.join(TEMPLATES, f), 'utf8').matchAll(/^<!-- (?:profile|profiles|profiles-when-mixed):(\S+) -->$/gm)) slots.add(`${f.replace(/\.md$/, '')}.${m[1]}`);
  }
  assert.ok(slots.size >= 8, [...slots].join(', '));
  for (const name of ['typescript', 'bash']) {
    const frags = G.loadFragments(name);
    assert.ok(Object.keys(frags).length, `${name}: 断片がある`);
    for (const k of Object.keys(frags)) assert.ok(slots.has(k), `${name}: 断片 ${k} に対応する印がひな形に無い`);
  }
  assert.deepEqual(G.loadFragments('no-such-profile'), {});
});
