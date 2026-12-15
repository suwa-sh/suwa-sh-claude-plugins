#!/usr/bin/env node
/**
 * nextAction.js — d2-run の起動時の自動選択 (次に何をするか) を決める (0.3.0)。読むだけで、git も作業ツリーも変えない
 *
 * Usage:
 *   node nextAction.js <root> [--uc <slug>] [--stage requirements|decide|foundation] [--fix-notes] [--pr-status <deliverPr.js status の出力のファイル>]
 *   出力: JSON 1 行 {action, ...}。進行役は action ごとの手順 (d2-run SKILL.md の「自動選択」の表) を行い、終わったらもう一度呼ぶ
 *
 * 順 (上から最初に当たるもの):
 *   0  取り込み待ちの PR  取り込みの方式が pr (実行設定の delivery。既定) で、PR の控え (.distillery/logs/pr/) がある  → pr。ほかのどの判定より先 (同じ段を作り直さない)。
 *                        このスクリプトは gh を呼ばない: --pr-status が無ければ step: check (進行役が deliverPr.js status を回し、その出力のファイルを --pr-status に付けて呼び直す)。
 *                        あれば、最初に開いた PR の状態から step を決める: merged → finish (手元の main を進めて先へ) / ci_pending → wait / ci_passed → merge /
 *                        behind (main が進んだ) → rebase / needs_push → open / ci_failed → failed (作業は完了していない。止まらずに直す) / closed → closed (止まって報告) / ほか → stop。
 *                        作り直しの途中の機能 (作業ブランチの先頭に完了の記録が無い) の控えは数えない (3 の continue-feature が続け、PR を開き直す)
 *   1  最初の段          use-cases.yaml が無ければ requirements、docs/adr/ に決定の記録 (NNNN-<slug>.md) が無ければ decide、.distillery/config.yaml が無いか main に無ければ foundation (基盤の途中)。
 *                        要求と決定も、作業ツリーにあって main に無ければ、その段の途中 (確認ページで止まった後か、commit の前に切れた) として同じ段を uncommitted: true で返す
 *                        (作業ツリーだけを見ると、承認も commit もしていない要求のまま次の段へ進んでしまう)
 *   2  片付け            main の run に main マージの done がある feature/* (legacy なら退避して -D)、先端が main に入った upstream/*・main-work/*・foundation/*  → cleanup。
 *                        pr で、main に入っていない main-work/* (commit した後、PR を開く前に止まった) があれば  → pr (step: open)
 *   3  進行中の機能      run の最後の止まりが上流の止め (blocked_on_upstream) でない feature/* (写し直しの記録が残るものは 4)  → continue-feature
 *   4  途中の写し直し・上流の直し   .distillery/logs/resume-<slug>.json → finish-resume / main に入っていない upstream/* → continue-upstream
 *   ここまでは branch と ref だけを読む。5 からは main の作業ツリー (docs/feedback/・runs) を読むので、今の branch が main でなければ switch-main を返す
 *   5  push のやり直し   取り込みの方式が local で、origin があり origin/main..main が 0 でない  → push (pr のときは main へ push しないので、この判定をしない)
 *   6  写し直し待ち      上流で止めた課題がすべて main から消えた feature/*  → resume (resumeAfterUpstream.js run)
 *   7  旧形式・移行      scan の legacy_runs → legacy、unfiled_runs → migrate、batch.point が none 以外 → batch
 *   8  連鎖の上限超え    scan の limit_reached  → limit-chain (人に返す)
 *   9  上流の課題        要求の課題か既存の持ち越し → requirements-diff、決定 → decide-diff、基盤 → foundation-diff
 *   10 プラグインの課題  scan の plugin_blocking (回避していないプラグイン宛の課題) が残る  → plugin-blocked (人に返す。新しい機能も開き直しも始めない)
 *   11 開き直し          scan の reopen_targets の先頭  → reopen
 *   12 次の機能          scan の reopened の先頭、無ければ use-cases.yaml で status が done でなく、上流で止めた feature の無い最初の UC  → uc。無ければ none
 * 後回しの課題 (課題ファイルの postponed。上流の直しのレビューで出た、その直しの差分に関わらない指摘) は、9 の上流の課題に数えない (それだけを理由に上流の差分を始めない)。
 *   uc には postponed: {due, issues, handled} を添える。issues は、開いたままの後回しの課題 (due に関わらず、機能の最初の点検の担当へ既知の課題として渡す)。
 *   handled は、その機能の入口で既に扱った課題 (控えに載っているもの。無ければ空)。due: true なら、進行役が機能の最初の点検の課題と一緒に、1 つの上流の branch でまとめて直す。
 *   due は、人が途中で直すと頼んだとき (--fix-notes) だけ true になる。頼まれなければ、機能の入口では直さない (予定の機能をすべて作り終えた後に 1 回で直す。2026-12-15 に時期を変えた:
 *   機能の入口ごとに直すと、直しのレビューが次の後回しを生み、機能の本体に入る前に何度もまとめて直しを通った)。
 *   頼まれたときも、その機能の入口で扱った控え (.distillery/postponed/<slug>.json。feedbackBatch.js take-postponed が書く) があれば due: false (直しのレビューでまた出た後回しで、その機能を待たせない)。
 *   none には postponed: {ask, issues} を添える。ask: true なら、人に 1 回だけ聞く (1 回の上流の差分で直すか、最後のまとめに載せて終えるか)。「載せて終える」印 (postponed: kept) だけなら ask: false。
 *   --fix-notes のときは {ask: false, requested: true, issues} (人がもう直すと頼んでいるので、聞かずに直す)
 * 名指し (--uc / --stage) は 1・2 の後に、3・4・6 に当たるもの (進行中・途中・写し直し待ち) が名指しと別にあれば refuse を返す。
 * --uc では、途中の上流の直しは拒まず continue-upstream (for_uc 付き) を返す。名指しした UC が上流の課題の反映待ちなら 5〜9 へ進み、
 * 選べる上流の差分があればそれを返し、無ければ refuse を返す (進行役は同じ名指しのまま呼び直せる)
 * 答え待ちの確認ページの控え (.distillery/logs/reviews/pending.json。decisionLog.js page-open が書く) があれば、どの action にも pending_page を添える
 * (進行役は、担当を派遣し直さずに、人の答えを記録して閉じてから続ける)。
 * 控えがあるときは、0 と 1 の後で、控えが指す段の action を返す (ほかの判定より先。名指しよりも先):
 *   控えに run があり、その機能が進行中  → continue-feature / 控えの branch が upstream/* で、まだ在る  → continue-upstream (commit がまだ無くても片付けない) /
 *   控えの段が foundation で、branch が main か foundation/*  → foundation (実行設定が先に main に入っていても、上流の課題へ進まない)
 * どれにも当たらない控え (上流で止めた機能が出した確認ページ・プラグイン宛の課題の確認ページなど) は、下の順のまま進む。ただし 2 の片付けは返さない (答えを記録して閉じた後の起動で片付ける)。
 * 控えが無くても、今いる upstream/* に未 commit の変更があれば、片付けずに continue-upstream を返す (commit の前に起動が切れた)
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml } = require('./lib/yaml');
const runState = require('./lib/runState');
const delivery = require('./lib/delivery');
const { cmdScan, listFeedback, postponedMarker } = require('./feedbackBatch');
const { readPending } = require('./decisionLog');

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return { ok: r.status === 0, out: String(r.stdout || '').replace(/\n$/, '') };
}
const refs = (root, prefix) => git(root, ['for-each-ref', '--format=%(refname:short)', prefix]).out.split('\n').filter(Boolean).sort();
const existsAt = (root, rev, p) => git(root, ['cat-file', '-e', `${rev}:${p}`]).ok;
const showAt = (root, rev, p) => { const r = git(root, ['show', `${rev}:${p}`]); return r.ok ? r.out : null; };
const isAncestor = (root, a, b) => git(root, ['merge-base', '--is-ancestor', a, b]).ok;
const ls = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
/** 決定の記録のファイル名 (決定の段の受理の検査 validateAdr.js と同じ形で見る。形が食い違うと、受理された決定を「まだ無い」と読む) */
const { ADR_FILE_RE } = require('../../d2-decide/scripts/validateAdr');
const adrFiles = (names) => names.filter((f) => ADR_FILE_RE.test(f));

function eventsAt(root, rev, slug) {
  const t = showAt(root, rev, `.distillery/runs/${slug}/events.jsonl`);
  return t ? t.split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

/** feature/* の状態: delivered (main の run に main マージの done) / journal (写し直しの記録あり) / paused (上流で止めた) / active */
function features(root) {
  return refs(root, 'refs/heads/feature/').map((branch) => {
    const slug = branch.replace(/^feature\//, '');
    const deliver = showAt(root, 'main', `.distillery/runs/${slug}/stages/deliver.done.yaml`);
    if (deliver != null) return { slug, branch, state: 'delivered', legacy: /^legacy:\s*true\s*$/m.test(deliver) };
    if (fs.existsSync(path.join(root, '.distillery', 'logs', `resume-${slug}.json`))) return { slug, branch, state: 'journal' };
    const paused = runState.pausedEvent(eventsAt(root, branch, slug));
    if (!paused) return { slug, branch, state: 'active' };
    const issues = runState.blockedIssues(paused);
    // 回避済みのプラグイン宛の課題 (main に残る) は、止めた課題に数えない (回避済みに変えたら写し直しへ進む)
    const left = issues.filter((i) => runState.issueStillBlocks(showAt(root, 'main', `docs/feedback/${i.id}.md`))).map((i) => i.id);
    return { slug, branch, state: 'paused', ready: left.length === 0, issues: issues.map((i) => i.id), waiting_on: left };
  });
}

function useCases(root) {
  const f = path.join(root, 'docs', 'requirements', 'use-cases.yaml');
  try { return (parseYaml(fs.readFileSync(f, 'utf8')) || {}).use_cases || []; } catch { return []; }
}

/**
 * 取り込み待ちの PR (控え。開いた順)。作り直しの途中の機能 (作業ブランチはあるが、その先頭に完了の記録が無い) は数えない:
 * main が進んで載せ直した後は、機能の続き (continue-feature) が main マージをやり直し、PR を開き直す
 */
function pendingPrs(root) {
  return delivery.readRecords(root).filter((r) => {
    if (r.kind !== 'feature' || !r.slug) return true;
    if (!git(root, ['rev-parse', '--verify', '-q', `refs/heads/${r.branch}^{commit}`]).ok) return true;
    // 載せ直しの途中 (処理の記録が残る): 付け替えた直後は、完了の記録を退避する前の tree が先頭にある。途中の写し直し (finish-resume) に任せる
    if (fs.existsSync(path.join(root, '.distillery', 'logs', `resume-${r.slug}.json`))) return false;
    return existsAt(root, r.branch, `.distillery/runs/${r.slug}/stages/deliver.done.yaml`);
  });
}

// PR の状態 (deliverPr.js status の prs[].state) → 進行役の次の手順
const PR_STEP = { merged: 'finish', closed: 'closed', needs_push: 'open', behind: 'rebase', ci_failed: 'failed', ci_pending: 'wait', ci_passed: 'merge' };

/** 取り込み待ちの PR の次の手順。状態 (prStatus) が無いか、最初の PR の状態が載っていなければ、状態の照合 (step: check) を返す */
function prAction(pending, prStatus) {
  const brief = (r) => ({ branch: r.branch, number: r.number, kind: r.kind, ...(r.slug ? { slug: r.slug } : {}) });
  const rec = pending[0];
  const st = prStatus && Array.isArray(prStatus.prs) ? prStatus.prs.find((p) => p && p.branch === rec.branch && Number(p.number) === Number(rec.number)) : null;
  if (!st) return { action: 'pr', step: 'check', prs: pending.map(brief) };
  const failing = st.checks && Array.isArray(st.checks.failing) && st.checks.failing.length ? { failing: st.checks.failing } : {};
  return { action: 'pr', step: PR_STEP[st.state] || 'stop', state: st.state, ...brief(rec), ...(st.url ? { url: st.url } : {}), ...failing, ...(pending.length > 1 ? { others: pending.slice(1).map(brief) } : {}) };
}

function decide(rootArg, opts = {}) {
  const pending = readPending(path.resolve(rootArg));
  const action = decideAction(rootArg, { ...opts, pending });
  return pending ? { ...action, pending_page: pending } : action;
}

/**
 * 答え待ちの控えが指す段の action (決まらなければ null)。同じ段の名前 (requirements・decide・foundation) でも、
 * 最初の段か上流の直しかは、控えを開いたときの branch で決まる (branch の無い古い控えは、今の branch で読む)
 */
function pendingAction(root, pending, feats) {
  if (pending.run) {
    const slug = path.basename(String(pending.run));
    const f = feats.find((x) => x.slug === slug);
    if (f && f.state === 'active') return { action: 'continue-feature', slug };
    return null;
  }
  const branch = pending.branch || git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  if (/^upstream\//.test(branch) && git(root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`]).ok) {
    return { action: 'continue-upstream', branch, issue: branch.replace(/^upstream\//, '') };
  }
  if (pending.stage === 'foundation' && (branch === 'main' || /^foundation\//.test(branch))) return { action: 'foundation' };
  return null;
}

/** 今いる branch に、未 commit の変更 (追跡済みの変更か、無視されていない未追跡) があるか */
function dirtyOn(root, branch) {
  if (git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out !== branch) return false;
  return git(root, ['status', '--porcelain', '--untracked-files=all']).out !== '';
}

/** 後回しの課題 (上流を戻し先にするもの)。今の作業ツリーの課題ファイルから読む */
function postponedIssues(root) {
  return listFeedback(root).filter((x) => x.postponed && ['requirements', 'decide', 'foundation'].includes(x.target_step));
}

/** 機能の入口で扱った控えに載っている課題 (作業ツリーの控え。無ければ main の控え。読めなければ空) */
function handledIssues(root, marker) {
  let text = null;
  try { text = fs.readFileSync(path.join(root, marker), 'utf8'); } catch { text = null; }
  if (text === null) { const r = git(root, ['show', `main:${marker}`]); text = r.ok ? r.out : null; }
  try { const data = JSON.parse(text); return Array.isArray(data.issues) ? data.issues.map(String) : []; } catch { return []; }
}

/**
 * uc に添える後回しの課題 ({due, issues, handled})。開いたままの後回しが無ければ何も添えない。
 * due は、人が途中で直すと頼み (fixNotes)、この機能の入口でまだ扱っていないこと。issues は開いたままの課題 (due: false でも、点検の担当へ既知の課題として渡す)
 */
function withPostponed(root, action, fixNotes) {
  const list = postponedIssues(root);
  if (!list.length) return action;
  const marker = postponedMarker(action.slug);
  const handled = existsAt(root, 'main', marker) || fs.existsSync(path.join(root, marker));
  // 機能の入口では、人が頼んだときだけまとめて直す。頼まれなければ、記憶に置いた指摘で機能を待たせない
  // (直しのレビューが次の指摘を生むので、入口ごとに直すと、機能の本体に入る前に何度も通る。予定の機能をすべて作り終えた後に 1 回で直す)
  return { ...action, postponed: { due: Boolean(fixNotes) && !handled, issues: list.map((x) => x.id), handled: handledIssues(root, marker) } };
}

function decideAction(rootArg, { uc = null, stage = null, prStatus = null, pending = null, fixNotes = false } = {}) {
  const root = path.resolve(rootArg);
  const withNotes = (action) => withPostponed(root, action, fixNotes);
  // 0 取り込み待ちの PR (ほかのどの判定より先)
  const mode = delivery.deliveryMode(root);
  if (mode === 'pr') {
    const pending = pendingPrs(root);
    if (pending.length) return prAction(pending, prStatus);
  }
  // 1 最初の段
  // 要求と決定は main に commit して終わる。作業ツリーにあっても main に無ければ、その段の途中で止まっている
  // (確認ページで止まった後の起動で、承認も commit もしていない要求のまま決定へ進んでいた)
  if (!fs.existsSync(path.join(root, 'docs', 'requirements', 'use-cases.yaml'))) return { action: 'requirements' };
  if (!existsAt(root, 'main', 'docs/requirements/use-cases.yaml')) return { action: 'requirements', uncommitted: true };
  // 決定の段の成果物は、決定の記録のファイル (NNNN-<slug>.md) で見る。フォルダの有無では見ない
  // (mid-harness のひな形が docs/adr/README.md を置くので、フォルダだけで見ると決定の段を飛ばす)
  if (!adrFiles(ls(path.join(root, 'docs', 'adr'))).length) return { action: 'decide' };
  if (!adrFiles(git(root, ['ls-tree', '--name-only', 'main', 'docs/adr/']).out.split('\n').map((f) => path.basename(f))).length) return { action: 'decide', uncommitted: true };
  // 基盤は最後に config を main へ commit する。作業ツリーにあっても main に無ければ基盤の途中で止まっている (0.3.0 の実地確認 3 起動目)
  if (!fs.existsSync(path.join(root, '.distillery', 'config.yaml')) || !existsAt(root, 'main', '.distillery/config.yaml')) return { action: 'foundation' };
  const fs_ = features(root);
  // 答え待ちの控えが指す段 (ほかの判定より先。片付けや上流の課題を先に返すと、承認待ちの成果物を置いたまま別の作業に入る)
  if (pending) {
    const p = pendingAction(root, pending, fs_);
    if (p) return p;
  }
  // 2 片付け
  const upstreams = refs(root, 'refs/heads/upstream/');
  const cleanFeatures = fs_.filter((f) => f.state === 'delivered').map((f) => ({ slug: f.slug, legacy: f.legacy }));
  // main へ直接入れる commit の作業ブランチ (main-work/*) と基盤の作業ブランチ (foundation/*) は、PR で取り込むときだけ作る。片付け方は upstream/* と同じ
  const works = [...refs(root, 'refs/heads/main-work/'), ...refs(root, 'refs/heads/foundation/')];
  // commit がまだ無い upstream/* でも、今そこにいて未 commit の変更があれば直しの途中 (片付けない。下の 4 が continue-upstream を返す)
  const inProgress = upstreams.filter((b) => isAncestor(root, b, 'main') && dirtyOn(root, b));
  const cleanUpstream = [...upstreams, ...works].filter((b) => isAncestor(root, b, 'main') && !inProgress.includes(b));
  // 答え待ちの控えがある間は片付けない (答えを記録して閉じた後の起動で片付ける)
  if (!pending && (cleanFeatures.length || cleanUpstream.length)) return { action: 'cleanup', features: cleanFeatures, upstream: cleanUpstream };
  // commit した後、PR を開く前に止まった main-work/* (控えが無い)。開けば 0 の判定に乗る
  if (mode === 'pr') {
    const unopened = refs(root, 'refs/heads/main-work/').filter((b) => !isAncestor(root, b, 'main'));
    if (unopened.length) return { action: 'pr', step: 'open', branch: unopened[0], kind: 'main-work' };
  }
  const active = fs_.filter((f) => f.state === 'active');
  const journals = fs_.filter((f) => f.state === 'journal');
  const ready = fs_.filter((f) => f.state === 'paused' && f.ready);
  const openUpstream = upstreams.filter((b) => !isAncestor(root, b, 'main') || inProgress.includes(b));
  // 名指し: 進行中・途中・写し直し待ちが名指しと別にあれば拒む
  // UC の名指しでは、途中の上流の直しは拒まない: 名指しした UC の点検や作業が生んだ上流の直しを、同じ名指しのまま続けるため
  // (名指しの起動で「もう一度呼ぶ」と自分が作った上流の直しで refuse になり、呼び直し方が無かった。会議室の予約の実地確認)
  // 途中の上流の直しが名指しした UC に由来するかは見ない: 上流の直しは main を進める共有の作業で、終わるまでどの UC も始められない。
  // 拒んでも、名指し無しで呼び直して同じ直しを続けるだけになる (外部レビューの指摘への答え)。for_uc を返し、進行役が完了報告に載せる
  let namedWaiting = null;
  let namedNew = null;
  let namedOwn = [];
  if (uc || stage) {
    const pending = [...active.map((f) => `進行中の機能 ${f.slug}`), ...journals.map((f) => `途中の写し直し ${f.slug}`), ...(uc ? [] : openUpstream.map((b) => `途中の上流の直し ${b}`)), ...ready.map((f) => `写し直し待ちの機能 ${f.slug}`)]
      .filter((p) => !(uc && (p.endsWith(` ${uc}`))));
    if (pending.length) return { action: 'refuse', reason: '先に続けるものがある', pending };
    if (uc) {
      if (openUpstream.length) return { action: 'continue-upstream', branch: openUpstream[0], issue: openUpstream[0].replace(/^upstream\//, ''), for_uc: uc };
      const f = fs_.find((x) => x.slug === uc);
      // 上流の課題の反映待ち: 下の共通の順 (main へ切り替え → 上流の課題) へ進み、選ぶ上流の差分が無いときだけ拒む
      if (f && f.state === 'paused' && !f.ready) namedWaiting = f;
      else {
        if (f && f.state === 'paused') return { action: 'resume', slug: uc };
        if (f && f.state === 'journal') return { action: 'finish-resume', slug: uc };
        const known = useCases(root).find((u) => u && u.slug === uc);
        if (!known) return { action: 'refuse', reason: 'UC 一覧に無い', slug: uc };
        if (String(known.status) === 'done' && !(f && f.state === 'active')) return { action: 'delivered', slug: uc };
        if (f) return { action: 'continue-feature', slug: uc };
        // まだ始めていない機能の名指し: この機能の入口でまとめて直すと決めた課題 (控えに載っているもの) が、まだ課題の置き場に残っていれば、
        // 下の共通の順へ進んで先に直す (要求と決定にまたがるまとめての直しで、要求だけを直した時点で機能を始めない)。
        // 残っていなければ、今までどおり名指しした機能を返す (ほかの機能が待っている上流の課題では、名指しを待たせない)
        // この機能の入口の課題 = 控えに載っているものと、この機能の点検が出したもの (課題の名前に、点検の引き継ぎファイルの名前 precheck-<slug>-<tier> が入る)
        const mine = new Set(handledIssues(root, postponedMarker(uc)));
        const left = listFeedback(root).filter((x) => !x.postponed && (mine.has(x.id) || x.id.includes(`_precheck-${uc}-`)));
        if (!left.length) return withNotes({ action: 'uc', slug: uc });
        namedNew = uc;
        namedOwn = left.map((x) => x.id);
      }
    }
  }
  // 3 進行中の機能
  if (active.length) return { action: 'continue-feature', slug: active[0].slug, ...(active.length > 1 ? { others: active.slice(1).map((f) => f.slug) } : {}) };
  // 4 途中の写し直し・上流の直し
  if (journals.length) return { action: 'finish-resume', slug: journals[0].slug };
  if (openUpstream.length) return { action: 'continue-upstream', branch: openUpstream[0], issue: openUpstream[0].replace(/^upstream\//, '') };
  // ここから main の作業ツリーを読む
  const head = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  if (head !== 'main') return { action: 'switch-main', from: head };
  // 5 push のやり直し (手元で main を早送りする方式だけ。PR で取り込む方式は main へ push しない)
  if (mode === 'local' && git(root, ['remote', 'get-url', 'origin']).ok) {
    const n = git(root, ['rev-list', '--count', 'origin/main..main']);
    if (n.ok && Number(n.out) > 0) return { action: 'push', ahead: Number(n.out) };
  }
  // 6 写し直し待ち
  if (ready.length) return { action: 'resume', slug: ready[0].slug };
  const scan = cmdScan(root);
  const notes = { uncovered_done: scan.uncovered_done, plugin: scan.plugin, paused: fs_.filter((f) => f.state === 'paused').map((f) => ({ slug: f.slug, waiting_on: f.waiting_on })) };
  // 7 旧形式・移行
  if (scan.legacy_runs.length) return { action: 'legacy', runs: scan.legacy_runs, notes };
  if (scan.unfiled_runs.length) return { action: 'migrate', runs: scan.unfiled_runs, notes };
  if (scan.batch && scan.batch.point !== 'none') return { action: 'batch', point: scan.batch.point, notes };
  // 8 連鎖の上限超え
  if (scan.limit_reached.length) return { action: 'limit-chain', chains: scan.limit_reached, limit: scan.chain_limit, notes };
  // 9 上流の課題 (stage= の直接指定は、その段の課題が無くても入る: 要求の差分は持ち越しの片付けを含む)
  const carry = scan.carry_over_rows.length || scan.carry_over_pending.length;
  if (stage === 'requirements' || scan.upstream.requirements.length || carry) return { action: 'requirements-diff', issues: scan.upstream.requirements, carry_over: Boolean(carry), notes };
  if (scan.upstream.decide.length) return { action: 'decide-diff', issues: scan.upstream.decide, notes };
  if (scan.upstream.foundation.length) return { action: 'foundation-diff', issues: scan.upstream.foundation, notes };
  // 名指しした UC が上流の課題の反映待ちで、選べる上流の差分が無い (止まった課題・プラグインの課題を待っている)
  if (namedWaiting) return { action: 'refuse', reason: '上流の課題の反映待ち', slug: uc, waiting_on: namedWaiting.waiting_on };
  // stage=decide / foundation の直接指定で課題が無ければ、その段をやり直す (② / ③)
  if (stage === 'decide' || stage === 'foundation') return { action: stage, notes };
  // 名指しした、まだ始めていない機能: 上流の課題が無くなったので始める (プラグインの課題・開き直しより先。名指しは人の指示)
  if (namedNew) {
    // この機能の入口の課題が、回避していないプラグイン宛の課題に変わって残っている: 名指しでも始めない (待っている本人を通さない)
    const own = scan.plugin_blocking.filter((id) => namedOwn.includes(id));
    if (own.length) return { action: 'plugin-blocked', issues: own, for_uc: namedNew, notes };
    return withNotes({ action: 'uc', slug: namedNew, notes });
  }
  // 10 回避していないプラグインの課題: 新しい機能 (開き直しも) を始める前に人に返す。
  // 進行中の機能・上流の直しは上で先に選ぶ (止めない)。名指し (--uc) は人の指示なので、ここまで来ない (上で uc を返す)
  if (scan.plugin_blocking.length) return { action: 'plugin-blocked', issues: scan.plugin_blocking, notes };
  // 11 開き直し
  if (scan.reopen_targets.length) return { action: 'reopen', target: scan.reopen_targets[0], notes };
  // 12 次の機能
  if (scan.reopened.length) return withNotes({ action: 'uc', slug: scan.reopened[0], reopened: true, notes });
  const paused = new Set(fs_.filter((f) => f.state === 'paused').map((f) => f.slug));
  const next = useCases(root).find((u) => u && u.slug && String(u.status) !== 'done' && !paused.has(u.slug));
  if (next) return withNotes({ action: 'uc', slug: next.slug, notes });
  // 機能がもう無い: 残った後回しの課題は、人に 1 回だけ聞く (載せて終えると決めた印が全件に付いていれば聞かない)
  // 人が直すと頼んでいれば (--fix-notes)、聞かずに直す (requested)
  if (scan.postponed.length) return { action: 'none', notes, postponed: { ask: !fixNotes && scan.postponed.some((x) => !x.kept), ...(fixNotes ? { requested: true } : {}), issues: scan.postponed.map((x) => x.id) } };
  return { action: 'none', notes };
}

function main(argv) {
  const pos = [];
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uc') o.uc = argv[++i];
    else if (argv[i] === '--stage') o.stage = argv[++i];
    else if (argv[i] === '--fix-notes') o.fixNotes = true;
    else if (argv[i] === '--pr-status') {
      const f = argv[++i];
      if (!f || !fs.existsSync(f)) throw new Error(`--pr-status のファイルが無い (deliverPr.js status の出力): ${f}`);
      o.prStatus = JSON.parse(fs.readFileSync(f, 'utf8'));
    }
    else if (argv[i].startsWith('--')) throw new Error(`不明な引数: ${argv[i]}`);
    else pos.push(argv[i]);
  }
  if (pos.length !== 1) throw new Error('nextAction.js <root> [--uc <slug>] [--stage requirements|decide|foundation] [--fix-notes] [--pr-status <ファイル>]');
  if (o.stage && !['requirements', 'decide', 'foundation'].includes(o.stage)) throw new Error(`--stage は requirements|decide|foundation: ${o.stage}`);
  return decide(pos[0], o);
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (e) { console.log(JSON.stringify({ action: 'error', error: e.message })); process.exit(2); }
}

module.exports = { decide, features, pendingPrs, prAction };
