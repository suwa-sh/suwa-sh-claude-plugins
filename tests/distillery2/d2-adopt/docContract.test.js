'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('手順 8 から戻るページ 2 には期限付きの扱いと取りやめを載せる', () => {
  const file = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-adopt/references/pages.md');
  const page = fs.readFileSync(file, 'utf8').split('## ページ 2')[1]?.split('## ページ 3')[0];
  assert.ok(page);
  assert.match(page, /選択肢は「決定を承認する」「直す箇所を返す」「取りやめる」/);
  assert.match(page, /手順 8\]\(flow\.md#[^)]+\) から戻った再承認[^\n]+選択肢は「決定で期限付きの扱いを決めて進める」「取りやめる」/);
});

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const read = (file) => fs.readFileSync(path.join(skills, file), 'utf8');
const adopt = read('d2-adopt/SKILL.md');
const flow = read('d2-adopt/references/flow.md');
const pages = read('d2-adopt/references/pages.md');
const regeneration = read('d2-adopt/references/regeneration.md');
const dispatch = read('d2-adopt/references/dispatch.md');
const { GENERATORS } = require(path.join(skills, 'd2-common/scripts/lib/generators'));
const run = read('d2-run/SKILL.md');
const startup = read('d2-run/references/startup.md');
const contract = read('d2-adopt/references/adopt-contract.md');
const step = number => flow.split(`## ${number}.`)[1].split(`## ${number + 1}.`)[0];

function includesAll(text, values) {
  for (const value of values) assert.ok(text.includes(value), `記載が必要: ${value}`);
}

test('開始と再開で同じリポ外の置き場から範囲とページ 1 を読む', () => {
  includesAll(flow, ['`A workspace` が返す絶対パス', '開始後と再開時も同じ `<workspace>` から読む',
    '`<workspace>/page1.html`', '`<workspace>/scope.json`', '`<workspace>/page1-approval.json`']);
  assert.match(startup, /書き込み先を絞って起動する場合[^\n]+への書き込みを許可する/);
});

test('一括チェックだけの範囲外の失敗は再承認を控え、決定と生成を経て手順 8 を再検査する', () => {
  includesAll(step(8), ['`full_check` だけが失敗', '決定で期限付きの扱いを決めて進める', '取りやめる',
    '決定の担当', 'ADR に', '手順 7 の生成をやり直す', '手順 8 を回し直す']);
  assert.match(flow, /\| 7\. 再承認 \(手順 8 から\) \| 7 \| 2 \| `decide` \| `page:decide:approve` \|/);
});

test('手順 7 の生成で決定と契約が食い違った場合は決定に戻し再承認する', () => {
  assert.match(step(7), /生成が決定と契約の食い違いで落ちたら[^\n]+決定の担当へ戻して直し、手順 7 の再承認で人に返す/);
});

test('YAML の導入先は案内のすべてでリポ外の置き場になる', () => {
  assert.match(flow, /npm install --prefix <workspace> --no-save yaml/);
  for (const file of ['d2-adopt/references/scripts.md', '../README.md']) {
    assert.match(read(file), /workspace --repo <repo>[^\n]+npm install --prefix <directory> --no-save yaml/);
  }
});

test('公開しない確認ページの控えと再表示にローカルパスを使える', () => {
  includesAll(flow, ['`opened.file` を `<repo>` から絶対パスに直す', '公開したページは `url` も添える',
    '`state.pending_page` にある URL とローカルパスのうち使えるものを示す']);
  assert.match(adopt, /await-page[^\n]+URL とローカルパスのうち使えるもの/);
});

test('答え待ちの確認ページが失われた場合は同じ成果と決定ログから開き直す', () => {
  const section = step(4).split('### ページ 2・3 の回答待ち')[1];
  includesAll(section, [
    'URL かローカルファイルが使える限り、通常のとおり確認ページを作り直さない。',
    '`next: reopen-page` は URL もローカルファイルも無い場合に返る。',
    '答えが揃っていれば同じ回答処理から続ける。',
    '`S compare --receipt <ページごとの控え>` で同じ手順の検査済み成果を照合し',
    '控えが失われたか、成果や問いが一致しなければ止めて理由を示す。',
    '元と同じ段と問いに `D page-open --replace-missing',
    '元の `log_lines` を引き継ぐため、既に記録した答えは決定ログから読み直す。',
    '同じページ番号と新しい `file` で `A update --pending-page <待ちの JSON>` を呼ぶ。',
    '書き直せるのは URL も元のファイルも無い場合だけ。',
    '開き直した直後に中断したら、`D page-status` が返す新しいファイルの実在と、保存した段・問い・`log_lines` との一致を確かめてから',
    '未回答の問いだけを新しいページで示す。',
  ]);
});

test('答え待ちの手順・ページ番号・段・承認の問いの組が実装と一致する', () => {
  const { PENDING_PAGE_STEPS } = require(path.join(skills, 'd2-adopt/scripts/lib/adoptionState'));
  const section = step(4).split('### ページ 2・3 の回答待ち')[1];
  const table = [...section.matchAll(/^\| (\d+)\. [^|]+\| (\d+) \| (\d+) \| `([^`]+)` \| `([^`]+)` \|$/gm)];
  assert.deepEqual(table.map(([, label]) => Number(label)), [4, 7, 7, 9]);
  assert.deepEqual(table.map(([, label, completed]) => Number(label) - Number(completed)), [1, 1, 0, 1]);
  assert.deepEqual(Object.fromEntries(table.map(([, , completed, number, stage, approval]) =>
    [completed, { number: Number(number), stage, approval }])), PENDING_PAGE_STEPS);
  assert.match(section, /新しく答え待ちを記録するときは、ローカルと公開のどちらも次の組に従う/);
});

test('commit を作る乗り換え操作は略記でも再試行でも attribution を渡す', () => {
  assert.match(flow, /`A begin`、`A update`、`A finish`[^\n]+必ず `--co-author "<attribution の値>"`[^\n]+再開と再試行/);
});

test('要求の形式と写しを確認し、決定を承認する前に非機能の理由を照合する', () => {
  assert.match(step(3), /validateRequirements\.js docs\/requirements\/requirements\.yaml --json/);
  assert.match(step(4), /verifyCopies --phase final --only documents[^\n]+H decisions[\s\S]+ページ 2/);
  assert.match(step(5), /verifyCopies --phase final --only use-cases[\s\S]+H contracts[^\n]+verifyCopies --phase final --only contracts/);
  assert.match(step(7), /verifyCopies --phase final --only contracts[^\n]+手順 4 と同じ決定の検査・レビュー・承認/);
  assert.match(step(4), /reviewStep\.js run[^\n]+ページ 2 の提示や推奨による承認の前にこの項の検査を回し直す/);
  assert.match(step(7), /レビューで契約や ADR の行き先を直したら、承認の前にこの項の契約の検査も回し直す/);
  assert.match(step(7), /手順 7 の回答待ちから再開したら、この再承認の回答処理から続ける/);
});

test('DB の入口の元の版を保存し、正本を置いたら入口からの到達性も照合する', () => {
  assert.match(step(7), /表が 0 件なら DB 契約を置かず、旧版の DB の入口の版を `contracts\/` の YAML・JSON の欄で照合する/);
  const items = contract.split('DB の入口の `schema_version` は')[1].split('\n')[0];
  includesAll(items, [
    'DB の正本がある場合は正本の形式の値を保つ',
    '正本の入口からたどれる YAML・JSON の別の欄 (`/metadata/legacy/schema_version` など) に移し',
    '`destination` にその欄の JSON Pointer を書く',
    'DB の正本が無い場合は、元の値を `contracts/` の YAML・JSON の欄に保存する',
    '最初の表を正本に移すときは `contract-items` で、その行き先を正本の入口からたどれることも確かめる',
    'この値の行き先に ADR や規約の写しは指定できない',
    '分割ファイルの直下にある `schema_version` は、元と同じ欄の値も保つ',
  ]);
});

test('流れは手順 1〜11 を順に持ち、手順 2〜11 の commit を指示する', () => {
  const expected = Array.from({ length: 11 }, (_, i) => i + 1);
  assert.deepEqual([...adopt.matchAll(/^\| (\d+) \|/gm)].map((m) => Number(m[1])), expected);
  assert.deepEqual([...flow.matchAll(/^## (\d+)\./gm)].map((m) => Number(m[1])), expected);
  const steps = flow.split(/^## \d+\. /m).slice(2);
  for (const [index, step] of steps.entries()) assert.match(step, /\*\*commit\*\*/, `手順 ${index + 2}`);
  assert.match(steps[6], /^文書だけの場合は、[^\n]+\*\*commit\*\*/m);
  assert.match(steps[6], /^\d+\. [^\n]+\*\*commit\*\*/m, '準備まで・実装ありの手順 8 の commit が必要');
});

test('3 つの場合は契約の移し方と取り込み後の段が異なる', () => {
  const rows = adopt.split('\n').filter((line) => /^\| (文書だけ|準備まで|実装あり) /.test(line));
  assert.equal(rows.length, 3);
  includesAll(rows[0], ['documents-only', '正本へ 1 件も移さず', '通常の契約のコンパイルは回さない', '手元の main', '基盤の段']);
  includesAll(rows[1], ['prepared', '既存の移行ファイルが作る表', '最初の機能']);
  includesAll(rows[2], ['implemented', '完了済み機能が使う契約', '次の機能']);
  const slug = flow.indexOf('英語名と slug を受け取り');
  const screen = flow.indexOf('確定済みの機能一覧、要求と ADR');
  assert.ok(slug >= 0 && screen >= 0, '機能名の確定と画面の対応づけの両方が必要');
  assert.ok(slug < screen, '機能名の確定を画面の対応づけより先に行う');
  includesAll(flow, ['deliverPr.js mode <repo>', 'R open', 'R wait', 'R merge', 'A integrate']);
});

test('確認ページは範囲、決定、結果の順で必要な確認と戻し方を載せる', () => {
  const [intro, ...sections] = pages.split(/\n\n(?=## ページ )/);
  assert.equal(sections.length, 3);
  assert.match(intro, /^# 確認ページに載せる項目\n\n/);
  includesAll(intro, ['d2-run の確認ページの決まり', '[手順の細目](flow.md)']);
  const expected = [
    ['乗り換えの範囲',
      ['まだ何も変えていません', '復旧用タグ', '作業ブランチ', '取りやめても'],
      ['文書だけ', '準備まで', '実装あり', '判定した根拠'],
      ['写すもの', '消すもの', '残すもの', '足りないもの', 'どちらのリポ'],
      ['行き先案', '根拠', '移す', 'ADR に入れる', '作り直す', '削除する', '課題にする'],
      ['変更してよい既存設定', 'AGENTS.md', 'CLAUDE.md', '独自の指示', '別の仕様リポ'],
      ['正本に移す OpenAPI または AsyncAPI', '道具が足りない', '依存一覧', 'lockfile', '導入理由', '追加予定'],
      ['未確認事項', '点検範囲', 'clean な main', '進行中の機能', '準備途中', 'YAML ライブラリ'],
      ['範囲を承認する', '範囲を直す', '取りやめる', '表示した一覧']],
    ['決定の承認',
      ['最初に、複数の元の規則', '複数の元の決定を 1 つの ADR にまとめた', 'review.merged_decisions', 'count', 'items', '非機能の表に足した項目', 'テストコマンドの写し', '結果出力先'],
      ['受け取りの検査', 'review', 'unchecked', 'unchecked_details', '件数と一覧', '機械で照合した範囲', '人が見る箇所'],
      ['1 対 1 の対応の件数', '全件の対応', '別の表'],
      ['通常の決定の確認', '同じ承認の扱い'],
      ['「決定を承認する」', '「直す箇所を返す」', '「取りやめる」'],
      ['手順 8', '再承認', '原因と検査結果', '承認範囲の外', '決定で期限付きの扱いを決めて進める', '取りやめる'],
      ['[取りやめ](flow.md#取りやめ)', '復旧用タグ', '残るファイル', '処理を再開する条件']],
    ['写しと検査の結果',
      ['最初に、検査が確かめていないもの', '件数と一覧', 'unchecked', 'unchecked_details', 'review', 'skipped', 'counts.record_notes', '担当が補った機能と契約の対応', '文章へ組み直した項目', '削除・再生成する全体横断文書'],
      ['sample_steps.details.unverified', 'sample_steps.details.loaded', 'null', 'note', '目視確認の結果', '一括チェック', '対象外', '項目の名前と理由', 'commands.details.not_run', 'gates.details.contract_elements.on_hold', '警告'],
      ['不安定としたテスト', '前だけ落ちていたテスト', '足したテスト', 'flaky', 'previously_failed', 'added', '件数と一覧', '初回と再実行', 'ambiguous', 'ページ提示の前に止まる'],
      ['変えた設定のファイル', '足したファイル', '残した未追跡のファイル', '保護対象の検査'],
      ['その後に、写した件数', '一致を確かめた件数', '適用した検査と結果', '該当しない検査とその理由'],
      ['消すファイルの一覧', '残すファイル', '登録・転記した課題', 'テストの結果の前後', '文書だけの場合'],
      ['「削除して取り込む」', '「直す箇所を返す」', '「取りやめる」'],
      ['取り込み方式', 'nextAction.js', '結果に従う', '先に片付ける未処理の課題などが無い場合', '文書だけは基盤の段', '準備までは最初の機能', '実装ありは次の機能'],
      ['[取りやめ](flow.md#取りやめ)', '削除後の再検査', '取り込み前']],
  ];
  for (const [index, section] of sections.entries()) {
    const [title, ...items] = expected[index];
    const [heading, body] = section.split('\n\n');
    assert.equal(heading, `## ページ ${index + 1} ${title}`);
    const bullets = body.trimEnd().split('\n');
    assert.equal(bullets.length, items.length, heading);
    for (const [i, bullet] of bullets.entries()) {
      assert.match(bullet, /^- /);
      includesAll(bullet, items[i]);
    }
  }
  assert.match(pages, /\n$/);
});

test('生成物の表は一括チェックの正本と一致し、各手順に作り直す時点がある', () => {
  const ids = [...regeneration.matchAll(/^\| `([^\n]+?)` \|/gm)].map((match) => match[1]);
  assert.deepEqual(ids.filter((id) => /^[a-z-]+$/.test(id)), GENERATORS.map(({ id }) => id));
  for (const step of flow.split(/^## \d+\. /m).slice(1)) {
    assert.match(step, /^この手順で作り直すもの。.+\[入力と時点\]\(regeneration\.md\)/m);
  }
  const step6 = flow.split('## 6.')[1].split('## 7.')[0];
  assert.match(step6, /A update --step 5[\s\S]*genAdrIndex\.js/);
  const step7 = flow.split('## 7.')[1].split('## 8.')[0];
  let after = 0;
  for (const instruction of [
    'compileContracts.js', 'compileRdbSchema.js',
    '正本と機能対応の検査、`H contracts`、`H cross-cutting`', 'A update --step 6 --pending-page null', 'A update --step 6`',
    'genRules.js', 'genArchTests.js', 'genConfig.js', 'genArchitectureDoc.js',
  ]) {
    const offset = step7.indexOf(instruction, after);
    assert.ok(offset >= 0, `手順 7 の順序: ${instruction}`);
    after = offset + instruction.length;
  }
  includesAll(step7, ['delivery` 欄', '.distillery/distillery2.lock.json']);
  assert.match(adopt, /^\| 7 .*ADR への転記後.*確認ページ 2/m);
  includesAll(regeneration, [
    '入力に未 commit の差分があるときだけ', '既に書き出した生成物の差分をすべて名指しでステージ',
    '生成物だけに差分があっても途中の確定を省き', '文書だけでは手順 7 を省く',
  ]);
  assert.match(step6, /\[途中の確定\]\(regeneration\.md\).*A update --step 5/);
  assert.match(step7, /\[途中の確定\]\(regeneration\.md\).*A update --step 6`/);
  assert.match(flow.split('## 9.')[1].split('## 10.')[0], /\[途中の確定\]\(regeneration\.md\).*A update --step 8/);
});

test('派遣の受け取りは今回の差分と書き込み範囲を照合し、進行役がステージする', () => {
  includesAll(dispatch, [
    'S capture --kind dispatch', 'S compare --receipt', '前後の HEAD と index',
    'new_files', '復旧用タグに無い通常ファイル', 'settings_files',
    '範囲に入らないもの', '差し戻す', 'git --literal-pathspecs add -A --', '進行役が',
  ]);
  assert.deepEqual([...dispatch.matchAll(/^\| (決定|要求|契約|画面|基盤|実装の記録) \|/gm)].map((match) => match[1]),
    ['決定', '要求', '契約', '画面', '基盤', '実装の記録']);
  assert.match(dispatch, /同じ成果を差し戻したら最初の派遣前の控えを保ち、最後の受け取りもその控えと照らす/);
  assert.match(dispatch, /受け取りが通って次の担当に進むときにだけ、新しい派遣の控えを取る/);
  assert.match(flow, /S capture --kind accepted --receipt[^\n]+再開時の `S compare --receipt/);
  assert.match(flow, /step_definitions\/\*\*` のうち復旧用タグに無い通常ファイルを作成・修正.*タグにある step 定義は保護対象/);
});

test('派遣の種類ごとに課題下書きの置き場と登録方法を示す', () => {
  const rows = new Map([...dispatch.matchAll(/^\| (決定|要求|契約|画面|基盤|実装の記録) \|[^\n]+/gm)]
    .map(([line, name]) => [name, line]));
  for (const [name, cues] of [
    ['決定', ['手順 4・7', 'handoff.js file-drafts --root']],
    ['要求', ['adoption-issues.json', '手順 6', 'copyIssues --drafts requirements']],
    ['契約', ['行き先の表', '手順 5 の分は手順 6', '手順 7 の分はその受け取り', 'copyIssues --drafts cross-cutting']],
    ['画面', ['手順 5', 'handoff.js file-drafts --root']],
    ['基盤', ['手順 8', 'handoff.js file-drafts --root']],
    ['実装の記録', ['<run>/issues/<ts>_asbuilt_<slug>.md', 'feedbackBatch.js file-issues <run>', '下書きもステージ']],
  ]) includesAll(rows.get(name), ['upstream_issues', ...cues]);
  const step8 = flow.split('## 8.')[1].split('## 9.')[0];
  assert.match(step8, /課題下書きの一覧[^\n]+feedbackBatch\.js file-issues <run>[^\n]+登録先の[^\n]+ステージ[^\n]+課題一覧を作り直す/);
  assert.match(flow, /copyIssues --drafts requirements[^\n]+copyIssues --drafts cross-cutting/);
  assert.match(step(5), /課題にする行 \(`action: "issue"`\) が 1 件でもあれば、新しい下書きだけの場合も手順 6 の登録後に `H cross-cutting` を回す。その行が無ければここで回す/);
  assert.match(step(6), /copyIssues --drafts cross-cutting[\s\S]+H cross-cutting/);
  assert.match(read('d2-adopt/references/adopt-requirements.md'), /進行役は `X copyIssues --drafts requirements`/);
  assert.match(read('d2-adopt/references/adopt-contract.md'), /進行役は `X copyIssues --drafts cross-cutting`/);
});

test('回答待ちの解除前に決定ログをステージし、再開時は検査結果を取り直す', () => {
  assert.match(flow, /差し戻しでは、今回追記した決定ログを `git --literal-pathspecs add -- \.distillery\/decisions\.jsonl`[^\n]+A update --pending-page null[^\n]+ページを閉じた直後から再開した場合も/);
  includesAll(flow, [
    '初回、再開、差し戻し後のどの場合も', '保存先を空にして初回から回し直す',
    'ambiguous.count', '旧版の選択条件を保ったまま', '件数と一覧を人に示して停止',
    '再開して承認の答えを得た場合は、この手順の検査を回し直し',
    '旧版のテストを回す前後に', 'git diff --quiet <tag>', 'before.json` の SHA-256 を控えと照合',
    '範囲の控えを作ったら、`shasum -a 256 <scope>`', '`--scope` を渡す前に同じコマンドでこの値を照合',
    'details.unverified', 'details.loaded', '目視確認](../../d2-run/references/stage-foundation.md#手順)',
  ]);
});

test('基盤を途中で確定し、再開時は未受理の実装記録を続ける', () => {
  const step8 = flow.split('## 8.')[1].split('## 9.')[0];
  assert.match(step8, /基盤の検査[\s\S]+\[途中の確定\]\(regeneration\.md\).*A update --step 7[\s\S]+まだ受理していない完了済み機能/);
  assert.match(step8, /ツリーが HEAD にあるか確かめる.*差分が実装記録.*基盤検査を省き.*基盤の成果に未 commit の差分.*検査と目視確認を回し直し/);
  assert.match(step8, /S capture --kind accepted.*S compare.*一致する機能は再派遣を省く/);
});

test('保護対象の変更が必要なら停止し、開始後の戻し方は abort に従う', () => {
  includesAll(adopt, ['確認ページ 1 の承認まではプロジェクトを読むだけ', '本番コード・既存のテスト・既存の step 定義・移行ファイルを変える必要が出た場合は先へ進まず', 'adoptionState.js abort', '進行の記録を手で書かない']);
  const abort = flow.split('## 取りやめ\n')[1];
  includesAll(abort, ['開始前は何もしない', 'A abort', 'core.hooksPath', '| 未 commit の変更', '| リモートに同名ブランチがある |', '| リモートに同名ブランチが無く、PR の控えだけがある |', '| 別の worktree']);
  includesAll(flow, ['取りやめの答えは作業ブランチへ記録せず', '次の決まりに従って確認ページを示し、人にもう一度答えてもらう']);
});

test('起動時に YAML が不足した場合は導入と再判定に進み、ほかの失敗では止まる', () => {
  includesAll(run, ['adoptionState.js detect', '`normal` は手順 0', '`adopt` は', '`resume` は',
    '`stop` は起動の判定表に従う', '取りやめの途中は `abort`']);
  const section = startup.split('## 手順 0')[0];
  assert.deepEqual(
    [...section.matchAll(/^\| `(normal|adopt|resume|stop)`.*?\| (.+) \|$/gm)].map((m) => m[1]),
    ['normal', 'adopt', 'resume', 'stop'],
  );
  includesAll(section, ['手順 0 を行う', '手順 1 から始める', '`next` が示す続き', 'adoptionState.js abort --repo .', '`errors` の理由']);
  assert.match(section, /\| `stop`[^\n]+旧版の YAML ライブラリが見つからない場合は \[乗り換えの手順 1\]\(\.\.\/\.\.\/d2-adopt\/references\/flow\.md#1-点検と範囲の確認\) の導入と再判定を行う/);
  assert.match(step(1), /YAML ライブラリが見つからない場合は[^\n]+npm install --prefix <workspace> --no-save yaml[^\n]+起動の判定を同じ引数でやり直し、`adopt` なら点検をやり直す/);
});

test('再開表は next ごとに操作と再開条件を示す', () => {
  const resume = adopt.split('## 再開\n')[1].split('\n## ')[0];
  const rows = [...resume.matchAll(/^\| (手順番号|`[a-z-]+`) \| ([^\n]*) \|$/gm)].slice(1);
  const expectations = [
    ['手順番号', 'その手順から', '書き込み範囲と状態を照合', '受け取りまでやり直す'],
    ['`switch-branch`', '開始した worktree', '変更のない main', '手順 2 と同じ `begin`', '返った続き'],
    ['`await-page`', '控えたページの答え', '`state.step + 1` の回答処理', 'URL とローカルパスのうち使えるものを示して止まる'],
    ['`reopen-page`', 'URL もファイルも無く', '同じ手順の検査済み成果', '記録済みの答えを引き継いで答え待ちを書き直す'],
    ['`finish`', '手順 10 の検査の件数', '手順 11 の完了記録'],
    ['`retry-update`', '`retry.step`', '`retry.pending_page`', '同じ値で `update`', '中断時の引数', 'ステージ済みの成果', '照合できない場合は止まって報告'],
    ['`retry-finish`', '`retry.counts`', '同じ値で `finish`', '手順 10 の検査の控え', '中断時の引数', '進行記録以外の差分', '件数を確定できなければ止まって報告'],
    ['`integrate`', '完了記録がある', '手順 11 の取り込み'],
    ['`cleanup`', 'リモートで取り込み済み', '手順 11 の片付け'],
    ['`abort`', '取りやめを開始した worktree', '`abort` をもう一度呼ぶ'],
  ];
  assert.deepEqual(rows.map((row) => row[1]), expectations.map(([next]) => next));
  for (const [i, [, ...cues]] of expectations.entries()) includesAll(rows[i][2], cues);
});

test('手順・分岐・再開の説明は各節の行を保つ', () => {
  // 文言を直す場合は上の意味の検査も確認する。行の追加・統合・削除は節ごとの件数に反映する。
  const lines = (text) => text.split(/(?=^## )/m).map((section) => {
    const [title, ...rest] = section.trimStart().split('\n');
    return [title, 1 + rest.filter((line) => line.trim()).length];
  });
  assert.deepEqual(lines(flow), [
    ['# 乗り換えの手順', 26],
    ['## 1. 点検と範囲の確認', 6],
    ['## 2. 開始と前提の展開', 10],
    ['## 3. 要求と機能一覧の写し', 6],
    ['## 4. 決定', 18],
    ['## 5. 予定の契約、機能の名前と画面', 7],
    ['## 6. 課題', 6],
    ['## 7. 正本、実行設定と完了済み機能の証拠', 20],
    ['## 8. 基盤と実装の記録', 15],
    ['## 9. 検査と結果の確認', 16],
    ['## 10. 旧版の削除と再検査', 5],
    ['## 11. 取り込みと通常の流れへの復帰', 7],
    ['## 取りやめ', 11],
  ]);
  assert.deepEqual(lines(adopt), [
    ['---', 8], ['## 流れ', 14], ['## 乗り換えの範囲', 7],
    ['## 再開', 14], ['## 止まる条件と取りやめ', 7], ['## 細目の文書', 7],
  ]);
});

// 受け取りと再開に必要な指示を、実行する節の中で確認する。
const instructions = [
  ["../CHANGELOG.md", "### Fixed (この版の実地確認で見つかった問題)", [
    "### Fixed (この版の実地確認で見つかった問題)",
    "**乗り換えの準備が対象リポを変えないようにした**。",
    "旧版の YAML を読むライブラリは、スクリプトが返すリポの外の置き場に入れ、スクリプトがそこから自動で読む。",
    "最初の確認ページと範囲の控えも同じ置き場に保存する。",
    "**公開しない確認ページでも答え待ちから再開する**。",
    "答え待ちの記録は、URL またはローカルの絶対パスのどちらかで受け付ける。",
    "**乗り換えの commit に共同作成者の行を付ける**。",
    "進行役が `--co-author` で値を渡した開始・手順ごと・完了の commit が対象。",
    "**旧版の文書との一致を、人が決定を承認する前に確かめる**。",
    "非機能の理由の書き換えは、決定の受け取りの時点で差し戻す。",
    "**課題の下書きの登録と、派遣の前後の照合をスクリプトにした**。",
    "進行役が自作の道具で補う必要をなくした。",
    "**文書だけの乗り換えの後の基盤で、DB の契約の照合が必ず落ちる問題を直した**。",
    "DB の入口の版は正本の形式の値のままにし、元の値は担当が書いた行き先の欄で照合する。",
  ]],
  ["d2-adopt/references/adopt-contract.md", "## 全体横断文書", [
    "新規の課題は同じ行に `draft: {target_step, title, body, from_uc}` を付ける。",
    "戻し先は `requirements` または `contract`、機能を特定できなければ `from_uc` は省く。",
    "登録した課題の `evidence` に元の `path` が入る。",
  ]],
  ["d2-adopt/references/dispatch.md", "# 派遣の成果の受け取り", [
    "引き継ぎとレポートも実際のパスを `--path` に渡す。",
    "控えには `.distillery/logs/adoption/` 配下で今回の派遣に専用の JSON パスを使う。",
    "前から差分があるファイルをさらに変えた場合も `changed` に返す。",
    "範囲外の変更や通常ファイル以外の変更があれば差し戻す。",
    "今回の無視対象外の未追跡ファイルは `untracked` に返る。",
  ]],
  ["d2-adopt/references/flow.md", "# 乗り換えの手順", [
    "受け取り時は `node <skills>/d2-common/scripts/handoff.js validate <引き継ぎ>` を通す。",
    "今回の変更を派遣ごとの書き込み範囲と照合する。",
    "`--path` は実在する通常ファイルに限る。",
    "成果が本当に 0 件と確かめた場合だけ、`--path` に代えて `--empty` を使う。",
  ]],
  ["d2-adopt/references/flow.md", "## 1. 点検と範囲の確認", [
    "点検がほかの理由で失敗したら `errors`、`old_shape`、`dirty` の該当項目を示して停止する。",
  ]],
  ["d2-adopt/references/flow.md", "## 2. 開始と前提の展開", [
    "開始前の新しい承認で以前の控えが残っている場合は、別名に移してから新しい控えを書き出す。",
    "開始済みの再開では承認時の控えを使う。",
  ]],
  ["d2-adopt/references/flow.md", "### ページ 2・3 の回答待ち", [
    "ページを開いた出力の `opened.asks` と `opened.log_lines`",
    "`--path` はページの検査に使った入力ファイルごとに渡す。",
    "`A update` は通常の控えにある開いたページと同じ実在ファイルを受け付ける。",
    "ページ 3 なら `number` は 3。",
  ]],
  ["d2-adopt/references/flow.md", "## 5. 予定の契約、機能の名前と画面", [
    "正本に移す処理は次回の基盤へ渡す。",
  ]],
  ["d2-adopt/references/flow.md", "## 6. 課題", [
    "衝突した登録先は別のパスに割り当てられ、対応する一覧も更新される。",
    "確定前に `S capture --kind accepted --receipt <手順 6 の控え> --path <検査した入力のパス> ...` で控える。",
    "`--path` には上記の課題下書きの一覧、課題ファイル、行き先の表のパスを個別に渡す。",
    "再開時に `S compare` で入力が一致すれば、派遣と写しを省き、この項の検査から続ける。",
  ]],
  ["d2-adopt/references/flow.md", "## 7. 正本、実行設定と完了済み機能の証拠", [
    "`to` が `docs/adr/` 配下を指す行があれば",
    "契約の検査は ADR への転記が無い場合もこの時点で行う。",
    "一致すれば、契約担当と決定の担当の再派遣を省き、正本と対応の検査を回し直す。",
    "受け取り済みの入力は `S capture --kind accepted --receipt <契約の控え> --path <契約の入力のパス> ...` で控える。",
    "`--path` には上記の正本と各表、依存一覧と lockfile、登録した課題のうち今回の入力になったパスを個別に渡す。",
    "再承認が無い場合も、再開時に `S compare` で入力が一致すれば再派遣を省き、先の契約の検査から続ける。",
  ]],
  ["d2-adopt/references/flow.md", "## 8. 基盤と実装の記録", [
    "`--path` には受理した実装の記録、エビデンス、引き継ぎ、該当する課題下書きと登録記録・課題ファイルのパスを個別に渡す。",
    "基盤のツリー、検査結果、下書きと登録先の対応も管理外に保存する。",
  ]],
  ["d2-adopt/references/flow.md", "## 9. 検査と結果の確認", [
    "確定した入力は `S capture --kind accepted --receipt <生成の控え> --path <確定した生成器の入力のパス> ...` で控え",
    "`--path` は [作り直す生成物](regeneration.md) の表で今回使う入力ファイルごとに渡す。",
    "差し戻しの途中から再開したら `S compare` で入力を照合する。",
  ]],
  ["d2-adopt/references/scripts.md", "# スクリプトの入出力", [
    "見つからなければ同じ順で `js-yaml` を探す。",
    "どちらも見つからなければ作業用の置き場の `node_modules/yaml` を探す。",
    "解決した実体が探索先の `node_modules` 内にある場合だけ読み込む。",
    "すべて見つからない場合は理由と導入コマンドを表示して停止する。",
    "省略時は旧版の実装設定の `specs_root` を使い、その設定も無ければリポ内の `docs` を見る。",
    "引数または `specs_root` で指定した置き場から要求を読めないときは、リポ内の `docs` に切り替えずに停止する。",
    "`copyIssues.js`",
    "下書きの登録は `--drafts requirements\\|cross-cutting`",
    "`files`、`count`。",
    "下書き登録では登録先の一覧 `registered` も返し",
  ]],
  ["d2-adopt/references/scripts.md", "## 起動と進行の記録", [
    "値を渡すと作成する commit に `Co-Authored-By` を付ける。",
    "`workspace`",
    "絶対パスを `directory` に返す。",
    "同じ worktree では再開時も同じ場所を使う",
    "答え待ちはページ番号 `number` (2 または 3) と",
    "両方を指定できる。",
    "`decisionLog.js page-open` の控えにある開いたページと同じ実在の通常ファイルを渡す。",
    "答えを処理したら `null`",
    "| `await-page` | `state.pending_page` の `file` または `url` が指す確認ページの答えを読む |",
  ]],
  ["d2-adopt/references/scripts.md", "## 派遣と検査済み成果の控え", [
    "## 派遣と検査済み成果の控え",
    "`dispatchState.js <操作> --repo <repo> --ref <復旧用タグ> --receipt <リポ相対の JSON>` で呼ぶ。",
    "控えは Git の管理外の `.distillery/logs/adoption/` に置く。",
    "| 操作 | 引数 | 主な出力 |",
    "`capture`",
    "`--kind dispatch` と",
    "検査後は `--kind accepted` と成果ごとの `--path` を渡す。",
    "成果が本当に 0 件の場合は `--path` の代わりに `--empty` を渡す",
    "`receipt`、`kind`、`head`、記録した `paths`。",
    "同じパスの異なる控えは上書きできない",
    "`compare`",
    "共通の引数のみ",
    "`kind`、`changed`、`errors`。",
    "派遣の控えとの比較は変更のうち `untracked` と `new_files` も返す。",
    "範囲外の変更、index や HEAD の変更、検査済み成果の不一致があれば `ok: false` と終了コード 1",
  ]],
  ["d2-requirements/references/use-cases.md", "### 再生成で引き継がれるもの", [
    "既存の use-cases.yaml があれば",
    "既存の行に名前の組が無い場合だけ、uc_id の一致で引き継ぐ。",
  ]],
];

test('乗り換えの修正に必要な手順が、実行する節にすべてある', () => {
  for (const [file, heading, required] of instructions) {
    const sections = read(file).split(/(?=^#+ )/m);
    const section = sections.find(body => body.split('\n')[0] === heading);
    assert.ok(section, `節が必要: ${file} ${heading}`);
    includesAll(section, required);
  }
});
