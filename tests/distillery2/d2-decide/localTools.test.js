'use strict';
// 手元の道具の版を集めて、決める版と比べる (localTools.js。実地確認 T1 の問題 9)。
// 決定の版が手元と違うと、手元のゲートは手元の版で回り、決定の版で動くことは CI でしか確かめられない。
// 道具の名前は担当が渡す (スクリプトは、言語や道具の名前の一覧を持たない)。ここでは、代わりの実行ファイルを置いた PATH で確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-decide/scripts/localTools.js');
const L = require(SCRIPT);

/** 代わりの道具を置いたフォルダ。body は sh の中身 */
function binDir(tools) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-local-tools-'));
  for (const [name, body] of Object.entries(tools)) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(f, 0o755);
  }
  return dir;
}
const run = (dir, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}${path.delimiter}/usr/bin${path.delimiter}/bin` } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* 引数の誤りのとき */ }
  return { code: r.status, json, stderr: r.stderr };
};

test('手元の版を集める: --version の出力の最初の行から版を読む。-V や version でしか答えない道具、標準エラーに書く道具も読む', () => {
  const dir = binDir({
    runtime: 'echo "v22.3.1"',
    client: 'echo "client (Some DB) 14.20 (Homebrew)"',
    shellx: 'echo "GNU shellx, version 3.2.57(1)-release"; echo "Copyright"',
    oddflag: '[ "$1" = "-V" ] && { echo "oddflag 1.4"; exit 0; }; exit 64',
    subcmd: '[ "$1" = "version" ] && { echo "subcmd version 0.9.2" >&2; exit 0; }; exit 1',
    silent: 'exit 0',
  });
  const out = run(dir, '--tool', 'runtime', '--tool', 'client', '--tool', 'shellx', '--tool', 'oddflag', '--tool', 'subcmd', '--tool', 'silent', '--tool', 'no-such-tool-xyz');
  assert.equal(out.code, 0, out.stderr);
  const by = Object.fromEntries(out.json.tools.map((t) => [t.name, t]));
  assert.deepEqual([by.runtime.found, by.runtime.version, by.runtime.output, by.runtime.path], [true, '22.3.1', 'v22.3.1', path.join(dir, 'runtime')]);
  assert.equal(by.client.version, '14.20');
  assert.equal(by.shellx.version, '3.2.57');
  assert.equal(by.oddflag.version, '1.4');
  assert.equal(by.subcmd.version, '0.9.2');
  assert.deepEqual([by.silent.found, by.silent.version, by.silent.output], [true, null, null]);
  assert.deepEqual([by['no-such-tool-xyz'].found, by['no-such-tool-xyz'].path, by['no-such-tool-xyz'].version], [false, null, null]);
  assert.deepEqual(out.json.differs, [], '決める版を渡していない道具は、比べない');
});

test('決める版と比べる: 同じ系列 (@24) とその版以上 (@3.2+)。合わない・手元に無い・版を読めない道具を differs に返す', () => {
  const dir = binDir({ runtime: 'echo "v22.3.1"', client: 'echo "client (Some DB) 14.20"', shellx: 'echo "version 3.2.57"', silent: 'exit 0' });
  const ok = run(dir, '--tool', 'runtime@22', '--tool', 'runtime@22.3', '--tool', 'shellx@3.2+', '--tool', 'client@14+', '--tool', 'client@9.6+');
  assert.deepEqual(ok.json.differs, []);
  const out = run(dir, '--tool', 'runtime@24', '--tool', 'client@16+', '--tool', 'shellx@3.2+', '--tool', 'silent@1', '--tool', 'absent-tool-xyz@2');
  assert.equal(out.code, 0, '違いがあっても exit 0 (違いは differs で返す)');
  assert.deepEqual(out.json.differs, [
    { name: 'runtime', decided: '24', local: '22.3.1', why: 'mismatch' },
    { name: 'client', decided: '16+', local: '14.20', why: 'mismatch' },
    { name: 'silent', decided: '1', local: null, why: 'unknown_version' },
    { name: 'absent-tool-xyz', decided: '2', local: null, why: 'not_found' },
  ]);
  // 2 は 22 の系列ではない (前方一致で通さない)
  assert.deepEqual(run(dir, '--tool', 'runtime@2').json.differs.map((d) => d.why), ['mismatch']);
  assert.equal(L.fits('3.10.1', '3.9', true), true, '版は数として比べる (3.10 は 3.9 以上)');
  assert.equal(L.fits('3.2.57', '3.10', true), false);
});

test('引数の誤りは exit 2: パスや空白や記号を含む名前、数字でない版、--tool なし (シェルを通さず、PATH の実行ファイルだけを起動する)', () => {
  const dir = binDir({ runtime: 'echo 1.0' });
  for (const args of [[], ['--tool'], ['--tool', '../runtime'], ['--tool', '/bin/sh'], ['--tool', 'a b'], ['--tool', 'runtime;id'], ['--tool', '$(id)'], ['--tool', 'runtime@latest'], ['--tool', 'runtime@1@2'], ['--other', 'x']]) {
    const r = run(dir, ...args);
    assert.equal(r.code, 2, JSON.stringify(args));
    assert.match(r.stderr, /Usage: node localTools\.js --tool/);
  }
});

test('スクリプトは、言語や道具の名前の一覧を持たない (名前は担当が渡す)', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l) && !/Usage:/.test(l)).join('\n');
  assert.doesNotMatch(src, /\b(psql|postgres|python|golang|ruby|java|cargo|bats|npm)\b/i);
});

test('道具の名前に + を使える (g++ など)。パスの区切りは今までどおり拒む', () => {
  const { spawnSync } = require('node:child_process');
  const script = require('node:path').resolve(__dirname, '../../../plugins/distillery2/skills/d2-decide/scripts/localTools.js');
  const ok = spawnSync(process.execPath, [script, '--tool', 'd2-no-such-tool++'], { encoding: 'utf8' });
  assert.notEqual(ok.status, 2, ok.stderr);
  const bad = spawnSync(process.execPath, [script, '--tool', '../bin/sh'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
