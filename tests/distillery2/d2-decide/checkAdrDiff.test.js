'use strict';
// 1 回の決定の直しの中で、足した決定の記録が同じ直しの中で置き換えられていないこと (置き換えの連なりを作らない)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-decide/scripts/checkAdrDiff.js');
const adr = (id, status, extra = '') => `---\nid: "${id}"\ntitle: t${id}\nstatus: ${status}\n${extra}---\n\n# 本文\n`;

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adrdiff-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
  const write = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  write('docs/adr/0006-machine-checks.md', adr('0006', 'accepted'));
  write('docs/adr/index.md', '# index\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'decide: nfr and adr');
  return { root, git, write, base: git('rev-parse', 'HEAD') };
}
function run(root, ...args) {
  const r = spawnSync(process.execPath, [script, 'docs/adr', '--cwd', root, ...args], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* 出力なし */ }
  return { code: r.status, json, err: r.stderr };
}

test('前からある決定の記録を、直しで足した 1 本が置き換えるのはよい (commit 済みでも、まだ commit していなくても数える)', () => {
  const { root, git, write, base } = repo();
  write('docs/adr/0006-machine-checks.md', adr('0006', 'superseded', 'superseded_by: "0015"\n'));
  write('docs/adr/0015-machine-checks.md', adr('0015', 'accepted', 'supersedes: "0006"\n'));
  const r = run(root, '--base', base);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json, { ok: true, added: ['docs/adr/0015-machine-checks.md'], violations: [] });
  git('add', '-A');
  git('commit', '-q', '-m', 'decide: feedback (adr)');
  assert.deepEqual(run(root, '--base', base).json.added, ['docs/adr/0015-machine-checks.md']);
});

test('直しで足した決定の記録が、同じ直しの中で置き換えられていたら落とす (0006 → 0015 → 0016 の連なり)', () => {
  const { root, git, write, base } = repo();
  write('docs/adr/0006-machine-checks.md', adr('0006', 'superseded', 'superseded_by: "0015"\n'));
  write('docs/adr/0015-machine-checks.md', adr('0015', 'superseded', 'supersedes: "0006"\nsuperseded_by: "0016"\n'));
  git('add', '-A');
  git('commit', '-q', '-m', 'decide: feedback (adr) 1');
  write('docs/adr/0016-machine-checks.md', adr('0016', 'accepted', 'supersedes: "0015"\n'));
  const r = run(root, '--base', base);
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.violations, [{ file: 'docs/adr/0015-machine-checks.md', superseded_by: '0016' }]);
  assert.match(r.err, /同じ決定への変更は、この直しで足した 1 本にまとめる/);
  // まとめ直す: 0016 の中身を 0015 に寄せ、0016 を消す
  write('docs/adr/0015-machine-checks.md', adr('0015', 'accepted', 'supersedes: "0006"\n'));
  fs.rmSync(path.join(root, 'docs/adr/0016-machine-checks.md'));
  assert.equal(run(root, '--base', base).code, 0);
});

test('引数の誤りと、無い commit は exit 2', () => {
  const { root } = repo();
  assert.equal(run(root).code, 2);
  assert.equal(run(root, '--base', 'no-such-ref').code, 2);
  assert.equal(run(root, '--base', 'HEAD; rm -rf x').code, 2);
});

// ---- 0.5.0: 決定の直しが生む基盤の作業は、基盤への課題になっていなければ受理しない ----

test('決定の直しの結果 (--result) に基盤の作業 (foundation_work) があるのに、引き継ぎファイルに対応する基盤への課題が無ければ exit 1。欄が無い結果も受理しない', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adrdiff-result-'));
  const w = (name, obj) => { const f = path.join(root, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const check = (result, handoff) => {
    const r = spawnSync(process.execPath, [script, '--result', w('result.json', result), '--handoff', w('handoff.json', handoff)], { encoding: 'utf8' });
    return { code: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop()) };
  };
  const issue = (id, target_step) => ({ id, target_step, title: 't', detail: 'd', evidence: 'e', recommended_fix: 'f', blocking: true, blocking_reason: '設定が決定と食い違う' });
  const handoff = (issues) => ({ schema_version: 'distillery2.handoff/v1', step: 'decide', asks: [], upstream_issues: issues });
  const applied = (foundation_work) => ({ status: 'applied', targets: ['docs/adr/0015-machine-checks.md'], reason: 'r', ...(foundation_work === undefined ? {} : { foundation_work }) });
  // 実地確認の形: lint の規則と道具の版の固定を決定に書いたが、基盤への課題にしなかった (実行設定の欄には出ないので、実行設定の差の検査も拾わない)
  const missing = check(applied([{ what: 'biome の規則を設定に足す', issue: 'biome-rules' }]), handoff([]));
  assert.equal(missing.code, 1);
  assert.match(missing.json.errors.join('\n'), /biome-rules/);
  assert.equal(check(applied([{ what: 'biome の規則を設定に足す', issue: 'biome-rules' }]), handoff([issue('biome-rules', 'requirements')])).code, 1, '戻し先が基盤でない課題は数えない');
  const ok = check(applied([{ what: 'biome の規則を設定に足す', issue: 'biome-rules' }]), handoff([issue('biome-rules', 'foundation')]));
  assert.equal(ok.code, 0, JSON.stringify(ok.json));
  const noted = { ...issue('biome-rules', 'foundation'), blocking: false, assumption: '今の設定で進む' };
  const wrong = check(applied([{ what: 'biome の規則を設定に足す', issue: 'biome-rules' }]), handoff([noted]));
  assert.equal(wrong.code, 1);
  assert.match(wrong.json.errors.join('\n'), /biome-rules.*blocking: true/);
  assert.equal(check(applied([]), handoff([noted])).code, 0, '必須の作業に含まれない指摘は後回しにできる');
  assert.equal(check(applied([]), handoff([])).code, 0, '基盤の作業が無いと明示した結果は通る');
  const noField = check(applied(undefined), handoff([]));
  assert.equal(noField.code, 1);
  assert.match(noField.json.errors.join('\n'), /foundation_work/);
  assert.equal(check(applied([{ what: '', issue: 'x' }]), handoff([issue('x', 'foundation')])).code, 1, '作業の中身が要る');
  assert.equal(check({ status: 'blocked', reason: 'r', reason_kind: 'scope' }, handoff([])).code, 0, '止まった結果には求めない');
  assert.equal(spawnSync(process.execPath, [script, '--result', path.join(root, 'none.json'), '--handoff', path.join(root, 'handoff.json')], { encoding: 'utf8' }).status, 2);
});
