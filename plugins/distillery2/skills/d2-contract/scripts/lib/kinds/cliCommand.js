'use strict';

/**
 * kinds/cliCommand.js — 契約の種類 `cli-command` (コマンドの契約。0.5.0)。
 *
 * 正本: contracts/cli/ の下の YAML。入口 (カタログの source) に `schema_version: distillery2.cli-command/v1` と `commands[]` を書く。
 *   分割するときは入口の `command_files` に、入口からの相対パスを並べる (各ファイルは `commands[]` だけを持つ)。
 *   必須はコマンドの `name`・`tier` (提供するティア)・`exit_codes[].code` だけ。ほかのキー (規約・引数・出力の説明など) は検査せずにそのまま残す。
 * まとめ: generated/cli-command.bundle.yaml。機能ごとの切り出し: generated/slices/<slug>/contract-slice.json の `cli-command`
 *   (カタログにこの種類の契約があるときだけキーを出す)。
 * 契約テスト: <コマンドの tier のフォルダ>/test/contract/<コマンドの ID>.test.mjs。Node の標準のテストランナー (node:test) が
 *   コマンドを子プロセスで起動し、例 (`x-test-examples`) の終了コード・標準出力・標準エラーを照合する (提供するティアの言語を問わない)。
 *   提供するティアの組が typescript のときは、その組の契約テストのコマンド (vitest) が拾う <コマンドの ID>.test.ts にする。
 *   照合の本文は 2 つの版で同じもの (testText) を使い、テストランナーの違いは先頭の数行 (RUNNERS) だけに置く。
 */

const fs = require('node:fs');
const path = require('node:path');
const C = require('../contractsDir');
const U = require('../genUtil');
const P = require('../kindProfiles');
const { parseYaml } = require('../../../../d2-common/scripts/lib/yaml');

const BUNDLE = 'cli-command.bundle.yaml';
const ENTRY_VERSION = 'distillery2.cli-command/v1';
// コマンドの ID は契約テストのファイル名になる
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const EXAMPLE_KEYS = ['description', 'args', 'env', 'stdin', 'files', 'timeout_seconds', 'expect'];
const EXPECT_KEYS = ['exit_code', 'stdout', 'stderr'];
const MATCHER_KEYS = ['equals', 'contains_lines', 'matches'];

const object = C.object;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const assert = (ok, msg) => { if (!ok) throw new Error(`cli-command: ${msg}`); };
const text = v => typeof v === 'string' && v.length > 0;
const exitCode = v => Number.isInteger(v) && v >= 0 && v <= 255;
const json = v => JSON.stringify(v);

/** コマンドの ID。`id` があればそれ、無ければ `name` */
const idOf = cmd => (cmd.id !== undefined ? cmd.id : cmd.name);

function read(file) {
  assert(fs.existsSync(file) && !fs.lstatSync(file).isSymbolicLink(), `missing or symlink: ${file}`);
  return parseYaml(fs.readFileSync(file, 'utf8'));
}

/** 検査と生成に使う最小限の項目だけを確かめる (知らないキーは誤りにしない) */
function validateCommands(commands) {
  const ids = new Set();
  commands.forEach((cmd, i) => {
    assert(object(cmd), `commands[${i}]: mapping で書く`);
    assert(text(cmd.name), `commands[${i}]: name (コマンドの名前) が要る`);
    if (cmd.id !== undefined) assert(typeof cmd.id === 'string' && ID_RE.test(cmd.id), `${cmd.name}: id は英数字と . _ - (先頭は英数字)`);
    else assert(ID_RE.test(cmd.name), `${cmd.name}: 名前をファイル名にできない。id (英数字と . _ -) を足す`);
    const id = idOf(cmd);
    assert(!ids.has(id), `コマンドの ID が重なる: ${id}`);
    ids.add(id);
    assert(text(cmd.tier), `${id}: tier (提供するティア) が要る`);
    assert(Array.isArray(cmd.exit_codes) && cmd.exit_codes.length > 0, `${id}: exit_codes (終了コード) が要る`);
    const codes = new Set();
    for (const e of cmd.exit_codes) {
      assert(object(e) && (exitCode(e.code) || text(e.code)), `${id}: exit_codes[].code は 0〜255 の整数か、説明の文字列`);
      if (exitCode(e.code)) { assert(!codes.has(e.code), `${id}: 終了コード ${e.code} が重なる`); codes.add(e.code); }
    }
    if (cmd.consumers !== undefined) assert(Array.isArray(cmd.consumers) && cmd.consumers.every(text), `${id}: consumers はティアの名前の配列`);
    const tc = cmd['x-test-command'];
    if (tc !== undefined) assert(text(tc) || (Array.isArray(tc) && tc.length > 0 && tc.every(text)), `${id}: x-test-command は文字列か、文字列の配列`);
    if (cmd['x-test-examples'] !== undefined) assert(object(cmd['x-test-examples']), `${id}: x-test-examples は例の名前 → 例の mapping`);
  });
}

/** 正本 (入口と分割ファイル) を読んでまとめる */
function load(contractsDir, contract) {
  const entry = path.join(contractsDir, contract.source);
  C.requireThat(fs.existsSync(entry), `Missing cli-command source: ${contract.source}`);
  const doc = read(entry);
  assert(object(doc) && doc.schema_version === ENTRY_VERSION, `unsupported cli-command entry (need schema_version: ${ENTRY_VERSION})`);
  const commands = [];
  const add = (list, where) => {
    assert(Array.isArray(list), `${where}: commands は配列`);
    commands.push(...list);
  };
  if (doc.commands !== undefined) add(doc.commands, contract.source);
  const parts = doc.command_files === undefined ? [] : doc.command_files;
  assert(Array.isArray(parts) && parts.every(text), 'command_files は入口からの相対パスの配列');
  assert(new Set(parts).size === parts.length, 'command_files に同じファイルが 2 回ある');
  for (const rel of parts) {
    assert(!path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..'), `command_files は入口のフォルダの中の相対パス: ${rel}`);
    const part = read(path.join(path.dirname(entry), rel));
    // 分割ファイルのほかのキーは、まとめに入らずに黙って落ちるので誤りにする (規約などは入口に書く)
    assert(object(part) && Object.keys(part).every(k => k === 'commands'), `${rel}: 分割ファイルに書けるのは commands だけ`);
    add(part.commands, rel);
  }
  validateCommands(commands);
  const bundle = { ...doc, commands };
  delete bundle.command_files;
  return bundle;
}

const commandOf = (bundle, id) => ((bundle && bundle.commands) || []).find(c => idOf(c) === id);

function matcherProblems(label, m) {
  if (typeof m === 'string') return [];
  if (!object(m)) return [`${label}: 文字列 (完全一致) か、equals / contains_lines / matches を持つ mapping`];
  const out = [];
  const keys = Object.keys(m);
  for (const k of keys) if (!MATCHER_KEYS.includes(k)) out.push(`${label}.${k}: 知らない項目 (equals / contains_lines / matches のどれか)`);
  if (!keys.some(k => MATCHER_KEYS.includes(k))) out.push(`${label}: equals / contains_lines / matches のどれかが要る`);
  if (own(m, 'equals') && typeof m.equals !== 'string') out.push(`${label}.equals: 文字列`);
  if (own(m, 'contains_lines') && !(Array.isArray(m.contains_lines) && m.contains_lines.length && m.contains_lines.every(l => typeof l === 'string'))) out.push(`${label}.contains_lines: 行の文字列の配列`);
  if (own(m, 'matches')) {
    if (typeof m.matches !== 'string') out.push(`${label}.matches: 正規表現の文字列`);
    else { try { new RegExp(m.matches.replace(/\{(root|workdir)\}/g, 'x'), 'm'); } catch (e) { out.push(`${label}.matches: 正規表現として読めない (${e.message})`); } }
  }
  return out;
}

/** 例 (`x-test-examples`) の形の誤り。書き間違いで条件が黙って使われなくなるのを止める */
function exampleProblems(cmd) {
  const examples = object(cmd['x-test-examples']) ? cmd['x-test-examples'] : {};
  const out = [];
  const scalar = v => ['string', 'number', 'boolean'].includes(typeof v);
  for (const [name, ex] of Object.entries(examples)) {
    if (!object(ex)) { out.push(`${name}: 値は args / env / stdin / files / expect を持つ mapping`); continue; }
    for (const k of Object.keys(ex)) if (!EXAMPLE_KEYS.includes(k)) out.push(`${name}.${k}: 知らない項目 (${EXAMPLE_KEYS.join(' / ')} のどれか)`);
    if (own(ex, 'args') && !(Array.isArray(ex.args) && ex.args.every(scalar))) out.push(`${name}.args: 引数の配列 (文字列・数値・真偽値)`);
    if (own(ex, 'env') && !(object(ex.env) && Object.values(ex.env).every(v => v === null || scalar(v)))) out.push(`${name}.env: 変数名 → 値の mapping (null はその変数を消す)`);
    if (own(ex, 'stdin') && typeof ex.stdin !== 'string') out.push(`${name}.stdin: 文字列`);
    if (own(ex, 'timeout_seconds') && !(typeof ex.timeout_seconds === 'number' && ex.timeout_seconds > 0)) out.push(`${name}.timeout_seconds: 正の数`);
    if (own(ex, 'files')) {
      if (!object(ex.files)) out.push(`${name}.files: 相対パス → 中身の mapping`);
      else for (const [rel, f] of Object.entries(ex.files)) {
        if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) out.push(`${name}.files.${rel}: 一時フォルダの中の相対パス`);
        const ok = typeof f === 'string' || (object(f) && typeof f.content === 'string' && Object.keys(f).every(k => ['content', 'mode'].includes(k))
          && (f.mode === undefined || (typeof f.mode === 'string' && /^[0-7]{3,4}$/.test(f.mode))));
        if (!ok) out.push(`${name}.files.${rel}: 中身の文字列か、{ content, mode } (mode は "755" の形の文字列)`);
      }
    }
    if (!object(ex.expect)) { out.push(`${name}.expect: 期待する結果 (exit_code と、stdout / stderr) が要る`); continue; }
    for (const k of Object.keys(ex.expect)) if (!EXPECT_KEYS.includes(k)) out.push(`${name}.expect.${k}: 知らない項目 (${EXPECT_KEYS.join(' / ')} のどれか)`);
    if (!exitCode(ex.expect.exit_code)) out.push(`${name}.expect.exit_code: 0〜255 の整数が要る`);
    for (const k of ['stdout', 'stderr']) if (own(ex.expect, k)) out.push(...matcherProblems(`${name}.expect.${k}`, ex.expect[k]));
  }
  return out;
}

const sorted = v => (Array.isArray(v) ? v.map(sorted) : object(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v);

/**
 * 機能が使うコマンドの検査。返すのは誤りの文 (機能の名前は呼び出し側が前に付ける)。
 *  - 起動するコマンド (`x-test-command`) と例 (`x-test-examples`) があること
 *  - 宣言した整数の終了コードごとに例が 1 つ以上あること (終了コードに `x-test-required: false` を書いたものを除く。契約テストで起こせない内部の失敗など)
 *  - 例の終了コードが exit_codes にあること (exit_codes に説明の文字列の code があれば、どの整数でも通す)
 *  - 例の形が正しいこと、同じ入力で期待する結果が違う例が無いこと
 */
function checkUse(bundle, id) {
  const cmd = commandOf(bundle, id);
  const errors = [];
  if (cmd['x-test-command'] === undefined) errors.push(`command ${id} に x-test-command (契約テストが起動するコマンド) がない`);
  const examples = object(cmd['x-test-examples']) ? cmd['x-test-examples'] : {};
  const names = Object.keys(examples);
  if (!names.length) errors.push(`command ${id} に例 (x-test-examples) がない — examples 必須`);
  for (const p of exampleProblems(cmd)) errors.push(`command ${id} の x-test-examples の ${p}`);
  const valid = names.filter(n => object(examples[n]) && object(examples[n].expect) && exitCode(examples[n].expect.exit_code));
  const declared = cmd.exit_codes.filter(e => exitCode(e.code));
  const open = cmd.exit_codes.some(e => !exitCode(e.code));
  const used = new Set(valid.map(n => examples[n].expect.exit_code));
  if (names.length) for (const e of declared) {
    if (e['x-test-required'] === false || used.has(e.code)) continue;
    errors.push(`command ${id} の終了コード ${e.code} に例がない (x-test-examples) — examples 必須`);
  }
  if (!open) for (const n of valid) {
    const code = examples[n].expect.exit_code;
    if (!declared.some(e => e.code === code)) errors.push(`command ${id} の例 "${n}" の終了コード ${code} が exit_codes に無い`);
  }
  const seen = new Map();
  for (const n of valid) {
    const ex = examples[n];
    const key = json(sorted({ args: ex.args || [], env: ex.env || {}, stdin: ex.stdin === undefined ? '' : ex.stdin, files: ex.files || {} }));
    for (const prev of seen.get(key) || []) {
      if (json(sorted(examples[prev].expect)) !== json(sorted(ex.expect))) {
        errors.push(`command ${id} の例 "${prev}" と "${n}" は同じ入力 (引数・環境変数・標準入力・事前に置くファイル) なのに期待する結果が違うので区別できない`);
      }
    }
    seen.set(key, [...(seen.get(key) || []), n]);
  }
  return errors;
}

/** 機能が使うコマンドと、入口の規約 (commands 以外のキー) を切り出す */
function sliceOf(bundle, ids) {
  if (!bundle || !ids.length) return null;
  for (const id of ids) C.requireThat(commandOf(bundle, id), `Unknown cli-command command: ${id}`);
  return { ...bundle, commands: bundle.commands.filter(c => ids.includes(idOf(c))) };
}

/** 関与ティア: 機能が使うコマンドの tier (提供するティア) と、コマンドの consumers (呼ぶティア) */
function tiers(contract, ids, { contractsDir }) {
  const bundle = C.readBundle(contractsDir, BUNDLE);
  if (!bundle) throw new Error(`${BUNDLE} が無い。compileContracts を先に実行`);
  const out = [];
  for (const id of ids) {
    const cmd = commandOf(bundle, id);
    if (!cmd) throw new Error(`command ${id} は cli-command.bundle に存在しない`);
    out.push(cmd.tier, ...(cmd.consumers || []));
  }
  return out;
}

/**
 * テストランナーごとの違い。本文 (testText) は、ここが定義する test / each / equal / ok だけを使う。
 *  - each(名前, 打ち切りのミリ秒, 本体): 例 1 つ分のテストを登録する
 *  - equal(実際, 期待, 説明) / ok(真偽, 説明): 照合
 */
const RUNNERS = {
  node: {
    prelude: '',
    module: 'node:test',
    imports: "import assert from 'node:assert/strict';\nimport { test } from 'node:test';",
    adapter: [
      'const each = (name, timeoutMs, fn) => test(name, { timeout: timeoutMs }, fn);',
      'const equal = (actual, expected, message) => assert.equal(actual, expected, message);',
      'const ok = (value, message) => assert.ok(value, message);',
    ].join('\n'),
  },
  vitest: {
    // 生成した本文は型の注記を持たない (node:test の版と同じ本文を使うため)。型の検査から外す
    prelude: '// @ts-nocheck\n',
    module: 'vitest',
    imports: "import { expect, test } from 'vitest';",
    adapter: [
      'const each = (name, timeoutMs, fn) => test(name, fn, timeoutMs);',
      'const equal = (actual, expected, message) => expect(actual, message).toBe(expected);',
      'const ok = (value, message) => expect(Boolean(value), message).toBe(true);',
    ].join('\n'),
  },
};

/** 契約テストの本文。例が無いコマンドは todo にする。runner は RUNNERS の 1 つ */
function testText({ cmd, tierDir, head }, runner) {
  const id = idOf(cmd);
  const examples = object(cmd['x-test-examples']) ? cmd['x-test-examples'] : {};
  const tc = cmd['x-test-command'];
  const todo = tc === undefined ? 'x-test-command (契約テストが起動するコマンド) を追加する'
    : !Object.keys(examples).length ? 'x-test-examples (例) を追加する' : null;
  if (todo) return `${head}\n${runner.prelude}import { test } from '${runner.module}';\n\ntest.todo(${json(`${id} — ${todo}`)});\n`;
  const command = Array.isArray(tc) ? tc : [tc];
  const rootRel = path.posix.relative(path.posix.join(tierDir, 'test', 'contract'), '.') || '.';
  return `${head}
${runner.prelude}${runner.imports}
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

${runner.adapter}

// リポのルート (このファイルは <ティアのフォルダ>/test/contract/ にある)
const root = resolve(dirname(fileURLToPath(import.meta.url)), ${json(rootRel)});
const id = ${json(id)};
const command = ${json(command)};
const examples = ${JSON.stringify(examples, null, 2)};

const escapeRe = (s) => s.replace(/[.*+?^$(){}|[\\]\\\\]/g, '\\\\$&');
// {root} はリポのルート、{workdir} は例ごとの一時フォルダ (コマンドの作業フォルダ) に置き換える
const fill = (s, vars, map = (v) => v) => String(s).replace(/\\{(root|workdir)\\}/g, (_, k) => map(vars[k]));

function check(label, actual, expected, vars) {
  if (expected === undefined) return;
  const e = typeof expected === 'string' ? { equals: expected } : expected;
  if (e.equals !== undefined) equal(actual, fill(e.equals, vars), label);
  if (e.contains_lines !== undefined) {
    const lines = actual.split('\\n');
    for (const line of e.contains_lines) ok(lines.includes(fill(line, vars)), label + ': 行が無い: ' + fill(line, vars) + '\\n--- 実際\\n' + actual);
  }
  if (e.matches !== undefined) ok(new RegExp(fill(e.matches, vars, escapeRe), 'm').test(actual), label + ': 正規表現に合わない: ' + e.matches + '\\n--- 実際\\n' + actual);
}

for (const [name, ex] of Object.entries(examples)) {
  // 打ち切りは、コマンドの打ち切り (例の timeout_seconds。既定 60 秒) に後始末の分を足す
  each(id + ' (example: ' + name + ')', (ex.timeout_seconds ?? 60) * 1000 + 10000, () => {
    const workdir = realpathSync(mkdtempSync(join(tmpdir(), 'd2-cli-')));
    const vars = { root, workdir };
    try {
      for (const [rel, file] of Object.entries(ex.files ?? {})) {
        const target = join(workdir, rel);
        const spec = typeof file === 'string' ? { content: file } : file;
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, fill(spec.content, vars));
        if (spec.mode) chmodSync(target, Number.parseInt(spec.mode, 8));
      }
      const env = { ...process.env };
      for (const [k, v] of Object.entries(ex.env ?? {})) {
        if (v === null) delete env[k];
        else env[k] = fill(v, vars);
      }
      const argv = [...command, ...(ex.args ?? [])].map((a) => fill(a, vars));
      // パスの形 (/ を含む) ならリポのルートから解決し、名前だけなら PATH から探す
      const bin = argv[0].includes('/') ? resolve(root, argv[0]) : argv[0];
      const r = spawnSync(bin, argv.slice(1), {
        cwd: workdir,
        env,
        input: ex.stdin === undefined ? '' : fill(ex.stdin, vars),
        encoding: 'utf8',
        timeout: (ex.timeout_seconds ?? 60) * 1000,
      });
      equal(r.error, undefined, '起動できない: ' + bin);
      const shown = '\\n--- stdout\\n' + r.stdout + '\\n--- stderr\\n' + r.stderr;
      equal(r.status, ex.expect.exit_code, '終了コード' + shown);
      check('stdout', r.stdout, ex.expect.stdout, vars);
      check('stderr', r.stderr, ex.expect.stderr, vars);
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });
}
`;
}

const nodeTest = ctx => testText(ctx, RUNNERS.node);
const vitestTest = ctx => testText(ctx, RUNNERS.vitest);

/**
 * 契約テスト (提供するティアの組ごと)。
 *  - '*': 言語を問わない。node:test の .test.mjs (bash の組は、これを回すコマンドを既定に持つ。組なしの言語は機械チェックの ADR に書く)
 *  - typescript: その組の契約テストのコマンド (vitest。test/contract の .test.ts を拾う) で回る形
 */
const tests = {
  '*': {
    file: (tierDir, id) => path.posix.join(tierDir, 'test', 'contract', `${id}.test.mjs`),
    build: nodeTest,
  },
  typescript: {
    file: (tierDir, id) => path.posix.join(tierDir, 'test', 'contract', `${id}.test.ts`),
    build: vitestTest,
  },
};

/**
 * 契約の要素を提供するティアの一覧: カタログの provider と、コマンドごとの tier。
 * まとめ (generated) があればそれを、無ければ正本を読む。どちらも読めなければカタログの provider だけ (骨格の前)
 */
function providerTiers(contract, { contractsDir }) {
  let bundle = null;
  try { bundle = C.readBundle(contractsDir, BUNDLE) || load(contractsDir, contract); } catch { bundle = null; }
  const tiers = [contract.provider, ...((bundle && bundle.commands) || []).map(c => c && c.tier)];
  return [...new Set(tiers.filter(text))];
}

/** 契約テストを ctx.files に足す (genContractTests.js が回す)。提供するティアはコマンドごとの tier */
function generate(ctx) {
  const { dir, config, head, outRoot, ucRow, files } = ctx;
  const bundle = C.readBundle(dir, BUNDLE);
  if (!bundle) throw new Error(`${BUNDLE} が無い。compileContracts を先に実行`);
  // 契約テストの版は、コマンドを提供するティアの組で決まる
  const testOf = cmd => P.testsFor(module.exports, config, cmd.tier);
  const fileOf = cmd => testOf(cmd).file(U.tierDir(config, cmd.tier), idOf(cmd));
  let commands = [...bundle.commands];
  // UC 指定では、その UC のコマンドと、すでに生成済みのコマンドの契約テストだけを作る (openapi と同じ決まり)
  if (ucRow) commands = commands.filter(c => ucRow.commands.includes(idOf(c)) || ctx.owns(path.join(outRoot, fileOf(c))));
  commands.sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));
  for (const cmd of commands) {
    const problems = exampleProblems(cmd);
    if (problems.length) throw new Error(`command ${idOf(cmd)} の x-test-examples の誤り: ${problems.join(' / ')}`);
    files.set(fileOf(cmd), testOf(cmd).build({ cmd, tierDir: U.tierDir(config, cmd.tier), head }));
  }
}

module.exports = {
  type: 'cli-command',
  ucIndexKey: 'commands',
  elementLabel: 'command',
  source: 'cli/cli-commands.yaml',
  compiledBy: 'compileContracts',
  generatedBy: 'genContractTests',
  bundleFile: BUNDLE,
  load,
  readBundle: contractsDir => C.readBundle(contractsDir, BUNDLE),
  missingBundle: `${BUNDLE} が無い。compileContracts を先に実行`,
  elementIds: bundle => ((bundle && bundle.commands) || []).map(idOf),
  missingElement: id => `command ${id} は cli-command.bundle に存在しない`,
  definition: commandOf,
  checkUse,
  slice: { file: 'contract-slice.json', always: false, build: sliceOf },
  tiers,
  providerTiers,
  outputs: { tier: ['test\\/contract\\/'] },
  testPerElement: true, // 契約テストはコマンドごとに 1 ファイル
  tests,
  codegen: {},
  generate,
  ENTRY_VERSION, idOf, validateCommands, exampleProblems, nodeTest, vitestTest,
};
