'use strict';
/**
 * ciWorkflows.js — CI の定義 (.github/workflows/*.yml) の読み手 (0.5.0)
 *
 * 2 か所が同じ読み方を使う:
 *   - 基盤の受理の検査 (d2-foundation/scripts/checkFoundation.js の ci): PR で起動する定義が、一括チェックを絞らずに呼ぶこと
 *   - PR の取り込み (deliverPr.js): 「一括チェックを呼ぶ CI」が、今の先頭の commit で通っていること (CI の結果の workflow の欄と、定義の名前を照合する)
 *
 * 定義は YAML として読む (lib/yaml.js)。文字列がどこかにあるだけ (env の値・name・コメント・echo の引数) では、呼び出しに数えない。
 * 見分けないもの (シェルの静的な解析は完全にならない): `if false; then ...; fi` のような、シェルの条件で実行されない書き方。
 * 実際に走ったことは、PR の CI の結果 (deliverPr.js) で確かめる。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml } = require('./yaml');

const WORKFLOWS_DIR = '.github/workflows';
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** 呼び出しの前に置ける実行の語 (この語と、環境変数の代入と、語のオプションだけが前にあってよい) */
const RUNNERS = new Set(['node', 'npx', 'env', 'exec', 'command', 'time']);
const ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SCRIPT_RE = /^(?:\.\/)?scripts\/check\.mjs$/;
const unquote = (t) => t.replace(/^(["'])(.*)\1$/, '$2');

/**
 * シェルの 1 つのコマンド (行を && と ; で分けたもの) が、一括チェックの呼び出しか。
 * 先頭から、環境変数の代入・実行の語 (node / npx など)・そのオプションを読み飛ばし、次の語が scripts/check.mjs で、引数に --mode ci があること。
 * `echo node scripts/check.mjs --mode ci` のように、ほかのコマンドの引数に出てくるだけのものは数えない。
 * 戻り値: null (呼び出しでない) か { narrowed } (--only や --no-codegen で絞っているか)
 */
function checkCallOf(command) {
  const tokens = String(command).trim().split(/\s+/).filter(Boolean).map(unquote);
  let i = 0;
  while (i < tokens.length && (ASSIGN_RE.test(tokens[i]) || RUNNERS.has(tokens[i]) || (i > 0 && tokens[i].startsWith('-')))) i++;
  if (i >= tokens.length || !SCRIPT_RE.test(tokens[i])) return null;
  const args = tokens.slice(i + 1);
  const mode = args.indexOf('--mode');
  const isCi = (mode >= 0 && args[mode + 1] === 'ci') || args.includes('--mode=ci');
  if (!isCi) return null;
  return { narrowed: args.some((a) => /^--(only|no-codegen)(=|$)/.test(a)) };
}

/** 手順の run (複数行のシェル) の中の、一括チェックの呼び出し。コメントの行は数えない。`a || b` の b は、実行されるとは限らないので数えない */
function callsInRun(run) {
  const out = [];
  for (const line of String(run).split('\n')) {
    if (/^\s*#/.test(line)) continue;
    for (const part of line.split('||')[0].split(/&&|;/)) {
      const call = checkCallOf(part);
      if (call) out.push(call);
    }
  }
  return out;
}

/**
 * job か手順の if が、PR では動かないと読める形か。式は評価しない。はっきり読める形だけを見る:
 * false / github.event_name != 'pull_request' / pull_request 以外の出来事とだけ比べる (== 'push' など。|| でつないだ式は見ない)
 */
function skipsPullRequest(cond) {
  if (cond === false) return true;
  if (typeof cond !== 'string') return false;
  const c = cond.replace(/^\s*\$\{\{|\}\}\s*$/g, '').trim();
  if (c === 'false') return true;
  if (/github\.event_name\s*!=\s*['"]pull_request['"]/.test(c)) return true;
  return !c.includes('||') && /github\.event_name\s*==\s*['"]/.test(c) && !/github\.event_name\s*==\s*['"]pull_request/.test(c);
}

/**
 * CI の定義 (YAML として読んだもの) の job の手順 (jobs.<id>.steps[].run) のうち、一括チェックの呼び出しの数。
 * PR で動かない job と手順 (if)、落ちても CI を落とさない job と手順 (continue-on-error: true) は数えない。
 * 戻り値: { calls, narrowed } (narrowed は、--only や --no-codegen で絞った呼び出し)
 */
function checkCalls(doc) {
  let calls = 0, narrowed = 0;
  const jobs = isObject(doc) && isObject(doc.jobs) ? Object.values(doc.jobs) : [];
  const counts = (x) => isObject(x) && !skipsPullRequest(x.if) && x['continue-on-error'] !== true && x['continue-on-error'] !== 'true';
  for (const job of jobs) {
    if (!counts(job) || !Array.isArray(job.steps)) continue;
    for (const step of job.steps) {
      if (!counts(step) || typeof step.run !== 'string') continue;
      for (const call of callsInRun(step.run)) {
        calls++;
        if (call.narrowed) narrowed++;
      }
    }
  }
  return { calls, narrowed };
}

/**
 * 1 つの CI の定義を読む。
 * 戻り値: { file, name, text, pull_request, calls, narrowed, full, parse_error? }
 *   name は、GitHub が CI の結果に付ける定義の名前: 定義の name。無ければ、定義のファイルのパス (リポのルートから)
 *   full は、PR で起動し、一括チェックを絞らずに 1 回以上呼ぶ定義か
 */
function describeWorkflow(file, text) {
  let doc = null, parseError = null;
  try { doc = parseYaml(text) || {}; } catch (e) { parseError = e.message; }
  const on = isObject(doc) ? doc.on : null;
  const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on.map(String) : isObject(on) ? Object.keys(on) : [];
  const pullRequest = events.includes('pull_request');
  const c = checkCalls(doc);
  const name = isObject(doc) && typeof doc.name === 'string' && doc.name.trim() ? doc.name.trim() : file;
  return { file, name, text, pull_request: pullRequest, ...c, full: pullRequest && c.calls - c.narrowed >= 1, ...(parseError ? { parse_error: parseError } : {}) };
}

/** 作業ツリーの CI の定義 (.github/workflows/*.yml) を、ファイル名の順に読む */
function readWorkflows(root) {
  const dir = path.join(root, WORKFLOWS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).sort()
    .map((name) => describeWorkflow(`${WORKFLOWS_DIR}/${name}`, fs.readFileSync(path.join(dir, name), 'utf8')));
}

/** commit の中の CI の定義を読む (PR の CI は、PR の先頭の commit の定義で動く)。commit が読めなければ null */
function readWorkflowsAt(root, rev) {
  const ls = spawnSync('git', ['-c', 'core.quotepath=off', 'ls-tree', '--name-only', `${rev}:${WORKFLOWS_DIR}`], { cwd: root, encoding: 'utf8' });
  if (ls.status !== 0) {
    // 定義のフォルダが無い commit は、定義 0 件。commit そのものが読めなければ null
    const ok = spawnSync('git', ['rev-parse', '--verify', '-q', `${rev}^{commit}`], { cwd: root, encoding: 'utf8' }).status === 0;
    return ok ? [] : null;
  }
  const out = [];
  for (const name of ls.stdout.split('\n').filter((n) => /\.ya?ml$/.test(n)).sort()) {
    const file = `${WORKFLOWS_DIR}/${name}`;
    const show = spawnSync('git', ['show', `${rev}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (show.status === 0) out.push(describeWorkflow(file, show.stdout));
  }
  return out;
}

module.exports = { WORKFLOWS_DIR, checkCallOf, callsInRun, skipsPullRequest, checkCalls, describeWorkflow, readWorkflows, readWorkflowsAt };
