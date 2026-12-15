'use strict';
// 手順書のコマンドの例に、対話なしの実行 (headless) の許可の検査で止まる書き方を残さない (実地確認 T1 の問題 17)。
// 止まる書き方: シェルの変数を置いて使う (`D=…; node $D …`・`node "$V" …`)、コマンドの置き換え (`$(…)`) で値を渡す。
// 「この書き方をしない」と説明している行 (止まる・使わない・書かない・付けない) と、対象リポの中のファイルの例 (CI の定義・シェルスクリプト) は数えない。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.md') ? [p] : [];
  });
}
/** その書き方を禁じる説明の行 (例として、止まる書き方そのものを載せている) */
const EXPLAINS = /止ま|使わない|書かない|付けない|つながない|再発|拒否|承認待ち|症状|回避|誤りにする|置かない|表示せず/;

function offending() {
  const hits = [];
  for (const file of walk(SKILLS)) {
    const rel = path.relative(SKILLS, file);
    for (const [i, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
      if (EXPLAINS.test(line)) continue;
      // distillery2 のスクリプトと git を、シェルの変数越しに呼ぶ書き方
      const viaVar = /\b(node|git|cp)\s+[^\n`|]*"?\$[A-Za-z_][A-Za-z0-9_]*/.test(line) && /<skills>|\$[A-Z]\b|"\$[A-Z]"/.test(line);
      // 変数を置いてから使う書き方 (`X=<skills>/...` として)
      const assign = /`[A-Z]=<skills>[^`]*`/.test(line);
      if (viaVar || assign) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
    }
  }
  return hits;
}

test('手順書のコマンドの例に、シェルの変数越しにスクリプトを呼ぶ書き方が無い', () => {
  assert.deepEqual(offending(), []);
});

test('検査が、止まる書き方を見つけられる (見落としていない)', () => {
  const lines = ['node "$V" record attempt-1/assumptions.x.yaml --uc a --tier b --attempt 1', '`S=<skills>/d2-contract/scripts` として、対象リポの `contracts/` に対して実行する。'];
  const viaVar = (line) => /\b(node|git|cp)\s+[^\n`|]*"?\$[A-Za-z_][A-Za-z0-9_]*/.test(line) && /<skills>|\$[A-Z]\b|"\$[A-Z]"/.test(line);
  assert.equal(viaVar(lines[0]), true);
  assert.equal(/`[A-Z]=<skills>[^`]*`/.test(lines[1]), true);
});

test('書き方の決まりが、共通の定義と派遣文の両方にある (進行役も担当も読む)', () => {
  const common = fs.readFileSync(path.join(SKILLS, 'd2-common/SKILL.md'), 'utf8');
  assert.match(common, /展開したパスは、コマンドに直書きする。シェルの変数に入れて使わない/);
  assert.match(common, /日時が要るときは、先に `date -u \+%Y%m%dT%H%M%SZ` を単独で回し、出た値を次のコマンドに直書きする/);
  const tpl = fs.readFileSync(path.join(SKILLS, 'd2-run/references/subagent-template.md'), 'utf8');
  assert.match(tpl, /- シェルの変数を使わないでください \(`D=<パス>` と置いて `node \$D\/\.\.\.` と書く、日時を `\$\(date \.\.\.\)` や変数で渡す、など。許可の検査で止まります\)/);
  // 検証器の例は、絶対パスに展開する書き方
  const rec = fs.readFileSync(path.join(SKILLS, 'd2-common/references/assumption-record.md'), 'utf8');
  assert.equal((rec.match(/^node <skills>\/d2-implement\/scripts\/validateAssumptions\.js (record|verdicts|review|evidence) /gm) || []).length, 4);
});
