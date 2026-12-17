#!/usr/bin/env node
/**
 * runState.js — UC 縦切りの実行状態 (.distillery/runs/<uc_slug>/)
 *
 * v1 の state-schema (events/ ディレクトリ + latest + status + lease) を次に簡素化する:
 *   events.jsonl               追記のみ。1 行 1 イベント {seq, ts, type, ...}
 *   stages/<stage>.done.yaml   完了判定の正。存在 = 完了
 *   attempt-<n>/               ティア実装と検証の試行ごとの成果 (assumptions / findings)
 *   invalidated/<ts>_<stage>.done.yaml   無効化した done の退避
 *   reports/ issues/ learnings/  各スクリプトの出力先
 *
 * 再開は「done が無い stage から」。status は events と done から都度計算し、ファイルに持たない。
 *
 * CLI:
 *   node runState.js open <root> <slug>
 *   node runState.js event <runDir> <type> [json | --data-file <jsonファイル>]   (長い JSON はファイルで渡す。0.1.32 O18)
 *   node runState.js done <runDir> <stage> [json | --data-file <jsonファイル>]
 *     type が assumption_resolved なら data は {targets: [{tier, attempt, id}], decision, by}。各 target は attempt-<n>/assumptions.<tier>.yaml にある id に限る (無い組は拒む。0.1.32 J2)
 *   node runState.js status <runDir> [--json]     (unfiled_issues = 課題ファイルにしていない課題、pending_feedback = 0.1.25 までの保留、legacy_order = 0.1.25 までの順の run)
 *     base_head = 有効な分岐元 (最後の resumed_after_upstream、無ければ branch_started)、paused / paused_issues = 上流で止めているか、resumes = 写し直しの回数 (0.3.0)
 *   node runState.js scenario-approve <runDir> --feature <feature> [--acceptance-dir <dir>]
 *     --expect-evidence <json> で確認ページの提示時と同じ内容であることを照合してから記録する。
 *   node runState.js scenario-evidence <runDir> --feature <feature> [--expect-evidence <json>]
 *     提示する内容の指紋を JSON で返す。照合だけに使う場合も承認のイベントは書かない。
 *     scenario の承認を scenario_approved {feature, feature_sha256, acceptance: {<path>: <sha256>}} で記録する。feature_sha256 は feature の bytes の sha256。
 *     acceptance は、受入のシナリオの置き場 (実行設定の testing.scenarios.acceptance。既定は features/acceptance。lib/scenarios.js) の *.feature のうち
 *     Feature か Scenario に @uc:<slug> を持つシナリオがあるファイル (人が承認した対象。checkScenario.js と同じ範囲。0.1.33 P16)。
 *     設定に testing.scenarios があるときは、ファイルの bytes ではなく「その機能のタグを持つシナリオ」の内容の指紋を書く (acceptance_by: uc-scenarios。0.5.0)。
 *     --acceptance-dir を渡すと、設定を見ずにそのフォルダの直下だけを見る (0.4.0 までの呼び方)
 *   node runState.js mark-legacy-delivered <runDir>   (0.1.25 までに PR で main マージ済みの run に deliver の done を作る。人が確認ページで main マージ済みと答えたときだけ)
 *   node runState.js invalidate <runDir> <stage> <reason>
 *   node runState.js invalidate <runDir> <stage> <reason> --from   (その段階と後ろの段階をまとめて退避)
 *   node runState.js uc-status <root> <slug> <status>   (use-cases.yaml の status の 1 行だけ書き換える。main マージの done など。0.1.35 R21)
 *   node runState.js reopen <root> <slug> [--data-file <scan の uncovered_done のその UC の記録の json>]   (main マージ済みの UC をやり直す: run を .distillery/archive/runs/<slug>/<ts>/ へ移し、status を planned に。0.1.35 R3)
 *   node runState.js reopened <root>   (やり直し中の UC の slug の一覧)
 *   node runState.js rewind <runDir> scenario|contract|implementation [--issue <issues/...md>] [--reason <text>] [--override-limit]
 *     機能の中で前のステップへ巻き戻す (0.2.0)。implementation は attempt を 1 つ上げて tier から。巻き戻しは 1 つの run で 3 回まで (超えたら exit 3。人が続けると答えたときだけ --override-limit)
 *   node runState.js uc-tiers <root> <slug>   (関与ティアを契約 (contracts.json と uc-index.yaml) から決め、use-cases.yaml の tiers に書き戻す。contract 段階の完了時)
 *   node runState.js regression-targets <root> [--except <slug>]   (他 UC への回帰を回す相手: status が done の UC と、開き直した UC)
 *   node runState.js carry-assumptions <runDir> --tiers <a,b> [--from <n>] [--to <n>]   (attempt を上げた後、戻さないティアの assumptions を新しい attempt に複製する。既定は 今の attempt - 1 → 今の attempt)
 *   node runState.js verify-list <runDir>   (検証役と実装のレビューに渡す変更ファイルの一覧と、変更前との差分を .distillery/logs/ に書く。未 commit の変更も含める)
 *   node runState.js scaffold-base <runDir>   (足場の段をやり直すときの基準の commit。JSON 1 行 {commit, source, ref?})
 *     前回の足場の commit (件名 impl(<slug>): scaffold) を、今の branch の <有効な分岐元>..HEAD から探し (source: branch)、
 *     無ければ載せ直しの前の feature の控え (resumed_after_upstream の paused_ref。新しい順) から探す (source: paused_ref。
 *     載せ直しは機能の commit を 1 つにまとめるので、今の branch の履歴からは引けない)。どこにも無ければ有効な分岐元 (source: base_head。開き直した機能)
 *   node runState.js reopen <root> <slug> --from scenario|contract|implementation [--issue <docs/feedback/...md> ...] [--override-limit]
 *     main マージ済みの UC を、その段から開き直す (0.2.0)。前の段の done と scenario の承認を引き継ぐ (承認した feature の sha256 が今と違えば scenario から)。同じ UC の開き直しは 3 回まで
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { spawnSync } = require('node:child_process');
const { parseYaml, stringifyYaml } = require('./yaml');
const { parseFeature } = require('./gherkin');
const scenarios = require('./scenarios');
const { hasAcceptanceIds, ucAcceptance } = require('./acceptance');

// 0.1.27: UC は main マージで終わる。還流は UC の外の独立した段階 (scripts/feedbackBatch.js) で、溜まった課題ファイルをまとめて直す。
// 0.1.25 までの run (還流 → main マージの順) と 0.1.26 の run が持つ feedback の done は、旧形式の判定 (isLegacyOrder) でだけ読む
const STAGES = ['scenario', 'contract', 'scaffold', 'tier', 'contract-gate', 'integrate', 'verify', 'review', 'asbuilt', 'deliver'];

function nowIso() { return new Date().toISOString(); }
function ts() { return nowIso().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '_'); }

function runDirOf(root, slug) { return path.join(root, '.distillery', 'runs', slug); }

function openRun(root, slug, meta = {}) {
  const dir = runDirOf(root, slug);
  for (const sub of ['stages', 'reports', 'issues', 'learnings']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  if (!fs.existsSync(path.join(dir, 'events.jsonl'))) appendEvent(dir, 'run_opened', { slug, ...meta });
  return dir;
}

function readEvents(runDir) {
  const file = path.join(runDir, 'events.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

/**
 * 前提の記録を閉じるイベント (要求の差分で進行役が閉じる。0.1.32 J2) の data を検査する。
 * targets の各 {tier, attempt, id} が <run>/attempt-<attempt>/assumptions.<tier>.yaml の assumptions[].id にあること (最新でない attempt も可)。
 * AssumptionRecord の yaml は書き換えない (review の hash と Verifier の照合の対象)。閉じた印はイベントだけが持つ
 */
function validateAssumptionResolved(runDir, data) {
  const targets = Array.isArray(data.targets) ? data.targets : null;
  if (!targets || !targets.length) throw new Error('assumption_resolved には targets ([{tier, attempt, id}]) が 1 件以上要る');
  if (typeof data.decision !== 'string' || !data.decision.trim()) throw new Error('assumption_resolved には decision (要求の差分の決定の要点) が要る');
  const missing = [];
  for (const t of targets) {
    const n = Number(t && t.attempt);
    if (!t || typeof t.tier !== 'string' || !t.tier || typeof t.id !== 'string' || !t.id || !Number.isInteger(n) || n < 1) throw new Error(`assumption_resolved の target は {tier, attempt, id} (attempt は 1 以上の整数): ${JSON.stringify(t)}`);
    const file = path.join(runDir, `attempt-${n}`, `assumptions.${t.tier}.yaml`);
    const doc = fs.existsSync(file) ? parseYaml(fs.readFileSync(file, 'utf8')) : null;
    const ids = new Set(((doc && doc.assumptions) || []).map(a => a && a.id).filter(Boolean));
    if (!ids.has(t.id)) missing.push(`${t.tier}/attempt-${n}/${t.id}`);
  }
  if (missing.length) throw new Error(`assumption_resolved の target が記録に無い: ${missing.join(', ')}`);
}

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function sha256File(file) { return sha256(fs.readFileSync(file)); }

/** run のフォルダ (<root>/.distillery/runs/<slug>) からリポのルートを引く。その形でなければ今のフォルダ */
function rootOfRun(runDir) {
  const runs = path.dirname(path.resolve(runDir));
  const state = path.dirname(runs);
  return path.basename(runs) === 'runs' && path.basename(state) === '.distillery' ? path.dirname(state) : process.cwd();
}

/**
 * scenario の承認と確認ページで使う指紋。計算と範囲をコードで固定し、進行役に計算させない。
 * - feature_sha256: feature ファイルの bytes の sha256 (改行の正規化はしない。git の内容と 1 対 1)
 * - acceptance: 受入のシナリオの置き場 (実行設定の testing.scenarios.acceptance。lib/scenarios.js) の *.feature のうち、
 *   Feature・Scenario・Examples のタグで @uc:<slug> が効くシナリオが 1 つ以上あるファイル (slug は feature の @uc: タグ)。
 *   checkScenario.js と同じ範囲 = 人が承認した対象。他 UC だけのファイルは入れない。path 昇順。無ければ {}
 *   - 既定の置き場 (設定に testing.scenarios が無い): 値はファイルの bytes の sha256 (0.4.0 までと同じ値)
 *   - 設定に testing.scenarios がある: 値は「その機能のタグを持つシナリオ」の内容の指紋 (scenarios.ucScenarioFingerprint)。
 *     受入のシナリオのファイルにほかの機能のシナリオが混ざるので、ほかの機能のシナリオが変わってもこの機能の値は変わらない。acceptance_by: 'uc-scenarios' を付ける
 * - acceptanceDir を渡すと、設定を見ずにそのフォルダの直下の *.feature を bytes の sha256 で記録する (0.4.0 までの呼び方)
 * パスはリポ相対で記録する (acceptanceDir を渡したときは渡された形のまま)
 */
function scenarioEvidence(runDir, featurePath, acceptanceDir) {
  if (!featurePath) throw new Error('scenario-approve には --feature <feature のパス> が要る');
  if (!fs.existsSync(featurePath)) throw new Error(`feature が無い: ${featurePath}`);
  const mainBytes = fs.readFileSync(featurePath);
  const main = parseFeature(mainBytes.toString('utf8'));
  const ucTag = main.tags.find(t => t.startsWith('@uc:'));
  if (!ucTag) throw new Error(`feature に @uc:<slug> タグが無い: ${featurePath}`);
  const slug = ucTag.slice(4);
  const acceptance = {};
  const acceptanceBytes = {};
  const extra = {};
  const collect = (file, key, custom = false) => {
    const bytes = fs.readFileSync(file);
    const feature = parseFeature(bytes.toString('utf8'));
    if (!feature.scenarios.some(s => scenarios.belongsTo(feature, s, slug))) return;
    const digest = sha256(bytes);
    acceptanceBytes[key] = digest;
    acceptance[key] = custom ? scenarios.ucScenarioFingerprint(feature, slug) : digest;
  };
  if (acceptanceDir) {
    if (fs.existsSync(acceptanceDir)) {
      for (const name of fs.readdirSync(acceptanceDir).filter(n => n.endsWith('.feature')).sort()) {
        const p = path.join(acceptanceDir, name);
        collect(p, p);
      }
    }
  } else {
    const root = rootOfRun(runDir);
    const layout = scenarios.loadScenarios(root);
    const mainAbs = path.resolve(featurePath);
    for (const rel of scenarios.acceptanceFeatureFiles(root, layout)) {
      const abs = path.join(root, rel);
      if (abs === mainAbs) continue;
      collect(abs, rel, layout.custom);
    }
    if (layout.custom) extra.acceptance_by = 'uc-scenarios';
  }
  return { feature: featurePath, feature_sha256: sha256(mainBytes), acceptance, ...extra, acceptance_bytes: acceptanceBytes };
}

function verifyScenarioEvidence(actual, file) {
  if (file && !isDeepStrictEqual(actual, JSON.parse(fs.readFileSync(file, 'utf8')))) {
    throw new Error('確認ページを提示した後にシナリオが変わりました。検査し直し、新しい確認ページで答えを求めてください');
  }
}

function scenarioApprove(runDir, featurePath, acceptanceDir, evidenceFile) {
  const evidence = scenarioEvidence(runDir, featurePath, acceptanceDir);
  verifyScenarioEvidence(evidence, evidenceFile);
  // ファイル全体の指紋は提示時との照合に使い、承認の記録には従来と同じ機能単位の指紋を残す。
  const { acceptance_bytes, ...approved } = evidence;
  return appendEvent(runDir, 'scenario_approved', approved);
}

function appendEvent(runDir, type, data = {}) {
  if (type === 'assumption_resolved') validateAssumptionResolved(runDir, data);
  const events = readEvents(runDir);
  const ev = { seq: events.length + 1, ts: nowIso(), type, ...data };
  fs.mkdirSync(runDir, { recursive: true });
  fs.appendFileSync(path.join(runDir, 'events.jsonl'), JSON.stringify(ev) + '\n');
  return ev;
}

function doneFile(runDir, stage) { return path.join(runDir, 'stages', `${stage}.done.yaml`); }

function isDone(runDir, stage) { return fs.existsSync(doneFile(runDir, stage)); }

function readDone(runDir, stage) {
  return isDone(runDir, stage) ? parseYaml(fs.readFileSync(doneFile(runDir, stage), 'utf8')) : null;
}

function isAdoptedDelivery(runDir) {
  return readDone(runDir, 'deliver')?.adopted_from?.kind === 'distillery-impl';
}

/**
 * UC の受入基準の指紋 (0.1.35 R3)。use-cases.yaml の spec_ids (昇順) ごとに、requirements.yaml の受入基準の文面を並べた sha256。
 * main マージの done に残し、要求の差分で受入基準の文面だけが変わった main マージ済みの UC を見つける (checkScenario は番号しか見ない)。
 * UC に acceptance_ids の欄 (受入基準の単位の割り当て) があれば、その ID (昇順) と文面だけから計算する
 * (割り当てていない受入基準が変わっても指紋は変わらない。欄が無い UC の計算は従来のまま)。
 * root は対象リポのルート。読めなければ null
 */
function acceptanceSha256(root, slug) {
  try {
    const uc = (parseYaml(fs.readFileSync(path.join(root, 'docs', 'requirements', 'use-cases.yaml'), 'utf8')).use_cases || []).find(u => u && u.slug === slug);
    if (!uc || !Array.isArray(uc.spec_ids)) return null;
    const idx = {};
    for (const r of parseYaml(fs.readFileSync(path.join(root, 'docs', 'requirements', 'requirements.yaml'), 'utf8')).requirements || []) {
      for (const s of r.specifications || []) idx[s.id] = (s.acceptance_criteria || []).map(String);
    }
    if (hasAcceptanceIds(uc)) {
      // 先頭の見出し行で、仕様単位の本文 (SPEC の ID で始まる) と同じ bytes にならないようにする。requirements.yaml に無い ID の文面は空
      const items = ucAcceptance(uc, idx).items.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const byIds = ['acceptance_ids', ...items.map(it => `${it.id}\n${it.text === null ? '' : it.text}`)].join('\n\n');
      return crypto.createHash('sha256').update(byIds).digest('hex');
    }
    const body = [...uc.spec_ids].map(String).sort().map(id => `${id}\n${(idx[id] || []).join('\n')}`).join('\n\n');
    return crypto.createHash('sha256').update(body).digest('hex');
  } catch { return null; }
}

function markDone(runDir, stage, data = {}) {
  // main マージの done には受入基準の指紋を残す (進行役に計算させない。run は <root>/.distillery/runs/<slug>)
  if (stage === 'deliver' && data.acceptance_sha256 === undefined) {
    const h = acceptanceSha256(path.resolve(runDir, '..', '..', '..'), path.basename(runDir));
    if (h) data = { ...data, acceptance_sha256: h };
  }
  const record = { stage, completed_at: nowIso(), ...data };
  fs.mkdirSync(path.join(runDir, 'stages'), { recursive: true });
  fs.writeFileSync(doneFile(runDir, stage), stringifyYaml(record) + '\n');
  appendEvent(runDir, 'stage_completed', { stage, ...(data.attempt !== undefined ? { attempt: data.attempt } : {}) });
  return record;
}

function invalidate(runDir, stage, reason) {
  if (!isDone(runDir, stage)) return null;
  const dest = uniqueDest(path.join(runDir, 'invalidated', `${ts()}_${stage}.done.yaml`));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(doneFile(runDir, stage), dest);
  appendEvent(runDir, 'stage_invalidated', { stage, reason, moved_to: path.relative(runDir, dest) });
  return dest;
}

/**
 * stage とそれより後ろの段階の done をすべて退避する (差し戻しで段階をまとめて戻すとき。1 つずつ呼んで漏らさないため)。退避したパスの配列を返す。
 * 戻す範囲に asbuilt が入るなら、as-built の要約役の下書き (課題ファイルにしていないもの) も退避する (やり直した後の人レビューに古い下書きを見せない)
 */
function invalidateFrom(runDir, stage, reason, { reviews = false } = {}) {
  const i = STAGES.indexOf(stage);
  if (i < 0) throw new Error(`unknown stage: ${stage}`);
  const moved = STAGES.slice(i).map(s => invalidate(runDir, s, reason)).filter(Boolean);
  if (i <= STAGES.indexOf('asbuilt')) setAsideAsbuiltDrafts(runDir);
  if (reviews) moved.push(...setAsideReviews(runDir, STAGES.slice(i), reason));
  return moved;
}

// 段 → その段のレビューの置き場 (<run>/reviews/<場所>[-<tier>]/。review-points.md)
const REVIEW_DIRS_OF = { scenario: ['scenario'], contract: ['contract'], verify: ['implementation'], asbuilt: ['asbuilt'] };

/** stages のレビューの置き場を invalidated/<ts>_reviews_<名前>/ へ移す (写し直しで段をやり直すとき、前のレビューの結果で受理しない)。移したパスの配列を返す */
function setAsideReviews(runDir, stages, reason) {
  const dir = path.join(runDir, 'reviews');
  if (!fs.existsSync(dir)) return [];
  const prefixes = stages.flatMap(s => REVIEW_DIRS_OF[s] || []);
  const moved = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!prefixes.some(p => name === p || name.startsWith(`${p}-`))) continue;
    const dest = uniqueDest(path.join(runDir, 'invalidated', `${ts()}_reviews_${name}`));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(path.join(dir, name), dest);
    moved.push(dest);
  }
  if (moved.length) appendEvent(runDir, 'reviews_set_aside', { reason, moved: moved.map(p => path.relative(runDir, p)) });
  return moved;
}

const ASBUILT_DRAFT = /^[^/]+_asbuilt_[^/]+\.md$/;
/** 要約役の下書きか: 名前が `<ts>_asbuilt_<slug>.md` で、front matter に `source: asbuilt` がある (asbuilt という名前のティアの課題と区別する) */
function isAsbuiltDraft(runDir, key) {
  if (!ASBUILT_DRAFT.test(path.basename(key))) return false;
  const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(runDir, key), 'utf8'));
  return Boolean(fm && /^source:\s*['"]?asbuilt['"]?\s*$/m.test(fm[1]));
}

/**
 * as-built の要約役の下書き (`issues/<ts>_asbuilt_<slug>.md` で front matter が `source: asbuilt`) のうち課題ファイルにしていないものを invalidated/ へ移す。
 * as-built をやり直す前に呼ぶ (派遣し直し・差し戻し)。移したものがあれば asbuilt_drafts_set_aside を記録する。移した run 相対パスの配列を返す
 */
function setAsideAsbuiltDrafts(runDir) {
  const moved = [];
  for (const key of unfiledIssues(runDir).filter(k => isAsbuiltDraft(runDir, k))) {
    const dest = uniqueDest(path.join(runDir, 'invalidated', `${ts()}_${path.basename(key)}`));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(path.join(runDir, key), dest);
    moved.push(path.relative(runDir, dest));
  }
  if (moved.length) appendEvent(runDir, 'asbuilt_drafts_set_aside', { moved });
  return moved;
}

/** 退避先が既にあれば `_2`, `_3` … を付ける (同じ秒に 2 回退避しても上書きしない) */
function uniqueDest(dest) {
  if (!fs.existsSync(dest)) return dest;
  const ext = path.extname(dest);
  // 拡張子の無い名前 (レビューの置き場のディレクトリ) では slice(0, -0) が空になり、run の外の `_2` へ移していた
  const base = ext ? dest.slice(0, -ext.length) : dest;
  for (let i = 2; ; i++) { const d = `${base}_${i}${ext}`; if (!fs.existsSync(d)) return d; }
}

/** 戻り道の回数の上限 (0.2.0)。巻き戻し (rewound) を数える。開き直しは UC ごとの退避の数 */
const MAX_REWINDS = 3;
const MAX_REOPENS = 3;
/** 上流で止めた機能の写し直しの上限 (0.3.0。resumeAfterUpstream.js が数える) */
const MAX_RESUMES = 3;
const REWIND_TO = { scenario: 'scenario', contract: 'contract', implementation: 'tier' };

class LimitError extends Error { constructor(msg) { super(msg); this.code = 3; } }

function rewindCount(runDir) { return readEvents(runDir).filter(e => e.type === 'rewound').length; }

/**
 * 機能の中で前のステップへ巻き戻す (0.2.0)。前のステップの課題 (target_step) が scenario / contract / implementation のとき、進行中の run で行う。
 *  - implementation は attempt を 1 つ上げて tier から (今の attempt++ と同じ。契約ゲート・結合・検証・人レビューの差し戻しもこれで行う)
 *  - scenario / contract も、tier を終えた後 (tier の done がある) なら attempt を 1 つ上げる。tier をもう一度回すことになり、
 *    上げないと前回の前提の記録と検証結果 (attempt-<n>/assumptions.*・findings.*) を上書きして、検証結果を次の担当へ渡せない
 *  - 課題の下書き (issues/*.md) を渡すと issues/consumed/ へ移す (その場で直すので課題ファイルにしない。main マージの file-issues は consumed/ を読まない)
 *  - 回数が上限なら巻き戻さずに LimitError (人に返す)
 */
function rewind(runDir, target, { issue = null, issues = null, reason = '', overrideLimit = false } = {}) {
  const stage = REWIND_TO[target];
  if (!stage) throw new Error(`巻き戻し先は scenario / contract / implementation: ${target}`);
  const list = (issues || (issue ? [issue] : [])).filter(Boolean);
  // 課題の下書きは状態を変える前に確かめる (指定の誤りで、巻き戻しだけが済んで記録が残らない状態を作らない)
  const srcs = list.map(i => path.join(runDir, issueKey(i)));
  const missing = list.filter((i, k) => !fs.existsSync(srcs[k]));
  if (missing.length) throw new Error(`課題の下書きが無い: ${missing.map(issueKey).join(', ')}`);
  const consume = () => srcs.map(src => {
    const dest = uniqueDest(path.join(runDir, 'issues', 'consumed', path.basename(src)));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(src, dest);
    return path.relative(runDir, dest);
  });
  const count = rewindCount(runDir);
  // まだ通っていない段への課題は巻き戻さない (回数に数えない)。その段の派遣文に課題を添える (0.3.0)
  if (!isDone(runDir, stage)) {
    const consumed = consume();
    appendEvent(runDir, 'rewind_deferred', { to: target, stage, issues: consumed, reason });
    return { deferred: true, rewound: null, stage, attempt: currentAttempt(runDir), invalidated: [], consumed: consumed[0] || null, consumed_all: consumed, rewinds: count, limit: MAX_REWINDS };
  }
  if (count >= MAX_REWINDS && !overrideLimit) throw new LimitError(`巻き戻しが上限 (${MAX_REWINDS} 回) に達した (${count} 回)。人に返す`);
  let attempt = currentAttempt(runDir);
  // done を退避する前に見る: tier を終えていれば、戻り先がどこでも tier をやり直すので attempt を上げる
  if (target === 'implementation' || isDone(runDir, 'tier')) { attempt += 1; attemptDir(runDir, attempt); }
  const invalidated = invalidateFrom(runDir, stage, reason || `前のステップへ巻き戻す: ${target}`).map(x => path.relative(runDir, x));
  const consumed = consume();
  appendEvent(runDir, 'rewound', { to: target, stage, attempt, issue: consumed[0] || null, ...(consumed.length > 1 ? { issues: consumed } : {}), reason, ...(overrideLimit && count >= MAX_REWINDS ? { over_limit: true } : {}) });
  return { rewound: target, stage, attempt, invalidated, consumed: consumed[0] || null, consumed_all: consumed, rewinds: count + 1, limit: MAX_REWINDS };
}

/**
 * attempt を開く。印のファイル attempt.json を置く (git は空のディレクトリを追跡しないので、印が無いと次の commit に残らない)。
 * 字下げ付きで書く: 1 行の JSON は biome の整形の検査で落ち、巻き戻しのたびに static ゲートが止まった (0.3.0 の実地確認)
 */
function attemptDir(runDir, n) {
  const dir = path.join(runDir, `attempt-${n}`);
  fs.mkdirSync(dir, { recursive: true });
  const mark = path.join(dir, 'attempt.json');
  if (!fs.existsSync(mark)) fs.writeFileSync(mark, JSON.stringify({ attempt: n, opened_at: nowIso() }, null, 2) + '\n');
  return dir;
}

/** 今の attempt。中身の無い attempt-<n> は数えない (branch を切り替えた後に作業ツリーに残る空のディレクトリで番号がずれるため) */
function currentAttempt(runDir) {
  if (!fs.existsSync(runDir)) return 1;
  const nums = fs.readdirSync(runDir).map(n => n.match(/^attempt-(\d+)$/)).filter(Boolean)
    .filter(m => fs.readdirSync(path.join(runDir, m[0])).length > 0).map(m => Number(m[1]));
  return nums.length ? Math.max(...nums) : 1;
}

const PAUSE_TYPES = new Set(['blocked_on_upstream', 'blocked_on_requirement', 'resumed_after_upstream']);

/** 上流で止まっているか。止める (blocked_on_upstream・0.1.x の blocked_on_requirement) と写し直し (resumed_after_upstream) のうち最後のものが止めるなら、その記録を返す */
function pausedEvent(events) {
  const last = [...events].reverse().find(e => PAUSE_TYPES.has(e.type));
  return last && last.type !== 'resumed_after_upstream' ? last : null;
}

/** 止めた記録の課題を [{id, target, resume_from}] にそろえる (issues が課題ファイルのパスの文字列で、target が 1 欄の形も読む) */
function blockedIssues(ev) {
  if (!ev) return [];
  return (Array.isArray(ev.issues) ? ev.issues : []).map(x => {
    const o = typeof x === 'string' ? { id: x } : (x || {});
    const id = path.basename(String(o.id || ''), '.md');
    return { id, target: o.target || ev.target || null, resume_from: o.resume_from || null };
  }).filter(x => x.id);
}

/**
 * 止めた課題が、まだ機能を止めているか。text は main の課題ファイルの中身 (無ければ null)。
 * 課題ファイルが main から消えたら止めていない。回避済みのプラグイン宛の課題 (kind: plugin と workaround: true) も止めていない
 * (課題ファイルは、プラグインを直すまで main に残る。リポの中の回避で先へ進める)
 */
function issueStillBlocks(text) {
  if (text == null) return false;
  const m = String(text).match(/^---\n([\s\S]*?)\n---/);
  if (!m) return true;
  const kind = (m[1].match(/^kind:\s*["']?([\w-]+)["']?\s*$/m) || [])[1];
  const workaround = /^workaround:\s*["']?true["']?\s*$/m.test(m[1]);
  return !(kind === 'plugin' && workaround);
}

/** 回数に数える写し直しの数。counted: false の記録 (main が進んだだけで、衝突も、機能が変えたファイルへの main の差分も無い載せ直し) は数えない */
const countedResumes = (events) => events.filter(e => e.type === 'resumed_after_upstream' && e.counted !== false).length;

/** 有効な分岐元: 最後の写し直しの base_head、無ければ branch_started の base_head */
function effectiveBaseHead(events) {
  const r = [...events].reverse().find(e => e.type === 'resumed_after_upstream' && e.base_head);
  if (r) return r.base_head;
  const b = [...events].reverse().find(e => e.type === 'branch_started' && e.base_head);
  return b ? b.base_head : null;
}

/** 足場の段をやり直すときの基準の commit (前回の足場の commit。載せ直した後は控えの ref から引く。無ければ有効な分岐元) */
function scaffoldBase(runDir) {
  const root = path.resolve(runDir, '..', '..', '..');
  const slug = path.basename(runDir);
  const events = readEvents(runDir);
  const base = effectiveBaseHead(events);
  const find = (range) => {
    const r = spawnSync('git', ['log', '-1', '--format=%H', '--fixed-strings', '--grep', `impl(${slug}): scaffold`, range], { cwd: root, encoding: 'utf8' });
    return r.status === 0 ? String(r.stdout || '').trim() : '';
  };
  const here = find(base ? `${base}..HEAD` : 'HEAD');
  if (here) return { commit: here, source: 'branch' };
  for (const e of [...events].reverse()) {
    if (e.type !== 'resumed_after_upstream' || !e.paused_ref) continue;
    const c = find(e.paused_ref);
    if (c) return { commit: c, source: 'paused_ref', ref: e.paused_ref };
  }
  if (!base) throw new Error(`run に分岐元 (branch_started の base_head) が無い: ${runDir}`);
  return { commit: base, source: 'base_head' };
}

/** issue のパスを run ディレクトリ相対 (`issues/<file>.md`) にそろえる。記録ごとの書き方の差 (絶対パス・.distillery/runs/... 始まり) を吸収する */
function issueKey(p) {
  if (p == null || String(p).trim() === '') return null;
  const s = String(p).trim().replace(/\\/g, '/');
  const i = s.lastIndexOf('issues/');
  return i >= 0 ? s.slice(i) : s;
}

/** feedback_filed の行き先。0.1.26 からは `ref` (main に入った commit の sha か `docs/feedback/<file>.md`)、0.1.25 までは `url` (PR / issue) */
function filedTarget(e) {
  for (const k of ['ref', 'url']) if (e[k] != null && String(e[k]).trim() !== '') return String(e[k]).trim();
  return null;
}

/**
 * 起票されていない還流 (保留) の一覧 (0.1.25 までの記録を読むため。0.1.26 からは保留を新しく書かない)。
 * - 保留: `feedback_deferred {kind, issue_path, reason}`。0.1.18 以前の記録の `feedback_filed` で url が空のもの (`issue` をパスとみなす) も保留として数える
 * - 解消: 同じ issue パスの、行き先 (ref か url) 付き `feedback_filed`
 * issue パスが無い保留は照合できないので、解消されないまま残す (人が見て判断する)。
 */
function pendingFeedback(runDir) {
  const pending = new Map();
  for (const e of readEvents(runDir)) {
    const filed = filedTarget(e) != null;
    const key = issueKey(e.issue_path != null ? e.issue_path : e.issue);
    if (e.type === 'feedback_deferred' || (e.type === 'feedback_filed' && !filed)) {
      pending.set(key || `(no issue path)#${e.seq}`, { seq: e.seq, kind: e.kind || null, issue_path: key, reason: e.reason || null });
    } else if (e.type === 'feedback_filed' && filed && key) {
      pending.delete(key);
    }
  }
  return [...pending.values()];
}

/** 起票済みの issue パス (行き先付きの feedback_filed)。還流の段階で、課題ごとに済みかを見る */
function filedIssues(runDir) {
  const filed = new Set();
  for (const e of readEvents(runDir)) {
    const key = issueKey(e.issue_path != null ? e.issue_path : e.issue);
    if (e.type === 'feedback_filed' && key && filedTarget(e) != null) filed.add(key);
  }
  return [...filed].sort();
}

/**
 * 0.1.25 までの順 (還流 → main マージ) の run か。還流の done があり main マージの done が無い。
 * PR で main マージした UC は git だけでは main マージ済みか判定できない (GitHub の squash merge は feature の commit を main の祖先にしない) ので、
 * status は次の段階を出さず、d2-run が人に聞く。
 */
function isLegacyOrder(runDir) {
  if (!isDone(runDir, 'feedback')) return false;
  if (!isDone(runDir, 'deliver')) return true;
  // mark-legacy-delivered が main マージの done を作った後、還流の done の退避の前に止まった中間状態も旧形式として扱う (もう一度 mark すれば完了する)
  const d = readDone(runDir, 'deliver');
  return Boolean(d && d.legacy) && unfiledIssues(runDir).length > 0;
}

/** issues/*.md のうち起票済み (filedIssues) でないもの。run ディレクトリ相対 (`issues/<file>.md`) */
function unfiledIssues(runDir) {
  const dir = path.join(runDir, 'issues');
  if (!fs.existsSync(dir)) return [];
  const filed = new Set(filedIssues(runDir));
  return fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => `issues/${f}`).filter(k => !filed.has(k)).sort();
}

/**
 * 人が確認ページで「main マージ済み」と答えた旧形式の run に、deliver の done (legacy: true) を作る。
 * 起票済みでない課題が残っていれば (0.1.25 までの headless 実行は還流を保留にしていた)、旧形式の feedback の done を退避して、
 * 新しい還流段階で処理し直せるようにする (起票済みの旧記録 url はそのまま数える)
 */
function markLegacyDelivered(runDir) {
  if (!isLegacyOrder(runDir)) throw new Error('旧形式の順の run ではない (feedback の done があり deliver の done が無い run と、その印付けの途中で止まった run だけ)');
  const deliver = isDone(runDir, 'deliver') ? readDone(runDir, 'deliver') : markDone(runDir, 'deliver', { legacy: true });
  const unfiled = unfiledIssues(runDir);
  const reopened = unfiled.length ? invalidate(runDir, 'feedback', `旧形式の run で起票されていない課題が ${unfiled.length} 件ある: ${unfiled.join(', ')}`) : null;
  return { ...deliver, feedback_reopened: Boolean(reopened), unfiled_issues: unfiled };
}

/**
 * use-cases.yaml の slug の行の status を書き換える (0.1.35 R21)。全体を stringify し直さず、その UC の塊の `status:` の 1 行だけを置き換える
 * (引用符などの見た目を変えない)。塊は `  - ` で始まる行から、次の `  - ` の行かトップレベルの行の手前まで
 */
function setUcStatus(root, slug, value, { dryRun = false } = {}) {
  if (!/^[a-z][a-z0-9-]*$/.test(String(value))) throw new Error(`status の値が不正: ${value}`);
  const file = path.join(root, 'docs', 'requirements', 'use-cases.yaml');
  if (!fs.existsSync(file)) throw new Error(`use-cases.yaml が無い: ${file}`);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const esc = String(slug).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const slugRe = new RegExp(`^\\s+(- )?slug:\\s*["']?${esc}["']?\\s*$`);
  const hits = lines.map((l, i) => (slugRe.test(l) ? i : -1)).filter(i => i >= 0);
  if (hits.length !== 1) throw new Error(`use-cases.yaml に slug: ${slug} の行が ${hits.length} 件ある (1 件のときだけ書き換える)`);
  const itemRe = /^ {2}- /;
  let start = hits[0];
  while (start > 0 && !itemRe.test(lines[start])) start--;
  let end = hits[0] + 1;
  while (end < lines.length && !itemRe.test(lines[end]) && !/^\S/.test(lines[end])) end++;
  const st = [];
  for (let i = start; i < end; i++) if (/^ {2}(- | {2})status:/.test(lines[i])) st.push(i);
  if (st.length !== 1) throw new Error(`slug: ${slug} の塊に status の行が ${st.length} 件ある`);
  const m = lines[st[0]].match(/^(\s+(?:- )?status:\s*)(.*)$/);
  lines[st[0]] = m[1] + value;
  if (!dryRun) fs.writeFileSync(file, lines.join('\n'));
  return { slug, previous: m[2].trim(), status: value };
}

/**
 * 関与ティアを契約から決めて、use-cases.yaml の slug の行の tiers に書き戻す (contract 段階の完了時)。
 * 決め方: contracts/uc-index.yaml のその UC の要素 (operations / messages / tables / commands) が空でない種類の契約について、
 * 提供するティアと使うティアを集め、.distillery/config.yaml の tiers の順に並べる。
 * 要素からティアを引く方法は契約の種類の表 (d2-contract/scripts/lib/contractKinds.js の tiers) が持つ:
 * openapi / asyncapi / rdb-schema は contracts/contracts.json の provider と consumers、cli-command は機能が使うコマンドの tier と consumers。
 * 同じ種別の契約が 2 つ以上あると、UC がどちらを使うかをここでは決められないので、その種別の契約をすべて数えて ambiguous に種別を返す (進行役が確かめる)
 */
function ucTiers(root, slug, { dryRun = false } = {}) {
  const read = (rel) => { const f = path.join(root, rel); if (!fs.existsSync(f)) throw new Error(`${rel} が無い`); return fs.readFileSync(f, 'utf8'); };
  const catalog = JSON.parse(read(path.join('contracts', 'contracts.json'))).contracts || [];
  const entry = ((parseYaml(read(path.join('contracts', 'uc-index.yaml'))) || {}).ucs || []).find(u => u && u.slug === slug);
  if (!entry) throw new Error(`contracts/uc-index.yaml に slug: ${slug} が無い (contract 段階の後に回す)`);
  const order = ((parseYaml(read(path.join('.distillery', 'config.yaml'))) || {}).tiers || []).map(t => t && t.id).filter(Boolean);
  // 契約の種類の表 (d2-contract の側がこのファイルの仲間を読むので、使う時に読む)
  const K = require('../../../d2-contract/scripts/lib/contractKinds');
  const used = Object.fromEntries(K.KINDS.map(k => [k.type, (entry[k.ucIndexKey] || []).length > 0]));
  const hit = catalog.filter(c => c && used[c.type]);
  const contractsDir = path.join(root, 'contracts');
  const ids = new Set(hit.flatMap(c => { const k = K.kindOf(c.type); return k.tiers(c, entry[k.ucIndexKey] || [], { contractsDir }); }).filter(Boolean));
  const unknown = [...ids].filter(t => !order.includes(t));
  if (unknown.length) throw new Error(`契約のティアが config.yaml の tiers に無い: ${unknown.join(', ')}`);
  const tiers = order.filter(t => ids.has(t));
  if (!tiers.length) throw new Error(`slug: ${slug} が使う契約が無い (uc-index.yaml の ${K.UC_INDEX_KEYS.join(' / ')} がすべて空)`);
  const ambiguous = Object.keys(used).filter(t => used[t] && catalog.filter(c => c && c.type === t).length > 1);
  const file = path.join(root, 'docs', 'requirements', 'use-cases.yaml');
  const lines = read(path.join('docs', 'requirements', 'use-cases.yaml')).split('\n');
  const esc = String(slug).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const slugRe = new RegExp(`^\\s+(- )?slug:\\s*["']?${esc}["']?\\s*$`);
  const hits = lines.map((l, i) => (slugRe.test(l) ? i : -1)).filter(i => i >= 0);
  if (hits.length !== 1) throw new Error(`use-cases.yaml に slug: ${slug} の行が ${hits.length} 件ある (1 件のときだけ書き換える)`);
  const itemRe = /^ {2}- /;
  let start = hits[0];
  while (start > 0 && !itemRe.test(lines[start])) start--;
  let end = hits[0] + 1;
  while (end < lines.length && !itemRe.test(lines[end]) && !/^\S/.test(lines[end])) end++;
  const block = ['    tiers:', ...tiers.map(t => `      - ${t}`)];
  const at = [];
  for (let i = start; i < end; i++) if (/^ {4}tiers:/.test(lines[i])) at.push(i);
  if (at.length > 1) throw new Error(`slug: ${slug} の塊に tiers の行が ${at.length} 件ある`);
  let previous = null;
  if (at.length === 1) {
    // 既存の tiers (ブロックの並びか、1 行の [a, b]) を置き換える
    let last = at[0] + 1;
    while (last < end && /^ {6}- /.test(lines[last])) last++;
    previous = (parseYaml(lines.slice(at[0], last).map(l => l.slice(4)).join('\n')) || {}).tiers || [];
    lines.splice(at[0], last - at[0], ...block);
  } else {
    const st = [];
    for (let i = start; i < end; i++) if (/^ {4}status:/.test(lines[i])) st.push(i);
    if (st.length !== 1) throw new Error(`slug: ${slug} の塊に status の行が ${st.length} 件ある (tiers は status の前に足す)`);
    lines.splice(st[0], 0, ...block);
  }
  const changed = JSON.stringify(previous) !== JSON.stringify(tiers);
  if (!dryRun && changed) fs.writeFileSync(file, lines.join('\n'));
  return { slug, tiers, previous, changed, contracts: hit.map(c => c.id), ...(ambiguous.length ? { ambiguous } : {}) };
}

/**
 * 他 UC への回帰を回す相手: コードが main にある UC。status が done の UC と、開き直した UC (status は planned に戻るが、コードは main に残る)。
 * 開き直した UC を外すと、共有のコードを変えたときにその UC のシナリオの回帰が回らない (会議室の予約の実地確認)。except は今の UC
 */
function regressionTargets(root, except = null) {
  const f = path.join(root, 'docs', 'requirements', 'use-cases.yaml');
  const ucs = fs.existsSync(f) ? ((parseYaml(fs.readFileSync(f, 'utf8')) || {}).use_cases || []) : [];
  const reopened = new Set(reopenedSlugs(root));
  return ucs.filter(u => u && u.slug && u.slug !== except && (String(u.status) === 'done' || reopened.has(u.slug)))
    .map(u => ({ slug: u.slug, reopened: reopened.has(u.slug), tiers: Array.isArray(u.tiers) ? u.tiers : [] }));
}

/**
 * attempt を上げたとき、戻さないティアの assumptions を新しい attempt に複製し、attempt の値を書き換える (carry-forward)。
 * hash の対象外の attempt だけを変える。複製先が既にあれば拒む (戻すティアを誤って上書きしない)
 */
function carryAssumptions(runDir, tiers, { from = null, to = null } = {}) {
  const cur = currentAttempt(runDir);
  const dst = to == null ? cur : Number(to);
  const src = from == null ? dst - 1 : Number(from);
  if (!(src >= 1) || !(dst > src)) throw new Error(`複製元と複製先の attempt が不正: ${src} → ${dst}`);
  if (!tiers.length) throw new Error('--tiers <戻さないティア (カンマ区切り)> が要る');
  const plan = tiers.map(tier => {
    const s = path.join(runDir, `attempt-${src}`, `assumptions.${tier}.yaml`);
    const d = path.join(runDir, `attempt-${dst}`, `assumptions.${tier}.yaml`);
    if (!fs.existsSync(s)) throw new Error(`複製元が無い: ${path.relative(runDir, s)}`);
    if (fs.existsSync(d)) throw new Error(`複製先が既にある: ${path.relative(runDir, d)}`);
    const text = fs.readFileSync(s, 'utf8');
    const re = new RegExp(`^attempt:\\s*${src}\\s*$`, 'm');
    if (!re.test(text)) throw new Error(`attempt: ${src} の行が無い: ${path.relative(runDir, s)}`);
    return { d, text: text.replace(re, `attempt: ${dst}`) };
  });
  attemptDir(runDir, dst);
  for (const p of plan) fs.writeFileSync(p.d, p.text);
  return { from: src, to: dst, copied: plan.map(p => path.relative(runDir, p.d)) };
}

// どの UC も書く簿記のファイル (検証役に渡す変更ファイルの一覧から除く)
// .agents/memory: 記憶に置いた前の段への指摘 (実装者が置いた前提の本文)。検証役は、前提を見る前に仕様から独立に確かめる
const BOOKKEEPING = [/^docs\/README\.md$/, /^docs\/requirements\/use-cases\.yaml$/, /^docs\/feedback\//, /^\.agents\/memory\//, /^\.distillery\/runs\/[^/]+\/handoff\//];

/**
 * 検証役と実装のレビューに渡す変更ファイルの一覧を .distillery/logs/verify-<slug>-attempt-<n>.txt に書く。
 * 変更ファイル = base_head から今の作業ツリーまでの差分 (commit 済み・未 commit・未追跡)。commit 済みの差分だけから作ると、commit 前の直しが漏れた (会議室の予約の実地確認)。
 * 共有の候補 = 変更ファイルと、追跡表 (docs/as-built/_system/traceability-index.json) の他 UC の files の共通部分。
 * 追跡表の files は、その UC の変更ファイル (git の差分から作る。シナリオの実行の記録には依らない)。
 * 変更前との差分を同じ場所の .diff に書く (検証役は git を使えないので、変更前のコードと比べる材料にする)
 */
function verifyList(runDir) {
  const root = path.resolve(runDir, '..', '..', '..');
  const st = status(runDir);
  if (!st.base_head) throw new Error('base_head が無い (branch_started の記録が無い)');
  // base_head は実行の記録 (events.jsonl) から来る値。git の引数に渡す前に commit の ID の形だけを通す (オプションとして解釈される値を渡さない)
  if (!/^[0-9a-f]{7,64}$/.test(String(st.base_head))) throw new Error(`base_head が commit の ID の形でない: ${st.base_head}`);
  const git = (args) => {
    const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} が失敗した: ${(r.stderr || '').trim()}`);
    return r.stdout;
  };
  const keep = (f) => f && !BOOKKEEPING.some(re => re.test(f));
  const tracked = git(['diff', '--name-only', st.base_head]).split('\n').filter(keep);
  const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(keep);
  const files = [...new Set([...tracked, ...untracked])].sort();
  const shared = [];
  const idx = path.join(root, 'docs', 'as-built', '_system', 'traceability-index.json');
  if (fs.existsSync(idx)) {
    const ucs = (JSON.parse(fs.readFileSync(idx, 'utf8')).ucs) || {};
    for (const other of Object.keys(ucs).sort()) {
      if (other === st.slug) continue;
      const set = new Set(ucs[other].files || []);
      for (const f of files) if (set.has(f)) shared.push(`${f} — ${other}`);
    }
  }
  const logs = path.join(root, '.distillery', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const list = path.join(logs, `verify-${st.slug}-attempt-${st.attempt}.txt`);
  const diff = path.join(logs, `verify-${st.slug}-attempt-${st.attempt}.diff`);
  fs.writeFileSync(list, [...files, '', '共有の候補:', ...(shared.length ? shared : ['なし'])].join('\n') + '\n');
  // 未追跡のファイルは差分に出ないので、一覧にだけ載る (検証役は実物を読む)
  fs.writeFileSync(diff, tracked.length ? git(['diff', st.base_head, '--', ...tracked]) : '');
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  return { list: rel(list), diff: rel(diff), files: files.length, shared: shared.length, uncommitted: git(['status', '--porcelain', '--untracked-files=all']).split('\n').filter(l => keep(l.slice(3))).length, base_head: st.base_head, attempt: st.attempt };
}

/**
 * main マージ済みの UC をやり直す (0.1.35 R3)。要求の差分で新しい受入基準が付き、シナリオが網羅しなくなった UC を、main から新しい run で回し直せるようにする。
 *  1. 進行中 (feature/<slug> がある) か run が無ければ拒む
 *  2. run の reports/ を消す (.gitignore の `.distillery/runs/<slug>/reports/` の形は退避先に効かず、git add -A で main に入るため。作り直せる生成物)
 *  3. run を .distillery/archive/runs/<slug>/<ts>/ へ移し (runs/ の外。run の列挙に乗せない)、reopened.json を書く
 *  4. use-cases.yaml の status を planned にする
 * detail は scan の uncovered_done のその UC の記録 ({missing, acceptance_changed})。配列なら missing とみなす。
 * reopened.json の missing と acceptance_changed は、やり直しの scenario の派遣文に添える (文面だけが変わった UC は missing が空。差分レビュー 1 ラウンド目)
 */
function reopen(root, slug, detail = {}, { from = 'scenario', issues = [], overrideLimit = false } = {}) {
  const d = Array.isArray(detail) ? { missing: detail } : (detail || {});
  if (!REWIND_TO[from]) throw new Error(`開き直す段は scenario / contract / implementation: ${from}`);
  const archiveDir = path.join(root, '.distillery', 'archive', 'runs', slug);
  const reopens = fs.existsSync(archiveDir) ? fs.readdirSync(archiveDir).filter(s => fs.statSync(path.join(archiveDir, s)).isDirectory()).length : 0;
  if (reopens >= MAX_REOPENS && !overrideLimit) throw new LimitError(`同じ UC の開き直しが上限 (${MAX_REOPENS} 回) に達した (${reopens} 回)。人に返す`);
  const runDir = runDirOf(root, slug);
  if (!fs.existsSync(path.join(runDir, 'events.jsonl')) && !isAdoptedDelivery(runDir)) throw new Error(`run が無い: ${runDir}`);
  const inGit = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: root, encoding: 'utf8' });
  if (inGit.status !== 0) throw new Error(`git のリポジトリでない: ${root}`);
  const branch = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/feature/${slug}`], { cwd: root, encoding: 'utf8' });
  if (branch.status === 0) throw new Error(`feature/${slug} がある (進行中の UC はやり直さない)`);
  setUcStatus(root, slug, 'planned', { dryRun: true }); // 書き換えられることを run を移す前に確かめる (移した後に落ちると手で戻すことになる)
  const dest = path.join(root, '.distillery', 'archive', 'runs', slug, ts());
  if (fs.existsSync(dest)) throw new Error(`退避先が既にある: ${dest}`);
  fs.rmSync(path.join(runDir, 'reports'), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(runDir, dest);
  const inherited = from === 'scenario' ? { stages: [], reason: null } : inherit(root, slug, dest, from);
  fs.writeFileSync(path.join(dest, 'reopened.json'), JSON.stringify({ slug, reopened_at: nowIso(), from, inherited: inherited.stages, issues: issues.map(String), missing: Array.isArray(d.missing) ? d.missing : [], acceptance_changed: Boolean(d.acceptance_changed) }, null, 2) + '\n');
  const uc = setUcStatus(root, slug, 'planned');
  return { slug, archived_to: path.relative(root, dest).split(path.sep).join('/'), previous_status: uc.previous, status: uc.status, from, inherited: inherited.stages, not_inherited_reason: inherited.reason, reopens: reopens + 1, limit: MAX_REOPENS };
}

/**
 * 開き直しの継承 (0.2.0): 退避した run から、開き直す段より前の done と scenario の承認を新しい run に写す。
 * scenario の承認は、承認したときの feature の sha256 が今の feature と一致するときだけ写す。違えば何も写さず scenario から始める
 */
function inherit(root, slug, archived, from) {
  const before = STAGES.slice(0, STAGES.indexOf(REWIND_TO[from]));
  const events = readEvents(archived);
  const approved = [...events].reverse().find(e => e.type === 'scenario_approved');
  if (!approved) return { stages: [], reason: 'scenario の承認の記録が無い' };
  const feature = path.isAbsolute(approved.feature) ? approved.feature : path.join(root, approved.feature);
  if (!fs.existsSync(feature) || sha256File(feature) !== approved.feature_sha256) return { stages: [], reason: '承認した後に feature が変わった' };
  const missing = before.filter(s => !fs.existsSync(path.join(archived, 'stages', `${s}.done.yaml`)));
  if (missing.length) return { stages: [], reason: `退避した run に done が無い: ${missing.join(', ')}` };
  const runDir = openRun(root, slug, { reopened_from: path.relative(root, archived).split(path.sep).join('/') });
  const { seq, ts: _t, type: _y, ...rest } = approved;
  appendEvent(runDir, 'scenario_approved', { ...rest, inherited_from_seq: seq });
  for (const s of before) fs.copyFileSync(path.join(archived, 'stages', `${s}.done.yaml`), doneFile(runDir, s));
  appendEvent(runDir, 'inherited', { from, stages: before, archive: path.relative(root, archived).split(path.sep).join('/') });
  return { stages: before, reason: null };
}

/** やり直し中の UC の slug (.distillery/archive/runs/<slug>/ があり、runs/<slug> の deliver が done でない)。自動選択 (nextAction.js) が次の機能より先に選ぶ */
function reopenedSlugs(root) {
  const dir = path.join(root, '.distillery', 'archive', 'runs');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(s => fs.statSync(path.join(dir, s)).isDirectory() && !isDone(runDirOf(root, s), 'deliver')).sort();
}

function status(runDir) {
  const events = readEvents(runDir);
  const stages = {};
  for (const s of STAGES) stages[s] = isDone(runDir, s) ? 'done' : 'pending';
  const legacy = isLegacyOrder(runDir);
  const next = legacy || isAdoptedDelivery(runDir) ? null : (STAGES.find(s => stages[s] === 'pending') || null);
  const last = events[events.length - 1] || null;
  const rewinds = events.filter(e => e.type === 'rewound').length;
  const paused = pausedEvent(events);
  // 巻き戻さずに先送りした課題 (rewind_deferred) のうち、その段がまだ done でないもの。その段の派遣文に添える
  const deferred = events.filter(e => e.type === 'rewind_deferred' && !isDone(runDir, e.stage)).map(e => ({ stage: e.stage, to: e.to, issues: e.issues || [] }));
  return { run_dir: runDir, slug: (events[0] && events[0].slug) || path.basename(runDir), attempt: currentAttempt(runDir), stages, next_stage: next, legacy_order: legacy, events: events.length, last_event: last, pending_feedback: pendingFeedback(runDir), filed_issues: filedIssues(runDir), unfiled_issues: unfiledIssues(runDir), rewinds, rewind_limit: MAX_REWINDS, base_head: effectiveBaseHead(events), paused: Boolean(paused), paused_issues: blockedIssues(paused), resumes: countedResumes(events), resume_limit: MAX_RESUMES, deferred_issues: deferred };
}

/** 機能の中の段 (機能へ運ぶ課題の戻し先) */
const CARRIED_TARGETS = ['scenario', 'contract', 'implementation'];

/**
 * event の data の形の検査 (CLI だけ。形が決まっていて、ほかのスクリプトが読む記録)。
 *   carried_issues: {issues: [{issue, target_step, resume_from?}]} — feedbackBatch.js scan の carried のその UC の items をそのまま渡す。
 *     extractAsBuilt.js (片付いた課題) と main マージ (課題ファイルを消す) が issues[].issue を読む。課題の名前だけの配列では読めない
 */
function checkEventShape(type, data) {
  if (type !== 'carried_issues') return;
  const issues = data && data.issues;
  const hint = 'carried_issues の data は {"issues": [{"issue": "<課題ファイルの名前 (.md を除く)>", "target_step": "scenario|contract|implementation", "resume_from": <段か null>}]} (feedbackBatch.js scan の carried の、その UC の items をそのまま渡す)';
  if (!Array.isArray(issues) || !issues.length) throw new Error(`${hint}: issues が配列でないか空`);
  issues.forEach((x, i) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`${hint}: issues[${i}] がオブジェクトでない (課題の名前だけの配列は読めない)`);
    if (typeof x.issue !== 'string' || !x.issue.trim() || /[\\/]/.test(x.issue) || /\.md$/.test(x.issue)) throw new Error(`${hint}: issues[${i}].issue は課題ファイルの名前 (パスと .md を付けない)`);
    if (!CARRIED_TARGETS.includes(x.target_step)) throw new Error(`${hint}: issues[${i}].target_step は ${CARRIED_TARGETS.join(' / ')}`);
  });
}

/** event / done の data。argv の JSON か `--data-file <f>` (排他。長い日本語の JSON を argv で渡すとハーネスの検査で止まる。0.1.32 O18) */
function dataArg(args, dataFile) {
  if (dataFile != null && args[2] != null) throw new Error('data は argv の JSON か --data-file のどちらか一方');
  if (dataFile != null) return JSON.parse(fs.readFileSync(path.resolve(dataFile), 'utf8'));
  return args[2] ? JSON.parse(args[2]) : {};
}

function main(argv) {
  const [cmd, ...a0] = argv;
  const json = a0.includes('--json');
  let dataFile = null;
  let feature = null;
  let acceptanceDir = null;
  let evidenceFile = null;
  let from = null;
  const issues = [];
  let reasonArg = null;
  let overrideLimit = false;
  let tiersArg = [];
  let exceptArg = null;
  let toArg = null;
  const a = [];
  for (let i = 0; i < a0.length; i++) {
    if (a0[i] === '--json') continue;
    if (a0[i] === '--data-file') { dataFile = a0[++i]; if (dataFile == null) throw new Error('--data-file <jsonファイル>'); continue; }
    if (a0[i] === '--feature') { feature = a0[++i]; if (feature == null) throw new Error('--feature <feature のパス>'); continue; }
    if (a0[i] === '--from' && cmd !== 'invalidate') { from = a0[++i]; continue; }
    if (a0[i] === '--issue') { issues.push(a0[++i]); continue; }
    if (a0[i] === '--reason') { reasonArg = a0[++i]; continue; }
    if (a0[i] === '--override-limit') { overrideLimit = true; continue; }
    if (a0[i] === '--tiers') { tiersArg = String(a0[++i] || '').split(',').map(t => t.trim()).filter(Boolean); continue; }
    if (a0[i] === '--except') { exceptArg = a0[++i]; continue; }
    if (a0[i] === '--to') { toArg = a0[++i]; continue; }
    if (a0[i] === '--acceptance-dir') { acceptanceDir = a0[++i]; if (acceptanceDir == null) throw new Error('--acceptance-dir <dir>'); continue; }
    if (a0[i] === '--expect-evidence') {
      evidenceFile = a0[++i];
      if (!evidenceFile || evidenceFile.startsWith('--')) throw new Error('--expect-evidence <json> が要る');
      continue;
    }
    a.push(a0[i]);
  }
  const args = a;
  switch (cmd) {
    case 'scenario-evidence': {
      const evidence = scenarioEvidence(path.resolve(args[0]), feature, acceptanceDir);
      verifyScenarioEvidence(evidence, evidenceFile);
      console.log(JSON.stringify(evidence));
      return 0;
    }
    case 'scenario-approve': console.log(JSON.stringify(scenarioApprove(path.resolve(args[0]), feature, acceptanceDir, evidenceFile))); return 0;
    case 'open': console.log(openRun(path.resolve(args[0]), args[1])); return 0;
    case 'event': {
      const data = dataArg(args, dataFile);
      checkEventShape(args[1], data);
      console.log(JSON.stringify(appendEvent(path.resolve(args[0]), args[1], data)));
      return 0;
    }
    case 'done': console.log(JSON.stringify(markDone(path.resolve(args[0]), args[1], dataArg(args, dataFile)))); return 0;
    case 'invalidate': {
      // --from: その段階と後ろの段階の done をまとめて退避する
      if (a.includes('--from')) {
        const rest = args.filter(x => x !== '--from');
        const moved = invalidateFrom(path.resolve(rest[0]), rest[1], rest.slice(2).join(' '));
        console.log(moved.length ? moved.join('\n') : 'not done');
        return 0;
      }
      console.log(invalidate(path.resolve(args[0]), args[1], args.slice(2).join(' ')) || 'not done'); return 0;
    }
    case 'mark-legacy-delivered': console.log(JSON.stringify(markLegacyDelivered(path.resolve(args[0])))); return 0;
    case 'uc-status': console.log(JSON.stringify(setUcStatus(path.resolve(args[0]), args[1], args[2]))); return 0;
    case 'reopen': {
      const missing = dataFile != null ? JSON.parse(fs.readFileSync(path.resolve(dataFile), 'utf8')) : [];
      console.log(JSON.stringify(reopen(path.resolve(args[0]), args[1], missing, { from: from || 'scenario', issues, overrideLimit }))); return 0;
    }
    case 'rewind': console.log(JSON.stringify(rewind(path.resolve(args[0]), args[1], { issues, reason: reasonArg || '', overrideLimit }))); return 0;
    case 'reopened': console.log(JSON.stringify(reopenedSlugs(path.resolve(args[0])))); return 0;
    case 'uc-tiers': console.log(JSON.stringify(ucTiers(path.resolve(args[0]), args[1]))); return 0;
    case 'regression-targets': console.log(JSON.stringify(regressionTargets(path.resolve(args[0]), exceptArg))); return 0;
    case 'carry-assumptions': console.log(JSON.stringify(carryAssumptions(path.resolve(args[0]), tiersArg, { from, to: toArg }))); return 0;
    case 'verify-list': console.log(JSON.stringify(verifyList(path.resolve(args[0])))); return 0;
    case 'scaffold-base': console.log(JSON.stringify(scaffoldBase(path.resolve(args[0])))); return 0;
    case 'set-aside-asbuilt-drafts': console.log(JSON.stringify({ moved: setAsideAsbuiltDrafts(path.resolve(args[0])) })); return 0;
    case 'status': {
      const s = status(path.resolve(args[0]));
      if (json) console.log(JSON.stringify(s, null, 2));
      else {
        console.log(`run: ${s.slug} attempt=${s.attempt} next=${s.legacy_order ? '(旧形式の順: main マージ済みか人に確かめる)' : (s.next_stage || '(all done)')}`);
        for (const [k, v] of Object.entries(s.stages)) console.log(`  ${v === 'done' ? '[x]' : '[ ]'} ${k}`);
        if (s.unfiled_issues.length) {
          console.log(`unfiled issues (課題ファイルにしていない課題): ${s.unfiled_issues.length}`);
          for (const k of s.unfiled_issues) console.log(`  - ${k}`);
        }
        if (s.pending_feedback.length) {
          console.log(`pending feedback (起票されていない還流): ${s.pending_feedback.length}`);
          for (const p of s.pending_feedback) console.log(`  - ${p.kind || '?'} ${p.issue_path || '(issue パスなし)'}${p.reason ? ` — ${p.reason}` : ''}`);
        }
      }
      return 0;
    }
    default: console.error('Usage: runState.js open|event|done|invalidate|rewind|set-aside-asbuilt-drafts|mark-legacy-delivered|scenario-evidence|scenario-approve|status|uc-status|uc-tiers|regression-targets|carry-assumptions|verify-list|scaffold-base|reopen|reopened ...'); return 2;
  }
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); }
  catch (e) { if (e instanceof LimitError) { console.log(JSON.stringify({ limit_reached: true, error: e.message })); process.exit(3); } throw e; }
}

module.exports = { scaffoldBase, MAX_RESUMES, countedResumes, checkEventShape, pausedEvent, blockedIssues, issueStillBlocks, effectiveBaseHead, setAsideReviews, MAX_REWINDS, MAX_REOPENS, LimitError, rewind, rewindCount, inherit, STAGES, runDirOf, openRun, readEvents, appendEvent, isDone, readDone, markDone, invalidate, invalidateFrom, setAsideAsbuiltDrafts, attemptDir, currentAttempt, pendingFeedback, filedIssues, unfiledIssues, isLegacyOrder, markLegacyDelivered, status, validateAssumptionResolved, scenarioApprove, setUcStatus, ucTiers, regressionTargets, carryAssumptions, verifyList, reopen, reopenedSlugs, acceptanceSha256 };
