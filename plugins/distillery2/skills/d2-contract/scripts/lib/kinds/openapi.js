'use strict';

/**
 * kinds/openapi.js — 契約の種類 `openapi` (HTTP の API)。
 *
 * 正本: contracts/openapi/openapi.yaml (分割できる)。まとめ: generated/openapi.bundle.yaml (redocly)。
 * 機能ごとの切り出し: generated/slices/<slug>/contract-slice.json の `openapi` と `fixtures`。
 * 契約から作るもの:
 *  - 契約テスト (提供するティアの組が typescript のとき: vitest + supertest + ajv の <operationId>.test.ts)
 *  - 使う側のスタブ packages/contracts/<id>/stubs/<operationId>.<status>.json (言語を問わない)
 *  - 契約からのコード (使うティアの組が typescript のとき: types.ts / client.ts / server.ts / test-headers.json。genApiClient.js)
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const G = require('../contractGraph');
const C = require('../contractsDir');
const U = require('../genUtil');
const P = require('../kindProfiles');
const { resolveDep } = require('../../../../d2-common/scripts/lib/resolveDep');

const BUNDLE = 'openapi.bundle.yaml';
const REDOCLY_TIMEOUT = 120000;

const posixRel = (fromDir, to) => path.posix.relative(fromDir, to);
const json = v => JSON.stringify(v);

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

/** response の status に対応する JSON Schema (content から) を取り出す。無ければ null。 */
function responseSchema(doc, resp) {
  const r = G.object(resp) && resp.$ref ? G.resolve(doc, resp.$ref) : resp;
  if (!G.object(r) || !G.object(r.content)) return null;
  const media = r.content['application/json'] || r.content['application/problem+json'] || Object.values(r.content)[0];
  return G.object(media) && media.schema ? media.schema : null;
}

/** ajv に渡す検証スキーマ。$ref 解決のため components を同梱する。 */
function ajvSchema(schema, componentsRef) {
  return Object.assign({}, schema, { components: { __ref: componentsRef } });
}

function sendClause(reqExample) { return reqExample ? `\n      .send(${json(reqExample.value)})` : ''; }

/**
 * 要求ヘッダの重ね方 (文書 / operation の `x-test-headers` → request example の `x-headers` → `x-test-requests[名前].headers`) は
 * contractGraph.testHeaders に置く (validateUcIndex の「区別できない例」の検査と同じ結果にするため)。
 * 生成される契約テストは認証情報を送れなかった (0.1.10 ④-3 / 0.1.13 ④-3) ので、契約側でテスト用の値を宣言できるようにする。
 */
function setClause(headers) {
  return headers.map(([k, v]) => `\n      .set(${json(k)}, ${v === '{uuid}' ? 'randomUUID()' : json(String(v))})`).join('');
}
/** `x-test-requests[名前].fixture` があればテスト用データ名を createTestApp に渡す。無ければ従来どおり引数なし。 */
function appClause(fixture) { return fixture ? `createTestApp({ fixture: ${json(fixture)} })` : 'createTestApp()'; }

function openapiTest(op, entry, doc, testRel, componentsVar) {
  const method = entry.method.toLowerCase();
  const title = `${op} (${entry.method} ${entry.path})`;
  const blocks = [];
  for (const c of G.contractTestCases(entry, doc)) {
    if (c.todo) { blocks.push(`  it.todo('${c.todo}');`); continue; }
    const { status, request, reqExample } = c;
    const call = `const res = await request(app).${method}(${JSON.stringify(request.url)})${setClause(request.headers)}${sendClause(reqExample)};`;
    if (!c.hasContent) {
      blocks.push(`  it('responds ${status} (no body)', async () => {
    const app = await ${appClause(request.fixture)};
    ${call}
    expect(res.status).toBe(${Number(status)});
  });`);
      continue;
    }
    const schema = responseSchema(doc, entry.operation.responses[status]);
    const validateExpr = schema
      ? `\n    const validate = ajv.compile(${json(ajvSchema(schema, componentsVar))});\n    expect(validate(res.body) || ajv.errorsText(validate.errors)).toBe(true);`
      : '';
    // エラー応答 (4xx / 5xx) の例に code があれば、返し分け (同じ status の 409 が 2 つ など) を code で確かめる
    const code = Number(status) >= 400 && c.response && typeof c.response === 'object' && typeof c.response.code === 'string' ? c.response.code : null;
    const codeExpr = code ? `\n    expect(res.body.code).toBe(${json(code)});` : '';
    // x-test-requests[名前].expect の項目を例の値で確かめる (同じ status の返し分け。code は上で確かめるので重ねない)
    const tr = G.testRequestFor(entry.operation, c.name);
    const fields = tr && Array.isArray(tr.expect) ? tr.expect.filter((f) => !(code && f === 'code')) : [];
    const expectExpr = fields.map((f) => `\n    expect(res.body[${json(f)}]).toEqual(${json(c.response && typeof c.response === 'object' ? c.response[f] : undefined)});`).join('');
    blocks.push(`  it('responds ${status} (example: ${c.name})', async () => {
    const app = await ${appClause(request.fixture)};
    ${call}
    expect(res.status).toBe(${Number(status)});${validateExpr}${codeExpr}${expectExpr}
  });`);
  }
  return `describe('${title}', () => {\n${blocks.join('\n')}\n});`;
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

/** 契約テスト (提供するティアの組ごと) */
const tests = {
  typescript: {
    file: (providerDir, op) => path.posix.join(providerDir, 'test', 'contract', `${op}.test.ts`),
    build({ op, entry, bundle, providerDir, head, componentsJson }) {
      const testRel = this.file(providerDir, op);
      const appImport = posixRel(path.posix.dirname(testRel), path.posix.join(providerDir, 'src', 'test-app'));
      const body = openapiTest(op, entry, bundle, testRel, 'components');
      // 例ごとに createTestApp が作る一時 DB を、例の後に閉じる (テストが起動したものはテストが破棄する)。
      // 閉じる口は test-app の closeTestApps (createTestApp が自分で作ったものだけを閉じる。結線の契約は packages/test-support/README.md)。
      // 全部が it.todo のファイルは createTestApp を呼ばないので、import も後始末も出さない
      const opensApp = body.includes('createTestApp(');
      return `${head}
import { describe, it, expect${opensApp ? ', afterEach' : ''} } from 'vitest';
import request from 'supertest';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
${body.includes('randomUUID()') ? "import { randomUUID } from 'node:crypto';\n" : ''}import { createTestApp${opensApp ? ', closeTestApps' : ''} } from '${appImport}';

const components = ${componentsJson};
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
${opensApp ? '\nafterEach(async () => {\n  await closeTestApps();\n});\n' : ''}
${body}
`.replace(/\{"__ref":"components"\}/g, 'components');
    },
  },
};

/** 契約からのコード (使うティアの組ごと)。typescript は genApiClient.js の型・クライアント・経路の表 */
const codegen = {
  typescript: {
    outputs: ['(client|server|types)\\.ts$', 'test-headers\\.json$'],
    // genApiClient.js は compileContracts.js (この表を回す側) を読むので、ここでは呼ぶ時に読む
    files: ({ bundle, contract, head }) => require('../../genApiClient').buildFiles({ bundle, contract, head }),
  },
};

/**
 * 契約テスト・スタブ・契約からのコードを ctx.files に足す (genContractTests.js が回す)。
 * ctx: { dir, config, contract, head, outRoot, ucRow, files, owns, unsupported }
 */
function generate(ctx) {
  const { dir, config, contract, head, outRoot, ucRow, files } = ctx;
  const bundle = C.readBundle(dir, BUNDLE);
  if (!bundle) throw new Error('openapi.bundle.yaml が無い。compileContracts を先に実行');
  const index = indexOf(bundle);
  const providerDir = U.tierDir(config, contract.provider);
  const test = P.testsFor(module.exports, config, contract.provider);
  if (!test) ctx.unsupported.push({ contract: contract.id, type: 'openapi', what: 'tests', profile: P.profileNameOfTier(config, contract.provider) });
  const componentsJson = json({ schemas: bundle.components?.schemas || {} });
  let ops = [...index.keys()];
  // UC 指定でも、すでに生成済みの他 UC の契約テストは作り直す: テストは共有の型 (components) と契約の版 (basis) を埋め込むので、
  // この UC が型を足すと他 UC のテストが古くなり、main の生成物の鮮度の検査 (--check) が落ちる (0.3.0 の実地確認)。
  // まだ生成していない UC のテストは作らない (その UC の契約の段で作る)。
  // 生成済み = この生成器の印を持つファイル (同じ名前の手書きのテストは作り直さない)
  const generated = o => Boolean(test) && ctx.owns(path.join(outRoot, test.file(providerDir, o)));
  if (ucRow) ops = ops.filter(o => ucRow.operations.includes(o) || generated(o));
  ops.sort();
  for (const op of ops) {
    const entry = index.get(op);
    if (test) files.set(test.file(providerDir, op), test.build({ op, entry, bundle, providerDir, head, componentsJson }));
    // consumer stubs: status ごとに最初の response example
    const ex = G.operationExamples(entry, bundle);
    for (const [status, r] of Object.entries(ex.responses)) {
      if (!r.examples.length) continue;
      const stubRel = path.posix.join('packages', 'contracts', contract.id, 'stubs', `${op}.${status}.json`);
      files.set(stubRel, U.jsonDet(r.examples[0].value));
    }
  }
  // 契約からのコード (型・経路・クライアント) は UC 横断で全 operation から作る (UC 絞り込みは operation 別テスト・stub にだけ効かせる。
  // UC で縮めると先に作った UC 分が消えるため。Finding: 消費側クライアントが v2 で生成されない件)。
  for (const { impl } of P.codegensFor(module.exports, config, [contract.provider, ...(contract.consumers || [])], contract, ctx.unsupported)) {
    for (const [rel, text] of impl.files({ bundle, contract, head })) files.set(rel, text);
  }
}

module.exports = {
  type: 'openapi',
  ucIndexKey: 'operations',
  elementLabel: 'operation',
  source: 'openapi/openapi.yaml',
  compiledBy: 'compileContracts',
  generatedBy: 'genContractTests',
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
  outputs: { tier: ['test\\/contract\\/'], package: ['stubs\\/'] },
  testPerElement: true, // 契約テストは operation ごとに 1 ファイル
  tests,
  codegen,
  generate,
  // スクリプトとテストが使う中身
  bundleOpenapi, openapiTest,
};
