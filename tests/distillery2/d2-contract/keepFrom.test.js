'use strict';
// 0.3.0: 骨格の回し直しで既存の UC の契約を消さない・変えない (validateUcIndex.js --keep-from)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const V = require(path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-contract/scripts/validateUcIndex.js'));

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }

const UC_INDEX = (ucs) => `schema_version: distillery2.uc-index/v1\nucs:\n${ucs.map((u) => `  - slug: ${u}\n    operations: [list${u.replace(/-/g, '')}]\n    messages: []\n    tables: []\n`).join('')}`;
const BUNDLE = (desc) => `openapi: 3.1.0\ninfo: {title: t, version: "1"}\npaths:\n  /rooms:\n    get:\n      operationId: listviewrooms\n      description: ${desc}\n      responses:\n        "200": {description: ok}\n`;

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-keep-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, 'contracts/uc-index.yaml', UC_INDEX(['view-rooms']));
  w(root, 'contracts/generated/openapi.bundle.yaml', BUNDLE('一覧'));
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'base');
  return root;
}

test('--keep-from: 既存の UC のエントリと operation が同じなら空。UC が消えた・operation の定義が変わったら誤りを返す', () => {
  const root = repo();
  const dir = path.join(root, 'contracts');
  assert.deepEqual(V.keepFrom(dir, 'HEAD'), []);
  w(root, 'contracts/generated/openapi.bundle.yaml', BUNDLE('一覧 (変えた)'));
  assert.match(V.keepFrom(dir, 'HEAD').join('\n'), /view-rooms: operation listviewrooms の定義が HEAD から変わった/);
  w(root, 'contracts/generated/openapi.bundle.yaml', BUNDLE('一覧'));
  w(root, 'contracts/uc-index.yaml', 'schema_version: distillery2.uc-index/v1\nucs: []\n');
  assert.match(V.keepFrom(dir, 'HEAD').join('\n'), /view-rooms: HEAD の uc-index にあった UC が消えた/, '骨格が空の uc-index を書き直したら止める');
});

test('--keep-from: operation の本体が同じでも、参照先まで展開した UC の slice が変われば誤り', () => {
  const root = repo();
  w(root, 'contracts/generated/slices/view-rooms/contract-slice.json', JSON.stringify({ uc: 'view-rooms', openapi: { components: { schemas: { Room: { type: 'string' } } } } }));
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'slice');
  const dir = path.join(root, 'contracts');
  assert.deepEqual(V.keepFrom(dir, 'HEAD'), []);
  w(root, 'contracts/generated/slices/view-rooms/contract-slice.json', JSON.stringify({ uc: 'view-rooms', openapi: { components: { schemas: { Room: { type: 'integer' } } } } }));
  assert.match(V.keepFrom(dir, 'HEAD').join('\n'), /contract-slice\.json \(参照先まで展開した UC の契約\) が HEAD から変わった/);
});


test('--keep-from の結果は、消えたもの (removed) と変わったもの (changed) に分かれる。--json は keep_from に両方を出す (共通の要素の変更だけなら changed だけ)', () => {
  const root = repo();
  w(root, 'contracts/generated/slices/view-rooms/contract-slice.json', JSON.stringify({ uc: 'view-rooms', openapi: { components: { schemas: { Problem: { type: 'object' } } } } }));
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'slice');
  const dir = path.join(root, 'contracts');
  assert.deepEqual(V.keepFromDetail(dir, 'HEAD'), { removed: [], changed: [], order: [] });
  // 共通の型 (参照先) だけが変わった: changed だけ
  w(root, 'contracts/generated/slices/view-rooms/contract-slice.json', JSON.stringify({ uc: 'view-rooms', openapi: { components: { schemas: { Problem: { type: 'object', required: ['code'] } } } } }));
  const d = V.keepFromDetail(dir, 'HEAD');
  assert.deepEqual([d.removed.length, d.changed.length], [0, 1]);
  assert.deepEqual(d.order, V.keepFrom(dir, 'HEAD'));
  // 切り出しが消えた・対応表の行が変わった: removed
  fs.rmSync(path.join(root, 'contracts/generated/slices/view-rooms/contract-slice.json'));
  w(root, 'contracts/uc-index.yaml', UC_INDEX(['view-rooms']).replace('operations: [listviewrooms]', 'operations: []'));
  const r = V.keepFromDetail(dir, 'HEAD');
  assert.deepEqual([r.removed.length, r.changed.length], [2, 0]);
  assert.match(r.removed.join('\n'), /uc-index のエントリが HEAD から変わった[\s\S]*contract-slice\.json が消えた/);
});

test('--json --keep-from は、--keep-from のほかの検査の落ち (validation_errors) を分けて出す (変わっただけの契約を受け入れる前に、空であることを確かめる)', () => {
  const root = repo();
  w(root, 'contracts/generated/slices/view-rooms/contract-slice.json', JSON.stringify({ uc: 'view-rooms', openapi: { components: { schemas: { Problem: { type: 'object' } } } } }));
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'slice');
  w(root, 'contracts/generated/slices/view-rooms/contract-slice.json', JSON.stringify({ uc: 'view-rooms', openapi: { components: { schemas: { Problem: { type: 'object', required: ['code'] } } } } }));
  const { spawnSync } = require('node:child_process');
  const script = require.resolve('../../../plugins/distillery2/skills/d2-contract/scripts/validateUcIndex.js');
  const r = spawnSync(process.execPath, [script, path.join(root, 'contracts'), '--json', '--keep-from', 'HEAD'], { encoding: 'utf8' });
  const out = JSON.parse(r.stdout);
  assert.equal(r.status, 1);
  assert.deepEqual([out.keep_from.removed.length, out.keep_from.changed.length], [0, 1]);
  assert.ok(Array.isArray(out.validation_errors));
  assert.equal(out.errors.length, out.validation_errors.length + 1);
});
