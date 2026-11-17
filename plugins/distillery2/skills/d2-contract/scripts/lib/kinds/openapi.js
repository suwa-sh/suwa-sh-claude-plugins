'use strict';

/**
 * kinds/openapi.js — 契約の種類 `openapi` (HTTP の API)。
 *
 * 正本: contracts/openapi/openapi.yaml (分割できる)。まとめ: generated/openapi.bundle.yaml (redocly)。
 * 機能ごとの切り出し: generated/slices/<slug>/contract-slice.json の `openapi` と `fixtures`。
 * 契約テスト・使う側のスタブ・契約からのコードは、担当が書く (0.5.0。プラグインは作らない)。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const G = require('../contractGraph');
const C = require('../contractsDir');
const { resolveDep } = require('../../../../d2-common/scripts/lib/resolveDep');

const BUNDLE = 'openapi.bundle.yaml';
const REDOCLY_TIMEOUT = 120000;


// まとめ (bundle) ごとの operation の索引。同じ bundle を何度も歩かない
const indexCache = new WeakMap();
function indexOf(bundle) {
  if (!bundle) return new Map();
  if (!indexCache.has(bundle)) indexCache.set(bundle, G.operations(bundle, 'openapi'));
  return indexCache.get(bundle);
}

function bundleOpenapi(entry) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-openapi-'));
  try {
    const output = path.join(temp, 'openapi.json');
    const config = path.join(temp, 'redocly.yaml');
    fs.writeFileSync(config, '{}'); // 空 config で ambient なプリプロセッサ/デコレータの混入を防ぐ
    const cli = resolveDep('@redocly/cli/bin/cli.js', { env: 'REDOCLY_CLI', cwd: path.dirname(entry) });
    const args = ['bundle', entry, '--config', config, '--output', output, '--ext', 'json',
      '--component-renaming-conflicts-severity', 'error'];
    try {
      execFileSync(cli ? process.execPath : 'redocly', cli ? [cli, ...args] : args,
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: REDOCLY_TIMEOUT, maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, REDOCLY_TELEMETRY: 'off', CI: 'true' } });
    } catch (e) {
      throw new Error(`OpenAPI bundle failed. Install @redocly/cli@2.51.1 or set REDOCLY_CLI to its bin/cli.js. ${e.stderr || e.message}`);
    }
    return JSON.parse(fs.readFileSync(output, 'utf8'));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

/** 正本を読んでまとめる (参照が解決できなければ投げる) */
function load(contractsDir, contract) {
  const entry = path.join(contractsDir, contract.source);
  C.requireThat(fs.existsSync(entry), `Missing openapi source: ${contract.source}`);
  const bundle = bundleOpenapi(entry);
  G.assertResolvable(bundle, 'openapi');
  return bundle;
}

/** 機能が使う operation の検査 (例の必須・テスト用の要求の形・区別できない例)。返すのは誤りの文 (機能の名前は呼び出し側が前に付ける) */
function checkUse(bundle, op) {
  const entry = indexOf(bundle).get(op);
  const errors = [];
  for (const gap of G.exampleGaps(entry, bundle)) errors.push(`operation ${op} に example がない (${gap}) — examples 必須`);
  for (const f of G.undeclaredFixtures(entry, bundle)) {
    errors.push(`operation ${op} の x-test-requests が参照する fixture "${f}" が x-test-fixtures (文書直下か operation) に宣言されていない`);
  }
  for (const m of G.invalidTestRequests(entry, bundle)) errors.push(`operation ${op} の x-test-requests の ${m}`);
  for (const v of G.unverifiedVariants(entry, bundle)) {
    errors.push(`operation ${op} の例 "${v.name}" (${v.status}) は同じ status の別の例と中身が違うのに、違いを確かめる項目が無い — x-test-requests.${v.name}.expect に確かめる応答の項目名を書く`);
  }
  for (const k of G.unknownTestRequestKeys(entry, bundle)) {
    errors.push(`operation ${op} の x-test-requests のキー "${k}" がどの応答の例にも当たらない (応答の例の名前か、ボディ無しの応答の status にする)`);
  }
  for (const { a, b } of G.indistinguishableExamples(entry, bundle)) {
    const label = x => (x.name === null ? `${x.status} (ボディ無し)` : `"${x.name}" (${x.status})`);
    errors.push(`operation ${op} の例 ${label(a)} と ${label(b)} は同じ要求を送るのに期待する結果が違うので区別できない — x-test-requests で URL の値・ヘッダ・テスト用データ (fixture) を変える`);
  }
  return errors;
}

/** 機能の operation が x-test-requests で参照するテスト用データ (名前 → 説明)。実装側の createTestApp が用意する一覧 */
function sliceFixtures(bundle, ops) {
  const fixtures = {};
  const index = indexOf(bundle);
  for (const op of [...ops].sort()) {
    const entry = index.get(op);
    if (entry) Object.assign(fixtures, G.usedFixtures(entry, bundle));
  }
  return fixtures;
}

module.exports = {
  type: 'openapi',
  ucIndexKey: 'operations',
  elementLabel: 'operation',
  source: 'openapi/openapi.yaml',
  compiledBy: 'compileContracts',
  bundleFile: BUNDLE,
  load,
  readBundle: contractsDir => C.readBundle(contractsDir, BUNDLE),
  missingBundle: `${BUNDLE} が無い。compileContracts を先に実行`,
  elementIds: bundle => [...indexOf(bundle).keys()],
  missingElement: id => `operation ${id} は openapi.bundle に存在しない`,
  // 要素の定義 (--keep-from が、機能の使う要素が変わっていないかを比べる)
  definition: (bundle, id) => { const e = indexOf(bundle).get(id); return e ? e.operation : undefined; },
  checkUse,
  slice: {
    file: 'contract-slice.json',
    always: true, // 契約が無くても切り出しに null のキーを出す (0.4.0 までの形)
    build: (bundle, ops) => (bundle ? G.slice(bundle, indexOf(bundle), [...ops].sort(), 'openapi') : null),
    fixtures: sliceFixtures,
  },
  // 関与ティア: カタログの提供するティアと使うティア
  tiers: contract => [contract.provider, ...(contract.consumers || [])],
  // 契約の要素を提供するティア: カタログの provider
  providerTiers: contract => [contract.provider].filter(Boolean),
  testPerElement: true, // 契約テストは operation ごとに 1 ファイル (担当が書く。変わったファイルを機能ごとに分ける classifyContractChanges.js が使う)
  // スクリプトとテストが使う中身
  bundleOpenapi,
};
