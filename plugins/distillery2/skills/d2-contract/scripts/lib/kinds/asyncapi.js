'use strict';

/**
 * kinds/asyncapi.js — 契約の種類 `asyncapi` (メッセージ)。
 *
 * 正本: contracts/asyncapi/asyncapi.yaml。まとめ: generated/asyncapi.bundle.yaml (ref-parser。operation.channel は参照のまま残す)。
 * 機能ごとの切り出し: generated/slices/<slug>/contract-slice.json の `asyncapi`。
 * 契約から作るもの (どれも組が typescript のとき):
 *  - 契約からのコード packages/contracts/<id>/validators.ts (validateMessage(name, payload))
 *  - 契約テスト <提供するティア>/test/contract/messages.test.ts (message の例を payload の schema で確かめる)
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const G = require('../contractGraph');
const C = require('../contractsDir');
const U = require('../genUtil');
const P = require('../kindProfiles');

const BUNDLE = 'asyncapi.bundle.yaml';
const REDOCLY_TIMEOUT = 120000;

const posixRel = (fromDir, to) => path.posix.relative(fromDir, to);
const json = v => JSON.stringify(v);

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

/** payload の schema と、例ごとのテストの本体を作る (validators と契約テストの両方が使う) */
function messagePlan(bundle) {
  const messages = bundle.components?.messages || {};
  // 共有ファイル (messages.test.ts / validators.ts) は全 message から生成する。UC で絞ると
  // 先に作った UC の message 検証が上書きで消える (Finding 3)。UC 絞り込みは OpenAPI の
  // operation 別テスト・stub にだけ効かせる。
  const names = Object.keys(messages).sort();
  const payloadSchemas = {};
  const testBlocks = [];
  for (const name of names) {
    const msg = messages[name];
    const payload = msg.payload || {};
    payloadSchemas[name] = { schema: Object.assign({}, payload, { components: '__COMPONENTS__' }) };
    const examples = G.messageExamples(msg);
    if (!examples.length) { testBlocks.push(`  it.todo('${name} — message example を追加する');`); continue; }
    for (const example of examples) {
      testBlocks.push(`  it('${name} example (${example.name}) matches payload schema', () => {
    const r = validateMessage('${name}', ${json(example.payload)});
    expect(r.valid || JSON.stringify(r.errors)).toBe(true);
  });`);
    }
  }
  return { payloadSchemas, testBlocks };
}

const validatorsRelOf = contract => path.posix.join('packages', 'contracts', contract.id, 'validators.ts');

/** 契約からのコード (使うティアの組ごと) */
const codegen = {
  typescript: {
    outputs: ['validators\\.ts$'],
    files({ bundle, contract, head }) {
      const componentsJson = json({ schemas: bundle.components?.schemas || {} });
      const { payloadSchemas } = messagePlan(bundle);
      const schemasLiteral = Object.entries(payloadSchemas)
        .map(([n, v]) => `  ${json(n)}: ${json(v.schema).replace('"__COMPONENTS__"', 'components')}`).join(',\n');
      return new Map([[validatorsRelOf(contract), `${head}
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';

const components = ${componentsJson};
const payloadSchemas: Record<string, object> = {
${schemasLiteral}
};
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);

export function validateMessage(name: string, payload: unknown): { valid: boolean; errors: unknown } {
  const schema = payloadSchemas[name];
  if (!schema) throw new Error(\`unknown message: \${name}\`);
  const validate = ajv.compile(schema);
  const valid = validate(payload) as boolean;
  return { valid, errors: validate.errors };
}
`]]);
    },
  },
};

/** 契約テスト (提供するティアの組ごと) */
const tests = {
  typescript: {
    file: providerDir => path.posix.join(providerDir, 'test', 'contract', 'messages.test.ts'),
    build({ bundle, contract, providerDir, head }) {
      const testRel = this.file(providerDir);
      const validatorsImport = posixRel(path.posix.dirname(testRel), path.posix.join('packages', 'contracts', contract.id, 'validators'));
      return `${head}
import { describe, it, expect } from 'vitest';
import { validateMessage } from '${validatorsImport}';

describe('message contract examples', () => {
${messagePlan(bundle).testBlocks.join('\n')}
});
`;
    },
  },
};

/** 契約からのコードと契約テストを ctx.files に足す (genContractTests.js が回す) */
function generate(ctx) {
  const { dir, config, contract, head, files } = ctx;
  const bundle = C.readBundle(dir, BUNDLE);
  if (!bundle) throw new Error('asyncapi.bundle.yaml が無い。compileContracts を先に実行');
  const providerDir = U.tierDir(config, contract.provider);
  for (const { impl } of P.codegensFor(module.exports, config, [contract.provider, ...(contract.consumers || [])], contract, ctx.unsupported)) {
    for (const [rel, text] of impl.files({ bundle, contract, head })) files.set(rel, text);
  }
  const test = P.testsFor(module.exports, config, contract.provider);
  if (test) files.set(test.file(providerDir), test.build({ bundle, contract, providerDir, head }));
  else ctx.unsupported.push({ contract: contract.id, type: 'asyncapi', what: 'tests', profile: P.profileNameOfTier(config, contract.provider) });
}

module.exports = {
  type: 'asyncapi',
  ucIndexKey: 'messages',
  elementLabel: 'message',
  source: 'asyncapi/asyncapi.yaml',
  compiledBy: 'compileContracts',
  generatedBy: 'genContractTests',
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
  outputs: { tier: ['test\\/contract\\/'] },
  tests,
  codegen,
  generate,
  bundleAsyncapi,
};
