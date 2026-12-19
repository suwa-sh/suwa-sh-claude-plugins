'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

test('テストの子プロセスに解決済みの YAML を渡し、明示した値を優先する', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-runner-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runner = path.join(root, 'project', 'tests');
  const deps = path.join(root, 'shared');
  const yaml = path.join(deps, 'yaml', 'index.js');
  fs.mkdirSync(runner, { recursive: true });
  fs.mkdirSync(path.dirname(yaml), { recursive: true });
  fs.writeFileSync(yaml, 'module.exports = {};\n');
  fs.copyFileSync(path.resolve(__dirname, '../run-tests.js'), path.join(runner, 'run-tests.js'));
  fs.writeFileSync(path.join(runner, 'child.test.js'),
    "require('node:assert/strict').equal(process.env.D2_YAML_MODULE, process.env.TEST_EXPECTED_YAML);\n");
  const env = { ...process.env };
  delete env.D2_YAML_MODULE;
  delete env.NODE_TEST_CONTEXT;
  const run = (expected, overrides) => {
    const result = spawnSync(process.execPath, [path.join(runner, 'run-tests.js')], {
      encoding: 'utf8', env: { ...env, TEST_EXPECTED_YAML: expected, ...overrides },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^# pass 1$/m);
  };
  run(yaml, { NODE_PATH: deps });
  const explicit = path.join(root, 'explicit.yaml.js');
  run(explicit, { NODE_PATH: deps, D2_YAML_MODULE: explicit });
  const local = path.join(root, 'project', 'node_modules', 'yaml', 'index.js');
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.copyFileSync(yaml, local);
  run(local, { NODE_PATH: deps });
});
