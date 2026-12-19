'use strict';
// 0.5.0: .gitignore の distillery2 の管理ブロックを、骨格の生成器の外で作る (genGitignore.js)。
// 骨格を担当が作る構成でも、実行の記録の置き場を git の管理外にできる (基盤の条件 C6)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation/scripts/genGitignore.js');
const G = require(SCRIPT);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'd2-gitignore-'));
const run = (cwd, args = []) => spawnSync(process.execPath, [SCRIPT, '--cwd', cwd, ...args], { encoding: 'utf8' });
const read = (cwd) => fs.readFileSync(path.join(cwd, '.gitignore'), 'utf8');
const BLOCK = [...G.MANAGED, ''].join('\n');

test('genGitignore: .gitignore が無ければ管理ブロックだけのファイルを作る。実行の記録・qlty の作業フォルダ・一時の worktree を管理外にする', () => {
  const c = tmp();
  assert.equal(run(c, ['--check']).status, 1, '無ければ古い扱い');
  assert.ok(!fs.existsSync(path.join(c, '.gitignore')), '--check は書かない');
  const r = run(c);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(c), BLOCK);
  for (const line of ['.distillery/runs/*/reports/', '.distillery/logs/', '.qlty/logs', '.qlty/plugin_cachedir', '.distillery/worktrees/', 'node_modules']) assert.ok(read(c).split('\n').includes(line), line);
  assert.equal(run(c, ['--check']).status, 0);
  // 2 回目は何も変えない
  run(c);
  assert.equal(read(c), BLOCK);
});

test('genGitignore: 担当が書いた行は変えず、管理ブロックが無ければ末尾に足す。あれば、その範囲だけを最新に置き換える', () => {
  const c = tmp();
  fs.writeFileSync(path.join(c, '.gitignore'), '__pycache__/\n*.pyc');
  run(c);
  assert.equal(read(c), `__pycache__/\n*.pyc\n\n${BLOCK}`);
  // 古い管理ブロック (行が足りない・余計な行がある) は、ブロックの範囲だけ置き換える
  const stale = ['dist/', '', G.MANAGED[0], '.distillery/runs/*/reports/', '.distillery/runs/*/attempt-*/', '', '# 担当が足した行', 'coverage/', ''].join('\n');
  fs.writeFileSync(path.join(c, '.gitignore'), stale);
  assert.equal(run(c, ['--check']).status, 1);
  run(c);
  assert.equal(read(c), ['dist/', '', ...G.MANAGED, '', '# 担当が足した行', 'coverage/', ''].join('\n'));
  assert.equal(run(c, ['--check']).status, 0);
  // 管理ブロックが既に最新なら、同じ内容を返す
  assert.equal(G.replaceManaged(['node_modules/', '*.log', '', ...G.MANAGED, ''].join('\n')), ['node_modules/', '*.log', '', ...G.MANAGED, ''].join('\n'));
  assert.equal(G.replaceManaged('dist/\n'), null, '管理ブロックが無ければ null');
  assert.equal(run(c, ['--nope']).status, 2);
});

test('genGitignore: 管理ブロックは終わりの印で閉じ、印の内側だけを置き換える。印のすぐ下に利用者が足した .distillery/ や .qlty/ の行は消さない (外部レビュー 指摘 9)', () => {
  assert.equal(G.MANAGED[G.MANAGED.length - 1], G.END, '管理ブロックの最後の行が終わりの印');
  assert.ok(!G.END.includes(G.ANCHOR), '終わりの印を、始まりの行と取り違えない');
  const c = tmp();
  run(c);
  // 管理ブロックのすぐ下 (空行を挟まない) に、利用者が除外の規則を足した
  fs.appendFileSync(path.join(c, '.gitignore'), '.distillery/private.env\n.qlty/my-notes\nnode_modules\n');
  assert.equal(run(c, ['--check']).status, 0, '印の外に足した行は、管理ブロックの変更に数えない');
  run(c);
  assert.equal(read(c), [...G.MANAGED, '.distillery/private.env', '.qlty/my-notes', 'node_modules', ''].join('\n'));
  // 管理ブロックの中を変えたら (行を消す・足す)、印の内側だけを最新に戻す。印の外は変えない
  fs.writeFileSync(path.join(c, '.gitignore'), ['dist/', ...G.MANAGED.filter((l) => l !== '.distillery/logs/'), '.distillery/private.env', ''].join('\n'));
  assert.equal(run(c, ['--check']).status, 1);
  run(c);
  assert.equal(read(c), ['dist/', ...G.MANAGED, '.distillery/private.env', ''].join('\n'));
  assert.equal(G.withManaged(read(c)), read(c), '何度回しても同じ');
});

test('genGitignore: 終わりの印が無い古い形の管理ブロックは、distillery2 が書いた行だけを置き換え、利用者が足した行を印の下に残す (外部レビュー 指摘 9)', () => {
  const body = G.MANAGED.slice(0, -1).filter(line => !line.startsWith('# 生成中に強制終了') && !line.startsWith('.d2-write-'));
  // 0.4.0 までの形 (印が無い) のすぐ下に、利用者の行がある
  const old = ['dist/', '', ...body, '.distillery/private.env', '.qlty/my-notes', '', 'coverage/', ''].join('\n');
  assert.equal(G.withManaged(old), ['dist/', '', ...G.MANAGED, '.distillery/private.env', '.qlty/my-notes', '', 'coverage/', ''].join('\n'));
  // 古い版が書いた行 (今は生成しない行) は消す。その間に挟まった利用者の行は残す
  const older = ['# distillery2 実行状態', '.distillery/runs/*/reports/', '.distillery/secrets/', '.distillery/runs/*/traces/', '.distillery/runs/*/attempt-*/', '# 還流の worktree と、worktree に張る node_modules の symlink', '.distillery/worktrees/', 'node_modules', ''].join('\n');
  const next = G.withManaged(older);
  assert.equal(next, [...G.MANAGED, '.distillery/secrets/', ''].join('\n'));
  assert.equal(G.withManaged(next), next, '直した後は、印のある形として読む');
  // CLI でも同じ
  const c = tmp();
  fs.writeFileSync(path.join(c, '.gitignore'), old);
  assert.equal(run(c, ['--check']).status, 1, '印が無い形は古い扱い');
  run(c);
  assert.ok(read(c).split('\n').includes('.distillery/private.env'));
  assert.equal(run(c, ['--check']).status, 0);
});

test('genGitignore: 管理ブロックの始まりは、distillery2 が書く始まりの行と完全に一致する行だけ。文言を含むだけの利用者のコメントを始まりと取り違えない (外部レビュー 2 回目 指摘 4)', () => {
  // 管理ブロックより前に、同じ文言を含む利用者のコメントと、利用者の除外の規則がある
  const text = ['# distillery2 実行状態 の説明: 下のブロックは触らない', 'private.env', '', ...G.MANAGED, 'coverage/', ''].join('\n');
  assert.equal(G.withManaged(text), text, '最新なら何も変えない (private.env を消さない)');
  const stale = text.replace('.distillery/logs/\n', '');
  assert.equal(G.withManaged(stale), text, '古ければ、本物の管理ブロックだけを直す');
  // 文言を含む行しか無い (管理ブロックが無い) なら、末尾に足す
  const none = '# distillery2 実行状態 の説明\nprivate.env\n';
  assert.equal(G.replaceManaged(none), null);
  assert.equal(G.withManaged(none), `${none}\n${BLOCK}`);
  // 前の版が書いた始まりの行は、完全に一致すれば始まりとして読む
  for (const start of G.STARTS) assert.equal(G.withManaged([start, '.distillery/runs/*/reports/', 'keep.me', ''].join('\n')), [...G.MANAGED, 'keep.me', ''].join('\n'), start);
  assert.ok(G.STARTS.has(G.MANAGED[0]));
});
