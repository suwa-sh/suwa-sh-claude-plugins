'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-asbuilt/scripts/archGraph.js');
const { plan, merge, passThroughArgs } = require(script);

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'd2-archgraph-')); }
const run = (cwd, ...args) => spawnSync(process.execPath, [script, '--cwd', cwd, ...args], { encoding: 'utf8' });

test('0.5.0 archGraph: 生成物が在る道具だけを回す。道具が無ければ古いグラフを未取得の理由に置き換える (exit 0)', () => {
  const cwd = tmp();
  assert.deepEqual(plan(cwd), []);
  const out = path.join(cwd, 'reports/depcruise.json');
  fs.mkdirSync(path.dirname(out));
  fs.writeFileSync(out, JSON.stringify({ modules: [{ source: 'old.ts' }] }));
  const r = run(cwd, '--out', 'reports/depcruise.json');
  assert.equal(r.status, 0, r.stderr);
  const record = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(record.modules, []);
  assert.match(record.unavailable, /検査の設定か対象フォルダが無い/);
  assert.equal(run(cwd).status, 2, '--out が要る');
});

test('0.5.0 archGraph: 回すのは dependency-cruiser だけ (設定の生成物とティアのフォルダが在るとき)。文字ベースの検査器は回さない', () => {
  const cwd = tmp();
  fs.mkdirSync(path.join(cwd, 'scripts'));
  fs.writeFileSync(path.join(cwd, 'scripts/arch-text-check.mjs'), 'process.exit(1);\n');
  assert.deepEqual(plan(cwd), [], '0.5.0 で外した検査器が残っていても回さない');
  fs.writeFileSync(path.join(cwd, '.dependency-cruiser.cjs'), 'module.exports = {};\n');
  assert.deepEqual(plan(cwd), [], 'ティアのフォルダが無ければ回さない');
  fs.mkdirSync(path.join(cwd, 'apps'));
  assert.deepEqual(plan(cwd).map((t) => [t.name, t.args.slice(-1)[0]]), [['dependency-cruiser', 'apps']]);
});

test('0.5.0 archGraph: 2 つの道具のグラフをつなげる (同じ source の依存は重ねない)', () => {
  const a = { modules: [{ source: 'apps/api/src/a.ts', dependencies: [{ resolved: 'apps/api/src/b.ts' }] }], summary: { violations: [] } };
  const b = { modules: [{ source: 'facade/src/a.sh', dependencies: [{ resolved: 'facade/src/b.sh' }] }, { source: 'apps/api/src/a.ts', dependencies: [{ resolved: 'apps/api/src/b.ts' }, { resolved: 'apps/api/src/c.ts' }] }], summary: { violations: [{ rule: { name: 'r' } }] } };
  const m = merge([a, b]);
  assert.deepEqual(m.modules.map((x) => x.source), ['apps/api/src/a.ts', 'facade/src/a.sh']);
  assert.deepEqual(m.modules[0].dependencies.map((d) => d.resolved), ['apps/api/src/b.ts', 'apps/api/src/c.ts']);
  assert.equal(m.summary.violations.length, 1);
});

test('0.5.0 archGraph: 検査のコマンドが dependency-cruiser に渡している --ts-config と --exclude を、グラフを取るときにも渡す (検査と同じ範囲にする)', () => {
  assert.deepEqual(passThroughArgs('npx depcruise --config .dependency-cruiser.cjs --output-type err apps'), []);
  assert.deepEqual(passThroughArgs('npx depcruise --config .dependency-cruiser.cjs --ts-config tsconfig.base.json --exclude "(^|/)dist/" --output-type err apps'), ['--ts-config', 'tsconfig.base.json', '--exclude', '(^|/)dist/']);
  assert.deepEqual(passThroughArgs("npx depcruise --exclude='(^|/)(dist|build)/' --ts-config=cfg/ts.json apps"), ['--exclude', '(^|/)(dist|build)/', '--ts-config', 'cfg/ts.json']);
  assert.deepEqual(passThroughArgs('bash scripts/arch-check.sh --exclude dist'), [], 'dependency-cruiser を呼ばないコマンドからは取らない');
  assert.deepEqual(passThroughArgs(null), []);
  // 実行設定から読む
  const cwd = tmp();
  fs.mkdirSync(path.join(cwd, 'apps'));
  fs.mkdirSync(path.join(cwd, '.distillery'));
  fs.writeFileSync(path.join(cwd, '.dependency-cruiser.cjs'), 'module.exports = {};\n');
  assert.deepEqual(plan(cwd)[0].args, ['depcruise', '--config', '.dependency-cruiser.cjs', '--output-type', 'json', 'apps'], '設定が無ければ足さない');
  fs.writeFileSync(path.join(cwd, '.distillery/config.yaml'), 'commands:\n  arch_test: "npx depcruise --config .dependency-cruiser.cjs --ts-config tsconfig.json --exclude \'(^|/)dist/\' --output-type err apps"\n');
  assert.deepEqual(plan(cwd)[0].args, ['depcruise', '--config', '.dependency-cruiser.cjs', '--ts-config', 'tsconfig.json', '--exclude', '(^|/)dist/', '--output-type', 'json', 'apps']);
});

test('archGraph は検査の終了コードが失敗でも依存の JSON を残し、JSON が無い失敗では理由を残す', () => {
  const cwd = tmp();
  fs.mkdirSync(path.join(cwd, 'apps'));
  fs.writeFileSync(path.join(cwd, '.dependency-cruiser.cjs'), 'module.exports = {};\n');
  const bin = path.join(cwd, 'npx');
  const invoke = () => spawnSync(process.execPath, [script, '--out', 'graph.json'], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: `${cwd}${path.delimiter}${process.env.PATH}` },
  });
  const graph = () => JSON.parse(fs.readFileSync(path.join(cwd, 'graph.json'), 'utf8'));
  const stub = code => fs.writeFileSync(bin, `#!/usr/bin/env node\n${code}\nprocess.exit(1);\n`, { mode: 0o755 });
  stub('console.log(JSON.stringify({modules: [{source: "apps/web/main.ts", dependencies: []}]}));');
  assert.equal(invoke().status, 0);
  assert.equal(graph().modules[0].source, 'apps/web/main.ts');
  stub('console.error("failed");');
  assert.equal(invoke().status, 0);
  assert.deepEqual(graph().modules, []);
  assert.match(graph().unavailable, /JSON が得られなかった \(exit 1\)/);
});
