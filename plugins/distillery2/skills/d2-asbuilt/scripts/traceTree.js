#!/usr/bin/env node
/**
 * traceTree.js — トレース JSONL の行を「呼び出しの木」に組み立てる純関数群 (renderSequence / renderDataFlow / extractAsBuilt が使う)
 *
 * 行の形 (1 行式。tracer.ts v2 が書く): {ts, ts_end?, seq, seq_end?, parent?, scenario, kind, name, meta}
 *   - seq    : 開始順の通し番号。行はファイルに完了順で並ぶので seq で並べ直す
 *   - seq_end: 完了した時点で次に振られる seq。兄弟の span の seq がこれより小さければ、2 つは並行に動いている
 *   - parent : 呼び出し元 span の seq。HTTP 越しは x-scenario-span ヘッダで運ばれる
 *   - meta.result  : 例外・reject なら error。db.query の error は、文が取り消されて何も読み書きしていない
 *   - meta.returned: call が値で返した結果の種類 (業務の拒否など)。戻りの線の名前に使う
 * seq の無い旧形式 (0.1.4 以前) はファイル順のまま、全行を根として扱う。
 * 2 行式 (開始の行 {ev: "b", ...} と完了の行 {ev: "e", seq, seq_end, meta?}) は、parseTraceLines が上の 1 行式にまとめてから渡す
 * (mergeTraceEvents。記録の形の正本は references/asbuilt-format.md の「実行の記録の形」)。
 *
 * 木の各ノード = {ev, kind, meta, seq, parent: Node|null, children: Node[], participant: {kind, label, tier, layer}}
 *   participant.kind: actor | tier | component | db | broker | external
 * 送信元 (caller) は最も近い祖先の participant。http.out の直下に http.in があれば、その http.in の送信元は
 * http.out の送信元 (画面の部品) になり、http.out 自身は描かない (1 本の矢印にまとめる)。
 *
 * npm 依存なし。
 */
'use strict';

const DEFAULT_ACTOR = 'シナリオ実行者';

/** コードポイント比較 (localeCompare は環境依存)。 */
function cmpStr(a, b) { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; }

function sqlVerb(sql) {
  const m = String(sql || '').trimStart().match(/^([A-Za-z]+)/);
  return m ? m[1].toUpperCase() : 'QUERY';
}

const CTE_NAME_RE = /(?:\bwith\s+(?:recursive\s+)?|,\s*)["`]?([A-Za-z_][A-Za-z0-9_]*)["`]?\s*(?:\([^)]*\)\s*)?as\s+(?:(?:not\s+)?materialized\s+)?\(/gi;
const DML_TARGET_RE = /\b(?:insert\s+into|update|delete\s+from|merge\s+into)\s+(?:only\s+)?["`]?([A-Za-z_][A-Za-z0-9_."]*)/gi;

/**
 * WITH で始まる文の、表ごとの読み書き。WITH 以外は null (呼び出し側が先頭の動詞で分類する)。
 * WITH 句の中の INSERT / UPDATE / DELETE / MERGE の宛先は write、ほかは read。WITH 句の名前 (CTE) は表ではないので外す。
 * 先頭の動詞だけで読み取りと数えると、`WITH x AS (INSERT ...) INSERT ...` の書き込みが図と索引で Read になる (0.3.0 の実地確認)。
 * @returns {Array<{table:string, mode:'read'|'write'}>|null}
 */
function withTableModes(sql, tables) {
  if (sqlVerb(sql) !== 'WITH') return null;
  // 文字列とコメントの中の語 (例 'update rooms') を宛先や WITH 句の名前と読まないよう、先に除く
  const s = String(sql || '').replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, "''").replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const lower = (x) => String(x).replace(/"/g, '').toLowerCase();
  const ctes = new Set([...s.matchAll(CTE_NAME_RE)].map((m) => lower(m[1])));
  const written = new Set([...s.matchAll(DML_TARGET_RE)].map((m) => lower(m[1])));
  // 書き込みの宛先は WITH 句の名前と同じでも表として残す (宛先は必ず実表。同名の CTE があっても書き込みを落とさない)
  return (Array.isArray(tables) ? tables : []).filter((t) => !ctes.has(lower(t)) || written.has(lower(t)))
    .map((t) => ({ table: t, mode: written.has(lower(t)) ? 'write' : 'read' }));
}

/**
 * 2 行式 (開始の行 ev: b と完了の行 ev: e) を、1 行式の span にまとめる。ev の無い行はそのまま通す。
 *   - 完了の行の位置に、まとめた span を置く (1 行式は完了時に書くので、並びが同じになる)
 *   - meta は、開始の行の meta に完了の行の meta を重ねる
 *   - 完了の行が無い開始 (exit で終わった関数・異常終了・完了を書けないプロセスの根) は末尾に開始順で置く。
 *     meta.result が無ければ exit。seq_end は「自分と、自分の下で起きた span の、いちばん大きい番号 + 1」
 *     (下で起きたことが終わった時点で閉じたものとする。ファイルの最大の番号まで延ばすと、後から始まった兄弟と並行に見える)
 *   - 開始の無い完了の行、番号が重なる 2 つめの開始、b / e 以外の ev は捨てる
 * @param {Array<object>} lines
 * @returns {Array<object>}
 */
function mergeTraceEvents(lines) {
  const list = Array.isArray(lines) ? lines : [];
  if (!list.some((l) => l && typeof l === 'object' && l.ev != null)) return list;
  const open = new Map(); // seq → 開始の行
  const out = [];
  const toSpan = (b, e) => {
    const { ev: _b, meta: bm, ...head } = b;
    const { ev: _e, seq: _s, meta: em, ...tail } = e || {};
    return { ...head, ...tail, meta: { ...(bm || {}), ...(em || {}) } };
  };
  for (const l of list) {
    if (!l || typeof l !== 'object' || l.ev == null) { out.push(l); continue; }
    if (l.ev === 'b') { if (typeof l.seq === 'number' && !open.has(l.seq)) open.set(l.seq, l); continue; }
    if (l.ev !== 'e' || !open.has(l.seq)) continue;
    out.push(toSpan(open.get(l.seq), l));
    open.delete(l.seq);
  }
  if (!open.size) return out;
  const unclosed = [...open.values()].sort((a, b) => a.seq - b.seq).map((b) => {
    const s = toSpan(b, null);
    if (s.meta.result == null) s.meta.result = 'exit';
    return s;
  });
  const children = new Map(); // 親の seq → 子の span
  for (const s of [...out, ...unclosed]) {
    if (!s || typeof s !== 'object' || typeof s.seq !== 'number' || s.parent == null) continue;
    if (!children.has(s.parent)) children.set(s.parent, []);
    children.get(s.parent).push(s);
  }
  // 下で起きた span の、いちばん大きい番号 (閉じていない子は、先にその子を閉じる)
  const closing = new Set();
  const close = (s) => {
    if (typeof s.seq_end === 'number') return s.seq_end;
    if (closing.has(s)) return s.seq; // 親子が輪になった壊れた記録
    closing.add(s);
    let max = s.seq;
    for (const c of children.get(s.seq) || []) if (c !== s) max = Math.max(max, c.seq, close(c));
    s.seq_end = max + 1;
    return s.seq_end;
  };
  for (const s of unclosed) close(s);
  return [...out, ...unclosed];
}

/** JSONL テキスト → トレース行の配列 (空行・不正行は無視)。2 行式は 1 行式の span にまとめる (mergeTraceEvents)。 */
function parseTraceLines(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch { /* skip malformed line */ }
  }
  return mergeTraceEvents(out);
}

function hostOf(url) {
  try { return new URL(String(url)).host || String(url); } catch { return String(url || 'external'); }
}

/** ノードの participant (図の参加者) を決める。 */
function participantOf(ev) {
  const meta = (ev && ev.meta) || {};
  switch (ev && ev.kind) {
    case 'http.in': return { kind: 'tier', label: String(meta.tier || ev.name || 'tier'), tier: meta.tier || ev.name || null, layer: meta.layer || null };
    case 'call': return { kind: 'component', label: String(meta.component || ev.name || 'component'), tier: meta.tier || null, layer: meta.layer || null };
    case 'db.query': return { kind: 'db', label: 'DB', tier: null, layer: null };
    case 'publish': return { kind: 'broker', label: 'Broker', tier: null, layer: null };
    case 'http.out': return { kind: 'external', label: hostOf(meta.url), tier: null, layer: null };
    default: return { kind: 'component', label: String((ev && ev.name) || 'unknown'), tier: meta.tier || null, layer: meta.layer || null };
  }
}

/**
 * 行の配列 → 木。
 * @param {Array<object>} lines
 * @returns {{roots: Node[], nodes: Node[], legacy: boolean}}
 */
function buildTree(lines) {
  const list = (Array.isArray(lines) ? lines : []).filter((l) => l && l.kind);
  const legacy = !list.some((l) => typeof l.seq === 'number');
  const nodes = list.map((ev, i) => ({
    ev, kind: ev.kind, meta: ev.meta || {}, seq: legacy ? i + 1 : ev.seq, parentSeq: legacy ? null : (ev.parent == null ? null : ev.parent),
    parent: null, children: [], participant: participantOf(ev),
  }));
  nodes.sort((a, b) => a.seq - b.seq);
  const bySeq = new Map(nodes.map((n) => [n.seq, n]));
  const roots = [];
  if (legacy) {
    // 旧形式は http.in を応答完了時に書いていたので、直前に並ぶ行 (DB クエリ等) はその要求の中で起きたもの。
    // 直前の http.in 以降にたまった行を、次の http.in の子にする
    let buffer = [];
    for (const n of nodes) {
      if (n.kind === 'http.in') { for (const c of buffer) { c.parent = n; n.children.push(c); } buffer = []; roots.push(n); }
      else buffer.push(n);
    }
    for (const c of buffer) roots.push(c);
    return { roots, nodes, legacy };
  }
  for (const n of nodes) {
    const p = n.parentSeq != null ? bySeq.get(n.parentSeq) : null;
    if (p && p !== n) { n.parent = p; p.children.push(n); } else roots.push(n);
  }
  for (const n of nodes) n.children.sort((a, b) => a.seq - b.seq);
  return { roots, nodes, legacy };
}

/** http.out の直下 (最初の子) が http.in なら、その http.in を返す (1 本の矢印にまとめる対象)。 */
function pairedHttpIn(node) {
  if (!node || node.kind !== 'http.out') return null;
  const first = node.children.find((c) => c.kind === 'http.in');
  return first || null;
}

/** ノードの送信元 participant。最も近い祖先の participant (http.out は透過)。無ければ actor。 */
function callerOf(node, actorLabel) {
  let p = node.parent;
  while (p) {
    if (p.kind === 'http.out') { p = p.parent; continue; }
    // http.in の直下の db.query / publish は、meta.component (発行元の部品) があればそれを送信元にする
    // (usecase / repository を traced() で包んでいない結線でも、部品名だけは図に出す)
    if (p.kind === 'http.in' && (node.kind === 'db.query' || node.kind === 'publish') && node.meta.component) {
      return { kind: 'component', label: String(node.meta.component), tier: node.meta.tier || p.participant.tier || null, layer: node.meta.layer || null };
    }
    return p.participant;
  }
  if ((node.kind === 'db.query' || node.kind === 'publish') && node.meta.component) {
    return { kind: 'component', label: String(node.meta.component), tier: node.meta.tier || null, layer: node.meta.layer || null };
  }
  return { kind: 'actor', label: actorLabel || DEFAULT_ACTOR, tier: null, layer: null };
}

/** 文が失敗したか。tracer は例外・reject を meta.result = 'error' で残す。失敗した文は取り消され、何も読み書きしていない。 */
function queryFailed(meta) {
  return Boolean(meta && meta.result === 'error');
}

/**
 * その出来事が、UC 自身の操作の中で起きたか、シナリオが前準備で呼んだ他の UC の操作の中で起きたか。
 * 見るのは、いちばん外側の http.in (シナリオが呼んだ操作) の operationId。
 *   own  : operationId が UC 自身の操作 (contracts/uc-index.yaml のその UC の operations) にある
 *   setup: operationId があり、UC 自身の操作に無い (他の UC の操作。シナリオの前準備や後の確認で呼んだもの)
 * 操作を特定できないものは own にする:
 *   - http.in の外で起きた出来事 (API を入口にしない UC の処理。テストの前準備は計装していない DB を直接触るので、トレースに出ない)
 *   - operationId の無い http.in の下の出来事 (契約の slice から操作を引けなかった)
 *   - UC 自身の操作が分からないとき (ownOps が null。uc-index にその UC が無い)
 * @param {Node} node
 * @param {Set<string>|null} ownOps
 * @returns {'own'|'setup'}
 */
function operationScope(node, ownOps) {
  if (!ownOps) return 'own';
  let entry = null;
  for (let p = node; p; p = p.parent) if (p.kind === 'http.in') entry = p;
  const op = entry && entry.meta && entry.meta.operationId;
  if (!op) return 'own';
  return ownOps.has(String(op)) ? 'own' : 'setup';
}

/**
 * 兄弟の span (seq の昇順) を、並行に動いた組にまとめる。
 * 後の span の seq が、組のどれかの seq_end より小さければ、その span は前の span が終わる前に始まっている (同じ組)。
 * seq_end の無い行 (瞬間イベントや旧形式) は組を広げない。
 * @returns {Node[][]} 組の配列。要素が 1 つの組は並行でない
 */
function overlapGroups(siblings) {
  const groups = [];
  let cur = null;
  let end = null;
  for (const n of siblings) {
    if (cur && end != null && n.seq < end) cur.push(n);
    else { cur = [n]; groups.push(cur); end = null; }
    const e = n.ev && typeof n.ev.seq_end === 'number' ? n.ev.seq_end : null;
    if (e != null && (end == null || e > end)) end = e;
  }
  return groups;
}

/**
 * 並行の組 (overlapGroups の 1 組) を、枝に割り当てる。1 つの枝の中の span は順に起きている。
 * 開始順に見て、最後の span が終わった後 (seq_end ≦ 自分の seq) に始まる最初の枝に入れる。無ければ新しい枝を作る。
 * 組の中で互いに重ならない span (長い 1 本の間に順に起きた 2 本など) を、並行の別の枝にしないため。
 * seq_end の無い span は、始まった時点で終わったものとして扱う。
 * @returns {Node[][]} 枝の配列 (枝は最初の span の開始順)
 */
function assignLanes(group) {
  const lanes = [];
  for (const n of group) {
    const lane = lanes.find((l) => l.end <= n.seq);
    const end = n.ev && typeof n.ev.seq_end === 'number' ? n.ev.seq_end : n.seq;
    if (lane) { lane.nodes.push(n); lane.end = Math.max(lane.end, end); } else lanes.push({ nodes: [n], end });
  }
  return lanes.map((l) => l.nodes);
}

/** 並行の組の 1 本の名前 (par / and の後ろに書く)。 */
function branchLabel(node) {
  const m = node.meta || {};
  switch (node.kind) {
    case 'call': return String(m.fn || node.ev.name || 'call');
    case 'http.in': return `${m.method || ''} ${m.path || ''}`.trim() || 'http';
    case 'http.out': { const p = pairedHttpIn(node); return p ? branchLabel(p) : (`${m.method || ''} ${m.url || ''}`.trim() || 'http'); }
    case 'db.query': return sqlVerb(m.sql);
    case 'publish': return String(m.message || node.ev.name || 'publish');
    default: return String(node.ev.name || node.kind);
  }
}

/**
 * 木を深さ優先で「描画イベント」の列に平らにする (renderSequence が矢印に変換する)。
 *   {type: 'request'|'response'|'leaf', node, from, to, label}
 *   {type: 'par'|'and', node, label} / {type: 'end'}   並行に動いた兄弟の組 (mermaid の par ブロック)。
 *     par / and の 1 つが 1 本の枝。枝の中に、順に起きた呼び出しが 2 つ以上入ることがある (assignLanes)
 */
function flatten(tree, actorLabel) {
  const out = [];
  const visitAll = (siblings) => {
    for (const group of overlapGroups(siblings)) {
      if (group.length === 1) { visit(group[0]); continue; }
      // 枝ごとに描く。1 つの枝の中は順に起きた呼び出し。枝の名前は、その枝の最初の呼び出し
      assignLanes(group).forEach((lane, i) => { out.push({ type: i === 0 ? 'par' : 'and', node: lane[0], label: branchLabel(lane[0]) }); for (const n of lane) visit(n); });
      out.push({ type: 'end' });
    }
  };
  const visit = (node) => {
    const paired = pairedHttpIn(node);
    if (paired) {
      // http.out → http.in は 1 本にまとめる。http.in 側の送信元は http.out の送信元
      const from = callerOf(node, actorLabel);
      const to = paired.participant;
      out.push({ type: 'request', node: paired, from, to, label: `${paired.meta.method || ''} ${paired.meta.path || ''}`.trim() });
      visitAll(paired.children);
      out.push({ type: 'response', node: paired, from: to, to: from, label: statusLabel(paired) });
      // http.out の他の子 (通常は無い) も描く
      visitAll(node.children.filter((c) => c !== paired));
      return;
    }
    const from = callerOf(node, actorLabel);
    const to = node.participant;
    switch (node.kind) {
      case 'http.in': {
        out.push({ type: 'request', node, from, to, label: `${node.meta.method || ''} ${node.meta.path || ''}`.trim() });
        visitAll(node.children);
        out.push({ type: 'response', node, from: to, to: from, label: statusLabel(node) });
        return;
      }
      case 'call': {
        const label = String(node.meta.fn || node.ev.name || '');
        // 値で返した結果の種類 (業務の拒否など) があれば、子が無くても戻りの線を描く
        const returned = node.meta.result !== 'error' && node.meta.returned ? String(node.meta.returned) : null;
        if (node.children.length || returned) {
          out.push({ type: 'request', node, from, to, label, activate: true });
          visitAll(node.children);
          out.push({ type: 'response', node, from: to, to: from, label: node.meta.result === 'error' ? 'error' : (returned || 'ok'), activate: true });
        } else out.push({ type: 'leaf', node, from, to, label });
        return;
      }
      case 'db.query': {
        const perTable = withTableModes(node.meta.sql, node.meta.tables);
        const tables = perTable ? perTable.map((x) => x.table) : Array.isArray(node.meta.tables) ? node.meta.tables : [];
        const failed = queryFailed(node.meta);
        out.push({ type: 'leaf', node, from, to, label: `${sqlVerb(node.meta.sql)}${tables.length ? ' ' + tables.join(', ') : ''}${failed ? ' (失敗)' : ''}`, db: true, verb: sqlVerb(node.meta.sql), tables, failed });
        visitAll(node.children);
        return;
      }
      case 'publish': {
        const chan = node.meta.channel ? ` [${node.meta.channel}]` : '';
        out.push({ type: 'leaf', node, from, to, label: `${node.meta.message || node.ev.name || ''}${chan}`, async: true });
        visitAll(node.children);
        return;
      }
      case 'http.out': {
        out.push({ type: 'request', node, from, to, label: `${node.meta.method || ''} ${node.meta.url || ''}`.trim() });
        visitAll(node.children);
        out.push({ type: 'response', node, from: to, to: from, label: statusLabel(node) });
        return;
      }
      default: {
        out.push({ type: 'leaf', node, from, to, label: String(node.ev.name || node.kind) });
        visitAll(node.children);
      }
    }
  };
  visitAll(tree.roots);
  return out;
}

function statusLabel(node) {
  const s = node.meta.status;
  if (s != null && s !== '') return String(s);
  return node.meta.result === 'error' ? 'error' : 'ok';
}

/** 木に現れたティアとレイヤ (計装の範囲)。{tiers: {<tier>: Set(layers)}} を配列化して返す。 */
function observedPlacements(tree) {
  const tiers = new Map();
  for (const n of tree.nodes) {
    const t = n.participant.tier || n.meta.tier;
    if (!t) continue;
    if (!tiers.has(t)) tiers.set(t, new Set());
    const layer = n.participant.layer || n.meta.layer;
    if (layer) tiers.get(t).add(layer);
  }
  return [...tiers.keys()].sort(cmpStr).map((t) => ({ tier: t, layers: [...tiers.get(t)].sort(cmpStr) }));
}

module.exports = { buildTree, flatten, callerOf, participantOf, pairedHttpIn, observedPlacements, parseTraceLines, mergeTraceEvents, sqlVerb, withTableModes, queryFailed, operationScope, overlapGroups, assignLanes, cmpStr, DEFAULT_ACTOR };
