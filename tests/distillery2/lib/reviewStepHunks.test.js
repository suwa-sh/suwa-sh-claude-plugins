'use strict';
// 上流の直しのレビュー: 差分に関わらない指摘を、ファイルの単位ではなく、指す行で見分ける (実地確認 T1 の問題 3)。
// 決定の直しでは、人に見せる要約 (docs/adr/_review-summary.md) が毎回書き換わる。「対象が変わったファイルを指すか」で見ると、
// 要約にある元からの仮置きへの指摘が、どれも範囲内になり、新しい事実の問いを毎回生んだ。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/reviewStep.js');
const R = require(SCRIPT);

const numbered = (n, edits = {}) => Array.from({ length: n }, (_, i) => edits[i + 1] || `行 ${i + 1}`).join('\n') + '\n';

/** main: 要約 (40 行)・決定の記録 2 つ・開発ルール。直しの branch: 要約の 30 行目を直して末尾に 2 行足す、決定 0002 の 5 行目を直す、開発ルールの 1 行目 (基準の行) が変わる、決定 0003 を足す (未追跡) */
function repo() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-review-hunks-'));
  const g = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text); };
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  w('docs/adr/_review-summary.md', numbered(40));
  w('docs/adr/0001-tiers.md', numbered(20));
  w('docs/adr/0002-errors.md', numbered(20));
  w('docs/adr/index.md', numbered(10));
  w('docs/rules/common.md', numbered(30));
  w('docs/nfr/nfr-grade.md', numbered(60));
  g('add', '-A');
  g('commit', '-q', '-m', 'base');
  g('switch', '-q', '-c', 'upstream/i1');
  w('docs/adr/_review-summary.md', numbered(40, { 30: '行 30 (直した)' }) + '追記 1\n追記 2\n');
  w('docs/adr/0002-errors.md', numbered(20, { 5: '行 5 (直した)' }));
  w('docs/adr/index.md', numbered(10, { 10: '行 10 (索引に 1 行)' }));
  w('docs/rules/common.md', numbered(30, { 1: '<!-- basis: adr@new -->' }));
  g('add', '-A');
  g('commit', '-q', '-m', 'decide: feedback (adr)');
  w('docs/adr/0003-new.md', numbered(8));
  return cwd;
}
const result = (rows) => ['| # | 観点 | 判定 | 該当指摘 | 一言根拠 |', '|---|------|------|---------|---------|', '| P1 | 縦 | CONCERN | 指摘 1 | x |', '| P2 | 横 | PASS | — | x |', '| P3 | 未決 | PASS | — | x |', '',
  ...rows.flatMap(([n, target, sev = 'medium', rel = 'no']) => [`### 指摘 ${n}`, '- **perspective**: P1', `- **対象**: ${target}`, `- **severity**: ${sev}`, `- **diff_related**: ${rel}`, `- **claim**: 指摘 ${n}`, '- **evidence**: 事実', '- **why_raised**: 理由', '']),
  '(3) below-threshold', 'なし', ''].join('\n');
function summarizeIn(cwd, rows) {
  const file = path.join(cwd, 'round1.md');
  fs.writeFileSync(file, result(rows));
  const r = spawnSync(process.execPath, [SCRIPT, 'summarize', file, '--point', 'decide', '--cwd', cwd, '--diff-base', 'main'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  fs.rmSync(file);
  return JSON.parse(r.stdout.trim());
}

test('変わった行の範囲: 直した行・足した行・未追跡のファイルを、ファイルごとに持つ', () => {
  const cwd = repo();
  const h = R.changedHunks(cwd, 'main');
  assert.deepEqual(h['docs/adr/_review-summary.md'], [[30, 30], [41, 42]]);
  assert.deepEqual(h['docs/adr/0002-errors.md'], [[5, 5]]);
  assert.equal(h['docs/adr/0003-new.md'], 'all', '未追跡のファイルは全体が変わった扱い');
  assert.equal('docs/adr/0001-tiers.md' in h, false);
});

test('行の指定の読み方: 1 行・範囲・複数・リンクの形', () => {
  const f = 'docs/adr/_review-summary.md';
  assert.deepEqual(R.lineRefs(`\`${f}:22\``, f), [[22, 22]]);
  assert.deepEqual(R.lineRefs(`\`${f}:15-21,40-48\``, f), [[15, 21], [40, 48]]);
  assert.deepEqual(R.lineRefs(`\`docs/nfr/nfr-grade.md:38,122,126\`、\`${f}:11-27,52\``, f), [[11, 27], [52, 52]]);
  assert.deepEqual(R.lineRefs(`[${f}](/private/tmp/x/${f}:15)`, f), [[15, 15]]);
  assert.deepEqual(R.lineRefs(`${f}#L7-L9`, f), [[7, 9]]);
  assert.deepEqual(R.lineRefs(`${f} の「確認してほしいこと」`, f), []);
  assert.deepEqual(R.lineRefs('docs/adr/0001-tiers.md:3', f), []);
});

test('要約の、変わっていない行への指摘は後回しにする (要約は毎回書き換わるが、指す行が変わった箇所に入らない)', () => {
  const cwd = repo();
  const out = summarizeIn(cwd, [
    [1, '`docs/nfr/nfr-grade.md:38`、`docs/adr/_review-summary.md:15`'],            // 元からの仮置き: 後回し
    [2, '`docs/adr/_review-summary.md:11-20,22`'],                                   // 後回し
    [3, '[docs/adr/_review-summary.md](/tmp/r/docs/adr/_review-summary.md:15)'],     // リンクの形でも同じ
    [4, '`docs/adr/_review-summary.md:30`'],                                         // 直した行: 範囲内
    [5, '`docs/adr/_review-summary.md:39-41`'],                                      // 足した行に掛かる: 範囲内
    [6, '`docs/adr/_review-summary.md:28`'],                                         // 直した行の前後 3 行: 範囲内
    [7, '`docs/adr/0002-errors.md:15`'],                                             // 変わったファイルの、変わっていない行: 後回し
    [8, '`docs/adr/0002-errors.md:5`'],                                              // 直した行: 範囲内
    [9, '`docs/adr/0003-new.md:4`'],                                                 // 足したファイル: 範囲内
    [10, '`docs/adr/0001-tiers.md:3`'],                                              // 変わっていないファイル: 後回し
  ]);
  assert.deepEqual(out.postponed, ['指摘 1', '指摘 2', '指摘 3', '指摘 7', '指摘 10']);
  assert.equal(out.in_scope, 5);
});

test('行を指さない指摘: 要約と作り直す生成物 (索引・開発ルール) は変わったファイルに数えない。担当が書くファイルは、今までどおり範囲内', () => {
  const cwd = repo();
  assert.ok(R.alwaysRewritten('docs/adr/_review-summary.md') && R.alwaysRewritten('docs/requirements/_review-summary.md') && R.alwaysRewritten('docs/adr/index.md') && R.alwaysRewritten('docs/rules/common.md') && R.alwaysRewritten('docs/README.md'));
  assert.ok(!R.alwaysRewritten('docs/adr/0002-errors.md') && !R.alwaysRewritten('docs/nfr/nfr-grade.md'));
  const out = summarizeIn(cwd, [
    [1, 'docs/adr/_review-summary.md の「確認してほしいこと」'],   // 後回し
    [2, 'docs/adr/index.md'],                                       // 後回し
    [3, 'docs/rules/common.md の取り込みの決まり'],                 // 後回し
    [4, 'docs/adr/0002-errors.md の rules'],                        // 行なしで、担当が書くファイル: 範囲内
    [5, 'docs/adr/_review-summary.md と docs/adr/0002-errors.md'],  // 片方が担当の書くファイル: 範囲内
  ]);
  assert.deepEqual(out.postponed, ['指摘 1', '指摘 2', '指摘 3']);
});

test('重い指摘・レビュアーが関わると書いた指摘は、変わっていない行を指していても後回しにしない', () => {
  const cwd = repo();
  const out = summarizeIn(cwd, [
    [1, '`docs/adr/_review-summary.md:15`', 'high'],
    [2, '`docs/adr/_review-summary.md:15`', 'critical'],
    [3, '`docs/adr/_review-summary.md:15`', 'medium', 'yes'],
    [4, '`docs/adr/_review-summary.md:15`', 'low'],
  ]);
  assert.deepEqual(out.postponed, ['指摘 4']);
  assert.deepEqual(out.high_or_critical, ['指摘 1', '指摘 2']);
});

test('依頼文: 対象をファイルと行で書くように頼む (--diff-base のときだけ)', () => {
  const cwd = repo();
  fs.mkdirSync(path.join(cwd, '.distillery'), { recursive: true });
  const run = (args) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }).stdout.trim());
  const withBase = run(['prompt', '--point', 'decide', '--target', 'docs/adr/', '--cwd', cwd, '--diff-base', 'main']);
  assert.match(fs.readFileSync(path.join(cwd, withBase.prompt), 'utf8'), /指摘の「対象」には、ファイルと行を .*<パス>:<行>.* の形で書いてください/);
  const plain = run(['prompt', '--point', 'decide', '--target', 'docs/adr/', '--cwd', cwd]);
  assert.doesNotMatch(fs.readFileSync(path.join(cwd, plain.prompt), 'utf8'), /<パス>:<行>/);
});

test('関数として呼ぶとき: 行の範囲を渡さなければ、ファイルの単位で見る (今までどおり)', () => {
  const md = result([[1, '`docs/adr/_review-summary.md:15`']]);
  assert.deepEqual(R.summarize(md, { changed: ['docs/adr/_review-summary.md'] }).postponed, []);
  assert.deepEqual(R.summarize(md, { changed: ['docs/adr/_review-summary.md'], hunks: { 'docs/adr/_review-summary.md': [[30, 30]] } }).postponed, ['指摘 1']);
});
