#!/usr/bin/env node
/**
 * decisionLog.js — 決めたことの記録。推奨で決めた答えも人が答えたものも、問いと選択肢ごと残す
 *
 * 書き先: 機能の中は <run>/decisions.jsonl (feature 上で追跡し、squash で機能の 1 commit に入る)、
 *         上流の段 (要求・決定・基盤・要求の差分ほか) は .distillery/decisions.jsonl (その段の commit に入れる)
 * 確認ページの答えを書く場所は 1 つ: 控え (page-open) に run があればその機能の記録、無ければルートの記録 (控えの answers_to)。
 * feature の branch の上では、ルートの記録に書かない (add --root と、--run の無い page-open を exit 1 で拒む。
 * main の側の記録と食い違い、branch を切り替えられなくなる。載せ直しでも衝突する)。
 * 上流で止めた機能の確認ページを閉じる page-close は、答えを書いた機能の記録を feature に commit する (件名 impl(<slug>): answers。作業ツリーを clean に戻す)
 *
 * Usage:
 *   node decisionLog.js add (--run <runDir> | --root <repo>) --handoff <file> --ask <id> --answer <label> --by recommended|human|rule [--provisional]
 *   node decisionLog.js add (--run <runDir> | --root <repo>) --page <page:step:question> --question <text> --answer <label> --by recommended|human|rule [--recommended <label>] [--provisional]
 *   node decisionLog.js add (--run <runDir> | --root <repo>) --handoff <file> --decision D<n> --by recommended      # 担当が決めたこと (引き継ぎファイルの decisions。0.3.0)
 *   node decisionLog.js add-handoff (--run <runDir> | --root <repo>) --handoff <file> --mode auto|recommend [--findings]
 *     引き継ぎファイル 1 つ分をまとめて記録する (推奨で決める問いと、担当が決めたこと)。人に返す問いと進行役が推奨を作る問いは記録せずに返す。回し直して安全
 *   node decisionLog.js list --root <repo> [--since <ISO 時刻>] [--format json|md]
 *     list は上流・すべての run に加えて、上流で止めた feature/* の run の記録を git show で読む (where に paused:feature/<slug>。0.3.0)
 *   node decisionLog.js page-open --root <repo> [--run <runDir>] --stage <段の名前> --file <確認ページ> --ask <問いの ID> [--ask <問いの ID> ...] [--handoff <引き継ぎファイル> ...]
 *     問いの ID は、記録 (add) が作る ID だけを受け付ける (ほかは exit 1。記録と合わない ID を控えると、答えを記録しても閉じられない):
 *     確認ページの問いは page:<step>:<question>、引き継ぎファイルの問いは handoff:<そのファイルの step>:<問いの id>。
 *     引き継ぎファイルの問いを並べるときは、そのファイルを --handoff で渡す (検証役の findings は step が verify)
 *     人に返して止まる前に、答え待ちの確認ページを控える (.distillery/logs/reviews/pending.json。git 管理外)。
 *     控えには、開いたときの branch (branch。nextAction.js が、控えが指す段を返すのに使う) と、開いた時点の決めたことの記録の行数 (log_lines) を持つ。答えに数えるのは、それより後の行だけ
 *     (時刻は秒の単位なので、同じ秒に開き直すと、開き直す前の答えを時刻では区別できない)。
 *     確認ページは .distillery/logs/reviews/ の下に置く (ほかの場所は拒む: 追跡される場所に置くと、次の段の commit に混ざる)
 *     失われたページを開き直す `--replace-missing` は、同じ段と問いの新しいファイルに控えを移し、決定ログの起点を保つ。
 *   node decisionLog.js page-status --root <repo>     答え待ちの確認ページ (無ければ pending: null)
 *   node decisionLog.js page-close --root <repo> [--co-author "<attribution の値>"]
 *     控えた問いすべてに、控えた後の答えが記録されていれば控えを消す。足りなければ exit 1 (足りない問いの ID と、答えを書く記録を返す)。
 *     控えの機能が上流で止まっていれば、答えを書いた機能の記録を feature に commit する (結果の committed)
 * 推奨の無い問い (recommended: null) は、推奨で進めるモードで進行役が推奨を作って --by recommended --provisional で記録してよい (recommended_by: orchestrator)
 *
 * 確認ページの問いの ID は page:<step>:<question> (例 page:requirements:approve、page:review:assumption:<tier>:<A-id>)。
 * 終了コード: 0 = 成功 / 1 = 確認ページの置き場の誤り・答えの足りない page-close / 2 = 引数・読み込みの失敗
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('./lib/yaml');

const BY = new Set(['recommended', 'human', 'rule']);

class Fail extends Error { constructor(msg, code = 2) { super(msg); this.code = code; } }

function logPath({ run, root }) {
  if (run) return path.join(path.resolve(run), 'decisions.jsonl');
  if (root) return path.join(path.resolve(root), '.distillery', 'decisions.jsonl');
  throw new Fail('--run か --root が要る');
}

function parseArgs(argv) {
  const o = {};
  const names = { '--decision': 'decision', '--run': 'run', '--root': 'root', '--ask': 'ask', '--answer': 'answer', '--by': 'by', '--page': 'page', '--question': 'question', '--recommended': 'recommended', '--since': 'since', '--format': 'format', '--mode': 'mode', '--stage': 'stage', '--file': 'file', '--co-author': 'coAuthor' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--provisional') o.provisional = true;
    else if (a === '--findings') o.findings = true;
    else if (a === '--replace-missing') o.replaceMissing = true;
    // --ask は page-open で並べられる (asks)。add は最後の 1 つ (ask) を使う
    else if (a === '--ask') { o.ask = argv[++i]; (o.asks = o.asks || []).push(o.ask); }
    // --handoff は page-open で並べられる (handoffs)。add は最後の 1 つ (handoff) を使う
    else if (a === '--handoff') { o.handoff = argv[++i]; (o.handoffs = o.handoffs || []).push(o.handoff); }
    else if (names[a]) o[names[a]] = argv[++i];
    else throw new Fail(`不明な引数: ${a}`);
  }
  return o;
}

/** 1 件を作る。引き継ぎファイルの問いなら、問い・選択肢・推奨をそこから写す (記録だけで後から読めるように) */
function entryOf(o) {
  if (!o.answer && !(o.handoff && o.decision)) throw new Fail('--answer が要る');
  if (!BY.has(o.by)) throw new Fail(`--by は recommended|human|rule: ${o.by}`);
  const at = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  if (o.handoff && o.decision) {
    // 担当が自分で決めたこと (引き継ぎファイルの decisions)。報告 → 引き継ぎ → 記録 → 一覧まで同じ D<n> で残す
    const text = fs.readFileSync(o.handoff, 'utf8');
    const data = (o.handoff.endsWith('.json') ? JSON.parse(text) : parseYaml(text)) || {};
    const d = (data.decisions || []).find((x) => x && x.id === o.decision);
    if (!d) throw new Fail(`引き継ぎファイルに決めたことが無い: ${o.decision}`);
    const where = o.run ? path.basename(path.resolve(o.run)) : 'upstream';
    // 担当 = 引き継ぎファイルの名前 (<段>[-<tier>]-<ts>)。同じ段の別のティアの D1 と区別する
    const owner = path.basename(o.handoff).replace(/\.(ya?ml|json)$/, '');
    return {
      at, id: `${where}:${owner}:${d.id}`, source: o.handoff, step: data.step || null, kind: 'decision', question: d.topic,
      options: null, recommended: d.choice, answer: d.choice, reason: d.reason, by: o.by, provisional: Boolean(o.provisional),
    };
  }
  if (o.handoff) {
    if (!o.ask) throw new Fail('--handoff には --ask か --decision が要る');
    const text = fs.readFileSync(o.handoff, 'utf8');
    const data = (o.handoff.endsWith('.json') ? JSON.parse(text) : parseYaml(text)) || {};
    if (!data.step && Array.isArray(data.findings)) data.step = 'verify'; // 検証役の findings (引き継ぎファイルの代わり)
    const ask = (data.asks || []).find((a) => a && a.id === o.ask);
    if (!ask) throw new Fail(`引き継ぎファイルに問いが無い: ${o.ask}`);
    const labels = (ask.options || []).map((x) => x.label);
    if (!labels.includes(o.answer)) throw new Fail(`答えが選択肢に無い: ${o.answer}`);
    const noRec = ask.recommended === null || ask.recommended === undefined;
    if (o.by === 'recommended' && noRec && !o.provisional) throw new Fail('推奨の無い問いを推奨で決めるなら --provisional (進行役が作った推奨の仮置き) が要る');
    if (o.by === 'recommended' && !noRec && ask.recommended !== o.answer) throw new Fail(`推奨で決めたと書くが推奨と違う: 推奨 ${ask.recommended}`);
    return {
      at, id: `handoff:${data.step || '?'}:${ask.id}`, source: o.handoff, step: data.step || null, kind: ask.kind, question: ask.question,
      options: labels, recommended: noRec && o.by === 'recommended' ? o.answer : ask.recommended, ...(noRec && o.by === 'recommended' ? { recommended_by: 'orchestrator' } : {}),
      answer: o.answer, by: o.by,
      provisional: Boolean(o.provisional || (o.by === 'recommended' && ask.kind === 'unknown_fact')),
    };
  }
  if (!o.page || !/^page:[a-z0-9-]+:.+$/.test(o.page)) throw new Fail('--page は page:<step>:<question> の形');
  if (!o.question) throw new Fail('--page には --question が要る');
  if (o.by === 'recommended' && o.recommended && o.recommended !== o.answer) throw new Fail(`推奨で決めたと書くが推奨と違う: 推奨 ${o.recommended}`);
  return {
    at, id: o.page, source: 'page', step: o.page.split(':')[1], kind: 'page', question: o.question,
    options: null, recommended: o.recommended || (o.by === 'recommended' ? o.answer : null), answer: o.answer, by: o.by, provisional: Boolean(o.provisional),
  };
}

/** feature の branch の上では、ルートの記録に書かせない (機能の記録に書くか、branch を移ってから書く) */
function assertRootWritable(o) {
  if (o.run || !o.root) return;
  const b = currentBranch(o.root);
  if (b && /^feature\//.test(b)) throw new Fail(`feature の branch の上では、ルートの記録に書かない (今は ${b}。機能の中の答えと決めたことは --run <run> で機能の記録に書く。上流の段の答えは、その段の branch に移ってから --root で書く)`, 1);
}

function add(o) {
  assertRootWritable(o);
  const entry = entryOf(o);
  const file = logPath(o);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  return { added: entry.id, file };
}

/**
 * 引き継ぎファイル 1 つ分をまとめて記録する: 推奨で決める問い (handoff.js route の decide[]) と、担当が決めたこと (decisions[] の D<n>)。
 * 人に返す問い (to_human)・進行役が推奨を作る問い (make_recommendation) は記録せず、振り分けの結果としてそのまま返す (進行役が扱う)。
 * 同じ引き継ぎファイルの同じ ID が記録済みなら書かない (回し直して安全)。
 * 進行役が受理のたびに 1 件ずつ add を呼ぶ補助スクリプトを自作していた (会議室の予約の実地確認)
 */
function addHandoff(o) {
  if (!o.handoff) throw new Fail('--handoff が要る');
  assertRootWritable(o);
  const handoff = require('./handoff');
  const text = fs.readFileSync(o.handoff, 'utf8');
  const raw = (o.handoff.endsWith('.json') ? JSON.parse(text) : parseYaml(text)) || {};
  // 検証役の findings は引き継ぎの欄 (asks と upstream_issues) だけを使う (handoff.js --findings と同じ)
  const data = o.findings ? { schema_version: 'distillery2.handoff/v1', step: 'verify', asks: raw.asks || [], upstream_issues: raw.upstream_issues || [] } : raw;
  const errors = handoff.validate(data);
  if (errors.length) throw new Fail(`引き継ぎファイルが検査に落ちる: ${errors.join(' / ')}`, 1);
  const routed = handoff.route(data, o.mode || 'auto');
  const file = logPath(o);
  const seen = new Set(readLog(file, null).filter((e) => e.source === o.handoff).map((e) => e.id));
  const added = [];
  const skipped = [];
  const put = (extra) => {
    const entry = entryOf({ run: o.run, root: o.root, handoff: o.handoff, by: 'recommended', ...extra });
    if (seen.has(entry.id)) { skipped.push(entry.id); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    seen.add(entry.id);
    added.push(entry.id);
  };
  for (const d of routed.decide) put({ ask: d.id, answer: d.answer });
  for (const d of (o.findings ? [] : (data.decisions || []))) put({ decision: d.id });
  return { added, skipped, file, to_human: routed.to_human, make_recommendation: routed.make_recommendation, issues: routed.issues, needs_info: routed.needs_info, plugin_findings: routed.plugin_findings };
}

function readLog(file, where) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => ({ ...JSON.parse(l), where }));
}

/** feature/* の run の記録 (今その feature にいなければ git show で読む。上流で止めた feature の記録が一覧から消えないように。where は paused:<branch> か active:<branch>) */
function pausedLogs(r) {
  const { spawnSync } = require('node:child_process');
  const git = (args) => spawnSync('git', args, { cwd: r, encoding: 'utf8' });
  const head = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const cur = head.status === 0 ? head.stdout.trim() : null;
  const refs = git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/feature/']);
  if (refs.status !== 0) return [];
  const { pausedEvent } = require('./lib/runState');
  const out = [];
  for (const branch of refs.stdout.split('\n').filter(Boolean)) {
    if (branch === cur) continue;
    const slug = branch.replace(/^feature\//, '');
    const ev = git(['show', `${branch}:.distillery/runs/${slug}/events.jsonl`]);
    if (ev.status !== 0) continue;
    const events = ev.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const state = pausedEvent(events) ? 'paused' : 'active';
    const log = git(['show', `${branch}:.distillery/runs/${slug}/decisions.jsonl`]);
    if (log.status !== 0) continue;
    out.push(...log.stdout.split('\n').filter(Boolean).map((l) => ({ ...JSON.parse(l), where: `${state}:${branch}`, source_state: state })));
  }
  return out;
}

/** 上流の記録と、すべての run (進行中・main マージ済み・開き直しで退避したもの・上流で止めた feature の上のもの) の記録を時刻順に並べる */
function list({ root, since }) {
  if (!root) throw new Fail('--root が要る');
  const r = path.resolve(root);
  const out = readLog(path.join(r, '.distillery', 'decisions.jsonl'), 'upstream');
  out.push(...pausedLogs(r));
  for (const base of [path.join(r, '.distillery', 'runs'), path.join(r, '.distillery', 'archive', 'runs')]) {
    if (!fs.existsSync(base)) continue;
    const stack = [base];
    while (stack.length) {
      const d = stack.pop();
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.name === 'decisions.jsonl') out.push(...readLog(p, path.relative(r, path.dirname(p)).split(path.sep).join('/')));
      }
    }
  }
  return out.filter((e) => !since || e.at >= since).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

function toMarkdown(entries) {
  const head = '| 時刻 | どこで | ID | 問い | 答え | 決め方 |\n|---|---|---|---|---|---|';
  const how = (e) => (e.by === 'human' ? '人' : e.by === 'rule' ? '規則' : `${e.recommended_by === 'orchestrator' ? '進行役が作った推奨' : e.kind === 'decision' ? '担当が決めた' : '推奨'}${e.provisional ? ' (仮置き)' : ''}`);
  const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [head, ...entries.map((e) => `| ${e.at} | ${cell(e.where)} | ${cell(e.id)} | ${cell(e.question)} | ${cell(e.answer)} | ${how(e)} |`)].join('\n');
}

// ---- 答え待ちの確認ページの控え ----

/** 確認ページの置き場 (リポ相対。git 管理外)。確認ページを作る所は、すべてここを出力先に渡す */
const REVIEWS_REL = path.join('.distillery', 'logs', 'reviews');
const pendingPath = (root) => path.join(path.resolve(root), REVIEWS_REL, 'pending.json');
const relPath = (root, p) => path.relative(path.resolve(root), path.resolve(p)).split(path.sep).join('/');

/** 今の branch (git のリポでない・切り離された HEAD なら null) */
function currentBranch(root) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: path.resolve(root), encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/** 答え待ちの控え。無ければ null。あるのに読めなければ例外 (「控えなし」として先へ進ませない) */
function readPending(root) {
  const file = pendingPath(root);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`答え待ちの控えを読めない: ${file} (${e.message})`); }
  let v;
  try { v = JSON.parse(text); } catch (e) { throw new Error(`答え待ちの控えが壊れている: ${file} (${e.message})。確認ページ (同じフォルダの html) の答えを人に確かめ、控えを消してから page-open で控え直す`); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`答え待ちの控えが壊れている: ${file} (オブジェクトでない)。確認ページの答えを人に確かめ、控えを消してから page-open で控え直す`);
  const str = (k) => typeof v[k] === 'string' && v[k] !== '';
  const missing = [
    ...['stage', 'file', 'answers_to'].filter((k) => !str(k)),
    ...(Array.isArray(v.asks) && v.asks.length && v.asks.every((a) => typeof a === 'string' && a) ? [] : ['asks']),
    ...(v.run == null || str('run') ? [] : ['run']),
    ...(v.branch == null || str('branch') ? [] : ['branch']),
  ];
  if (missing.length) throw new Error(`答え待ちの控えが壊れている: ${file} (欄が無いか形が違う: ${missing.join(', ')})。確認ページの答えを人に確かめ、控えを消してから page-open で控え直す`);
  return v;
}

/** 引き継ぎファイルの問いの、記録の ID (entryOf が作る形と同じ: handoff:<step>:<問いの id>。検証役の findings は step が verify) */
function handoffAskIds(file) {
  const text = fs.readFileSync(file, 'utf8');
  const data = (file.endsWith('.json') ? JSON.parse(text) : parseYaml(text)) || {};
  const step = data.step || (Array.isArray(data.findings) ? 'verify' : '?');
  return (data.asks || []).filter((a) => a && a.id).map((a) => `handoff:${step}:${a.id}`);
}

/** 控える問いの ID が、記録 (add) の作る ID かを確かめる。合わない ID を控えると、答えを記録しても page-close が閉じられない */
function checkAskIds(asks, handoffFiles) {
  const known = new Set();
  for (const f of handoffFiles) {
    if (!fs.existsSync(f)) throw new Fail(`--handoff の引き継ぎファイルが無い: ${f}`);
    for (const id of handoffAskIds(f)) known.add(id);
  }
  const bad = [];
  for (const id of asks) {
    if (/^page:[a-z0-9-]+:.+$/.test(id)) continue;
    if (/^handoff:/.test(id)) {
      if (!handoffFiles.length) bad.push(`${id} (引き継ぎファイルの問いは、そのファイルを --handoff で渡す)`);
      else if (!known.has(id)) bad.push(`${id} (渡された引き継ぎファイルの問いではない)`);
      continue;
    }
    bad.push(`${id} (page:<step>:<question> か handoff:<step>:<問いの id> の形ではない)`);
  }
  if (bad.length) throw new Fail(`記録が作らない問いの ID がある: ${bad.join(' / ')}${known.size ? `。渡された引き継ぎファイルの問いの ID: ${[...known].join(', ')}` : ''}`, 1);
}

function replaceMissingPage(root, prev, entry) {
  if (!prev || prev.stage !== entry.stage || prev.branch !== entry.branch || prev.run !== entry.run
    || prev.asks.length !== entry.asks.length || !entry.asks.every((id) => prev.asks.includes(id))) {
    throw new Fail('開き直すページは答え待ちの控えと同じ段・問い・作業ブランチを指定してください', 1);
  }
  const reviews = `${REVIEWS_REL.split(path.sep).join('/')}/`;
  if (!prev.file.startsWith(reviews) || prev.file.split('/').some((part) => part === '.' || part === '..')) {
    throw new Fail('答え待ちの控えが確認ページの置き場を指していません', 1);
  }
  if (fs.lstatSync(path.join(root, prev.file), { throwIfNoEntry: false })) {
    throw new Fail('以前の確認ページがまだ存在します', 1);
  }
  const file = path.join(fs.realpathSync(root), entry.file);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() || fs.realpathSync(file) !== file) {
    throw new Fail('開き直す確認ページは実在する通常ファイルを指定してください', 1);
  }
  return { ...prev, file: entry.file };
}

/** 人に返して止まる前に、答え待ちの確認ページを控える */
function pageOpen(o) {
  if (!o.root) throw new Fail('--root が要る');
  if (!o.stage) throw new Fail('--stage (段の名前) が要る');
  if (!o.file) throw new Fail('--file (確認ページ) が要る');
  const asks = [...new Set((o.asks || []).filter(Boolean))];
  if (!asks.length) throw new Fail('--ask (人に返す問いの ID) が 1 つ以上要る');
  checkAskIds(asks, o.handoffs || (o.handoff ? [o.handoff] : []));
  const rel = relPath(o.root, o.file);
  const dir = `${REVIEWS_REL.split(path.sep).join('/')}/`;
  if (!rel.startsWith(dir)) throw new Fail(`確認ページは ${dir} の下に置く (git 管理外。ほかの場所に置くと、次の段の commit に混ざる): ${rel}`, 1);
  if (!fs.existsSync(path.resolve(o.file))) throw new Fail(`確認ページが無い: ${rel}`, 1);
  const prev = readPending(o.root);
  const run = o.run ? relPath(o.root, o.run) : null;
  const here = currentBranch(o.root);
  if (!run && here && /^feature\//.test(here)) throw new Fail(`feature の branch の上の確認ページは --run <run> を付けて控える (今は ${here}。答えは機能の記録に書く)`, 1);
  const page = { stage: o.stage, file: rel, asks, run, answers_to: pendingLogs(o.root, run)[0].rel, branch: here };
  // 開いたときの branch も控える (自動選択が、控えが指す段を返すのに使う: 同じ段の名前でも、最初の段か上流の直しかは branch で決まる)
  const entry = o.replaceMissing ? replaceMissingPage(o.root, prev, page) : {
    ...page,
    opened_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    log_lines: Object.fromEntries(pendingLogs(o.root, run).map((l) => [l.rel, readLog(l.file, null).length])),
  };
  fs.mkdirSync(path.dirname(pendingPath(o.root)), { recursive: true });
  const tmp = `${pendingPath(o.root)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(entry, null, 2)}\n`);
  fs.renameSync(tmp, pendingPath(o.root)); // 書きかけの控えを残さない
  return { opened: entry, ...(prev ? { replaced: prev } : {}) };
}

/** 確認ページの答えを書く記録 (1 つ: run があればその run の記録、無ければ上流の記録)。rel は控えの log_lines のキー (リポ相対) */
function pendingLogs(root, run) {
  const rels = [run ? `${run}/decisions.jsonl` : '.distillery/decisions.jsonl'];
  return rels.map((rel) => ({ rel, file: path.join(path.resolve(root), rel) }));
}

/**
 * 控えた問いごとの、控えた後に記録された答え (無ければ null)。控えに run があればその run の記録、無ければ上流の記録を読む。
 * 「控えた後」は、控えが持つ行数 (log_lines) より後の行。時刻では決めない (秒の単位なので、同じ秒の開き直しを区別できない)。
 * 記録が控えた時点より短くなっていたら (記録を作り直した)、その記録は先頭から読み、開いた時刻より前の行を除く
 */
function pendingAnswers(root, pending) {
  const lines = pending.log_lines || {};
  const entries = pendingLogs(root, pending.run).flatMap(({ rel, file }) => {
    const all = readLog(file, null);
    const from = Number.isInteger(lines[rel]) ? lines[rel] : null;
    return from !== null && from <= all.length ? all.slice(from) : all.filter((e) => e.at >= pending.opened_at);
  });
  return pending.asks.map((id) => {
    const hit = entries.filter((e) => e.id === id).pop();
    return { id, answer: hit ? hit.answer : null, by: hit ? hit.by : null };
  });
}

function pageStatus(o) {
  if (!o.root) throw new Fail('--root が要る');
  const pending = readPending(o.root);
  if (!pending) return { pending: null };
  const answers = pendingAnswers(o.root, pending);
  return { pending, answers, missing: answers.filter((a) => a.answer == null).map((a) => a.id) };
}

/** 控えた問いすべてに答えが記録されていれば、控えを消す */
function pageClose(o) {
  const st = pageStatus(o);
  if (!st.pending) return { closed: null };
  const place = pendingLogs(o.root, st.pending.run)[0].rel;
  if (st.missing.length) throw new Fail(`答えが記録されていない問いがある (decisionLog.js add ${st.pending.run ? `--run ${st.pending.run}` : '--root <repo>'} で ${place} に記録してから閉じる): ${st.missing.join(', ')}`, 1);
  const committed = commitPausedAnswers(o.root, st.pending, o.coAuthor);
  fs.rmSync(pendingPath(o.root), { force: true });
  return { closed: st.pending.stage, file: st.pending.file, answers: st.answers, ...(committed ? { committed } : {}) };
}

/**
 * 控えの機能が上流で止まっていれば (最後の止まりが blocked_on_upstream)、答えを書いた機能の記録を feature に commit する。
 * 止めた機能は、変更をすべて commit してある。答えの記録だけが未 commit で残ると、main へ切り替えられない
 * (進行中の機能では commit しない: 答えは、その段の commit に入る)
 */
function commitPausedAnswers(root, pending, coAuthor) {
  if (!pending.run) return null;
  const r = path.resolve(root);
  const { readEvents, pausedEvent } = require('./lib/runState');
  const slug = path.basename(pending.run);
  let paused = null;
  try { paused = pausedEvent(readEvents(path.join(r, pending.run))); } catch { return null; }
  if (!paused || currentBranch(r) !== `feature/${slug}`) return null;
  const { spawnSync } = require('node:child_process');
  const git = (args, input = null) => spawnSync('git', args, { cwd: r, encoding: 'utf8', input });
  const rel = `${pending.run}/decisions.jsonl`;
  if (!git(['status', '--porcelain', '--untracked-files=all', '--', rel]).stdout.trim()) return null;
  const msg = [`impl(${slug}): answers`, '', '上流で止めた後の確認ページの答えを、機能の記録に残す'];
  if (coAuthor) msg.push('', `Co-Authored-By: ${coAuthor}`);
  if (git(['add', '--', rel]).status !== 0) throw new Fail(`答えの記録を git add できない: ${rel}`, 1);
  const c = git(['commit', '-q', '-F', '-', '--', rel], `${msg.join('\n')}\n`);
  if (c.status !== 0) throw new Fail(`答えの記録を commit できない (控えは残す。直してから page-close を回し直す): ${String(c.stderr || c.stdout || '').trim().slice(-400)}`, 1);
  return git(['rev-parse', 'HEAD']).stdout.trim();
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const o = parseArgs(rest);
  if (cmd === 'page-open') return JSON.stringify(pageOpen(o));
  if (cmd === 'page-status') return JSON.stringify(pageStatus(o));
  if (cmd === 'page-close') return JSON.stringify(pageClose(o));
  if (cmd === 'add') return JSON.stringify(add(o));
  if (cmd === 'add-handoff') return JSON.stringify(addHandoff(o));
  if (cmd === 'list') {
    const entries = list(o);
    return o.format === 'md' ? toMarkdown(entries) : JSON.stringify({ count: entries.length, entries });
  }
  throw new Fail('decisionLog.js add|add-handoff|list|page-open|page-status|page-close ...');
}

if (require.main === module) {
  try { console.log(main(process.argv.slice(2))); }
  catch (e) { console.log(JSON.stringify({ ok: false, error: e.message })); process.exit(e.code || 2); }
}

module.exports = { add, addHandoff, list, entryOf, toMarkdown, main, pausedLogs, pageOpen, pageStatus, pageClose, readPending, REVIEWS_REL };
