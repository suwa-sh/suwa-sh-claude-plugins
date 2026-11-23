'use strict';
/**
 * ciWorkflows.js — CI の定義 (.github/workflows/*.yml) の読み手 (0.5.0)
 *
 * 2 か所が同じ読み方を使う:
 *   - 基盤の受理の検査 (d2-foundation/scripts/checkFoundation.js の ci): PR で起動する定義が、一括チェックを絞らずに呼ぶこと
 *   - PR の取り込み (deliverPr.js): 「一括チェックを呼ぶ job」が、今の先頭の commit で通っていること
 *     (CI の結果の workflow の欄と定義の名前、name の欄と job の表示名を照合する)
 *
 * 決まり: 一括チェックは、それだけを実行する手順に書く。呼び出しに数えるのは、次を全部満たす手順だけ (静的に確かめきれる形に限る)。
 *   - run が (前後の空白と空行を除いて) 1 行だけで、その 1 行が `node scripts/check.mjs --mode ci` の呼び出しだけ。
 *     前に置けるのは環境変数の代入だけ。`&&` `||` `;` `|`・リダイレクト・行の継続・コメントがあれば数えない
 *   - 手順に if・continue-on-error・shell が無い
 *   - job に if・continue-on-error が無い
 * 準備 (依存の導入など) は別の手順に書き、環境変数は手順の env で渡す。
 * シェルの条件や if の式は評価しない (評価しきれないので、条件の付いた呼び出しは一律に数えない)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml } = require('./yaml');

const WORKFLOWS_DIR = '.github/workflows';
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (x, key) => Object.prototype.hasOwnProperty.call(x, key);

const ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SCRIPT_RE = /^(?:\.\/)?scripts\/check\.mjs$/;
/** 呼び出しの行にあってはいけない文字: コマンドのつなぎ (& | ;)・リダイレクト (< >)・行の継続 (\)・コメント (#)・コマンドの置き換え (` と $() */
const SHELL_META_RE = /[&|;<>\\#`]|\$\(/;

/**
 * 手順の run が、一括チェックの呼び出しだけか。
 * 戻り値: null (呼び出しだけの手順でない) か { narrowed } (--only や --no-codegen で絞っているか)
 */
function checkCallOf(run) {
  const lines = String(run).split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1 || SHELL_META_RE.test(lines[0])) return null;
  const tokens = lines[0].split(/\s+/);
  let i = 0;
  while (i < tokens.length && ASSIGN_RE.test(tokens[i])) i++;
  if (tokens[i] !== 'node' || !SCRIPT_RE.test(tokens[i + 1] || '')) return null;
  const args = tokens.slice(i + 2);
  const mode = args.indexOf('--mode');
  const isCi = (mode >= 0 && args[mode + 1] === 'ci') || args.includes('--mode=ci');
  if (!isCi) return null;
  return { narrowed: args.some((a) => /^--(only|no-codegen)(=|$)/.test(a)) };
}

/** 手順が、一括チェックだけを必ず実行する手順か (条件・失敗の見逃し・シェルの差し替えが無い)。戻り値は checkCallOf と同じ */
function stepCall(step) {
  if (!isObject(step) || typeof step.run !== 'string') return null;
  if (has(step, 'if') || has(step, 'continue-on-error') || has(step, 'shell')) return null;
  return checkCallOf(step.run);
}

/** job が、条件なしで動き、落ちたら CI を落とす job か */
const jobCounts = (job) => isObject(job) && Array.isArray(job.steps) && !has(job, 'if') && !has(job, 'continue-on-error');

/**
 * リポを取り出す手順 (uses が actions/checkout)。with.repository のあるもの (別のリポを取り出す手順) と、
 * with.path のあるもの (作業場所のルートでない場所へ取り出す手順。一括チェックはルートで回る) は数えない
 */
const CHECKOUT_RE = /^actions\/checkout@/;
// with.path がルートを指す書き方 ("."・"./"・空。actions/checkout は空の path を "." として読む) は、ルートへの取り出しとして数える
const isRootPath = (v) => v === null || v === undefined || ['', '.', './'].includes(String(v).trim());
const isOwnCheckout = (step) => isObject(step) && typeof step.uses === 'string' && CHECKOUT_RE.test(step.uses.trim())
  && !(isObject(step.with) && (has(step.with, 'repository') || (has(step.with, 'path') && !isRootPath(step.with.path))));

/**
 * 一括チェックの呼び出しの前で、リポを全履歴で取り出しているか。
 * 生成物の鮮度の検査は、生成物に書いた基準の commit を git の履歴から引いて比べる。CI の既定の取り方 (履歴 1 commit) では必ず食い違う。
 * 戻り値: null (全履歴で取り出している) か、足りない理由。
 * 静的に確かめきれる形に限る: 呼び出しの前の、最後の「リポを取り出す手順」が、条件なしで with.fetch-depth: 0 を持つこと
 */
function shallowReason(steps, callIndex) {
  const own = steps.slice(0, callIndex).filter(isOwnCheckout);
  if (!own.length) return '一括チェックの手順の前に、リポを取り出す手順 (uses: actions/checkout) が無い';
  const last = own[own.length - 1];
  if (has(last, 'if')) return 'リポを取り出す手順に if がある';
  const depth = isObject(last.with) ? last.with['fetch-depth'] : undefined;
  if (depth === undefined) return 'リポを取り出す手順に with.fetch-depth が無い (既定は履歴 1 commit)';
  if (String(depth).trim() !== '0') return `リポを取り出す手順の with.fetch-depth が 0 でない (${String(depth)})`;
  return null;
}

/**
 * CI の定義 (YAML として読んだもの) の、一括チェックの呼び出し。
 * 戻り値: { calls, narrowed, jobs, shallow }
 *   calls は呼び出しの数、narrowed はそのうち --only や --no-codegen で絞ったもの
 *   jobs は、絞らない呼び出しを持つ job の表示名 (job の name。無ければ job の ID)。CI の結果の name の欄と照合する
 *   shallow は、jobs のうち、呼び出しの前でリポを全履歴で取り出していない job ({ job, reason })
 */
function checkCalls(doc) {
  let calls = 0, narrowed = 0;
  const jobs = [], shallow = [];
  for (const [id, job] of Object.entries(isObject(doc) && isObject(doc.jobs) ? doc.jobs : {})) {
    if (!jobCounts(job)) continue;
    let full = 0, firstFull = -1;
    job.steps.forEach((step, index) => {
      const call = stepCall(step);
      if (!call) return;
      calls++;
      if (call.narrowed) narrowed++; else { full++; if (firstFull < 0) firstFull = index; }
    });
    if (!full) continue;
    const name = typeof job.name === 'string' && job.name.trim() ? job.name.trim() : id;
    jobs.push(name);
    const reason = shallowReason(job.steps, firstFull);
    if (reason) shallow.push({ job: name, reason });
  }
  return { calls, narrowed, jobs, shallow };
}

/** CI の結果の name が、job の表示名に当たるか。matrix の job は `<表示名> (<値>, ...)` の形で出るので、それも同じ job と見る */
function isJobCheck(checkName, jobName) {
  const n = String(checkName);
  return n === jobName || n.startsWith(`${jobName} (`);
}

/**
 * 1 つの CI の定義を読む。
 * 戻り値: { file, name, text, pull_request, calls, narrowed, jobs, shallow, full, parse_error? }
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
  return { file, name, text, pull_request: pullRequest, ...c, full: pullRequest && c.jobs.length >= 1, ...(parseError ? { parse_error: parseError } : {}) };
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

module.exports = { WORKFLOWS_DIR, checkCallOf, stepCall, checkCalls, shallowReason, isJobCheck, describeWorkflow, readWorkflows, readWorkflowsAt };
