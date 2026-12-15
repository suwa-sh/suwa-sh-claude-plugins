'use strict';
// 担当が読む手順書と入出力の正本に、特定の言語・道具・フォルダを直書きしない (0.5.0)。
// 手順書の本文は言語を問わない書き方にする。言語ごとの書き方は、対象リポの決定の記録が決め、開発ルールに出る (プラグインは、言語ごとの手引きを持たない。0.5.0)。
// 担当は手順書のとおりに動くので、TypeScript 前提の文が残ると、bash のティアで TypeScript のテストを書こうとする。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2');
const SKILLS = path.join(PLUGIN, 'skills');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

// 言語を問わない手順書 (担当の固定指示と、その入口)
const NEUTRAL_DOCS = [
  'skills/d2-implement/SKILL.md',
  'skills/d2-implement/references/precheck.md',
  'skills/d2-implement/references/scenario.md',
  'skills/d2-implement/references/scaffold.md',
  'skills/d2-implement/references/tier-impl.md',
  'skills/d2-implement/references/integrate.md',
  'skills/d2-implement/references/gates.md',
  'skills/d2-verify/SKILL.md',
  'skills/d2-asbuilt/SKILL.md',
  'agents/d2-verifier.md',
  // 基盤の担当の手順書と、進行役の基盤の段の手順 (0.5.0。どの言語・どのティア構成でも読める形)
  'skills/d2-foundation/SKILL.md',
  'skills/d2-foundation/references/build-items.md',
  'skills/d2-foundation/references/acceptance.md',
  'skills/d2-run/references/stage-foundation.md',
];
// 特定の言語の、テストの置き場・ファイル名・道具・フォルダ
const LANGUAGE_SPECIFIC = /\.test\.tsx?|\.steps\.(?:ts|js)\b|test-app|\bapps\/|vitest|biome|pglite|supertest|\btsx\b|npm run|\.bats\b|shellcheck|shfmt/;

test('担当の手順書の本文に、特定の言語のテストの置き場・ファイル名・道具・apps/ を直書きしない', () => {
  const hits = [];
  for (const rel of NEUTRAL_DOCS) {
    read(rel).split('\n').forEach((line, i) => { if (LANGUAGE_SPECIFIC.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 80)}`); });
  }
  assert.deepEqual(hits, []);
});

test('入出力の正本 (dataflow.yaml) と d2-run の表は、ティアのフォルダ・単体テスト・step 定義を置き換えの書き方で書く (apps/ と拡張子を直書きしない)', () => {
  const yaml = read('skills/d2-common/references/dataflow.yaml').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(yaml, /\bapps\/|\.test\.ts|\.steps\.ts|test-app/);
  assert.match(yaml, /path: "<tier-dir>\/\*\*"/);
  assert.match(yaml, /- "<tier-dir>\/<unit-tests>"/);
  // 契約テストと移行ファイルの置き場は、実行設定の glob (tiers[].contract_tests・test_db.migrations) を指す置き換えで書く
  assert.match(yaml, /path: "<tier-dir>\/<contract-tests>"/);
  assert.match(yaml, /path: "<migrations>"/);
  for (const rel of ['skills/d2-common/references/dataflow.yaml', 'skills/d2-run/references/direct-io.md', 'skills/d2-run/references/subagent-template.md', 'skills/d2-implement/references/scaffold.md', 'skills/d2-implement/references/tier-impl.md']) {
    assert.doesNotMatch(read(rel), /<tier-dir>\/test\/contract|<owner-dir>/, `${rel}: 契約テストと移行ファイルの置き場を決め打ちで書かない`);
  }
  assert.match(yaml, /- "features\/step_definitions\/<slug>\.steps\.<ext>"/);
  for (const rel of ['skills/d2-run/references/direct-io.md', 'skills/d2-run/references/subagent-template.md']) {
    assert.doesNotMatch(read(rel), /\bapps\/|\.test\.ts|\.steps\.ts|test-app/, rel);
  }
});

test('置き換えの書き方は d2-common の「パスの書き方」の 1 か所で定義する。使う手順書は、その節を名指しする', () => {
  const common = read('skills/d2-common/SKILL.md');
  const i = common.indexOf('\n## パスの書き方\n');
  const sec = common.slice(i, common.indexOf('\n## ', i + 5));
  for (const token of ['<tier-dir>', '<unit-tests>', '<contract-tests>', '<migrations>', '<ext>']) {
    assert.match(sec, new RegExp(`^\\| \`${token.replace(/[<>]/g, '\\$&')}\` \\|`, 'm'), `${token} の定義の行`);
  }
  assert.match(sec, /`apps\/` や拡張子を直書きしない/);
  assert.doesNotMatch(sec, /^\| `<組>` \|/m, '言語の組の置き換えは外した (0.5.0)');
  assert.match(sec, /言語ごとの書き方 \(単体テスト、読み込み、step からの対象の動かし方\) は、手順書に書かない。対象リポの決定の記録が決め、開発ルール \(`docs\/rules\/`\) に出る。プラグインは、言語ごとの手引きを持たない/);
  assert.match(sec, /`node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js --globs` が 1 行ずつ出す/);
  // <tier-dir> を使う手順書は、定義の節を名指しする
  for (const rel of ['skills/d2-implement/references/scaffold.md', 'skills/d2-implement/references/tier-impl.md', 'skills/d2-implement/references/integrate.md', 'skills/d2-run/references/direct-io.md', 'skills/d2-run/references/subagent-template.md']) {
    const t = read(rel);
    assert.match(t, /<tier-dir>/, rel);
    assert.match(t, /`<skills>\/d2-common\/SKILL\.md` の「パスの書き方」/, rel);
  }
  for (const rel of ['skills/d2-verify/SKILL.md', 'skills/d2-asbuilt/SKILL.md']) {
    const t = read(rel);
    assert.match(t, /`<tier-dir>` [^\n]*も、同じ決まりの置き換えである。\n定義は \[\.\.\/d2-common\/SKILL\.md\]\(\.\.\/d2-common\/SKILL\.md\) の「パスの書き方」にある。/, rel);
    assert.doesNotMatch(t, /<組>/, rel);
  }
});

test('担当の手順書は、言語ごとの手引きを読ませない。言語ごとの書き方は、決定の記録と開発ルールに従う (0.5.0)', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  // 手順書・正本・派遣表のどこにも、言語の組のフォルダと手引きを読む記述が無い
  const hits = [];
  for (const f of [...walk(SKILLS), ...walk(path.join(PLUGIN, 'agents')), path.join(PLUGIN, 'README.md')].filter((x) => /\.(md|yaml)$/.test(x))) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (/profiles\/<組>|profiles\/(typescript|bash)\/|組の手引き|<組>/.test(l)) hits.push(`${path.relative(PLUGIN, f)}:${i + 1}`); });
  }
  assert.deepEqual(hits, []);
  for (const rel of ['skills/d2-implement/references/scaffold.md', 'skills/d2-implement/references/tier-impl.md', 'skills/d2-implement/references/integrate.md']) {
    const t = read(rel);
    const i = t.indexOf('\n## 読むもの');
    const sec = t.slice(i, t.indexOf('\n## ', i + 5));
    assert.match(sec, /docs\/rules\//, `${rel}: 読むものに開発ルール`);
  }
  const skill = read('skills/d2-implement/SKILL.md');
  assert.match(skill, /言語ごとの書き方 \(単体テストの置き場と書き方、レイヤと読み込み、step からの対象の動かし方、契約から作るコードの使い方\) は、対象リポの決定の記録が決め、開発ルール \(`docs\/rules\/`\) に出る。/);
  assert.match(skill, /プラグインは、言語ごとの手引きを持たない。開発ルールと実行設定のコマンド、基盤が置いた部品 \(シナリオの support、見本のテスト\) に従う。/);
  assert.match(skill, /開発ルールに無くて後の機能も頼る決めごとは、自分で決めて黙って進めず、引き継ぎファイルの `upstream_issues` に書く \(戻し先 `decide`\)。/);
  // 進行役は、派遣文に言語ごとの文書を添えない。置き換えの値は添える
  const tmpl = read('skills/d2-run/references/subagent-template.md');
  assert.match(tmpl, /^### 言語ごとの書き方$/m);
  assert.match(tmpl, /派遣文に、言語ごとの文書を添えない。/);
  assert.match(tmpl, /`node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js --globs` の出力のうち、そのティアの 1 行/);
  // 入出力の正本にも、言語の組とひな形の store が無い
  const yaml = read('skills/d2-common/references/dataflow.yaml');
  assert.doesNotMatch(yaml, /^  - id: (profile-docs|support-templates|test-support|cucumber-config|cucumber-loader|skeleton|lockfile|contracts-code)$/m);
});

test('機能の担当の手順: 契約テストは担当が書く (scaffold が足した要素の分を保留で書き、tier が保留を外して通す)。移行ファイルは足すだけ (0.5.0)', () => {
  const scaffold = read('skills/d2-implement/references/scaffold.md');
  assert.match(scaffold, /この機能が足した契約の要素 \(切り出しにあって、契約テストがまだ無い operation・メッセージ・表・コマンド\) ごとに、契約テストのまとまりを 1 つ書く。/);
  assert.match(scaffold, /\*\*中身を全部書いて、保留にする\*\* \(保留は要素のまとまりに付ける\)。契約が変わった既存の要素のテストは、契約に合わせて直す。/);
  assert.match(scaffold, /移行ファイルは書かない \(tier の段で、DB の移行ファイルを持つティアが足す\)/);
  assert.doesNotMatch(scaffold, /契約テスト[^\n]*は生成物なので触らない/);
  const tier = read('skills/d2-implement/references/tier-impl.md');
  assert.match(tier, /この機能が使うもの \(`contracts\/uc-index\.yaml` のこの機能の欄\) の契約テストの\*\*保留を外し、通す\*\*。/);
  assert.match(tier, /照合の中身を、実装に合わせて弱めない。保留のままの要素は、機能の受理 \(契約のゲート\) で落ちる。/);
  assert.match(tier, /\*\*足すだけで、既にある移行ファイルは書き換えない・消さない\*\* \(進行役が、全ティアの受理の後に確かめる\)/);
  // テスト用の DB は、担当が自分で起こさず、ゲートのスクリプトの試し回しに用意させる (環境変数を前に置く書き方が headless の許可で止まる)
  assert.match(tier, /`node <skills>\/d2-common\/scripts\/runGates\.js --uc <slug> --tiers <tier> --only contract --trial`/);
  assert.match(tier, /空の DB を用意する → 移行を流す → 契約テスト → 止める、を順に回し、同じ接続先の環境変数を渡す \(実行設定の `test_db`\)/);
  assert.match(tier, /`test_db` のコマンドを自分で 1 つずつ回さない/);
  // 検査は書き換えない。自分のファイルを整えるのは、開発ルールの整形のコマンドでよい (開発ルールとの食い違いをなくす)
  assert.match(tier, /自分が書いた・変えたファイルを整えるときは、開発ルールの整形のコマンドを、ファイルを名指しして回す/);
  assert.doesNotMatch(tier, /書き換えを伴う formatter は使わない/);
  assert.doesNotMatch(tier, /契約テスト \(`<tier-dir>\/test\/contract\/`\) は生成物/);
  // 進行役: 移行ファイルの検査は tier の受理 (全ティアの受理の後、契約のゲートの前)。契約のゲートは既定の厳しさ
  const uc = read('skills/d2-run/references/stage-uc.md');
  const tierSec = uc.slice(uc.indexOf('### tier の手順'), uc.indexOf('### contract-gate の手順'));
  assert.match(tierSec, /`node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js --migrations --base <base_head>` が exit 0/);
  assert.match(tierSec, /移行ファイルを書くのは tier の段だけなので、ここで確かめる/);
  const gateSec = uc.slice(uc.indexOf('### contract-gate の手順'), uc.indexOf('### integrate の手順'));
  assert.match(gateSec, /契約の照合は既定の厳しさで回す \(`--contract-elements` と `--contract-tests` を付けない\): この機能が使う契約の要素ごとに、通った契約テストが 1 件以上あること。保留のままの要素は落ちる/);
  assert.doesNotMatch(uc, /genQlty|genContractTests|genRdbDdl/);
  // 契約の担当は、契約テストを作らない
  const contract = read('skills/d2-contract/SKILL.md');
  assert.match(contract, /書き込むのは `contracts\/\*\*` だけである。契約テスト \(提供するティアの下\)・移行ファイル・契約から作るコードには書かない。/);
  assert.match(contract, /\| 7 \| 変えた要素を報告する \|/);
  // 実地確認 T5: 契約の担当は、書いたファイルに整形の検査を通してから終える。static が契約のファイルで落ちたら、契約の段へ巻き戻す
  assert.match(contract, /\| 6 \| 整形の検査を通す \| 書いた・変えた `contracts\/\*\*` のファイル \(生成物 `contracts\/generated\/\*\*` は除く\) に、実行設定 \(`\.distillery\/config\.yaml`\) の `commands\.format` を回して通す/);
  assert.match(contract, /`commands\.format` が無い構成では、この手順を飛ばす。ファイルを選べないコマンド \(`\{files\}` が無い\) では、`contracts\/\*\*` のファイルへの指摘だけを見る/);
  assert.match(uc, /\*\*static の落ちの戻り先\*\* \(tier・contract-gate・integrate の runGates\)/);
  assert.equal((uc.match(/下の「static の落ちの戻り先」の表で戻り先を決める/g) || []).length, 2);
  assert.match(read('skills/d2-implement/references/gates.md'), /static が実装者の書き込み範囲の外のファイルで落ちたときの戻り先は、d2-run の stage-uc\.md「static の落ちの戻り先」/);
  assert.match(uc, /\| 契約の範囲 \(`contracts\/\*\*`。生成物は除く\) \| 契約の段へ巻き戻す: .*進行役が `<run>\/issues\/` に書き .*`runState\.js rewind <run> contract --issue <下書き> --reason.*`consumed_all` のファイルを、attempt が上がらなくても、次の契約の派遣文に添える/);
  assert.match(contract, /直すのも完了の条件にするのも、どちらの場合も、今回書いた・変えたファイルへの指摘だけである。/);
  assert.match(contract, /契約テスト・クライアント・移行ファイルの生成器は持たない。担当が、決定の記録に従って書く。/);
  assert.doesNotMatch(contract, /genContractTests|genApiClient|genRdbDdl/);
  const rules = read('skills/d2-common/references/contract-tests.md');
  assert.match(rules, /\*\*契約テストは担当が書く。\*\* distillery2 は生成しない。/);
  for (const row of ['| 基盤の時点で契約にある要素の分 | 基盤の担当 (d2-foundation) |', '| 機能が足した・変えた要素の分 | 機能の担当 (d2-implement mode=scaffold) |', '| 保留を外して通す | 機能の担当 (d2-implement mode=tier。提供するティア) |']) assert.ok(rules.includes(row), row);
  assert.doesNotMatch(rules, /vitest|supertest|pglite|test-app|closeTestApps|createTestApp|it\.todo|\.test\.ts|\.test\.mjs|node:test/, '契約テストの決まりに、特定の言語の道具を書かない');
});

test('計装を前提にした記述が、手順書・手引き・組の定義に無い (シナリオの実行は記録しない)', () => {
  const t = read('skills/d2-implement/references/integrate.md');
  assert.match(t, /^シナリオの実行は記録しない。記録を取るための部品 \(計装\) を、step にもテストの土台にも足さない。$/m);
  assert.match(t, /^\*\*step から対象を動かす書き方は、構成で違う。\*\* 基盤が置いた部品 \(`features\/support\/\*\*`\) と、見本のシナリオの step を正とする。部品に無い動かし方が要るときは、support に足して報告する。$/m);
  assert.doesNotMatch(t, /計装の(方式|範囲|結線)|trace\.mode|traces\/|--dry-run|トレース/, '結合の段の完了条件に、記録に出ることを求めない');
  // 完了条件は、静的・シナリオ・受入のゲートと、受入基準の網羅だけ
  const done = t.slice(t.indexOf('## 完了条件'));
  assert.deepEqual([...done.matchAll(/^- (?:\*\*)?(`node <skills>\/[^`]+`|受入|報告|共有)/gm)].length, 5);
  // 手順書と担当の定義のどこにも、記録の置き場・結合の段へ戻す操作・記録から描く図が残っていない
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const GONE = /<run>\/traces|runs\/[^\s`]*\/traces|D2_TRACE|return-to-integrate|returned_to_integrate|instrumentation_|sequence\.md` (へ|に)|tracer\.ts` \| シナリオ単位の計装/;
  const hits = [];
  for (const f of [...walk(path.join(PLUGIN, 'skills')), ...walk(path.join(PLUGIN, 'agents'))].filter((x) => /\.(md|yaml|json|js|cjs|mjs|ts|tpl)$/.test(x))) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (GONE.test(l)) hits.push(`${path.relative(PLUGIN, f)}:${i + 1}`); });
  }
  // 残してよいのは、前の版が書いたものを落とす処理だけ: extractAsBuilt.js の DROPPED_UC_KEYS (前の版の欄) と、
  // genGitignore.js の WRITTEN (前の版が .gitignore の管理ブロックに書いていた行。終わりの印が無い古い形から消す行を決める)
  assert.deepEqual(hits.filter((h) => !/^skills\/d2-asbuilt\/scripts\/extractAsBuilt\.js:/.test(h) && !/^skills\/d2-foundation\/scripts\/genGitignore\.js:/.test(h)), []);
  const gitignoreHits = hits.filter((h) => /genGitignore\.js:/.test(h));
  assert.equal(gitignoreHits.length, 1, 'genGitignore.js で当たるのは、前の版の行の一覧の 1 行だけ');
  assert.ok(!require(path.join(PLUGIN, 'skills/d2-foundation/scripts/genGitignore.js')).MANAGED.some((l) => GONE.test(l)), '今の管理ブロックには、記録の置き場の行が無い');
});

test('検証役は、経路と副作用を、シナリオのレポート (どの step が通ったか) とコードの読み取りで確かめる (実行の記録を読まない)', () => {
  const v = read('skills/d2-verify/references/viewpoints.md');
  const rowText = v.split('\n').find((l) => l.startsWith('| シナリオ ↔ 経路と副作用 |'));
  assert.ok(rowText, 'viewpoints.md に「シナリオ ↔ 経路と副作用」の行がある');
  assert.match(rowText, /`reports\/uc-bdd\.json` と `reports\/acceptance-api\.json` の step ごとの結果/);
  assert.match(rowText, /シナリオのどの step が通ったかをレポートで見る/);
  assert.match(rowText, /通った `もし` の step が動かす入口から、コードの呼び出しを辿り/);
  assert.match(rowText, /Then が確かめていない副作用が無いかを、同じ経路のコードで確かめる/);
  assert.match(rowText, /根拠には、レポートのシナリオと step、コード位置 `path:line` を書く/);
  assert.doesNotMatch(v, /トレース|traces\//);
  const skill = read('skills/d2-verify/SKILL.md');
  assert.doesNotMatch(skill, /トレース|traces\//);
  assert.match(skill, /手順 2 の根拠には、レポートの該当箇所 \(シナリオと step\)、コード位置 `path:line`、要求の行のどれかを書く。/);
  assert.doesNotMatch(read('agents/d2-verifier.md'), /トレース/);
});

test('決定の段の文書は、どの言語のティアでも決定の記録に書くこと (全観点・テストのファイルの glob・テスト用の DB・CI の準備) を示し、言語ごとの既定を選ばせない。直下のティアの例を持つ', () => {
  const tiers = read('skills/d2-decide/references/decision-candidates/tiers.md');
  assert.match(tiers, /^## 言語と道具 \(ティアごと\)$/m);
  assert.match(tiers, /言語ごとに既定の道具は付かない/);
  assert.match(tiers, /^どの言語のティアでも、決定の記録に書くこと/m);
  assert.doesNotMatch(tiers, /同梱の組|言語の組/, '言語ごとの組を選ぶ記述は外した (0.5.0)');
  for (const cell of ['機械チェックの ADR の `checks.tiers.<id>`', '同じ `test` の `report` と `files`', '機械チェックの ADR の `checks.ci.setup`', '機械チェックの ADR の `checks.repo.arch`', 'テスト方針の ADR の `testing`']) {
    assert.ok(tiers.includes(`| ${cell} |`), cell);
  }
  assert.match(tiers, /from: "ops\/\*\*"\n {4}to: "facade\/src\/\*\*"/, '直下のティアの arch_test の例');
  assert.match(tiers, /\{ id: facade, dir: facade, kind: cli, lang: bash,/);
  const checks = read('skills/d2-decide/references/decision-candidates/machine-checks.md');
  assert.match(checks, /^## コマンドの書き方$/m);
  assert.match(checks, /^## 整形・lint・セキュリティ \(qlty\)$/m);
  assert.match(checks, /^## テスト用の DB `checks\.test_db`$/m);
  assert.match(checks, /^## CI の準備の手順 `checks\.ci\.setup`$/m);
  assert.match(checks, /言語ごとの既定は無い。検査のコマンドは、どの言語のティアでも、この ADR に全部書く/);
  assert.match(checks, /\*\*整形器は `qlty init` では有効にならない。\*\*/);
  assert.match(checks, /--filter <整形器> --fail-level fmt \{files\}/);
  assert.doesNotMatch(checks, /言語の組|同梱の組|biome|`vitest`|dependency-audit/, '言語ごとの組と、その道具の名前の選択肢は外した (0.5.0)');
  assert.match(checks, /files: \["\*\*\/\*_test\.go"\] +# 単体テストのファイルの glob \(ティアのフォルダからの相対\)。必須/);
  for (const row of ['| `{dir}` | ティアのフォルダ (リポのルートからの相対パス。ティア構成の ADR の `tiers[].dir`) |', '| `{name}` | ティアのフォルダの末尾の名前 |', '| `{tier_dirs}` | 全ティアのフォルダの先頭の名前を、重ねずに空白で並べたもの', '| `{report}` | レポートの出力先の**絶対パス**', '| `{files}` | 検査するファイル (hook はコミットするファイル、ゲートと ci は `.`) |']) assert.ok(checks.includes(row), row);
  // 担当がプラグインのスクリプトを読まずに書けるように、コマンドが回る場所・つながない書き方・名前で書ける道具を手引きに書く (言語が混ざる構成の実地確認)
  assert.match(checks, /\| 作業フォルダは、どのコマンドもリポのルート \| [^|]*`\{dir\}` は文字の置き換えで、作業フォルダは変えない \|/);
  assert.match(checks, /\| `cd \{dir\} && \.\.\.` と書かない \(validateAdr が誤りにする\) \|/);
  assert.match(checks, /\| 環境変数をコマンドの前に置かない \(`VAR=値 コマンド`。validateAdr が誤りにする\) \|/);
  assert.match(checks, /名前で書ける道具は、次の 5 つだけである/);
  for (const name of ['qlty', 'secrets', 'sast', 'cucumber-js', 'dependency-cruiser']) assert.ok(checks.includes(`| \`${name}\` | \``), `名前で書ける道具の表に ${name}`);
  // 表は、実装の表 (checks.js) と同じ道具を並べる
  const C = require(path.join(PLUGIN, 'skills/d2-foundation/scripts/checks.js'));
  if (C.COMMON_REPO_TOOLS && C.COMMON_TIER_TOOLS) {
    const names = new Set([...Object.values(C.COMMON_REPO_TOOLS), ...Object.values(C.COMMON_TIER_TOOLS)].flatMap((t) => Object.keys(t)));
    assert.deepEqual([...names].sort(), ['cucumber-js', 'dependency-cruiser', 'qlty', 'sast', 'secrets']);
  }
  // 言語が混ざる構成: 依存の向きの決まりを、言語ごとのコマンドに分ける。text は書けない (手引きどうしで食い違わない)
  assert.match(checks, /## 言語が混ざる構成の依存の向き/);
  assert.match(checks, /`checks\.repo\.arch` に、言語ごとに 1 つずつ並べる/);
  const layers = read('skills/d2-decide/references/decision-candidates/app-layers.md');
  assert.doesNotMatch(layers, /`dependency-cruiser` \/ `text` \/ `none`/, 'text を選べると書かない');
  assert.match(layers, /文字ベースの検査 `text` は書けない/);
  assert.doesNotMatch(checks, /`\{dir\}` が `apps\/` の下の名前/);
  assert.match(read('skills/d2-decide/references/decision-candidates/app-layers.md'), /from: "facade\/src\/domain\/\*\*"/);
  const req = read('skills/d2-decide/references/required-decisions.md');
  assert.match(req, /言語ごとの既定の道具は無い。検査のコマンドは、どの言語のティアも機械チェックの ADR に書く/);
  // ブランチ戦略と配備は選ばせない (固定の方針)。取り込みの方式だけ delivery で選べる
  assert.match(req, /^## 決めない領域 \(固定の方針\)$/m);
  assert.match(req, /\| ブランチ戦略 \| \*\*GitHub flow\*\*。/);
  assert.match(req, /\| 配備 \(CD\) \| \*\*対象外\*\* \(別のリポが持つ\)。/);
  assert.match(req, /\| `pr` \(既定。書かなければこれ\) \|/);
  assert.match(read('skills/d2-decide/SKILL.md'), /^\| 検査のコマンド \| 言語ごとの既定は無い。/m);
  // テスト方針とデータの決定: 契約テストは担当が書く決まり、移行は道具を選んで追記だけ (契約から移行ファイルを生成する記述は無い)
  const ts = read('skills/d2-decide/references/decision-candidates/testing-stack.md');
  assert.match(ts, /^## 契約テストの決まり$/m);
  assert.match(ts, /\*\*テスト名に契約の要素の ID を入れる\*\*/);
  assert.match(ts, /列の名前・型・NULL 可否・主キー・列挙値・既定値・契約に書いた制約/);
  assert.match(ts, /^## 未実装の入口のふるまい$/m);
  assert.match(ts, /^## 決定の記録に書くことと、担当に任せること$/m);
  assert.doesNotMatch(ts, /契約から機械生成|契約テストは契約から生成/);
  const data = read('skills/d2-decide/references/decision-candidates/data.md');
  assert.match(data, /移行の道具を、言語と DB に合わせて選ぶ/);
  assert.match(data, /\| 適用済みは書き換えない \|/);
  assert.match(data, /契約から移行ファイルを作り直す生成は無い/);
  assert.doesNotMatch(data, /d2-contract が DB 契約から生成する/);
  // 基盤が読むキーの説明は、依存の向きの検査の道具を dependency-cruiser に決め打ちしない
  const inputs = read('skills/d2-common/references/adr-inputs.md');
  assert.match(inputs, /\| `none` か `\{cmd\}` か、書かない \| 作らない \| — \|/);
  assert.match(inputs, /文字ベースの検査 \(`text`\) は 0\.5\.0 で外した。書いてあれば誤りにする。/);
  assert.doesNotMatch(inputs, /arch-text-check|`arch\.text`/, '言語ごとの読み方を持つ検査器は外した');
  assert.match(inputs, /`tiers\[\]` の `profile` \/ `packages` \/ `dev_packages` は 0\.5\.0 で外した。/);
  assert.match(inputs, /step 定義の置き場は、`steps` か `scenarios\.steps` のどちらかで必ず決める\n  \(ティアの構成から既定を決めない\)/);
  assert.match(inputs, /^## 機械チェックの ADR \(accepted で scope に `system` を含み、`checks` を持つ 1 本\)$/m);
  assert.doesNotMatch(inputs, /生成される dependency-cruiser ルールには影響しない/);
});

test('実行設定とテスト方針が、受入の対象なしの条件と機能のシナリオの要件を示す', () => {
  const config = read('skills/d2-common/references/config-schema.md');
  const testing = read('skills/d2-decide/references/decision-candidates/testing-stack.md');
  for (const doc of [config, testing]) {
    assert.match(doc, /通ったシナリオが 1 本以上必要/);
    assert.match(doc, /acceptance_ids: \[\].*no_acceptance_reason.*not_applicable/);
  }
  assert.match(config, /\| uc-bdd \|.*通ったシナリオが 1 本以上必要/);
  assert.match(testing, /not_applicable.*機能のシナリオは実行する/);
});

test('一括チェックの手引きは、機能のシナリオのレポートを保持して読むことを示す', () => {
  const doc = read('skills/d2-foundation/references/scripts.md');
  assert.match(doc, /uc_bdd.*>\{report\}.*保持する.*レポートを読み.*通ったシナリオが 1 本以上/);
  assert.match(doc, /他のコマンドは `>\{report\}` を外して結果を画面に出す/);
});

test('既知の落とし穴: 契約テストが 0 件で落ちるときの見方が、進行役のトラブルシューティングにある (索引からも辿れる)', () => {
  const t = read('skills/d2-run/references/troubleshooting.md');
  assert.doesNotMatch(t, /計装|トレース|D2_TRACE/, '実行の記録が 0 行になる、という落とし穴は無くなった');
  assert.match(t, /^## 契約テストが 0 件で落ちる \(`contract tests ran 0 tests` \/ `required job\(s\) skipped`\)$/m);
  assert.match(t, /契約テストが書かれていない \(契約テストは担当が書く。/);
  assert.match(t, /^## 契約ゲートが「通った契約テストが無い契約の要素」で落ちる$/m);
  assert.match(t, /^## シナリオのゲートが「タグに当たるシナリオが 0 本」で落ちる$/m);
  assert.match(t, /^## qlty の整形の検査が、整形器の読めないファイルを指摘なしで通す \(既知の不具合。直していない\)$/m);
  assert.match(t, /files=\("\$dir"\/\[0-9\]\[0-9\]\[0-9\]\[0-9\]_\*\.sql\)/, '再現の条件');
  // ゲートが出す文言と合う
  const gates = read('skills/d2-common/scripts/runGates.js');
  assert.match(gates, /contract tests ran 0 tests/);
  assert.match(gates, /required job\(s\) skipped/);
  assert.match(gates, /通った契約テストが無い/);
  assert.match(gates, /タグに当たるシナリオが 0 本/);
  assert.match(read('skills/d2-common/references/troubleshooting.md'), /runGates の出力の保存先、契約テストが 0 件で落ちるときの見方/);
  assert.match(read('skills/d2-implement/references/gates.md'), /必須の契約テストが 0 件で落ちたとき[^\n]*`<skills>\/d2-common\/references\/troubleshooting\.md` の索引から辿る/);
});

test('プラグインの README は、言語と構成を決定の段で決めること・distillery2 が持つものと担当に任せるもの・言語ごとの既定が無いことを示す', () => {
  const t = read('README.md');
  const i = t.indexOf('\n## 対象プロジェクトの構成\n');
  const sec = t.slice(i, t.indexOf('\n## Installation'));
  assert.match(sec, /言語・道具・フォルダ・テストの方式は、決定の段 \(② の ADR\) で決める。/);
  assert.match(sec, /distillery2 は、ルールと方針を示して検査する。実装は担当 \(サブエージェント\) に任せる。言語ごとの生成器やひな形は使わない。/);
  assert.match(sec, /^\| distillery2 が持つ \(言語を問わない\) \| 担当に任せる \(決定の記録と開発ルールに従う\) \|$/m);
  assert.match(sec, /^\| 基盤の受理の検査、受入基準の網羅の検査、レビュー、課題の扱い \| — \|$/m);
  assert.match(sec, /言語ごとの既定は無い。検査のコマンドは、どの言語のティアでも、機械チェックの ADR に全部書く/);
  assert.doesNotMatch(sec, /同梱の組|組を足す|guide\.md|packages\/test-support|packages\/contracts/);
  assert.doesNotMatch(sec, /^apps\/<tier>\/ /m, '特定の言語の構成を唯一の形として書かない');
  const state = t.slice(t.indexOf('\n## 状態\n'));
  // 確かめた構成は、取り込みの方式と一緒に示す (言語が混ざる構成・PR で取り込む構成を含む)
  assert.match(state, /\| bash のコマンドライン型 \(DB あり\) \| `pr` \|[^\n]*1 機能が PR で main に入った/);
  assert.match(state, /\| TypeScript の画面 \+ Go の API \(DB あり\) \| `local` \|/);
  assert.match(state, /確かめていない: /);
  assert.match(state, /0\.4\.0 までの TypeScript 向けの生成器 \(骨格・テストの土台・CI・qlty の設定・依存の導入・契約テスト\) と、言語ごとの道具の既定は、0\.5\.0 で外した。/);
  assert.doesNotMatch(t, /d2-common\/profiles|ファイルが残っている/);
  assert.match(t, /\| `d2-contract` \|[^\n]*契約テストは作らない \(担当が書く\) \|/);
});

