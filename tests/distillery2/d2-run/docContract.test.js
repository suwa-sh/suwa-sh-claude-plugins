'use strict';
// 0.1.19 で直した手順 (実走 0.1.10 / 0.1.13 / 0.1.16 の課題) が手順書から消えないように、要となる文言を固定する。
// 手順書は LLM が解釈するため、振る舞いそのものは実走でしか確かめられない。ここでは「書いてあること」だけを守る。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2');
const raw = rel => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

const SKILL = 'skills/d2-run/SKILL.md';
// 進行役の手順は、本体 (SKILL.md) と段階ごとの細目の文書に分かれている。
// 文言の検査は「どこかに書いてあること」を守るものなので、元の節の順につないだ 1 つの文書として読む:
// 本体の「完了報告」の前に細目の文書を挟み、見出しを 1 段下げる (細目の `# ① 要求` が元の `## ① 要求` に当たる)。
// 一文ごとの改行は内容ではないので、句点の後の改行はつなぐ。
const RUN_PARTS = ['startup.md', 'stage-requirements.md', 'stage-decide.md', 'stage-foundation.md', 'stage-uc.md', 'review.md', 'main-merge.md', 'issues.md'];
const joinSentences = t => t.replace(/。\n(?!\n|\s|\||#|>|- |\d+\. )/g, '。');
function runDoc() {
  const skill = raw(SKILL);
  const i = skill.indexOf('\n## 完了報告');
  assert.ok(i >= 0, 'SKILL.md に完了報告の節がある');
  const parts = RUN_PARTS.map(f => raw(`skills/d2-run/references/${f}`).replace(/^(#+) /gm, '#$1 '));
  return joinSentences(`${skill.slice(0, i)}\n\n${parts.join('\n')}${skill.slice(i)}`);
}
const read = rel => (rel === SKILL ? runDoc() : raw(rel));
const TEMPLATE = 'skills/d2-run/references/subagent-template.md';
const RUN_STATE = 'skills/d2-run/references/run-state.md';
const DELIVERY = 'skills/d2-run/references/git-delivery.md';
const DIRECT_IO = 'skills/d2-run/references/direct-io.md';

test('契約の再生成は入力の確定後に再開でき、足場の派遣前に確定する', () => {
  const startup = raw('skills/d2-run/references/startup.md');
  const stage = raw('skills/d2-run/references/stage-uc.md');
  assert.match(startup, /next_stage[^\n]+contract[^\n]+未完了[^\n]+範囲外の変更が[^\n]+再生成の出力だけ[^\n]+契約の再生成/);
  const regenerate = stage.split('#### 契約の再生成\n')[1]?.split('\n### ')[0];
  assert.ok(regenerate);
  assert.match(regenerate, /契約カタログか、CLI 契約ごとのコマンドの提供ティアの集合が変わったときだけ[^\n]+変わらない通常の機能[^\n]+入力の commit も再生成も行わない/);
  assert.match(regenerate, /レビュー後[^\n]+入力[^\n]+contract inputs[^\n]+同じ入力[^\n]+二重に commit しない/);
  assert.match(regenerate, /同じ入力[^\n]+genConfig\.js[^\n]+→[^\n]+genCheck\.js[^\n]+足場の派遣前[^\n]+契約の段の commit/);
});

test('契約の再生成の再開では同じ機能の正規の契約レビュー記録だけを除外する', () => {
  const startup = raw('skills/d2-run/references/startup.md');
  const stage = raw('skills/d2-run/references/stage-uc.md');
  assert.match(startup, /範囲外の変更を数える前に[^\n]+同じ機能の[^。\n]+<run>\/reviews\/contract\/<n>\/[^。\n]+未追跡の通常ファイルだけを除く/);
  assert.match(startup, /pending_page. がなくても[^\n]+ほかの段や機能のレビュー[^\n]+追跡済みの変更は数える/);
  assert.match(stage, /中断後は[^\n]+起動時の例外[^\n]+契約レビューの記録を除き[^\n]+生成器の出力だけ/);
  assert.match(stage, /genDocsReadme\.js[^\n]+docs\/README\.md[^\n]+docs\/feedback\/README\.md[^\n]+名指しで[^\n]+contract inputs/);
});

test('シナリオの承認前は再開でも比較元と確認ページの内容を照合する', () => {
  const stage = raw('skills/d2-run/references/stage-uc.md');
  const routing = raw('skills/d2-run/references/routing.md');
  assert.match(stage, /内容を読む直前に[^\n]+scenario-evidence[^\n]+evidence\.json/);
  assert.match(stage, /照合\]\(#シナリオの承認前の照合\) を通し[^\n]+scenario-approve[^\n]+--expect-evidence/);
  const check = stage.split('#### シナリオの承認前の照合\n')[1]?.split('\n### ')[0];
  assert.ok(check);
  assert.match(check, /承認を記録する直前に、再開の場合も、派遣前に控えた同じ比較元で[^\n]+checkScenario\.js --base[^\n]+exit 0/);
  assert.match(check, /続けて[^\n]+scenario-evidence[^\n]+--expect-evidence[^\n]+内容を照合する/);
  assert.match(check, /控えを読めない場合も古い答えで承認せず、新しい控えと確認ページを作って人に返す/);
  assert.match(routing, /答えを記録する前に \[シナリオの承認前の照合\]\(stage-uc\.md#シナリオの承認前の照合\)/);
});

test('機能の契約で進行役が回す生成器の入出力は基盤の一覧と一致する', () => {
  const inputs = raw(DIRECT_IO);
  const outputs = raw('skills/d2-foundation/references/scripts.md');
  for (const cmd of ['genConfig.js', 'genCheck.js']) {
    const stage = inputs.split('\n').find(line => line.startsWith(`| ④ の契約の ${cmd} |`));
    const foundation = outputs.split('\n').find(line => line.startsWith(`| \`${cmd} `));
    assert.ok(stage && foundation);
    assert.deepEqual(stage.split(' | ').slice(1).map(cell => cell.replace(/ \|$/, '')), foundation.split(' | ').slice(1, 3));
  }
});

test('要求の手順は、理由付きで受入基準が 0 件なら仕様が空でも実装へ進める', () => {
  const skill = read('skills/d2-requirements/SKILL.md');
  const guide = read('skills/d2-requirements/references/use-cases.md');
  assert.match(skill, /`acceptance_ids: \[\]` と `no_acceptance_reason`[^\n]*`spec_ids` が空でも実装に進める/);
  assert.match(guide, /警告を出すのは、受入基準が 0 件と確定しておらず、`spec_ids` が空の UC/);
  assert.match(guide, /それ以外で `spec_ids` が空なら、`no_spec_reason` と `status: blocked` が必要/);
  for (const doc of [skill, guide]) assert.doesNotMatch(doc, /`spec_ids` が空の UC を残さない/);
});

test('シナリオ執筆・結合・検証・テスト規則で受入の網羅対象をそろえる', () => {
  for (const file of [
    'skills/d2-implement/references/scenario.md',
    'skills/d2-implement/references/integrate.md',
    'skills/d2-verify/references/viewpoints.md',
    'skills/d2-foundation/references/rule-templates/testing.md',
  ]) {
    const doc = read(file);
    assert.match(doc, /`acceptance_ids` がある場合はその ID、無い場合は `spec_ids` の全受入基準/, file);
    assert.doesNotMatch(doc, /UC の spec_ids の受入基準を全部覆|UC の spec_ids が指す受入基準が/, file);
  }
});

test('受入基準タグの制約は受入のシナリオに限り、機能のシナリオには機能のタグを付けられる', () => {
  const doc = read('skills/d2-implement/references/scenario.md');
  assert.match(doc, /割り当てた ID を 1 つも持たない受入シナリオに `@uc:<slug>` を付けない/);
  assert.doesNotMatch(doc, /割り当てた ID を 1 つも持たないシナリオに `@uc:<slug>` を付けない/);
  assert.match(doc, /機能のシナリオには、受入基準のタグが無くても `@uc:<slug>` を付ける/);
});

/** 派遣表の「派遣ごとの write-set」(正本から生成した管理ブロック。0.1.31) の行を返す */
function wsRow(name) {
  const t = read(TEMPLATE);
  const block = t.slice(t.indexOf('<!-- distillery2:dispatch-write-sets:begin -->'), t.indexOf('<!-- distillery2:dispatch-write-sets:end -->'));
  const line = block.split('\n').find(l => l.startsWith(`| ${name} |`));
  assert.ok(line, `write-set row not found: ${name}`);
  return line;
}

/** 表の行 (`| **<stage>** |` や `| ④ <stage>`) を 1 行で返す */
const cells = line => line.split('|').slice(1, -1).map(c => c.trim());

const STAGE_UC = 'skills/d2-run/references/stage-uc.md';
/**
 * 表の行を返す。④ の段階の行 (`| **verify** |` など) は、一覧の行 (要約) と「<段階> の手順」の節 (細目) に分かれているので、
 * 両方をつないで返す。細目は stage-uc.md のその段階の節だけから取る (別の文書や別の段階の文言に当たらないように)
 */
function row(text, re) {
  const line = text.split('\n').find(l => re.test(l));
  assert.ok(line, `row not found: ${re}`);
  const m = line.match(/^\| \*\*([a-z-]+)\*\* \|/);
  if (!m) return line;
  const doc = joinSentences(raw(STAGE_UC));
  assert.ok(doc.split('\n').includes(line), `段階の一覧の行は stage-uc.md にある: ${m[1]}`);
  const head = `\n### ${m[1]} の手順\n`;
  const i = doc.indexOf(head);
  assert.ok(i >= 0, `stage-uc.md に「${m[1]} の手順」の節がある`);
  const rest = doc.slice(i + head.length);
  const j = rest.search(/\n#{1,3} /);
  return `${line} ${(j < 0 ? rest : rest.slice(0, j)).replace(/\n+/g, ' ')}`;
}

test('記録付きのゲートはオーケストレータが 1 回だけ回す (tier 実装者は runGates を使わない)', () => {
  const tierRow = row(read(SKILL), /^\| \*\*tier\*\* \|/);
  assert.match(tierRow, /自分が 1 回だけ.*runGates\.js --uc <slug> --tiers <関与ティア> --upto unit/);
  const impl = read('skills/d2-implement/references/tier-impl.md');
  assert.match(impl, /`runGates\.js` は使わない/);
  // {report} はリポの中の gitignore の置き場に書く (リポの外の一時ファイルは headless で作ることも消すことも拒まれた)
  assert.match(impl, /`\{report\}` は `<リポのルートの絶対パス>\/\.distillery\/logs\/gate-<slug>-<tier>-<コマンド名>\.json`/);
  assert.match(impl, /必ず絶対パスで渡す \(ティアのフォルダで動く道具があるので、相対パスだと出力先がティアの中にずれる\)/);
  assert.doesNotMatch(impl, /mktemp/);
  const tmplTier = wsRow('④ tier');
  assert.match(tmplTier, /`<リポのルートの絶対パス>\/\.distillery\/logs\/gate-<slug>-<tier>-<コマンド名>\.json` \(gitignore。絶対パスで渡す。回すたびに上書きし、消さない\)/);
  assert.doesNotMatch(tmplTier, /reports/, 'tier の write-set に reports を入れない (並列で記録を消し合う)');
});

test('単独の段 (scaffold / integrate) は runGates の出力先を write-set に持つ', () => {
  assert.match(wsRow('④ integrate'), /`<run>\/reports\/\*\*` \(完了条件の runGates が書く。/);
  assert.doesNotMatch(wsRow('④ integrate'), /traces/, '実行の記録 (traces/) の置き場は無い');
  assert.match(wsRow('④ scaffold'), /`<run>\/reports\/\*\*`/);
});

test('scaffold の入口スタブは新規ファイルだけ・中立の値を返す・読み込みの回避をしない (言語ごとの形は開発ルール)。既存のファイルを変えていないことはスクリプトで確かめる', () => {
  assert.match(wsRow('④ scaffold'), /新規ファイルだけ/);
  assert.match(wsRow('④ scaffold'), /`<tier-dir>\/<unit-tests>`、[^|]*`<tier-dir>\/\*\*` \(テストが読み込む入口の最小スタブ。/);
  const scaffold = read('skills/d2-implement/references/scaffold.md');
  assert.match(scaffold, /スタブは中立の値 \(空の結果、何もせずに返る、失敗を表す結果\) を返し、テストの確認で落ちるようにする \(例外や異常終了で落とさない/);
  assert.match(scaffold, /入口が無いことを、実行時に読み込み先を組み立てるなどの書き方で回避しない。スタブを置く/);
  assert.doesNotMatch(scaffold, /\.test\.ts|\.steps\.ts|apps\/|test-app|world\.ts|cucumber\.js/, '足場の手順書に TypeScript の置き場とファイル名を直書きしない');
  assert.match(scaffold, /言語ごとの書き方 \(置き場・ファイル名・失敗のさせ方・保留の付け方・入口のスタブの形\) は、開発ルール \(`docs\/rules\/`\) と、既にあるテスト \(基盤が置いた見本、前の機能のテスト\) に合わせる。/);
  assert.doesNotMatch(scaffold, /組の手引き|profiles\//, 'プラグインは、言語ごとの手引きを持たない');
  // 受理: 拡張子を目で見ず、スクリプトが実行設定から単体テストと契約テストのファイルを決める
  const tmpl = read(TEMPLATE);
  assert.match(tmpl, /scaffold では加えて、既存の非テストファイルを変更・削除していないこと: `node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js` が exit 0/);
  assert.match(tmpl, /--diff-filter=a HEAD` \(追加以外の変更: 中身の変更・削除・symlink への付け替え\)/);
  assert.doesNotMatch(tmpl, /`\*\.test\.ts` 以外の/);
  assert.match(raw(STAGE_UC), /- 受理時に既存の非テストファイルを変えていないことを確かめる: `node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js` が exit 0/);
});

test('upstream が無いリポでは upstream 一致の条件を飛ばす', () => {
  assert.match(read(DELIVERY), /upstream が設定されていなければ/);
});

test('契約の変更の分類 (own / other_uc / shared) を contract 段で記録し、人レビューに載せる', () => {
  const skill = read(SKILL);
  assert.match(row(skill, /^\| \*\*contract\*\* \|/), /classifyContractChanges\.js --uc <slug> --base <base_head> --json/);
  assert.match(skill, /contract_changes/);
  assert.ok(fs.existsSync(path.join(PLUGIN, 'skills/d2-contract/scripts/classifyContractChanges.js')));
});

test('他 UC への波及: 初期候補を渡し、Verifier が import 元を辿る (read-set の例外つき)', () => {
  assert.match(row(read(SKILL), /^\| \*\*verify\*\* \|/), /他 UC と共有する変更ファイル/);
  assert.match(row(read(TEMPLATE), /^\| ④ verify /), /他 UC と共有する変更ファイル/);
  const vp = read('skills/d2-verify/references/viewpoints.md');
  assert.match(vp, /cross_uc_change/);
  assert.match(vp, /`rg` でそのファイルを読み込んでいる側 \(import・source など\) を辿る/);
  assert.match(read('skills/d2-verify/SKILL.md'), /^\| 他 UC への波及 \(例外\) \|/m);
});

test('asbuilt: 抽出から検査まで要約役が通しで行い、d2-run は検査と集計ファイルで受理する。完了条件は残した節がそろっていること。結合の段へ戻す処理は無い', () => {
  const tmpl = row(read(TEMPLATE), /^\| ④ asbuilt /);
  assert.match(tmpl, /依存グラフの実態 → 抽出 → 要約 → 検査までこのスキルが行う/);
  assert.match(tmpl, /抽出の標準出力 1 行を報告に転記する/);
  const asbuilt = row(read(SKILL), /^\| \*\*asbuilt\*\* \|/);
  assert.match(asbuilt, /`<run>\/reports\/asbuilt\.json` があれば消し、/, '前回の集計で受理しない');
  assert.match(asbuilt, /`slug` が今回の UC、`attempt` が `runState\.js status` の attempt と一致/);
  assert.match(asbuilt, /as-built が生成済みで、残した節がそろっている \(`checkAsBuilt\.js` が ok\)/, '完了条件');
  assert.match(asbuilt, /checkAsBuilt\.js docs\/as-built\/<業務>\/<UC>\/index\.md` が exit 0 \(節がそろっている、「どう動くか」が案内だけである、要約ブロックの書式が合う\)/);
  assert.match(asbuilt, /実装の記録の段から結合の段へ戻す処理は無い。/);
  assert.doesNotMatch(asbuilt, /instrumentation|return-to-integrate|returned_to_integrate|計装の結線/);
  assert.doesNotMatch(read(RUN_STATE), /returned_to_integrate|traces\//);
  assert.doesNotMatch(row(read(TEMPLATE), /^\| ④ integrate /), /returned_to_integrate|計装/);
  assert.doesNotMatch(asbuilt, /npx depcruise/, 'depcruise は d2-asbuilt が回す');
  // 抽出は前回の要約を残すので、成果物だけでは今回の要約を区別できない。as-built は完了報告も要る
  assert.match(asbuilt, /要約役の完了報告/);
  assert.match(read(TEMPLATE), /例外: asbuilt は要約役の完了報告/);
  const skill = read('skills/d2-asbuilt/SKILL.md');
  // archGraph.js は実態か未取得の理由を記録し、抽出が決定からの図に補う。
  assert.match(skill, /d2-asbuilt\/scripts\/archGraph\.js" --out \.distillery\/runs\/<slug>\/reports\/depcruise\.json/);
  assert.doesNotMatch(skill, /npx depcruise/, '道具を直書きしない');
  assert.match(skill, /extractAsBuilt\.js/);
  assert.match(skill, /checkAsBuilt\.js/);
});

test('③ 基盤: 進行役がスクリプトを回し、契約の骨格と画面部品の後に基盤の担当を派遣し、受理の検査 (checkFoundation.js) で受理する (0.5.0)', () => {
  const skill = read(SKILL);
  const s3 = skill.slice(skill.indexOf('## ③ 基盤'), skill.indexOf('## ④'));
  // 分担: distillery2 のスクリプトが作るものは進行役が回す。骨格・テストの土台・CI・契約テストは担当
  assert.match(s3, /\| 開発ルール、依存の向きの検査の設定、実行設定、一括チェックと hook、`\.gitignore` の管理ブロック、構成図、入口の文書 \| 進行役 \(distillery2 のスクリプトを回す\) \|/);
  assert.match(s3, /\| ティアの骨格、テストの土台、qlty の設定、CI の定義、hook の導入、契約テスト、最初の移行ファイル、道具の導入 \| 基盤の担当 \(sub `d2-foundation`\) \|/);
  // 順: スクリプト → 契約の骨格 → 画面部品 → commit → 契約込みの作り直しと commit → 基盤の担当 → 受理の検査
  const order = ['genRules.js --adr docs/adr --out docs/rules --cwd .', 'genGitignore.js --cwd .', '2. sub `d2-contract mode=skeleton`', '3. 画面のティアと移した画面の検査結果で分ける', 'foundation: contracts and design', 'genArchitectureDoc.js docs/adr docs/adr/architecture.md', 'foundation: rules and config', 'sub `d2-foundation`。派遣文に `受理の検査の --base:', 'foundation: skeleton, tests, ci'];
  let last = -1;
  for (const o of order) { const i = s3.indexOf(o); assert.ok(i > last, `③ の順: ${o}`); last = i; }
  // 手順から呼ばない生成器 (TypeScript 向けの骨格・テストの土台・CI・qlty・依存の導入・契約テスト) が、手順に無い
  for (const gone of ['genSkeleton.js', 'genTestSupport.js', 'genCi.js', 'genQlty.js', 'installTierPackages.js', 'genContractTests.js', 'phase=', 'bootstrap/reports/gates.json']) {
    assert.ok(!s3.includes(gone), `③ の手順に ${gone} が残っている`);
  }
  // 進行役は道具を入れない。契約のまとめの道具は、契約の骨格の担当が入れる (OpenAPI か AsyncAPI のときだけ。版を固定する)
  assert.match(s3, /進行役は、対象リポに道具や依存を入れない。契約のまとめの道具 \(OpenAPI か AsyncAPI の契約を持つ構成だけ\) は、2 の契約の骨格の担当が入れる/);
  assert.ok(!s3.includes('npm install'), '③ の手順に、進行役が回す npm install が残っている');
  const contractSkill = raw('skills/d2-contract/SKILL.md');
  assert.match(contractSkill, /`npm install --save-dev --save-exact @redocly\/cli@2\.51\.1`[^\n]*`npm install --save-dev --save-exact @apidevtools\/json-schema-ref-parser@14\.2\.1`[^\n]*進行役は入れない。`mode=uc` では入れない/);
  // 新規派遣で skip と報告したときも、画面を取り込まない。
  assert.match(s3, /画面を持たないため skip と報告したら `ui=false`/);
  assert.match(s3, /画面部品の取り込み \(最後の行\) は `ui=true` のときだけ/);
  // 契約と画面部品は先に commit する (未 commit だと、実行設定などの basis が空になる。0.1.23)
  assert.match(s3, /`git add contracts docs\/design` → `git commit -m "foundation: contracts and design" -m "<attribution 行>"`/);
  // 担当を派遣する前に commit し、その ID を受理の検査の --base にする (担当の変更と、distillery2 が作ったファイルを分ける)
  assert.match(s3, /この commit の ID を控える \(`git rev-parse HEAD`\)。担当の変更の範囲を、この commit からの差で確かめる/);
  assert.match(s3, /担当は commit しない/);
  // 受理: 入口の文書を作り直してから、受理の検査を回す
  const acc = s3.slice(s3.indexOf('## 受理の検査 (手順 5)'));
  assert.ok(acc.indexOf('genDocsReadme.js --cwd .') < acc.indexOf('checkFoundation.js --base'), '入口の文書を作り直してから検査する');
  assert.match(acc, /`node <skills>\/d2-foundation\/scripts\/checkFoundation\.js --base <比較元の commit の ID> --handoff <基盤の担当の引き継ぎファイル> --cwd \.` が exit 0。比較元は手順 5 の 2 の commit/);
  // 担当が決めたことのうち後の段が頼るものは、決定への課題にせず、基盤の決めごとの文書に記録させる (受理の検査が照合する)
  assert.match(acc, /\| 基盤の決めごとの文書 \(`docs\/foundation\/conventions\.md`\) があり、形が合う。担当が決めたこと \(引き継ぎファイルの `decisions`\) のうち後の段が頼るものが、文書に載っている \| 基盤の担当 \|/);
  assert.match(acc, /基盤の担当が決定の記録に無い細部を決めたことは、決定への課題にしない/);
  assert.match(acc, /`runGates\.js --uc foundation-sample --contract-elements all --contract-tests present`。契約の全部の要素に保留でもテストがあり、表の契約テストは通り、見本のシナリオが 1 本以上回る/);
  assert.match(acc, /一括チェックが、絞らずに回して通る \(`node scripts\/check\.mjs --mode ci`\)/);
  assert.match(acc, /本番のコードにテスト用の分岐が無いことなど、機械で確かめにくい条件は、手順 6 の「目で確かめる項目」で確かめる。/);
  assert.match(acc, /壊して確かめる項目は、対象リポではなく写しで行う。/);
  assert.match(s3, /3 回続けて満たさなければ、報告を添えて人に見せ、先へ進まない/);
  // 担当の手順書と、受理の検査の文書
  const fnd = read('skills/d2-foundation/SKILL.md');
  assert.match(fnd, /言語や道具ごとのひな形は無い。どの言語・どのティア構成でも、同じ手順で作る。/);
  assert.match(fnd, /\| ひな形に頼らない \| 従うのは、決定の記録・開発ルール・契約・実行設定である。/);
  assert.match(fnd, /\| 表の契約テスト \| \*\*通る\*\* \|/);
  assert.match(fnd, /\| コマンド・operation・メッセージの契約テスト \| \*\*中身を全部書いて、保留にする\*\* \|/);
  assert.match(fnd, /保留は、\*\*要素のまとまり \(外側\) に付ける\*\*。/);
  assert.match(fnd, /後の段が頼る決めごと \(step から使う部品の呼び方、未実装の入口のふるまい、契約テストの保留の外し方など\) が、決定の記録にも開発ルールにも無い \| 基盤の決めごとの文書 `docs\/foundation\/conventions\.md` \(上の「基盤の決めごと」\)。決定への課題にしない \|/);
  assert.doesNotMatch(fnd, /genSkeleton|genTestSupport|genCi\b|genQlty|installTierPackages|phase=|\| F\d \|/);
  const accDoc = read('skills/d2-foundation/references/acceptance.md');
  for (const id of require(path.join(PLUGIN, 'skills/d2-foundation/scripts/checkFoundation.js')).CHECK_IDS) assert.ok(accDoc.includes(`| \`${id}\` |`), `受理の検査の項目 ${id} が文書にある`);
  assert.match(accDoc, /壊して確かめる項目は、\*\*対象リポではなく写しで行う\*\*/);
  assert.equal((accDoc.slice(accDoc.indexOf('## 目で確かめる項目')).match(/^\| \d+ \|/gm) || []).length, 11, '目で確かめる項目は 11 個');
  assert.match(accDoc, /\| 11 \| シナリオの道具が、見本の step 定義を実行設定の置き場から読んでいる \(受理の検査の `sample_steps` が `details\.unverified: true` を返したときだけ\)/);
  assert.doesNotMatch(accDoc + fnd, /\bC\d{1,2}\b/, '条件を内部の ID で呼ばない');
  // 派遣表
  assert.match(row(read(TEMPLATE), /^\| ③ 基盤 \|/), /`d2-foundation` \| 既定 \| `受理の検査の --base: <担当を派遣する前の commit の ID>`/);
  assert.match(wsRow('③ 基盤'), /`<tier-dir>\/\*\*`、`<tier-dir>\/<contract-tests>`、`<migrations>`/);
  assert.match(wsRow('③ 基盤'), /distillery2 が作るファイルは変えない \(受理の検査が、変更を誤りにする\)/);
  assert.match(read(TEMPLATE), /基盤 \(③ 基盤\) の write-set は、`git status` との照合ではなく、`checkFoundation\.js` の範囲の項目で確かめる/);
  assert.match(read(TEMPLATE), /例外: ③ の画面部品 \(d2-design\) は完了報告/);
  assert.match(read(TEMPLATE), /例外: 手順書が回すスクリプトの内部の git/);
});

test('差し戻し後の integrate: 必ず派遣し、結線変更なしなら wiring_changed: false', () => {
  const integrate = row(read(SKILL), /^\| \*\*integrate\*\* \|/);
  assert.match(integrate, /必ず派遣/);
  assert.match(integrate, /wiring_changed: false/);
});

// 0.1.27: 還流は UC の外の独立した段階。溜まった課題ファイルを worktree 1 つでまとめて直し、git の状態遷移は feedbackBatch.js が行う。
// 外部レビュー (計画 3 ラウンド) で決めた要点を固定する。状態遷移そのものは tests/distillery2/lib/feedbackBatch.test.js が使い捨てリポジトリで確かめる
function section(rel, start, end) {
  const t = read(rel);
  const i = t.indexOf(start);
  assert.ok(i >= 0, `${rel}: ${start}`);
  const j = end ? t.indexOf(end, i + 1) : -1;
  return t.slice(i, j < 0 ? undefined : j);
}
const ROUTING = 'skills/d2-run/references/routing.md';
const deliverSection = () => section(SKILL, '## main マージ (deliver 段階)', '## 課題ファイル');
/** routing.md の節 (見出しから次の同じ深さ以上の見出しまで) */
const routingSection = (head) => {
  const t = read(ROUTING);
  const i = t.indexOf(head);
  assert.ok(i >= 0, `${ROUTING}: ${head}`);
  const level = head.match(/^#+/)[0].length;
  const rest = t.slice(i + head.length);
  const m = rest.match(new RegExp(`\\n#{1,${level}} `));
  return t.slice(i, m ? i + head.length + m.index : undefined);
};
const autoSelect = () => section(SKILL, '自動選択 (起動時に作業 branch と段階を決める)', '## 原則');
const NEXT_ACTION = 'skills/d2-common/scripts/nextAction.js';

const PR_DELIVERY = 'skills/d2-run/references/pr-delivery.md';

test('0.5.0: 手順書に gh のコマンドを直接書かない (GitHub に依存する操作は deliverPr.js に閉じ込める)。issue は使わない', () => {
  for (const rel of [SKILL, DELIVERY, PR_DELIVERY, RUN_STATE, TEMPLATE, 'skills/d2-run/references/routing.md', 'skills/d2-run/references/troubleshooting.md', 'skills/d2-decide/SKILL.md', 'skills/d2-contract/SKILL.md', 'skills/d2-foundation/SKILL.md']) {
    assert.doesNotMatch(read(rel), /\bgh (pr|issue|auth|repo)\b/, `${rel} に gh のコマンドがある`);
  }
  const t = read(SKILL);
  assert.doesNotMatch(t, /PR \/ issue は作らない/);
  assert.match(t, /main へは PR で取り込む \(実行設定の `delivery: pr`。既定。GitHub flow\)。GitHub に置かないリポは `delivery: local` にして、手元で取り込む。issue は使わない \(課題はファイルにする\)。/);
  assert.match(read(PR_DELIVERY), /GitHub に依存する操作 \(push・PR の作成・CI の結果・取り込み\) は `<PR>` だけが行う。進行役は GitHub の CLI を直接呼ばない/);
  assert.match(read(PR_DELIVERY), /issue は使わない \(課題はファイル。/);
});

test('0.1.27: UC は main マージで終わる。main マージの squash の前に UC の課題を課題ファイルにする', () => {
  assert.match(read(RUN_STATE), /`scenario → contract → scaffold → tier → contract-gate → integrate → verify → review → asbuilt → deliver`\n/);
  const t = read(SKILL);
  assert.ok(!t.includes('| **feedback** |'), '④ の表に feedback の段階が無い');
  assert.match(row(t, /^\| \*\*deliver\*\* \|/), /`unfiled_issues` が空/);
  const d = deliverSection();
  const order = ['feedbackBatch.js file-issues <run>', '`impl(<slug>): issues to feedback` で commit', 'git reset --soft <base_head>', '引数が `merge=hold` なら、ここで止めて報告する', '`git merge --ff-only feature/<slug>`', '`impl(<slug>): delivered` で commit', '`git push origin main`', '`git branch -d feature/<slug>`'];
  let last = -1;
  for (const o of order) { const i = d.indexOf(o); assert.ok(i > last, `main マージの順: ${o}`); last = i; }
  assert.match(d, /force push はしない/);
  assert.match(read(DELIVERY), /UC の課題がすべて課題ファイルになっている \(`runState\.js status` の `unfiled_issues` が空/);
});

test('0.1.26: 旧形式の run は確認ページで聞き、d2-run が mark-legacy-delivered で印を付けて commit する', () => {
  const d = deliverSection();
  assert.match(d, /`legacy_order: true`/);
  assert.match(d, /確認ページで人に聞く/);
  assert.match(d, /`node runState\.js mark-legacy-delivered <run>`/);
  assert.match(d, /`impl\(<slug>\): legacy delivered` で main に commit/);
  assert.match(d, /\*\*main に切り替えて\*\* \(`git switch main`/);
  assert.match(d, /`node runState\.js invalidate <run> feedback <理由>`/);
});

test('0.3.0: 自動選択は nextAction.js が決め、進行役は action ごとの表に従ってからもう一度呼ぶ。順はスクリプトの冒頭が正 (進行中 → 途中 → push → 写し直し待ち → 旧形式・移行 → 連鎖の上限 → 上流の課題 → 開き直し → 次の機能)', () => {
  const a = autoSelect();
  assert.match(a, /`node <skills>\/d2-common\/scripts\/nextAction\.js <リポのルート> \[--uc <slug>\] \[--stage <段>\] \[--fix-notes\]` を呼ぶ \(読むだけ。JSON 1 行の `action`\)/);
  assert.match(a, /表の手順の後は\*\*もう一度呼ぶ\*\*[^\n]*機能を取り込んだら「完了報告」で終了する/);
  for (const act of ['requirements', 'cleanup', 'continue-feature', 'resume', 'finish-resume', 'continue-upstream', 'switch-main', 'push', 'legacy', 'migrate', 'batch', 'limit-chain', 'plugin-blocked', 'requirements-diff', 'decide-diff', 'foundation-diff', 'reopen', 'uc', 'delivered', 'refuse', 'none']) {
    assert.match(a, new RegExp('`' + act + '`'), `action ${act} の行`);
  }
  assert.match(a, /0\.1\.x の還流で止まった課題 \(`stopped: true`\) も同じに扱う/, '止まった課題もきっかけにする (止まる理由だった還流が無くなった)');
  assert.match(a, /課題は戻し先のステップ \(`target_step`。無い古い課題は `kind` から\) で振り分ける/);
  assert.match(a, /force push はしない/);
  const head = read(NEXT_ACTION).split('*/')[0];
  const order = ['1  最初の段', '2  片付け', '3  進行中の機能', '4  途中の写し直し', '5  push のやり直し', '6  写し直し待ち', '7  旧形式・移行', '8  連鎖の上限超え', '9  上流の課題', '10 プラグインの課題', '11 開き直し', '12 次の機能'];
  let last = -1;
  for (const o of order) { const i = head.indexOf(o); assert.ok(i > last, `自動選択の順: ${o}`); last = i; }
  assert.match(head, /名指し \(--uc \/ --stage\) は 1・2 の後に、3・4・6 に当たるもの/);
});

test('0.1.27: 要求の差分: 一括承認、外す課題はやり直し、残す課題は hold、trailer で記録、要求で止まった UC の feature を退避', () => {
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /\*\*承認は一括\*\*/);
  assert.match(r, /`git checkout -- docs\/requirements` と `git clean -fd -- docs\/requirements`/);
  assert.match(r, /`feedbackBatch\.js hold <issue> --reason-file <ファイル>`/);
  assert.match(r, /`Feedback-Consumed: docs\/feedback\/<issue>\.md`/);
  assert.match(r, /`Feedback-Dismissed: docs\/feedback\/<issue>\.md`/);
  assert.match(r, /上流で止めた UC の feature は消さない \(止めた課題がすべて main から消えると、次の自動選択が `resume` を返して写し直す/);
  assert.doesNotMatch(r, /abandoned/);
  assert.match(r, /requirement_all/);
  assert.match(row(read(TEMPLATE), /^\| ① 要求 /), /未処理の要求の課題ファイルのパス/);
  assert.match(read('skills/d2-requirements/references/diff-update.md'), /課題ファイルは読むだけで、消さない/);
});

test('0.2.0: 還流の段階は無い。課題は戻し先で直し、途中で止まった 0.1.x の還流は片付けるだけ (FB merge は取り込み済みの後始末、それ以外は FB abandon)', () => {
  const t = read(SKILL);
  assert.doesNotMatch(t, /^## 還流/m, 'd2-run に還流の節が無い');
  for (const c of ['FB start', 'FB commit-issue', 'FB regen', 'FB record-static', 'FB record-gate', 'FB finalize', 'FB decide', 'FB rebuild', 'FB stop-issue']) {
    for (const rel of [SKILL, ROUTING, TEMPLATE, DIRECT_IO]) assert.ok(!read(rel).includes(c), `${rel} に廃止したサブコマンド ${c} が残っている`);
  }
  assert.doesNotMatch(read(TEMPLATE), /^\| 還流/m, '派遣表に還流の行が無い');
  assert.doesNotMatch(read('skills/d2-contract/SKILL.md'), /mode=feedback/, '契約の課題は機能を巻き戻すか開き直して mode=uc で直す');
  assert.doesNotMatch(read('skills/d2-foundation/SKILL.md'), /phase=all \| finish \| rules/);
  const mig = routingSection('## 途中で止まった還流');
  assert.match(mig, /`cleanup` \(取り込み済み\): `FB merge` で push と片付けを終える/);
  assert.match(mig, /確認ページ `page:migration:abandon` \(推奨: 捨てる。課題ファイルは main に残り、戻し先で扱い直す\) → `FB abandon` \(課題ファイルが main に無ければ拒む\)/);
  assert.match(autoSelect(), /\| `legacy` \/ `migrate` \/ `batch` \| main-merge\.md「旧形式の run」\/ 下の「移行」\/ routing\.md「途中で止まった還流」 \|/);
});

test('0.1.28 / 0.3.0: 起動時: 移行は課題を数える前。main マージ済みの feature は進行中とみなさず片付ける (旧形式は退避して -D)。上流の差分と写し直しの後は自動選択をもう一度呼んで続け、main マージの後は次の機能へ自動で続けない', () => {
  const a = autoSelect();
  assert.match(a, /移行 \(`migrate`\): run ごとに `FB file-issues <run>` → `genDocsReadme\.js` → `git add -A -- docs \.distillery\/runs\/<slug>` → `impl\(<slug>\): issues to feedback`/);
  assert.match(a, /その feature を checkout していれば clean を確かめて `git switch main`/, 'checkout 中の branch は消せない');
  assert.match(a, /`legacy: true` なら `git update-ref refs\/distillery2\/legacy\/<slug>\/<ts> feature\/<slug>` で退避してから `git branch -D`、それ以外は `git branch -d`/);
  assert.match(a, /プラグインへ持ち帰る課題 \(`kind: plugin`\) はきっかけにしない/);
  const head = read(NEXT_ACTION).split('*/')[0];
  assert.ok(head.indexOf('7  旧形式・移行') < head.indexOf('9  上流の課題'), '移行は課題を数える前');
  assert.match(head, /main の run に main マージの done がある feature\/\*/);
  const d = deliverSection();
  assert.match(d, /`feature\/<slug>` が残っていれば `git update-ref refs\/distillery2\/legacy\/<slug>\/<ts> feature\/<slug>` で退避してから `git branch -D feature\/<slug>`/);
  assert.match(d, /その後は自動選択をもう一度呼ぶ/);
  assert.doesNotMatch(d, /commit してから還流へ進む/);
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /7\. 自動選択をもう一度呼んで続ける \(写し直し待ちの機能・次の上流の差分・次の UC\)/);
  assert.match(r, /`git commit -F <本文ファイル>`/);
  const done = section(SKILL, '## 完了報告', '## 細目の文書');
  assert.match(done, /次の機能へは自動で続けない/);
  assert.match(done, /\| 上流の差分と写し直しの後 \| 報告を控えて自動選択をもう一度呼んで続ける/);
  const del = read(DELIVERY);
  assert.match(del, /## 旧形式の片付け/);
  assert.match(del, /`git update-ref refs\/distillery2\/legacy\/<slug>\/<ts> feature\/<slug>` で退避してから `git branch -D feature\/<slug>`/);
  assert.match(read(RUN_STATE), /起動時の移行 \(`feedbackBatch\.js scan` の `unfiled_runs`。自動選択の `migrate`\)/);
});

test('0.1.28: main マージ: gates.json が無ければ全段を 1 回通す。課題 0 件なら issues to feedback の commit を作らない。stage は docs と <run> を指定 (docs/feedback は名指ししない)', () => {
  const d = deliverSection();
  assert.match(d, /古さは比べず、\*\*常に\*\* `runGates\.js --uc <slug> --tiers <use-cases\.yaml の tiers>` で全段を 1 回通して/);
  assert.match(d, /結果の `filed` が空でなければ `genDocsReadme\.js` を回し、`git add -A -- docs \.agents\/memory \.distillery\/runs\/<slug>` して `impl\(<slug>\): issues to feedback` で commit/);
  assert.match(d, /`filed` が空 \(課題 0 件\) なら commit を作らない/);
  assert.match(d, /`git add -A -- docs \.distillery\/runs\/<slug>` \(main マージの done・events・README・課題一覧の README/);
  assert.doesNotMatch(d, /git add -A -- docs\/feedback/, 'docs/feedback は無いことがあるので名指ししない');
});

test('0.1.28 / 0.2.0: 決定の差分: 結果ファイルで分岐し、reason_kind plugin は reclassify で kind: plugin に (止めない)、scope は人に返す。plugin の課題は自動選択のきっかけにしない', () => {
  const dd = routingSection('### 決定の差分');
  assert.match(dd, /`reason_kind: plugin` は「プラグインの不具合」\(理由をファイルに書いて `FB reclassify <issue> --reason-file <ファイル> --co-author "<attribution の値>"` でプラグインへ持ち帰る課題にする\)/);
  assert.match(dd, /`reason_kind: scope` は auto なら人に返し \(推奨: 戻し先を基盤にする\)、recommend なら推奨どおり課題の `target_step` を `foundation` に書き換え/);
  const put = section(SKILL, '## 課題ファイル', '## 完了報告');
  assert.match(put, /`kind: plugin` \(プラグインへ持ち帰る課題\): 自動選択のきっかけにしない。distillery2 を直した後に人が消す \(commit 済みのファイルは、そのファイルを追跡している branch で `git rm` して commit。まだ commit していないファイルは `rm`\)/);
  const done = section(SKILL, '## 完了報告', '## 細目の文書');
  assert.match(done, /プラグインへ持ち帰る課題 \(`scan` の `plugin`\)/);
  const del = read(DELIVERY);
  assert.match(del, /\| Feedback-Reclassified \/ Feedback-Kind-Original \|/);
  // 決定の差分の手順は細目の文書に分けた (本体は呼ばれ方の表から指す)
  assert.match(read('skills/d2-decide/SKILL.md'), /\| `mode=feedback issue=<課題> result=<結果ファイル>` \|[^\n]*\[references\/feedback\.md\]\(references\/feedback\.md\)/);
  const t = read('skills/d2-decide/references/feedback.md');
  assert.match(t, /`reason_kind: plugin`/);
  assert.match(t, /`reason_kind: scope`/);
  // 結果ファイルの形は、欄ごとの表で書く (値と、要るとき。checkAdrDiff.js --result が同じ形を確かめる。実地確認 T1 問題 15)
  assert.match(t, /\| `reason_kind` \| `plugin` か `scope` \(手順 2 の表\) \| `blocked` \|/);
  assert.match(t, /\| `foundation_work` \| [^|]*基盤で要る作業が無ければ空の配列 `\[\]` \| `applied` \|/);
  // 0.5.0: 決定に合わせて基盤で要る作業は、結果ファイルの foundation_work と基盤への課題の両方に書かせ、進行役が機械で確かめる (報告文では判断しない)
  assert.match(t, /`\[\{"what": "<作業の要点>", "issue": "<引き継ぎファイルの upstream_issues の id>"\}\]`/);
  assert.match(t, /報告の本文にだけ「基盤で直す」と書かない/);
  assert.match(dd, /`node <skills>\/d2-decide\/scripts\/checkAdrDiff\.js --result <結果ファイル> --handoff <その担当の引き継ぎファイル>` が exit 0/);
  assert.match(t, /\.distillery\/logs\/decide-<issue>\.result\.json/, '結果ファイルは還流のバッチの外');
  assert.match(read('skills/d2-run/references/troubleshooting.md'), /受理の検査[\s\S]*1 つの sh にまとめたものが同じ症状で止まった/);
});

test('0.2.0: 決定の差分・基盤の差分: clean な main で回し、決定は ADR → 索引・ルール・アーキテストの作り直し → static (run 名は d2-feedback) → レビュー → 確認ページ → 課題の消費と commit → 止めた feature の退避', () => {
  const dd = routingSection('### 決定の差分');
  const order = ['「上流の差分の branch」の 1 で branch を切る', 'sub `d2-decide mode=feedback issue=<docs/feedback/<issue>.md> result=<.distillery/logs/decide-<issue>.result.json>`', '`node <skills>/d2-decide/scripts/genAdrIndex.js', '`node <skills>/d2-foundation/scripts/genRules.js', '`node <skills>/d2-foundation/scripts/genArchTests.js', '`runGates.js --uc d2-feedback --only static`', '決定のレビュー', '`page:decide:approve`', '`decide: feedback (adr)`', '`git rm`', '`decide: feedback` で commit (trailer `Feedback-Consumed:`)', '「上流の差分の branch」の 3 で main へ確定する', '上流で止めた機能の feature は消さない'];
  let last = -1;
  for (const o of order) { const i = dd.indexOf(o); assert.ok(i > last, `決定の差分の順: ${o}`); last = i; }
  assert.match(dd, /派遣表「② 決定の差分 \(ADR\)」/);
  assert.match(dd, /落ちた対象が、取り込み済みの機能のテストか、そのテストが確かめるコードなら、先に下の「共通の変更への追随」。ほかは「人に返すとき」の表のゲートの再失敗の行に従う: auto は人に返し、recommend は担当を 2 回まで派遣し直して 3 回目で人に返す/);
  assert.doesNotMatch(dd, /worktree/, '決定の差分は本体の作業ツリーで回す (還流の worktree は使わない)');
  // 0.3.0: 決定のレビューの基盤向けの指摘は main に戻さず、同じ branch で基盤の差分まで回して確定する (指摘の連鎖を断つ)
  assert.match(dd, /戻し先が foundation の指摘のうち、担当の反証の理由が「直さないと、この決定の直しを確定できない」と書いたものだけを、課題ファイルにして main に戻さず、5 の 2 つの commit の後に\*\*同じ branch のまま\*\*下の「基盤の差分」の 2〜4 で直してから確定する \(ほかは `--non-blocking` で記憶に置き、この branch では直さない/);
  // 基盤向けの指摘を残したら、決定の差分では確定しない (確定は基盤の差分の 4 の 1 回だけ)
  const s3 = dd.indexOf('3. 4 で基盤向けの指摘を残したか、2 で実行設定の差の課題ができたなら、ここでは確定せず');
  // 決定の直しで実行設定に出る欄が変わったら、機械で見つけて基盤への課題にする (進行役が気づくことに頼らない。人には聞かない)
  assert.match(dd, /開発ルールとアーキテストを 3 と同じコマンドで作り直す[^\n]*→ 実行設定の差を調べる \(下の「実行設定の差」\) → 反映した課題を `git rm`/);
  assert.match(dd, /`node <skills>\/d2-foundation\/scripts\/configDrift\.js --cwd \. --file-issue --chain-from <この差分で直している 1 件目の課題ファイル>`/);
  assert.match(dd, /「人に返すとき」の表の上流への課題として人に聞かない \(auto でも止まらない\)/);
  assert.match(routingSection('## 人に返すとき'), /決定の差分が機械で作る実行設定の差の課題は、auto でも人に聞かない/);
  assert.ok(s3 > dd.indexOf('`decide: feedback` で commit') && s3 < dd.indexOf('「上流の差分の branch」の 3 で main へ確定する'), '確定の前に基盤の差分へ分岐する');
  assert.match(dd, /非機能グレード表の根拠だけの訂正 \(レベルを変えない\) なら ADR は足さず表だけを直す/);
  const fd = routingSection('### 基盤の差分');
  assert.match(fd, /開発ルール・実行設定・一括チェック \(distillery2 のスクリプトが作るもの\) は進行役がスクリプトを回し直す[^\n]*、骨格・テストの土台・qlty の設定・CI の定義・契約テスト \(担当が作るもの\) は sub `d2-foundation` \(派遣表「③ 基盤」[^\n]*、契約の骨格は sub `d2-contract mode=skeleton` \(UC がある契約は[^\n]*「反証して直す派遣の引数」[^\n]*\)、画面部品は sub `d2-design mode=feedback items=<直すファイルと直す内容を 1 行ずつ>`[^\n]*どの派遣も再実行して安全。/);
  assert.match(fd, /③ の 4 と同じく `git add contracts docs\/design` → `foundation: feedback \(contracts and design\)` で commit する[^\n]*続けて ③ の 5 の 1 のスクリプト \(契約込みの作り直し・構成図・画面部品の取り込み\) を回し直す。/);
  assert.match(fd, /基盤の担当を派遣する前に、ここまでの変更を `foundation: feedback \(rules and config\)` で commit する/);
  assert.match(fd, /`validateUcIndex\.js contracts --json --keep-from <契約の比較元>` が exit 0 も足す \(契約の比較元は、この差分の branch を切ったときの main の commit。/);
  assert.match(fd, /受理は ③ の「受理の検査 \(手順 5\)」と同じ/);
  assert.doesNotMatch(fd, /phase=/);
  assert.match(fd, /`foundation: feedback`/);
  assert.match(row(read(TEMPLATE), /^\| ② 決定の差分 \(ADR\) \|/), /本体の作業ツリー \(clean な main\) で派遣する \(worktree は使わない/);
  assert.match(wsRow('② 決定の差分 (ADR)'), /`docs\/adr\/\*\*`、`docs\/nfr\/\*\*`、`\.distillery\/logs\/decide-<issue>\.result\.json`/);
});

test('0.1.27 / 0.2.0: 上流で止めるときは課題ファイルを一時の worktree から main に入れ、blocked_on_upstream を記録して停止する。一時の branch は feedback-req/', () => {
  const t = read(SKILL);
  const rev = t.slice(t.indexOf('## 人レビュー'), t.indexOf('## main マージ (deliver 段階)'));
  assert.match(rev, /「要求を直す」があれば `issues\/` に下書き \(`target_step: requirements`\) を書き、routing\.md「上流で止めるとき」の手順で止める/);
  assert.match(rev, /要求の差分が課題を反映した後、写し直して scenario から続ける/);
  const up = routingSection('### 上流で止めるとき');
  assert.match(up, /`git worktree add \.distillery\/worktrees\/<slug>\/<issue> -b feedback-req\/<slug>\/<issue> main`/);
  assert.match(up, /`git fetch \. feedback-req\/<slug>\/<issue>:main`/);
  assert.match(up, /remote `origin` があれば `git push origin main`/);
  assert.match(up, /`<RS> event <run> blocked_on_upstream --data-file <json>` \(`\{"issues": \[\{"id": "<課題ファイルの名前 \(\.md を除く\)>", "target": "<戻し先>", "resume_from": /);
  assert.match(up, /feature の\*\*変更をすべて\*\* commit する: `node <skills>\/d2-common\/scripts\/implPaths\.js add --slug <slug>`/, '実装の途中のコードも残す (写し直しで運ぶ。ティアのフォルダは実行設定から引く。0.5.0)');
  assert.doesNotMatch(up, /git fetch \. feedback\/<slug>/);
  assert.match(section(SKILL, '## 課題ファイル', '## 完了報告'), /一覧 `docs\/feedback\/README\.md` は genDocsReadme が生成する/);
});

test('0.1.27: run-state の feedback_filed は課題ファイルにした記録。取り込んだ記録は trailer。feedback_deferred は旧記録だけ', () => {
  const rs = read(RUN_STATE);
  assert.match(rs, /\| feedback_filed \| UC の課題を課題ファイルにした記録。`\{kind, ref, issue_path\}`/);
  assert.match(rs, /取り込んだ記録は commit の trailer \(`Feedback-Consumed:`\)/);
  assert.match(rs, /\| feedback_deferred \| \(0\.1\.25 までの記録だけ。0\.1\.26 からは書かない\)/);
  assert.match(rs, /main マージ済みの正は `stages\/deliver\.done\.yaml`/);
  assert.match(rs, /`unfiled_issues`/);
  const del = read(DELIVERY);
  for (const k of ['Feedback-Consumed', 'Feedback-Dismissed']) assert.match(del, new RegExp(`\\| ${k} `));
  assert.match(del, /0\.1\.27〜0\.1\.36 の還流の commit には `Feedback-Kind`・`Feedback-From-UC`・`Feedback-Result`・`Feedback-Stopped` もある \(読むだけ。0\.2\.0 は書かない\)/);
});

test('0.1.29: 手順書のパスは <skills>/ 記法。各 SKILL.md が d2-common の「パスの書き方」を参照し、CLAUDE_PLUGIN_ROOT は d2-common の 1 か所だけ', () => {
  const common = read('skills/d2-common/SKILL.md');
  assert.match(common, /^## パスの書き方$/m, '節名は固定 (各スキルがこの名前で参照する)');
  assert.match(common, /`<skills>` = スキル群のディレクトリ \(このスキルの `SKILL\.md` がある場所の 1 つ上\)/);
  assert.match(common, /`<skills>` = `\$\{CLAUDE_PLUGIN_ROOT\}\/skills`/);
  assert.match(common, /`<skills>` = `~\/\.agents\/skills`/);
  for (const d of fs.readdirSync(path.join(PLUGIN, 'skills'))) {
    if (d === 'd2-common') continue;
    assert.match(read(`skills/${d}/SKILL.md`), /\[\.\.\/d2-common\/SKILL\.md\]\(\.\.\/d2-common\/SKILL\.md\) の「パスの書き方」/, `${d} が d2-common の定義を参照する`);
  }
  assert.match(read(SKILL), /`FB` = `node <skills>\/d2-common\/scripts\/feedbackBatch\.js --cwd <リポのルート>`/);
  assert.match(read(TEMPLATE), /固定指示のパスは `<skills>\/\.\.\.` を絶対パスに展開して/);
  assert.match(row(read(TEMPLATE), /^\| ④ verify /), /<skills>\/d2-implement\/references\/tier-impl\.md/, '0.1.31: 固定指示のパスは d2-verify ではなく派遣表 (d2-run) が持つ');
});

test('0.1.29: 文言の穴 (モデル ID の流用・フル sha・旧形式は常に -D・鮮度検査のコマンド・record-gate の detail・tiers のカンマ区切り・受理の検査は 1 コマンドずつ)', () => {
  const t = read(SKILL);
  assert.match(t, /run の `models_resolved` に解決済みの ID があればそれを流用し、別名で記録し直さない/);
  assert.match(t, /"squash":"<squash commit のフル sha \(git rev-parse HEAD\)>"/);
  const d = deliverSection();
  assert.match(d, /常に退避してから `-D`/);
  assert.doesNotMatch(d, /祖先でないので `-d` は拒まれる/);
  assert.match(read(DELIVERY), /祖先でないことがあり `-d` では消せないので、常に退避してから `-D`/, 'git-delivery も同じ説明 (差分レビュー 3 ラウンド目)');
  assert.doesNotMatch(read(DELIVERY), /祖先でなく、`-d` は拒まれる/);
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /`node <skills>\/d2-common\/scripts\/lib\/basis\.js check <対象ファイル…> requirements=docs\/requirements adr=docs\/adr contracts=contracts`/);
  assert.match(r, /as-built がまだ無ければ省く/);
  assert.match(r, /STALE は完了報告に載せるだけで、自動では追随しない/);
  assert.match(routingSection('### 決定の差分'), /索引・開発ルール・アーキテストを作り直す \(1 コマンドずつ\)/);
  assert.match(t, /\*\*関与ティアの決め方\*\*[^\n]*`--tiers` にはカンマ区切りで渡す。例 `--tiers frontend,backend-api`/, '④ の正本にも区切り文字 (差分レビュー 1 ラウンド目)');
  assert.match(read(DELIVERY), /"squash":"<フル sha>"[^|]*sha は短縮しない/);
  assert.match(read('skills/d2-run/references/troubleshooting.md'), /0\.1\.28 の試し運転でも `genDocsReadme\.js; echo exit=\$\?`/);
});

test('0.1.30 L1/M4/M2/M3: 名指し起動でも main マージ済みの feature を片付ける。事前回答が選べなければ止まる。models_resolved は遅らせた場合だけ。squash の前に件名の検査', () => {
  const a = autoSelect();
  assert.match(a, /名指し \(`uc=` \/ `stage=`\) は片付けの後に、進行中・途中・写し直し待ちのものが別にあれば `refuse` になる/);
  assert.match(a, /`delivered` で `notes\.uncovered_done` に入っていれば stage-requirements\.md「やり直し」/);
  assert.match(read(SKILL), /\| 1 \| 引数を解釈し、上の自動選択で段階を決める \(`uc=` \/ `stage=` の名指しも `nextAction\.js` に渡す\) \|/);
  assert.doesNotMatch(read(SKILL), /事前に与えられた回答/, 'headless の事前回答の規定は mode=recommend に置き換えた (0.2.0)');
  const d = deliverSection();
  assert.match(d, /6\. main の上で、④ の冒頭で遅らせた場合だけ `models_resolved` を記録し \(遅らせた = run の events に解決済み ID の `models_resolved` が無い。冒頭で記録済みなら記録しない/);
  assert.match(read(DELIVERY), /④ の冒頭で遅らせた場合だけの `models_resolved` \(遅らせた = run の events に解決済み ID の `models_resolved` が無い/, 'git-delivery も同じ条件 (差分レビュー 1 ラウンド目の指摘 2。0.1.32 O1 で判定基準)');
  assert.match(d, /1\. \*\*件名の検査\*\* \(最初に\): `git log <base_head>\.\.HEAD --format=%s` がすべて `impl\(<slug>\): ` か `req\(<slug>\): ` で始まる。そうでなければ UC 外の commit が混ざっているので、gates\.json の作り直しも課題ファイルの commit もせず止まって報告する/);
  const sq = section(DELIVERY, '## 手順 (squash)', '## 手順 (main への取り込み)');
  assert.match(sq, /件名がすべて `impl\(<slug>\): ` か `req\(<slug>\): ` で始まる。段階ごとの commit の規則/);
  assert.match(sq, /\*\*main マージ 1 の冒頭で検査済み\*\*/);
  assert.match(sq, /squash せず止まって報告する \(混ざった commit の一覧を添える/);
  assert.doesNotMatch(sq, /staged が当該 UC の変更だけであることを確認する/, '件名の検査に置き換えた');
});

test('0.1.32 J2: 残った作業は種類ごとの宛先へ (design → d2-design mode=feedback → importUi → frontend の unit の回帰 / assumption → assumption_resolved)。UC への持ち越し (carry_over) は無い。既存の持ち越しは要求の差分で流す', () => {
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /既存の持ち越し \(0\.1\.30〜0\.1\.31 形式の残った作業: `FB scan` の `carry_over_rows` \(`use-cases\.yaml` の `carry_over` の行\) と `carry_over_pending`\) が残っているときは、要求の課題が 0 件でも入る/);
  assert.match(r, /\*\*既存の持ち越しを先に控える\*\*: `FB scan` の `carry_over_rows` \(slug と items\) と `carry_over_pending` \(slug と items\) を 3 の材料として書き留める\n\n控える理由: 2 の再生成は `carry_over` の行を引き継がず消すので、2 の後には読めない/);
  assert.match(r, /報告の次の 3 つの欄を、3 の材料に控える。[\s\S]{0,80}\| 「残った作業」 \| 要求担当の write-set の外で必要になった作業。種類 `design` \/ `assumption` と対象付き \|\n\| 「決定と違う反映」 \|[^\n]*\n\| 「仮に決めた反映」 \|/);
  assert.match(r, /要求の課題が 0 件 \(既存の持ち越しだけ\) なら要求担当は派遣せず、`node <skills>\/d2-requirements\/scripts\/genUseCases\.js` を回して/);
  assert.match(r, /\*\*「仮に決めた反映」\*\* \(課題ごとに選んだ案・理由。無ければ「なし」。「決定と違う反映」と並べて載せる/);
  assert.match(r, /\*\*「残った作業」\*\* を種類ごとに載せ、1 件ずつ「\*\*対応する \/ 無視\*\*」で聞く/);
  assert.doesNotMatch(r, /次の UC で拾う \/ 無視/);
  assert.doesNotMatch(r, /見込みの宛先/);
  assert.match(r, /報告が `packages\/ui\/<相対パス>` \(取り込み先\) で書いていたら `docs\/design\/storybook-app\/src\/<相対パス>` に読み替え、実在を確かめる。無ければ「対応づけられない」と出して派遣しない/);
  assert.match(r, /既存の持ち越し \(1 で控えた `carry_over_rows` と `carry_over_pending` の `items`\) も同じ一覧に載せる/);
  assert.match(r, /4\. 承認されたら、まず「対応する」残った作業を種類ごとの宛先に流す/);
  assert.match(r, /sub `d2-design mode=feedback items=<項目のファイル \(docs\/design\/storybook-app\/src\/<相対パス>。stories も部品も\) と直す内容を 1 行ずつ>` \(派遣表「① 要求の差分 \(画面部品\)」/);
  assert.match(r, /`node <skills>\/d2-design\/scripts\/validateScreens\.js docs\/design\/screens\.yaml --app docs\/design\/storybook-app\/src --use-cases docs\/requirements\/use-cases\.yaml` が exit 0/);
  assert.match(r, /`node <skills>\/d2-foundation\/scripts\/importUi\.js --from docs\/design\/storybook-app --cwd \.` で `packages\/ui\/\*\*` に取り込み直す \(前回の一覧にあって消えたファイルは消える\)/);
  assert.match(r, /- \*\*項目がすべて「直した」\*\*\n[\s\S]{0,200}- 報告に「直せない \(理由\)」が 1 件でもあれば受理せず、変更を捨てて/);
  assert.match(r, /1 つの項目に複数の id \(例「A-004 \/ A-005 \/ A-006」\) があれば \*\*id ごとに分けて\*\*候補を列挙し、id ごとの選択から `targets` の要素を 1 つずつ組む/);
  assert.match(r, /`tiers` に frontend を含むものごとに `runGates\.js --uc <slug> --tiers frontend --only unit` を回す[^\n]*落ちたら止まって報告する/);
  assert.match(r, /`node runState\.js event \.distillery\/runs\/<slug> assumption_resolved --data-file <json>`/);
  assert.match(r, /\{"targets": \[\{"tier": "<tier>", "attempt": <n>, "id": "A-xxx"\}\], "decision": "<要求の差分の決定の要点>", "by": "req: feedback"\}/);
  assert.match(r, /無い組は拒む。最新でない attempt の前提も閉じられる。AssumptionRecord の yaml は変えない/);
  assert.match(r, /`node runState\.js event \.distillery\/runs\/<slug> carry_over_migrated --data-file <json>`/);
  assert.match(r, /`git add -A -- docs \.agents\/memory packages\/ui \.distillery` \(`packages\/ui` は design の作業があったときだけ/, '.distillery の下の引き継ぎ・決めたことの記録・レビュー・やり直す UC の退避も同じ commit に入る');
  assert.match(r, /閉じた前提 \(`assumption_resolved`\) も同じ: 完了報告に「閉じた前提[^\n]*as-built は次にその UC を回したときに反映/);
  // 自動選択
  assert.match(read(NEXT_ACTION), /9  上流の課題        要求の課題か既存の持ち越し → requirements-diff/);
  assert.match(read(NEXT_ACTION), /scan\.carry_over_rows\.length \|\| scan\.carry_over_pending\.length/);
  // ④・人レビュー・main マージから持ち越しが消えている
  const t = read(SKILL);
  assert.doesNotMatch(t, /carryOver\.js/);
  assert.doesNotMatch(t, /carry_over_status/);
  const review = section(SKILL, '## 人レビュー (review 段階)', '## main マージ (deliver 段階)');
  assert.doesNotMatch(review, /残った作業/);
  assert.match(review, /`review_approved \{assumption_decisions\[\], assumption_evidence_sha256, gates_result, head\}` を記録する/);
  const d = deliverSection();
  assert.match(d, /`review_approved` に `carry_over\.carry` が残る run \(0\.1\.30 形式\) でも読まずに main マージし、完了報告に「持ち越し N 件は次の起動で要求の差分に載る」と書く/);
  assert.doesNotMatch(section(DELIVERY, '## 手順 (squash)', '## 手順 (main への取り込み)'), /carryOver/);
  assert.doesNotMatch(read(TEMPLATE), /\*\*残った作業の追記\*\*/);
  assert.match(read(TEMPLATE), /\| ① 要求の差分 \(画面部品\) \| 画面の見本の修正役 \| `d2-design` `mode=feedback items=/);
  assert.match(wsRow('① 要求の差分 (画面部品)'), /`docs\/design\/\*\*`/);
  // run-state
  const rs = read(RUN_STATE);
  assert.match(rs, /\| assumption_resolved \| main マージ済み UC の前提の記録 \(AssumptionRecord\) を要求の差分の決定で閉じた。`\{targets: \[\{tier, attempt, id\}\], decision, by: "req: feedback"\}`/);
  assert.match(rs, /\| carry_over_migrated \|/);
  assert.doesNotMatch(rs, /carryOver\.js/);
  // d2-design / d2-requirements
  // mode=feedback はまれに使うので、細目の文書に分けた (本体は呼ばれ方の表から指す)
  assert.match(read('skills/d2-design/SKILL.md'), /\| `mode=feedback items=<項目>` \|[^\n]*\[references\/design\/feedback\.md\]\(references\/design\/feedback\.md\)[^\n]*全生成はしない/);
  const design = read('skills/d2-design/references/design/feedback.md');
  assert.match(design, /^# mode=feedback: 項目のファイル \(stories と部品\) だけを直す$/m);
  assert.match(design, /③ の全生成 \(手順 1〜6\) は\*\*しない\*\*/);
  assert.match(design, /## mode=feedback: 読むもの/);
  assert.match(design, /## mode=feedback: 書くもの/);
  assert.match(design, /項目ごとに「直した \(変えたファイル\)」か「直せない \(理由\)」、項目が部品なら「影響する Story」の一覧を書く/);
  // 差分更新の手順は細目の文書に分けた (本体はモードの表から指す)
  assert.match(read('skills/d2-requirements/SKILL.md'), /\| \*\*差分更新\*\* \|[^\n]*\[references\/diff-update\.md\]\(references\/diff-update\.md\) \|/);
  const req = read('skills/d2-requirements/references/diff-update.md');
  assert.match(req, /^種類は 2 つに限る。$/m);
  assert.match(req, /`design` \(画面の見本\): 対象 = `docs\/design\/storybook-app\/src\/<相対パス>` \(見本 `stories\/<Name>\.stories\.tsx` でも部品 `components\/\*\*` でもよい。取り込み先 `packages\/ui\/` ではなく見本側のパス\)/);
  assert.match(req, /`assumption` \(前提の記録を閉じる\): 対象 = UC の slug・ティア・attempt・`A-xxx` の id/);
  assert.match(req, /8\. 最終報告に「\*\*仮に決めた反映\*\*」を書く/);
  assert.doesNotMatch(req, /次の UC で拾う/);
  // d2-run の表と正本
  const reqRow = row(read(DIRECT_IO), /^\| ① の要求の差分の取り込み \|/);
  assert.match(reqRow, /`docs\/design\/\*\*`/);
  assert.match(reqRow, /`packages\/ui\/\*\*` \(importUi\.js の取り込み直し\)/);
  assert.match(reqRow, /`<run>\/events\.jsonl` \(残った作業 `assumption` の `assumption_resolved`、既存の持ち越しを流した `carry_over_migrated`/);
  assert.match(row(read(DIRECT_IO), /^\| ④ の prTrailers\.js と main マージ \|/), /`docs\/requirements\/use-cases\.yaml` \(`status: done`\) \|$/);
});

test('0.1.32 J1: 仕様は 1 つの UC で確かめられる単位に。scenario の検査で他 UC の振る舞いが残れば要求の課題にして止まる (記録 → 1 回の commit)。blocked_on_requirement は stage を持つ', () => {
  const t = read(SKILL);
  const sc = row(t, /^\| \*\*scenario\*\* \|/);
  assert.match(sc, /checkScenario\.js features\/<業務>\/<slug>\.feature[^\n]*?を回し、結果 \(JSON 1 行。[^\n]*?\) を読む。[^\n]*?\*\*`missing` \(対応づかない受入基準\) があれば ok の前に分岐する\*\*/);
  assert.match(sc, /執筆役の報告がそれを\*\*他 UC の振る舞い\*\*と判断していれば、\*\*要求の課題にして止まる\*\*/);
  assert.match(sc, /執筆役が `<run>\/issues\/` に書いた下書き \(`target_step: requirements`。無ければ d2-run が書く/);
  assert.match(sc, /routing\.md「上流で止めるとき」の手順で止める \(scenario は done にしない。要求の差分で受入基準の割り当てか仕様を直した後、写し直して scenario から続ける\)/);
  assert.match(sc, /執筆役が「この UC の振る舞い」と判断していれば \(書き漏れ\) 執筆役に差し戻す/);
  assert.match(sc, /`scenario_approved \{feature, feature_sha256, acceptance: \{<path>: <sha256>\}\}` を書く。受入の feature が無ければ `acceptance: \{\}`/);
  assert.match(sc, /`node runState\.js done <run> scenario '\{"feature": "<path>"\}'`/);
  assert.match(t, /上流で止めた UC は再開しない \(自動選択が `resume` を返したときだけ写し直して続ける\)/);
  const rs = read(RUN_STATE);
  assert.match(rs, /\| blocked_on_upstream \| 上流 \(要求・決定・基盤\) の反映待ちで停止した。`\{issues: \[\{id, target, resume_from\?\}\]\}`/);
  assert.match(rs, /\| blocked_on_requirement \| \(0\.1\.x の記録。0\.2\.0 からは blocked_on_upstream\) 要求の反映待ちで停止した。`\{stage: scenario \\\| review\}`/);
  assert.match(rs, /scenario_approved は `\{feature, feature_sha256, acceptance: \{<path>: <sha256>\}\}`/);
  const usdm = read('skills/d2-requirements/references/usdm/usdm-decompose.md');
  assert.match(usdm, /\*\*仕様 \(SPEC\) は 1 つの UC で確かめられる単位に分ける\*\* \(0\.1\.32 J1\)/);
  assert.match(usdm, /`acceptance_ids` を設けない構成では、他 UC の振る舞いを含む仕様を参照した UC はシナリオの検査で止まる/);
  assert.match(usdm, /元の共有 SPEC は他の UC の `spec_ids_rejected` へ移す/);
  const req = read('skills/d2-requirements/SKILL.md');
  assert.match(req, /仕様は 1 つの UC で確かめられる単位に分ける \(複数の UC の振る舞いを 1 つの仕様に混ぜない/);
  assert.match(read('skills/d2-requirements/references/diff-update.md'), /実在する ID を受け持つ UC に割り当て直す。欄が無い UC は、仕様自体を UC ごとに分け/);
});

test('0.1.32 手順の追記 16 件: 旧形式の自動選択 (legacy_runs)・main マージ 1 の順 (件名 → gates.json の新しさ → 条件)・再開・broken の片付け・applied で差分なし・timestamp の書式・回帰は d2-run・verify の一覧はファイル・mktemp・--data-file', () => {
  const t = read(SKILL);
  assert.match(read(NEXT_ACTION), /7  旧形式・移行      scan の legacy_runs → legacy/);
  assert.match(autoSelect(), /\| `legacy` \/ `migrate` \/ `batch` \| main-merge\.md「旧形式の run」/);
  const d = deliverSection();
  assert.match(d, /main マージ 1 は 3 つの作業をこの順で行う。/);
  assert.match(d, /2\. \*\*gates\.json の作り直し\*\*: 先に\*\*人の修正\*\*を判定する/);
  assert.match(d, /3\. \*\*条件の確認\*\*: `review_approved` が有効/);
  assert.match(d, /3\. 件名は 1 で検査済み → 復旧用 ref \(`refs\/distillery2\/pre-squash\/<slug>\/<timestamp>`。`<timestamp>` は `date -u \+%Y%m%dT%H%M%SZ`/);
  assert.match(d, /`git branch -D feature\/<slug>` \(`<ts>` は `date -u \+%Y%m%dT%H%M%SZ`\)/);
  const sq = section(DELIVERY, '## 手順 (squash)', '## 手順 (main への取り込み)');
  assert.match(sq, /止まった後の再開 \(0\.1\.32 N3\): 人が混入した commit を落とす \(rebase\)。残りは段階の commit なので、再開は main マージ 1 から \(gates\.json は常に作り直す\)/);
  assert.match(sq, /`<timestamp>` は `date -u \+%Y%m%dT%H%M%SZ` \(UTC。固定値を書かない/);
  assert.doesNotMatch(read(SKILL), /`broken`|already-applied/, '還流のバッチの状態の扱いは d2-run の本文に無い (0.1.x のバッチは FB status・merge・abandon で片付けるだけ)');
  const integ = row(t, /^\| \*\*integrate\*\* \|/);
  assert.match(integ, /\*\*他 UC への回帰は d2-run が回す\*\*: 受理して done を書き `impl\(<slug>\): integrate` で commit した後、`git diff --name-only <base_head>\.\.HEAD -- features\/support features\/step_definitions` \(commit 済みの変更だけを見るので、commit の前に回さない\) に変更があれば、回帰の相手 \(`node runState\.js regression-targets \. --except <slug>` の全件。`status: done` の UC と、開き直した UC。[^\n]*`runGates\.js --uc <他 slug> --only uc-bdd` を 1 つずつ順に回し/);
  assert.match(section(SKILL, '### 要求の差分', '## ② 決定'), /`grep -l "id: A-xxx" \.distillery\/runs\/\*\/attempt-\*\/assumptions\.<tier>\.yaml` で id を持つ \(slug, attempt\) の組をすべて出し、1 件なら確定、複数なら確認ページで人に選ばせる/);
  assert.match(read('skills/d2-design/references/design/feedback.md'), /リポジトリのルートからの相対パス `docs\/design\/storybook-app\/src\/<相対パス>`/);
  assert.match(read('skills/d2-implement/references/integrate.md'), /共有の補助[^\n]*を変えたら報告に書く。他 UC のシナリオは自分では回さない/);
  const verify = row(t, /^\| \*\*verify\*\* \|/);
  assert.match(verify, /`node runState\.js verify-list <run>` で、変更ファイルの一覧 `\.distillery\/logs\/verify-<slug>-attempt-<n>\.txt` と、変更前との差分 `\.distillery\/logs\/verify-<slug>-attempt-<n>\.diff` を書く \(どちらも gitignore。件数で渡し方を変えず、\*\*常に\*\*ファイルで渡す\)/);
  // 実装のレビューを先に回し、直しを終えてから検証役を派遣する (同時に回すと、レビューの直しで検証の結果が古くなった)
  assert.match(verify, /実装のレビューを先に回し、直しを終えてから検証役を派遣する。/);
  assert.ok(verify.indexOf('実装のレビュー (`--point implementation`) を、ティアごとに 1 依頼を順に回す') < verify.indexOf('sub `d2-verify` を**同じメッセージで並列派遣**'), 'レビューが検証役の派遣より前');
  assert.match(verify, /`refutations` に `accepted` が 1 件でもあれば[^\n]*`runGates\.js --uc <slug> --tiers <関与ティア>` で全段を回し直して pass を確かめ、`impl\(<slug>\): review fixes` で commit し、1 の `verify-list` を回し直す/);
  assert.match(verify, /結果の `uncommitted` が 0 でなければ、先に commit する/);
  assert.match(verify, /`docs\/README\.md`・`docs\/requirements\/use-cases\.yaml`・`docs\/feedback\/\*\*` \(どの UC も書く簿記のファイル\) を除いたもの/);
  assert.match(row(read(TEMPLATE), /^\| ④ verify/), /`変更ファイル一覧と他 UC と共有する変更ファイル \(初期候補\): <\.distillery\/logs\/verify-<slug>-attempt-<n>\.txt の絶対パス>`/);
  const ts = read('skills/d2-run/references/troubleshooting.md');
  assert.doesNotMatch(ts, /mktemp/, '一時ファイルをリポの外に作らなくなったので、回避の節は要らない');
  assert.match(ts, /## `runState\.js event` \/ `done` に長い日本語の JSON を argv で渡すとハーネスの検査で止まる/);
  assert.match(t, /長い JSON \(日本語の一覧など\) は `\.distillery\/logs\/<name>\.json` に書いて `--data-file <ファイル>` で渡す \(argv と排他/);
  assert.match(read(RUN_STATE), /`--data-file <json ファイル>` \(排他\)/);
  assert.match(t, /\*\*「仮に決めた反映」\*\*/);
  assert.match(t, /6\. main の上で、④ の冒頭で遅らせた場合だけ `models_resolved` を記録し \(遅らせた = run の events に解決済み ID の `models_resolved` が無い/);
});

test('0.1.30 L11: 要求担当は課題の決定に従い、違えば「決定と違う反映」を報告する。確認ページに載せる', () => {
  const req = read('skills/d2-requirements/references/diff-update.md');
  assert.match(req, /\*\*課題ファイルの「決定」に従って反映する\*\*。決定と違う反映にするなら、最終報告の「\*\*決定と違う反映\*\*」に課題・決定・実際の反映・理由を書く/);
  assert.match(req, /7\. 最終報告に「\*\*残った作業\*\*」を書く: 課題を反映するために write-set \(`docs\/requirements\/\*\*`\) の外で必要になった作業/);
  assert.match(req, /自分では触らない \(write-set の外\)。無ければ「なし」/);
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /\*\*「決定と違う反映」\*\* \(課題ごとに決定・反映・理由。無ければ「なし」。違いを戻すなら「直す点」で 2 から/);
});

test('0.1.30 L14: すべての commit に attribution 行。-m の commit は 2 つ目の -m、-F は trailer の末尾、squash と還流は値 (キー無し) を渡す', () => {
  const t = read(SKILL);
  const cmds = t.match(/git commit -m "[^"]+"[^`\n]*/g);
  assert.ok(cmds.length >= 5, `git commit -m が ${cmds.length} か所`);
  for (const c of cmds) assert.match(c, / -m "<attribution 行>"$/, c);
  assert.match(t, /自分が作るすべての commit に attribution 行を trailer で付ける \(git-delivery\.md「commit の attribution」/);
  assert.match(t, /各段階の done を書いたら `impl\(<slug>\): <stage>` で commit する \(attribution 行を付ける/);
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /最後に attribution 行 \(git-delivery\.md「commit の attribution」\)/);
  assert.match(routingSection('### 決定の差分'), /`FB reclassify <issue> --reason-file <ファイル> --co-author "<attribution の値>"`/, 'スクリプトが作る commit にも attribution を付ける');
  const g = section(DELIVERY, '## commit の attribution (0.1.30)', '## UC branch の開始と再開');
  assert.match(g, /\*\*attribution 行\*\* = ハーネスが指定する trailer 1 行/);
  assert.match(g, /\*\*attribution の値\*\* = その行のキー `Co-Authored-By: ` を除いた部分/);
  assert.match(g, /`git commit -m "<件名>" -m "<attribution 行>"` \(2 つ目の `-m` が最後の段落になり、git が trailer として扱う\)/);
  assert.match(g, /\| プラグインへ持ち帰る書き換え \(`FB reclassify`。スクリプトが commit する\) \| `--co-author "<attribution の値>"` \|/);
  assert.match(read(DELIVERY), /--co-author "<attribution の値>"` で本文を作り/);
  assert.doesNotMatch(read(DELIVERY), /--co-author "<ハーネスの attribution 行>"/, '行を渡すとキーが二重になる');
});

test('0.1.30 M5/M6/M1: ゲートの回し直しは 1 回だけ・写しを取る。record-gate は gates.json (複数) と --retried。troubleshooting に保存先', () => {
  const t = read(SKILL);
  const rule = section(SKILL, '**ゲートの回し直し**', 'attempt++ のとき');
  assert.match(rule, /コードも commit も変えずに同じコマンドを \*\*1 回だけ\*\*回し直してよい/);
  assert.match(rule, /回し直す前に 1 回目の `<run>\/reports\/gates\.json` を `<run>\/reports\/gates\.failed-<n>\.json` に写す \(`<n>` は、この run で回し直した回の通し番号。既にある写しの次の番号で、前の写しを上書きしない。/);
  assert.match(rule, /2 回目も落ちたら落ちた扱い \(推測で直さない・課題を外さない\)。3 回目は回さない/);
  assert.match(rule, /gates\.json の job の `output_tail` と `failed_tests` で読む/);
  assert.match(read('skills/d2-run/references/troubleshooting.md'), /## headless で runGates の出力を `> <ファイル>` に保存できない/);
  const ts = read('skills/d2-run/references/troubleshooting.md');
  assert.match(ts, /回し直す前の写しは `cp` で `<run>\/reports\/gates\.failed-<n>\.json` に \(作業ディレクトリの中なので通る\)/);
  assert.doesNotMatch(ts, /`FB record-gate/, '廃止したサブコマンドを回避策に書かない');
  assert.ok(t.length > 0);
});

test('0.1.31 2-5: 定義 3 ファイルは d2-common にあり、参照は移動先を指す。d2-verify は固定指示を派遣文から受け、他スキルの手順書を直接参照しない。troubleshooting は d2-common の索引から辿る', () => {
  for (const f of ['config-schema.md', 'assumption-record.md', 'adr-inputs.md', 'troubleshooting.md']) assert.ok(fs.existsSync(path.join(PLUGIN, 'skills/d2-common/references', f)), f);
  for (const f of ['skills/d2-run/references/config-schema.md', 'skills/d2-implement/references/assumption-record.md', 'skills/d2-foundation/references/adr-inputs.md']) assert.ok(!fs.existsSync(path.join(PLUGIN, f)), `${f} は移動済み`);
  assert.match(read(SKILL), /\[\.\.\/d2-common\/references\/config-schema\.md\]/);
  assert.match(read(SKILL), /索引は \[\.\.\/d2-common\/references\/troubleshooting\.md\]/);
  assert.match(read('skills/d2-foundation/SKILL.md'), /\.\.\/d2-common\/references\/config-schema\.md/);
  assert.match(read('skills/d2-foundation/SKILL.md'), /\.\.\/d2-common\/references\/adr-inputs\.md/);
  assert.match(read('skills/d2-implement/SKILL.md'), /\.\.\/d2-common\/references\/assumption-record\.md/);
  assert.match(read('skills/d2-implement/references/tier-impl.md'), /<skills>\/d2-common\/references\/assumption-record\.md/);
  assert.match(read('skills/d2-implement/references/gates.md'), /<skills>\/d2-common\/references\/config-schema\.md/);
  assert.match(read('skills/d2-decide/references/adr-format.md'), /\.\.\/\.\.\/d2-common\/references\/adr-inputs\.md/);
  const v = read('skills/d2-verify/SKILL.md');
  assert.match(v, /\.\.\/d2-common\/references\/assumption-record\.md/);
  assert.match(v, /\| 固定指示 \| 派遣文で渡された「実装者の固定指示」のパス/);
  assert.doesNotMatch(v, /d2-implement\/references/);
  const vp = read('skills/d2-verify/references/viewpoints.md');
  assert.match(vp, /固定指示 \(派遣文で渡された「実装者の固定指示」のパス\)/);
  assert.doesNotMatch(vp, /d2-implement\/references/);
  assert.match(row(read(TEMPLATE), /^\| ④ verify /), /`実装者の固定指示: <パス>` \(`<skills>\/d2-implement\/references\/tier-impl\.md` を絶対パスに展開して渡す/);
  assert.match(row(read(SKILL), /^\| \*\*verify\*\* \|/), /実装者の固定指示のパス/);
  for (const rel of ['skills/d2-run/references/troubleshooting.md', 'skills/d2-foundation/references/troubleshooting.md', 'skills/d2-contract/references/troubleshooting.md']) {
    assert.match(read(rel), /他のスキルの項目: \[索引\]\(\.\.\/\.\.\/d2-common\/references\/troubleshooting\.md\)/, rel);
  }
  assert.match(read('skills/d2-common/SKILL.md'), /^## 参照の向き$/m);
});

test('0.1.31 2-6: 派遣表の表に write-set の列が無く、「派遣ごとの write-set」は正本から生成した管理ブロック。{write_set} はその行を指す', () => {
  const t = read(TEMPLATE);
  assert.match(t, /\| 段階 \| role \| skill_name \/ skill_args \| model \| additional_instructions \|/);
  assert.match(t, /## 派遣ごとの write-set \(正本から生成。手で書かない\)/);
  assert.match(t, /<!-- distillery2:dispatch-write-sets:begin -->\n\| 段階 \| write-set \|/);
  assert.match(t, /\{write_set\}   ← 下の「派遣ごとの write-set」のその段階の行 \(正本から生成\)/);
  assert.match(wsRow('③ 基盤'), /`\.gitignore` \(管理ブロックの外にだけ行を足す\)、`docs\/README\.md` \(自分で確かめる前に genDocsReadme\.js で作り直す。手では書かない\)/, '注記の位置が保たれる');
  assert.equal(wsRow('④ contract').trim().split('|')[2].trim(), '`contracts/**`', '契約の担当は、契約テスト・移行ファイル・契約からのコードを書かない');
  assert.match(wsRow('④ scaffold'), /`<tier-dir>\/<contract-tests>` \(この機能が足した・変えた契約の要素の契約テスト。中身を書いて保留にする\)/);
});

test('0.1.31 小さい修正: models_resolved は再開時に同じ ID なら記録しない (N2)、還流の受理の検査は <wt> を実行ディレクトリに (N8)、残った作業の追記から scenario を外す (N12)', () => {
  const t = read(SKILL);
  assert.match(t, /再開時は、run の `models_resolved` に同じ ID が記録済みなら記録しない/);
  assert.match(t, /要求の差分で残った作業は ④ に持ち込まない/);
  assert.match(read(TEMPLATE), /要求の差分で残った作業は ④ の派遣文に追記しない/);
  assert.match(read('skills/d2-run/references/troubleshooting.md'), /`cd <wt> && node <スクリプト>` は通った/);
});

test('0.1.33 P1/P2/P5/P6: main マージ 1 の 2 は無ければ作り直し・あれば時刻で比べる・落ちたら推測で直さず止まり UC 外かの材料を添える・人は feature 上で直して main マージ 1 から。3 の review_approved の有効の定義。main マージ 6 の README は main マージ済みの状態列', () => {
  const d = deliverSection();
  assert.doesNotMatch(d, /%cI|finished_at/); // 0.1.35 R19: 古さは時刻で比べず常に作り直す
  assert.match(d, /それでも落ちたら、\*\*推測で直さず止まって報告する\*\*。\n\n報告に添えるもの:\n\n- 落ちたゲート名と job \(`gates\.json` の `output_tail` \/ `failed_tests`\)\n- 指摘の対象ファイルが UC の変更 \(`git diff --name-only <base_head>\.\.HEAD`\) に含まれるか。含まれなければ「UC と無関係の可能性/);
  assert.match(d, /人が直すときは \*\*feature の上で\*\* \(依存の更新、または `\.qlty\/qlty\.toml` の `\[\[ignore\]\] rules = \["<plugin>:<id>"\]`\) 件名 `impl\(<slug>\): <内容>` で commit し、main マージ 1 から再開する/);
  assert.match(d, /main で直して feature を rebase しない \(`base_head` は開始時の記録のまま更新されないので、main 側の修正 commit が `<base_head>\.\.HEAD` に入り、1 の件名の検査で止まる。通っても squash がその修正を UC の 1 commit に畳む\)/);
  assert.match(d, /`review_approved` が有効 \(= `runState\.js status` で review が done、かつ events で最後の `review_approved` より後に `stage_invalidated \{stage: review\}` も `review_rejected` も無い/);
  assert.match(d, /`genDocsReadme\.js` で `docs\/README\.md` を更新し \(UC 一覧の状態列が `status: done` を見て「main マージ済み」になる/);
  assert.match(section(DELIVERY, '## UC branch の開始と再開', '## 段階ごとの commit'), /main マージ 1 の 2 で止まった後に人が feature に足した commit \(UC と無関係な static の落ちの修正[^\n]*も件名は `impl\(<slug>\): ` なので件名の検査を通り、squash で UC の 1 commit に入る/);
});

test('0.1.33 P7/P8/P9/P15/P16: 「要求を直す」のコマンド列 (run は絶対パス・genDocsReadme・-D・push)。scenario 行は checkScenario のコマンド例と scenario-approve。執筆役は他 UC の振る舞いを要求の課題に', () => {
  const fb = routingSection('### 上流で止めるとき');
  assert.match(fb, /今の feature を main に入れずに、課題だけを main に入れる/);
  assert.match(fb, /2\. `node <skills>\/d2-common\/scripts\/feedbackBatch\.js file-issues <root>\/\.distillery\/runs\/<slug> --cwd <wt>` \(\*\*run は feature の作業ツリー上の絶対パス\*\*/);
  assert.match(fb, /3\. `node <skills>\/d2-common\/scripts\/genDocsReadme\.js --cwd <wt>`/);
  assert.match(fb, /4\. `git -C <wt> add -A -- docs` → `git -C <wt> commit -m "impl\(<slug>\): issues to feedback" -m "<attribution 行>"`/);
  assert.match(fb, /6\. `git worktree remove <wt>` → `git merge-base --is-ancestor feedback-req\/<slug>\/<issue> main` が exit 0 なら `git branch -D feedback-req\/<slug>\/<issue>`/);
  assert.match(fb, /7\. remote `origin` があれば `git push origin main` → `git push origin \'refs\/distillery2\/\*:refs\/distillery2\/\*\'` \(拒否されたら止まって報告する。force push はしない\)/);
  const t = read(SKILL);
  const sc = row(t, /^\| \*\*scenario\*\* \|/);
  assert.match(sc, /`node <skills>\/d2-implement\/scripts\/checkScenario\.js features\/<業務>\/<slug>\.feature --use-cases docs\/requirements\/use-cases\.yaml --requirements docs\/requirements\/requirements\.yaml --uc <slug> --base <派遣前の commit>` を回し、結果 \(JSON 1 行。`ok` \/ `missing` \/ `covered` \/ `unknown_tags` \/ `errors`/);
  assert.match(sc, /routing\.md「上流で止めるとき」の手順で止める/);
  assert.match(sc, /承認を `node runState\.js scenario-approve <run> --feature features\/<業務>\/<slug>\.feature --expect-evidence <JSON の控え>` で記録する[\s\S]{0,510}`scenario-approve` は、feature の bytes の sha256 と、`@uc:<slug>` を持つ受入 feature の指紋を計算して/);
  assert.match(sc, /進行役が自分で計算しない/);
  assert.match(row(section(SKILL, '## 人レビュー (review 段階)', '## main マージ (deliver 段階)'), /「要求を直す」があれば/), /routing\.md「上流で止めるとき」/);
  assert.match(read(RUN_STATE), /`runState\.js scenario-approve <run> --feature <path>` が書く: feature_sha256 は feature の bytes の sha256、acceptance は受入のシナリオの置き場 \(実行設定の `testing\.scenarios\.acceptance`。既定は `features\/acceptance\/`\) の feature のうち `@uc:<slug>` を持つシナリオがあるもの \(\*\*人が承認した対象\*\*。`checkScenario\.js` は印タグの整合のために受入の置き場の全ファイルを読むが、他 UC だけのファイルは承認の対象でないのでハッシュに入れない/);
  assert.match(row(read(DIRECT_IO), /^\| ④ の段階の進行・確認ページ \|/), /`features\/<業務>\/<slug>\.feature`、`features\/acceptance\/\*\*` \(scenario の承認の `runState\.js scenario-approve` がハッシュを計算する\)/);
  const scen = read('skills/d2-implement/references/scenario.md');
  assert.match(scen, /受入基準が\*\*他 UC の振る舞い\*\* \(登録 UC の仕様に編集・削除が混ざる など\) を含み、この UC のシナリオで対応づけられないときも同じく引き継ぎファイルに戻し先 `requirements` の課題を書く/);
  assert.match(scen, /報告に「他 UC の振る舞い」と明記する。この UC で覆わない/);
  assert.match(scen, /プラグインや検査の仕組みを変える提案は書かない。受入基準の割り当てや仕様を直すのは要求の差分の仕事/);
  const ts = read('skills/d2-run/references/troubleshooting.md');
  assert.match(ts, /scenario の承認のハッシュは `runState\.js scenario-approve` が計算するので、進行役が計算する場面は無い/);
  assert.match(ts, /## headless で `\/tmp` などリポの外への控えの保存が拒否される/);
  assert.match(ts, /控えは `\.distillery\/logs\/` \(gitignore\) に置く/);
});

test('0.1.33 P10/P11/P13/P17/P18: carry_over は廃止で戻さない (要求担当の手順書と派遣文)。design の items は src/** で部品も、影響する Story を辿る。basis.js の対象は決定の本文。別名の解決先が分かれば ID。carry_over が残れば genUseCases', () => {
  assert.match(read('skills/d2-requirements/references/use-cases.md'), /`carry_over` \(0\.1\.30〜0\.1\.31 の UC への持ち越し\) は 0\.1\.32 で廃止した。再生成で消えるのは想定どおりで、\*\*手で戻さない\*\*/);
  assert.match(row(read(TEMPLATE), /^\| ① 要求 \|/), /要求の差分のときだけ: `use-cases\.yaml の carry_over \(0\.1\.30〜0\.1\.31 の持ち越し\) は廃止済み。再生成で消えてよい \(手で戻さない\)`/);
  assert.match(row(read(TEMPLATE), /^\| ① 要求の差分 \(画面部品\) \|/), /`mode=feedback items=<直すファイル \(docs\/design\/storybook-app\/src\/<相対パス>。stories も部品も\) と直す内容を 1 行ずつ>`[^\n]*項目が部品なら「影響する Story」\(その部品から import を Story まで辿った一覧/);
  const design = read('skills/d2-design/references/design/feedback.md');
  assert.match(design, /見本 `stories\/<Name>\.stories\.tsx` も部品 `components\/\*\*` も/);
  assert.match(design, /項目が部品のとき、その部品を使う他の Story の表示も変わる。直してよい \(「直せない」にしない\)。報告の「影響する Story」に、その部品から import を \*\*Story のファイルまで辿った\*\*一覧 \(部品を使う部品を介する間接の利用も含む\) を書く/);
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /項目が部品なら、報告の「影響する Story」\(その部品から import を Story まで辿った一覧\) を完了報告に転記する/);
  assert.match(r, /要求担当を派遣した後も、1 で控えた `carry_over_rows` が空でなく `use-cases\.yaml` に `carry_over` の行が残っていれば \(要求担当が再生成しなかった\)、3 の確認ページの前に `node <skills>\/d2-requirements\/scripts\/genUseCases\.js` を回す/);
  assert.match(r, /確認ページはこの再生成の後の差分で作る/);
  const step4 = r.slice(r.indexOf('4. 承認されたら'), r.indexOf('5. 反映・取り下げた課題'));
  assert.doesNotMatch(step4, /`node <skills>\/d2-requirements\/scripts\/genUseCases\.js`/, '承認の後に再生成を回さない (人が確認した UC 対応と違う内容を commit しない。2 の再生成への言及は可)');
  assert.match(r, /`docs\/adr\/\[0-9\]\*\.md` \(決定の本文。`_review-summary\.md` と `index\.md` は生成物なので渡さない。渡すと STALE に出る/);
  assert.match(read(SKILL), /別名 \(`opus` 等\) の解決先が分かっていれば \(ハーネスの指示、過去の run の `models_resolved`、Verifier の報告\) 最初から ID で書く/);
});

test('0.1.34 Q1/Q2/Q6/Q7: main マージ 1 の 2 は作り直す前に gates.prev.json に控え、static は回し直さず、qlty.toml に検査が足されたかを報告に添える。完了報告で前回と比べる。filed は空でよい', () => {
  const d = deliverSection();
  assert.match(d, /`reports\/gates\.json` があれば runGates の前に `reports\/gates\.prev\.json` に写す \(前の控えは上書きする\)/);
  assert.match(d, /無ければ \(gitignore なので再開で消えていることがある\)、残っている控えを `node -e "require\('fs'\)\.rmSync\('<run>\/reports\/gates\.prev\.json',\{force:true\}\)"` で消す/);
  assert.match(d, /作り直しの runGates が落ちたら、まず ④ の「ゲートの回し直し」\(stage-uc\.md\) のとおり 1 回だけ回し直す \(static は回し直さない\)/);
  assert.match(d, /それでも落ちたら、\*\*推測で直さず止まって報告する\*\*/);
  assert.match(d, /static で落ちたときは、落ちた job の検査 \(qlty の plugin 名。`output_tail` に出る\) が UC の変更で `\.qlty\/qlty\.toml` に足されたかも添える \(`git diff <base_head>\.\.HEAD -- \.qlty\/qlty\.toml` に `name = "<plugin>"` の追加があるか/);
  assert.match(d, /plugin 名が `output_tail` から特定できない \(出力が末尾で切れた、qlty 以外の job で落ちた\) ときは「判定できない」と書き、足されたか \/ いないかを推測で断定しない/);
  assert.match(d, /`unfiled_issues` が空であることを確かめる \(課題の取りこぼしはこれで確かめる。前の main マージ 1 で課題ファイルにした課題は `filed` に出ないので、止まって再開した main マージでは `filed` が空でよい/);
  const done = section(SKILL, '## 完了報告', '## 細目の文書');
  assert.match(done, /`reports\/gates\.prev\.json` \(main マージ 1 の 2 の控え\) があり、その中で落ちていたゲート・job があれば、今回の gates\.json でそれぞれ pass かも書く \(無ければ書かない/);
  assert.match(read(RUN_STATE), /gates\.prev\.json \(main マージ 1 の 2 で作り直す前の控え\)・gates\.failed-<n>\.json \(回し直す前の控え。回し直した回ごと\)/);
});

test('0.1.34 Q4/Q11/Q12/Q14: ④ 冒頭の順序 (switch → open → branch_started → models_resolved)。scenario 行は受入 dir が無ければ feature だけで判定。コマンド列は下書きをすべて課題ファイルにし <issue> は 1 件目。派遣文は置換部分の値を 1 行で添える', () => {
  const t = read(SKILL);
  assert.match(t, /上流の課題が無ければ[^\n]*`startFeature\.js` で branch と run を作り、その後に `models_resolved` を記録する/);
  const sc = row(t, /^\| \*\*scenario\*\* \|/);
  assert.match(sc, /\(④ 冒頭で切った branch の上で\) sub `d2-implement mode=scenario`/);
  assert.doesNotMatch(sc, /branch `feature\/<slug>` を切る/);
  assert.match(sc, /受入の置き場が無ければ UC の feature だけで網羅を判定する/);
  assert.match(section(DELIVERY, '## UC branch の開始と再開', '## 段階ごとの commit'), /startFeature\.js \. <slug>` を回す。スクリプトが分岐前の HEAD を読み、その commit から `feature\/<slug>` を作り、run を開いて `branch_started \{base_branch, base_head, feature_branch\}` を記録する/);
  const fb = routingSection('### 上流で止めるとき');
  assert.match(fb, /`<issue>` = 課題ファイルにしていない下書きの 1 件目の名前/);
  assert.match(fb, /下書きはすべて課題ファイルになり、`feedback_filed` は feature の run に記録される/);
  assert.match(read(TEMPLATE), /\{write_set\}[^\n]*行はそのまま貼り \(置き換えない。受理の検査は行の形で見る\)、直後に置換部分の値を 1 行で添える/);
});

test('0.1.34 Q8/Q9/Q16/Q17: 要求の差分は決めずに返した論点を差し戻す・design の推奨は「対応する」で無視の影響・同じ前提は 1 回で決定が違えば並べる・項目の外の変更の受理', () => {
  const r = section(SKILL, '### 要求の差分', '## ② 決定');
  assert.match(r, /決めずに返した論点は引き継ぎファイルの問いとして routing\.md で振り分ける/, '0.2.0: 差し戻さず、モードの規則で推奨で決めるか人に返す');
  assert.match(r, /対応づいた項目の推奨 \(初期選択\) は「対応する」/);
  assert.match(r, /「無視」の横に影響を書く: 要求と画面の見本が食い違ったまま次の UC に入り/);
  assert.match(r, /同じ \(slug, tier, attempt, id\) を指す項目が複数あれば[^\n]*`targets` には 1 回だけ入れる。閉じる決定の要点が項目ごとに違えば、まとめずに両方の決定を並べて載せ、どちらで閉じるか \(または無視\) を人に選ばせる/);
  assert.match(r, /`git status --porcelain --untracked-files=all -- docs\/design` の変わったファイル[^\n]*がすべて、項目のファイルか、報告の「項目の外の変更」に項目との対応付きで載っているか、`docs\/design\/screens\.yaml` \(画面・Story・variant を足したか消したか名前を変えた項目があるときだけ\) か、撮り直した `docs\/design\/screenshots\/\*\*` のどれかに入る/);
  assert.match(r, /のどれかに入る\n[\s\S]{0,120}- 上のどれにも入らないファイルがあれば、理由の無い削除も含めて受理せず、変更を捨てて止まって報告する/);
  assert.match(r, /課題の決定の外の論点を要求担当が選んだもの: 課題・論点・選んだ案・理由/);
  assert.match(read('skills/d2-requirements/references/diff-update.md'), /と、課題の決定の外の論点を自分が案を選んで反映したもの \(課題・論点・選んだ案・理由/);
  assert.match(row(read(TEMPLATE), /^\| ① 要求 \|/), /`課題の外の論点も決めずに返さない。推奨の案で反映し「仮に決めた反映」に書く`/);
  assert.match(row(read(TEMPLATE), /^\| ① 要求の差分 \(画面部品\) \|/), /「項目の外の変更」/);
  assert.match(read('skills/d2-requirements/references/diff-update.md'), /課題が想定していない論点 \(課題の決定の外で、反映するのに人の判断が要るもの\) も決めずに返さない。推奨の案で反映し、「仮に決めた反映」に論点・選んだ案・理由を書く/);
  assert.match(read('skills/d2-design/references/design/feedback.md'), /項目のファイルの外を変えたか消したら「\*\*項目の外の変更\*\*」に、ファイルごとにどの項目のための依存か/);
});

test('0.1.35 R3/R21: やり直しの節 (検出・聞く・退避・回す・段ごとの扱い) と、4 か所からの参照。main マージ 3 の status は uc-status で書く', () => {
  const redo = section(SKILL, '### やり直し (main マージ済みの UC に新しい受入基準が付いたとき', '## ② 決定');
  assert.match(redo, /`FB scan` の `uncovered_done` は、`status: done` の UC のうち、シナリオ[^\n]*`checkScenario\.js` の `missing`/);
  assert.match(redo, /受入基準の文面が main マージの時点から変わったもの \(`acceptance_changed: true`/);
  assert.match(redo, /1\. \*\*聞く\*\*: 確認ページで UC ごとに「やり直す \/ 後で」。推奨は「やり直す」/);
  assert.match(redo, /2\. \*\*退避\*\*: 「やり直す」なら main の上で `node runState\.js reopen <リポのルート> <slug> --from scenario --data-file <scan の uncovered_done のその UC の記録 \(missing と acceptance_changed\) の json>`/);
  assert.match(redo, /派遣文に `reopened\.json` の `missing` と `acceptance_changed` を添える/);
  assert.match(redo, /3\. \*\*回す\*\*: 自動選択がやり直し中の UC を次の機能より先に選ぶ/);
  assert.match(redo, /scaffold: 既存の step 定義のファイル \(`<slug>\.steps\.<ext>`\) は残し、足りない step だけ pending で足す。red は新しい受入基準を実装するティアだけに求め/);
  const a = autoSelect();
  assert.match(a, /`delivered` で `notes\.uncovered_done` に入っていれば stage-requirements\.md「やり直し」/);
  assert.match(a, /\| `uc` \| その UC の ④ \(`reopened: true` は stage-requirements\.md「やり直し」\) \|/);
  assert.match(read(NEXT_ACTION), /12 次の機能          scan の reopened の先頭/);
  assert.match(a, /`none` は `notes` の `uncovered_done`・`plugin`・`paused` を載せる/, 'uncovered_done は報告に載せる (自動ではやり直さない)');
  const r = section(SKILL, '### 要求の差分', '### やり直し');
  assert.match(r, /\*\*やり直す UC\*\*: 要求担当の反映の後の作業ツリーで `FB scan` を回し、`uncovered_done` の UC ごとに/);
  assert.match(r, /- やり直す UC: 下の「やり直し」の節の `reopen` を UC ごとに回す/);
  assert.match(deliverSection(), /`node runState\.js uc-status <リポのルート> <slug> done` で `use-cases\.yaml` の該当行を `status: done` にする \(手で編集しない/);
  assert.match(read(RUN_STATE), /archive\/runs\/<uc_slug>\/<ts>\/ {6}# 開き直した UC の前の run \(追跡。runState\.js reopen が移す/);
  assert.match(read('skills/d2-implement/references/scaffold.md'), /やり直し \(派遣文に網羅されていない受入基準が添えてある\): 既存の step 定義のファイルの定義は残し/);
  assert.match(read('skills/d2-implement/references/scenario.md'), /やり直し \(派遣文に網羅されていない受入基準が添えてある。0\.1\.35\) では既存の feature を残し/);
  assert.match(read('skills/d2-contract/SKILL.md'), /やり直しで新しい受入基準が添えてあれば、既存の operation の応答・スキーマも直してよい/);
});

test('0.1.35 R1/R2/R11/R12/R13: static は ④ のどこでも回し直さない。static の落ちの戻り先は対象ファイルの書き込み範囲で決める。再開で止まった段の成果物は受理の検査から。integrate の完了条件に static', () => {
  const s = read(SKILL);
  assert.match(s, /\*\*ゲートの回し直し\*\*:[^\n]*\*\*static は回し直さない\*\* \(検査器の決定論的な指摘で、順番や並列に左右されない。④ のどこでも同じ/);
  assert.match(s, /\*\*static の落ちの戻り先\*\* \(tier・contract-gate・integrate の runGates\): 指摘の対象ファイル \(`output_tail`\) の書き込み範囲 \(派遣表\) で決める/);
  assert.match(s, /integrate の範囲 \(`features\/step_definitions\/\*\*`・`features\/support\/\*\*` など\) \| integrate の担当に差し戻す \(attempt は上げない\)/);
  assert.match(s, /どの派遣の範囲でもない \(依存の一覧・検査の設定・ワークフローなど\) \| main マージ 1 の 2 と同じく、推測で直さず材料を添えて止まる/);
  assert.match(s, /④ の再開では、対象の変更がすべて `runState\.js status` の `next_stage` の派遣の書き込み範囲 \(派遣表\) の中なら、止まった段の成果物なので整理を依頼せず、その段の受理の検査からやり直す \(範囲の外が 1 つでもあれば止まる/);
  assert.match(read('skills/d2-implement/references/integrate.md'), /`node <skills>\/d2-common\/scripts\/runGates\.js --uc <slug> --only static` が exit 0/);
});

test('0.1.35 R18/R19: 承認に head を残し、main マージ 1 の 2 で人がコードを直していれば verify から (全段を作り直してから)。gates.json は常に作り直す。共有の契約の変更でも他 UC の回帰', () => {
  const s = read(SKILL);
  assert.match(s, /`review_approved \{assumption_decisions\[\], assumption_evidence_sha256, gates_result, head\}` を記録する[\s\S]{0,200}\| `head` \| 承認した時点の `git rev-parse HEAD`/);
  const d = deliverSection();
  assert.match(d, /最後の `review_approved` の `head` から HEAD までに、実装のフォルダの変更があれば \(`node <skills>\/d2-common\/scripts\/implPaths\.js changed --since <head>` の出力が空でない。ティアのフォルダは実行設定から引く\)/);
  assert.match(d, /`node runState\.js invalidate <run> verify "<理由>" --from` で verify 以降を退避し、`runGates\.js --uc <slug> --tiers <tiers>` で全段を作り直してから verify からやり直す/);
  assert.match(d, /`head` が無い承認 \(0\.1\.34 まで\) は判定せず、完了報告に「判定できない」と書く/);
  assert.match(d, /古さは比べず、\*\*常に\*\*/);
  assert.match(row(s, /^\| \*\*integrate\*\* \|/), /そうでなくても contract の done の `contract_changes` に他の UC にも効く変更 \(`also_used_by` の付いた own、`other_uc`、`shared`\) があれば、その UC ごとに/);
});

test('0.1.35: 記録だけの課題は troubleshooting の 2 節に (迷ったときの扱いと既知の不具合)。本文から 1 行で参照', () => {
  const t = read('skills/d2-run/references/troubleshooting.md');
  const how = section('skills/d2-run/references/troubleshooting.md', '## 手順書に書いていない扱い (迷ったら)', '## 既知の不具合 (未確認)');
  assert.equal(how.split('\n').filter((l) => /^\| [^-|]/.test(l) && !l.startsWith('| 場面 |')).length, 24);
  // 0.1.36 で足した記録 (試し運転 0.1.35 の S2 の一部・S3〜S5・S7〜S9)
  assert.match(how, /\| 人レビュー \| 検証役の指摘 \(major \/ minor\) が課題ファイルにならない \| 指摘は前提の記録に結びつき、人レビューで「承認 \/ 実装を直す \/ 要求を直す」を選ぶ/);
  assert.match(how, /\| 要求の差分 \| 6 の `docs\/adr\/\[0-9\]\*\.md` をそのまま渡すか、展開して列挙するか \| シェルの展開で列挙して渡す/);
  assert.match(how, /\| 人レビュー \| 全体の承認だけで、個別に答えていない回答任意の前提 \| 未回答として `auto_confirmed`/);
  assert.match(how, /\| main マージ \| squash の本文 \(`prTrailers\.js` の出力\) をファイルにする方法 \| 標準出力を `\.distillery\/logs\/` の下のファイルへリダイレクトし/);
  const bugs = t.slice(t.indexOf('## 既知の不具合 (未確認)'));
  assert.equal(bugs.split('\n').filter((l) => /^\| [^-|]/.test(l) && !l.startsWith('| 事象 |')).length, 4, '消した生成器 (genApiClient.js) の行は外した');
  assert.match(bugs, /出たら課題 \(`kind: plugin`\) にする/);
  assert.match(read(SKILL), /手順書に書いていない場面で迷ったら、d2-run の troubleshooting の「手順書に書いていない扱い」を見る/);
});

test('0.1.36 S1: 依存の脆弱性 (osv-scanner) だけの quality の落ちは runGates が通し、advisory を人レビューと完了報告に載せる。CI はそのまま落ちる', () => {
  const t = read(SKILL);
  assert.match(t, /\*\*依存の脆弱性\*\* \(どの段階の runGates でも[^\n]*\): static の quality が依存の脆弱性の指摘 \(osv-scanner\) だけで落ちたときは、runGates が通して job に `advisory` を残す/);
  assert.match(t, /CI は `commands\.quality` をそのまま回すので、main の CI では落ちる/);
  assert.match(t, /1\. 材料: `reports\/gates\.json` \(static の `advisory` があれば依存の脆弱性として載せる\)/);
  assert.match(t, /\| ④ の main マージの後 \|[^\n]*依存の脆弱性 \(gates\.json の `advisory`。あれば\)/);
  assert.match(t, /\| 決定・基盤の差分の後 \|[^\n]*依存の脆弱性 \(static の gates\.json の `advisory`。あれば\)/);
});

test('0.1.36 S2: as-built の要約役が見つけた課題は下書きにし、asbuilt の派遣の前と差し戻しで古い下書きを退避する', () => {
  const asbuilt = row(read(SKILL), /^\| \*\*asbuilt\*\* \|/);
  assert.match(asbuilt, /`node runState\.js set-aside-asbuilt-drafts <run>` で課題ファイルにしていない要約役の下書き/);
  assert.match(asbuilt, /一覧の下書きのファイルが `<run>\/issues\/` にあり、「下書きにした課題」と「下書きにしなかった行」の件数の合計が `checkAsBuilt\.js` の出力の「課題の行」と同じ/, '報告だけで受理しない。課題の行の取りこぼしを件数で止める');
  const d = read('skills/d2-asbuilt/SKILL.md');
  assert.match(d, /「決めたこと」\(人レビューに載った前提と Verifier の指摘\) と「課題」の issues の表のどちらにも載っていない事柄だけを、\n下書き `<run>\/issues\/<ts>_asbuilt_<slug>\.md` にする/);
  assert.match(d, /front matter: `kind` と `target_step` \(下の表で、何を作り直せば解けるかから選ぶ\)/, '戻し先を中身で選ぶ');
  assert.match(d, /要求が変わらない課題を `requirement` にしない/, '要求が変わらない課題で、要求の承認を止めない');
  assert.match(d, /`source: asbuilt` \(要約役の下書きの印。/, 'ティアの課題と区別して退避する');
  assert.match(d, /下書きを 1 つでも書いたら、2 の抽出をもう一度回し/, '抽出節の課題の表を下書きと揃える');
  assert.match(d, /\| LLM \(このスキル\) \| [^\n]*`<run>\/issues\/<ts>_asbuilt_<slug>\.md`/);
});

test('0.1.36 C: d2-run の本文に版・試し運転の注記を書かない (経緯は CHANGELOG)。旧形式を見分ける版の番号は残す', () => {
  const t = read(SKILL);
  assert.doesNotMatch(t, /実走|ラウンド目/, '試し運転・レビューの注記');
  assert.doesNotMatch(t, /0\.1\.\d+ [A-Z]{1,2}\d/, '版と課題番号の注記 (例: 0.1.35 R3)');
  assert.match(t, /\*\*旧形式の run\*\* \(0\.1\.25 まで。/, '旧形式の判定に使う版は振る舞いなので残す');
});

test('0.1.36 C: 「d2-run が直接読み書きするもの」の表は references/direct-io.md にあり、本文は 1 行で参照する', () => {
  const t = read(SKILL);
  const stub = section(SKILL, '## d2-run が直接読み書きするもの', '## 起動シーケンス');
  assert.match(stub, /\[references\/direct-io\.md\]\(references\/direct-io\.md\)/);
  assert.doesNotMatch(stub, /^\| /m, '表は本文に置かない');
  assert.match(t, /\[\.\.\/d2-common\/references\/dataflow\.yaml\]\(\.\.\/d2-common\/references\/dataflow\.yaml\)/, '正本へのリンクは本文に残す');
  const io = read(DIRECT_IO);
  assert.match(io, /^# d2-run が直接読み書きするもの\n/);
  assert.match(io, /\[\.\.\/\.\.\/d2-common\/references\/dataflow\.yaml\]\(\.\.\/\.\.\/d2-common\/references\/dataflow\.yaml\)/, '移した先からの相対パス');
  assert.match(io, /^\| ④ の段階の進行・確認ページ \|/m);
});

test('0.1.36 C (S6): やり直しの退避は、要求の差分の中なら反映の後の作業ツリーのまま、名指しの起動なら clean な main で回す', () => {
  const redo = section(SKILL, '### やり直し', '## ② 決定');
  assert.match(redo, /\| 要求の差分の中 \| 要求担当の反映の後の作業ツリー \(未 commit\) のまま回し、同じ `req: feedback` の commit に入れる \|\n\| 名指しの起動 \| clean な main で回し、/);
});

test('0.2.0: 2 つのモード。auto でも要求の承認と人レビューは必ず人に返し、recommend は推奨で承認して記録する。どの起動にも付けられ、config に置かない', () => {
  const t = read(SKILL);
  assert.match(t, /\/d2-run \.\.\. mode=auto \| mode=recommend {4}# どの起動にも付けられる。既定 auto/);
  const mode = routingSection('## モード');
  assert.match(mode, /起動の引数 `mode=auto` \(既定\) \/ `mode=recommend`。config には置かない \(③ で作り直されるため\)/);
  assert.match(mode, /`mode_resolved \{mode\}` を記録する/);
  const back = routingSection('## 人に返すとき');
  assert.match(back, /\| 要求の承認 \(①・要求の差分\)・人レビュー \| \*\*必ず人に返す\*\* \| 推奨で承認して記録 \|/);
  assert.match(back, /\| 事実が分からない問い \(`unknown_fact`\) \| 人に返す \| 推奨で仮置きして記録/);
  assert.match(back, /\| 推奨が無い問い \(`recommended: null`\) \| 人に返す \| 進行役が推奨を作って仮置きし記録する/);
  assert.match(back, /\| 戻り道の回数の上限 \(`runState\.js` が exit 3\) \| 人に返す \| 人に返す \|/);
  assert.match(back, /\| 上流への課題 \(`target_step` が requirements \/ decide \/ foundation\) \| 人に返す/);
  // 段の手順の側も同じ規則を書いている
  assert.match(section(SKILL, '## ① 要求', '### 要求の差分'), /auto でも必ず人に返す。recommend は推奨で承認して記録/);
  assert.match(section(SKILL, '### 要求の差分', '### やり直し'), /auto でも必ず人に返す/);
  assert.match(section(SKILL, '## 人レビュー (review 段階)', '## main マージ (deliver 段階)'), /auto でも必ず人に返す\)。recommend では、この段の確認ページを作らない: 下の問いに推奨で答えて 5 のとおり記録し、起動の最後のまとめのページに載せる/);
  assert.match(section(SKILL, '## 完了報告', '## 細目の文書'), /`mode=recommend` で起動したときは、どの段でも完了報告の最後に、推奨で決めたものの一覧の確認ページ 1 枚 \(`decisionLog\.js list --root \. --since <起動の時刻> --format md`/);
});

test('0.2.0: 確認ページの問いには ID と推奨がある (推奨の無い確認ページを作らない)。答えは決めたことの記録に残す', () => {
  const back = routingSection('## 人に返すとき');
  assert.match(back, /\*\*推奨の無い確認ページを作らない\*\*/);
  const ids = routingSection('### 確認ページの問いの ID と推奨');
  const rows = ids.split('\n').filter(l => /^\| [^-|]/.test(l) && !l.startsWith('| 問い |'));
  assert.ok(rows.length >= 12, `確認ページの問いが ${rows.length} 行`);
  for (const l of rows) {
    const c = cells(l);
    assert.match(c[1], /^`page:[a-z0-9-]+:/, `ID の形: ${l}`);
    assert.ok(c[2] && c[2].length > 1, `推奨が空: ${l}`);
  }
  for (const id of ['page:requirements:approve', 'page:review:assumption:<tier>:<A-id>', 'page:review:approve', 'page:upstream:<課題>', 'page:limit:<slug>', 'page:review-unavailable:<場所>', 'page:migration:abandon']) {
    assert.ok(ids.includes('`' + id + '`'), `問いの ID ${id}`);
  }
  assert.match(row(ids, /page:review:assumption/), /検証役の verdict が `contradicts` でなければ承認、`contradicts` なら実装を直す/);
  assert.match(ids, /`<D> add \(--run <run> \| --root \.\) --page <ID> --question "<問い>" --answer "<答え>" --by recommended\|human/);
  assert.match(section(SKILL, '## 原則', '## d2-run が直接読み書きするもの'), /どの確認ページの問いにも推奨 \(初期選択\) を書き、推奨で決めたものも人が答えたものも `decisionLog\.js` で記録する/);
});

test('0.2.0: 契約ゲート・結合・検証・人レビューからの戻しは runState.js rewind <run> implementation (回数を数える。上限の exit 3 は人に返す)', () => {
  const t = read(SKILL);
  assert.match(row(t, /^\| \*\*contract-gate\*\* \|/), /落ちたら `runState\.js rewind <run> implementation` で tier に戻し[^\n]*上限の exit 3 は人に返す/);
  assert.match(row(t, /^\| \*\*integrate\*\* \|/), /`rewind <run> implementation` で該当ティアを tier に戻す/);
  assert.match(row(t, /^\| \*\*verify\*\* \|/), /blocker があれば `rewind <run> implementation` で該当ティアを tier に戻す \(回数の上限は rewind が数える\)/);
  assert.match(section(SKILL, '## 人レビュー (review 段階)', '## main マージ (deliver 段階)'), /「実装を直す」が 1 件でもあれば `review_rejected \{rejected_assumptions\}` を記録し、`rewind <run> implementation` で該当ティアを tier に戻す/);
  assert.match(t, /attempt\+\+ は `runState\.js rewind` が行う/);
  // 契約・シナリオへ巻き戻しても、tier を終えた後なら attempt が上がる (前回の検証結果を上書きしない。tier の派遣に渡す)
  assert.match(t, /\| `contract` \/ `scenario` \| tier を終えた後 \(tier の done がある\) なら上げる。[^\n]*tier の前なら上げない \|/);
  assert.match(t, /前 attempt に検証結果 \(`<run>\/attempt-<n-1>\/findings\.<tier>\.yaml`\) があれば、そのパスを tier の派遣に渡す/);
  const issues = routingSection('## 前のステップの課題');
  assert.match(issues, /契約ゲート・結合・検証・人レビューの「実装を直す」も、同じ `rewind <run> implementation` で戻す \(回数を数えるため\)/);
  assert.match(issues, /\*\*その場で巻き戻す\*\*: `<RS> rewind <run> <戻し先> --issue <下書き> \[--issue <下書き> \.\.\.\] --reason "<題名>"`/);
  assert.match(issues, /巻き戻しも開き直しも写し直しも 3 回まで。超えたら `runState\.js` \/ `resumeAfterUpstream\.js` が exit 3 を返すので、人に返す \(`page:limit:<slug>`\)/);
  assert.match(routingSection('### 課題の消し方'), /機能の中の巻き戻し: 下書きは `issues\/consumed\/` へ移る \(課題ファイルにならない\)/);
  assert.match(read(RUN_STATE), /\| rewound \| 機能の中で前のステップへ巻き戻した。`\{to, stage, attempt, issue, reason, over_limit\?\}`/);
});

test('0.2.0: 縦・横レビューは 7 か所。指摘があれば同じ担当を「反証して直す」で派遣し直し、2 ラウンド目は FAIL か受け入れた high / critical のときだけ 1 回', () => {
  const POINTS = ['requirements', 'decide', 'foundation', 'scenario', 'contract', 'implementation', 'asbuilt'];
  const rp = read('skills/d2-common/references/review-points.md');
  const table = rp.split('## 回し方')[0].split('\n').filter(l => /^\| [^-|]/.test(l) && !l.startsWith('| 場所 |'));
  assert.deepEqual(table.map(l => (cells(l)[0].match(/`([a-z]+)`/) || [])[1]), POINTS, 'review-points.md の場所の表');
  const yaml = rp.slice(rp.indexOf('## 観点の定義'));
  for (const p of POINTS) assert.match(yaml, new RegExp(`^${p}:\\n(  - \\{id: P\\d, .*\\}\\n){1,5}`, 'm'), `${p} の観点が 1〜5 個`);
  const t = read(SKILL);
  for (const p of POINTS) assert.ok(t.includes('`--point ' + p), `SKILL.md が ${p} のレビューを回す`);
  const rev = routingSection('## 縦・横レビュー');
  assert.match(rev, /`node <skills>\/d2-common\/scripts\/reviewStep\.js run --point <場所> --target <対象> \.\.\. \[--run <run>\] \[--known <課題ファイル> \.\.\.\]` \(Bash の timeout 600000 ms/);
  assert.match(rev, /その場所の担当を \*\*反証して直す\*\* で派遣し直す \(派遣表の「反証して直す」の行。write-set はその場所と同じ/);
  assert.match(rev, /引き継ぎファイルの `refutations` が全件あることを受理で確かめる/);
  assert.match(rev, /2 ラウンド目: `has_fail` か、`high_or_critical` の指摘が `refutations` で `accepted` なら、`--round 2 --previous <round1\.md>` で 1 回だけ回す。指摘が残れば 2 と同じく直させ、もう回さない/);
  assert.match(rev, /exit 4 \(未レビュー\) → 結果の `status` が `failed` [^\n]*か `timed_out` [^\n]*なら、同じコマンドを 1 回だけ回し直す/, '道具の失敗は、人に返す前に 1 回だけ回し直す');
  assert.match(rev, /それでも exit 4 のときと、`unavailable` \(道具が無い・起動できない\) のときは次へ/);
  assert.match(rp, /\*\*2 ラウンド目\*\*は 1 回だけ、1 ラウンド目に `FAIL` の観点があるか、反証で `accepted` になった指摘に high \/ critical があるときに回す/);
  assert.match(row(read(TEMPLATE), /^\| 反証して直す \|/), /write-set は元の派遣の行をそのまま貼り、受理の write-set の検査も元の派遣の行で行う/);
  assert.match(wsRow('反証して直す'), /レビューした場所の派遣の行と同じ/);
});

test('代替レビューは答えの範囲・依頼文・出力先・承認の順と書き込みの例外を決める', () => {
  const rev = routingSection('## 縦・横レビュー');
  assert.match(rev, /答えを受け取った起動内の同じリポで、`status` と `reason` がともに同じ未レビューだけ/);
  assert.match(rev, /人の答えを使い回した場合はその答えの記録の場所と時刻/);
  assert.match(rev, /結果のパスを手で組み立てない/);
  assert.match(rev, /今回の `run` と同じ場所・対象・機能の run・ティア・既知の課題・差分の基準・ラウンドを渡して `reviewStep\.js prompt` を回す。前の依頼文は流用しない/);
  assert.match(rev, /承認の問いを載せない/);
  assert.match(rev, /反証と直しが終わってから、その段の承認に進む/);
  assert.match(rev, /`result_path` に結果の全文を書き出し、そのパスを報告する/);
  assert.match(rev, /`reviewStep\.js summarize <result_path> --point <元の場所>` で、通常のレビューと同じ検査/);
  assert.match(rev, /結果が読めないか不完全なら exit 4 \(未レビュー\)。不完全な正規の結果はスクリプトが `round<k>\.failed\.md` などに退避する/);
  assert.match(rev, /同じ引数で `prompt` から同じラウンドを 1 回やり直し、まだ失敗するなら理由を報告して止まる/);
  assert.match(rev, /集計が成功したら `result` と指摘を元の手順の 2〜3 に渡す/);
});

test('未確認の観点が 1 つでもあれば、通常と代替のどちらも同じ手順でやり直し、残れば人に返す', () => {
  const rev = routingSection('## 縦・横レビュー');
  assert.match(rev, /通常・代替ともに、確かめていない観点 \(`UNCHECKED`\) が 1 つでもあれば未レビュー/);
  const retry = routingSection('### 確かめていない観点が残ったとき');
  assert.match(retry, /`unchecked` にある観点を名指しし、同じ方法で同じラウンドを 1 回やり直す/);
  assert.match(retry, /通常は `reviewStep\.js run`、代替は `reviewStep\.js prompt` からやり直し、どちらも `--recheck <観点 ID>`/);
  assert.match(retry, /やり直しても未確認の観点が残れば、`recommend` と `auto` のどちらでも[^\n]+人に返す。[^\n]+`page:review-unchecked:<場所>`[^\n]+確認が済むまで承認へ進まない/);
  assert.match(retry, /控えを閉じ、[^\n]+残った観点を `--recheck` に渡して同じラウンドを再レビューする/);
  const routes = routingSection('## 人に返すとき');
  assert.match(routes, /未レビュー \(`reviewStep\.js` が exit 4\) \| 「縦・横レビュー」の未レビュー時の手順/);
  assert.match(routes, /\| 確かめていない観点がやり直し後も残った \| 人に返す \(「確かめていない観点が残ったとき」\) \| 同じ \|/);
  assert.match(routes, /`mode=recommend` で人に返すのは、[^\n]+確かめていない観点がやり直し後も残った場合/);
  const points = raw('skills/d2-common/references/review-points.md');
  assert.match(points, /\*\*未レビュー\*\*。\[routing\.md「縦・横レビュー」\][^\n]+未レビュー時の手順/);
});

test('代替レビューはモードと同意の再利用を順に判定してから人に聞き、起動時も同じ節を参照する', () => {
  const fallback = routingSection('### 別系統のレビューを回せないとき');
  assert.match(fallback, /1\. `recommend` なら[^\n]+\n +2\. `auto` で使い回せる答えがあれば[^\n]+\n +3\. `auto` で使い回せる答えが無ければ、レビュー方法専用の確認ページ/);
  assert.match(fallback, /人の「同じモデルで代わりにレビューする」という答えを受け取った起動内の同じリポで、`status` と `reason` がともに同じ未レビューだけ/);
  const startup = read('skills/d2-run/references/startup.md');
  assert.match(startup, /`review-refute-loop` が `found: null` の場合のレビュー方法は \[routing\.md\]\(routing\.md\)「別系統のレビューを回せないとき」に従う/);
});

test('page-open: レビューの方法や未確認の観点だけを聞くページでは承認の問いを載せない', () => {
  const page = section(ROUTING, '### 確認ページの置き場と、止まった後の再開', '#### 止まる前に');
  assert.match(page, /^\| 2 \| `<D> page-open [^\n]+下の例外を除き、人に返す問いが 1 つでもあって止まるときは、その段の承認の問い \(`page:<段>:approve`\) も人に返す問いに入れる/m);
  assert.match(page, /承認の問いを載せない例外は、レビュー方法だけを聞くページ \(「別系統のレビューを回せないとき」\)、未確認の観点をどう確かめるかだけを聞くページ \(「確かめていない観点が残ったとき」\)/);
});

test('page-close: レビュー方法だけを聞いたときは承認へ進む前に代替レビューの節へ戻る', () => {
  const resume = section(ROUTING, '答え待ちの控えがあれば', '### 確認ページの問いの ID と推奨');
  assert.match(resume, /^\| 3 \| `<D> page-close [^\n]+\n\| 4 \| レビュー方法だけを聞いたときは「別系統のレビューを回せないとき」から続ける。未確認の観点について聞いたときは「確かめていない観点が残ったとき」に従い、同じラウンドのレビューへ戻る/m);
});

test('通常レビューと通常レビューの再試行で未確認の観点が返ったら共通の手順に進む', () => {
  const normal = section(ROUTING, '## 縦・横レビュー', '### 別系統のレビューを回せないとき');
  assert.match(normal, /^4\. exit 4 \(未レビュー\) → `unchecked` があれば「確かめていない観点が残ったとき」/m);
  const fallback = routingSection('### 別系統のレビューを回せないとき');
  assert.match(fallback, /^1\. exit 4 [^\n]+回し直しで `unchecked` が返ったら「確かめていない観点が残ったとき」に従う/m);
});

test('代替レビューとその再試行でも未確認の観点を先に振り分ける', () => {
  const fallback = routingSection('### 別系統のレビューを回せないとき');
  assert.match(fallback, /^5\. 未確認の観点は「確かめていない観点が残ったとき」に従う。[^\n]+やり直しでも先に `unchecked` の有無を判定する/m);
  assert.match(fallback, /^3\. 同じモデルで代わりにレビューするときは、[^\n]+元の依頼に `--recheck` があれば同じ観点を渡す/m);
});

test('レビュー方法専用ページへの人の回答は失敗理由と依頼文のパスとともに記録する', () => {
  const fallback = routingSection('### 別系統のレビューを回せないとき');
  assert.match(fallback, /^   3\. `auto` で使い回せる答えが無ければ[^\n]+人の答えは `--by human` で記録し、問いの文に失敗の `status`・`reason`・依頼文のパスを含める/m);
});

test('代替レビューは実施した回ごとに決定記録を残す', () => {
  const fallback = routingSection('### 別系統のレビューを回せないとき');
  assert.match(fallback, /^4\. `reviewStep\.js summarize[^\n]+代替を実施した回ごとに `<D> add \.\.\. --page page:review-fallback:<場所> --by rule --answer "fallback: same-model"` で記録する/m);
});

test('代替の方法を聞いた答えで進む場合と止まる場合は承認の扱いを分ける', () => {
  const fallback = routingSection('### 別系統のレビューを回せないとき');
  assert.match(fallback, /^6\. 手順 2 で「このまま進む」と答えたときは未レビューの記録を残して承認へ進める。「止める」と答えたときは承認へ進まない/m);
  assert.match(fallback, /^   3\. `auto` で[^\n]+未確認の観点が出た後の同じラウンドでは「このまま進む」を選択肢から外す/m);
});

test('0.2.0 / 0.3.0: 自動選択は上流の課題 (要求 → 決定 → 基盤) を先に 1 つだけ選び、次に main マージ済みの UC への課題で開き直す (reopen_targets。上限の exit 3 は人に返す)。上流で止めた機能は消さず、写し直して続ける', () => {
  const a = autoSelect();
  assert.match(a, /\| `requirements-diff` \/ `decide-diff` \/ `foundation-diff` \| stage-requirements\.md「要求の差分」\/ routing\.md「上流の差分」 \|/);
  assert.match(a, /\| `reopen` \| `node runState\.js reopen <リポのルート> <uc> --from <from> --issue <docs\/feedback\/<id>\.md> \.\.\.` を `impl\(<uc>\): reopen` で commit して、その UC の ④ \(exit 3 は人に返す\) \|/);
  assert.match(a, /上流の差分は main を進める。上流で止めた機能は、止めた課題がすべて main から消えたら \(反映か取り下げ\) 新しい main の上に写し直して続ける \(`resume`\)/);
  const head = read(NEXT_ACTION).split('*/')[0];
  assert.match(head, /要求の課題か既存の持ち越し → requirements-diff、決定 → decide-diff、基盤 → foundation-diff/);
  const up = routingSection('## 上流の差分');
  assert.match(up, /自動選択が `FB scan` の `upstream` で選ぶ \(要求 → 決定 → 基盤の順に 1 つ\)/);
  const issues = routingSection('## 前のステップの課題');
  assert.match(issues, /\| requirements \/ decide \/ foundation \| \*\*機能を止める\*\*: 下書きを「上流で止めるとき」の手順で課題ファイルにして main に入れ、`blocked_on_upstream \{issues\}` を記録して feature に commit する \(feature は消さない。上流の差分の後に写し直す\) \| 課題ファイルのまま。自動選択が上流の差分を選ぶ \|/);
  assert.match(issues, /\| scenario \/ contract \/ implementation \| \*\*その場で巻き戻す\*\*[^\n]*\| 課題ファイルのまま残す。次の起動の自動選択が `reopen_targets` で開き直す \|/);
  const resume = routingSection('## 写し直し');
  assert.match(resume, /`node <skills>\/d2-common\/scripts\/resumeAfterUpstream\.js run <root> <slug> --co-author "<attribution の値>"`/);
  assert.match(resume, /`node <skills>\/d2-common\/scripts\/resumeAfterUpstream\.js check-diffs <run> --handoff <その担当の引き継ぎファイル> --stage <scenario\|contract\|tier\|integrate> \[--tier <tier>\]` が exit 0/);
  assert.match(resume, /verify の派遣の前に、差分を渡したすべての担当の引き継ぎファイルを `--handoff` で並べて `--stage` なしで回し/);
  assert.match(resume, /「写し直しで取り下げた変更」/);
  for (const rel of [SKILL, ROUTING, DELIVERY]) assert.doesNotMatch(read(rel), /`git update-ref refs\/distillery2\/abandoned/, `${rel} が上流で止めた feature を捨てていない`);
  const del = section(DELIVERY, '## 写し直し', null);
  assert.match(del, /merge commit も rebase も使わない/);
  assert.match(del, /`refs\/distillery2\/paused\/<slug>\/<ts>`/);
});

test('0.3.0: 上流の差分は一時の branch upstream/<課題> で行い、段ごとの commit の後に作業ツリーが空かを確かめ、確定してから main を ff で進める。途中で止まったら同じ branch で最初から回し直す', () => {
  const b = routingSection('### 上流の差分の branch');
  assert.match(b, /`git switch -c upstream\/<1 件目の課題の名前> main`/);
  assert.match(b, /`git status --porcelain --untracked-files=all` を見る。[^\n]*write-set の中なら追加の commit に入れ \(`--amend` はしない\)、外なら止まって報告する/);
  assert.match(b, /`git switch main` → `git merge --ff-only upstream\/<名前>` → `git branch -d upstream\/<名前>` → remote `origin` があれば `git push origin main` と `git push origin \'refs\/distillery2\/\*:refs\/distillery2\/\*\'`。ff できなければ[^\n]*止まって報告する/);
  assert.match(b, /自動選択が `continue-upstream` を返す。その branch に切り替え、同じ差分を最初の手順から回し直す/);
  assert.match(section(SKILL, '### 要求の差分', '## ② 決定'), /routing\.md「上流の差分の branch」の 1 で一時の branch を切る/);
  assert.match(routingSection('### 決定の差分'), /`node <skills>\/d2-common\/scripts\/implPaths\.js add-upstream` \([^)]*\) → `decide: feedback` で commit/, 'アーキテストも commit に入れる (main が汚れない)');
});

test('0.3.0: 機能の最初の点検 (precheck) を branch を切る前に main の上で行い、上流の課題があれば一時の branch に課題を入れて上流の差分へ。担当は読むだけで引き継ぎファイルは git 管理外', () => {
  const p = routingSection('## 機能の最初の点検');
  assert.match(p, /sub `d2-implement mode=precheck` を\*\*同じメッセージで並列派遣\*\*する \(派遣表「④ precheck」。`\{handoff\}` は `\.distillery\/logs\/precheck-<slug>\/<tier>\.handoff\.json`\)/);
  assert.match(p, /`git status --porcelain` が派遣の前と同じ \(追跡ファイルを書いていない\)/);
  assert.match(p, /止める上流の課題 \(`route` の `issues\.upstream`。担当が `blocking: true` と書いたもの\) が 0 件で、回避できないプラグインの課題 \(`issues\.plugin`\) も 0 件で、ここで直す記憶に置いた指摘も無い \(自動選択の結果に `postponed` が無いか、`due: false`\) なら ④ の branch を切って run を開き、2 の問いを記録する/);
  assert.match(p, /`upstream\/<1 件目の課題の id>` を切り[^\n]*`<H> file-drafts <写し> --root \.`[\s\S]*`precheck\(<slug>\): issues` で commit/);
  assert.match(read(SKILL), /新しい UC は branch を切る前に機能の最初の点検 \(routing\.md「機能の最初の点検」\) を行い/);
  const pre = read('skills/d2-implement/references/precheck.md');
  assert.match(pre, /\*\*1 件見つけたら、残りもすべて洗い出して同じファイルに書く\*\*/);
  assert.match(pre, /戻し先は `requirements` \/ `decide` \/ `foundation` と、distillery2 の側の不具合の `plugin` \(8\) だけ/);
  assert.match(row(read(TEMPLATE), /^\| ④ precheck \(ティアごと並列\) \|/), /`d2-implement` `mode=precheck uc=<slug> tier=<tier>`/);
});

test('0.3.0: 担当は課題のファイルを直接書かず、上流の課題は残りの段の分まで洗い出して引き継ぎファイルに書く。起票は重ねず、まだ通っていない段への課題は巻き戻さない', () => {
  const h = read('skills/d2-common/references/handoff.md');
  assert.match(h, /\*\*止める上流の課題 \(戻し先 requirements \/ decide \/ foundation で `blocking: true`\) を 1 件書いたら、この UC の残りの段 \(契約・各ティア・結合\) で要る上流の決めごとも洗い出して、すべて同じファイルに書く\*\*/);
  assert.match(h, /課題のファイル \(`<run>\/issues\/`・`docs\/feedback\/`\) を直接書かない/);
  assert.match(h, /`resume_diffs` に扱いを書く/);
  for (const rel of ['skills/d2-implement/references/tier-impl.md', 'skills/d2-implement/references/scenario.md', 'skills/d2-implement/references/gates.md', 'skills/d2-implement/SKILL.md']) {
    assert.doesNotMatch(read(rel), /`issues\/`|issues\/<ts>/, `${rel} が課題のファイルを直接書かせていない`);
  }
  const issues = routingSection('## 前のステップの課題');
  assert.match(issues, /戻し先と題名が同じ既存の下書き・その場で直した下書き・課題ファイルがあれば書かない \(結果の `duplicates`\)/);
  assert.match(issues, /`--chain-from <直している課題ファイル>`/);
  assert.match(issues, /戻し先がまだ done でない段なら巻き戻さずに `deferred: true` を返す \(回数に数えない\)/);
  assert.match(issues, /`items` の課題ごとの戻し先 \(`target_step`\) の段の派遣文に課題ファイルの絶対パスを添える/);
});

test('recommend: 上限と回避できない不具合は人に返し、推奨の無い問い・needs_info は仮置きする。ゲートの再失敗は巻き戻して指摘と決定を残す', () => {
  const back = routingSection('## 人に返すとき');
  assert.match(back, /`mode=recommend` で人に返すのは、戻り道の上限、リポの中で回避できないプラグインの不具合/);
  assert.match(back, /\| レビューの反証で `needs_info` が残った \| 人に返す \(問いの ID は `page:refute:<場所>:<指摘の番号>`。その段の確認ページに載せる\) \| 進行役が推奨を作って仮置きし記録する/);
  assert.match(back, /\| ゲートが 2 回落ちた・受理の検査に落ちた \(再派遣で直らない\) \| 人に返す \| 機能の中なら `<RS> rewind <run> implementation` \(回数に数える。上限で人へ\)/);
  assert.match(back, /\| プラグインの不具合 [^\n]*\| リポの中で回避した \(`workaround` がある\) なら止めずに報告。回避できないなら人に返す \|/);
  // 0.3.0: 回避したプラグインの課題では止めない。止まるのは scan の plugin_blocking が残るときだけ
  const pl = routingSection('### プラグインの不具合');
  assert.match(pl, /\*\*回避した \(`workaround` がある\)\*\*: 止めない/);
  assert.match(pl, /`plugin_blocking`/);
  const pre = routingSection('## 機能の最初の点検');
  assert.match(pre, /回避していないプラグインの課題 \(`FB scan` の `plugin_blocking`\)/);
  assert.match(pre, /4 の `file-drafts` に `--skip-noted` を付け、機能の中でする回避 \(`workaround`\) の課題は課題ファイルにしない/);
  // 回避した課題だけの点検: run の下書きにしてから機能の段へ進む
  // 点検は読むだけなので、回避は機能の中の段がする。回避できなければその段が workaround 無しで返して止まる
  assert.match(pre, /回避は機能の中でする: 下書きの絶対パスを、回避の仕方に合う段の派遣文に添える[^\n]*「回避できない: 」で始まる題名の課題を `workaround` 無しで返す/);
  // 回避できない課題だけ: upstream の branch を切らず main の上で課題ファイルにする (4 を参照しない)
  assert.match(pre, /回避できないもの \(`issues\.plugin`\) があれば、\*\*main の上で\*\* \(upstream の branch を切らずに\)/);
  const doc = (p) => require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../plugins/distillery2/skills', p), 'utf8');
  assert.match(doc('d2-implement/references/precheck.md'), /点検は読むだけなので回避はしない。機能の中で、その下書きを渡された段の担当が回避する/);
  assert.match(doc('d2-common/references/handoff.md'), /読むだけの点検 \(mode=precheck\) では回避をまだしないので、機能の中ですることになる回避の仕方を `workaround` に書く/);
  assert.match(pre, /各ティアの引き継ぎファイルを `<H> file-drafts \.distillery\/logs\/precheck-<slug>\/<tier>\.handoff\.json --run <run>` で下書きにする。作業ログの片付けは 3 と同じ/);
  const h = routingSection('## 引き継ぎファイルの処理');
  assert.match(h, /`<H> validate <handoff> --report <そのファイル>` が exit 0/);
  assert.match(h, /`make_recommendation\[\]` \(recommend だけ\)[^\n]*--by recommended --provisional/);
  assert.match(h, /`decide\[\]` と引き継ぎファイルの `decisions\[\]` \(担当が自分で決めたこと\) は、`<D> add-handoff \(--run <run> \| --root \.\) --handoff <handoff> --mode <mode>` の 1 回でまとめて記録する/);
  assert.match(h, /決めたことが `<run>:<引き継ぎファイルの名前>:D<n>` \(同じ `D<n>` が一覧まで残る\)/);
  const up = routingSection('### 上流で止めるとき');
  assert.match(up, /0\. 止める前に、反証して直すを派遣していないレビューの結果[^\n]*`<H> file-drafts <round<k>\.md> --review --target <場所の段> --run <run>`/);
  const plugin = routingSection('### プラグインの不具合');
  assert.match(plugin, /`FB reclassify <issue> --reason-file <ファイル> \[--workaround-file <回避の仕方のファイル>\] --co-author "<attribution の値>"`/);
  assert.match(plugin, /`\{"id": "<課題>", "target": "plugin"\}`/);
  assert.match(routingSection('## 縦・横レビュー'), /1 ラウンド目で決め済み[^\n]*と振り替え済み[^\n]*の指摘は、2 ラウンド目の反証に回さない/);
  assert.match(read(TEMPLATE), /報告の「決めたこと」の見出しの下に 1 行ずつ `D<n> <要点>` で書き、引き継ぎファイルの `decisions` にも同じ `D<n>` で書いてください/);
});

test('0.3.0: レビューの置き場は <場所>/<n>/、実装のレビューはティアごとに順に、反証して直す派遣の引数は場所ごと (UC がある契約に skeleton を使わない)。小さい直し (前提の記録の引数・層を固定しない雛形・控えの ref の push・戻し先の選び方)', () => {
  const rp = read('skills/d2-common/references/review-points.md');
  assert.match(rp, /`<場所の置き場>\/<n>\/round<k>\.md` に書く \(1 ラウンド目は新しい `<n>`、2 ラウンド目は同じ `<n>`/);
  assert.match(rp, /ティアごとに 1 依頼を\*\*順に\*\*回す/);
  assert.match(rp, /\| 基盤 \| 契約 \(`contracts\/uc-index\.yaml` に UC がある\) \| \*\*`d2-contract mode=uc uc=<その operation を持つ UC>`\*\* \(skeleton は使わない\)/);
  assert.match(rp, /\[--known <課題ファイル> \.\.\.\]/);
  assert.match(read('skills/d2-contract/SKILL.md'), /`contracts\/uc-index\.yaml` に UC が既にある[^\n]*既存の UC の operation と、その分割ファイル[^\n]*を変えない・消さない/);
  const t = read(SKILL);
  assert.match(t, /`node <skills>\/d2-implement\/scripts\/validateAssumptions\.js record <run>\/attempt-<n>\/assumptions\.<tier>\.yaml --uc <slug> --tier <tier> --attempt <n>`/);
  assert.match(t, /\| `push` \| `git push origin main` → `git push origin 'refs\/distillery2\/\*:refs\/distillery2\/\*'`/);
  assert.doesNotMatch(read('skills/d2-foundation/references/rule-templates/tier-backend.md'), /5 層/, '層は ADR が決める');
  assert.match(read('skills/d2-implement/SKILL.md'), /\| 技術の方針 [^\n]*\| `decide` \|\n\| 決定はあるが[^\n]*\| `foundation` \|/);
});

test('0.3.0: ADR の決定の領域に DDD の戦術設計・イミュータブルデータモデル・エラーハンドリング・ログのルール・機械チェックを足し、機械チェックの ADR から一括チェックと hook を生成する (6 観点)', () => {
  const req = read('skills/d2-decide/references/required-decisions.md');
  for (const [n, name, file] of [[10, 'DDD の戦術設計', 'ddd-tactical.md'], [11, 'イミュータブルデータモデル', 'immutable-data.md'], [12, 'エラーハンドリング', 'error-handling.md'], [13, 'ログのルール', 'logging.md'], [14, '機械チェック', 'machine-checks.md']]) {
    assert.match(req, new RegExp(`\\| ${n} \\| ${name} \\| [a-z]+ \\| \\[${file.replace('.', '\\.')}\\]`));
    assert.ok(fs.existsSync(path.join(PLUGIN, 'skills/d2-decide/references/decision-candidates', file)), file);
    assert.ok(read('skills/d2-decide/SKILL.md').includes(`decision-candidates/${file}`), `SKILL の表に ${file}`);
  }
  const mc = read('skills/d2-decide/references/decision-candidates/machine-checks.md');
  for (const a of ['generate', 'format', 'lint', 'build', 'test', 'security']) assert.match(mc, new RegExp(`\\| ${a} `), a);
  assert.match(read('skills/d2-foundation/references/scripts.md'), /\| `genCheck\.js --cwd <repo>` \| `\.distillery\/config\.yaml` \| `scripts\/check\.mjs`、`\.githooks\/commit-msg`、`\.distillery\/distillery2\.lock\.json`。`git config core\.hooksPath \.githooks` も入れる \|/);
  assert.match(read('skills/d2-foundation/references/build-items.md'), /`node scripts\/check\.mjs --mode ci` を、\*\*絞らずに 1 回\*\*呼ぶ \(`--only` を付けない\)。検査のコマンドを、CI の定義に直接並べない/);
  assert.match(read(SKILL), /\| commit のときの hook が入っている \| 進行役が `genCheck\.js` で直す \|/);
});

test('前のステップの課題にする線は引き継ぎの約束の 1 か所にあり、点検役・実装者・検証役はそこを指す (検証役が仕様の空白を課題にして写し直しが増えた。会議室の予約の実地確認。0.3.0)', () => {
  const h = read('skills/d2-common/references/handoff.md');
  assert.match(h, /^## 前のステップの課題にする線 \(正本/m);
  assert.match(h, /\*\*食い違う\*\*/);
  assert.match(h, /\*\*後の機能と食い違う\*\*/);
  assert.match(h, /\*\*方式が決まっていない\*\*/);
  assert.match(h, /検証役は前提の判定 \(`spec_absent` \/ `unlisted`。人レビューの入口\) に留める/);
  const ref = /handoff\.md` の「前のステップの課題にする線」/;
  assert.match(read('skills/d2-implement/references/precheck.md'), ref);
  assert.match(read('skills/d2-implement/SKILL.md'), ref);
  assert.match(read('skills/d2-verify/SKILL.md'), ref);
  assert.match(read('skills/d2-verify/references/viewpoints.md'), /「前のステップの課題にする線」に当たるものだけ/);
  // 点検役は写しを持たない (写しがずれたのが原因)
  assert.doesNotMatch(read('skills/d2-implement/references/precheck.md'), /課題にするのは、決めないと後の UC と食い違うものだけ/);
  // 点検役はすでにある部品と骨格の振る舞いも見る
  assert.match(read('skills/d2-implement/references/precheck.md'), /すでにある画面部品と契約の骨格が、受入基準どおりに振る舞うか/);
  // 検証役は前提の判定に留めるが、線のどれかに当たる前提は課題にも書く (一律に除かない。2・3 だけに絞らない)
  assert.doesNotMatch(read('skills/d2-verify/SKILL.md') + read('skills/d2-verify/references/viewpoints.md'), /線の 2 か 3/);
  assert.match(read('skills/d2-verify/references/viewpoints.md'), /線の 1〜3 のどれか \(業務の値の欠けを含む\) に当たるときだけ `upstream_issues` にも書く/);
  assert.match(read('skills/d2-verify/SKILL.md'), /線の 1〜3 のどれか \(業務の値の欠けを含む\) に当たれば書く/);
  assert.doesNotMatch(read('skills/d2-verify/references/viewpoints.md'), /同じことを `upstream_issues` に重ねない/);
  // 正本を読む範囲に入れる (read-set に無いものは読まない、と衝突しない)
  assert.match(read('skills/d2-implement/SKILL.md'), /全 mode が読んでよい共通の規約がある。[\s\S]*^\| \[\.\.\/d2-common\/references\/handoff\.md\]\(\.\.\/d2-common\/references\/handoff\.md\) \| 引き継ぎファイルを書く前 \|/m);
  assert.match(read('skills/d2-implement/SKILL.md'), /read-set に無いものは読まない。\n下の「細目の文書」の表にある共通の規約は例外である。/);
  assert.match(read('skills/d2-implement/references/precheck.md'), /- 手順書: `<skills>\/d2-common\/references\/handoff\.md`/);
  assert.match(read('skills/d2-verify/SKILL.md'), /^\| \[\.\.\/d2-common\/references\/handoff\.md\]\(\.\.\/d2-common\/references\/handoff\.md\) \| `upstream_issues` を書く前 \| 「前のステップの課題にする線」の正本。read-set の外だが、手順書として読む \|$/m);
  // 線の 3 条件の見出しは正本の 1 か所だけ (写しを置かない)
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []);
  const copies = walk(path.join(PLUGIN, 'skills')).filter((p) => /\*\*(後の機能と食い違う|方式が決まっていない)\*\*/.test(fs.readFileSync(p, 'utf8')));
  assert.deepEqual(copies.map((p) => path.relative(PLUGIN, p)), ['skills/d2-common/references/handoff.md']);
});


test('0.5.0: 確認ページは .distillery/logs/reviews/ に置き、止まるときに答え待ちを控える。次の起動は担当を派遣し直さず、答えを記録して続ける', () => {
  const p = routingSection('### 確認ページの置き場と、止まった後の再開');
  assert.match(p, /確認ページは、どの段でも `\.distillery\/logs\/reviews\/` に置く \(git 管理外\)/);
  assert.match(p, /`<D> page-open --root \. \[--run <run>\] --stage <段> --file <確認ページ> --ask <問いの ID>/);
  assert.match(p, /\| 要求・決定 \(commit の前\) \| `requirements` \/ `decide` に `uncommitted: true` が付く \|/);
  assert.match(p, /`pending_page` があるときは、その段の担当を派遣し直さない/);
  assert.match(p, /`<D> page-close --root \. --co-author "<attribution の値>"` で控えを閉じる/);
  // 答えを書く場所は 1 つ。上流で止めた機能の確認ページは、閉じるときに答えの記録を feature に commit する (作業ツリーを clean に戻す)
  assert.match(p, /書く場所は 1 つ: `pending_page\.run` があればその機能の記録 \(`--run <pending_page\.run>`\)、無ければルートの記録 \(`--root \.`\)/);
  assert.match(p, /上流で止めた機能の確認ページなら、答えを書いた機能の記録を feature に commit する \(結果の `committed`。件名 `impl\(<slug>\): answers`\)/);
  assert.match(raw('skills/d2-run/references/routing.md'), /feature の branch の上では、ルートの記録 \(`--root \.`\) に書かない/);
  assert.match(p, /commit の後、自動選択をもう一度呼ぶ/);
  // 段ごとの手順から、この節へ案内する
  for (const f of ['stage-requirements.md', 'stage-decide.md', 'stage-foundation.md', 'stage-uc.md', 'review.md']) {
    assert.match(raw(`skills/d2-run/references/${f}`), /routing\.md「確認ページの置き場と、止まった後の再開」/, f);
  }
  assert.match(raw(SKILL), /置き場は `\.distillery\/logs\/reviews\/`。`pending_page` が返ったら、担当を派遣し直さず、人の答えを記録して続ける/);
  // 人レビューの根拠の hash: 確認ページを作ったときに控え、承認を記録するときに比べる (起動が分かれてもよい)
  const rv = raw('skills/d2-run/references/review.md');
  assert.match(rv, /--save-evidence \.distillery\/logs\/reviews\/<slug>-evidence\.json/);
  assert.match(rv, /--expect-evidence \.distillery\/logs\/reviews\/<slug>-evidence\.json/);
  assert.match(rv, /同じ起動で 2 回計算した値どうしを比べない/);
  // clean 判定は 1 か所 (implPaths.js dirty)。squash の前の確認も同じ判定を使う
  assert.match(raw('skills/d2-run/references/startup.md'), /判定は `node <skills>\/d2-common\/scripts\/implPaths\.js dirty --cwd \.` で行う/);
  const gd = raw(DELIVERY);
  assert.doesNotMatch(gd, /`git status --porcelain=v1 --untracked-files=all` が空/, '「未追跡を含めて何も無い」の条件を残さない');
  assert.equal((gd.match(/`implPaths\.js dirty` の `clean` が `true`/g) || []).length, 2, '開始条件と squash の前');
});

test('0.5.0: 派遣文の決まり。報告は日本語で見出しは決まった形、環境変数を前に置かない、決定の担当はプラグインの中のスクリプト・テスト・見本を根拠にしない、DB の要るテストは試し回しで回す', () => {
  const t = raw(TEMPLATE);
  const common = t.slice(t.indexOf('## 共通テンプレート'), t.indexOf('## 引き継ぎファイルの置き場'));
  assert.match(common, /報告は日本語で書いてください[^\n]*見出しは `## 生成・更新したファイル`、`## 結果の要点`、`## 決めたこと` の 3 つを、この名前のまま、この順で使ってください/);
  assert.match(common, /コマンドの前に環境変数を置く書き方 \(`VAR=値 コマンド`\) を使わないでください/);
  const rowOf = (name) => t.split('\n').find((l) => l.startsWith(`| ${name} |`));
  assert.match(rowOf('② 決定'), /このプラグインの中のスクリプト・テスト・見本を、決定の根拠や写しの元にしない。決定は、要求・非機能グレード表・決定の手引きから決める/);
  assert.match(rowOf('② 決定の差分 (ADR)'), /「② 決定」の行の `このプラグインの中のスクリプト・テスト・見本を…` も、同じ文のまま追記する/);
  assert.match(rowOf('② 決定の差分 (ADR)'), /`この直しで足した決定の記録: </);
  assert.match(rowOf('④ tier (ティアごと並列)'), /`記録付きの runGates\.js は使わない/);
  assert.match(rowOf('④ tier (ティアごと並列)'), /runGates\.js --uc <slug> --tiers <tier> --only contract --trial で回す/);
  // 反証して直すは、元の派遣の追記をそのまま持つ (決定の反証の担当にも「根拠にしない」が届く)
  assert.match(rowOf('反証して直す'), /元の派遣の additional_instructions に/);
  // 決定の手引きにも同じ決まり
  assert.match(raw('skills/d2-decide/SKILL.md'), /\| 根拠にしないもの \| このプラグインの中のスクリプト・テスト・見本を、決定の根拠や写しの元にしない。決定は、要求・非機能グレード表・決定の手引きから決める/);
  // もう無い置き場 (前の版のひな形と言語ごとの組) を、派遣文と手引きに書かない
  for (const rel of [TEMPLATE, 'skills/d2-decide/SKILL.md', 'skills/d2-decide/references/feedback.md']) assert.doesNotMatch(raw(rel), /d2-common\/profiles|`?templates\/`?[ ・と]|前の版の言語ごとの組/, rel);
});

test('0.5.0: 決定の手引き。生成物を整形と lint から外す決まりは 1 か所を指す。後の段が頼る細目を先に書く。1 回の直しの中で同じ決定への変更を 1 本にまとめる', () => {
  const gen = raw('skills/d2-common/references/generated-files.md');
  for (const p of ['`.distillery/**`', '`scripts/check.mjs`', '`.dependency-cruiser.cjs`', '`.githooks/**`', '`contracts/contracts.json`', '`contracts/generated/**`', '`docs/rules/**`', '`docs/as-built/**`',
    // 実地確認 T4: 整形器ができる前に確定した上流の文書と、進行役が書く課題のファイル
    '`docs/input/**`', '`docs/requirements/**`', '`docs/nfr/**`', '`docs/adr/**`', '`docs/feedback/**`']) {
    assert.ok(gen.includes(p), `外すパスの一覧に ${p}`);
  }
  assert.match(gen, /`contracts\/\*\*` と `docs\/\*\*` を丸ごと外さない/);
  assert.match(gen, /秘密情報の検出からは外さない/);
  // 生成器の表 (作り直せる生成物) の出力は、どれも一覧のどれかに入る
  const { GENERATORS } = require(path.join(PLUGIN, 'skills/d2-common/scripts/lib/generators.js'));
  const listed = [...gen.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter((p) => /[/.]/.test(p) && !p.startsWith('[['));
  const covers = (sample) => listed.some((p) => (p.endsWith('/**') ? sample.startsWith(p.slice(0, -2)) : p === sample));
  const samples = { contracts: 'contracts/generated/openapi.bundle.yaml', rules: 'docs/rules/index.md', 'arch-tests': '.dependency-cruiser.cjs' };
  for (const g of GENERATORS) {
    const sample = samples[g.id];
    if (!sample) continue;
    assert.ok(g.outputs.some((re) => re.test(sample)), `${g.id}: 見本のパスが生成物の表に当たる`);
    assert.ok(covers(sample), `${g.id} の生成物 ${sample} が、外すパスの一覧に入っている`);
  }
  assert.ok(covers('scripts/check.mjs'));
  // 画面部品の取り込み先 (importUi.js が写す。担当は書き換えられない) も一覧に入る
  assert.ok(covers('packages/ui/components/Button.tsx'), '画面部品の取り込み先が、外すパスの一覧に入っている');
  assert.match(fs.readFileSync(path.join(PLUGIN, 'skills/d2-foundation/scripts/importUi.js'), 'utf8'), /const UI_DIR = 'packages\/ui';/, '取り込み先は importUi.js が決める場所と同じ');
  // 決定の手引きと基盤の作るものは、一覧を書き写さずに指す
  assert.match(raw('skills/d2-decide/references/decision-candidates/machine-checks.md'), /`<skills>\/d2-common\/references\/generated-files\.md` の一覧のパスを、整形器と lint の検査器の対象から外す/);
  assert.match(raw('skills/d2-foundation/references/build-items.md'), /`<skills>\/d2-common\/references\/generated-files\.md` の一覧のパスを、整形器と lint の検査器からだけ外す/);
  // 後の段が頼る細目
  const req = raw('skills/d2-decide/references/required-decisions.md');
  assert.match(req, /## 後の段が頼る細目 \(決定の記録に先に書く\)/);
  for (const w of ['保留の付け方', 'テストが対象を組み立てる入口の名前と返すもの', '言語の動かし方', 'hook を clone した人に入れる手順', 'CI の実行環境']) assert.ok(req.includes(w), w);
  // 1 回の直しの中で、同じ決定への変更を 1 本にまとめる (検査つき)
  const fb = raw('skills/d2-decide/references/feedback.md');
  assert.match(fb, /1 回の決定の直し \(1 つの branch で、課題を順に直す\) の中では、同じ決定への変更を 1 本の ADR にまとめる/);
  assert.match(routingSection('### 決定の差分'), /`node <skills>\/d2-decide\/scripts\/checkAdrDiff\.js docs\/adr --base <1 で branch を切ったときの main の commit>` が exit 0/);
  // 上流への課題は 1 回の確認ページにまとめて聞く
  assert.match(routingSection('## 人に返すとき'), /上流への課題は、1 回の確認ページにまとめて聞く。/);
  // 壊して確かめる写しは、スクリプトで作る (cp -R と rsync を使わない)
  const bi = raw('skills/d2-foundation/references/build-items.md');
  assert.match(bi, /`node <skills>\/d2-foundation\/scripts\/breakCopy\.js --name <名前> --cwd <repo>` で写しを作る/);
  assert.match(bi, /`cp -R`・`rsync`・リポの外 \(`\/tmp` など\) への書き込みで写しを作らない/);
});

test('記憶に置く指摘: 上流の直しのレビューは、その直しの差分に関わる指摘だけを扱う。ほかは記憶に置いて、予定の機能をすべて作り終えた後にまとめて直す (分け方はスクリプトが決める)', () => {
  const sec = routingSection('### 記憶に置く指摘 (前の段への課題のうち、直さなくても進めるもの)');
  assert.match(sec, /前の段 \(要求・決定・基盤\) への課題を止める基準は handoff\.md「止める課題と、記憶に置く指摘」に従う/);
  assert.match(sec, /最初の段 \(① ② ③\) のレビューと、機能の中のレビュー \(シナリオ・契約・実装・as-built\) は、差分で絞らない \(全体を見る\)/);
  // 止めるかどうかは、担当が blocking で決める。記憶に置いた指摘は、課題の置き場に入らない
  assert.match(sec, /担当が `blocking` を書く \(前の段への課題には必ず。`false` なら `assumption`[^|]*`true` なら `blocking_reason`[^|]*無ければ `validate` が落ちる\)/);
  assert.match(sec, /`<H> file-drafts <round<k>\.md> --review --non-blocking --target <戻し先> \(--root \. \\\| --run <run>\) --finding <指摘の番号> --assumption-file <[^>]*>` \(指摘を 1 つずつ。前提が無ければ exit 2\)/);
  assert.match(sec, /記憶に置いた指摘は、課題の置き場 \(`docs\/feedback\/`\) に入らない。機能を止めず、上流の差分も始めず、確認ページの問いにもしない/);
  // 機能の入口では待たせない (予定の機能をすべて作り終えた後に 1 回で直す。人が頼んだときだけ、途中で直す。2026-12-15 に時期を変えた)
  assert.match(sec, /予定の機能をすべて作り終えた後に、まとめて 1 回の上流の差分で直す \(人が頼めば、途中でも直す\)/);
  assert.match(sec, /まとめて直す時期は、2026-12-15 に「機能を 1 つ取り込んだ後の、次の機能の入口ごと」から「予定の機能をすべて作り終えた後に 1 回」へ変えた。/);
  assert.match(sec, /\| 機能の入口 \(`due: false`。人が途中で直すと頼んでいない\) \| 待たせずに始める。記憶に置いた指摘では、どの機能も止めない/);
  assert.match(sec, /\| 人が途中で直すと頼んだ \(起動の引数 `notes=fix`\) \| 自動選択を `--fix-notes` を付けて呼ぶ。付けるのは、まとめて直す branch を切るまでである。/);
  assert.match(sec, /\| 頼まれた後の、次の機能の入口 \(`due: true`\) \|/);
  assert.match(sec, /\| 機能がもう無く、人が直すと頼んでいる \(`none` の `postponed` が `requested: true`\) \| 聞かずに、下の表の「1 回の上流の差分でまとめて直す」を行う/);
  assert.match(sec, /記憶に置く指摘は、0\.1\.30〜0\.1\.31 の「持ち越し」\(`carry_over`\) とも、機能へ運ぶ課題 \(`carried_issues`\) とも別のものである。/);
  assert.match(sec, /\| 1 \| 上流の差分のレビューは、`--diff-base main` を付けて回す/);
  assert.match(sec, /\| 2 \| 結果の `postponed` が、記憶に置く指摘である。スクリプトが決める \(進行役が選ばない\)[^|]*重い指摘 \(重さが読めない指摘も\) は、差分に関わらなくても、この branch の中で扱う。/);
  // 範囲内かどうかは、ファイルが変わったかではなく、指す行で決める (要約と作り直す生成物は、行なしでは数えない。実地確認 T1 問題 3)
  assert.match(sec, /「変わった箇所を指す」は、ファイルが変わったかではなく、指す行で決まる: [^|]*その行が変わった行の前後 3 行までに入るとき。/);
  assert.match(sec, /直しのたびに書き換わるファイル \(人に見せる要約 `_review-summary\.md` と、作り直す生成物 [^)]*\) は、行なしでは数えない \|/);
  assert.match(sec, /`<H> file-drafts <round<k>\.md> --review --postponed --target <そのレビューの場所の段> --root \. --finding <指摘の番号> \[--finding \.\.\.\]` で記憶に置く \(`\.agents\/memory\/upstream-notes\/` に書く。その段の commit に入れる。連鎖の深さには数えない: `--chain-from` は付けない\)/);
  assert.match(sec, /\| 6 \| 確認ページには、記憶に置いた指摘の件数と題名だけを載せる \(問いにしない。1 件ずつ聞かない\) \|/);
  assert.match(sec, /\| 自動選択 \| 記憶に置いた指摘だけを理由に、上流の差分を始めない/);
  assert.match(sec, /点検の課題 \(`blocking: true` のもの\) と同じ 1 つの上流の branch・1 回の確認ページでまとめて直す。点検の課題が 0 件でも直す。記憶に置いた指摘の「直すか」は聞かない \(`FB take-postponed` が、記憶の置き場から課題の置き場へ移し、規則で「直す」と記録する。聞くのは、その直しの承認だけ\) \|/);
  assert.match(sec, /\| 頼まれてまとめて直した後のレビューで、また記憶に置く指摘が出た \| その機能は待たずに始める/);
  assert.match(sec, /人に 1 回だけ聞く \(`page:postponed:left`。/);
  assert.match(sec, /`FB keep-postponed --co-author "<attribution の値>"`/);
  // 上流の差分の 3 つの手順が、レビューに --diff-base を付ける
  const up = routingSection('## 上流の差分');
  assert.match(up, /4\. 決定のレビュー \(下の「縦・横レビュー」の `decide`。上流の直しのレビューなので `--diff-base main` を付け、結果の `postponed` の指摘は記憶に置く/);
  assert.match(up, /基盤のレビュー \(`--diff-base main` を付け、結果の `postponed` の指摘は記憶に置く。「記憶に置く指摘」\)/);
  assert.match(read('skills/d2-run/references/stage-requirements.md'), /続けて要求のレビュー \(`--point requirements`\) を回す。上流の直しのレビューなので `--diff-base main` を付け/);
  // 機能の最初の点検: 記憶に置いた指摘を既知として渡し、点検の課題と同じ branch で直す
  const pre = routingSection('## 機能の最初の点検');
  // 記憶に置いたままの指摘は、due に関わらず、点検の担当へ既知の課題として渡す (実地確認 T1 問題 7)
  assert.match(pre, /自動選択の結果に `postponed` があれば、`due` に関わらず、派遣文に既知の課題 \(`postponed\.issues` の指摘のファイル \(`\.agents\/memory\/upstream-notes\/<id>\.md`。古い形は `docs\/feedback\/<id>\.md`\) の絶対パスを 1 行ずつ\) を添える/);
  // 点検が出した止めない課題は、機能の branch の上で記憶に置く
  assert.match(pre, /点検が出した止めない課題 \(`issues\.upstream_noted`。`blocking: false`\) か、担当がリポの中で回避できると書いたプラグインの課題 \(`issues\.plugin_noted`\) があれば、各ティアの引き継ぎファイルを `<H> file-drafts \.distillery\/logs\/precheck-<slug>\/<tier>\.handoff\.json --run <run>` で書く \(止めない課題は記憶に置く/);
  assert.match(pre, /`due: true` なら `既知の課題 \(記憶に置いた指摘。この機能の前にまとめて直す。同じことを課題にしない\): <パス>`、`due: false` なら `既知の課題 \(記憶に置いた指摘。この機能の入口では直さず、予定の機能をすべて作り終えた後にまとめて直す。/);
  // 記憶に置いた指摘の「直すか」は、確認ページの問いにしない (take-postponed が規則で記録する)
  assert.match(pre, /記憶に置いた指摘は、記憶に置いた時点で直すと決まっているので、確認ページの問いにしない: `take-postponed` が、戻した課題ごとに `page:upstream:<課題>` を「直す」・`by: rule` で記録する/);
  // 先に点検の課題を書き (止める課題が記憶の指摘に取って代わる)、その後に移す。移す指摘が無くても、控えは必ず書く
  assert.match(pre, /先に、引き継ぎファイルを `\.distillery\/handoff\/precheck-<slug>-<tier>\.json` に写して `<H> file-drafts <写し> --root \.` で課題ファイルにする/);
  assert.match(pre, /その後に、`due: true` なら `FB take-postponed --uc <slug>`、`due: false` なら `FB take-postponed --uc <slug> --mark-only` を回し/);
  assert.match(pre, /`git add -A -- docs \.agents\/memory \.distillery\/handoff \.distillery\/postponed \.distillery\/decisions\.jsonl`/);
  assert.match(pre, /自動選択は `due: false` を返す \(控えがある\)。その機能は待たずに 3 へ進む/);
  assert.match(read('skills/d2-implement/references/precheck.md'), /派遣文の「既知の課題」と同じことは、課題に書かない/);
  // 問いの ID と、進行役の入口からの参照
  assert.match(routingSection('### 確認ページの問いの ID と推奨'), /\| 残った記憶に置いた指摘をどうするか \(機能がもう無いとき\) \| `page:postponed:left` \| 1 回の上流の差分でまとめて直す \|/);
  assert.match(read(SKILL), /`uc` と `none` の `postponed` は routing\.md「記憶に置く指摘」/);
  assert.match(read('skills/d2-run/references/issues.md'), /- 記憶に置いた指摘 \(`\.agents\/memory\/upstream-notes\/` のファイル。古い形は `docs\/feedback\/` の `postponed: true`\)/);
  // スクリプトの口が、手順書の書き方と合う
  const fbSrc = read('skills/d2-common/scripts/feedbackBatch.js');
  assert.match(fbSrc, /'take-postponed': \(\) => cmdTakePostponed/);
  assert.match(fbSrc, /'keep-postponed': \(\) => cmdKeepPostponed/);
  assert.match(read('skills/d2-common/scripts/reviewStep.js'), /a === '--diff-base'/);
  assert.match(read('skills/d2-common/scripts/handoff.js'), /rest\[i\] === '--postponed'/);
});

test('機能の最初の点検は、受入基準と決定の食い違いを拾う (決まっているかだけでなく)。戻し先の決め方がある。要求と決定のレビューの観点にも同じ突き合わせがある', () => {
  const pre = read('skills/d2-implement/references/precheck.md');
  assert.match(pre, /\*\*受入基準 1 つずつを、決定の記録 \(ADR の rules\)・開発ルール・基盤の決めごとと突き合わせる\*\*。「決まっているか」だけでなく、「食い違っていないか」を見る:/);
  assert.match(pre, /受入基準どおりに作ると rules を破る、rules どおりに作ると受入基準を満たせない、の組を探す/);
  assert.match(pre, /- 受入基準を直す \([^)]*\) → `requirements`/);
  assert.match(pre, /- 決定を直す \([^)]*\) → `decide`/);
  assert.match(pre, /- どちらとも決められない → `decide` に書き、`recommended_fix` に両方の直し方と、推奨する側を書く/);
  // 進め方の番号は変えていない (ほかの文が番号で指す)
  assert.match(pre, /^8\. 戻し先が `plugin`/m);
  const points = require(path.join(PLUGIN, 'skills/d2-common/scripts/reviewStep.js')).loadPoints();
  assert.match(points.requirements.find((x) => x.id === 'P5').look, /受入基準 1 つずつがそれらと食い違っていないか/);
  assert.match(points.decide.find((x) => x.id === 'P1').look, /ADR の rules が、受入基準 1 つずつと食い違っていないか/);
});

test('決定と契約の食い違い: 契約の担当は決定の記録を読んで契約を書き、契約のレビューと機能の最初の点検が、rules との食い違いを見る (実地確認 T1 問題 10)', () => {
  // 契約の担当 (mode=uc) が、決定の記録・開発ルール・基盤の決めごとを読む (読まないと、rules が決めた誤りの範囲を契約が落とす)
  const contract = read('skills/d2-contract/SKILL.md');
  assert.match(contract, /\| 1 \| 読む \| [^|]*決定の記録 \(`docs\/adr\/\*\.md` の `rules`\)・開発ルール \(`docs\/rules\/\*\*`\)・基盤の決めごと \(`docs\/foundation\/conventions\.md`\) \|/);
  assert.match(contract, /契約に書く値は、決定の記録の `rules` と突き合わせて書く/);
  assert.match(contract, /`rules` と違う値が要る[^\n]*契約を書かずに、引き継ぎファイルの `upstream_issues` に決定への課題として書く/);
  // 契約のレビューの観点 (5 つのまま。1 つ目に決定との照合を足す)
  const points = read('skills/d2-common/references/review-points.md');
  const contractPoints = points.split('\ncontract:\n')[1].split('\nimplementation:')[0].trim().split('\n');
  assert.equal(contractPoints.length, 5, '観点は 1 か所 5 つ以内');
  assert.match(contractPoints[0], /id: P1, name: シナリオ・決定との縦の整合, look: [^}]*契約が、決定の記録 \(docs\/adr の rules\)・開発ルール \(docs\/rules\)・基盤の決めごと \(docs\/foundation\/conventions\.md\) と食い違っていないか/);
  // 機能の最初の点検: 既にある契約 (骨格と、main に入っている要素) を rules と突き合わせる。この UC がこれから足す契約は見ない
  const pre = read('skills/d2-implement/references/precheck.md');
  assert.match(pre, /\*\*既にある契約を、決定の記録の rules と突き合わせる\*\*/);
  assert.match(pre, /戻し先は、契約の骨格 \(共通のコンポーネント・エラーの型\) を直すなら `foundation`、ほかは `decide`/);
  assert.match(pre, /この UC がこれから足す契約は、まだ無いので見ない/);
});

test('機能の最初の点検: tiers_hint を、種類の違うティア (コマンドライン型など) に読み替える決まりがある (実地確認 T1 問題 11)', () => {
  const pre = routingSection('## 機能の最初の点検 (新しい UC の branch を切る前)');
  assert.match(pre, /`tiers_hint` を `\.distillery\/config\.yaml` の tiers の id に読み替えたもの \(下の「`tiers_hint` の読み替え」\)/);
  assert.match(pre, /\| `frontend` \| `kind` が `frontend` のティア。無ければ、読み替える先なし \(画面を持たない構成\) \|/);
  assert.match(pre, /\| `backend`・`worker` \| `kind` が同じティア。同じ `kind` のティアが 1 つも無ければ、`kind` が `frontend` でないティアのすべて/);
  assert.match(pre, /1 つも残らなければ、全ティアを点検する/);
});

test('基盤の確認ページ: 上流への課題が残っていても基盤を先に確定する。止まるときは、承認の問いも控えに入れる (実地確認 T1 問題 13)', () => {
  const f = read('skills/d2-run/references/stage-foundation.md');
  assert.match(f, /上流への課題 \([^)]*\) が残っているときの順:/);
  assert.match(f, /\| 2 \| 確認ページ 1 枚に、基盤の承認の問い \(`page:foundation:approve`\) と、課題ごとの問い \(`page:upstream:<課題>`\) を並べる。止まるときの控え \(`page-open`\) には、承認の問いも課題の問いも入れる/);
  assert.match(f, /\| 3 \| \*\*基盤を先に確定する。\*\* 基盤が承認されたら、上流への課題が残っていても、手順 6 の commit をして、`delivery: pr` なら基盤の PR を取り込む。/);
  assert.match(f, /\| 4 \| 取り込んだ後の自動選択が、上流の差分 \(決定の差分・要求の差分\) を選ぶ。/);
  assert.match(read('skills/d2-run/references/routing.md'), /人に返す問いが 1 つでもあって止まるときは、その段の承認の問い \(`page:<段>:approve`\) も人に返す問いに入れる/);
});

test('機能の中の細目: 実装の途中の巻き戻し・2 ラウンド目に出直した needs_info・段の完了の記録の形・前提の判定の検査の引数 (実地確認 T1 問題 14)', () => {
  const uc = read('skills/d2-run/references/stage-uc.md');
  // 巻き戻し: tier を done にする前に戻した run も「実装が既にある」
  assert.match(uc, /\*\*実装が既にあるとき\*\* \(`<run>\/invalidated\/` に、足場か tier の done の退避 `\*_scaffold\.done\.yaml`・`\*_tier\.done\.yaml` がある。/);
  assert.match(uc, /ティアの実装の途中 \(tier を done にする前\) で巻き戻した run も入る/);
  assert.match(read('skills/d2-implement/references/scaffold.md'), /足場を 1 度終えた後に scenario か contract へ戻った。実装は、終わっていることも途中のこともある/);
  // 段の完了の記録: data を渡す段は 3 つだけ
  assert.match(uc, /段の完了の記録 \(`runState\.js done <run> <段>`\) に data を渡すのは、手順書が形を書いている段だけである: scenario [^\n]*scaffold [^\n]*deliver/);
  assert.match(uc, /ほかの段 \(contract・tier・contract-gate・integrate・verify・review・asbuilt\) は、data なしで `node runState\.js done <run> <段>` とする/);
  // 前提の判定の検査: 引数を全部書く
  assert.match(uc, /validateAssumptions\.js verdicts <run>\/attempt-<n>\/findings\.<tier>\.yaml --assumptions <run>\/attempt-<n>\/assumptions\.<tier>\.yaml --uc <slug> --tier <tier> --attempt <n>` が exit 0/);
  // 2 ラウンド目に出直した needs_info は、1 ラウンド目の問いにまとめる
  assert.match(read('skills/d2-run/references/routing.md'), /1 ラウンド目の反証で `needs_info` になり、まだ答えの無い指摘が、2 ラウンド目にまた出たときも、反証に回さない: 1 ラウンド目の問い \(`page:refute:<場所>:<1 ラウンド目の指摘の番号>`\) 1 つにまとめ/);
});

test('基盤の受理の検査の表 (進行役の手順書) に、全履歴の取り出しと、見本の step 定義の置き場が載っている (実地確認 T1 問題 1・5)', () => {
  const f = read('skills/d2-run/references/stage-foundation.md');
  assert.match(f, /\| CI の定義が PR で起動し、リポを全履歴で取り出して、一括チェックを絞らずに呼ぶ/);
  assert.match(f, /\| 見本の step 定義のファイルが、実行設定の step 定義の置き場にあり、シナリオの道具がそれを読んでいる [^|]*\| 基盤の担当。置き場そのものを変えるなら決定 \(`testing\.scenarios\.steps`\) \|/);
});

test('共通の変更への追随: 決定・基盤の直しで取り込み済みの機能のテストが落ちたら、その機能の実装の担当に追随だけを直させる (人に返さない。ふるまいは変えない)', () => {
  const r = read('skills/d2-run/references/routing.md');
  assert.match(r, /### 共通の変更への追随 \(決定・基盤の差分で、取り込み済みの機能のテストが落ちたとき\)/);
  assert.match(r, /その機能の実装の担当に、追随だけを直させる。人に返さない。進行役が自分で直さない。/);
  assert.match(r, /落ちたテストの機能とティアの組ごとに、sub `d2-implement mode=follow` を 1 つずつ順に派遣する \(並べて派遣しない。/);
  assert.match(r, /write-set の外 \(シナリオ `\*\.feature`・契約・`packages\/ui\/\*\*` を含む\) が変わっていない、落ちた検査を回し直して通る/);
  assert.match(r, /追随は 1 つの差分につき 1 回である \(最初に落ちた組をすべて派遣する一連で 1 回\)。/);
  const f = read('skills/d2-implement/references/follow.md');
  assert.match(f, /テストを消す・保留にする・期待をゆるめることで通さない。/);
  assert.match(f, /\| 機能のふるまい \(受入基準に出る結果、画面の流れ、応答の中身\) \|/);
  assert.match(f, /\| 前提の記録 \(AssumptionRecord\) \| 新しい前提が要るなら、追随ではない \|/);
  assert.match(read('skills/d2-implement/SKILL.md'), /\| follow \| \[references\/follow\.md\]\(references\/follow\.md\) \|/);
  assert.match(read('skills/d2-run/references/subagent-template.md'), /\| ④ follow \(共通の変更への追随。ティアごとに順に\) \| `<tier>` の実装者 \(追随\) \| `d2-implement` `mode=follow uc=<落ちたテストの機能の slug> tier=<tier>` \|/);
});

test('基盤の差分で既存の機能の契約が変わったとき: 消えたものは差し戻し、課題が求めた共通の要素の変更だけなら、人に聞かずに受け入れる', () => {
  const r = read('skills/d2-run/references/routing.md');
  assert.match(r, /\| `removed` が 1 件でもある \([^|]*\) \| 契約の骨格の担当に差し戻す \|/);
  assert.match(r, /\| `changed` だけ \([^|]*\) で、契約の骨格の担当の引き継ぎファイルの `decisions` に、変えた共通の要素と、その変更を求めた課題が書いてあり、[^|]*\| 受理する。人に聞かない/);
  assert.match(r, /--page page:contract-shared-change:<課題> [^|]* --by rule/);
  assert.match(r, /\| `changed` だけだが、`decisions` に書いていないか、書いた要素のほかも変わっているか、`validation_errors` がある \| 契約の骨格の担当に差し戻す \|/);
});

test('5 回目の実地確認の続きの直し: 整形だけの落ちで基盤の担当を派遣し直さない / 回し直しで通ったゲートを流さない / 契約へ戻す線 / 要求の承認の推奨', () => {
  const f = read('skills/d2-run/references/stage-foundation.md');
  assert.match(f, /### 前の段の担当のファイルが整形で落ちたとき/);
  assert.match(f, /基盤の担当には差し戻さない \(担当は、そのファイルを書けない\)。手順 4 からも繰り返さない/);
  assert.match(f, /\| 2 \| 「契約・画面を直した後の手順」に従い、件名 `foundation: format contracts and design`/);
  const u = read('skills/d2-run/references/stage-uc.md');
  assert.match(u, /\| 3 \| 回し直して通ったら、先へ進む。ただし、不安定として流さない [^|]*検証役の派遣文に `回し直しで通ったゲート: <写しの絶対パス>` を添える \(回し直しで通った写しが複数あれば、すべてを 1 行ずつ\)/);
  assert.match(read('skills/d2-verify/references/viewpoints.md'), /\| 回し直しで通ったゲート \(派遣文に `回し直しで通ったゲート` があるときだけ\) \|[^\n]*本体の不具合 [^|]*なら `kind: rerun_passed` の \*\*blocker\*\*/);
  assert.match(read('skills/d2-run/references/review.md'), /回し直しで通ったゲートの写し `reports\/gates\.failed-<n>\.json`/);
  const h = read('skills/d2-common/references/handoff.md');
  assert.match(h, /契約へ戻すのは、契約に書かれた内容と両立しないときと、応答・項目・エラーの種類を足すか変えないと満たせないときだけである/);
  const r = read('skills/d2-run/references/routing.md');
  assert.match(r, /指摘がすべて `accepted` \(直し済み\) か `refuted` \(反証済み\) なら、レビューの判定に FAIL があっても承認/);
  assert.match(r, /\| 失敗したレビューを回し直すか \(規則で 1 回だけ回し直す。人に聞かない\) \| `page:review-retry:<場所>` \|/);
});

test('基盤の lint の戻し先・解消後の問い・レビュー後の commit の範囲を定める', () => {
  const f = read('skills/d2-run/references/stage-foundation.md');
  const lint = section('skills/d2-run/references/stage-foundation.md', '### lint で落ちたとき', '### 契約・画面を直した後の手順');
  assert.match(lint, /`lint` \(ティアごと\) か `quality` \(リポ全体で 1 回\)/);
  assert.match(lint, /複数のファイルが落ちたときは戻し先ごとに分ける/);
  assert.match(lint, /落ちたコマンド・規則・対象ファイルを指定して差し戻す/);
  assert.match(lint, /「契約・画面を直した後の手順」に従い、件名 `foundation: fix contracts and design lint`/);
  assert.match(lint, /該当の課題を確認ページにも `page-open` の問いにも入れない/);
  assert.match(f, /レビュー後に契約や画面部品を直すときは、下の「契約・画面を直した後の手順」に従う/);
});

test('契約・画面の修正後は生成物を作り直して比較元を更新し、内容が変わったら基盤の成果物と目視を更新する', () => {
  const doc = read('skills/d2-run/references/stage-foundation.md');
  const fix = doc.slice(doc.indexOf('### 契約・画面を直した後の手順\n'));
  assert.match(fix, /`git add -- <直したファイル>` → `git commit --only -m "<件名>" -m "<attribution 行>" -- <同じファイル>`/);
  assert.match(fix, /この修正を入力に使う生成物を作り直す。画面の見本を直したら `importUi\.js` も回す/);
  assert.match(fix, /変わった生成物だけを 1 と同じ方法・件名で commit する。最後の commit の ID を比較元として控える/);
  assert.match(fix, /受理の検査の `--base` に使い、基盤の担当を再派遣するときも派遣文の `受理の検査の --base` にこの ID を渡す/);
  assert.match(fix, /内容を変えたときは、影響を受ける契約テスト・移行ファイル・見本を基盤の担当に更新させる/);
  assert.match(fix, /整形だけで内容が同じなら、この更新と目視のやり直しは省ける/);
  assert.match(fix, /更新した比較元で受理の検査を回し直す。内容を変えたときは、検査が通ってから [^\n]+ の当てはまる目視の項目もやり直す/);
});

test('決定を確定するために必須の基盤の作業は止める課題として引き継ぐ', () => {
  const handoff = read('skills/d2-common/references/handoff.md');
  const feedback = read('skills/d2-decide/references/feedback.md');
  assert.match(handoff, /決定の差分では、\*\*新しい決定と基盤の成果物が整合することも完了条件\*\*に含む。決定の記録を書き終えられても、[^\n]+基盤への `blocking: true` の課題にする/);
  for (const doc of [feedback, read(TEMPLATE)]) {
    assert.match(doc, /handoff\.md「止める課題と、記憶に置く指摘」に従って `blocking` を判定/);
  }
  assert.match(feedback, /止める基盤への課題はすべて次の 2 か所に書く/);
  assert.match(feedback, /戻し先 `foundation`、`blocking: true` の課題/);
  assert.match(routingSection('### 決定の差分'), /`foundation_work` と引き継ぎファイルの止める基盤への課題 \(`blocking: true`\) が、どちらから照合しても漏れなく対応する/);
});

test('取り込み後に対象の機能の点検ログだけを片付け、一括チェックは対象リポのルートで回す', () => {
  const mergeDoc = read('skills/d2-run/references/main-merge.md');
  assert.match(mergeDoc, /完了報告の前に、取り込んだ機能の `\.distillery\/logs\/precheck-<slug>\/` だけを対象リポのルートから消す/);
  assert.match(routingSection('## 機能の最初の点検'), /点検の作業ログは main-merge\.md「取り込み後の片付け」で消す/);
  assert.match(mergeDoc, /一括チェック \(`node scripts\/check\.mjs --mode ci`\) の作業フォルダは対象リポのルート/);
  assert.match(read(TEMPLATE), /一括チェック \(`node scripts\/check\.mjs --mode ci`\) を含め、コマンドは 1 つずつ、対象リポのルートで回し/);
});

test('手元の取り込みで push に失敗した後は cleanup で push と点検ログの片付けまで終える', () => {
  const mergeDoc = read('skills/d2-run/references/main-merge.md');
  assert.match(mergeDoc, /拒否されたら止まって報告する \(force push はしない。再開は下の「取り込み後の片付け」\)/);
  assert.match(mergeDoc, /`cleanup` を返したら、対象の feature を消す前に手順 7 の 2 つの push をやり直す/);
  const cleanup = section('skills/d2-run/references/main-merge.md', '## 取り込み後の片付け', '## 旧形式の run');
  assert.match(cleanup, /両方が通ったら feature を消し、次の片付けに進む/);
  assert.match(cleanup, /`local` の手順 8 \(自動選択の `cleanup` での再開を含む\)[^\n]+だけを対象リポのルートから消す[^\n]+機能を取り込んだら「完了報告」で終了する/);
  assert.match(raw(SKILL), /\[references\/main-merge\.md\]\(references\/main-merge\.md\) \| deliver 段階の前、取り込み済み機能の `cleanup` の前/);
});

test('機能の回答待ちでは進行役の記録を許し、担当の範囲と回答後の再開手順を守る', () => {
  const resume = raw('skills/d2-run/references/startup.md').split('### 再開のときの例外\n')[1];
  assert.match(resume, /`pending_page` があるときは、`implPaths\.js dirty --cwd \. --resume-pending` で判定する/);
  assert.match(resume, /同じ feature の run にある正規の未追跡記録だけを判定から外す/);
  assert.match(resume, /run の追跡済みファイルに変更があれば、引き継ぎファイルも含めて止まり/);
  assert.match(resume, /run の外の段の成果物には上の派遣の書き込み範囲の判定を適用し、通ったら routing\.md「確認ページの置き場と、止まった後の再開」に従う/);
  const page = section(ROUTING, '### 確認ページの置き場と、止まった後の再開', '#### 止まる前に');
  assert.match(page, /機能の中で止まる前に、`<run>\/` の追跡済みの記録への正規の追記[^\n]+run の外の記憶の更新を確定する。[^\n]+git commit --only -m "impl\(<slug>\): records"[^\n]+<同じパス>/);
});

test('基盤の差分もレビュー後に共通手順を回し、受理と既存契約の比較元を使い分ける', () => {
  const diff = routingSection('### 基盤の差分 (`upstream.foundation`)');
  assert.match(diff, /レビューの前に、③ の手順 6 と同じく、目で確かめる項目[^\n]*差分に当てはまる項目を確かめてから、基盤のレビュー/);
  assert.match(diff, /レビュー後に契約や画面部品を直したら、stage-foundation\.md「契約・画面を直した後の手順」/);
  assert.match(diff, /`checkFoundation\.js --base` は共通手順で更新した比較元を使う/);
  assert.match(diff, /`validateUcIndex\.js contracts --json --keep-from` は、branch を切ったときの main の commit のまま再検査する[^\n]*確認ページ/);
  assert.match(diff, /差分の開始から既存 UC の契約を維持できたかを確かめる/);
  const dispatch = section('skills/d2-common/references/review-points.md', '## 反証して直す派遣の引数', '## 観点の定義');
  assert.match(dispatch, /^\| 基盤 \| 契約[^\n]+派遣の直前の HEAD を比較元として、担当の変更を commit する前の受理で `validateUcIndex\.js contracts --keep-from HEAD`[^\n]+この 1 回の派遣で/m);
});

test('上流の差分の途中の commit 後に、最後の commit まで残すファイルを追加の commit に入れない', () => {
  const branch = routingSection('### 上流の差分の branch');
  assert.match(branch, /commit のたびに[^\n]+その差分の write-set の中なら追加の commit/);
  assert.match(branch, /最後の commit より前は、次のファイルを残った変更として扱わない。「共通の変更への追随」で最後まで残すファイルと、stage-foundation\.md「契約・画面を直した後の手順」で最後まで残す基盤の担当の未確定ファイル \(ステージ済みを含む\)/);
});

test('基盤の整形と lint が同時に落ちたら先に整形を直す', () => {
  const format = section('skills/d2-run/references/stage-foundation.md',
    '### 前の段の担当のファイルが整形で落ちたとき', '### lint で落ちたとき');
  assert.match(format, /lint も落ちたら、整形分を直したうえで次の「lint で落ちたとき」に従う/);
});

test('基盤で解消済みの課題ファイルは削除して Feedback-Dismissed に記録する', () => {
  const doc = 'skills/d2-run/references/stage-foundation.md';
  const steps = section(doc, '## 手順', '## 受理の検査 (手順 5)');
  const lint = section(doc, '### lint で落ちたとき', '### 契約・画面を直した後の手順');
  assert.match(steps, /受理の検査で解消を確かめた課題[^\n]*`genDocsReadme\.js` の前に消し[^\n]*`Feedback-Dismissed: docs\/feedback\/<issue>\.md`/);
  assert.match(lint, /すでに課題ファイルにしたものは手順 6 のファイルの削除と `Feedback-Dismissed` の記録を行う/);
});

test('代替方法を聞くページに元のレビューコマンドを控える', () => {
  assert.match(routingSection('### 別系統のレビューを回せないとき'), /ページに[^\n]*元のレビューコマンドを控える/);
});

test('代替レビューの集計に元の差分基準を渡す', () => {
  assert.match(routingSection('### 別系統のレビューを回せないとき'),
    /`reviewStep\.js summarize[^\n]*元のレビューに `--diff-base` があれば同じ値を付ける/);
});

test('代替レビューの置き場をラウンド別に決める', () => {
  assert.match(routingSection('### 別系統のレビューを回せないとき'),
    /1 ラウンド目の代替は新しい回を使い、2 ラウンド目は `--previous` が指す回を使う/);
});

test('README からレビューの代替方法の共通手順に進める', () => {
  const intro = raw('README.md').split('前提 (進行役が起動の最初に確かめる):')[1]?.split('どの段の担当も')[0];
  assert.match(intro, /`review-refute-loop`[^\n]*\[routing\.md\]\(skills\/d2-run\/references\/routing\.md\)「別系統のレビューを回せないとき」/);
  assert.match(intro, /既定の `auto` で使い回せる答えがなければレビュー方法を人に聞く/);
});

test('確認ページの一般則は PR の一括チェックが落ちたときの例外を指す', () => {
  const pageOpen = section(ROUTING, '### 確認ページの置き場と、止まった後の再開', '#### 止まる前に');
  const resume = section(ROUTING, '答え待ちの控えがあれば', '### 確認ページの問いの ID と推奨');
  assert.match(pageOpen, /承認の問いを載せない例外は[^\n]+基盤の PR の一括チェック[^\n]*stage-foundation\.md「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」/);
  assert.match(resume, /一括チェックの対応方針を聞いたときの再開も、stage-foundation\.md「基盤の担当には直せない原因で、一括チェックだけが落ちたとき」に従う/);
});

test('0.6.0: 基盤の段の中で回避できないプラグインの不具合は、commit せず承認の問いも載せずに止まる。課題ファイルは commit の有無で消し方を分ける', () => {
  const pl = routingSection('### プラグインの不具合');
  assert.match(pl, /基盤の段の中 \(基盤の commit の前\) なら、成果も課題ファイルも commit せずに作業ツリーに残し、承認の問いを載せずに止まる \(次の起動は、残った成果から基盤を続ける\)/);
  assert.match(pl, /推奨: プラグインを直してから課題ファイルを消す \(commit 済みのファイルは、そのファイルを追跡している branch で `git rm` して commit。まだ commit していないファイルは `rm`\)\)/);
  assert.match(pl, /人が distillery2 を直して課題ファイルを消す \(commit 済みのファイルは、そのファイルを追跡している branch で `git rm` して commit。まだ commit していないファイルは `rm`\)後の起動で続く/);
  assert.match(raw('skills/d2-run/references/routing.md'), /承認の問いを載せない例外は、[^\n]*基盤の段の中で、回避できないプラグインの不具合で止まるページ \(「プラグインの不具合」の 3\)。/);
});

test('0.6.0: 関与ティア: 機能の画面を持たない画面のティアと、表だけを使う側のティアを外して記録する', () => {
  const d = raw(STAGE_UC);
  assert.match(d, /同じ理由で、次の 2 つも `tiers` から外して手で直し、同じ ID \(`page:uc-tiers:<slug>`\) で、外したティアと根拠を記録する \(提供するティアは外さない\):/);
  assert.match(d, /画面のティアが 2 つ以上あり、`docs\/design\/screens\.yaml` でこの機能の画面を持たない画面のティア/);
  assert.match(d, /表だけを使う側として入ったティア \(`contracts\.json` の表の契約の consumers\) で、この機能の `tiers_hint` にその種類が無く、`uc-index\.yaml` のこの機能に、そのティアが使う messages も commands も無いもの/);
});

test('routing.md: 上限を超えて続ける答えは、人に返したその 1 回にだけ効く', () => {
  assert.match(raw('skills/d2-run/references/routing.md'), /人が続けると答えたら `--override-limit` を付けて回し直す。この答えは、人に返したその 1 回にだけ効く \(次にまた上限を超えたら、同じ原因の続きでも、もう一度人に返す\)/);
});
