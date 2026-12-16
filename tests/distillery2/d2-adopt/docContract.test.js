'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const read = (file) => fs.readFileSync(path.join(skills, file), 'utf8');
const adopt = read('d2-adopt/SKILL.md');
const flow = read('d2-adopt/references/flow.md');
const pages = read('d2-adopt/references/pages.md');
const run = read('d2-run/SKILL.md');
const startup = read('d2-run/references/startup.md');

function includesAll(text, values) {
  for (const value of values) assert.ok(text.includes(value), `記載が必要: ${value}`);
}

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
  const sections = pages.split(/^## ページ \d /m).slice(1);
  assert.equal(sections.length, 3);
  includesAll(sections[0], ['まだ何も変えていません', '文書だけ、準備まで、実装あり', '写すもの、消すもの、残すもの、足りないもの', '行き先案', '変更してよい既存設定', '未確認事項', 'YAML ライブラリ']);
  includesAll(sections[1], ['最初に、複数の元の規則', '複数の元の決定を 1 つの ADR にまとめた', 'review.merged_decisions', '非機能の表に足した項目', 'テストコマンドの写し', '全件の対応', '[取りやめ](flow.md#取りやめ)']);
  includesAll(sections[2], ['最初に、検査が確かめていないもの', 'unchecked_details', 'review', '変えた設定のファイル', '足したファイル', '残した未追跡のファイル', 'その後に、写した件数', '消すファイル', '登録・転記した課題', 'テストの結果の前後', 'flaky', 'previously_failed', '[取りやめ](flow.md#取りやめ)']);
  const choices = sections[2].split('\n').find((line) => line.startsWith('- 選択肢は'));
  assert.ok(choices, 'ページ 3 の選択肢が必要');
  includesAll(choices, ['「削除して取り込む」', '「直す箇所を返す」', '「取りやめる」']);
});

test('保護対象の変更が必要なら停止し、開始後の戻し方は abort に従う', () => {
  includesAll(adopt, ['確認ページ 1 の承認まではプロジェクトを読むだけ', '本番コード・既存のテスト・既存の step 定義・移行ファイルを変える必要が出た場合は先へ進まず', 'adoptionState.js abort', '進行の記録を手で書かない']);
  const abort = flow.split('## 取りやめ\n')[1];
  includesAll(abort, ['開始前は何もしない', 'A abort', 'core.hooksPath', '| 未 commit の変更', '| リモートに同名ブランチがある |', '| リモートに同名ブランチが無く、PR の控えだけがある |', '| 別の worktree']);
  includesAll(flow, ['取りやめの答えは作業ブランチへ記録せず', '同じページを示し、人にもう一度答えてもらう']);
});

test('起動の判定は normal・adopt・resume・stop と取りやめを分ける', () => {
  includesAll(run, ['adoptionState.js detect', '`normal` は手順 0', '`adopt` は', '`resume` は', '`stop` は理由', '取りやめの途中は `abort`']);
  const section = startup.split('## 手順 0')[0];
  assert.deepEqual(
    [...section.matchAll(/^\| `(normal|adopt|resume|stop)`.*?\| (.+) \|$/gm)].map((m) => m[1]),
    ['normal', 'adopt', 'resume', 'stop'],
  );
  includesAll(section, ['手順 0 を行う', '手順 1 から始める', '`next` が示す続き', 'adoptionState.js abort --repo .', '`errors` の理由']);
});

test('再開表は検出スクリプトが返す続き方を一行ずつ持つ', () => {
  assert.deepEqual([...adopt.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]), [
    'next', 'switch-branch', 'await-page', 'finish', 'retry-update', 'retry-finish', 'integrate', 'cleanup', 'abort',
  ]);
  assert.match(adopt, /^\| 手順番号 \| その手順から。/m);
});
