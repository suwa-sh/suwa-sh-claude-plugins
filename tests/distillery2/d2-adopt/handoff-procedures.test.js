'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');

test('決定は実装がある場合にコマンドを写し、要求は画面と課題の前に機能名を確定する', () => {
  const read = (skill, file) => fs.readFileSync(path.join(skills, skill, file), 'utf8');
  const decide = read('d2-adopt', 'references/adopt-decide.md');
  assert.match(decide, /準備まで・実装ありでは、旧版の .*impl-config.yaml/);
  assert.match(decide, /準備まで・実装ありでは、旧版のティア別・統合テストのコマンドを ADR に写す/);
  assert.match(decide, /文書だけでは、通常の決定の手順でテスト方針を決める/);
  const requirements = read('d2-adopt', 'references/adopt-requirements.md');
  assert.match(requirements, /1\. 機能の英語名と slug を最初に確定する。文書だけでは生成した全機能/);
  assert.match(requirements, /機能名を確定してから画面の担当に機能一覧を渡す/);
  assert.match(requirements, /2\. 詳細仕様[^\n]*課題の下書き/);
  assert.match(requirements, /3\.[^\n]*`from_uc` は確定した機能 slug/);
  const contract = read('d2-contract', 'SKILL.md');
  assert.match(contract, /### 手順 2 で編集するもの[\s\S]*分割ファイル[\s\S]*contracts\/planned\/transfers.json[\s\S]*最初の DB 表[\s\S]*contracts\/contracts.json[\s\S]*contracts\/db\/rdb-schema.yaml/);
  assert.doesNotMatch(contract, /触るのは分割ファイル.*だけである/);
  const storybook = read('d2-design', 'references/design/design-storybook.md');
  assert.match(storybook, /相対パス\*\*\n  \(`validateScreens.js[^\n]+\n  例:[^\n]+\n- 旧版の画面一覧/);
});

test('基盤の画面はティアなし・移した部品・新規派遣のいずれかを選ぶ', () => {
  const doc = fs.readFileSync(path.join(skills, 'd2-run/references/stage-foundation.md'), 'utf8');
  assert.match(doc, /\| 画面のティアが無い \| `ui=false`。画面担当の派遣と完了報告の待機を省き/);
  assert.match(doc, /\| 画面のティアがあり、検査済みの移した画面がある \| [^\n]*`validateScreens.js` を通る[^\n]*再利用し、`ui=true`。画面担当の派遣と完了報告の待機を省き/);
  assert.match(doc, /\| 画面のティアがあり、検査済みの移した画面が無い \| sub `d2-design`。完了報告が届くまで待ち/);
  assert.match(doc, /実際に派遣した担当の引き継ぎファイルだけを処理する/);
  assert.doesNotMatch(doc, /3 つの派遣.*引き継ぎファイルを処理/);
});

test('受け取りの 3 区分で、予定の照合と正本の検査の時期を区別する', () => {
  const scripts = fs.readFileSync(path.join(skills, 'd2-adopt/references/scripts.md'), 'utf8');
  const adopt = fs.readFileSync(path.join(skills, 'd2-adopt/references/adopt-contract.md'), 'utf8');
  const contract = fs.readFileSync(path.join(skills, 'd2-contract/SKILL.md'), 'utf8');
  assert.match(scripts, /\| 文書だけ \| 回す。[^|\n]* \| 次回の基盤の段/);
  assert.match(scripts, /\| 文書だけ \|[^|\n]*\{file, pointer\}[^|\n]* \|[^|\n]*`contract-items`/);
  assert.match(scripts, /\| 準備まで \| 回す。[^|\n]* \| 正本を作った段/);
  assert.match(scripts, /\| 実装あり \| 回す。[^|\n]* \| 正本を作った段/);
  assert.doesNotMatch(scripts, /先に通常の compile/);
  assert.match(adopt, /\[契約の検査を回す時期\]\(scripts\.md#契約の検査を回す時期\)/);
  assert.match(contract, /契約の担当は、基盤・機能の契約で予定から写した要素を、通常の検査[^\n]+`moved`/);
  assert.match(contract, /文書だけの乗り換え後の基盤では、契約担当が[^\n]+正本の通常の検査の後[^\n]+`contract-items`/);
});

test('新しい DB ドメインの追加は入口を更新し、最初の DB 契約だけをカタログへ足す', () => {
  const contract = fs.readFileSync(path.join(skills, 'd2-contract/SKILL.md'), 'utf8');
  assert.match(contract, /新しい DB ドメイン[^\n]+`contracts\/db\/rdb-schema.yaml` の `domains`/);
  assert.match(contract, /最初の DB 表を移して正本を作るときだけ、`contracts\/contracts.json` に RDB 契約を加え/);
});
