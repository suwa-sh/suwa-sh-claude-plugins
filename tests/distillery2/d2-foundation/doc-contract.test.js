'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SKILL = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation');
const skillMd = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');

test('SKILL.md has correct name', () => {
  assert.ok(/^name:\s*d2-foundation\s*$/m.test(skillMd), 'name field wrong');
});

test('SKILL.md drops v1 concepts', () => {
  for (const banned of ['docs/impl', 'events/', 'latest/', 'ティア BDD', 'tier BDD']) {
    assert.ok(!skillMd.includes(banned), `SKILL.md still mentions "${banned}"`);
  }
});

test('SKILL.md relative reference links resolve', () => {
  const links = [...skillMd.matchAll(/\]\((references\/[^)]+|\.\.\/[^)]+)\)/g)].map(m => m[1]);
  assert.ok(links.length >= 5, 'expected several reference links');
  for (const link of links) {
    const target = link.endsWith('/') ? link.slice(0, -1) : link;
    assert.ok(fs.existsSync(path.resolve(SKILL, target)), `broken link: ${link}`);
  }
});

test('SKILL.md is within length budget', () => {
  assert.ok(skillMd.split('\n').length <= 500, 'SKILL.md exceeds 500 lines');
});

test('rule templates: testing.md uses 4 layers, no tier BDD as a layer', () => {
  const testing = fs.readFileSync(path.join(SKILL, 'references/rule-templates/testing.md'), 'utf8');
  for (const layer of ['受入', 'UC BDD', '契約', '単体']) assert.ok(testing.includes(layer), `missing layer ${layer}`);
  assert.ok(!/ティア BDD/.test(testing) && !/tier BDD/.test(testing), 'tier BDD present as a layer');
});

test('基盤の決めごと: 決定の記録に無い細部は担当が決めて文書に記録し、決定へ返すのは食い違いと判断が分かれるものだけ。線の正本は handoff.md の 1 か所で、後の段が文書を読む', () => {
  const read = (rel) => fs.readFileSync(path.resolve(SKILL, '..', rel), 'utf8');
  // 担当の手順書: 文書の置き場と形、引き継ぎファイルとの対応、直すときは同じ文書を直す
  assert.match(skillMd, /\| 10 \| 基盤の決めごとの文書 \| — \| [^|]*`docs\/foundation\/conventions\.md` に記録する/);
  assert.match(skillMd, /## 基盤の決めごと\n/);
  assert.match(skillMd, /\| 後の段が頼る \([^|]*\) \| 決めて作り、文書に 1 件として記録する。課題にしない \|/);
  assert.match(skillMd, /- 引き継ぎファイルの `decisions` の各件に `convention` を書く: 文書に記録した件は、その見出しの ID \(`F1`\)。後の段が頼らない件は `none`/);
  assert.match(skillMd, /\*\*同じ文書の該当の件を直す\*\* \(追記だけにしない。古い決めごとを残さない。無くなった決めごとは件ごと消す\)/);
  assert.match(skillMd, /checkFoundation\.js --base <派遣文に添えてある commit> --handoff <自分の引き継ぎファイル> --cwd <repo>/);
  assert.doesNotMatch(skillMd, /進行役が、決定の差分で開発ルールへ戻す/, '後の段が頼る決めごとを、すべて決定への課題にする文は消えた');
  const build = read('d2-foundation/references/build-items.md');
  assert.match(build, /左の列の項目が決定の記録に無いときは、いちばん小さい作りで進め、基盤の決めごとの文書に記録する \(決定への課題にしない\)。/);
  assert.doesNotMatch(build, /引き継ぎファイルの `upstream_issues` に戻し先 `decide` で書く。\n機能の担当が同じ所で迷わないように/);
  // 線の正本
  const handoff = read('d2-common/references/handoff.md');
  const line = handoff.slice(handoff.indexOf('## 基盤の担当が決定へ返す線'), handoff.indexOf('## 反証して直す派遣のとき'));
  assert.match(line, /1\. \*\*食い違う\*\*: 決定の記録・開発ルール・契約・実行設定のどれかと両立しない/);
  for (const k of ['利用者に見えるふるまいが変わる', '認可・秘密情報・データの持ち方に関わる', '費用がかかる道具やサービスを足す', '後から変えると、既にある機能を作り直すことになる']) assert.ok(line.includes(`   - ${k}`), k);
  assert.match(line, /どちらにも当たらないものは、決めて作る。後の段が頼るものは、基盤の決めごとの文書 \(`docs\/foundation\/conventions\.md`\) に記録する \(課題にしない\)。/);
  assert.match(line, /この文書で決まっていることを「決まっていない」と扱わない/);
  // 後の段が読む (読むものの節は、入出力の正本とも照合される)
  for (const rel of ['d2-implement/references/precheck.md', 'd2-implement/references/scaffold.md', 'd2-implement/references/tier-impl.md', 'd2-implement/references/integrate.md', 'd2-verify/SKILL.md', 'd2-verify/references/viewpoints.md']) {
    assert.ok(read(rel).includes('`docs/foundation/conventions.md`'), `${rel} が基盤の決めごとの文書を読む`);
  }
  assert.match(read('d2-implement/references/precheck.md'), /基盤の決めごとの文書で決まっていることは、決まっているものとして扱う \(ADR に無いことを理由に課題にしない\)。/);
  const points = read('d2-common/references/review-points.md');
  assert.match(points, /\{id: P4, name: 基盤の決めごと, look: [^}]*この文書で決まっている細部は「ADR に無い」ことを理由に指摘しない\}/);
  assert.match(points, /\{id: P3, name: 決めずに残した点, look: [^}]*そこで決まっている細部は決定の不足として指摘しない\}/);
  // 文書の形の例が、検査の読み手 (lib/conventions.js) で読める
  const conv = require(path.resolve(SKILL, '../d2-common/scripts/lib/conventions.js'));
  const example = /```markdown\n([\s\S]*?)```/.exec(skillMd.slice(skillMd.indexOf('## 基盤の決めごと')))[1];
  const parsed = conv.parse(example);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.entries.map((e) => [e.id, e.stages]), [['F1', ['scaffold', 'tier']]]);
  assert.match(skillMd, new RegExp(conv.STAGES.map((x) => `\`${x}\``).join(' / ')), '頼る段に書ける値の一覧が、検査と同じ');
});

test('共通の画面部品: 足りない部品は、画面のティアの担当が機能の中で新しいファイルとして足す。既にある部品を変えるものだけ基盤へ返す。検査・点検・検証・レビューの文が同じ線を言う', () => {
  const read = (rel) => fs.readFileSync(path.resolve(SKILL, '..', rel), 'utf8');
  const rule = read('d2-foundation/references/rule-templates/tier-frontend.md');
  assert.match(rule, /- \*\*足りない部品は、機能の中で `packages\/ui\/` に新しいファイルとして足す\*\* \(部品と、その story。前のステップの課題にしない\)。/);
  assert.match(rule, /- \*\*既にある部品は変えない・消さない\*\* \(`packages\/ui\/\.imported\.yaml` の一覧のファイル、入口、`package\.json`\)。既にある部品のふるまい・見た目・引数・variant を変える必要があるときは、前のステップの課題 \(戻し先 foundation\) にする。/);
  assert.doesNotMatch(rule, /不足コンポーネント・不足 variant は自作せず、design への変更要求を経由する/);
  const tier = read('d2-implement/references/tier-impl.md');
  assert.match(tier, /- 画面のティアだけ: `packages\/ui\/\*\*` に、足りない部品を\*\*新しいファイルとして足す\*\*/);
  assert.match(tier, /\*\*足りない部品\*\* \(画面を組むのに要る部品・variant が `packages\/ui\/` に無い\) は、課題にせず、この機能の中で足す:/);
  assert.match(tier, /既にある部品そのもののふるまい・見た目・引数を変えないと解けないときだけ、引き継ぎファイルの `upstream_issues` に戻し先 `foundation` で書く/);
  assert.match(tier, /`docs\/design\/\*\*` \(画面部品の見本と `screens\.yaml`\) は触らない/);
  assert.match(read('d2-implement/references/precheck.md'), /\*\*足りない画面部品\*\* \([^)]*\) も課題にしない。画面のティアの担当が、機能の中で新しいファイルとして足す。/);
  // 進行役: tier の受理で、足すだけを機械で確かめる (違反は差し戻し)
  const uc = read('d2-run/references/stage-uc.md');
  assert.match(uc, /`node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js --ui --base <base_head>` が exit 0/);
  assert.match(uc, /exit 1 なら、出たファイルを添えて画面のティアを再派遣する[^\n]*課題にはしない \(差し戻しである\)。/);
  // 検証役と実装のレビュー: 共通の置き場に足した部品は「自作」と指摘しない。役割が重なる部品は指摘する
  assert.match(read('d2-verify/references/viewpoints.md'), /「足りない部品を自作している」と指摘しない。足した部品が、既にある部品と役割が重なるとき \(既にある部品で組める\) は指摘する。/);
  assert.match(read('d2-common/references/review-points.md'), /新しいファイルとして足した部品は「自作」として指摘しない。足した部品が既にある部品と役割が重なるときと、部品をティアのフォルダの中に自作しているときは指摘する\}/);
  // 見本へ戻す手順は 1 つ: 画面部品を直す担当を派遣する前の --adopt
  assert.match(read('d2-run/references/stage-requirements.md'), /- `design`: 派遣の前に `node <skills>\/d2-foundation\/scripts\/importUi\.js --from docs\/design\/storybook-app --adopt --cwd \.` を回す/);
  assert.match(read('d2-run/references/routing.md'), /`importUi\.js --from docs\/design\/storybook-app --adopt --cwd \.` で、機能が足した部品を見本へ写す/);
  assert.match(read('d2-foundation/references/scripts.md'), /\| 足した部品の一覧 \| `node <skills>\/d2-foundation\/scripts\/importUi\.js --list-added --cwd <repo>`/);
  assert.match(read('d2-design/references/design/feedback.md'), /items に `機能が足した部品を見本へ写した: <一覧>` の行があるとき:/);
});
