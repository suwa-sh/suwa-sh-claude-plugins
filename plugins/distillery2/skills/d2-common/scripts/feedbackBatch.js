#!/usr/bin/env node
/**
 * feedbackBatch.js — 課題ファイル (docs/feedback/) の扱いと、0.1.x の還流のバッチの片付け
 *
 * 0.2.0 で還流 (溜まった課題をまとめて直す段階) を外した。ルール・契約の課題は target_step の戻し先で直す (scan の upstream・reopen_targets)。
 * 0.1.x で作ったリポには途中で止まったバッチが残ることがあるので、見つける (status・scan の batch) と片付ける (merge・abandon) だけを残す。
 * バッチの名前: <b> (YYYYMMDD-HHMMSS)、branch feedback/<b>、worktree .distillery/worktrees/feedback、状態 .distillery/logs/feedback/<b>/ (batch.json ほか)。
 * branch の最後の commit が feedback(<b>): regenerate なら仕上げ済み (status は main への取り込みの有無で cleanup かそれ以外かを決める)。
 *
 * CLI (すべて --cwd <repo> を取る。既定はカレント。結果は JSON 1 行):
 *   file-issues <runDir>        UC の課題 (issues/*.md) のうち課題ファイルにしていないものを docs/feedback/ に書き、feedback_filed を記録
 *   scan                        自動選択の材料: 要求の課題・戻し先ごとの課題 (upstream・reopen_targets)・止まった課題・未起票の run・途中のバッチ (batch。feedback_due は途中のバッチがあること) ほか
 *   hold <issue> --reason-file <f>   要求の差分の確認ページで外して残す課題に止まった印を付ける (main の作業ツリーで書き換えるだけ。commit は d2-run)
 *   reclassify <issue> --reason-file <f> [--workaround-file <f>] [--co-author <値>]   直す場所がプラグイン側の課題を kind: plugin に書き換え、今の branch に commit (決定・基盤の差分で使う)。
 *                               --workaround-file: リポの中で回避したときの回避の仕方。workaround: true を付け、止めない課題にする (0.3.0)
 *   workaround <issue> --workaround-file <f> [--co-author <値>]   もう kind: plugin の課題を回避済み (workaround: true) に変え、今の branch に commit。
 *                               担当が返した後で、進行役か人がリポの中で回避したときに使う。scan の plugin_blocking から外れる
 *   take-postponed [--uc <slug>] [--mark-only]   後回しの課題 (postponed) の印を外して、上流の課題に戻す (上流の一時の branch の上で回す。commit は d2-run)。
 *                               --uc: 機能の入口でまとめて直すとき。その機能の入口で扱った控え (.distillery/postponed/<slug>.json) を書く。
 *                               戻した課題ごとに、「直す」と決めたことを規則で記録する (.distillery/decisions.jsonl に page:upstream:<課題>・answer 直す・by rule。
 *                               後回しにした時点で直すと決まっているので、確認ページで「直すか」を聞かない。結果の decided)
 *                               (自動選択は、控えのある機能を、後回しの課題が残っていても待たせない)
 *   keep-postponed [--co-author <値>]   機能がもう無いときに、残った後回しの課題を「最後のまとめに載せて終える」と決めた印 (postponed: kept) を付け、今の branch に commit する
 *   status                      途中のバッチの地点 (none | issues | gate | rebuild | merge | cleanup | broken)
 *   merge                       main へ取り込み済み (cleanup) のバッチの push と後始末。それ以外の地点は拒む (abandon を使う)
 *   abandon                     main へ取り込む前のバッチを捨てる。対象の課題ファイルがすべて main に残っていることを確かめてから worktree・branch・状態を消す
 *
 * 終了コード: 0 成功 / 1 失敗 (理由は JSON の error) / 2 使い方の誤り / 4 push の拒否
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { parseYaml, stringifyYaml } = require('./lib/yaml');
const runState = require('./lib/runState');
const scenarios = require('./lib/scenarios');
const { deliveryMode } = require('./lib/delivery');

// スキル群のルート (skills/)。兄弟スキルのスクリプトを相対で指す (プラグインでも ~/.agents/skills/ の平置きでも同じ関係。0.1.29)
const SKILLS_ROOT = path.resolve(__dirname, '..', '..');
const WT_REL = path.join('.distillery', 'worktrees', 'feedback');
const LOG_REL = path.join('.distillery', 'logs', 'feedback');
const FEEDBACK_REL = path.join('docs', 'feedback');
// まだ直していない前の段への指摘の置き場 (エージェントの記憶。mid-harness の .agents/memory/ の下)。
// ここに置いた指摘は、機能を止めない。機能を取り込んだ後に、まとめて上流の課題に戻す (take-postponed)
const NOTES_REL = path.join('.agents', 'memory', 'upstream-notes');
const DIFF_MAX_LINES = 200;

class Fail extends Error {
  constructor(message, code = 1, extra = {}) { super(message); this.code = code; this.extra = extra; }
}

// ---- git ----

function git(cwd, args, opts = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0 && !opts.allowFail) throw new Fail(`git ${args.join(' ')} が失敗した: ${(r.stderr || r.stdout || '').trim()}`);
  return opts.allowFail ? { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() } : (r.stdout || '').trim();
}

function gitOk(cwd, args) { return git(cwd, args, { allowFail: true }).ok; }
function revParse(cwd, ref) { const r = git(cwd, ['rev-parse', '--verify', '-q', `${ref}^{commit}`], { allowFail: true }); return r.ok ? r.out : null; }
function isAncestor(cwd, a, b) { return gitOk(cwd, ['merge-base', '--is-ancestor', a, b]); }
function hasOrigin(cwd) { return gitOk(cwd, ['remote', 'get-url', 'origin']); }
function currentBranch(cwd) { return git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']); }
function subjectOf(cwd, ref) { return git(cwd, ['log', '-1', '--format=%s', ref]); }

/** porcelain の行 (`XY path`)。-z で区切り、rename の元パスは捨てる */
function statusEntries(cwd) {
  const out = execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd, encoding: 'utf8' });
  const parts = out.split('\0').filter(Boolean);
  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const xy = p.slice(0, 2);
    entries.push({ xy, path: p.slice(3) });
    if (xy[0] === 'R' || xy[0] === 'C') i++;
  }
  return entries;
}


// ---- 課題ファイル ----

function splitFrontMatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { fm: {}, body: text };
  return { fm: parseYaml(m[1]) || {}, body: m[2] };
}

function joinFrontMatter(fm, body) { return `---\n${stringifyYaml(fm).trimEnd()}\n---\n${body.startsWith('\n') ? body : `\n${body}`}`; }

// 戻し先のステップ (0.2.0)。target_step が無い古い課題は kind から読む (plugin は戻し先なし)
const TARGET_STEPS = ['requirements', 'decide', 'foundation', 'scenario', 'contract', 'implementation'];
const TARGET_OF_KIND = { requirement: 'requirements', rule: 'decide', contract: 'contract', foundation: 'foundation', scenario: 'scenario', implementation: 'implementation' };
function targetOf(fm) {
  if (fm.kind === 'plugin') return null;
  if (fm.target_step != null) return String(fm.target_step);
  return TARGET_OF_KIND[fm.kind] || null;
}

function listFeedback(dir) {
  return [...listDir(dir, FEEDBACK_REL, false), ...listDir(dir, NOTES_REL, true)];
}

// 実装の記録では、現在も記憶にある未決の指摘だけを読む。
function listOpenUpstreamNotes(root) {
  const dir = path.join(root, NOTES_REL);
  if (!fs.existsSync(dir) || fs.realpathSync(dir) !== path.join(fs.realpathSync(root), NOTES_REL)) return [];
  return listDir(root, NOTES_REL, true, { onlyOpen: true });
}

/** 課題ファイルの一覧。note: 記憶に置いた指摘の置き場 (その中のファイルは、印が無くても後回しとして読む) */
function listDir(dir, rel, note, { onlyOpen = false } = {}) {
  const d = path.join(dir, rel);
  if (!fs.existsSync(d)) return [];
  const files = fs.readdirSync(d, { withFileTypes: true })
    .filter(f => (f.isFile() || (!onlyOpen && f.isSymbolicLink())) && f.name.endsWith('.md') && f.name !== 'README.md')
    .map(f => f.name).sort();
  const entries = [];
  for (const f of files) {
    const { fm } = splitFrontMatter(fs.readFileSync(path.join(d, f), 'utf8'));
    const id = f.replace(/\.md$/, '');
    if (onlyOpen && fm.status !== 'open') continue;
    if (note && !fm.postponed) fm.postponed = true;
    entries.push({ note, rel: path.join(rel, f).split(path.sep).join('/'), id, kind: fm.kind || null, target_step: targetOf(fm), title: fm.title || '', from_uc: fm.from_uc || null, created: fm.created || '', stopped: Boolean(fm.stopped), stopped_count: Number(fm.stopped_count || 0),
      resume_from: fm.resume_from || null, chain: fm.chain || id, chain_depth: Number(fm.chain_depth || 0), workaround: Boolean(fm.workaround),
      // 後回しの課題 (上流の直しのレビューで出た、その直しの差分に関わらない指摘)。kept は「最後のまとめに載せて終える」と人が決めたもの
      postponed: Boolean(fm.postponed), postponed_kept: fm.postponed === 'kept' });
  }
  return entries;
}

/** 上流の直しの連鎖の上限 (0.3.0)。課題の chain_depth (きっかけの課題から何段目の直しで出た課題か) がこれを超えたら人に返す */
const MAX_CHAIN_DEPTH = 3;

/** 人が「続ける」と答えた連鎖 (.distillery/decisions.jsonl の page:limit:chain:<chain> の答えが「続ける」で始まる) */
function chainOverrides(root) {
  const f = path.join(root, '.distillery', 'decisions.jsonl');
  if (!fs.existsSync(f)) return new Set();
  const out = new Set();
  for (const l of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const m = /^page:limit:chain:(.+)$/.exec(String(e.id || ''));
    if (m && String(e.answer || '').startsWith('続ける')) out.add(m[1]);
  }
  return out;
}

function feedbackPath(dir, id) { return path.join(dir, FEEDBACK_REL, `${id}.md`); }
function notePath(dir, id) { return path.join(dir, NOTES_REL, `${id}.md`); }

// ---- バッチの場所と状態 ----

function ctxOf(cwd) {
  const root = path.resolve(cwd);
  const wt = path.join(root, WT_REL);
  const branches = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/feedback/']).split('\n').filter(Boolean);
  if (branches.length > 1) throw new Fail(`還流 branch が複数ある: ${branches.join(', ')}`);
  const branch = branches[0] || null;
  const batch = branch ? branch.replace(/^feedback\//, '') : null;
  const fb = batch ? path.join(root, LOG_REL, batch) : null;
  return { root, wt, branch, batch, fb };
}

function readJson(p, dflt = null) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return dflt; } }
function readState(ctx, id) { return readJson(path.join(ctx.fb, `${id}.state`)); }

/** branch の中の課題の commit (main から先端まで、subject が `feedback(<b>): rule|contract <id>`) */
function issueCommits(ctx, base = 'main') {
  const out = git(ctx.root, ['log', '--reverse', '--format=%H%x09%s', `${base}..${ctx.branch}`]);
  const re = new RegExp(`^feedback\\(${ctx.batch}\\): (rule|contract|plugin) (.+)$`);
  return out.split('\n').filter(Boolean).map((l) => { const [sha, s] = l.split('\t'); const m = s.match(re); return m ? { sha, kind: m[1], id: m[2] } : null; }).filter(Boolean);
}

/** main との merge-base から branch の先端までで contracts/generated/slices/<slug>/** が変わった UC (0.1.30 L7。最後のゲートで回す UC の一覧) */
function slicesChanged(ctx, base = 'main') {
  const mb = git(ctx.root, ['merge-base', base, ctx.branch], { allowFail: true });
  if (!mb.ok) return [];
  const files = git(ctx.root, ['diff', '--name-only', mb.out, ctx.branch, '--', 'contracts/generated/slices']).split('\n').filter(Boolean);
  return [...new Set(files.map((f) => f.split('/')[3]).filter(Boolean))].sort();
}

function requireCleanTracked(dir, what) {
  const dirty = statusEntries(dir).filter((e) => e.xy !== '??');
  if (dirty.length) throw new Fail(`${what} に未 commit の変更がある: ${dirty.map((e) => e.path).join(', ')}`);
}


// ---- サブコマンド ----

function cmdFileIssues(root, runDirArg) {
  if (!runDirArg) throw new Fail('file-issues <runDir>', 2);
  const runDir = path.resolve(root, runDirArg);
  const slug = path.basename(runDir);
  const filed = [];
  for (const key of runState.unfiledIssues(runDir)) {
    const src = path.join(runDir, key);
    const { fm, body } = splitFrontMatter(fs.readFileSync(src, 'utf8'));
    const id = path.basename(key, '.md');
    const dest = feedbackPath(root, id);
    if (fs.existsSync(dest)) {
      const cur = splitFrontMatter(fs.readFileSync(dest, 'utf8')).fm;
      if ((cur.from_uc || null) !== slug) throw new Fail(`課題ファイルの名前が別の UC の課題と重なる: ${path.relative(root, dest)}`);
    } else {
      const target = targetOf(fm);
      if (fm.target_step != null && !TARGET_STEPS.includes(String(fm.target_step))) throw new Fail(`課題の target_step が不正: ${key} (${fm.target_step})`);
      const out = { kind: fm.kind || null, title: fm.title || id, from_uc: slug, status: 'open', created: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
      if (target) out.target_step = target;
      if (fm.tier) out.tier = fm.tier;
      // 写し直しの続きの段と、上流の直しの連鎖 (0.3.0) を下書きから運ぶ
      for (const k of ['resume_from', 'chain', 'chain_depth', 'workaround']) if (fm[k] != null) out[k] = fm[k];
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, joinFrontMatter(out, body));
    }
    const ref = path.join(FEEDBACK_REL, `${id}.md`).split(path.sep).join('/');
    runState.appendEvent(runDir, 'feedback_filed', { kind: fm.kind || null, ref, issue_path: key });
    filed.push(ref);
  }
  return { filed };
}

function batchStatus(root) {
  const ctx = ctxOf(root);
  if (!ctx.branch) return { point: fs.existsSync(ctx.wt) ? 'broken' : 'none', ...(fs.existsSync(ctx.wt) ? { error: `worktree だけがあり branch が無い: ${WT_REL}` } : {}) };
  const batch = readJson(path.join(ctx.fb, 'batch.json'));
  const head = revParse(root, ctx.branch);
  const base = { batch: ctx.batch, branch: ctx.branch, worktree: WT_REL, head };
  if (!batch) return { ...base, point: 'broken', error: `batch.json が無い: ${path.relative(root, ctx.fb)}` };
  const generated = subjectOf(root, ctx.branch) === `feedback(${ctx.batch}): regenerate`;
  // 取り込み済み (生成物の commit が main に入った) なら worktree が無くても後始末へ進める。それ以外で worktree が無いのは壊れた状態
  if (!fs.existsSync(ctx.wt) && !(generated && isAncestor(root, ctx.branch, 'main'))) return { ...base, point: 'broken', error: `branch だけがあり worktree が無い: ${WT_REL}` };
  const gate = readJson(path.join(ctx.fb, 'gate.json'));
  const decision = readJson(path.join(ctx.fb, 'decision.json'));
  if (generated) {
    base.slices_changed = slicesChanged(ctx);
    // 取り込み済み (push の拒否の後の再開など) でも、報告に使えるようにゲートの記録と回答を返す (0.1.27 実走 K19)
    if (isAncestor(root, ctx.branch, 'main')) return { ...base, point: 'cleanup', gate, decision };
    const gateOk = Boolean(gate && gate.result === 'pass' && gate.sha === head);
    const changes = Boolean(decision && ((decision.drop || []).length || (decision.dismiss || []).length));
    if (decision && changes && !decision.applied) return { ...base, point: 'rebuild', decision };
    if (gateOk && decision) return { ...base, point: 'merge', gate, decision };
    return { ...base, point: 'gate', gate, decision, confirm: Boolean(gate && gate.sha === head && gate.result === 'fail' && !decision) };
  }
  const commits = issueCommits(ctx);
  const done = [];
  const pending = [];
  const needsStatic = [];
  for (const it of batch.issues) {
    const st = readState(ctx, it.id);
    const c = commits.find((x) => x.id === it.id);
    // plugin の commit があれば state が無くても済み (status は読むだけで書かない。0.2.0)
    if (c && c.kind === 'plugin') done.push(it.id);
    else if (st && (st.status === 'stopped' || st.status === 'already-applied' || st.status === 'reclassified')) done.push(it.id);
    else if (st && st.status === 'passed' && c && st.sha === c.sha) done.push(it.id);
    else if (c) needsStatic.push(it.id);
    else pending.push(it.id);
  }
  const dirty = fs.existsSync(ctx.wt) ? statusEntries(ctx.wt).length > 0 : false;
  return { ...base, point: 'issues', done, pending, needs_static: needsStatic, worktree_dirty: dirty };
}

function cmdScan(root) {
  const all = listFeedback(root);
  // 止まった課題は要求の差分のきっかけにしない (起動のたびに同じ課題で戻り、UC へ進めなくなる)。ほかの課題で回すときに一緒に読む
  // 後回しの課題も、上流の差分のきっかけにしない (次に機能へ入るときに、まとめて直す)
  const requirement = all.filter((x) => x.kind === 'requirement' && !x.stopped && !x.postponed).map((x) => x.id);
  // 記憶に置いた指摘は入れない (要求の差分が、期限の前の指摘まで直す入力にしない)。止まった課題は今までどおり入れる
  const requirementAll = all.filter((x) => x.kind === 'requirement' && !x.postponed).map((x) => x.id);
  const triggers = all.filter((x) => (x.kind === 'rule' || x.kind === 'contract') && !x.stopped).map((x) => x.id);
  const stopped = all.filter((x) => (x.kind === 'rule' || x.kind === 'contract') && x.stopped).map((x) => ({ id: x.id, stopped_count: x.stopped_count }));
  // プラグインへ持ち帰る課題は還流の対象でない (報告用に返すだけ。きっかけにしない)
  const plugin = all.filter((x) => x.kind === 'plugin').map((x) => x.id);
  // リポの中で回避していないプラグインの課題 (0.3.0)。止まるのはこれが残るときだけ (回避した課題は報告用に残すだけ)
  const pluginBlocking = all.filter((x) => x.kind === 'plugin' && !x.workaround).map((x) => x.id);
  const runsDir = path.join(root, '.distillery', 'runs');
  const unfiledRuns = [];
  const legacyRuns = [];
  const carryOverPending = [];
  if (fs.existsSync(runsDir)) {
    for (const slug of fs.readdirSync(runsDir).sort()) {
      const rd = path.join(runsDir, slug);
      if (!fs.statSync(rd).isDirectory()) continue;
      const run = path.relative(root, rd).split(path.sep).join('/');
      // 旧形式 (0.1.25 までの順) の run。main マージの done の有無で除外しない (片付けの途中で止まった run も拾う。0.1.32 N7/O7)
      if (runState.isLegacyOrder(rd)) legacyRuns.push({ run, slug });
      const carry = carryOverPendingOf(rd);
      if (carry) carryOverPending.push({ run, slug, items: carry });
      if (!runState.isDone(rd, 'deliver')) continue;
      const unfiled = runState.unfiledIssues(rd);
      if (unfiled.length) unfiledRuns.push({ run, unfiled });
    }
  }
  // 0.2.0 の振り分け: 上流の課題は戻し先ごと、main マージ済みの UC への課題は開き直す段ごと (止まった課題も含む)。
  // まだ main に入っていない UC への機能の中の課題 (上流で止めたときに一緒に課題ファイルになったもの) は carried: その UC を次に始めるときの派遣文に添え、その UC の main マージで消す
  const upstream = { requirements: [], decide: [], foundation: [] };
  const reopenBy = new Map();
  const carriedBy = new Map();
  const order = ['scenario', 'contract', 'implementation'];
  // 連鎖の上限を超えた課題は upstream に入れず limit_reached に出す (人が「続ける」と答えた連鎖は除く)
  const overrides = chainOverrides(root);
  const limitBy = new Map();
  const postponed = all.filter((x) => x.postponed && upstream[x.target_step]).map((x) => ({ id: x.id, target_step: x.target_step, title: x.title, kept: x.postponed_kept }));
  // 記憶に置いた指摘かどうかは、ファイルごとの印で見る (課題と記憶に同じ名前のファイルがあっても、課題のほうを隠さない)
  const isLater = (x) => x.postponed && Boolean(upstream[x.target_step]);
  for (const x of all) {
    if (isLater(x)) continue;
    if (upstream[x.target_step] && x.chain_depth > MAX_CHAIN_DEPTH && !overrides.has(x.chain)) {
      const c = limitBy.get(x.chain) || { chain: x.chain, depth: 0, issues: [] };
      c.depth = Math.max(c.depth, x.chain_depth);
      c.issues.push(x.id);
      limitBy.set(x.chain, c);
    }
  }
  const limited = new Set([...limitBy.keys()]);
  for (const x of all) {
    if (isLater(x)) continue;
    if (upstream[x.target_step]) { if (!limited.has(x.chain)) upstream[x.target_step].push(x.id); continue; }
    if (!order.includes(x.target_step) || !x.from_uc) continue;
    if (!runState.isDone(runState.runDirOf(root, x.from_uc), 'deliver')) {
      const c = carriedBy.get(x.from_uc) || { uc: x.from_uc, from: x.target_step, issues: [], items: [] };
      if (order.indexOf(x.target_step) < order.indexOf(c.from)) c.from = x.target_step;
      c.issues.push(x.id);
      // 課題ごとの戻し先 (0.3.0): 戻し先が違う課題をまとめて最も早い段に渡さない。派遣文には課題ごとの戻し先の段で添える
      c.items.push({ issue: x.id, target_step: x.target_step, resume_from: x.resume_from });
      carriedBy.set(x.from_uc, c);
      continue;
    }
    const cur = reopenBy.get(x.from_uc) || { uc: x.from_uc, from: x.target_step, issues: [] };
    if (order.indexOf(x.target_step) < order.indexOf(cur.from)) cur.from = x.target_step;
    cur.issues.push(x.id);
    reopenBy.set(x.from_uc, cur);
  }
  const batch = batchStatus(root);
  // 0.2.0: 還流は無い。feedback_due は 0.1.x の途中で止まったバッチがあること (片付けが要る) だけを表す。triggers・stopped は互換のため残す
  const feedbackDue = batch.point !== 'none';
  return { requirement, requirement_all: requirementAll, triggers, stopped, plugin, plugin_blocking: pluginBlocking, unfiled_runs: unfiledRuns, legacy_runs: legacyRuns, carry_over_rows: carryOverRows(root), carry_over_pending: carryOverPending, uncovered_done: uncoveredDone(root), reopened: runState.reopenedSlugs(root), batch, feedback_due: feedbackDue, upstream, postponed, reopen_targets: [...reopenBy.values()], carried: [...carriedBy.values()], limit_reached: [...limitBy.values()], chain_limit: MAX_CHAIN_DEPTH, resume_from: Object.fromEntries(all.filter((x) => x.resume_from).map((x) => [x.id, x.resume_from])) };
}

/**
 * 機能のシナリオのファイルを探す (リポ相対の配列。無ければ空、複数ならそのまま返す)。
 * 置き場は実行設定の testing.scenarios.uc から引く (既定は features/ 配下の <slug>.feature。受入のシナリオの置き場は除く。lib/scenarios.js)
 */
function findFeature(root, slug, layout = scenarios.loadScenarios(root)) {
  return scenarios.findUcFeatures(root, layout, slug);
}

/**
 * main マージ済み (status: done) の UC のうち、シナリオが UC の仕様の受入基準を網羅しないもの (0.1.35 R3)。
 * 要求の差分で main マージ済みの UC に新しい仕様が付いたときに出る。checkScenario.js (d2-implement) の missing をそのまま使う。
 * 網羅していれば入れない。feature が見つからない・checkScenario が missing 以外の理由で落ちた UC は error 付きで入れる (黙って落とさない)。
 * 受入基準の文面だけが変わった UC は、main マージの done の acceptance_sha256 (0.1.35 から記録) と今の指紋が違えば acceptance_changed: true で入れる。
 * 0.1.34 までに main マージした UC は指紋が無いので、番号が増えたときだけ出る
 */
function uncoveredDone(root) {
  const ucFile = path.join(root, 'docs', 'requirements', 'use-cases.yaml');
  const reqFile = path.join(root, 'docs', 'requirements', 'requirements.yaml');
  if (!fs.existsSync(ucFile) || !fs.existsSync(reqFile)) return [];
  let doc;
  try { doc = parseYaml(fs.readFileSync(ucFile, 'utf8')); } catch { return []; }
  const script = path.join(SKILLS_ROOT, 'd2-implement', 'scripts', 'checkScenario.js');
  const layout = scenarios.loadScenarios(root);
  const out = [];
  for (const uc of (doc && Array.isArray(doc.use_cases)) ? doc.use_cases : []) {
    if (!uc || uc.status !== 'done' || !uc.slug) continue;
    const slug = String(uc.slug);
    const features = findFeature(root, slug, layout);
    if (features.length !== 1) { out.push({ slug, feature: features.length ? features : null, missing: null, error: features.length ? 'feature が複数ある' : 'feature が無い' }); continue; }
    const r = spawnSync(process.execPath, [script, features[0], '--use-cases', ucFile, '--requirements', reqFile, '--uc', slug, '--root', root], { cwd: root, encoding: 'utf8' });
    let res = null;
    try { res = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch { res = null; }
    // 受入基準の文面だけが変わった UC は、main マージの done の指紋 (0.1.35 から) と今の指紋の違いで見つける (番号は網羅していても入れる)
    const deliver = runState.readDone(path.join(root, '.distillery', 'runs', slug), 'deliver');
    const recorded = deliver && deliver.acceptance_sha256;
    const changed = Boolean(recorded) && recorded !== runState.acceptanceSha256(root, slug);
    if (res && res.ok && !changed) continue;
    const missing = res && Array.isArray(res.missing) ? res.missing.map((m) => ({ spec: m.spec, n: m.n, tag: m.tag })) : [];
    const otherErrors = !res || (res.errors && res.errors.length) || (res.unknown_tags && res.unknown_tags.length) || (!res.ok && !missing.length);
    out.push({ slug, feature: features[0], missing, acceptance_changed: changed, ...(otherErrors ? { error: res ? JSON.stringify({ errors: res.errors || [], unknown_tags: res.unknown_tags || [] }) : String(r.stderr || '').trim().slice(0, 400) } : {}) });
  }
  return out;
}

/**
 * 0.1.30〜0.1.31 形式の use-cases.yaml に残った carry_over の行 ({slug, items})。要求の差分が確認ページに載せて宛先へ流す材料
 * (再生成 (genUseCases.js) は carry_over を引き継がないので、要求担当の派遣や再生成の前に scan で控える。差分レビュー 2 ラウンド目)
 */
function carryOverRows(root) {
  const f = path.join(root, 'docs', 'requirements', 'use-cases.yaml');
  if (!fs.existsSync(f)) return [];
  let doc;
  try { doc = parseYaml(fs.readFileSync(f, 'utf8')); } catch { return []; }
  const out = [];
  for (const uc of (doc && Array.isArray(doc.use_cases)) ? doc.use_cases : []) {
    if (uc && Array.isArray(uc.carry_over) && uc.carry_over.length) out.push({ slug: String(uc.slug || ''), items: uc.carry_over.map(String) });
  }
  return out;
}

/**
 * 0.1.30 形式の人レビューが残した持ち越し (最後の review_approved の carry_over.carry) のうち、要求の差分でまだ宛先へ流していないもの
 * (carry_over_migrated が review_approved より後に無い)。無ければ null (0.1.32 J2。持ち越しの仕組みを外した後の移行用)
 */
function carryOverPendingOf(runDir) {
  const events = runState.readEvents(runDir);
  let carry = null;
  for (const e of events) {
    if (e.type === 'review_approved') carry = (e.carry_over && Array.isArray(e.carry_over.carry) && e.carry_over.carry.length) ? e.carry_over.carry.map(String) : null;
    else if (e.type === 'carry_over_migrated') carry = null;
  }
  return carry;
}

function stoppedSection(reason, diffText, count) {
  const lines = diffText ? diffText.replace(/\n$/, '').split('\n') : [];
  const shown = lines.slice(0, DIFF_MAX_LINES);
  const out = [`## 止まった理由`, '', `${count} 回目の還流で止まった。`, '', reason, ''];
  if (lines.length) {
    out.push(`止まったときの差分 (${lines.length} 行${lines.length > DIFF_MAX_LINES ? `。先頭 ${DIFF_MAX_LINES} 行` : ''}):`, '', '```diff', ...shown, '```', '');
  } else {
    out.push('止まったときの差分: なし', '');
  }
  return out.join('\n');
}

/** 課題ファイルに止まった印を書き足す (stopped・stopped_count・題名の接頭辞・本文の先頭の止まった理由。前回の理由は残す) */
function writeStopped(fp, id, reason, diffText) {
  const { fm, body } = splitFrontMatter(fs.readFileSync(fp, 'utf8'));
  const count = Number(fm.stopped_count || 0) + 1;
  const nfm = { ...fm, stopped: true, stopped_count: count };
  if (!String(nfm.title || '').startsWith('止まった: ')) nfm.title = `止まった: ${nfm.title || id}`;
  const prevBody = body.replace(/^\n+/, '').replace(/^## 止まった理由\n/, '## 前回までの止まった理由\n');
  fs.writeFileSync(fp, joinFrontMatter(nfm, `\n${stoppedSection(reason, diffText, count)}\n${prevBody}`));
  return count;
}

function cmdHold(root, id, opts) {
  if (!id || !opts['reason-file']) throw new Fail('hold <issue> --reason-file <f>', 2);
  const fp = feedbackPath(root, id);
  if (!fs.existsSync(fp)) throw new Fail(`課題ファイルが無い: ${path.relative(root, fp)}`);
  const reason = fs.readFileSync(path.resolve(root, opts['reason-file']), 'utf8').trim();
  const count = writeStopped(fp, id, reason, '');
  return { held: id, stopped_count: count };
}

/**
 * 直す場所がプラグイン側 (生成器・テンプレート・手順書) の課題を kind: plugin に書き換え、今の branch に commit する (0.1.28。0.2.0 からバッチを使わず --cwd の作業ツリーで行う)。
 * 戻し先から外れ main に残る。止まった印は外し、止まった理由の本文は残す。commit するのはこの課題ファイルだけ (ほかの staged の変化は混ぜない)
 */
function cmdReclassify(root, id, opts) {
  if (!id || !opts['reason-file']) throw new Fail('reclassify <issue> --reason-file <f> [--co-author <値>]', 2);
  const fp = feedbackPath(root, id);
  if (!fs.existsSync(fp)) throw new Fail(`課題ファイルが無い: ${path.relative(root, fp)}`);
  const reason = fs.readFileSync(path.resolve(root, opts['reason-file']), 'utf8').trim();
  const { fm, body } = splitFrontMatter(fs.readFileSync(fp, 'utf8'));
  if (fm.kind === 'plugin') throw new Fail(`もう kind: plugin の課題: ${id}`);
  const original = fm.kind || null;
  const nfm = { ...fm, kind: 'plugin', kind_original: original };
  delete nfm.stopped;
  delete nfm.stopped_count;
  nfm.title = String(nfm.title || id).replace(/^止まった: /, '');
  // --workaround-file: リポの中で回避した (0.3.0)。workaround: true の課題では機能を止めない (scan の plugin_blocking に入らない)
  const workaround = opts['workaround-file'] ? fs.readFileSync(path.resolve(root, opts['workaround-file']), 'utf8').trim() : null;
  if (opts['workaround-file'] && !workaround) throw new Fail(`回避の内容が空: ${opts['workaround-file']}`);
  if (workaround) nfm.workaround = true;
  const section = ['## プラグインへ持ち帰る理由', '', reason, '', ...(workaround ? ['## リポの中での回避', '', workaround, ''] : [])].join('\n');
  const rel = path.relative(root, fp).split(path.sep).join('/');
  const lines = [`feedback: plugin ${id}`, '', `Feedback-Reclassified: ${rel}`, 'Feedback-Kind: plugin', `Feedback-Kind-Original: ${original || 'unknown'}`, `Feedback-From-UC: ${fm.from_uc || 'unknown'}`];
  const coAuthor = opts['co-author'] ? String(opts['co-author']).replace(/^Co-Authored-By:\s*/i, '').trim() : null;
  if (coAuthor) lines.push(`Co-Authored-By: ${coAuthor}`);
  rewriteAndCommit(root, fp, rel, joinFrontMatter(nfm, `\n${section}\n${body.replace(/^\n+/, '')}`), lines);
  return { reclassified: id, kind_original: original, sha: revParse(root, 'HEAD'), branch: currentBranch(root) };
}

/**
 * もう kind: plugin の課題を「回避済み」に変え、今の branch に commit する。
 * 担当が課題を返した時点では回避が無く、後から進行役か人がリポの中で回避した場合の口 (reclassify は kind: plugin の課題を拒む)。
 * workaround: true が付くと scan の plugin_blocking から外れ、自動選択が次の機能へ進む。課題ファイルは main に残る (プラグインを直すまで消さない)。
 * commit に失敗したら、課題ファイルと index を元に戻す (同じコマンドでやり直せる)。
 * 書き換えた後・commit の前に落ちて、commit していない workaround: true が残っていたら、書き換えずに commit から続ける
 */
function cmdWorkaround(root, id, opts) {
  if (!id || !opts['workaround-file']) throw new Fail('workaround <issue> --workaround-file <f> [--co-author <値>]', 2);
  const fp = feedbackPath(root, id);
  if (!fs.existsSync(fp)) throw new Fail(`課題ファイルが無い: ${path.relative(root, fp)}`);
  const { fm, body } = splitFrontMatter(fs.readFileSync(fp, 'utf8'));
  if (fm.kind !== 'plugin') throw new Fail(`kind: plugin の課題ではない (プラグインへ持ち帰る課題にするのは reclassify): ${id}`);
  const rel = path.relative(root, fp).split(path.sep).join('/');
  // commit していない workaround: true (HEAD の課題ファイルには付いていない) は、前の起動が commit の前に落ちた跡。commit から続ける
  const committed = git(root, ['show', `HEAD:${rel}`], { allowFail: true });
  const pending = Boolean(fm.workaround) && !(committed.ok && splitFrontMatter(`${committed.out}\n`).fm.workaround);
  if (fm.workaround && !pending) throw new Fail(`もう回避済みの課題: ${id}`);
  const workaround = fs.readFileSync(path.resolve(root, opts['workaround-file']), 'utf8').trim();
  if (!workaround) throw new Fail(`回避の内容が空: ${opts['workaround-file']}`);
  const section = ['## リポの中での回避', '', workaround, ''].join('\n');
  const text = pending ? null : joinFrontMatter({ ...fm, workaround: true }, `\n${section}\n${body.replace(/^\n+/, '')}`);
  const lines = [`feedback: plugin workaround ${id}`, '', `Feedback-Workaround: ${rel}`, 'Feedback-Kind: plugin'];
  const coAuthor = opts['co-author'] ? String(opts['co-author']).replace(/^Co-Authored-By:\s*/i, '').trim() : null;
  if (coAuthor) lines.push(`Co-Authored-By: ${coAuthor}`);
  rewriteAndCommit(root, fp, rel, text, lines);
  return { workaround: id, sha: revParse(root, 'HEAD'), branch: currentBranch(root), ...(pending ? { resumed: true } : {}) };
}

/**
 * 課題ファイルを書き換えて、そのファイルだけを commit する (ほかの staged の変化は混ぜない)。
 * commit に失敗したら (hook・署名・git の設定など)、課題ファイルと index を書き換える前に戻してから失敗を返す。
 * 書き換えたまま残すと、同じコマンドのやり直しが「もう書き換え済み」で拒まれる。
 * text が null なら書き換えず、今の中身を commit する (前の起動が書き換えた後に落ちたときの続き。失敗しても戻さない)
 */
function rewriteAndCommit(root, fp, rel, text, lines) {
  const before = text === null ? null : { text: fs.readFileSync(fp, 'utf8'), index: git(root, ['ls-files', '-s', '--', rel]) };
  const tmpDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'd2-fb-msg-'));
  try {
    if (text !== null) fs.writeFileSync(fp, text);
    const msg = path.join(tmpDir, 'msg.txt');
    fs.writeFileSync(msg, `${lines.join('\n')}\n`);
    git(root, ['add', '--', rel]);
    git(root, ['commit', '-q', '-F', msg, '--', rel]);
  } catch (e) {
    if (before) {
      fs.writeFileSync(fp, before.text);
      const m = /^(\d+) ([0-9a-f]+) 0\t/.exec(before.index);
      if (m) git(root, ['update-index', '--cacheinfo', `${m[1]},${m[2]},${rel}`], { allowFail: true });
      else git(root, ['rm', '-q', '--cached', '--ignore-unmatch', '--', rel], { allowFail: true });
    }
    throw new Fail(`${e.message}${before ? ' (課題ファイルは書き換える前に戻した。原因を直して、同じコマンドでやり直す)' : ''}`, e instanceof Fail ? e.code : 1, e.extra || {});
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
}


/** 機能の入口で後回しの課題を扱った控え (リポ相対)。自動選択が、この機能を後回しの課題で待たせないために読む */
const postponedMarker = (slug) => `.distillery/postponed/${slug}.json`;

/**
 * 後回しの課題の印を外して、上流の課題に戻す (課題ファイルを書き換えるだけ。commit は d2-run が、点検の課題と同じ commit に入れる)。
 * main を途中の状態にしないよう、上流の一時の branch (upstream/*) の上でだけ回せる。
 * --uc があれば、その機能の入口で扱った控えを書く: 直した後のレビューでまた後回しが出ても、その機能は待たずに始める
 */
function cmdTakePostponed(root, opts) {
  const slug = opts.uc == null ? null : String(opts.uc);
  if (slug !== null && !/^[a-z][a-z0-9-]*$/.test(slug)) throw new Fail(`--uc は UC の slug: ${slug}`, 2);
  const branch = currentBranch(root);
  if (!/^upstream\//.test(branch)) throw new Fail(`take-postponed は上流の一時の branch (upstream/*) の上で回す (今の branch: ${branch})`);
  const taken = [];
  // --mark-only: 指摘を移さず、この機能の入口で上流の直しに入った控えだけを書く (まだ機能を 1 つも取り込んでいないとき・移す指摘が無いとき。
  // 控えが無いと、この直しのレビューが出した指摘で、同じ機能がもう一度待つ)
  const targets = opts['mark-only'] ? [] : listFeedback(root).filter((i) => i.postponed);
  /** 移した後の課題ファイルの中身 */
  const converted = (x) => {
    const { fm, body } = splitFrontMatter(fs.readFileSync(path.join(root, x.rel), 'utf8'));
    delete fm.postponed;
    delete fm.type;
    return joinFrontMatter(fm, body);
  };
  // 書く前に全件を確かめる: 記憶の指摘と同じ名前の課題が課題の置き場にあれば、上書きせずに止まる
  // (中身が、移した後の形と同じなら、前の起動が移した直後に切れたものなので、続きから進める)
  const clash = targets.filter((x) => x.note && fs.existsSync(feedbackPath(root, x.id)) && fs.readFileSync(feedbackPath(root, x.id), 'utf8') !== converted(x)).map((x) => x.id);
  if (clash.length) throw new Fail(`記憶に置いた指摘と同じ名前の課題ファイルがある (上書きしない): ${clash.join(', ')}。どちらかの名前を変えてから、同じコマンドでやり直す`);
  // 控えと「直す」の記録を、移す前に書く (移した後は印が残らないので、途中で切れると、回し直しても何を扱ったかが分からなくなる。
  // 先に書けば、回し直しが残りを移す。記録は同じ ID を二重に足さない)
  const decisionLog = require('./decisionLog');
  let marker = null;
  if (slug) {
    marker = postponedMarker(slug);
    const file = path.join(root, marker);
    const prev = readJson(file, null);
    const issues = [...new Set([...((prev && Array.isArray(prev.issues)) ? prev.issues : []), ...targets.map((x) => x.id)])];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ uc: slug, issues })}\n`);
  }
  // 記憶に置いた時点で、直すことは決まっている。課題ごとの「直すか」を人に聞かないように、規則で決めたこととして記録する
  // (確認ページに載せるのは、その直しの承認の問いだけ。記録は、同じ branch の commit に入る)
  const decided = targets.map((x) => decisionLog.add({ root, page: `page:upstream:${x.id}`, question: '記憶に置いた指摘を直すか (記憶に置いた時点で、後でまとめて直すと決まっている)', answer: '直す', by: 'rule' }).added);
  for (const x of targets) {
    const src = path.join(root, x.rel);
    // 記憶に置いた指摘は、課題の置き場 (docs/feedback/) へ移す (上流の差分は、そこにある課題を直す)
    const fp = feedbackPath(root, x.id);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, converted(x));
    if (x.note) fs.rmSync(src);
    taken.push(x.id);
  }
  return { taken, marker, decided };
}

/**
 * 残った後回しの課題に「最後のまとめに載せて終える」印 (postponed: kept) を付け、課題ファイルだけを今の branch に commit する。
 * 機能がもう無いときに人が決める。印が付くと、自動選択は同じ問いを繰り返さない。次に機能が足されたら、その入口でまとめて直す対象に戻る。
 * commit に失敗したら、課題ファイルと index を書き換える前に戻す
 */
function cmdKeepPostponed(root, opts) {
  const targets = listFeedback(root).filter((i) => i.postponed && !i.postponed_kept);
  if (!targets.length) return { kept: [] };
  const rels = targets.map((x) => x.rel);
  const before = rels.map((rel) => ({ rel, text: fs.readFileSync(path.join(root, rel), 'utf8') }));
  const lines = ['feedback: keep postponed', '', ...rels.map((rel) => `Feedback-Postponed-Kept: ${rel}`)];
  const coAuthor = opts['co-author'] ? String(opts['co-author']).replace(/^Co-Authored-By:\s*/i, '').trim() : null;
  if (coAuthor) lines.push(`Co-Authored-By: ${coAuthor}`);
  const tmpDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'd2-fb-msg-'));
  try {
    for (const b of before) {
      const { fm, body } = splitFrontMatter(b.text);
      fs.writeFileSync(path.join(root, b.rel), joinFrontMatter({ ...fm, postponed: 'kept' }, body));
    }
    const msg = path.join(tmpDir, 'msg.txt');
    fs.writeFileSync(msg, `${lines.join('\n')}\n`);
    git(root, ['add', '--', ...rels]);
    git(root, ['commit', '-q', '-F', msg, '--', ...rels]);
  } catch (e) {
    for (const b of before) fs.writeFileSync(path.join(root, b.rel), b.text);
    git(root, ['reset', '-q', '--', ...rels], { allowFail: true });
    throw new Fail(`${e.message} (課題ファイルは書き換える前に戻した。原因を直して、同じコマンドでやり直す)`, e instanceof Fail ? e.code : 1, e.extra || {});
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
  return { kept: targets.map((x) => x.id), sha: revParse(root, 'HEAD'), branch: currentBranch(root) };
}

function cleanupBatch(ctx) {
  if (fs.existsSync(ctx.wt)) git(ctx.root, ['worktree', 'remove', '--force', ctx.wt]);
  else git(ctx.root, ['worktree', 'prune']);
  git(ctx.root, ['branch', '-q', '-d', ctx.branch]);
  git(ctx.root, ['update-ref', '-d', `refs/distillery2/feedback-prev/${ctx.batch}`], { allowFail: true });
  fs.rmSync(ctx.fb, { recursive: true, force: true });
}

function pushMain(root) {
  if (!hasOrigin(root)) return { pushed: false, remote: false };
  // PR で取り込む方式 (実行設定の delivery: pr。既定) では main へ直接 push しない (0.5.0)
  if (deliveryMode(root) === 'pr') return { pushed: false, remote: true, delivery: 'pr' };
  const r = git(root, ['push', '-q', 'origin', 'main'], { allowFail: true });
  if (!r.ok) throw new Fail(`main の push が拒否された: ${r.err}。main は取り込み済み。force push はしない (人が remote との合わせ方を決める)`, 4, { merged: true });
  return { pushed: true, remote: true };
}


/** main へ取り込み済み (cleanup) のバッチの push と後始末だけを行う。取り込む前のバッチは abandon で片付ける (0.2.0) */
function cmdMerge(root) {
  const st = batchStatus(root);
  if (st.point !== 'cleanup') throw new Fail(`merge は main へ取り込み済みのバッチ (cleanup) の後始末だけ。0.2.0 から還流のバッチは取り込まない (point: ${st.point})。途中のバッチは abandon で片付ける`);
  const ctx = ctxOf(root);
  if (currentBranch(root) !== 'main') throw new Fail('作業 branch が main でない');
  requireCleanTracked(root, '作業ツリー');
  const push = pushMain(root);
  cleanupBatch(ctx);
  return { merged: true, already: true, head: st.head, ...push };
}

/** 課題ファイルが main に残っているか (main の commit か、main の作業ツリー。file-issues は main の作業ツリーに書くだけで commit しないことがある) */
function inMain(root, id) {
  const rel = `${FEEDBACK_REL.split(path.sep).join('/')}/${id}.md`;
  return gitOk(root, ['cat-file', '-e', `main:${rel}`]) || fs.existsSync(feedbackPath(root, id));
}

/** worktree が自分の作業ツリーとして git に読めるか (.git の結び付きが切れていると親のリポを読んでしまう) */
function ownWorktree(wt) {
  const r = git(wt, ['rev-parse', '--show-toplevel'], { allowFail: true });
  return r.ok && fs.realpathSync(r.out) === fs.realpathSync(wt);
}

/** worktree に未 commit の変化も main より先の commit も無いか */
function wtUntouched(wt) {
  if (!ownWorktree(wt)) return false;
  if (statusEntries(wt).length) return false;
  return git(wt, ['rev-list', '--count', 'main..HEAD']) === '0';
}

/**
 * 0.1.x の途中で止まったバッチ (main へ取り込む前) を片付ける (0.2.0)。
 * 消す前に、バッチの対象の課題ファイルがすべて main に残っていることを確かめる (branch 側の課題の書き換えは捨てる)
 */
function cmdAbandon(root) {
  const st = batchStatus(root);
  if (st.point === 'none') return { abandoned: false };
  if (st.point === 'cleanup') throw new Fail('main へ取り込み済みのバッチ。abandon ではなく merge で push と後始末をする');
  const ctx = ctxOf(root);
  if (!ctx.branch) {
    // worktree だけがあり branch が無い: 何も残っていないときだけ消す
    if (!wtUntouched(ctx.wt)) throw new Fail(`branch の無い worktree に未 commit の変化か main より先の commit がある (または worktree として読めない)。人が中身を確かめる: ${WT_REL}`);
    git(root, ['worktree', 'remove', '--force', ctx.wt]);
    return { abandoned: true, batch: null, removed: { worktree: true, branch: false, state: false } };
  }
  const batch = readJson(path.join(ctx.fb, 'batch.json'));
  if (batch) {
    const missing = (batch.issues || []).map((x) => x.id).filter((id) => !inMain(root, id));
    if (missing.length) throw new Fail(`バッチの課題ファイルが main に無い。消すと課題が失われるので片付けない: ${missing.join(', ')}`, 1, { missing });
  } else {
    // batch.json が無いと対象の課題が分からない: branch に main より先の commit が無く、worktree も手つかずのときだけ消す
    const ahead = git(root, ['rev-list', '--count', `main..${ctx.branch}`]);
    if (ahead !== '0' || (fs.existsSync(ctx.wt) && !wtUntouched(ctx.wt))) throw new Fail(`batch.json が無く、還流 branch か worktree に変化がある。人が中身を確かめる: ${ctx.branch}`);
  }
  const removed = { worktree: fs.existsSync(ctx.wt), branch: true, state: Boolean(ctx.fb && fs.existsSync(ctx.fb)) };
  if (removed.worktree) git(root, ['worktree', 'remove', '--force', ctx.wt]);
  else git(root, ['worktree', 'prune']);
  git(root, ['branch', '-q', '-D', ctx.branch]);
  git(root, ['update-ref', '-d', `refs/distillery2/feedback-prev/${ctx.batch}`], { allowFail: true });
  fs.rmSync(ctx.fb, { recursive: true, force: true });
  return { abandoned: true, batch: ctx.batch, removed };
}

// ---- CLI ----

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (k === 'json' || k === 'mark-only') opts[k] = true;
      else opts[k] = argv[++i];
    } else opts._.push(a);
  }
  return opts;
}

function main(argv) {
  // `--cwd <repo> status` と `status --cwd <repo>` のどちらも受け付ける (最初の非オプションがサブコマンド)
  const all = parseArgs(argv);
  const cmd = all._[0];
  const opts = { ...all, _: all._.slice(1) };
  const root = path.resolve(opts.cwd || process.cwd());
  const table = {
    'file-issues': () => cmdFileIssues(root, opts._[0]),
    scan: () => cmdScan(root),
    hold: () => cmdHold(root, opts._[0], opts),
    reclassify: () => cmdReclassify(root, opts._[0], opts),
    workaround: () => cmdWorkaround(root, opts._[0], opts),
    status: () => batchStatus(root),
    merge: () => cmdMerge(root),
    abandon: () => cmdAbandon(root),
    'take-postponed': () => cmdTakePostponed(root, opts),
    'keep-postponed': () => cmdKeepPostponed(root, opts),
  };
  if (!table[cmd]) {
    console.error(`Usage: feedbackBatch.js ${Object.keys(table).join('|')} [--cwd <repo>] ...`);
    return 2;
  }
  try {
    console.log(JSON.stringify(table[cmd]()));
    return 0;
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    console.log(JSON.stringify({ error: e.message, ...e.extra }));
    return e.code;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { main, batchStatus, cmdScan, splitFrontMatter, listFeedback, listOpenUpstreamNotes, postponedMarker, notePath, WT_REL, LOG_REL, NOTES_REL };
