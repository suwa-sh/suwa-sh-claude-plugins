'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SKILL_DIR = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-contract');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const mdFiles = walk(SKILL_DIR).filter(f => f.endsWith('.md'));

test('SKILL.md の name は d2-contract (Agent Skills 仕様: ディレクトリ名と同じ)', () => {
  const text = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  assert.match(text, /^name:\s*d2-contract\s*$/m);
});

test('SKILL.md は 500 行以下 (Agent Skills 仕様の目安)', () => {
  const lines = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8').split('\n').length;
  assert.ok(lines <= 500, `SKILL.md は ${lines} 行`);
});

test('md は廃止概念 (_api-summary / legacy / specs/latest / events/ / arch-design.yaml) を含まない', () => {
  const forbidden = ['_api-summary', 'legacy', 'specs/latest', 'events/', 'arch-design.yaml'];
  for (const f of mdFiles) {
    const text = fs.readFileSync(f, 'utf8');
    for (const bad of forbidden) assert.ok(!text.includes(bad), `${path.relative(SKILL_DIR, f)} が "${bad}" を含む`);
  }
});

test('md の相対リンクはすべて実在する', () => {
  for (const f of mdFiles) {
    const text = fs.readFileSync(f, 'utf8');
    const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]).filter(l => !/^(https?:|#|\$\{)/.test(l));
    for (const link of links) {
      const target = path.resolve(path.dirname(f), link.split('#')[0]);
      assert.ok(fs.existsSync(target), `${path.relative(SKILL_DIR, f)} のリンク先が無い: ${link}`);
    }
  }
});

// --- 実地確認で報告された不明点の決まりを、文面で固定する ---
const readSkill = rel => fs.readFileSync(path.join(SKILL_DIR, rel), 'utf8');
const PLUGIN_SKILLS = path.resolve(SKILL_DIR, '..');
// 契約テストの決まりは、契約・基盤・機能の担当が読むので、共通の定義に置く (0.5.0)
const readRules = () => fs.readFileSync(path.join(PLUGIN_SKILLS, 'd2-common/references/contract-tests.md'), 'utf8');

test('契約テストの決まり: query の書き方・テスト用データの用意・一意制約の確かめ方がある (契約テストは担当が書く。特定の言語の道具は書かない)', () => {
  const t = readRules();
  assert.match(t, /\*\*契約テストは担当が書く。\*\* distillery2 は生成しない。/);
  assert.match(t, /`query` は、引数名 → 値で書く/);
  assert.match(t, /値に知らない項目 \(`path` \/ `query` \/ `headers` \/ `fixture` \/ `expect` 以外\)/);
  assert.match(t, /契約テストは、例の `fixture` の名前を、提供するティアのテスト用の入口に渡す。/);
  // 外部レビューの指摘: 引数名の照合と、制約そのものの存在の確認
  assert.match(t, /契約に無い名前は `validateUcIndex\.js` が止める/);
  assert.match(t, /`style: deepObject` の引数は、`<名前>\[<項目>\]` の形で書く/);
  assert.match(t, /制約そのものの存在を、一意制約ごとにカタログで確かめる \(種類・列の並び・名前\)/);
  // DB の契約テストは、渡された DB を照合するだけ
  assert.match(t, /\| DB を用意しない \| 契約テストは、DB を起こさない・作り直さない・移行を流さない。接続先が無ければ、飛ばさずに落とす \|/);
  assert.match(t, /\| 移行ファイル \| 契約から作り直さない。担当が、移行ファイルを足す \(足すだけで、main に入ったものは書き換えない\) \|/);
  // 共通の決まり: 名前に要素の ID、保留は外側
  assert.match(t, /\| 名前に要素の ID \| テストの名前に、要素の ID \(operationId、メッセージの名前、表の名前、コマンドの ID\) を入れる。/);
  assert.match(t, /\| 保留 \| 実装がまだ無い要素は、中身を全部書いて保留にする。保留は、要素のまとまり \(外側\) に付ける。「実行せずに飛ばす」印は使わない \|/);
  assert.doesNotMatch(t, /closeTestApps|createTestApp|test-app\.ts|vitest|supertest|pglite|it\.todo/);
  // ゲートの照合の決まりは、ゲートの実装と合う
  const gates = fs.readFileSync(path.join(PLUGIN_SKILLS, 'd2-common/scripts/runGates.js'), 'utf8');
  assert.match(gates, /passed \(既定\)  通ったテストが 1 件以上/);
  assert.match(gates, /present        保留でもテストが 1 件以上ある \(基盤の受理/);
});

test('契約テストの決まり: 同じ status の例が 3 つ以上のときの expect の決まりが、検査の動き (例の組ごと) と同じ', () => {
  const t = readRules();
  assert.match(t, /検査は例の組ごとに見る。中身の違う相手のうち、`code` で見分けられない相手が 1 つでもある例に、`expect` を書く/);
  assert.match(t, /409 の例が 3 つあり、2 つが同じ `code`/);
  assert.doesNotMatch(t, /エラー応答で例ごとに `code` が違えば要らない/);
});

test('契約テストの決まり: テスト用データの宣言の置き場と、時計を固定するテスト用データの決まりがある', () => {
  const t = readRules();
  assert.match(t, /テスト用データは、それを使う operation の `x-test-fixtures` に宣言する/);
  assert.match(t, /文書直下の `x-test-fixtures` と `x-test-headers` は、全 UC の slice の `openapi` にそのまま入る/);
  assert.match(t, /現在時刻で応答が決まる例 .*は、テスト用データで時計を固定する/);
  assert.match(t, /`x-test-fixtures` の説明に、固定する現在時刻を書く/);
});

test('SKILL.md: basis の行を直す担当と直し方がある (分割ファイルはこのスキル。契約テストは担当が書くので、このスキルは basis を持たせない)', () => {
  const t = readSkill('SKILL.md');
  const i = t.indexOf('\n## basis の行\n');
  assert.ok(i >= 0, '「basis の行」の節が無い');
  const sec = t.slice(i, t.indexOf('\n## スクリプト\n'));
  assert.match(sec, /`uc-index\.yaml` の先頭の `# basis:` \| このスキル \|/);
  assert.doesNotMatch(sec, /生成器/, '契約テストとコードの生成器は、手順から呼ばない');
  assert.match(sec, /basis\.js stamp requirements=docs\/requirements adr=docs\/adr/);
  assert.match(sec, /\| mode=uc \| 手順 5 の先頭 \|/);
  assert.match(sec, /写し直し .*の後の呼び出しが、これにあたる/);
});

test('文書に任意の手順 (「してもよい」「必要に応じて」) を足していない: basis の行の節と、契約テストの決まり', () => {
  const skill = readSkill('SKILL.md');
  const sec = skill.slice(skill.indexOf('\n## basis の行\n'), skill.indexOf('\n## スクリプト\n'));
  assert.doesNotMatch(sec, /してもよい|必要に応じて|任意/);
  const t = readRules();
  assert.doesNotMatch(t, /してもよい|必要に応じて|任意/);
  for (const head of ['**テスト用データの宣言の置き場**', '**テスト用データの用意**', '**現在時刻で決まる例**', '**同じ status の返し分け**']) assert.ok(t.includes(head), `${head} が無い`);
});

test('契約の手順書: 契約テスト・契約から作るコード・移行ファイルを作らない。まとめの道具は、対象リポの node_modules から読む', () => {
  const t = readSkill('SKILL.md');
  assert.match(t, /bundle と UC ごとの slice は、スクリプトが決定論的に生成する。\n契約テスト・契約から作るコード・移行ファイルは、このスキルでは作らない。/);
  assert.match(t, /\| `mode=uc uc=<slug>` \| ④ UC の縦切り \| 1 UC 分の契約の差分を書き、slice を再生成する \|/);
  const scripts = t.slice(t.indexOf('\n## スクリプト\n'), t.indexOf('\n## 注意\n'));
  assert.deepEqual([...scripts.matchAll(/^\| `(\w+\.js)/gm)].map((m) => m[1]), ['compileContracts.js', 'compileRdbSchema.js', 'validateUcIndex.js', 'classifyContractChanges.js']);
  assert.match(t, /対象リポの node_modules から読む。契約のまとめ \(`compileContracts\.js`\) は distillery2 のスクリプトで、この 2 つは distillery2 の前提である/);
  assert.match(t, /bundle の道具を入れるのは、契約の骨格の担当[^\n]*入れてよいのは、この 2 つだけである。進行役は入れない/);
  const reg = readSkill('references/contract-registry.md');
  assert.match(reg, /契約テスト・契約から作るコード・移行ファイルは、distillery2 は作らない。担当が、決定の記録に従って書く。/);
  assert.doesNotMatch(reg, /組ごとの生成の足し方|`tests\[<組>\]`|bash の定数の名前/);
  // 生成器は、ファイルとしても持たない
  for (const f of ['genContractTests.js', 'genApiClient.js', 'genRdbDdl.js', 'lib/kindProfiles.js', 'lib/genUtil.js']) assert.ok(!fs.existsSync(path.join(SKILL_DIR, 'scripts', f)), f);
});
