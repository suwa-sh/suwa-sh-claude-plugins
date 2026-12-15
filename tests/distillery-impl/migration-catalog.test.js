'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const plugin = 'plugins/distillery-impl';
const manifest = `${plugin}/.claude-plugin/plugin.json`;
const version = JSON.parse(fs.readFileSync(path.join(root, manifest), 'utf8')).version;
const catalog = fs.readFileSync(path.join(root, plugin, 'skills/dist-impl-migre/references/migration-catalog.md'), 'utf8');
const rows = [...catalog.matchAll(/^\| (\d+\.\d+\.\d+) \|/gm)].map(([, release]) => release);
const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

test('移行対応表の版は導入順で、最終行はプラグインの版と一致する', () => {
  assert.deepEqual(rows, [...rows].sort(compare));
  assert.equal(rows.at(-1), version);
});

test('移行対応表は 0.14.0 以降のプラグイン版を順に網羅する', (t) => {
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
    t.skip('全履歴を取得した作業コピーで確認する');
    return;
  }
  const start = '0.14.0';
  const history = git('log', '--format=', '-p', '-U0', 'HEAD', '--', manifest);
  const releases = [...history.matchAll(/^\+\s*"version": "(\d+\.\d+\.\d+)"/gm)].map(([, release]) => release);
  assert.ok(releases.includes(start), `履歴に起点の版 ${start} が必要`);
  // 作業中の版上げも、コミット前から対応表に含める。
  const expected = [...new Set([...releases, version])].filter(release => compare(release, start) >= 0).sort(compare);
  const actual = [...new Set(rows)].filter(release => compare(release, start) >= 0);
  assert.deepEqual(actual, expected);
});
