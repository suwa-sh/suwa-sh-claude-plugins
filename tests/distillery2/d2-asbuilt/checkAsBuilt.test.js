'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-asbuilt/scripts');
const { check, visibleLength } = require(path.join(SCRIPTS, 'checkAsBuilt'));

const wrap = (name, body) => `<!-- 要約:begin ${name} -->\n${body}\n<!-- 要約:end -->`;
const table = (rows) => ['| 項目 | 内容 | 根拠 |', '|---|---|---|', ...rows].join('\n');

test('visibleLength は拡張子の無いファイルのコード位置 (bin/foo:12) も数えない。行番号の無いパスと、フォルダの無い名前は数える', () => {
  assert.equal(visibleLength('入口で引数を読む (facade/bin/relay-gate:12)'), 8);
  assert.equal(visibleLength('bin/foo:12, :30'), 0);
  assert.equal(visibleLength('facade/src/usecase/check.sh:7 と ops/bin/ops-status:3'), 1);
  assert.equal(visibleLength('bin/foo'), 7); // 行番号が無ければ表示文
  assert.equal(visibleLength('foo:12'), 6); // フォルダも拡張子も無い名前は、文と見分けられないので数える
  const md = wrap('概要', table(['| 誰が | 運用者 (' + 'facade/bin/relay-gate:12' + ')' + 'あ'.repeat(36) + ' | x |']));
  assert.deepEqual(check(md).violations, []);
});

test('visibleLength はコード位置・URL・強調記号を数えず、code の中身と句読点は数える', () => {
  assert.equal(visibleLength('貸出を記録する (apps/backend-api/src/usecase/loan/register-loan.ts:48)'), 7);
  assert.equal(visibleLength('x.ts:1, :5, :9 と https://example.com/x'), 1);
  assert.equal(visibleLength('`' + 'あ'.repeat(10) + '`'), 10); // code の中身は表示される
  assert.equal(visibleLength('あ、'.repeat(5)), 10); // 句読点も表示される
  assert.equal(visibleLength('**太字**'), 2);
  assert.equal(visibleLength('a \\| b'), 3); // エスケープした縦棒は 1 字
});

test('表で短く書かれた要約は違反なし', () => {
  const md = wrap('概要', table(['| 誰が | 司書 | apps/frontend-staff/src/x.ts:9 |', '| 完了 | 返却期限が画面に出る<br>' + 'い'.repeat(40) + ' | apps/x.ts:1 |']));
  const r = check(md);
  assert.equal(r.blocks, 1);
  assert.deepEqual(r.violations, []);
});

test('見逃さない: code 入り・読点入りの長いセル、区切り行だけの表 + 自由文', () => {
  const codeLong = wrap('概要', table(['| 内容 | `' + 'あ'.repeat(41) + '` | x.ts:1 |']));
  assert.ok(check(codeLong).violations.some((v) => v.rule.startsWith('R3')), 'code 入り 41 字');
  const punctLong = wrap('概要', table(['| 内容 | ' + 'あ、'.repeat(21) + ' | x.ts:1 |']));
  assert.ok(check(punctLong).violations.some((v) => v.rule.startsWith('R3')), '読点入り 42 字');
  const skeleton = wrap('概要', '| 項目 | 内容 | 根拠 |\n|---|---|---|\n自由文です。');
  const rules = check(skeleton).violations.map((v) => v.rule.slice(0, 2));
  assert.ok(rules.includes('R2'), '区切り行だけでは表と認めない');
  assert.ok(rules.includes('R4'), '表の外の文');
});

test('誤検知しない: 根拠列は数えない、エスケープした縦棒は 1 字、39 字 + \\| は 40 字', () => {
  const md = wrap('概要', table(['| 内容 | ' + 'あ'.repeat(39) + '\\| | ' + 'う'.repeat(100) + ' x.ts:1 |']));
  assert.deepEqual(check(md).violations, []);
});

test('見逃さない: 長い見出しセル、根拠列の無い表の最後の列、空行の後のパイプ行、行番号の無いパス', () => {
  const longHeader = wrap('概要', '| 項目 | ' + 'あ'.repeat(41) + ' | 根拠 |\n|---|---|---|\n| a | b | x.ts:1 |');
  assert.ok(check(longHeader).violations.some((v) => v.rule.startsWith('R3')), '見出し行');
  const noEvidence = wrap('概要', '| 項目 | 内容 |\n|---|---|\n| a | ' + 'あ'.repeat(41) + ' |');
  assert.ok(check(noEvidence).violations.some((v) => v.rule.startsWith('R3')), '根拠列が無ければ最後の列も数える');
  const afterBlank = wrap('概要', table(['| a | b | x.ts:1 |']) + '\n\n| これは表の外の文です |');
  assert.ok(check(afterBlank).violations.some((v) => v.rule.startsWith('R4')), '空行の後のパイプ行');
  assert.equal(visibleLength('apps/backend-api/src/repository/loan/pg-loan-registration-repository.ts'), 71, '行番号の無いパスは表示文');
  assert.equal(visibleLength('*' + 'あ'.repeat(40) + '*'), 40, '単一の * は強調記号');
  // 根拠セルを省いた行は、内容セルが最後の列になっても数える
  const omitted = wrap('概要', '| 項目 | 内容 | 根拠 |\n|---|---|---|\n| 誰が | ' + 'あ'.repeat(41) + ' |');
  assert.ok(check(omitted).violations.some((v) => v.rule.startsWith('R3')), '根拠セルを省いた行');
  // 「根拠なし」のような別名は根拠列と認めない
  const alias = wrap('概要', '| 項目 | 内容 | 根拠なし |\n|---|---|---|\n| 誰が | 短い | ' + 'あ'.repeat(41) + ' |');
  assert.ok(check(alias).violations.some((v) => v.rule.startsWith('R3')), '根拠の別名');
  // 根拠列が途中にあっても、その列だけ除外する
  const middle = wrap('概要', '| 項目 | 根拠 | 内容 |\n|---|---|---|\n| 誰が | ' + 'い'.repeat(100) + ' x.ts:1 | 短い |');
  assert.deepEqual(check(middle).violations, []);
});

test('自由文だけ・見出し・空を検出し、行番号はファイル内の行', () => {
  const md = [wrap('概要', 'あ'.repeat(10) + '。'), wrap('整合性', table(['| 原子性 | 短い | x.ts:1 |']) + '\n## 見出し'), wrap('課題', '')].join('\n');
  const r = check(md);
  const rules = r.violations.map((v) => `${v.block}:${v.rule.slice(0, 2)}`);
  assert.ok(rules.includes('概要:R4') && rules.includes('概要:R2'));
  assert.ok(rules.includes('整合性:R5'));
  assert.ok(rules.includes('課題:R1'));
  assert.ok(r.violations.every((v) => v.line >= 1));
});

test('旧形式の名前無しブロック (文章) も検査して違反にする', () => {
  const md = '<!-- 要約:begin -->\n' + 'う'.repeat(20) + '。\n<!-- 要約:end -->';
  const r = check(md);
  assert.equal(r.blocks, 1);
  assert.ok(r.violations.some((v) => v.rule.startsWith('R4')) && r.violations.some((v) => v.rule.startsWith('R2')));
});

test('0.1.36 S2: issueRows は要約ブロック「課題」の表のデータ行を数え (見出しと区切りを除く)、CLI の ok に出す。ブロックが無ければ null', () => {
  const { issueRows } = require(path.join(SCRIPTS, 'checkAsBuilt'));
  const issues = ['| 課題 | 背景 | 今の実装 | 対処 | 根拠 |', '|---|---|---|---|---|', '| 同時要求で 500 | 行ロックしない | 500 を返す | 直列にするか決める | a.ts:1 |', '| 文言の食い違い | 契約と違う | 登録されていません | 揃える | b.ts:2 |'].join('\n');
  const md = fullIndex({ 課題: issues });
  assert.equal(issueRows(md), 2);
  assert.equal(issueRows(wrap('概要', table(['| 誰が | 職員 | x.ts:1 |']))), null);
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-')), 'index.md');
  fs.writeFileSync(f, md + '\n');
  assert.match(execFileSync(process.execPath, [path.join(SCRIPTS, 'checkAsBuilt.js'), f], { encoding: 'utf8' }), /^ok: 節 8 個、要約ブロック 3 個、違反なし、課題の行 2$/m);
  // 課題が無い UC: 課題の列が なし の 1 行は書式の検査を通り、課題の行は 0 (要約役の報告の 0 件と合う)
  const none = fullIndex({ 課題: ['| 課題 | 背景 | 今の実装 | 対処 | 根拠 |', '|---|---|---|---|---|', '| なし | — | — | — | — |'].join('\n') });
  assert.deepEqual(check(none).violations, []);
  assert.equal(issueRows(none), 0);
  fs.writeFileSync(f, none + '\n');
  assert.match(execFileSync(process.execPath, [path.join(SCRIPTS, 'checkAsBuilt.js'), f], { encoding: 'utf8' }), /^ok: 節 8 個、要約ブロック 3 個、違反なし、課題の行 0$/m);
});

/** 節のそろった index.md (extractAsBuilt.js が書く並び。要約ブロックの中身だけ差し替えられる) */
function fullIndex(blocks = {}) {
  const { HOW_IT_WORKS_HEADING, ATLAS_NOTICE_LINES } = require(path.join(SCRIPTS, '../../d2-common/scripts/lib/atlasNotice'));
  const row = table(['| 誰が | 職員 | x.ts:1 |']);
  return [
    '# 業務 / 機能', wrap('概要', blocks['概要'] || row),
    '## 結果 (抽出)', '| 項目 | 結果 |', '## 入口 (抽出)', '| 種類 | 名前 |',
    `## ${HOW_IT_WORKS_HEADING}`, ...ATLAS_NOTICE_LINES,
    '## 何を守るか (要約)', wrap('整合性', blocks['整合性'] || row),
    '## 決めたこと (転記)', '## 課題 (抽出 + 要約)', wrap('課題', blocks['課題'] || row),
    '## 証跡 (抽出)', '## 付録 (抽出)',
  ].join('\n\n');
}

test('節がそろっていること (実装の記録の段の完了条件): 節か要約ブロックが欠ける・「どう動くか」に案内が無い・図がある、を CLI が exit 1 で止める', () => {
  const { checkSections, SECTIONS } = require(path.join(SCRIPTS, 'checkAsBuilt'));
  const { ATLAS_NOTICE_LINES } = require(path.join(SCRIPTS, '../../d2-common/scripts/lib/atlasNotice'));
  const ok = fullIndex();
  assert.deepEqual(checkSections(ok), []);
  assert.equal(SECTIONS.length, 8);
  // 節が欠ける
  assert.deepEqual(checkSections(ok.replace('## 証跡 (抽出)', '## 証拠')).map((v) => `${v.rule}: ${v.text}`), ['S1 節が無い: ## 証跡 (抽出)']);
  // 要約ブロックが欠ける
  assert.deepEqual(checkSections(ok.replace('<!-- 要約:begin 整合性 -->', '<!-- 要約:begin 整合 -->')).map((v) => `${v.rule}: ${v.text}`), ['S1 要約ブロックが無い: 整合性']);
  // 案内の文が無い
  assert.deepEqual(checkSections(ok.replace(ATLAS_NOTICE_LINES[1], '図は下のとおり。')).map((v) => v.rule), ['S2 案内の文が無い']);
  // 「どう動くか」に図を足した (前の版の節を手で戻した)
  const withDiagram = ok.replace(ATLAS_NOTICE_LINES[1], `${ATLAS_NOTICE_LINES[1]}\n\n\`\`\`mermaid\nsequenceDiagram\n\`\`\``);
  assert.deepEqual(checkSections(withDiagram).map((v) => v.rule), ['S2 「どう動くか」に図を載せない']);
  // ほかの節の図 (依存の図など) は見ない
  assert.deepEqual(checkSections(ok.replace('## 付録 (抽出)', '## 付録 (抽出)\n\n```mermaid\ngraph LR\n```')), []);
  const fs = require('node:fs');
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-check-')), 'index.md');
  fs.writeFileSync(f, withDiagram + '\n');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'checkAsBuilt.js'), f], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /S2 「どう動くか」に図を載せない/);
  assert.match(r.stdout, /節の違反 1 件。抽出 \(extractAsBuilt\.js\) を回し直す/);
});
