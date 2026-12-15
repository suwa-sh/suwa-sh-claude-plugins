'use strict';
// 0.2.0: 縦・横レビュー (reviewStep.js)。本物の Codex の代わりに同じ口を持つ代役で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const R = require(path.join(SCRIPTS, 'reviewStep'));
const FAKE = path.join(__dirname, 'fixtures', 'fake-review-runner.js');
fs.chmodSync(FAKE, 0o755);

function run(args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'reviewStep.js'), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: JSON.parse(r.stdout.trim().split('\n').pop()), err: r.stderr };
}

function repo() { return fs.mkdtempSync(path.join(os.tmpdir(), 'd2-review-')); }

test('観点の定義: 7 か所あり、どの場所も 1〜5 観点で P1 から順に番号が付く', () => {
  const p = R.loadPoints();
  assert.deepEqual(Object.keys(p), ['requirements', 'decide', 'foundation', 'scenario', 'contract', 'implementation', 'asbuilt']);
  for (const [k, list] of Object.entries(p)) {
    assert.ok(list.length >= 1 && list.length <= 5, k);
    list.forEach((x, i) => { assert.equal(x.id, `P${i + 1}`, k); assert.ok(x.name && x.look, k); });
  }
});

test('run: 起動 → 待ち → 回収を 1 回で行い、観点の判定・指摘の数・high 以上の指摘を返す。締め切りを runner に渡す', () => {
  const cwd = repo();
  const log = path.join(cwd, 'calls.log');
  const r = run(['run', '--point', 'requirements', '--target', 'docs/requirements/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_LOG: log });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.status, 'reviewed');
  assert.deepEqual(r.out.perspectives, { P1: 'FAIL', P2: 'CONCERN', P3: 'PASS', P4: 'PASS', P5: 'PASS' });
  assert.equal(r.out.findings, 2);
  assert.deepEqual(r.out.high_or_critical, ['指摘 1']);
  assert.equal(r.out.has_fail, true);
  assert.equal(r.out.result, '.distillery/reviews/requirements/1/round1.md');
  assert.equal(r.out.result_path, r.out.result);
  assert.equal(r.out.dir, '.distillery/reviews/requirements/1');
  const prompt = fs.readFileSync(path.join(cwd, '.distillery/reviews/requirements/1/prompt-round1.md'), 'utf8');
  assert.match(prompt, /\| P2 \| UC の抜け \|/);
  assert.match(prompt, /- docs\/requirements\//);
  assert.match(prompt, /ファイルの追記・編集・削除は禁止/);
  assert.doesNotMatch(prompt, /新規作成だけを許可/);
  assert.match(prompt, /【出力形式】で直接出力して終了すること/);
  // 締め切りまでの残り秒数を渡す。全件を並べて回すと起動に 1 秒かかることがあるので 539 も許す
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.deepEqual(calls.map((l) => l.split(' ')[0]), ['start', 'status', 'status', 'result']);
  for (const l of calls) assert.ok(['539', '540'].includes(l.split(' ')[1]), l);
});

test('run: runner が無い・起動できない・時間切れ・回収できないときは未レビュー (exit 4)。時間切れは cancel する', () => {
  const cwd = repo();
  const none = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', path.join(cwd, 'missing.sh')]);
  assert.equal(none.code, 4);
  assert.equal(none.out.status, 'unavailable');
  assert.equal(none.out.result_path, '.distillery/runs/sample-review/reviews/contract/1/round1.md');
  assert.ok(!fs.existsSync(path.join(cwd, none.out.result_path)), '未レビューの置き場と回収済みのファイルを区別する');
  const nostart = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE], { FAKE_MODE: 'nostart' });
  assert.equal(nostart.out.status, 'unavailable');
  assert.match(nostart.out.reason, /companion not installed/);
  const log = path.join(cwd, 'stuck.log');
  const stuck = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01', '--deadline', '0.05'], { FAKE_MODE: 'stuck', FAKE_LOG: log });
  assert.equal(stuck.out.status, 'timed_out');
  assert.match(fs.readFileSync(log, 'utf8'), /^cancel /m);
  const bad = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_MODE: 'badresult', FAKE_LOG: path.join(cwd, 'bad.log') });
  assert.equal(bad.out.status, 'failed');
});

test('run: 止めようとしたジョブが完了済み (cancel が exit 3) なら、結果を回収する (回収しないと workspace のロックが残る)', () => {
  const cwd = repo();
  const log = path.join(cwd, 'calls.log');
  const ok = run(['run', '--point', 'requirements', '--target', 'docs/requirements/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_MODE: 'finishing', FAKE_LOG: log });
  assert.equal(ok.code, 0, ok.err);
  assert.equal(ok.out.status, 'reviewed');
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ')[0]), ['start', 'status', 'cancel', 'result']);
  // 締め切りを過ぎていたら受理しないが、ロックを外すために別名へ回収する
  const log2 = path.join(cwd, 'late.log');
  const late = run(['run', '--point', 'requirements', '--target', 'docs/requirements/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.2', '--deadline', '0.05'], { FAKE_MODE: 'finishing', FAKE_LOG: log2 });
  assert.equal(late.out.status, 'timed_out');
  assert.match(fs.readFileSync(log2, 'utf8'), /^result /m);
  assert.ok(fs.existsSync(path.join(cwd, '.distillery/reviews/requirements', '2', 'round1.late.md')));
  assert.ok(!fs.existsSync(path.join(cwd, '.distillery/reviews/requirements', '2', 'round1.md')));
});

test('run: 締め切り後の回収で runner が形式不一致とした結果も退避する', () => {
  const cwd = repo();
  const late = run(['run', '--point', 'requirements', '--target', 'docs/', '--cwd', cwd,
    '--runner', FAKE, '--poll', '0.2', '--deadline', '0.05'], { FAKE_MODE: 'invalid-late' });
  assert.equal(late.code, 4);
  assert.equal(late.out.status, 'timed_out');
  assert.equal(late.out.lock_may_remain, undefined);
  assert.equal(late.out.result, path.join(late.out.dir, 'round1.failed.md'));
  assert.deepEqual(fs.readdirSync(path.join(cwd, late.out.dir)).sort(), ['prompt-round1.md', 'round1.failed.md']);
});

test('2 ラウンド目は前回の結果を添えた依頼文になり、--previous が無ければ拒む。prompt は依頼文だけを書く', () => {
  const cwd = repo();
  const first = run(['prompt', '--point', 'scenario', '--target', 'features/x.feature', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(first.out.prompt, '.distillery/runs/sample-review/reviews/scenario/1/prompt-round1.md');
  fs.writeFileSync(path.join(cwd, '.distillery/runs/sample-review/reviews/scenario/1/round1.md'), 'x');
  const r = run(['prompt', '--point', 'scenario', '--target', 'features/x.feature', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--round', '2', '--previous', '.distillery/runs/sample-review/reviews/scenario/1/round1.md']);
  assert.equal(r.code, 0, r.err);
  const text = fs.readFileSync(path.join(cwd, '.distillery/runs/sample-review/reviews/scenario', '1', 'prompt-round2.md'), 'utf8');
  assert.equal(r.out.result_path, '.distillery/runs/sample-review/reviews/scenario/1/round2.md');
  assert.ok(text.includes(`結果ファイル \`${path.join(cwd, r.out.result_path)}\` の新規作成だけを許可`));
  assert.ok(text.includes(`Markdown 全文を結果ファイル \`${path.join(cwd, r.out.result_path)}\` に書き出してください。書き出したら、そのパスを報告`));
  assert.doesNotMatch(text, /直接出力して終了/);
  assert.ok(!fs.existsSync(path.join(cwd, r.out.result_path)));
  assert.ok(text.includes(`前回 (1 ラウンド目) の結果は ${first.out.result_path}`));
  const bad = run(['prompt', '--point', 'scenario', '--target', 'x', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--round', '2']);
  assert.equal(bad.code, 2);
  const unknown = run(['prompt', '--point', 'feedback', '--target', 'x', '--cwd', cwd]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.out.error, /場所の定義が無い/);
});

test('run: 回収した結果に観点の判定か指摘の節が無ければ failed (形の崩れた結果を指摘なしとして先へ進めない。差分レビュー)', () => {
  const cwd = repo();
  const r = run(['run', '--point', 'requirements', '--target', 'docs/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_MODE: 'emptyresult', FAKE_LOG: path.join(cwd, 'e.log') });
  assert.equal(r.code, 4);
  assert.equal(r.out.status, 'failed');
  assert.match(r.out.reason, /判定の無い観点: P1, P2, P3, P4/);
});

test('run: 指摘の見出しだけで perspective・severity・claim が欠けた結果は failed (3 ラウンド目)', () => {
  const cwd = repo();
  const fake = path.join(cwd, 'cut-runner.js');
  fs.writeFileSync(fake, fs.readFileSync(FAKE, 'utf8').replace("mode === 'emptyresult' ? 'レビューできませんでした\\n' : RESULT", "RESULT.replace('- **severity**: high\\n', '')"));
  fs.chmodSync(fake, 0o755);
  const r = run(['run', '--point', 'requirements', '--target', 'docs/', '--cwd', cwd, '--runner', fake, '--poll', '0.01'], { FAKE_LOG: path.join(cwd, 'c.log') });
  assert.equal(r.out.status, 'failed', JSON.stringify(r.out));
  assert.match(r.out.reason, /指摘の欄が足りない: 指摘 1/);
});

test('0.3.0: 置き場は <場所>/<n>/。同じ場所の 2 回目のレビュー (同じ起動の 2 回目・別の起動) は新しい <n> に書き、前の結果を上書きしない', () => {
  const cwd = repo();
  const a = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_LOG: path.join(cwd, 'a.log') });
  const b = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_LOG: path.join(cwd, 'b.log') });
  assert.equal(a.out.result, '.distillery/runs/sample-review/reviews/contract/1/round1.md');
  assert.equal(b.out.result, '.distillery/runs/sample-review/reviews/contract/2/round1.md');
  assert.ok(fs.existsSync(path.join(cwd, a.out.result)));
});

test('run と prompt は正規の置き場を使う。誤った --out は何も作らず、正しい引数を示す', () => {
  const cwd = repo();
  const args = ['--point', 'requirements', '--target', 'docs/', '--cwd', cwd, '--runner', path.join(cwd, 'missing')];
  for (const cmd of ['run', 'prompt']) {
    const bad = run([cmd, ...args, '--out', '.distillery/reviews']);
    assert.equal(bad.code, 2);
    assert.match(bad.out.error, /--out \.distillery\/reviews\/requirements を指定/);
    assert.ok(!fs.existsSync(path.join(cwd, '.distillery')));
  }
  const normal = run(['run', ...args]);
  assert.equal(normal.code, 4);
  assert.equal(normal.out.status, 'unavailable');
  assert.equal(normal.out.result_path, '.distillery/reviews/requirements/1/round1.md');
  const fallback = run(['prompt', ...args, '--out', '.distillery/reviews/requirements']);
  assert.equal(fallback.code, 0);
  assert.equal(fallback.out.result_path, '.distillery/reviews/requirements/2/round1.md');
});

test('機能のレビューは正規の --run が必要。置き場のシンボリックリンクをたどらない', () => {
  const cwd = repo();
  const args = ['prompt', '--point', 'scenario', '--target', 'features/x.feature', '--cwd', cwd];
  for (const extra of [[], ['--run', '../outside']]) {
    const bad = run([...args, ...extra]);
    assert.equal(bad.code, 2);
    assert.match(bad.out.error, /--run \.distillery\/runs\/<slug> が要る/);
  }
  assert.ok(!fs.existsSync(path.join(cwd, '.distillery')));
  const outside = repo();
  fs.symlinkSync(outside, path.join(cwd, '.distillery'), 'dir');
  const linked = run([...args, '--run', '.distillery/runs/sample-review']);
  assert.equal(linked.code, 2);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('0.3.0: runner が同じ workspace の別のジョブのロックで起動を断ったら、unavailable にせず待って起動し直す (ティアごとのレビューを順に回せる)', () => {
  const cwd = repo();
  const log = path.join(cwd, 'l.log');
  const r = run(['run', '--point', 'implementation', '--target', 'apps/backend/src/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'], { FAKE_MODE: 'locked', FAKE_LOG: log });
  assert.equal(r.out.status, 'reviewed', JSON.stringify(r.out));
  assert.equal(r.out.waited_for_lock, 1);
  assert.equal(fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('start')).length, 2);
});

test('0.3.0: --known で課題にした指摘を依頼文の「既知 (報告不要)」に載せる', () => {
  const cwd = repo();
  fs.mkdirSync(path.join(cwd, 'docs/feedback'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'docs/feedback/a.md'), '---\ntitle: ログアウトの入口が無い\ntarget_step: contract\n---\n');
  const r = run(['prompt', '--point', 'foundation', '--target', 'contracts/', '--cwd', cwd, '--known', 'docs/feedback/a.md']);
  const text = fs.readFileSync(path.join(cwd, r.out.prompt), 'utf8');
  assert.match(text, /【既知 \(報告不要\)】[\s\S]*- ログアウトの入口が無い \(docs\/feedback\/a\.md\)/);
});

test('0.3.0: 2 ラウンド目の置き場は --previous の置き場 (後から別の 1 ラウンド目が入っても取り違えない)。別の場所の結果は拒む', () => {
  const cwd = repo();
  run(['prompt', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  fs.writeFileSync(path.join(cwd, '.distillery/runs/sample-review/reviews/contract/1/round1.md'), 'r1');
  run(['prompt', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  const r2 = run(['prompt', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--round', '2', '--previous', '.distillery/runs/sample-review/reviews/contract/1/round1.md']);
  assert.equal(r2.out.prompt, '.distillery/runs/sample-review/reviews/contract/1/prompt-round2.md');
  const bad = run(['prompt', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--round', '2', '--previous', '.distillery/runs/sample-review/reviews/scenario/1/round1.md']);
  assert.equal(bad.code, 2);
});

test('0.3.0: --previous は前のラウンドの結果 (round<k-1>.md) だけ。同じラウンドの結果が既にあれば上書きしない。締め切りを過ぎた完了は受理しない', () => {
  const cwd = repo();
  run(['prompt', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  fs.writeFileSync(path.join(cwd, '.distillery/runs/sample-review/reviews/contract/1/round1.md'), 'r1');
  assert.equal(run(['prompt', '--point', 'contract', '--target', 'c', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--round', '2', '--previous', '.distillery/runs/sample-review/reviews/contract/1/prompt-round1.md']).code, 2, '依頼文は前回の結果ではない');
  fs.writeFileSync(path.join(cwd, '.distillery/runs/sample-review/reviews/contract/1/round2.md'), 'r2');
  assert.equal(run(['prompt', '--point', 'contract', '--target', 'c', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--round', '2', '--previous', '.distillery/runs/sample-review/reviews/contract/1/round1.md']).code, 2, '2 ラウンド目の結果を上書きしない');
  const late = run(['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--runner', FAKE, '--poll', '0.05', '--deadline', '0.01'], { FAKE_LOG: path.join(cwd, 'late.log') });
  assert.notEqual(late.out.status, 'reviewed', '締め切りの後の完了は受理しない');
});

test('0.3.0: 置き場の <n> は排他的に取る (既にある <n> のディレクトリを使わない)。--deadline と --poll は正の数', () => {
  const cwd = repo();
  fs.mkdirSync(path.join(cwd, '.distillery/runs/sample-review/reviews/contract', '1'), { recursive: true });
  fs.mkdirSync(path.join(cwd, '.distillery/runs/sample-review/reviews/contract', '2'));
  const r = run(['prompt', '--point', 'contract', '--target', 'c', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(r.out.prompt, '.distillery/runs/sample-review/reviews/contract/3/prompt-round1.md');
  assert.equal(run(['run', '--point', 'contract', '--target', 'c', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--deadline', 'NaN']).code, 2);
  assert.equal(run(['run', '--point', 'contract', '--target', 'c', '--run', '.distillery/runs/sample-review', '--cwd', cwd, '--poll', '0']).code, 2);
});

test('0.3.0: ロックで断られても、残り時間があるうちは再試行する (最低時間で早く諦めない)', () => {
  const cwd = repo();
  const r = run(['run', '--point', 'requirements', '--target', 'c', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01', '--deadline', '30'], { FAKE_MODE: 'locked', FAKE_LOG: path.join(cwd, 'l.log') });
  assert.equal(r.out.status, 'reviewed', JSON.stringify(r.out));
});


test('--targets-file: 対象を一覧のファイルから読む (最初の空行まで)。--prefix でそのティアの分だけにする。対象が無ければ拒む', () => {
  const cwd = repo();
  fs.mkdirSync(path.join(cwd, '.distillery/logs'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.distillery/logs/verify-x-attempt-1.txt'), ['apps/backend-api/src/a.ts', 'apps/frontend/src/b.ts', 'apps/backend-api/src/c.ts', '', '共有の候補:', 'apps/backend-api/src/a.ts — view-rooms'].join('\n') + '\n');
  const r = run(['prompt', '--point', 'implementation', '--targets-file', '.distillery/logs/verify-x-attempt-1.txt', '--prefix', 'apps/backend-api/', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(r.code, 0, r.err);
  const text = fs.readFileSync(path.join(cwd, r.out.prompt), 'utf8');
  assert.match(text, /- apps\/backend-api\/src\/a\.ts\n- apps\/backend-api\/src\/c\.ts\n/);
  assert.doesNotMatch(text, /apps\/frontend\/src\/b\.ts/);
  assert.doesNotMatch(text, /共有の候補/, '空行の後 (共有の候補) は対象にしない');
  const none = run(['prompt', '--point', 'implementation', '--targets-file', '.distillery/logs/verify-x-attempt-1.txt', '--prefix', 'apps/worker/', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(none.code, 2);
  assert.match(none.out.error, /対象が無い/);
  assert.equal(run(['prompt', '--point', 'implementation', '--targets-file', 'missing.txt', '--run', '.distillery/runs/sample-review', '--cwd', cwd]).code, 2);
  assert.equal(run(['prompt', '--point', 'implementation', '--target', 'x', '--prefix', 'apps/', '--run', '.distillery/runs/sample-review', '--cwd', cwd]).code, 2);
});

test('--tier: 画面のティア (実行設定の kind が frontend) のレビューは、共通の画面部品の置き場の下の変更ファイル (機能が足した部品) も対象にする。ほかのティアは、自分のフォルダだけ', () => {
  const cwd = repo();
  fs.mkdirSync(path.join(cwd, '.distillery/logs'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.distillery/config.yaml'), 'tiers:\n  - id: web\n    dir: apps/web\n    kind: frontend\n  - id: api.v2\n    dir: services/api\n    kind: backend\n  - id: ../web\n    dir: apps/web\n');
  fs.writeFileSync(path.join(cwd, '.distillery/logs/verify-x-attempt-1.txt'), ['apps/web/src/Screen.tsx', 'packages/ui/components/DateRange.tsx', 'services/api/handler.go', 'packages/other/x.ts', ''].join('\n'));
  const invalid = run(['prompt', '--point', 'implementation', '--targets-file', '.distillery/logs/verify-x-attempt-1.txt', '--tier', '../web', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(invalid.code, 2);
  assert.match(invalid.out.error, /--tier は実装のレビューのティア ID を指定/);
  assert.ok(!fs.existsSync(path.join(cwd, '.distillery/runs')));
  const web = run(['prompt', '--point', 'implementation', '--targets-file', '.distillery/logs/verify-x-attempt-1.txt', '--tier', 'web', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(web.code, 0, web.err);
  assert.equal(web.out.result_path, '.distillery/runs/sample-review/reviews/implementation-web/1/round1.md');
  const text = fs.readFileSync(path.join(cwd, web.out.prompt), 'utf8');
  assert.match(text, /- apps\/web\/src\/Screen\.tsx\n- packages\/ui\/components\/DateRange\.tsx\n/);
  assert.doesNotMatch(text, /services\/api\/handler\.go|packages\/other/);
  const api = run(['prompt', '--point', 'implementation', '--targets-file', '.distillery/logs/verify-x-attempt-1.txt', '--tier', 'api.v2', '--run', '.distillery/runs/sample-review', '--cwd', cwd]);
  assert.equal(api.out.result_path, '.distillery/runs/sample-review/reviews/implementation-api.v2/1/round1.md');
  const apiText = fs.readFileSync(path.join(cwd, api.out.prompt), 'utf8');
  assert.match(apiText, /- services\/api\/handler\.go\n/);
  assert.doesNotMatch(apiText, /^- packages\/ui/m);
});

// ---- 上流の直しのレビュー: この直しの差分に関わる指摘と、後回しにする指摘を機械で分ける ----
const { execFileSync } = require('node:child_process');
const DIFF_RESULT = (rows) => ['| # | 観点 | 判定 | 該当指摘 | 一言根拠 |', '|---|------|------|---------|---------|',
  '| P1 | 要求との縦の整合 | FAIL | 指摘 1 | x |', '| P2 | ADR どうしの横の整合 | FAIL | 指摘 2, 3 | x |', '| P3 | 決めずに残した点 | CONCERN | 指摘 4, 5 | x |', '',
  ...rows.flatMap(([n, p, target, sev, rel]) => [`### 指摘 ${n}`, `- **perspective**: ${p}`, `- **対象**: ${target}`, `- **severity**: ${sev}`, ...(rel ? [`- **diff_related**: ${rel}`] : []), `- **claim**: 指摘 ${n} の中身`, '- **evidence**: 事実', '- **why_raised**: 理由', '']),
  '(3) below-threshold', 'なし', ''].join('\n');

function diffRepo() {
  const cwd = repo();
  const g = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text); };
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  w('docs/adr/0001-tiers.md', '# ティア\n');
  w('docs/adr/0002-auth.md', '# 認証\n');
  w('docs/nfr/nfr-grade.yaml', 'x: 1\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'base');
  g('switch', '-q', '-c', 'upstream/i1');
  w('docs/adr/0002-auth.md', '# 認証 (直した)\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'decide: feedback (adr)');
  w('docs/adr/0003-new.md', '# 足した決定 (まだ commit していない)\n');
  return { cwd, g, w };
}

test('summarize: 代替レビューは通常レビューと同じ検査を通し、不完全なら exit 4', () => {
  const cwd = repo();
  const prompt = run(['prompt', '--point', 'decide', '--target', 'docs/adr/', '--cwd', cwd]);
  const file = prompt.out.result_path;
  const args = ['summarize', file, '--point', 'decide', '--cwd', cwd];
  const missing = run(args);
  assert.equal(missing.code, 4);
  assert.match(missing.out.reason, /レビューの結果を読めない/);
  const report = DIFF_RESULT([[1, 'P1', 'docs/adr/x.md:1', 'medium', null]]);
  const table = report.split('### 指摘 1')[0];
  for (const [md, reason] of [
    ['', /判定の無い観点: P1, P2, P3/],
    ['レビューできませんでした\n', /判定の無い観点: P1, P2, P3/],
    [report.replace(/^\| P2[^\n]+\n/m, ''), /判定の無い観点: P2/],
    [table + '前回の結果は No findings. でした。', /指摘の節: なし/],
    [report.replace(/^- \*\*evidence\*\*:.*\n/m, ''), /指摘の欄が足りない: 指摘 1/],
    [report.replace('- **perspective**: P1', '- **perspective**:'), /指摘の欄が足りない: 指摘 1/],
    [report.replace('- **severity**: medium', '- **severity**: たぶん medium'), /指摘の欄が足りない: 指摘 1/],
  ]) {
    fs.writeFileSync(path.join(cwd, file), md);
    const bad = run(args);
    assert.equal(bad.code, 4, JSON.stringify(bad.out));
    assert.equal(bad.out.status, 'failed');
    assert.match(bad.out.reason, reason);
  }
  for (const [md, findings] of [[table + '(2) 指摘\nNo findings.\n(3) below-threshold\nなし\n', 0], [report, 1]]) {
    fs.writeFileSync(path.join(cwd, file), md);
    const good = run(args);
    assert.equal(good.code, 0, JSON.stringify(good.out));
    assert.equal(good.out.status, 'reviewed');
    assert.equal(good.out.findings, findings);
    assert.equal(good.out.result, file);
  }
  assert.equal(run(['summarize', file, '--cwd', cwd]).code, 2);
});

test('--diff-base: 依頼文にこの直しで変わったファイル (commit 済み・未 commit・未追跡) と、指摘ごとの diff_related の欄が載る', () => {
  const { cwd } = diffRepo();
  const r = run(['prompt', '--point', 'decide', '--target', 'docs/adr/', '--target', 'docs/nfr/', '--cwd', cwd, '--diff-base', 'main']);
  assert.equal(r.code, 0, JSON.stringify(r.out));
  const text = fs.readFileSync(path.join(cwd, r.out.prompt), 'utf8');
  assert.match(text, /【この直しの差分】/);
  assert.match(text, /- docs\/adr\/0002-auth\.md\n- docs\/adr\/0003-new\.md\n/);
  assert.doesNotMatch(text, /- docs\/adr\/0001-tiers\.md\n/);
  assert.match(text, /- \*\*diff_related\*\*: yes \| no/);
  // --diff-base が無い依頼文 (最初の段・機能の中のレビュー) は今までどおり
  const plain = run(['prompt', '--point', 'decide', '--target', 'docs/adr/', '--cwd', cwd]);
  assert.doesNotMatch(fs.readFileSync(path.join(cwd, plain.out.prompt), 'utf8'), /diff_related|この直しの差分/);
  // 無い commit は引数の誤り
  assert.equal(run(['prompt', '--point', 'decide', '--target', 'docs/adr/', '--cwd', cwd, '--diff-base', 'no-such-rev']).code, 2);
});

test('summarize --diff-base: 後回しにするのは、レビュアーが差分に関わらないと書き、対象が変わったファイルを指さず、重さが high / critical でない指摘だけ', () => {
  const { cwd } = diffRepo();
  const md = DIFF_RESULT([
    [1, 'P1', 'docs/nfr/nfr-grade.yaml:3', 'medium', 'no'],          // 後回し
    [2, 'P2', 'docs/adr/0001-tiers.md:10', 'high', 'no'],             // 重い指摘は後回しにしない
    [3, 'P2', 'docs/adr/0002-auth.md:4', 'medium', 'no'],             // 対象が変わったファイル: 関わる扱い
    [4, 'P3', 'docs/adr/0001-tiers.md の rules', 'medium', 'yes'],     // レビュアーが関わると書いた
    [5, 'P3', 'docs/adr/0001-tiers.md:2', 'medium', null],            // 欄が無い: 関わる扱い (今までどおり扱う)
  ]);
  fs.mkdirSync(path.join(cwd, '.distillery/reviews/decide/1'), { recursive: true });
  const file = path.join(cwd, '.distillery/reviews/decide/1/round1.md');
  fs.writeFileSync(file, md);
  const r = run(['summarize', file, '--point', 'decide', '--cwd', cwd, '--diff-base', 'main']);
  assert.equal(r.code, 0, JSON.stringify(r.out));
  assert.equal(r.out.findings, 5);
  assert.deepEqual(r.out.postponed, ['指摘 1']);
  assert.equal(r.out.in_scope, 4);
  assert.deepEqual(r.out.high_or_critical, ['指摘 2']);
  assert.equal(r.out.has_fail, true, 'P2 の FAIL は、この直しに関わる指摘を持つ');
  assert.deepEqual(r.out.perspectives, { P1: 'FAIL', P2: 'FAIL', P3: 'CONCERN' });
  // 観点の FAIL が後回しの指摘だけによるなら、2 ラウンド目の条件に数えない
  const only = DIFF_RESULT([[1, 'P1', 'docs/nfr/nfr-grade.yaml:3', 'medium', 'no'], [3, 'P3', 'docs/adr/0002-auth.md:4', 'medium', 'yes']]).replace('| P2 | ADR どうしの横の整合 | FAIL | 指摘 2, 3 | x |', '| P2 | ADR どうしの横の整合 | PASS | — | x |');
  fs.writeFileSync(file, only);
  const o = run(['summarize', file, '--point', 'decide', '--cwd', cwd, '--diff-base', 'main']).out;
  assert.deepEqual([o.postponed, o.in_scope, o.has_fail], [['指摘 1'], 1, false]);
  // --diff-base が無ければ、どの指摘も後回しにしない
  const p = run(['summarize', file, '--point', 'decide', '--cwd', cwd]).out;
  assert.deepEqual([p.postponed, p.in_scope, p.has_fail], [[], 2, true]);
  // R.summarize (関数) も同じ
  assert.deepEqual(R.summarize(only).postponed, []);
  assert.deepEqual(R.summarize(only, { changed: ['docs/adr/0002-auth.md'] }).postponed, ['指摘 1']);
});

test('run --diff-base: 結果の JSON に postponed と in_scope が載る (--diff-base が無ければ、postponed は空で in_scope は指摘の数)', () => {
  const { cwd } = diffRepo();
  const r = run(['run', '--point', 'requirements', '--target', 'docs/adr/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01', '--diff-base', 'main'], { FAKE_LOG: path.join(cwd, 'calls.log') });
  assert.equal(r.code, 0, JSON.stringify(r.out));
  // 代役の結果には diff_related の欄が無い: 関わる扱い (後回しにしない)
  assert.deepEqual([r.out.findings, r.out.in_scope, r.out.postponed, r.out.diff_base], [2, 2, [], 'main']);
  const cwd2 = repo();
  const plain = run(['run', '--point', 'requirements', '--target', 'docs/requirements/', '--cwd', cwd2, '--runner', FAKE, '--poll', '0.01'], { FAKE_LOG: path.join(cwd2, 'calls.log') });
  assert.deepEqual([plain.out.in_scope, plain.out.postponed], [2, []]);
  assert.equal('diff_base' in plain.out, false);
});

test('summarize: 重さの欄が無い (読めない) 指摘は、差分に関わらなくても後回しにしない (file-drafts --postponed が拒む番号を、後回しと言わない)', () => {
  const { summarize } = require('../../../plugins/distillery2/skills/d2-common/scripts/reviewStep');
  const finding = (n, sev) => [`### 指摘 ${n}`, '- **perspective**: P1', '- **対象**: docs/adr/0001-old.md', ...(sev ? [`- **severity**: ${sev}`] : []), '- **diff_related**: no', '- **claim**: c', ''].join('\n');
  const md = ['| P1 | 観点 | CONCERN | 指摘 1, 2 | x |', '', finding(1, null), finding(2, 'medium'), finding(3, 'High かもしれない')].join('\n');
  const s = summarize(md, { changed: ['docs/adr/new.md'] });
  assert.deepEqual(s.postponed, ['指摘 2']);
  assert.equal(s.in_scope, 2);
});

test('run: 2 ラウンド目が形の崩れた結果で failed になっても、同じコマンドで回し直せる (崩れた結果は round2.failed.md に退ける)', () => {
  const cwd = repo();
  const args = ['run', '--point', 'requirements', '--target', 'docs/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'];
  const first = run(args, { FAKE_LOG: path.join(cwd, 'a.log') });
  assert.equal(first.out.status, 'reviewed', JSON.stringify(first.out));
  const second = [...args, '--round', '2', '--previous', first.out.result];
  const bad = run(second, { FAKE_MODE: 'emptyresult', FAKE_LOG: path.join(cwd, 'b.log') });
  assert.equal(bad.code, 4);
  assert.equal(bad.out.status, 'failed');
  assert.equal(bad.out.result, path.join(path.dirname(first.out.result), 'round2.failed.md'));
  assert.ok(!fs.existsSync(path.join(cwd, path.dirname(first.out.result), 'round2.md')));
  const again = run(second, { FAKE_LOG: path.join(cwd, 'c.log') });
  assert.equal(again.out.status, 'reviewed', JSON.stringify(again.out));
  assert.equal(again.out.result, path.join(path.dirname(first.out.result), 'round2.md'));
});

test('run: 2 ラウンド目の回収が書きかけで失敗したら退避し、同じ引数で回し直せる', () => {
  const cwd = repo();
  const args = ['run', '--point', 'requirements', '--target', 'docs/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'];
  const first = run(args, { FAKE_LOG: path.join(cwd, 'a.log') });
  assert.equal(first.code, 0, JSON.stringify(first.out));
  const second = [...args, '--round', '2', '--previous', first.out.result];
  const bad = run(second, { FAKE_MODE: 'partialresult', FAKE_LOG: path.join(cwd, 'b.log') });
  assert.equal(bad.code, 4);
  assert.equal(bad.out.status, 'failed');
  assert.match(bad.out.reason, /回収できない: 回収の途中で失敗/);
  assert.equal(bad.out.result, path.join(first.out.dir, 'round2.failed.md'));
  assert.equal(fs.readFileSync(path.join(cwd, bad.out.result), 'utf8'), '書きかけの結果\n');
  assert.ok(!fs.existsSync(path.join(cwd, first.out.dir, 'round2.md')));
  const again = run(second, { FAKE_LOG: path.join(cwd, 'c.log') });
  assert.equal(again.code, 0, JSON.stringify(again.out));
  assert.equal(again.out.result, path.join(first.out.dir, 'round2.md'));
  assert.ok(fs.existsSync(path.join(cwd, again.out.result)));
});

test('通常・代替の集計は全部または一部が UNCHECKED なら観点を返し、全観点に判定があれば受理する', () => {
  const cwd = repo();
  const opts = ['--point', 'foundation', '--target', 'docs/', '--cwd', cwd];
  const table = R.loadPoints().foundation.map(({ id }) => `| ${id} | 観点 | PASS | | 確認済み |`);
  const file = path.join(cwd, 'result.md');
  const fake = path.join(cwd, 'unchecked-runner.js');
  fs.writeFileSync(fake, fs.readFileSync(FAKE, 'utf8').replace(
    "mode === 'emptyresult' ? 'レビューできませんでした\\n' : RESULT", 'fs.readFileSync(process.env.FAKE_REVIEW_FILE, "utf8")',
  ), { mode: 0o755 });
  for (const { unchecked, duplicate = false } of [
    { unchecked: ['P1', 'P2', 'P3', 'P4'] },
    { unchecked: ['P2'] },
    { unchecked: ['P2'], duplicate: true },
    { unchecked: [] },
  ]) {
    const rows = table.map((line, i) => unchecked.includes(`P${i + 1}`)
      ? line.replace('PASS', 'UNCHECKED').replace('確認済み', '時間切れ') : line);
    if (duplicate) rows.push(table[1]);
    fs.writeFileSync(file, [...rows, 'No findings.', ''].join('\n'));
    const normal = run(['run', ...opts, '--runner', fake, '--poll', '0.01'], { FAKE_REVIEW_FILE: file, FAKE_LOG: path.join(cwd, 'calls.log') });
    const fallback = run(['summarize', file, '--point', 'foundation', '--cwd', cwd]);
    for (const res of [normal, fallback]) {
      assert.equal(res.code, unchecked.length ? 4 : 0, JSON.stringify(res.out));
      if (unchecked.length) assert.deepEqual(res.out.unchecked, unchecked);
      else assert.equal(res.out.status, 'reviewed');
    }
  }
});

test('summarize: 未完成の正規の結果だけを退避し、代替の 2 ラウンド目を同じ引数で回し直せる', () => {
  const cwd = repo();
  const opts = ['--point', 'decide', '--target', 'docs/', '--cwd', cwd];
  const first = run(['prompt', ...opts]).out;
  const report = DIFF_RESULT([[1, 'P1', 'docs/adr/x.md:1', 'medium', null]]);
  fs.writeFileSync(path.join(cwd, first.result_path), report);
  const prompt = ['prompt', ...opts, '--round', '2', '--previous', first.result_path];
  const { result_path: file } = run(prompt).out;
  const args = ['summarize', file, '--point', 'decide', '--cwd', cwd];
  fs.writeFileSync(path.join(cwd, file), '書きかけ\n');
  const bad = run(args);
  assert.equal(bad.code, 4);
  assert.equal(bad.out.result, '.distillery/reviews/decide/1/round2.failed.md');
  assert.equal(fs.readFileSync(path.join(cwd, bad.out.result), 'utf8'), '書きかけ\n');
  assert.ok(!fs.existsSync(path.join(cwd, file)));
  assert.equal(run(prompt).out.result_path, file);
  fs.writeFileSync(path.join(cwd, file), '2 回目の書きかけ\n');
  const second = run(args);
  assert.equal(second.code, 4);
  assert.equal(second.out.result, '.distillery/reviews/decide/1/round2.failed-2.md');
  assert.equal(fs.readFileSync(path.join(cwd, second.out.result), 'utf8'), '2 回目の書きかけ\n');
  assert.equal(fs.readFileSync(path.join(cwd, bad.out.result), 'utf8'), '書きかけ\n');
  assert.equal(run(prompt).out.result_path, file);
  fs.writeFileSync(path.join(cwd, file), report);
  assert.equal(run(args).code, 0);

  for (const noncanonical of ['round2.md', '.distillery/reviews/foundation/1/round2.md', '.distillery/reviews/decide/1/notes.md']) {
    const other = path.join(cwd, noncanonical);
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.writeFileSync(other, '書きかけ\n');
    const output = run(['summarize', noncanonical, '--point', 'decide', '--cwd', cwd]);
    assert.equal(output.code, 4);
    assert.equal(output.out.result, undefined);
    assert.equal(fs.readFileSync(other, 'utf8'), '書きかけ\n');
  }
  const source = path.join(cwd, 'round2.md');
  const link = path.join(cwd, '.distillery/reviews/decide/1/round3.md');
  fs.symlinkSync(source, link);
  const linked = run(['summarize', link, '--point', 'decide', '--cwd', cwd]);
  assert.equal(linked.code, 4);
  assert.equal(linked.out.result, undefined);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});

test('run: runner が形式不一致で退避した結果も共通の検査に通し、同じ回を再試行できる', () => {
  const cwd = repo();
  const args = ['run', '--point', 'contract', '--target', 'contracts/', '--run', '.distillery/runs/book-room',
    '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'];
  const first = run(args);
  assert.equal(first.code, 0, JSON.stringify(first.out));
  args.push('--round', '2', '--previous', first.out.result);
  for (const [mode, suffix] of [['invalid-incomplete', '.failed.md'], ['invalid-unchecked', '.failed-2.md'], ['invalid-multiline', '.md']]) {
    const result = run(args, { FAKE_MODE: mode });
    assert.equal(result.code, suffix === '.md' ? 0 : 4, JSON.stringify(result.out));
    assert.equal(result.out.result, `${first.out.dir}/round2${suffix}`);
    assert.ok(fs.statSync(path.join(cwd, result.out.result)).isFile());
    assert.ok(!fs.existsSync(path.join(cwd, `${result.out.result_path}.invalid.md`)));
    if (mode === 'invalid-incomplete') assert.match(result.out.reason, /指摘の欄が足りない/);
    if (mode === 'invalid-unchecked') assert.deepEqual(result.out.unchecked, ['P1']);
  }
});

test('コードフェンス内の節・指摘・欄・観点の例は、結果の構造として数えない', () => {
  const cwd = repo();
  const file = path.join(cwd, 'result.md');
  const args = ['summarize', file, '--point', 'decide', '--cwd', cwd];
  const report = DIFF_RESULT([[1, 'P1', 'docs/adr/x.md:1', 'medium', null]]);
  const comment = report.replace('- **evidence**: 事実', '- **evidence**:\n```sh\n# 実行方法\nnode sync.js\n```');
  for (const newline of ['\n', '\r\n']) {
    fs.writeFileSync(file, comment.replaceAll('\n', newline));
    assert.equal(run(args).code, 0, 'コード内のコメントの後に why_raised があれば受理する');
  }
  for (const fence of ['````', '~~~']) {
    const example = ['- **evidence**:', `  ${fence}sh`, '# 実行方法', '### 指摘 98', '```',
      '(3) below-threshold', '- **severity**: critical', '| P1 | 例 | UNCHECKED | | 例 |', ` ${fence}`].join('\n');
    const body = report.replace('- **evidence**: 事実', example);
    fs.writeFileSync(file, body);
    const good = run(args);
    assert.equal(good.code, 0, JSON.stringify(good.out));
    assert.equal(good.out.findings, 1);
    assert.deepEqual(good.out.high_or_critical, []);
    fs.writeFileSync(file, body.replace('- **why_raised**: 理由', '## 別の節\n- **why_raised**: 理由'));
    assert.match(run(args).out.reason, /指摘の欄が足りない: 指摘 1/);
  }
});

test('run と prompt: 同じラウンドの再確認を名指しし、観点の指定がない依頼文は通常どおりにする', () => {
  const cwd = repo();
  const args = ['--point', 'decide', '--target', 'docs/', '--cwd', cwd, '--runner', FAKE, '--poll', '0.01'];
  for (const cmd of ['run', 'prompt']) {
    const ordinary = run([cmd, ...args]);
    assert.equal(ordinary.code, 0, JSON.stringify(ordinary.out));
    assert.doesNotMatch(fs.readFileSync(path.join(cwd, ordinary.out.prompt), 'utf8'), /この観点を優先して確かめる/);
    const retry = run([cmd, ...args, '--recheck', 'P2', '--recheck', 'P1', '--recheck', 'P2']);
    assert.equal(retry.code, 0, JSON.stringify(retry.out));
    assert.match(fs.readFileSync(path.join(cwd, retry.out.prompt), 'utf8'), /この観点を優先して確かめる: P2, P1\n/);
    const invalid = run([cmd, ...args, '--recheck', 'P99']);
    assert.equal(invalid.code, 2);
    assert.match(invalid.out.error, /P99/);
  }
  assert.deepEqual(fs.readdirSync(path.join(cwd, '.distillery/reviews/decide')).sort(), ['1', '2', '3', '4']);
});

test('summarize: 必須欄は次の欄・指摘・節までを読み、複数行の箇条書きと空欄を区別する', () => {
  const cwd = repo();
  const file = path.join(cwd, 'result.md');
  const args = ['summarize', file, '--point', 'decide', '--cwd', cwd];
  const report = DIFF_RESULT([[1, 'P1', 'docs/adr/x.md:1', 'medium', null]]);
  for (const evidence of ['', ' \t', '\n\n  \t']) {
    fs.writeFileSync(file, report.replace('**evidence**: 事実', `**evidence**:${evidence}`));
    assert.match(run(args).out.reason, /指摘の欄が足りない: 指摘 1/);
  }
  for (const boundary of ['(3) below-threshold\n対象外の指摘', '## below-threshold\n対象外の指摘', '### 指摘 2\n別の指摘']) {
    fs.writeFileSync(file, report.split('- **evidence**:')[0] + '- **why_raised**: 理由\n- **evidence**:\n' + boundary);
    assert.match(run(args).out.reason, /指摘の欄が足りない: 指摘 1/);
  }
  fs.writeFileSync(file, report.replace('**evidence**: 事実', '**evidence**:\n  - 事実 A\n\n  - 事実 B')
    .replace('**why_raised**: 理由', '**why_raised**:\n  影響の説明'));
  const good = run(args);
  assert.equal(good.code, 0, JSON.stringify(good.out));
  assert.equal(good.out.findings, 1);
});
