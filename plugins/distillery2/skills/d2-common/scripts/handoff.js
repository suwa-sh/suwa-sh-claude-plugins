#!/usr/bin/env node
/**
 * handoff.js — 担当の引き継ぎファイル (人に聞くこと・前のステップの課題・反証) を検査し、振り分け、課題の下書きにする
 *
 * Usage:
 *   node handoff.js validate <handoff.yaml> [--report <報告のファイル>]   # 形の検査。JSON 1 行 {ok, errors[], asks, upstream_issues, refutations, decisions}
 *     --report: 報告の本文の「決めたこと」の D<n> と引き継ぎファイルの decisions が 1 対 1 で、見出しの下に D<n> で始まらない行が無いこと (0.3.0)
 *   node handoff.js route <handoff.yaml> --mode auto|recommend      # 問いの振り分け (to_human[] と make_recommendation[] の log_id は、記録と確認ページの控えに使う問いの ID)。JSON 1 行 {decide[], to_human[], issues{in_feature[], upstream[], plugin[], plugin_noted[]}, needs_info[]}。plugin_noted は workaround (リポの中で回避した) のある plugin の課題で、止めない
 *   node handoff.js file-drafts <handoff.yaml> --run <runDir>       # 前のステップの課題を <run>/issues/ の下書きにする (機能の中)
 *   node handoff.js file-drafts <handoff.yaml> --root <repo>        # 上流の段 (run が無い): docs/feedback/ に課題ファイルを直接書く
 *   node handoff.js file-drafts <round<n>.md> --review --target <戻し先> --run <runDir>   # 処理していないレビューの指摘を下書きにする (上流で止める前。0.3.0)
 *   node handoff.js file-drafts <round<n>.md> --review --target <戻し先> --root <repo> [--finding <指摘の番号> ...] [--uc <slug>] [--chain-from <課題ファイル>]
 *     上流の段 (run が無い) のレビューの指摘を、docs/feedback/ の課題ファイルにする (0.5.0)。--finding で、ほかの段へ戻す指摘だけを選ぶ (無ければ全件。--run でも使える)。
 *     戻し先が機能の中 (scenario / contract / implementation) なら --uc (対象の機能) が要る
 *   --postponed                                                    # --review --root で、上流を戻し先にする指摘に付ける: 後回しの印 (postponed: true) を課題ファイルに書く。
 *                                                                  上流の直しのレビューで、その直しの差分に関わらない指摘 (reviewStep.js の postponed)。自動選択は、後回しの課題だけでは上流の差分を始めない
 *   --non-blocking --assumption-file <f> --finding <n>             # --review で、前の段を戻し先にする指摘に付ける: 直さなくても今の段の作業を終えられる指摘。重さに関わらず記憶に置く (--run でも --root でも)。
 *                                                                  指摘を 1 つずつ。--assumption-file は、直さずに進めるために置いた前提 (担当の反証の理由から、進行役がファイルに書く)
 *   記憶に置く指摘 (--postponed・--non-blocking・引き継ぎファイルの blocking: false) は、docs/feedback/ ではなく .agents/memory/upstream-notes/ に書く (結果の notes)。
 *     機能も上流の差分も止めない。機能を取り込んだ後の入口で、まとめて上流の課題に戻す (feedbackBatch.js take-postponed)
 *   --findings                                                     # 入力が検証役の findings (asks と upstream_issues を読む)
 *   --skip-noted                                                   # workaround のある plugin の課題 (機能の中でする回避) を書かない (結果の noted に返す。点検で上流の課題と混ざるとき。0.3.0)
 *   --chain-from <docs/feedback/<id>.md>                           # 上流の差分のレビュー・反証から課題を作るとき、直している課題。chain と chain_depth + 1 を書く (0.3.0)
 *   file-drafts は、戻し先と題名が同じ既存の下書き・その場で直した下書き・課題ファイルがあれば書かない (duplicates に返す。0.3.0)
 *
 * 終了コード: 0 = 成功 / 1 = 検査で不合格 / 2 = 引数・読み込みの失敗
 */
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseYaml, stringifyYaml } = require('./lib/yaml');
const { validateWithSchema } = require('./lib/schemaValidate');

const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, 'schema-handoff.json'), 'utf8'));
const IN_FEATURE = new Set(['scenario', 'contract', 'implementation']);
const UPSTREAM = new Set(['requirements', 'decide', 'foundation']);
// まだ直していない前の段への指摘の置き場 (エージェントの記憶。feedbackBatch.js の NOTES_REL と同じ)
const NOTES_REL = path.join('.agents', 'memory', 'upstream-notes');
const NOTES_INDEX_LINE = '- 前の段 (要求・決定・基盤) の穴に当たったとき、作業を始める前: [まだ直していない前の段への指摘](upstream-notes/) (機能を取り込んだ後に、まとめて直す。ここにある前提のまま作る)';

/** 直さなくても今の段の作業を終えられる、前の段への課題か (記憶に置き、機能を止めない) */
const isNote = (u) => Boolean(u && UPSTREAM.has(u.target_step) && (u.postponed || u.blocking === false));
// target_step → 課題ファイルの kind (古い版が kind で読むための互換。0.2.0 の振り分けは target_step を見る)
const KIND_OF = { requirements: 'requirement', decide: 'rule', foundation: 'foundation', scenario: 'scenario', contract: 'contract', implementation: 'implementation', plugin: 'plugin' };

/** リポの中で回避した plugin の課題か (空白だけの回避は回避していない扱い。止める側に残す) */
const hasWorkaround = (u) => Boolean(u && u.target_step === 'plugin' && typeof u.workaround === 'string' && u.workaround.trim());

class Fail extends Error { constructor(msg, code = 1) { super(msg); this.code = code; } }

function load(file) {
  if (!file || !fs.existsSync(file)) throw new Fail(`引き継ぎファイルが無い: ${file}`, 2);
  const text = fs.readFileSync(file, 'utf8');
  try { return file.endsWith('.json') ? JSON.parse(text) : parseYaml(text); }
  catch (e) { throw new Fail(`読めない: ${file}: ${e.message}`, 2); }
}

/** 形の検査と、schema で書けない規則 (推奨は選択肢の 1 つ・推奨なしは理由が要る・id の重複) */
function validate(data) {
  const errors = validateWithSchema(data, SCHEMA).map((e) => `${e.path}: ${e.message}`);
  if (!data || typeof data !== 'object') return errors;
  const seen = new Set();
  for (const [i, a] of (Array.isArray(data.asks) ? data.asks : []).entries()) {
    if (!a || typeof a !== 'object') continue;
    if (seen.has(`ask:${a.id}`)) errors.push(`$.asks[${i}].id: 重複 ${a.id}`);
    seen.add(`ask:${a.id}`);
    // 同じ問いを 2 つに分けて書かない (推奨で決める問いと人に返す問いの両方に同じ論点が出る。0.3.0)
    const q = String(a.question || '').replace(/\s+/g, '');
    if (q && seen.has(`question:${q}`)) errors.push(`$.asks[${i}].question: 同じ問いが既にある (${a.question})`);
    seen.add(`question:${q}`);
    const labels = (Array.isArray(a.options) ? a.options : []).map((o) => o && o.label);
    if (new Set(labels).size !== labels.length) errors.push(`$.asks[${i}].options: label が重複`);
    if (a.recommended === null || a.recommended === undefined) {
      if (!a.no_recommendation_reason) errors.push(`$.asks[${i}]: recommended が null なら no_recommendation_reason が要る`);
    } else if (!labels.includes(a.recommended)) {
      errors.push(`$.asks[${i}].recommended: 選択肢の label のどれでもない (${a.recommended})`);
    } else if (!a.reason || !String(a.reason).trim()) {
      errors.push(`$.asks[${i}].reason: 推奨があるなら理由が要る`);
    }
  }
  for (const [i, d] of (Array.isArray(data.decisions) ? data.decisions : []).entries()) {
    if (!d || typeof d !== 'object') continue;
    if (seen.has(`decision:${d.id}`)) errors.push(`$.decisions[${i}].id: 重複 ${d.id}`);
    seen.add(`decision:${d.id}`);
    // 基盤の担当は、決めたことごとに「後の段が頼るか」を書く (頼るものは基盤の決めごとの文書に載せ、その見出しを指す。照合は checkFoundation.js --handoff)
    if (data.step === 'foundation' && d.convention == null) errors.push(`$.decisions[${i}].convention: 基盤の担当の決めたことには要る (後の段が頼る決めごとなら、基盤の決めごとの文書の見出しの ID (F<n>)。頼らないなら none)`);
    // 反証して直す派遣 (step: refute) は、基盤の担当のこともあるので拒まない
    if (!['foundation', 'refute'].includes(data.step) && d.convention != null) errors.push(`$.decisions[${i}].convention: 基盤の担当だけが書く (step: ${data.step})`);
  }
  for (const [i, u] of (Array.isArray(data.upstream_issues) ? data.upstream_issues : []).entries()) {
    if (!u || typeof u !== 'object') continue;
    if (seen.has(`issue:${u.id}`)) errors.push(`$.upstream_issues[${i}].id: 重複 ${u.id}`);
    seen.add(`issue:${u.id}`);
    if (u.workaround !== undefined && !String(u.workaround).trim()) errors.push(`$.upstream_issues[${i}].workaround: 空白だけの回避は書かない (回避できないなら workaround を書かない)`);
    if (u.workaround && u.target_step !== 'plugin') errors.push(`$.upstream_issues[${i}].workaround: 戻し先が plugin の課題だけに書く (${u.target_step})`);
    // blocking: 直さないと今の段の作業を終えられないか。前の段 (要求・決定・基盤) への課題には必ず書く (迷ったら false)
    if (u.postponed !== undefined) errors.push(`$.upstream_issues[${i}].postponed: 担当は書かない (記憶に置くかどうかは blocking で書く)`);
    if (UPSTREAM.has(u.target_step)) {
      if (typeof u.blocking !== 'boolean') errors.push(`$.upstream_issues[${i}].blocking: 戻し先が ${u.target_step} の課題には要る (直さないと今の段の作業を終えられないなら true。終えられるなら false。迷ったら false)`);
      else if (u.blocking === false && !String(u.assumption || '').trim()) errors.push(`$.upstream_issues[${i}].assumption: blocking が false なら要る (直さずに進めるために置いた前提)`);
      else if (u.blocking === true && !String(u.blocking_reason || '').trim()) errors.push(`$.upstream_issues[${i}].blocking_reason: blocking が true なら要る (直さないと、今の段の何が作れないか)`);
    } else if (u.blocking !== undefined) errors.push(`$.upstream_issues[${i}].blocking: 戻し先が要求・決定・基盤の課題だけに書く (${u.target_step})`);
  }
  return errors;
}

/**
 * 人に返す条件 (d2-run の「人に返すとき」の表の、引き継ぎファイルの分)。
 * choice で推奨あり → 推奨で決める / unknown_fact → auto は人へ、recommend は推奨で仮置き / 推奨なし → 人へ (両モード)
 */
function route(data, mode) {
  if (!['auto', 'recommend'].includes(mode)) throw new Fail(`--mode は auto か recommend: ${mode}`, 2);
  const decide = [];
  const toHuman = [];
  const makeRecommendation = [];
  // log_id: 決めたことの記録 (decisionLog.js) がこの問いに付ける ID。確認ページの控え (page-open --ask) には、これをそのまま渡す
  const logId = (a) => `handoff:${data.step || '?'}:${a.id}`;
  for (const a of data.asks || []) {
    // 推奨の無い問い: auto は人へ。recommend は進行役が推奨を作って仮置きする (0.3.0。止まるのは上限超えとプラグインの不具合だけ)
    if (a.recommended === null || a.recommended === undefined) (mode === 'recommend' ? makeRecommendation : toHuman).push({ id: a.id, reason: 'no_recommendation', log_id: logId(a) });
    else if (a.kind === 'unknown_fact' && mode === 'auto') toHuman.push({ id: a.id, reason: 'unknown_fact', log_id: logId(a) });
    else decide.push({ id: a.id, answer: a.recommended, provisional: a.kind === 'unknown_fact' });
  }
  // plugin: 止める (リポの中で回避できない)。plugin_noted: リポの中で回避したので止めずに報告する (0.3.0)
  // upstream_noted: 直さなくても今の段を終えられる前の段への課題。記憶に置き、止めない
  const issues = { in_feature: [], upstream: [], upstream_noted: [], plugin: [], plugin_noted: [] };
  for (const u of data.upstream_issues || []) {
    const to = u.target_step === 'plugin' ? (hasWorkaround(u) ? issues.plugin_noted : issues.plugin) : (IN_FEATURE.has(u.target_step) ? issues.in_feature : (isNote(u) ? issues.upstream_noted : issues.upstream));
    to.push({ id: u.id, target_step: u.target_step, title: u.title });
  }
  const needsInfo = (data.refutations || []).filter((r) => r.result === 'needs_info').map((r) => r.finding);
  const plugin = (data.refutations || []).filter((r) => r.result === 'plugin').map((r) => r.finding);
  return { decide, to_human: toHuman, make_recommendation: makeRecommendation, issues, needs_info: needsInfo, plugin_findings: plugin };
}

/** 後回しにできる指摘の重さ */
const POSTPONABLE = new Set(['medium', 'low', 'nit']);

/** レビューの結果 (round<n>.md の「### 指摘 N」) を前のステップの課題にする (上流で止める前に、処理していない指摘を下書きに残す) */
function reviewToHandoff(md, target, point, { postponed = false, nonBlocking = false } = {}) {
  const field = (b, k) => { const m = b.match(new RegExp(`\\*\\*${k}\\*\\*:\\s*([^\\n]*(?:\\n(?!- \\*\\*)[^\\n#]+)*)`)); return m ? m[1].trim() : ''; };
  const issues = md.split(/^### 指摘 /m).slice(1).map((b) => {
    const n = (b.match(/^(\d+)/) || [, '?'])[1];
    const claim = field(b, 'claim') || '(claim なし)';
    const where = field(b, '対象');
    return {
      id: `R${n}`, target_step: target, title: claim.length > 40 ? `${claim.slice(0, 39)}…` : claim,
      detail: `${claim}${where ? `\n\n対象: ${where}` : ''}\n\n(${point} のレビューの指摘 ${n}。severity: ${field(b, 'severity') || '?'}。${postponed ? 'この直しの差分に関わらない指摘なので、記憶に置いた。機能を取り込んだ後に、まとめて直す' : (nonBlocking ? '直さなくても今の段の作業を終えられる指摘なので、記憶に置いた。機能を取り込んだ後に、まとめて直す' : '反証して直す前に機能を止めたので下書きに残した')})`,
      ...(postponed || nonBlocking ? { postponed: true } : {}),
      evidence: field(b, 'evidence') || '(evidence なし)', recommended_fix: field(b, 'suggested_fix') || '(レビューの案なし)',
    };
  });
  return { schema_version: 'distillery2.handoff/v1', step: `review-${point}`.replace(/[^a-z0-9-]/g, '-'), asks: [], upstream_issues: issues };
}

/** 報告の本文の「決めたこと」を引き継ぎファイルの decisions と突き合わせる (ID の無い判断を拒む。0.3.0) */
function checkReport(data, reportText) {
  const errors = [];
  const ids = (data.decisions || []).map((d) => d.id);
  const lines = reportText.split('\n');
  const h = lines.findIndex((l) => /^#{1,6}\s.*決めたこと/.test(l));
  // 見出しが無い報告 (英語の見出しで返った報告など) は受理しない。進行役が見出しを書き換えて保存することになる
  if (h < 0) errors.push('報告に「決めたこと」の見出しが無い (報告は日本語で書き、見出しは「生成・更新したファイル」「結果の要点」「決めたこと」の名前のまま使う。決めたことが無ければ、見出しの下に「なし」と書く)');
  const body = h < 0 ? [] : lines.slice(h + 1, (() => { const k = lines.slice(h + 1).findIndex((l) => /^#{1,6}\s/.test(l)); return k < 0 ? lines.length : h + 1 + k; })());
  const listed = [];
  for (const l of body) {
    // 決めたことが無いときの 1 行: 「なし」「- なし」「なし (理由)」「なし。」(理由を括弧で添えた行で受理が落ち、再派遣になった。会議室の予約の実地確認)
    if (!l.trim() || /^\s*(?:[-*]\s*)?(?:なし|無し)\s*(?:[(（][^)）]*[)）])?\s*[。.]?\s*$/.test(l)) continue;
    const m = l.match(/^\s*(?:[-*]|\d+\.)?\s*(D\d+)\b/);
    if (!m) { errors.push(`「決めたこと」に D<n> で始まらない行がある: ${l.trim().slice(0, 60)}`); continue; }
    listed.push(m[1]);
  }
  // 「決めたこと」の外の D<n> は照らさない: 前の段の決定 (decisions.jsonl の ID) を引くことがある (会議室の予約の実地確認で、要求の決定を引いた報告が 2 回落ちた)
  for (const d of new Set(listed)) if (!ids.includes(d)) errors.push(`「決めたこと」の ${d} が引き継ぎファイルの decisions に無い`);
  if (listed.length !== ids.length) errors.push(`「決めたこと」の件数 (${listed.length}) と decisions の件数 (${ids.length}) が違う`);
  for (const d of ids) if (!listed.includes(d)) errors.push(`decisions の ${d} が本文の「決めたこと」に無い`);
  return errors;
}

/** UC 一覧の slug (無ければ null = 照らさない。要求の段の前など) */
function ucSlugs(root) {
  const f = path.join(path.resolve(root), 'docs', 'requirements', 'use-cases.yaml');
  if (!fs.existsSync(f)) return null;
  const doc = parseYaml(fs.readFileSync(f, 'utf8')) || {};
  return new Set((doc.use_cases || []).map((u) => u && u.slug).filter(Boolean));
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function issueBody(u) {
  const parts = [u.detail.trim()];
  if (u.evidence) parts.push(`## 根拠\n\n${u.evidence.trim()}`);
  if (u.recommended_fix) parts.push(`## 推奨の直し方\n\n${u.recommended_fix.trim()}`);
  if (hasWorkaround(u)) parts.push(`## リポの中での回避\n\n${u.workaround.trim()}`);
  if (u.assumption && String(u.assumption).trim()) parts.push(`## 置いた前提\n\n${String(u.assumption).trim()}`);
  if (u.blocking_reason && String(u.blocking_reason).trim()) parts.push(`## 直さないと作れないもの\n\n${String(u.blocking_reason).trim()}`);
  return `\n${parts.join('\n\n')}\n`;
}

// 重ねの比較は空白と、止めた課題の印 (feedbackBatch.js hold が題名に付ける「止まった: 」) を除いて行う
const squashTitle = (t) => String(t || '').replace(/^止まった:\s*/, '').replace(/\s+/g, '');

/** 既にある課題 (下書き・その場で直した下書き・課題ファイル) の 戻し先 + 題名 の組。同じ組の課題を重ねて書かない (0.3.0) */
function existingKeys(dirs) {
  return new Set(existingFiles(dirs).filter((x) => !x.postponed).map((x) => x.key));
}

/** 既にある課題・指摘のファイル ({path, key, postponed})。postponed: 記憶に置いた指摘 (記憶の置き場のファイルと、課題の置き場の古い形の印付き) */
function existingFiles(dirs, { note = false } = {}) {
  const out = [];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.md') && x !== 'README.md')) {
      const m = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(d, f), 'utf8'));
      if (!m) continue;
      const fm = parseYaml(m[1]) || {};
      if (fm.title) out.push({ path: path.join(d, f), key: `${fm.target_step || KIND_TO_STEP[fm.kind] || ''}\n${squashTitle(fm.title)}`, postponed: note || Boolean(fm.postponed) });
    }
  }
  return out;
}
const KIND_TO_STEP = Object.fromEntries(Object.entries(KIND_OF).map(([k, v]) => [v, k]));

/** 連鎖の元の課題ファイル (上流の差分で直している課題) から chain と chain_depth + 1 を決める */
function chainOf(chainFrom) {
  if (!chainFrom) return null;
  if (!fs.existsSync(chainFrom)) throw new Fail(`--chain-from の課題ファイルが無い: ${chainFrom}`, 2);
  const m = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(chainFrom, 'utf8'));
  const fm = (m && parseYaml(m[1])) || {};
  return { chain: fm.chain || path.basename(chainFrom, '.md'), chain_depth: Number(fm.chain_depth || 0) + 1 };
}

/**
 * 前のステップの課題を下書き (機能の中) か課題ファイル (上流) にする。同じ課題を二度書かない
 * (handoff と id で名前を決める。加えて、戻し先と題名が同じ既存の下書き・課題ファイルがあれば書かない。0.3.0)。
 * chainFrom (上流の差分のレビュー・反証から課題を作るとき、直している課題ファイル) を渡すと chain と chain_depth を書く
 */
function fileDrafts(file, data, { run, root, chainFrom = null, byTitle = true, baseName = null, skipNoted = false }) {
  if (!run && !root) throw new Fail('--run か --root が要る', 2);
  const step = data.step || 'verify';
  const base = baseName || path.basename(file).replace(/\.(ya?ml|json)$/, '');
  const repo = root ? path.resolve(root) : path.resolve(run, '..', '..', '..');
  const notesDir = path.join(repo, NOTES_REL);
  // 記憶に置いた指摘の題名。止める課題 (blocking: true) は、これとの重なりでは捨てない
  // (前提を置いて進めた指摘が、後で「直さないと進めない」に変わったら、課題として起こす)
  // 課題の置き場の古い形 (postponed: true) も、記憶に置いた指摘として同じに扱う
  const noteFiles = [...existingFiles([notesDir], { note: true }), ...existingFiles([path.join(repo, 'docs', 'feedback')]).filter((x) => x.postponed)];
  const knownNotes = new Set(noteFiles.map((x) => x.key));
  const superseded = [];
  // 記憶の置き場は機能をまたいで共有する。別の機能の同じ名前の引き継ぎファイル・同じ ID を取り違えないように、入力のファイルの場所を名前に入れる
  const origin = crypto.createHash('sha256').update(path.relative(repo, path.resolve(file))).digest('hex').slice(0, 8);
  const known = existingKeys([path.join(repo, 'docs', 'feedback'), ...(run ? [path.join(path.resolve(run), 'issues'), path.join(path.resolve(run), 'issues', 'consumed')] : [])]);
  const chain = chainOf(chainFrom);
  // 書く前に全件を確かめる (途中で落ちて一部の課題だけが残らないように)
  if (!run) {
    const slugs = ucSlugs(root);
    for (const u of data.upstream_issues || []) {
      if (!IN_FEATURE.has(u.target_step)) continue;
      if (!u.uc) throw new Fail(`課題 ${u.id}: 戻し先が ${u.target_step} なら uc (対象の UC の slug) が要る`, 1);
      if (slugs && !slugs.has(u.uc)) throw new Fail(`課題 ${u.id}: uc ${u.uc} が UC 一覧 (docs/requirements/use-cases.yaml) に無い`, 1);
    }
  }
  const written = [];
  const skipped = [];
  const duplicates = [];
  const noted = [];
  const notes = [];
  for (const u of data.upstream_issues || []) {
    // --skip-noted: 機能の中でする回避 (workaround) の課題は書かない (点検で上流の課題と混ざるとき。上流を直した後の点検でもう一度出て、機能の中へ運ばれる。0.3.0)
    if (skipNoted && hasWorkaround(u)) { noted.push(u.id); continue; }
    const name = `${base}_${u.id}.md`.replace(/[^A-Za-z0-9_.-]/g, '-');
    const key = `${u.target_step}\n${squashTitle(u.title)}`;
    const fm = { kind: KIND_OF[u.target_step], title: u.title, ...(u.target_step === 'plugin' ? {} : { target_step: u.target_step }), source: `handoff:${step}`, ...(u.resume_from ? { resume_from: u.resume_from } : {}), ...(hasWorkaround(u) ? { workaround: true } : {}), ...(u.postponed ? { postponed: true } : {}), ...(chain || {}) };
    let dest;
    if (isNote(u)) {
      // 記憶に置く指摘: 機能の中からでも上流の段からでも、同じ置き場に書く (機能の中で書いたものは、機能と一緒に main に入る)。連鎖には数えない
      const noteName = `${origin}-${name}`;
      dest = path.join(notesDir, `${stamp()}_${step}_${noteName}`);
      // 同じ入力・同じ ID の回し直しは、題名も同じときだけ飛ばす (同じ場所の引き継ぎファイルを書き直した別の指摘は、別の指摘として書く)
      if (noteFiles.some((x) => path.basename(x.path).endsWith(`_${step}_${noteName}`) && x.key === key)) { skipped.push(name); continue; }
      // レビューの指摘 (byTitle: false) は 1 件ずつ別の指摘 (切り詰めた題名が同じでも重ねない)
      if (byTitle && (known.has(key) || knownNotes.has(key))) { duplicates.push({ id: u.id, title: u.title }); continue; }
      // 同じ秒に、同じ入力・同じ ID の別の指摘を書いても、先のファイルを上書きしない
      for (let n = 2; fs.existsSync(dest); n++) dest = path.join(notesDir, `${stamp()}_${step}_${noteName.replace(/\.md$/, '')}-${n}.md`);
      delete fm.chain;
      delete fm.chain_depth;
      Object.assign(fm, { type: 'Upstream Note', postponed: true, from_uc: u.uc || (run ? path.basename(path.resolve(run)) : null), status: 'open', created: new Date().toISOString().replace(/\.\d+Z$/, 'Z') });
      notes.push(dest);
    } else if (run) {
      dest = path.join(path.resolve(run), 'issues', `${stamp()}_${step}_${name}`);
      const dir = path.dirname(dest);
      if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith(`_${step}_${name}`))) { skipped.push(name); continue; }
      if (byTitle && known.has(key)) { duplicates.push({ id: u.id, title: u.title }); continue; }
    } else {
      dest = path.join(path.resolve(root), 'docs', 'feedback', `${stamp()}_${step}_${name}`);
      const dir = path.dirname(dest);
      if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith(`_${step}_${name}`))) { skipped.push(name); continue; }
      if (byTitle && known.has(key)) { duplicates.push({ id: u.id, title: u.title }); continue; }
      Object.assign(fm, { from_uc: u.uc || null, status: 'open', created: new Date().toISOString().replace(/\.\d+Z$/, 'Z') });
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, `---\n${stringifyYaml(fm).trimEnd()}\n---\n${issueBody(u)}`);
    if (isNote(u)) { knownNotes.add(key); noteFiles.push({ path: dest, key, postponed: true }); } else {
      known.add(key);
      // 止める課題が、記憶に置いた同じ題名の指摘に取って代わる: 古い指摘 (置いた前提) を消す (残すと、直した後も次の担当が古い前提で作り、次の入口でもう一度直す対象になる)
      for (const x of noteFiles.filter((n) => n.key === key && fs.existsSync(n.path))) { fs.rmSync(x.path); superseded.push(path.relative(repo, x.path).split(path.sep).join('/')); }
    }
    written.push(dest);
  }
  if (notes.length) {
    ensureNotesIndex(repo);
    // 記憶の置き場が .gitignore で無視されていると、指摘が commit に入らず、次の担当にも、まとめて直す入口にも届かない。書いた直後に止める
    const ignored = notes.filter((n) => require('node:child_process').spawnSync('git', ['check-ignore', '-q', '--', n], { cwd: repo, stdio: 'ignore' }).status === 0);
    if (ignored.length) throw new Fail(`記憶に置いた指摘が git に無視される場所にある (commit に入らない): ${ignored.map((n) => path.relative(repo, n)).join(', ')}。.gitignore から .agents/memory/ を外してから、同じコマンドでやり直す`, 1);
  }
  return { written, skipped, duplicates, noted, notes, superseded };
}

/** 記憶の入口 (.agents/memory/index.md) に、指摘の置き場への 1 行が無ければ足す (入口が無いリポでは何もしない。入口は mid-harness が作る) */
function ensureNotesIndex(repo) {
  const f = path.join(repo, '.agents', 'memory', 'index.md');
  if (!fs.existsSync(f)) return;
  const text = fs.readFileSync(f, 'utf8');
  if (text.includes('(upstream-notes/)')) return;
  const head = '## 必要なときに読む';
  const next = text.includes(head) ? text.replace(head, `${head}\n${NOTES_INDEX_LINE}`) : `${text.replace(/\n*$/, '\n')}\n${head}\n${NOTES_INDEX_LINE}\n`;
  fs.writeFileSync(f, next);
}

function main(argv) {
  const [cmd, file, ...rest] = argv;
  const opt = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--mode') opt.mode = rest[++i];
    else if (rest[i] === '--run') opt.run = rest[++i];
    else if (rest[i] === '--root') opt.root = rest[++i];
    else if (rest[i] === '--findings') opt.findings = true;
    else if (rest[i] === '--chain-from') opt.chainFrom = rest[++i];
    else if (rest[i] === '--skip-noted') opt.skipNoted = true;
    else if (rest[i] === '--review') opt.review = true;
    else if (rest[i] === '--postponed') opt.postponed = true;
    else if (rest[i] === '--non-blocking') opt.nonBlocking = true;
    else if (rest[i] === '--assumption-file') opt.assumptionFile = rest[++i];
    else if (rest[i] === '--target') opt.target = rest[++i];
    else if (rest[i] === '--report') opt.report = rest[++i];
    else if (rest[i] === '--finding') (opt.findingNos = opt.findingNos || []).push(String(rest[++i]));
    else if (rest[i] === '--uc') opt.uc = rest[++i];
    else throw new Fail(`不明な引数: ${rest[i]}`, 2);
  }
  if (!['validate', 'route', 'file-drafts'].includes(cmd)) throw new Fail('handoff.js validate|route|file-drafts <file> ...', 2);
  if (opt.postponed) {
    if (!opt.review) throw new Fail('--postponed は --review と一緒に使う (レビューの指摘を後回しの課題にする)', 2);
    if (!opt.root || opt.run || !UPSTREAM.has(opt.target)) throw new Fail(`--postponed は上流の段 (--root) の、上流 (requirements / decide / foundation) を戻し先にする指摘だけに付ける: ${opt.run ? '--run' : `--target ${opt.target}`}`, 2);
  }
  if (opt.nonBlocking && (!opt.review || !UPSTREAM.has(opt.target))) throw new Fail(`--non-blocking は --review と一緒に、前の段 (requirements / decide / foundation) を戻し先にする指摘だけに付ける: --target ${opt.target}`, 2);
  if (opt.assumptionFile && !opt.nonBlocking) throw new Fail('--assumption-file は --non-blocking と一緒に使う', 2);
  let assumption = null;
  if (opt.nonBlocking) {
    // 次の担当が同じ前提で作れるように、直さずに進めるために置いた前提を必ず残す (レビューの直し方の案だけでは、当面どう作るかが決まらない)
    if (!opt.assumptionFile || !fs.existsSync(opt.assumptionFile)) throw new Fail(`--non-blocking には --assumption-file <ファイル> が要る (直さずに進めるために置いた前提。担当の反証の理由から書く): ${opt.assumptionFile || '(なし)'}`, 2);
    assumption = fs.readFileSync(opt.assumptionFile, 'utf8').trim();
    if (!assumption) throw new Fail(`--assumption-file が空: ${opt.assumptionFile}`, 2);
    if ((opt.findingNos || []).length !== 1) throw new Fail('--non-blocking は --finding を 1 つだけ付ける (前提は指摘ごとに違う)', 2);
  }
  if (opt.review) {
    if (cmd !== 'file-drafts' || !(opt.run || opt.root)) throw new Fail('--review は file-drafts <round<n>.md> --review --target <戻し先> (--run <runDir> | --root <repo>) で使う', 2);
    if (!opt.target || !(IN_FEATURE.has(opt.target) || UPSTREAM.has(opt.target))) throw new Fail(`--target は戻し先 (requirements / decide / foundation / scenario / contract / implementation): ${opt.target}`, 2);
    if (!file || !fs.existsSync(file)) throw new Fail(`レビューの結果が無い: ${file}`, 2);
    const point = path.basename(path.dirname(path.dirname(path.resolve(file)))) || 'review';
    // 先頭の BOM を除き改行を LF にそろえてから読む (BOM があると「### 指摘」が行頭に見えず 0 件になる。改行だけ違う同じ結果を別の hash にしない)
    const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    const sub = reviewToHandoff(text, opt.target, point, { postponed: Boolean(opt.postponed), nonBlocking: Boolean(opt.nonBlocking) });
    if (opt.findingNos) {
      const missing = opt.findingNos.filter((n) => !sub.upstream_issues.some((u) => u.id === `R${n}`));
      if (missing.length) throw new Fail(`--finding の指摘がレビューの結果に無い: ${missing.join(', ')} (ある指摘: ${sub.upstream_issues.map((u) => u.id.slice(1)).join(', ') || 'なし'})`, 2);
      sub.upstream_issues = sub.upstream_issues.filter((u) => opt.findingNos.includes(u.id.slice(1)));
    }
    if (opt.postponed) {
      // 後回しにできるのは、重さが medium 以下と読める指摘だけ (reviewStep.js の summarize と同じ線。番号の取り違えで、重い指摘が次の機能まで扱われなくなるのを防ぐ)
      const sev = Object.fromEntries(text.split(/^### 指摘 /m).slice(1).map((b) => [(b.match(/^(\d+)/) || [, '?'])[1], (b.match(/\*\*severity\*\*:\s*(critical|high|medium|low|nit)/) || [, ''])[1]]));
      const heavy = sub.upstream_issues.map((u) => u.id.slice(1)).filter((n) => !POSTPONABLE.has(sev[n]));
      if (heavy.length) throw new Fail(`--postponed を付けられない指摘がある (重さが high / critical か、読めない): ${heavy.map((n) => `${n} (${sev[n] || 'severity なし'})`).join(', ')}。後回しにせず、この直しの中で扱う`, 2);
    }
    if (opt.uc) for (const u of sub.upstream_issues) u.uc = opt.uc;
    if (assumption) for (const u of sub.upstream_issues) u.assumption = assumption;
    // レビューの指摘は 1 件ずつ別の課題 (切り詰めた題名が同じでも重ねない。同じ回の 2 度目は名前で重ねない)
    // 名前に場所・回・ラウンドと、結果の中身の短い hash を入れる (同じ場所の 2 回目のレビューの「指摘 1」を 1 回目のものと取り違えない)。
    // 写し直しはレビューの置き場を退避するので回の番号が 1 に戻り、古い下書きは issues/ に残る。中身の hash が無いと、
    // 新しいレビューの下書きが古い下書きと同じ名前になって黙って捨てられた (会議室の予約の実地確認。0.3.0)
    const abs = path.resolve(file);
    const digest = crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
    const baseName = `${path.basename(path.dirname(path.dirname(abs)))}-${path.basename(path.dirname(abs))}-${path.basename(abs, '.md')}-${digest}`;
    // 後回しの課題は、直している課題の連鎖に数えない (まとめて直すときに、新しい直しとして始める。数えると、機能をまたいで深さが増え続け、連鎖の上限で止まる)
    return { out: { ok: true, ...fileDrafts(file, sub, { ...opt, ...(opt.postponed || opt.nonBlocking ? { chainFrom: null } : {}), byTitle: false, baseName }) }, code: 0 };
  }
  const data = load(file);
  if (opt.findings) {
    // 検証役の findings は schema が別 (validateAssumptions.js verdicts が見る)。ここでは引き継ぎの欄 (asks と upstream_issues) だけを使う
    const sub = { schema_version: 'distillery2.handoff/v1', step: 'verify', asks: data.asks || [], upstream_issues: data.upstream_issues || [] };
    const errs = validate(sub);
    if (errs.length) return { out: { ok: false, errors: errs }, code: 1 };
    if (cmd !== 'file-drafts') return { out: { ok: true, ...route(sub, opt.mode || 'auto') }, code: 0 };
    return { out: { ok: true, ...fileDrafts(file, sub, opt) }, code: 0 };
  }
  const errors = validate(data);
  if (cmd === 'validate' && opt.report) {
    if (!fs.existsSync(opt.report)) throw new Fail(`報告のファイルが無い: ${opt.report}`, 2);
    errors.push(...checkReport(data, fs.readFileSync(opt.report, 'utf8')));
  }
  if (cmd === 'validate' || errors.length) {
    const counts = errors.length ? {} : { asks: data.asks.length, upstream_issues: data.upstream_issues.length, refutations: (data.refutations || []).length, decisions: (data.decisions || []).length };
    return { out: { ok: !errors.length, errors, ...counts }, code: errors.length ? 1 : 0 };
  }
  if (cmd === 'route') return { out: { ok: true, ...route(data, opt.mode || 'auto') }, code: 0 };
  return { out: { ok: true, ...fileDrafts(file, data, opt) }, code: 0 };
}

if (require.main === module) {
  try {
    const { out, code } = main(process.argv.slice(2));
    console.log(JSON.stringify(out));
    process.exit(code);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: e.message }));
    process.exit(e.code || 2);
  }
}

module.exports = { validate, route, fileDrafts, main, KIND_OF, IN_FEATURE, UPSTREAM, reviewToHandoff, checkReport, NOTES_REL };
