'use strict';
// 0.6.0 の実地確認 B とレビューで変えた手順のうち、他の文言テストだけでは削除を検出できない決まりを固定する。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const procedures = {
  'd2-adopt/SKILL.md': [
    '`state.step` が 7 のページ 2 は手順 8 から戻った再承認の回答を処理する',
  ],
  'd2-adopt/references/adopt-decide.md': [
    '受入のシナリオが一部でも先にある場合は `testing.scenarios.acceptance_first: true` と受入の置き場を書く',
    '後の機能のシナリオの段が既存の本文を保ちながら不足分を足す',
  ],
  'd2-adopt/references/flow.md': [
    '派遣の書き込み範囲と保護の検査を通した成果を名指しでステージして、`state.step: 7` の組で答え待ちを控える',
    '決定の検査・レビューを通し、答え待ちを保持したまま `A update --step 7` で生成の入力を確定する',
    '確定済みの入力を照合して手順 7 の生成から続ける',
    '実行設定は一時ファイルに書き切ってから置き換えるため、生成を同じ引数で再実行できる',
    '答え待ちを解除済みなら生成を確定した commit を比較元に使う',
    '取りやめる答えは「ページ 2・3 の回答待ち」の取りやめに従う',
    '受入のシナリオが無い受入基準の件数と、後の機能のシナリオの段で不足分を足すことを載せる',
  ],
  'd2-adopt/references/scripts.md': [
    '設定の受入の置き場に対応するタグが無い受入基準の数を `counts.acceptance_without_scenarios` に返す',
    '`git status --porcelain --untracked-files=normal` が示す未追跡のパスを、フォルダをまとめた形で `left_untracked` に返す',
    '再度始めるには、人が片付ける',
    '元の `screens` と `files`',
    '新旧とも画面一覧と Storybook の成果が無い場合は `ok: true`、`counts: {screens: 0, files: 0, applicable: false}`',
  ],
  'd2-common/references/config-schema.md': [
    '既存のシナリオ (`@acceptance:<ID>` のタグで探す) を本文を変えずに使い、不足分だけ `acceptance` の置き場に足す',
    '`contracts` に載る契約の提供側 (`contracts[].provider` と CLI 契約のコマンドごとの `tier`) の `contract` だけ',
  ],
  'd2-decide/references/adr-format.md': [
    '`acceptance_first: true` では、機能のシナリオの段が既存の受入のシナリオの本文を保ち、不足分だけ `acceptance` に足す',
  ],
  'd2-decide/references/decision-candidates/testing-stack.md': [
    '`acceptance_first: true` | 受入のシナリオの一部または全部が先にある',
    '既存の本文を保って UC のタグをそろえ、割り当てた受入基準のうち不足分だけ受入の置き場に足す',
  ],
  'd2-implement/references/integrate.md': [
    '受入のシナリオ (引き継いだ分とシナリオの段で足した分) の未実装の step も、設定の `acceptance_steps` のファイルに実装する',
  ],
  'd2-implement/references/precheck.md': [
    '受入基準の割り当てと文面が確定済みなら、足りない受入のシナリオは [シナリオの段](scenario.md#受入のシナリオが先にあるとき-acceptance_first-true) が足す',
    'シナリオの不足だけを上流の課題にしない',
  ],
  'd2-implement/references/scenario.md': [
    '受入のシナリオの一部または全部が受入の置き場に先にあるときの手順',
    '置き場に既にある受入基準の分は既存のシナリオを使う',
    '既存の受入のシナリオの本文 (名前・step・例) はそのまま残す',
    '先に完了条件の `checkScenario.js` で対応漏れ (`missing`) と割り当て外のタグ (`unassigned_tags`) を調べる',
    '置き場に無い受入基準の分だけ、機能のシナリオの担当が設定の `acceptance` の置き場に新しいシナリオを書く',
    'タグの行と既存のタグ規約 (旧版のタグを使う場合はその形も) を既存ファイルに合わせ、`@uc:<slug>`、`@acceptance`、`@acceptance:<受入基準の ID>` を付ける',
    '再検査で `missing` と `unassigned_tags` が空であることを確かめ、新しいシナリオも通常のシナリオのレビューと人の承認に含める',
    '`acceptance_first: true` の受入の書き込みは、上の「受入のシナリオが先にあるとき」の 3 と 6 に従う',
  ],
  'd2-run/references/routing.md': [
    '確認ページのファイルだけを開き直すときは、元の内容の控えを新しいページのパスに引き継ぐ',
    '控えが無いか中身が変わったときは、同じ照合の手順に従って答えを取り直す',
  ],
  'd2-run/references/stage-requirements.md': [
    'scenario: 網羅されていない受入基準のシナリオを足す',
    '受入が先にある構成では [不足分を足す手順](../../d2-implement/references/scenario.md#受入のシナリオが先にあるとき-acceptance_first-true) に従う',
    '`acceptance_changed` なら UC の受入基準をすべて既存のシナリオと照らし合わせる',
    '通常の構成ならこの段で行い、受入が先にある構成なら修正が必要な受入基準とシナリオを報告して判断を求める',
    '網羅の検査は番号で判断するため、照らし合わせた結果を報告に書く',
  ],
  'd2-run/references/stage-uc.md': [
    '派遣前の `git rev-parse HEAD` を作業の記録に控え、再派遣と再開でも同じ比較元を使う',
    '`acceptance_first: true` では、設定の `acceptance` に足した分も網羅に数える',
    '既存の本文やタグが書き換えられた場合や、追加分に今の `@uc:<slug>` が無いか比較元の不足分以外が含まれる場合は受理せず担当に戻す',
    'レビューの修正後にも同じ比較元で受理の検査を回す',
    '置き場と、止まるときの控えは routing.md「確認ページの置き場と、止まった後の再開」',
    '`git --literal-pathspecs add -A -- docs .agents/memory .distillery/runs/<slug> <checkScenario の files の各パス>`',
    '受入のシナリオの置き場は実行設定から引く',
    '検査が落ちたら承認を記録せず、差し戻して検査を通してから確認をやり直す',
    '通常の `page-open` で新しいページに差し替え、前のページの答えを引き継がない',
    '契約のレビュー後は、[契約の再生成](#契約の再生成) の条件に従う',
    '中断後は、入力の commit と作業ツリーの入力が同じこと',
    '生成器の出力だけであることを照合し、派遣とレビューを繰り返さず同じ順で生成し直す',
    '生成器は出力を一時ファイルから置き換えるため、中断しても既存の実行設定をそのまま使って再開できる。',
  ],
};

for (const [file, phrases] of Object.entries(procedures)) {
  test('実地確認 B の手順を保持する ' + file, () => {
    const text = fs.readFileSync(path.join(skills, file), 'utf8');
    for (const phrase of phrases) assert.ok(text.includes(phrase), phrase);
  });
}
