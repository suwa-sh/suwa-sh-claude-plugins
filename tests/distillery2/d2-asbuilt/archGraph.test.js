'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-asbuilt/scripts/archGraph.js');
const { plan, merge } = require(script);

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'd2-archgraph-')); }
const run = (cwd, ...args) => spawnSync(process.execPath, [script, '--cwd', cwd, ...args], { encoding: 'utf8' });

test('0.5.0 archGraph: 生成物が在る道具だけを回す。道具が無ければグラフを書かない (exit 0)', () => {
  const cwd = tmp();
  assert.deepEqual(plan(cwd), []);
  const r = run(cwd, '--out', 'reports/depcruise.json');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(cwd, 'reports/depcruise.json')));
  assert.equal(run(cwd).status, 2, '--out が要る');
});

test('0.5.0 archGraph: 文字ベースの検査器のグラフを、違反で exit 1 でも受け取って書く', () => {
  const cwd = tmp();
  fs.mkdirSync(path.join(cwd, 'scripts'));
  const graph = { modules: [{ source: 'facade/src/usecase/a.sh', dependencies: [{ resolved: 'facade/src/domain/b.sh' }] }], summary: { violations: [{ rule: { name: 'x' } }] } };
  fs.writeFileSync(path.join(cwd, 'scripts/arch-text-check.mjs'), `console.log(${JSON.stringify(JSON.stringify(graph))}); process.exit(1);\n`);
  assert.deepEqual(plan(cwd).map((t) => t.name), ['text']);
  const r = run(cwd, '--out', 'reports/depcruise.json');
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(fs.readFileSync(path.join(cwd, 'reports/depcruise.json'), 'utf8'));
  assert.equal(out.modules[0].source, 'facade/src/usecase/a.sh');
  assert.equal(out.summary.violations.length, 1);
});

test('0.5.0 archGraph: 2 つの道具のグラフをつなげる (同じ source の依存は重ねない)', () => {
  const a = { modules: [{ source: 'apps/api/src/a.ts', dependencies: [{ resolved: 'apps/api/src/b.ts' }] }], summary: { violations: [] } };
  const b = { modules: [{ source: 'facade/src/a.sh', dependencies: [{ resolved: 'facade/src/b.sh' }] }, { source: 'apps/api/src/a.ts', dependencies: [{ resolved: 'apps/api/src/b.ts' }, { resolved: 'apps/api/src/c.ts' }] }], summary: { violations: [{ rule: { name: 'r' } }] } };
  const m = merge([a, b]);
  assert.deepEqual(m.modules.map((x) => x.source), ['apps/api/src/a.ts', 'facade/src/a.sh']);
  assert.deepEqual(m.modules[0].dependencies.map((d) => d.resolved), ['apps/api/src/b.ts', 'apps/api/src/c.ts']);
  assert.equal(m.summary.violations.length, 1);
});
