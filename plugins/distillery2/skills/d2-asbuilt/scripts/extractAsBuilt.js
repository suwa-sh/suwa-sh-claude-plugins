#!/usr/bin/env node
/**
 * extractAsBuilt.js — 実装から as-built ドキュメントを抽出する (段階④ の最後)
 *
 * 入力 (すべて任意。無ければ該当節に「なし」と書く):
 *   .distillery/config.yaml                       ティア・契約・docs_root
 *   docs/requirements/use-cases.yaml              UC 一覧 (run の slug で該当 UC を引く)
 *   docs/requirements/requirements.yaml           受入基準
 *   <run>/reports/gates.json / *.json             ゲート結果 (警告扱いで通った検査 = job の advisory を含む)・cucumber JSON・vitest JSON
 *   <run>/attempt-<n>/assumptions.<tier>.yaml     AssumptionRecord
 *   <run>/attempt-<n>/findings.<tier>.yaml        Verifier の findings
 *   <run>/events.jsonl                            review_approved の決定・generated_at の元・片付いた課題 (resumed_after_upstream / carried_issues)
 *   <run>/issues/*.md                             仕様起因の課題 (front matter kind/title)。イベントで片付いたと分かる課題は未決に数えない
 *   contracts/generated/slices/<slug>/contract-slice.json
 *   contracts/uc-index.yaml                       契約と機能の対応表。機能が使うと宣言した操作・コマンド・メッセージ (入口と API の一覧の元)
 *   contracts/generated/openapi.bundle.yaml       api-inventory.md 用
 *   .distillery/runs/<他の slug>/stages/deliver.done.yaml  完了の記録 (api-inventory.md の「実装済み」の元)
 *   docs/design/screens.yaml                      画面 ↔ UC
 *   <run>/reports/depcruise.json (または --depcruise)  dependency-graph.md 用
 *
 * 出力:
 *   docs/as-built/<業務>/<UC>/index.md
 *   docs/as-built/_system/{traceability-index.json, api-inventory.md, dependency-graph.md, index.md}
 *   <run>/reports/asbuilt.json                    抽出の集計 (slug・attempt)。d2-run が受理時に読む
 *
 * シナリオの実行は記録しない。入口からの呼び出しと読み書きは載せず、「どう動くか」の節には案内だけを置く
 * (案内の文の正本は ../../d2-common/scripts/lib/atlasNotice.js)。
 * index.md は読者の問いの順 (何をする → 結果 → 入口 → どう動く (案内) → 何を守る → 決めたこと → 課題 → 証跡 → 付録)。
 * 決定論: 同じ入力なら同じ出力。generated_at のみ最新イベント ts (壁時計ではない)。
 * 要約節は `<!-- 要約:begin <名前> -->…<!-- 要約:end -->` の中身を再実行でも保存する。
 *
 * Usage:
 *   node extractAsBuilt.js --run <runDir> [--cwd <repo>] [--config <path>] [--docs-root <dir>] [--depcruise <path>] [--changed <file>]
 * npm 依存なし。共有ライブラリ (../../d2-common/scripts/lib) のみ。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { stamp, headerLine } = require('../../d2-common/scripts/lib/basis');
const { writeCanonicalJson, readCanonicalJson } = require('../../d2-common/scripts/lib/canonicalJson');
const { readEvents, readDone, currentAttempt, isDone, runDirOf } = require('../../d2-common/scripts/lib/runState');
const { GATES, NOT_APPLICABLE, acceptanceExemption, gateSucceeded, gateRecordReady } = require('../../d2-common/scripts/lib/gateResults');
const { acceptanceIndex, hasAcceptanceIds, uniqueUseCasesBySlug, ucAcceptance } = require('../../d2-common/scripts/lib/acceptance');
const { scenariosOf, scenarioRoots } = require('../../d2-common/scripts/lib/scenarios');
const { HOW_IT_WORKS_HEADING, ATLAS_NOTICE_LINES } = require('../../d2-common/scripts/lib/atlasNotice');
const { listOpenUpstreamNotes } = require('../../d2-common/scripts/feedbackBatch');
const { tierDir, tierOfPath } = require('../../d2-common/scripts/lib/tierPaths');
const { check: checkSummaries } = require('./checkAsBuilt');
const { cmpStr, sortUnique, groupChangedFiles, changedFilesOfRun } = require('./changedFiles');

// ---------------------------------------------------------------------------
// 小道具
// ---------------------------------------------------------------------------

function readTextIfExists(p) { return p && fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; }
function readYamlIfExists(p) { const t = readTextIfExists(p); return t == null ? null : parseYaml(t); }
function readJsonIfExists(p) { const t = readTextIfExists(p); if (t == null) return null; try { return JSON.parse(t); } catch { return null; } }

function ensureWrite(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

function headSha(cwd) {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; }
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = sortKeysDeep(value[k]);
    return out;
  }
  return value;
}

/** YAML front matter を持つ md を {data, body} に分ける。 */
function parseFrontMatter(text) {
  const lines = String(text || '').split('\n');
  if (lines[0] !== '---') return { data: {}, body: text || '' };
  let end = -1;
  for (let i = 1; i < lines.length; i++) if (lines[i] === '---') { end = i; break; }
  if (end < 0) return { data: {}, body: text };
  const data = parseYaml(lines.slice(1, end).join('\n')) || {};
  return { data, body: lines.slice(end + 1).join('\n') };
}

function mdEscape(s) { return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' '); }
function short(sha) { return sha ? String(sha).slice(0, 7) : ''; }

// 内部 ID → 読める言葉
const CATEGORY_JA = { persistence: '永続化', error_handling: 'エラー処理', data_format: 'データ形式', input_validation: '入力検証', security: 'セキュリティ', concurrency: '並行性' };
const VERDICT_JA = { consistent: '仕様と一致', spec_absent: '仕様に無い', contradicts: '仕様と矛盾', unlisted: '未申告' };
const DECISION_JA = { confirmed: '人が承認', auto_confirmed: '自動承認', rejected: '却下' };
const KIND_JA = { rule: 'ルール', contract: '契約', requirement: '要求', foundation: '基盤', scenario: 'シナリオ', implementation: '実装' };
const ja = (map, v, fallback) => (v == null || v === '' ? fallback : (map[v] || String(v)));

// ---------------------------------------------------------------------------
// レポートの解釈 (Context7 で確認済みの形)
// ---------------------------------------------------------------------------

/** cucumber-js の legacy JSON formatter (feature 配列) → シナリオ配列。 */
function parseCucumberReport(json) {
  const out = [];
  if (!Array.isArray(json)) return out;
  for (const feature of json) {
    const featureName = feature && feature.name;
    for (const el of (feature && feature.elements) || []) {
      if (el.type && el.type !== 'scenario' && el.type !== 'scenario_outline') continue;
      const steps = el.steps || [];
      let nanos = 0;
      for (const s of steps) if (s.result && typeof s.result.duration === 'number') nanos += s.result.duration;
      out.push({
        feature: featureName,
        name: el.name,
        tags: (el.tags || []).map((t) => t.name).sort(),
        status: scenarioStatus(steps),
        duration_ms: Math.round(nanos / 1e6),
      });
    }
  }
  out.sort((a, b) => cmpStr(a.name, b.name));
  return out;
}

function scenarioStatus(steps) {
  // hook (Before / After。name が無い) は成功なら本体の結果に数えない: @browser を off で skip したシナリオは
  // 本体が全部 skipped でも After hook が passed になり、passed と誤判定していた。hook の失敗はシナリオの失敗
  const all = steps || [];
  const isHook = (s) => s && (s.name == null || s.name === '' || /^(Before|After)\s*$/.test(String(s.keyword || '')));
  if (all.some((s) => isHook(s) && s.result && s.result.status === 'failed')) return 'failed';
  const body = all.filter((s) => !isHook(s));
  const st = (body.length ? body : all).map((s) => (s.result && s.result.status) || 'unknown');
  if (!st.length) return 'unknown';
  if (st.includes('failed')) return 'failed';
  if (st.includes('undefined')) return 'undefined';
  if (st.includes('ambiguous')) return 'ambiguous';
  if (st.includes('pending')) return 'pending';
  if (st.every((x) => x === 'skipped')) return 'skipped';
  if (st.every((x) => x === 'passed' || x === 'skipped')) return 'passed';
  return 'unknown';
}

/** vitest の JSON reporter → 件数。 */
function parseVitestReport(json) {
  if (!json) return null;
  return {
    total: json.numTotalTests || 0,
    passed: json.numPassedTests || 0,
    failed: json.numFailedTests || 0,
    pending: json.numPendingTests || 0,
    todo: json.numTodoTests || 0,
  };
}

// ---------------------------------------------------------------------------
// 収集
// ---------------------------------------------------------------------------

function collect(opts) {
  const cwd = opts.cwd;
  const runDir = opts.run;
  const slug = path.basename(runDir);
  const config = readYamlIfExists(path.resolve(cwd, opts.config)) || {};
  const docsRoot = opts.docsRoot || config.docs_root || 'docs';
  const docs = (rel) => path.resolve(cwd, docsRoot, rel);

  const ucDoc = readYamlIfExists(docs('requirements/use-cases.yaml')) || {};
  const listedUc = uniqueUseCasesBySlug(ucDoc).get(slug);
  const uc = listedUc || { slug, uc: slug, business: '未分類', buc: '', spec_ids: [], actors: [] };

  const reqDoc = readYamlIfExists(docs('requirements/requirements.yaml')) || {};

  const reportsDir = path.join(runDir, 'reports');
  const gates = readJsonIfExists(path.join(reportsDir, 'gates.json'));
  const ucBdd = parseCucumberReport(readJsonIfExists(path.join(reportsDir, 'uc-bdd.json')));
  const noAcceptance = acceptanceExemption('acceptance', uc);
  const acceptance = noAcceptance ? [] : parseCucumberReport(readJsonIfExists(path.join(reportsDir, 'acceptance-api.json')));
  // ブラウザ受入だけ再実行した結果も証跡・追跡表へ取り込む。同じ cucumber JSON 形。
  const acceptanceBrowser = noAcceptance ? [] : parseCucumberReport(readJsonIfExists(path.join(reportsDir, 'acceptance-browser.json')));
  const scenarios = mergeScenarios(ucBdd, acceptance, acceptanceBrowser);

  // 関与ティアは機能の一覧の確定値。レポートが置いてあるかどうかで範囲を広げない。
  const tiers = (config.tiers || []).filter(t => Array.isArray(uc.tiers) && uc.tiers.includes(t.id));
  const unitByTier = {};
  const contractByTier = {};
  for (const t of tiers) {
    unitByTier[t.id] = parseVitestReport(readJsonIfExists(path.join(reportsDir, `unit.${t.id}.json`)));
    contractByTier[t.id] = parseVitestReport(readJsonIfExists(path.join(reportsDir, `contract.${t.id}.json`)));
  }

  // 契約と機能の対応表 (uc-index)。機能が使うと宣言した契約の要素を、入口と API の一覧の元にする (実行して観測したものではない)
  const ucIndex = readYamlIfExists(path.resolve(cwd, 'contracts/uc-index.yaml'));
  const declared = declaredElements(ucIndex, slug);

  const events = readEvents(runDir);
  const generatedAt = events.length ? events[events.length - 1].ts : '';
  const models = latestModels(events, config);

  const attempt = latestAttempt(runDir);
  const adoptedFrom = attempt === null ? readDone(runDir, 'deliver')?.adopted_from : null;
  let adoptedIndex = null;
  if (adoptedFrom?.kind === 'distillery-impl') {
    const adoptedDir = path.join(runDir, 'adopted');
    const index = path.join(adoptedDir, 'index.yaml');
    if (adoptedFrom.index !== 'adopted/index.yaml' || !fs.lstatSync(adoptedDir).isDirectory()
      || !fs.lstatSync(index).isFile()) throw new Error('旧版の証拠の索引がありません');
    adoptedIndex = path.relative(path.resolve(cwd, docsRoot, 'as-built', uc.business, uc.uc), index)
      .split(path.sep).map(encodeURIComponent).join('/');
  }
  // 前提の処遇: 最新の review_approved の決定に、要求の差分で閉じた印 (assumption_resolved。0.1.32 J2) を重ねる (閉じた印が勝つ)
  const decisions = { ...latestDecisions(events), ...resolvedDecisions(events, attempt) };
  const assumptions = loadAssumptions(runDir, attempt);
  const findings = loadFindings(runDir, attempt);

  // 未決の課題だけを数える。この UC の中で片付いた課題は別に持ち、件数だけを課題の節に出す
  const notes = listOpenUpstreamNotes(cwd).filter(note => !note.from_uc || note.from_uc === slug);
  const allIssues = loadIssues(path.join(runDir, 'issues'), events, notes);
  const issues = allIssues.filter((it) => !it.settled);
  const settledIssueList = allIssues.filter((it) => it.settled);

  const slice = readJsonIfExists(path.resolve(cwd, `contracts/generated/slices/${slug}/contract-slice.json`));
  const openapiBundle = readYamlIfExists(path.resolve(cwd, 'contracts/generated/openapi.bundle.yaml'));
  const screensDoc = readYamlIfExists(docs('design/screens.yaml'));
  const screens = screensRowsForUc(screensDoc, uc);

  // 変更ファイル: --changed 優先、無ければ events の有効な分岐元 (最後の載せ直しの base_head、無ければ branch_started の base_head) から git diff
  let changed = null;
  if (opts.changed) changed = String(readTextIfExists(opts.changed) || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!changed) changed = changedFilesOfRun(cwd, events) || [];
  const files = groupChangedFiles(changed, config.tiers || []);

  const depPath = opts.depcruise ? path.resolve(cwd, opts.depcruise) : path.join(reportsDir, 'depcruise.json');
  const depcruise = readJsonIfExists(depPath);

  const basis = stamp({ requirements: path.join(docsRoot, 'requirements'), adr: path.join(docsRoot, 'adr'), contracts: 'contracts' }, cwd);

  return {
    cwd, runDir, slug, config, docsRoot, docs, uc, listedUc, reqDoc, gates, scenarios,
    tiers, unitByTier, contractByTier, ucIndex, declared, generatedAt, decisions,
    attempt, adoptedIndex, assumptions, findings, issues, settledIssues: settledIssueList, slice, openapiBundle, screens, files, depcruise, basis,
    head: headSha(cwd), models,
  };
}

/** 実行したモデル: events の最後の models_resolved。無ければ config.models (implementer null はセッション既定)。 */
function latestModels(events, config) {
  const ev = [...events].reverse().find((e) => e.type === 'models_resolved');
  // 値はモデル ID だけのはず。注記が混ざっていたら最初の語だけを使う (0.1.10 実走 ④-12: 別名と注記の長い文字列がそのまま出た)
  const idOnly = (v) => (v == null ? null : String(v).trim().split(/[\s(]/)[0] || null);
  if (ev) return { session: idOnly(ev.session), implementer: idOnly(ev.implementer), verifier: idOnly(ev.verifier), source: 'events' };
  const m = (config && config.models) || {};
  return { session: null, implementer: m.implementer || null, verifier: m.verifier || null, source: 'config' };
}

function mergeScenarios(...lists) {
  const map = new Map();
  for (const s of lists.flat()) {
    const key = `${s.feature}\u0000${s.name}`;
    if (!map.has(key)) map.set(key, s);
    else {
      const cur = map.get(key);
      cur.tags = [...new Set([...(cur.tags || []), ...(s.tags || [])])].sort();
      cur.duration_ms = Math.max(cur.duration_ms, s.duration_ms);
      if (statusRank(s.status) > statusRank(cur.status)) cur.status = s.status;
    }
  }
  return [...map.values()].sort((x, y) => cmpStr(x.name, y.name));
}
function statusRank(s) { return { failed: 4, undefined: 3, ambiguous: 3, pending: 2, unknown: 1, skipped: 1, passed: 0 }[s] || 0; }

function latestAttempt(runDir) {
  if (!fs.existsSync(runDir)) return null;
  const nums = fs.readdirSync(runDir).map((n) => n.match(/^attempt-(\d+)$/)).filter(Boolean).map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : null;
}

function loadAssumptions(runDir, attempt) {
  const out = [];
  if (attempt == null) return out;
  const dir = path.join(runDir, `attempt-${attempt}`);
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((n) => /^assumptions\..+\.yaml$/.test(n)).sort()) {
    const doc = readYamlIfExists(path.join(dir, f)) || {};
    for (const a of doc.assumptions || []) out.push({ tier: doc.tier || f.replace(/^assumptions\.|\.yaml$/g, ''), ...a });
  }
  out.sort((a, b) => cmpStr(`${a.tier}\u0000${a.id}`, `${b.tier}\u0000${b.id}`));
  return out;
}

function loadFindings(runDir, attempt) {
  const findings = [];
  const verdicts = [];
  if (attempt == null) return { findings, verdicts };
  const dir = path.join(runDir, `attempt-${attempt}`);
  if (!fs.existsSync(dir)) return { findings, verdicts };
  for (const f of fs.readdirSync(dir).filter((n) => /^findings\..+\.yaml$/.test(n)).sort()) {
    const doc = readYamlIfExists(path.join(dir, f)) || {};
    const tier = doc.tier || f.replace(/^findings\.|\.yaml$/g, '');
    for (const x of doc.findings || []) findings.push({ tier, ...x });
    for (const v of doc.assumption_verdicts || []) verdicts.push({ tier, ...v });
  }
  findings.sort((a, b) => cmpStr(`${a.tier}\u0000${a.id}`, `${b.tier}\u0000${b.id}`));
  verdicts.sort((a, b) => cmpStr(`${a.tier}\u0000${a.id}`, `${b.tier}\u0000${b.id}`));
  return { findings, verdicts };
}

function latestDecisions(events) {
  const approvals = events.filter((e) => e.type === 'review_approved' && e.assumption_decisions);
  if (!approvals.length) return {};
  const approval = approvals[approvals.length - 1];
  const raw = approval.assumption_decisions;
  // 承認の方法 (by: human | recommended)。前提ごとの by が無ければイベントの by を使う
  const withBy = (v) => (v && !v.by && approval.by ? { ...v, by: approval.by } : v);
  const map = {};
  // 前提は tier + id で一意 (別ティアの同 id が上書きし合わないようにする)。
  // tier が付いていれば `${tier}\u0000${id}` を正キーにし、id 単独キーは後方互換のフォールバックとして
  // 「最初に見たものだけ」保持する (ティア付きキーがあればそちらを優先して引く)。
  const put = (tier, id, v0) => {
    if (id == null) return;
    const v = withBy(v0);
    if (tier != null && tier !== '') map[`${tier}\u0000${id}`] = v;
    if (!(id in map)) map[id] = v;
  };
  if (Array.isArray(raw)) for (const d of raw) { if (d && d.id) put(d.tier, d.id, d); }
  else if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) {
    const val = (v && typeof v === 'object') ? v : { decision: v };
    put(val.tier, k, val);
  }
  return map;
}

/**
 * 要求の差分で閉じた前提 (run の assumption_resolved {targets: [{tier, attempt, id}], decision, by}。0.1.32 J2) を tier + id のキーにする。
 * 読むのは as-built が描く attempt (最新) の記録を指す target だけ (最新でない attempt の前提は as-built に出ないので、閉じた印も載せない)。
 * 処遇は `resolved`、`note` に要求の差分の決定の要点。後のイベントが勝つ
 */
function resolvedDecisions(events, attempt) {
  const map = {};
  for (const e of events) {
    if (e.type !== 'assumption_resolved' || !Array.isArray(e.targets)) continue;
    for (const t of e.targets) {
      if (!t || !t.tier || !t.id || Number(t.attempt) !== Number(attempt)) continue;
      map[`${t.tier}\u0000${t.id}`] = { tier: t.tier, id: t.id, decision: 'resolved', note: e.decision || '', by: e.by || 'req: feedback' };
    }
  }
  return map;
}

/** 前提の処遇を tier + id で引く (無ければ id 単独へフォールバック)。 */
function decisionFor(decisions, tier, id) {
  return decisions[`${tier}\u0000${id}`] || decisions[id];
}

function decisionText(d) {
  if (!d) return '未確認';
  return d.decision || d.verdict || d.status || d.resolution || '確認済み';
}

/** 前提の処遇のグループ。承認 (confirmed) は承認の方法で分ける: 推奨案を採った承認 (by: recommended) は人の承認と書かない */
function decisionGroup(d) {
  const t = decisionText(d);
  return t === 'confirmed' && d && d.by === 'recommended' ? 'confirmed_recommended' : t;
}

/**
 * この UC の中で片付いた課題の id (課題のファイル名から `.md` を除いたもの) → 片付き方。
 *   upstream: 上流の差分が反映か取り下げをした (`resumed_after_upstream` の `issues`。写し直しは、課題ファイルが main から消えたことを確かめている)
 *   carried : この UC の段に渡した (`carried_issues` の `issues`。戻し先の段の派遣文に添えて扱い、main マージで課題ファイルを消す)
 * 課題のファイルは片付いた後も `<run>/issues/` に残るので、未決かどうかはイベントで決める。
 */
function settledIssues(events) {
  const map = new Map();
  for (const e of events || []) {
    if (e.type === 'carried_issues') for (const i of e.issues || []) if (i && i.issue) map.set(String(i.issue), 'carried');
  }
  for (const e of events || []) {
    if (e.type === 'resumed_after_upstream') for (const i of e.issues || []) if (i && i.id) map.set(String(i.id), 'upstream');
  }
  return map;
}

/**
 * `<run>/issues/*.md` を読む。片付いた課題 (settledIssues) は `settled` に片付き方を持つ。
 * `issues/consumed/` (その場で巻き戻して直した下書き) は読まない。
 */
function loadIssues(dir, events, notes = []) {
  const out = [];
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.md')).sort() : [];
  const settled = settledIssues(events);
  for (const f of files) {
    const { data } = parseFrontMatter(fs.readFileSync(path.join(dir, f), 'utf8'));
    const id = f.replace(/\.md$/, '');
    out.push({ file: f, kind: data.kind || '未分類', title: data.title || id, settled: settled.get(id) || null });
  }
  const recorded = new Set(files.map(f => f.replace(/\.md$/, '')));
  for (const note of notes) {
    if (recorded.has(note.id) || settled.has(note.id)) continue;
    out.push({ kind: note.kind || '未分類', title: note.title || note.id, note: note.rel });
  }
  return out;
}

function screensRowsForUc(doc, uc) {
  if (!doc) return [];
  const rows = doc.screens || doc.rows || (Array.isArray(doc) ? doc : []);
  const out = [];
  for (const r of rows) {
    // d2-design の screens.yaml は uc_slugs (validateScreens の形)。旧い uc / ucs / uc_slug も受ける
    const ucField = r.uc_slugs || r.uc || r.ucs || r.uc_slug;
    const list = Array.isArray(ucField) ? ucField : [ucField];
    if (list.includes(uc.slug) || list.includes(uc.uc)) out.push(r);
  }
  out.sort((a, b) => cmpStr(a.name || a.screen || '', b.name || b.screen || ''));
  return out;
}

/** slice の openapi から operationId → {method, path} を作る。 */
function operationPaths(slice) {
  const map = {};
  const paths = slice && slice.openapi && slice.openapi.paths;
  if (!paths) return map;
  for (const [p, item] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(item || {})) {
      if (op && op.operationId) map[op.operationId] = { method: method.toUpperCase(), path: p };
    }
  }
  return map;
}

/** config の openapi 契約の provider ティア。 */
function openapiProvider(config) {
  const c = (config.contracts || []).find((x) => x.type === 'openapi');
  return c ? c.provider : null;
}

// ---------------------------------------------------------------------------
// index.md
// ---------------------------------------------------------------------------

const SUMMARY_END = '<!-- 要約:end -->';
const SUMMARY_NAMES = ['概要', '整合性', '課題'];
function summaryBegin(name) { return `<!-- 要約:begin ${name} -->`; }

function yamlScalar(s) {
  const str = String(s == null ? '' : s);
  return /[:#\[\]{}]|^\s|\s$/.test(str) ? JSON.stringify(str) : str;
}

/** 契約と機能の対応表のキー (契約の種類ごとに 1 つ) */
const DECLARED_KEYS = ['operations', 'messages', 'tables', 'commands'];

/**
 * 契約と機能の対応表 (contracts/uc-index.yaml) の、その機能が使うと宣言した契約の要素。
 * 対応表が無い・その機能が無いときは、どのキーも空の配列。
 * @returns {{operations:string[], messages:string[], tables:string[], commands:string[]}}
 */
function declaredElements(ucIndex, slug) {
  const ucs = ucIndex && Array.isArray(ucIndex.ucs) ? ucIndex.ucs : [];
  const entry = ucs.find((u) => u && u.slug === slug) || {};
  const out = {};
  for (const k of DECLARED_KEYS) out[k] = sortUnique((Array.isArray(entry[k]) ? entry[k] : []).map(String));
  return out;
}

/** 契約と機能の対応表から、操作 → それを使うと宣言した機能の slug (昇順) */
function declaredOperationUsers(ucIndex) {
  const map = {};
  for (const u of (ucIndex && Array.isArray(ucIndex.ucs) ? ucIndex.ucs : [])) {
    if (!u || !u.slug) continue;
    for (const op of Array.isArray(u.operations) ? u.operations : []) (map[String(op)] = map[String(op)] || []).push(String(u.slug));
  }
  for (const k of Object.keys(map)) map[k] = sortUnique(map[k]);
  return map;
}

/**
 * 警告扱いで通った検査 (gates.json の job の advisory。runGates.js が、落ちても段を止めない検査に残す)。
 * advisory は 2 つの形: `{kind, exit}` (落ちたが止めない検査。生成物の鮮度・ティアの security) と
 * `{plugin, count, rules, files}` (quality が依存の脆弱性の指摘だけで落ちた)。
 * @returns {Array<{gate:string, name:string, tier:string|null, text:string}>} text = 「generate exit 1」の形
 */
function gateAdvisories(gates, tiers) {
  const out = [];
  for (const g of (gates && gates.gates) || []) {
    for (const j of g.jobs || []) {
      if (j?.tier && tiers && !tiers.some(t => t.id === j.tier)) continue;
      const a = j && j.advisory;
      if (!a) continue;
      const name = `${j.tier ? `${j.tier}:` : ''}${j.name}`;
      const detail = Array.isArray(a.rules) ? `依存の脆弱性 ${a.count == null ? a.rules.length : a.count} 件` : `exit ${a.exit == null ? '不明' : a.exit}`;
      out.push({ gate: g.name, name, tier: j.tier || null, text: `${name} ${detail}` });
    }
  }
  return out;
}

function invalidExemption(gate, uc) {
  return (gate.status === NOT_APPLICABLE || (gate.status === 'pass' && acceptanceExemption(gate.name, uc)))
    && !gateSucceeded(gate, uc);
}

function gateState(gates, uc, slug) {
  if (!gates) return { status: 'unknown' };
  if (gateRecordReady(gates, uc, slug)) return { status: 'pass' };
  const list = gates.gates;
  if (gates.uc !== slug || !Array.isArray(list) || list.length !== GATES.length
    || GATES.some(name => list.filter(g => g?.name === name).length !== 1)) return { status: 'inconsistent' };
  const missing = list.filter(g => g.status === 'missing').map(g => g.name);
  if (gates.all_recorded !== (missing.length === 0)) return { status: 'inconsistent' };
  const failed = list.filter((g) => g.status === 'fail' || invalidExemption(g, uc)).map((g) => g.name);
  if (failed.length) return { status: 'fail', failed };
  if (missing.length) return { status: 'partial', missing };
  return { status: 'inconsistent' };
}

function gatesSummary(gates, uc, tiers, slug) {
  const state = gateState(gates, uc, slug);
  if (state.status === 'unknown') return 'ゲート結果なし';
  if (state.status === 'inconsistent') return 'ゲート記録の不一致';
  const list = gates.gates;
  // 警告扱いで通った検査は、段が pass でも落ちている。「すべて pass」と書かない
  const adv = gateAdvisories(gates, tiers);
  const warn = adv.length ? ` (警告 ${adv.length}: ${adv.map((a) => a.text).join('、')})` : '';
  if (state.status === 'fail') return `**fail** (落ちた段: ${state.failed.join(', ')})${warn}`;
  if (state.status === 'partial') return `部分実行 (未実行: ${state.missing.join(', ')})${warn}`;
  const exempt = list.find((g) => g.status === NOT_APPLICABLE);
  if (exempt) return `${list.filter((g) => g.status === 'pass').length} 段 pass / 受入は対象なし (${mdEscape(exempt.note)})${warn}`;
  return adv.length ? `${list.length} 段 pass${warn}` : `${list.length} 段すべて pass`;
}

function specById(reqDoc) {
  const map = {};
  for (const req of (reqDoc && reqDoc.requirements) || []) for (const s of req.specifications || []) if (s.id) map[s.id] = s;
  return map;
}

/** 受入基準 → シナリオの対応行。 */
function coverageRows(ctx) {
  const rows = [];
  // 受入基準の単位で割り当てた UC (acceptance_ids の欄がある) は、割り当てた ID の行だけ出す (0 件なら行なし)
  if (hasAcceptanceIds(ctx.uc)) {
    const items = ucAcceptance(ctx.uc, acceptanceIndex(ctx.reqDoc)).items.slice().sort((a, b) => cmpStr(a.spec, b.spec) || (a.n || 0) - (b.n || 0) || cmpStr(a.id, b.id));
    for (const it of items) {
      const tag = `@acceptance:${it.id}`;
      const scenarios = ctx.scenarios.filter((s) => (s.tags || []).includes(tag)).map((s) => ({ name: s.name, status: s.status }));
      rows.push({ specId: it.spec, critId: it.id, criterion: it.text === null ? '(requirements.yaml に無い受入基準の ID)' : it.text, scenarios });
    }
    return rows;
  }
  const specMap = specById(ctx.reqDoc);
  for (const specId of (ctx.uc.spec_ids || []).slice().sort(cmpStr)) {
    const spec = specMap[specId];
    const criteria = (spec && spec.acceptance_criteria) || [];
    if (!criteria.length) { rows.push({ specId, critId: '-', criterion: '(受入基準なし)', scenarios: [] }); continue; }
    criteria.forEach((crit, idx) => {
      const critId = `${specId}-${idx + 1}`;
      const tag = `@acceptance:${critId}`;
      const scenarios = ctx.scenarios.filter((s) => (s.tags || []).includes(tag)).map((s) => ({ name: s.name, status: s.status }));
      rows.push({ specId, critId, criterion: crit, scenarios });
    });
  }
  return rows;
}

function findingSeverityById(ctx) {
  const map = {};
  for (const f of ctx.findings.findings) map[`${f.tier}\u0000${f.id}`] = f;
  return map;
}

function buildIndexMd(ctx, preserved) {
  const L = [];
  const basisVal = headerLine(ctx.basis).replace(/^basis:\s*/, '');
  L.push('---');
  L.push(`basis: ${basisVal}`);
  L.push(`generated_at: ${ctx.generatedAt}`);
  L.push(`code: ${ctx.head || ''}`);
  L.push(`uc: ${yamlScalar(ctx.uc.uc)}`);
  L.push(`slug: ${ctx.slug}`);
  L.push(`attempt: ${ctx.attempt == null ? '' : ctx.attempt}`);
  L.push('---');
  L.push('');
  L.push(`# ${ctx.uc.business} / ${ctx.uc.uc}`);
  L.push('');
  L.push('<!-- 要約: 表 1 つ (| 項目 | 内容 | 根拠 |)。行は 誰が / 何をする / 完了の条件。内容は 40 字以内、根拠はコード位置 path:line -->');
  L.push(summaryBegin('概要'));
  if (preserved['概要']) L.push(preserved['概要']);
  L.push(SUMMARY_END);
  L.push('');

  // 結果
  const cov = coverageRows(ctx);
  const adoptedEvidence = ctx.adoptedIndex ? `[旧版の証拠の索引](${ctx.adoptedIndex})` : null;
  const covered = cov.filter((r) => r.scenarios.length).length;
  const scenarioPass = ctx.scenarios.filter((s) => s.status === 'passed').length;
  const isAcc = (s) => (s.tags || []).some((t) => t === '@acceptance' || t.startsWith('@acceptance:'));
  const scenarioAcc = ctx.scenarios.filter(isAcc).length;
  const scenarioBrowser = ctx.scenarios.filter((s) => (s.tags || []).includes('@browser'));
  const decCount = { confirmed: 0, confirmed_recommended: 0, auto_confirmed: 0, rejected: 0, resolved: 0, other: 0 };
  for (const a of ctx.assumptions) {
    const d = decisionGroup(decisionFor(ctx.decisions, a.tier, a.id));
    if (d in decCount) decCount[d] += 1; else decCount.other += 1;
  }
  const issueKinds = {};
  for (const it of ctx.issues) issueKinds[it.kind] = (issueKinds[it.kind] || 0) + 1;
  L.push('## 結果 (抽出)');
  L.push('');
  L.push('| 項目 | 結果 |');
  L.push('|---|---|');
  L.push(`| ゲート | ${gatesSummary(ctx.gates, ctx.listedUc, ctx.tiers, ctx.slug)} |`);
  L.push(`| 受入基準 | ${cov.length && adoptedEvidence && !ctx.scenarios.length
    ? 'distillery2 のシナリオ実行結果なし' : cov.length ? `${covered} / ${cov.length} をシナリオが覆う` : 'なし'} |`);
  const scParts = [];
  if (scenarioAcc) scParts.push(`受入 ${scenarioAcc}`);
  if (scenarioBrowser.length) scParts.push(`ブラウザ ${scenarioBrowser.length}${scenarioBrowser.every((s) => s.status === 'skipped') ? ' (未実行)' : ''}`);
  L.push(`| シナリオ | ${ctx.scenarios.length ? `${ctx.scenarios.length} 本中 ${scenarioPass} 本 pass${scParts.length ? ` (${scParts.join('、')})` : ''}` : 'レポートなし'} |`);
  const decParts = [];
  if (decCount.confirmed) decParts.push(`人が承認 ${decCount.confirmed}`);
  if (decCount.confirmed_recommended) decParts.push(`推奨案で承認 ${decCount.confirmed_recommended}`);
  if (decCount.auto_confirmed) decParts.push(`自動承認 ${decCount.auto_confirmed}`);
  if (decCount.rejected) decParts.push(`却下 ${decCount.rejected}`);
  if (decCount.resolved) decParts.push(`要求の差分で閉じた ${decCount.resolved}`);
  if (decCount.other) decParts.push(`未確認 ${decCount.other}`);
  L.push(`| 実装者が決めた前提 | ${adoptedEvidence || (ctx.assumptions.length ? `${ctx.assumptions.length} 件 (${decParts.join('、')})` : 'なし')} |`);
  const issueParts = Object.keys(issueKinds).sort(cmpStr).map((k) => `${ja(KIND_JA, k, k)} ${issueKinds[k]}`);
  const noteCount = ctx.issues.filter(it => it.note).length;
  if (noteCount) issueParts.push(`うち後回し ${noteCount}`);
  L.push(`| 未決の課題 | ${ctx.issues.length ? `${ctx.issues.length} 件 (${issueParts.join('、')})` : 'なし'} |`);
  L.push('');

  // 入口
  L.push('## 入口 (抽出)');
  L.push('');
  const opPaths = operationPaths(ctx.slice);
  const opText = (op) => { const p = opPaths[op]; return `${op}${p ? ` (${p.method} ${p.path})` : ''}`; };
  const cell = (list) => (list.length ? list.map(mdEscape).join('、') : 'なし');
  const subs = sliceSubscriptions(ctx.slice);
  L.push('| 種類 | 名前 |');
  L.push('|---|---|');
  L.push(`| API | ${cell(ctx.declared.operations.map(opText))} |`);
  L.push(`| コマンド | ${cell(ctx.declared.commands)} |`);
  L.push(`| 画面 | ${cell(ctx.screens.map((s) => s.name || s.screen || s.id))} |`);
  L.push(`| メッセージ | ${cell(ctx.declared.messages)} |`);
  L.push(`| 購読イベント | ${cell(subs)} |`);
  // 上流へのリンク (下流から要求・シナリオ・契約へ戻れるように)
  const up = upstreamLinks(ctx);
  L.push(`| 要求 | ${up.requirements} |`);
  L.push(`| シナリオ | ${up.features} |`);
  L.push(`| 契約 | ${up.contract} |`);
  L.push('');
  L.push('API・コマンド・メッセージは、契約と機能の対応表 (`contracts/uc-index.yaml`) が宣言したものである。実行して観測したものではない。');
  L.push('');

  // どう動くか: 図は描かない。案内だけを置く (文の正本は atlasNotice.js)
  L.push(`## ${HOW_IT_WORKS_HEADING}`);
  L.push('');
  for (const line of ATLAS_NOTICE_LINES) L.push(line);
  L.push('');

  // 何を守るか
  L.push('## 何を守るか (要約)');
  L.push('');
  L.push('<!-- 要約: 表 1 つ (| 守ること | 手段 | 根拠 |)。守ること = 原子性 / 競合 / 冪等 / 障害と副作用。手段は 1 行 1 つ (<br> 区切り、各 40 字以内)、根拠はコード位置 -->');
  L.push(summaryBegin('整合性'));
  if (preserved['整合性']) L.push(preserved['整合性']);
  L.push(SUMMARY_END);
  L.push('');

  // 決めたこと
  L.push('## 決めたこと (転記)');
  L.push('');
  L.push('仕様に書かれておらず、実装者が決めた前提。検証は Verifier の判定、処遇は人レビューの段の結果。');
  L.push('');
  const sevById = findingSeverityById(ctx);
  const verdictById = {};
  for (const v of ctx.findings.verdicts) verdictById[`${v.tier}\u0000${v.id}`] = v;
  const groups = { confirmed: [], confirmed_recommended: [], auto_confirmed: [], rejected: [], resolved: [], other: [] };
  for (const a of ctx.assumptions) {
    const d = decisionGroup(decisionFor(ctx.decisions, a.tier, a.id));
    (groups[d] || groups.other).push(a);
  }
  const groupTitles = [['confirmed', '人が承認した前提'], ['confirmed_recommended', '推奨案で承認した前提'],['auto_confirmed', '自動承認した前提'], ['rejected', '却下した前提'], ['resolved', '要求の差分で閉じた前提'], ['other', '未確認の前提']];
  let any = false;
  for (const [key, title] of groupTitles) {
    const list = groups[key];
    if (!list.length) continue;
    any = true;
    L.push(`### ${title} (${list.length})`);
    L.push('');
    const resolved = key === 'resolved';
    L.push(resolved ? '| ティア | 分類 | 何を決めたか | 検証 | 場所 | 要求の差分の決定 |' : '| ティア | 分類 | 何を決めたか | 検証 | 場所 |');
    L.push(resolved ? '|---|---|---|---|---|---|' : '|---|---|---|---|---|');
    for (const a of list) {
      const v = verdictById[`${a.tier}\u0000${a.id}`];
      const f = v && v.finding_id ? sevById[`${a.tier}\u0000${v.finding_id}`] : null;
      let verdict = v ? ja(VERDICT_JA, v.verdict, '-') : '-';
      if (f && f.severity && f.severity !== 'info') verdict = ['blocker', 'major'].includes(f.severity) ? `**${verdict} (${f.severity})**` : `${verdict} (${f.severity})`;
      const note = resolved ? ` ${mdEscape((decisionFor(ctx.decisions, a.tier, a.id) || {}).note || '-')} |` : '';
      L.push(`| ${a.tier} | ${ja(CATEGORY_JA, a.category, '-')} | ${mdEscape(a.title || a.assumption)} | ${verdict} | ${mdEscape(shortTarget(a.target))} |${note}`);
    }
    L.push('');
    L.push('<details>');
    L.push('<summary>前提の全文</summary>');
    L.push('');
    for (const a of list) L.push(`- **${mdEscape(a.title || a.id)}** (${a.tier}): ${mdEscape(a.assumption)}`);
    L.push('');
    L.push('</details>');
    L.push('');
  }
  if (!any) {
    L.push(adoptedEvidence ? `前提・検証・承認は ${adoptedEvidence} を参照する。` : '実装者が決めた前提なし。');
    L.push('');
  }
  const unlisted = ctx.findings.verdicts.filter((v) => v.verdict === 'unlisted');
  if (unlisted.length) {
    L.push(`### Verifier が見つけた未申告の判断 (${unlisted.length})`);
    L.push('');
    L.push('| ティア | 判断 | 場所 |');
    L.push('|---|---|---|');
    for (const v of unlisted) L.push(`| ${v.tier} | ${mdEscape(v.assumption)} | ${mdEscape(shortTarget(v.target))} |`);
    L.push('');
  }
  // 前提に紐づかない指摘 (uc_intent 等)
  const linked = new Set(ctx.findings.verdicts.map((v) => `${v.tier}\u0000${v.finding_id}`));
  const other = ctx.findings.findings.filter((f) => !linked.has(`${f.tier}\u0000${f.id}`) && ['blocker', 'major', 'minor'].includes(f.severity));
  if (other.length) {
    const majors = other.filter((f) => f.severity !== 'minor');
    const minors = other.filter((f) => f.severity === 'minor');
    L.push(`### Verifier の指摘 (前提以外、${other.length})`);
    L.push('');
    const line = (f) => `- ${f.severity !== 'minor' ? `**${f.severity}** ` : ''}${mdEscape(f.title || f.claim || f.kind)} (${f.tier}${f.target ? `, ${shortTarget(f.target)}` : ''})`;
    for (const f of majors) L.push(line(f));
    if (minors.length) {
      if (majors.length) L.push('');
      L.push('<details>');
      L.push(`<summary>minor ${minors.length} 件</summary>`);
      L.push('');
      for (const f of minors) L.push(line(f));
      L.push('');
      L.push('</details>');
    }
    L.push('');
    L.push('<details>');
    L.push('<summary>指摘の全文</summary>');
    L.push('');
    for (const f of other) L.push(`- **${mdEscape(f.title || f.id)}** (${f.tier}, ${f.severity}): ${mdEscape(f.claim || f.kind)}`);
    L.push('');
    L.push('</details>');
    L.push('');
  }

  // 課題
  L.push('## 課題 (抽出 + 要約)');
  L.push('');
  if (ctx.issues.length) {
    L.push('| 種類 | 課題 |');
    L.push('|---|---|');
    for (const it of ctx.issues) {
      const link = it.note && relLink(ctx, path.join(ctx.cwd, it.note), it.title);
      const title = link || mdEscape(it.title);
      L.push(`| ${ja(KIND_JA, it.kind, it.kind)}${it.note ? ' (後回し)' : ''} | ${title} |`);
    }
  } else L.push('未決の課題なし。');
  L.push('');
  const settledList = ctx.settledIssues || [];
  if (settledList.length) {
    const up = settledList.filter((it) => it.settled === 'upstream').length;
    const carried = settledList.length - up;
    const parts = [];
    if (up) parts.push(`上流の差分で反映か取り下げ ${up}`);
    if (carried) parts.push(`この UC の段で扱った ${carried}`);
    L.push(`片付いた課題 ${settledList.length} 件は数えない (${parts.join('、')})。`);
    L.push('');
  }
  L.push('<!-- 要約: 表 1 つ (| 課題 | 背景 | 今の実装 | 対処 | 根拠 |)。課題 1 つ 1 行、セルは 40 字以内、根拠はコード位置 -->');
  L.push(summaryBegin('課題'));
  if (preserved['課題']) L.push(preserved['課題']);
  L.push(SUMMARY_END);
  L.push('');

  // 証跡
  L.push('## 証跡 (抽出)');
  L.push('');
  if (adoptedEvidence) {
    L.push(`乗り換え時に保存した試行の記録は ${adoptedEvidence} にある。`);
    L.push('');
  }
  if (ctx.gates && ctx.gates.gates) {
    L.push(`ゲート: ${ctx.gates.gates.map((g) => `${g.name} ${g.status}`).join(' / ')}`);
    L.push('');
    const adv = gateAdvisories(ctx.gates, ctx.tiers);
    if (adv.length) {
      L.push('警告扱いで通った検査 (落ちたが、段は止めない決まりの検査):');
      L.push('');
      for (const a of adv) L.push(`- ${mdEscape(a.text)} (${a.gate} の段)`);
      L.push('');
    }
  }
  const involved = ctx.tiers.filter((t) => ctx.unitByTier[t.id] || ctx.contractByTier[t.id]);
  if (involved.length) {
    L.push('| ティア | 単体 (pass/total) | 契約 (pass/total) |');
    L.push('|---|---|---|');
    for (const t of involved) {
      const u = ctx.unitByTier[t.id];
      const c = ctx.contractByTier[t.id];
      L.push(`| ${t.id} | ${u ? `${u.passed}/${u.total}` : '-'} | ${c ? `${c.passed}/${c.total}` : '-'} |`);
    }
    L.push('');
  }
  if (cov.length) {
    L.push('受入基準の対応:');
    L.push('');
    L.push('| 基準 | 内容 | シナリオ (結果) |');
    L.push('|---|---|---|');
    for (const r of cov) {
      const sc = r.scenarios.map((s) => `${s.name} (${s.status})`);
      const result = sc.length ? sc.map(mdEscape).join('<br>')
        : adoptedEvidence && !ctx.scenarios.length ? 'distillery2 の実行結果なし' : '**未カバー**';
      L.push(`| ${r.critId === '-' ? r.specId : r.critId} | ${gwtLines(r.criterion)} | ${result} |`);
    }
    L.push('');
  }

  // 付録
  L.push('## 付録 (抽出)');
  L.push('');
  L.push('<details>');
  L.push(`<summary>変更ファイル (${ctx.files.all.length})</summary>`);
  L.push('');
  if (Object.keys(ctx.files.byTier).length || ctx.files.other.length) {
    for (const tier of Object.keys(ctx.files.byTier).sort(cmpStr)) {
      L.push(`- ${tier} (${ctx.files.byTier[tier].length})`);
      for (const f of ctx.files.byTier[tier]) L.push(`  - ${f}`);
    }
    if (ctx.files.other.length) {
      L.push(`- その他 (${ctx.files.other.length})`);
      for (const f of ctx.files.other) L.push(`  - ${f}`);
    }
  } else L.push('- なし');
  L.push('');
  L.push('</details>');
  L.push('');
  L.push('<details>');
  L.push(`<summary>シナリオの実行結果 (${ctx.scenarios.length})</summary>`);
  L.push('');
  if (ctx.scenarios.length) {
    L.push('| シナリオ | 種別 | 結果 | 時間 (ms) |');
    L.push('|---|---|---|---|');
    for (const s of ctx.scenarios) {
      const kinds = [];
      if (isAcc(s)) kinds.push('受入');
      if ((s.tags || []).includes('@browser')) kinds.push('ブラウザ');
      L.push(`| ${mdEscape(s.name)} | ${kinds.join('・') || 'UC'} | ${s.status} | ${s.duration_ms} |`);
    }
  } else L.push('シナリオレポートなし。');
  L.push('');
  L.push('</details>');
  L.push('');
  L.push('<details>');
  L.push('<summary>生成情報</summary>');
  L.push('');
  L.push(`- 上流: ${basisVal ? basisVal.replace(/@([0-9a-f]{40})/g, (_, h) => '@' + short(h)) : 'なし'}`);
  L.push(`- コード: ${short(ctx.head) || '不明'}`);
  L.push(`- 生成日時: ${ctx.generatedAt || '不明'} / 実行試行: ${ctx.attempt == null ? 'なし' : ctx.attempt}`);
  const m = ctx.models;
  const modelText = m.source === 'events'
    ? `実装 ${m.implementer || '不明'} / 検証 ${m.verifier || '不明'} / オーケストレータ ${m.session || '不明'}`
    : `実装 ${m.implementer || 'セッション既定 (未解決)'} / 検証 ${m.verifier || '不明'} (config の設定値。実行時の解決名は未記録)`;
  L.push(`- モデル: ${modelText}`);
  L.push('- 凡例: (抽出) はスクリプトが生成、(要約) は LLM がコード位置を根拠に書く、(転記) は実行記録からの写し、(案内) は別の道具で見るものの案内');
  L.push('');
  L.push('</details>');
  L.push('');

  return L.join('\n');
}

/** as-built から見た相対リンク。実在しなければ null。 */
function relLink(ctx, absPath, label) {
  if (!absPath || !fs.existsSync(absPath)) return null;
  const from = path.resolve(ctx.cwd, ctx.docsRoot, 'as-built', ctx.uc.business, ctx.uc.uc);
  const rel = path.relative(from, absPath).split(path.sep).map((seg) => (seg === '..' || seg === '.' ? seg : encodeURIComponent(seg))).join('/');
  return `[${mdEscape(label)}](${rel})`;
}

/** 上流 (要求 / シナリオ / 契約 slice) へのリンク。シナリオは、実行設定の置き場 (testing.scenarios。既定は features/) から @uc:<slug> タグで探す。 */
function upstreamLinks(ctx) {
  const specs = (ctx.uc.spec_ids || []).slice().sort(cmpStr);
  const reqMd = relLink(ctx, ctx.docs('requirements/requirements.md'), '要求仕様書');
  const requirements = specs.length ? `${specs.join(', ')}${reqMd ? ` (${reqMd})` : ''}` : 'なし';
  const featureFiles = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmpStr(a.name, b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.feature') && new RegExp(`@uc:${ctx.slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`).test(fs.readFileSync(p, 'utf8'))) featureFiles.push(p);
    }
  };
  for (const d of scenarioRoots(scenariosOf(ctx.config))) walk(path.resolve(ctx.cwd, d));
  const features = featureFiles.map((p) => relLink(ctx, p, path.basename(p))).filter(Boolean).join('<br>') || 'なし';
  const contract = relLink(ctx, path.resolve(ctx.cwd, 'contracts', 'generated', 'slices', ctx.slug, 'contract-slice.json'), 'contract-slice.json') || 'なし';
  return { requirements, features, contract };
}

/** 受入基準 "Given … When … Then …" を 3 行 (`<br>`) に分ける。分けられなければそのまま。 */
function gwtLines(text) {
  const t = mdEscape(text);
  const parts = t.split(/\s+(?=(?:When|Then)\s)/);
  return parts.length > 1 ? parts.join('<br>') : t;
}

function shortTarget(t) {
  if (!t) return '-';
  return String(t).split(/,\s*/).map((x) => x.trim().split('/').pop()).join(', ');
}

function sliceSubscriptions(slice) {
  const out = [];
  const async = slice && slice.asyncapi;
  if (!async) return out;
  const channels = async.channels || {};
  for (const ch of Object.values(channels)) {
    if (ch && ch.subscribe && ch.subscribe.message) {
      const m = ch.subscribe.message;
      if (m.name) out.push(m.name);
    }
  }
  return [...new Set(out)].sort(cmpStr);
}

/**
 * 既存 index.md から要約ブロックの中身を取り出す。名前付き (`<!-- 要約:begin 概要 -->`) は名前で、
 * 旧形式の名前無しブロックは出現順に [整合性, 課題] へ対応づける。
 */
function extractPreserved(text) {
  const out = {};
  if (!text) return out;
  const re = /<!-- 要約:begin(?: ([^\s>]+))? -->\n?([\s\S]*?)<!-- 要約:end -->/g;
  const legacyOrder = ['整合性', '課題'];
  let m;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    const name = m[1] || legacyOrder[i] || `_${i}`;
    const inner = m[2].replace(/\n+$/, '').replace(/^\n+/, '');
    if (inner) out[name] = inner;
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// _system/*
// ---------------------------------------------------------------------------

/** 追跡表の機能ごとの欄 (シナリオ・変更ファイル・ゲート)。契約の要素との対応は持たない (正本は contracts/uc-index.yaml) */
function ucEntry(ctx) {
  const { status } = gateState(ctx.gates, ctx.listedUc, ctx.slug);
  return {
    business: ctx.uc.business,
    uc: ctx.uc.uc,
    spec_ids: (ctx.uc.spec_ids || []).slice().sort(cmpStr),
    scenarios: ctx.scenarios.map((s) => ({ name: s.name, tags: s.tags, status: s.status })),
    files: ctx.files.all,
    gates: status,
    gates_complete: status === 'pass' || (status === 'fail' && ctx.gates.all_recorded),
    generated_at: ctx.generatedAt,
    as_built: `${ctx.docsRoot}/as-built/${ctx.uc.business}/${ctx.uc.uc}/`,
  };
}

/** 0.4.0 までの追跡表が持っていた、実行の記録に由来する欄 (読み込んだ既存の機能の欄から落とす) */
const DROPPED_UC_KEYS = ['operations', 'tables', 'tables_rw', 'setup_tables_rw', 'setup_operations', 'messages', 'instrumentation_gaps', 'instrumentation_happy_gaps'];

/** 横断の対応 (受入基準 → 機能とシナリオ) を、全機能の欄から作り直す */
function rebuildIndex(index) {
  const acceptance = {};
  for (const slug of Object.keys(index.ucs).sort(cmpStr)) {
    const e = index.ucs[slug];
    for (const k of DROPPED_UC_KEYS) delete e[k];
    for (const sc of e.scenarios || []) {
      for (const tag of sc.tags || []) {
        if (tag.startsWith('@acceptance:')) {
          const key = tag.slice('@acceptance:'.length);
          const rec = (acceptance[key] = acceptance[key] || { ucs: [], scenarios: [] });
          if (!rec.ucs.includes(slug)) rec.ucs.push(slug);
          if (!rec.scenarios.includes(sc.name)) rec.scenarios.push(sc.name);
        }
      }
    }
  }
  for (const r of Object.values(acceptance)) { r.ucs.sort(cmpStr); r.scenarios.sort(cmpStr); }
  index.acceptance = acceptance;
  return index;
}

/** 機能が完了しているか: 完了の記録 (stages/deliver.done.yaml) があるか、いま記録を作っている機能か (人レビューまで済み、この記録と同じ commit で main に入る) */
function isDelivered(ctx, slug) {
  return slug === ctx.slug || isDone(runDirOf(ctx.cwd, slug), 'deliver');
}

function buildApiInventory(ctx) {
  const L = [];
  L.push('# API インベントリ (抽出)');
  L.push('');
  if (!ctx.openapiBundle) { L.push('openapi bundle なし。'); L.push(''); return L.join('\n'); }
  L.push('「使う UC」は、契約と機能の対応表 (`contracts/uc-index.yaml`) が宣言した対応である (実行して観測したものではない)。');
  L.push('「実装済み」は、使う UC のどれかが完了している (完了の記録がある。いま記録を作っている UC を含む) ことを指す。');
  L.push('');
  const users = declaredOperationUsers(ctx.ucIndex);
  const provider = openapiProvider(ctx.config);
  const ops = [];
  const paths = ctx.openapiBundle.paths || {};
  for (const [p, item] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(item || {})) {
      if (op && op.operationId) ops.push({ operationId: op.operationId, method: method.toUpperCase(), path: p });
    }
  }
  ops.sort((a, b) => cmpStr(a.operationId, b.operationId));
  L.push('| operationId | method path | provider | 使う UC | 状態 |');
  L.push('|---|---|---|---|---|');
  for (const op of ops) {
    const ucList = users[op.operationId] || [];
    const state = !ucList.length ? '未使用' : ucList.some((s) => isDelivered(ctx, s)) ? '実装済み' : '未実装';
    L.push(`| ${op.operationId} | ${op.method} ${op.path} | ${provider || '-'} | ${ucList.join(', ') || '-'} | ${state} |`);
  }
  L.push('');
  return L.join('\n');
}

function buildDependencyGraph(ctx) {
  const L = [];
  L.push('# 依存グラフ (抽出)');
  L.push('');
  const tiers = (ctx.config.tiers || []).map(t => ({ id: t.id, dir: tierDir(t) }));
  const modules = (Array.isArray(ctx.depcruise?.modules) ? ctx.depcruise.modules : [])
    .filter(m => typeof m?.source === 'string' && m.source);
  const observed = new Set(modules.map(m => tierOfPath(m.source, tiers)));
  const missing = tiers.filter(t => !observed.has(t.id));

  if (modules.length) {
    // 実態: dependency-cruiser の JSON からティア / パッケージ単位の依存を描く。
    L.push('## 実態 (dependency-cruiser)');
    L.push('');
    L.push('コードの import から抽出した範囲の依存。');
    L.push('');
    // まとめる単位はティアのフォルダ (実行設定の dir) と packages/<名前>
    const dirsById = new Map(tiers.map(t => [t.id, t.dir]));
    const collapse = (mod) => {
      if (typeof mod !== 'string' || !mod) return null;
      const s = mod.replace(/^\.\//, '');
      const dir = dirsById.get(tierOfPath(s, tiers));
      if (dir) return dir;
      const m = s.match(/^(apps\/[^/]+|packages\/[^/]+)/);
      return m ? m[1] : s.split('/').slice(0, 1)[0];
    };
    // ノードは modules[].source からも集める。ティア内 import だけで
    // ティア間の辺が無いティアも、実態として存在する以上ノードとして描く。
    const nodes = new Set();
    const edges = new Set();
    for (const mod of modules) {
      const from = collapse(mod.source);
      if (from) nodes.add(from);
      for (const dep of mod.dependencies || []) {
        const to = collapse(dep.resolved || dep.module);
        if (to) nodes.add(to);
        if (from && to && from !== to) edges.add(`${from}\u0000${to}`);
      }
    }
    L.push('```mermaid');
    L.push('graph LR');
    for (const n of [...nodes].sort(cmpStr)) L.push(`  ${nodeId(n)}["${n}"]`);
    for (const e of [...edges].sort(cmpStr)) { const [a, b] = e.split('\u0000'); L.push(`  ${nodeId(a)} --> ${nodeId(b)}`); }
    L.push('```');
    L.push('');
    const violations = (ctx.depcruise.summary && ctx.depcruise.summary.violations) || [];
    L.push('## 違反');
    L.push('');
    if (violations.length) {
      L.push('| from | to | rule | severity |');
      L.push('|---|---|---|---|');
      for (const v of violations.slice().sort((a, b) => cmpStr(a.from, b.from))) {
        L.push(`| ${mdEscape(v.from)} | ${mdEscape(v.to)} | ${mdEscape(v.rule && v.rule.name)} | ${mdEscape(v.rule && v.rule.severity)} |`);
      }
    } else L.push(missing.length ? '実態を抽出した範囲では違反なし。' : '違反なし。');
    L.push('');
    if (!missing.length) return L.join('\n');
  }
  // 構造化された実態が足りないときも、設定から全ティアと契約の向きを示す。
  L.push('## 決定からの図');
  L.push('');
  L.push('実行設定のティアと契約から描いた決定上の依存 (契約の consumer → provider)。');
  L.push('');
  const reason = ctx.depcruise?.unavailable
    || (modules.length ? '抽出結果にこのフォルダのソースが無い' : '依存を示す抽出結果が無い');
  for (const t of missing) L.push(`- ${mdEscape(t.dir)}: 実態の図を作れなかった (${mdEscape(reason)})`);
  if (!modules.length && !missing.length) L.push(`実態の図を作れなかった (${mdEscape(reason)})。`);
  const archCheck = ctx.gates?.gates?.find(g => g.name === 'static')?.jobs?.find(j => j.name === 'arch_test');
  if (ctx.config.commands?.arch_test || archCheck) {
    const status = { pass: 'pass', fail: 'fail', skipped: '未実行' }[archCheck?.status] || '結果の記録なし';
    const exit = Number.isInteger(archCheck?.exit) ? ` (exit ${archCheck.exit})` : '';
    L.push('');
    L.push(`依存の向きの検査 (static): ${status}${exit}。実行結果からはティア別の依存の辺を特定できない。`);
  }
  L.push('');
  const contracts = ctx.config.contracts || [];
  const dirOf = new Map(tiers.map(t => [t.id, t.dir]));
  const label = (id) => dirOf.get(id) || id;
  const edges = new Set();
  for (const c of contracts) {
    if (!c.provider) continue;
    for (const consumer of (c.consumers || [])) {
      edges.add(`${label(consumer)}\u0000${label(c.provider)}\u0000${c.id}`);
    }
  }
  L.push('```mermaid');
  L.push('graph LR');
  const nodes = new Set(tiers.map((t) => label(t.id)));
  for (const e of [...edges].sort(cmpStr)) { const [a, b] = e.split('\u0000'); nodes.add(a); nodes.add(b); }
  for (const n of [...nodes].sort(cmpStr)) L.push(`  ${nodeId(n)}["${n}"]`);
  for (const e of [...edges].sort(cmpStr)) {
    const [a, b, id] = e.split('\u0000');
    L.push(`  ${nodeId(a)} -->|${mdEscape(id)}| ${nodeId(b)}`);
  }
  L.push('```');
  L.push('');
  return L.join('\n');
}
// フォルダ名を可逆に符号化する。区切り文字の違いで別のティアが同じノードになるのを防ぐ。
function nodeId(dir) { return 'n_' + Buffer.from(dir, 'utf8').toString('hex'); }

function buildSystemIndex(index) {
  const L = [];
  L.push('# 実装の記録 (UC ごと)');
  L.push('');
  L.push('UC 名を押すと、その UC の記録 (概要 → 結果 → 入口 → 何を守るか → 決めたこと → 課題 → 証跡) に移る。');
  L.push('');
  for (const line of ATLAS_NOTICE_LINES) L.push(line);
  L.push('');
  L.push('| 業務 | UC (記録へ) | ゲート | 生成日時 |');
  L.push('|---|---|---|---|');
  let lastBiz = null;
  for (const slug of Object.keys(index.ucs).sort((a, b) => cmpStr(`${index.ucs[a].business}\u0000${index.ucs[a].uc}`, `${index.ucs[b].business}\u0000${index.ucs[b].uc}`))) {
    const e = index.ucs[slug];
    const biz = e.business === lastBiz ? '' : mdEscape(e.business);
    lastBiz = e.business;
    // このファイル (docs/as-built/_system/index.md) から見た相対パス
    const rel = path.relative(path.join(index.__docsRoot || 'docs', 'as-built', '_system'), path.join(e.as_built, 'index.md')).split(path.sep).map((x) => (x === '..' ? x : encodeURIComponent(x))).join('/');
    L.push(`| ${biz} | [${mdEscape(e.uc)}](${rel}) | ${e.gates || '-'} | ${e.generated_at || '-'} |`);
  }
  L.push('');
  L.push('横断して見る: [API インベントリ](api-inventory.md) / [依存グラフ](dependency-graph.md) / [追跡表 (機械向け)](traceability-index.json)');
  L.push('');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// メイン
// ---------------------------------------------------------------------------

function run(opts) {
  const ctx = collect(opts);
  const asBuiltDir = path.resolve(ctx.cwd, ctx.docsRoot, 'as-built', ctx.uc.business, ctx.uc.uc);
  const systemDir = path.resolve(ctx.cwd, ctx.docsRoot, 'as-built', '_system');

  const indexPath = path.join(asBuiltDir, 'index.md');
  const preserved = extractPreserved(readTextIfExists(indexPath));
  const indexMd = buildIndexMd(ctx, preserved);
  // 引き継いだ要約 (旧形式の文章を含む) が書式規則を満たすか。違反は d2-asbuilt が書き直す (checkAsBuilt.js がゲート)
  const summaryViolations = checkSummaries(indexMd).violations.filter((v) => !/R1/.test(v.rule));
  const summary = () => ({ asBuiltDir, systemDir, slug: ctx.slug, scenarios: ctx.scenarios.length, operations: ctx.declared.operations.length, summary_violations: summaryViolations.length });
  ensureWrite(indexPath, indexMd);
  // 前の版が書いた、いまは作らないファイルを消す (古い図を残さない): coverage.md (0.1.4 まで)、実行の記録から描いた図 (0.4.0 まで)
  for (const stale of [path.join(asBuiltDir, 'coverage.md'), path.join(asBuiltDir, 'sequence.md'), path.join(systemDir, 'data-flow.md')]) fs.rmSync(stale, { force: true });

  // traceability-index.json (マージ)
  fs.mkdirSync(systemDir, { recursive: true });
  const indexJsonPath = path.join(systemDir, 'traceability-index.json');
  let index = { ucs: {}, acceptance: {} };
  if (fs.existsSync(indexJsonPath)) {
    try { index = readCanonicalJson(indexJsonPath); } catch { index = JSON.parse(fs.readFileSync(indexJsonPath, 'utf8')); }
  }
  index.ucs = index.ucs || {};
  index.ucs[ctx.slug] = ucEntry(ctx);
  rebuildIndex(index);
  const ordered = { ucs: {}, acceptance: index.acceptance };
  for (const slug of Object.keys(index.ucs).sort(cmpStr)) ordered.ucs[slug] = index.ucs[slug];
  writeCanonicalJson(indexJsonPath, sortKeysDeep(ordered));

  ensureWrite(path.join(systemDir, 'api-inventory.md'), buildApiInventory(ctx));
  ensureWrite(path.join(systemDir, 'dependency-graph.md'), buildDependencyGraph(ctx));
  ensureWrite(path.join(systemDir, 'index.md'), buildSystemIndex({ ...index, __docsRoot: ctx.docsRoot }));

  // 抽出の集計: どの実行の結果かを slug・attempt・generated_at で示す。d2-run は派遣前に消し、受理時に slug と attempt を照合する。
  // 書き込みの途中で止まっても半端なファイルを残さないよう、一時ファイルに書いてから rename する
  const r = summary();
  const report = {
    slug: ctx.slug,
    attempt: ctx.adoptedIndex ? null : currentAttempt(ctx.runDir),
    generated_at: ctx.generatedAt,
    scenarios: r.scenarios,
    operations: r.operations,
    summary_violations: r.summary_violations,
  };
  const reportPath = path.join(ctx.runDir, 'reports', 'asbuilt.json');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const tmp = `${reportPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n');
  fs.renameSync(tmp, reportPath);
  return { ...r, report: reportPath };
}

function parseArgs(argv) {
  const o = { cwd: process.cwd(), config: '.distillery/config.yaml' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--run') o.run = argv[++i];
    else if (a === '--cwd') o.cwd = path.resolve(argv[++i]);
    else if (a === '--config') o.config = argv[++i];
    else if (a === '--docs-root') o.docsRoot = argv[++i];
    else if (a === '--depcruise') o.depcruise = argv[++i];
    else if (a === '--changed') o.changed = argv[++i];
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (!o.run) throw new Error('--run <runDir> is required');
  o.run = path.resolve(o.cwd, o.run);
  return o;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  const r = run(o);
  const sv = r.summary_violations ? ` 要約ブロックに書式違反 ${r.summary_violations} 件 (引き継いだ旧形式を含む。checkAsBuilt.js で確認し d2-asbuilt が書き直す)` : '';
  console.log(`as-built: ${path.relative(o.cwd, r.asBuiltDir)} (scenarios=${r.scenarios}, operations=${r.operations})${sv}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = {
  run, collect, buildIndexMd, buildApiInventory, buildDependencyGraph,
  buildSystemIndex, rebuildIndex, ucEntry, extractPreserved, parseCucumberReport, parseVitestReport,
  scenarioStatus, parseFrontMatter, latestDecisions, resolvedDecisions, decisionFor, loadAssumptions,
  coverageRows, settledIssues, loadIssues, declaredElements, declaredOperationUsers, gateAdvisories, gatesSummary, main, SUMMARY_NAMES,
};
