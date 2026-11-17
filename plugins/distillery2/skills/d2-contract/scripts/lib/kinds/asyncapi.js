'use strict';

/**
 * kinds/asyncapi.js — 契約の種類 `asyncapi` (メッセージ)。
 *
 * 正本: contracts/asyncapi/asyncapi.yaml。まとめ: generated/asyncapi.bundle.yaml (ref-parser。operation.channel は参照のまま残す)。
 * 機能ごとの切り出し: generated/slices/<slug>/contract-slice.json の `asyncapi`。
 * 契約テストと契約からのコードは、担当が書く (0.5.0。プラグインは作らない)。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const G = require('../contractGraph');
const C = require('../contractsDir');

const BUNDLE = 'asyncapi.bundle.yaml';
const REDOCLY_TIMEOUT = 120000;


const indexCache = new WeakMap();
function indexOf(bundle) {
  if (!bundle) return new Map();
  if (!indexCache.has(bundle)) indexCache.set(bundle, G.operations(bundle, 'asyncapi'));
  return indexCache.get(bundle);
}

function bundleAsyncapi(entry) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-asyncapi-'));
  try {
    const output = path.join(temp, 'asyncapi.json');
    try {
      execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'bundleAsyncapi.js'), entry, output],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: REDOCLY_TIMEOUT, maxBuffer: 8 * 1024 * 1024 });
    } catch (e) {
      throw new Error(`AsyncAPI bundle failed. Install @apidevtools/json-schema-ref-parser@14.2.1 or set ASYNCAPI_REF_PARSER. ${e.stderr || e.message}`);
    }
    return JSON.parse(fs.readFileSync(output, 'utf8'));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

/** 正本を読んでまとめる (参照が解決できなければ投げる) */
function load(contractsDir, contract) {
  const entry = path.join(contractsDir, contract.source);
  C.requireThat(fs.existsSync(entry), `Missing asyncapi source: ${contract.source}`);
  const bundle = bundleAsyncapi(entry);
  G.assertResolvable(bundle, 'asyncapi');
  return bundle;
}

/** message の名前を、その message を扱う operation に解決してから切り出す */
function sliceOf(bundle, messages) {
  if (!bundle || !messages.length) return null;
  const index = indexOf(bundle);
  const { ids } = G.operationsForMessages(bundle, index, messages);
  return G.slice(bundle, index, ids.sort(), 'asyncapi');
}

module.exports = {
  type: 'asyncapi',
  ucIndexKey: 'messages',
  elementLabel: 'message',
  source: 'asyncapi/asyncapi.yaml',
  compiledBy: 'compileContracts',
  bundleFile: BUNDLE,
  load,
  readBundle: contractsDir => C.readBundle(contractsDir, BUNDLE),
  missingBundle: `${BUNDLE} が無い。compileContracts を先に実行`,
  elementIds: bundle => Object.keys((bundle && bundle.components && bundle.components.messages) || {}),
  missingElement: id => `message ${id} は asyncapi.bundle の components.messages に存在しない`,
  slice: {
    file: 'contract-slice.json',
    always: true, // 契約が無くても切り出しに null のキーを出す (0.4.0 までの形)
    build: sliceOf,
  },
  // 関与ティア: カタログの提供するティアと使うティア
  tiers: contract => [contract.provider, ...(contract.consumers || [])],
  // 契約の要素を提供するティア: カタログの provider
  providerTiers: contract => [contract.provider].filter(Boolean),
  bundleAsyncapi,
};
