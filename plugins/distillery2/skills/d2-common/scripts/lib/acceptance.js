/**
 * acceptance.js — 「UC の受入基準の集合」を決める共通の規則
 *
 * use-cases.yaml の UC は、受入基準を 2 通りの単位で持てる。
 *   - 仕様単位 (既定): `acceptance_ids` の欄が無い UC。`spec_ids` の仕様が持つ受入基準のすべて
 *   - 受入基準単位: `acceptance_ids` の欄 (配列) がある UC。その ID の受入基準だけ
 *     (旧版から取り込んだプロジェクトなど、1 つの仕様の受入基準が複数の UC に分かれているとき。同じ ID が複数の UC に付いてよい)
 *     `acceptance_ids: []` と `no_acceptance_reason` (理由) の両方がある UC は、受入基準が 0 件の UC (受入基準を持たない機能。実装に進める)
 *
 * 受入基準の ID は `<SPEC-ID>-<連番>`。連番は requirements.yaml の `acceptance_criteria[]` の並びの 1 始まりの番号
 * (シナリオのタグ `@acceptance:<SPEC-ID>-<連番>` と同じ)。
 *
 * シナリオの網羅 (checkScenario.js)・完了済み UC の指紋 (runState.js の acceptanceSha256)・UC 一覧の検査 (validateUseCases.js) が
 * 同じ集合を見るように、集合の決め方はここだけに置く。
 */
'use strict';

/** requirements.yaml → { 'SPEC-001-01': ['受入基準の文面', ...] } */
function acceptanceIndex(reqDoc) {
  const idx = {};
  for (const r of (reqDoc && reqDoc.requirements) || []) for (const s of r.specifications || []) idx[s.id] = s.acceptance_criteria || [];
  return idx;
}

/** 受入基準の ID `SPEC-001-01-4` → `{spec: 'SPEC-001-01', n: 4, id: 'SPEC-001-01-4'}`。形が違えば null (id は連番の先頭の 0 を落とした形) */
function parseAcceptanceId(id) {
  const m = typeof id === 'string' ? id.match(/^([A-Za-z0-9_-]+?)-(\d+)$/) : null;
  if (!m) return null;
  const n = Number(m[2]);
  return { spec: m[1], n, id: `${m[1]}-${n}` };
}

/** UC が受入基準の単位で割り当てられているか (`acceptance_ids` の欄が配列である) */
function hasAcceptanceIds(uc) { return Boolean(uc) && Array.isArray(uc.acceptance_ids); }

/** 受入基準が 0 件の UC として認める形か (`acceptance_ids: []` と、空でない `no_acceptance_reason` の両方がある) */
function hasNoAcceptance(uc) {
  return hasAcceptanceIds(uc) && uc.acceptance_ids.length === 0 && typeof uc.no_acceptance_reason === 'string' && uc.no_acceptance_reason.trim() !== '';
}

// 同じ slug の行が複数あれば、どの行もその機能の確定情報に使わない。
function uniqueUseCasesBySlug(doc) {
  const bySlug = new Map();
  for (const uc of doc.use_cases || doc.ucs || []) {
    if (!uc?.slug) continue;
    bySlug.set(uc.slug, bySlug.has(uc.slug) ? null : uc);
  }
  return bySlug;
}

/**
 * UC の受入基準の集合。
 * @param {object} uc use-cases.yaml の UC の行
 * @param {Record<string, string[]>} idx acceptanceIndex() の戻り値
 * @returns {{by: 'spec'|'acceptance', items: {id: string, spec: string, n: number|null, text: string|null}[]}}
 *   by: 仕様単位か受入基準単位か。
 *   items: 並びは、仕様単位なら spec_ids の順 → 連番の順、受入基準単位なら acceptance_ids の順 (重複は 1 つにする)。
 *   requirements.yaml に無いものは text が null (仕様ごと無い仕様単位の行は n も null、形が読めない ID は spec が '' で n が null)。
 */
function ucAcceptance(uc, idx) {
  const items = [];
  if (hasAcceptanceIds(uc)) {
    const seen = new Set();
    for (const raw of uc.acceptance_ids) {
      const a = parseAcceptanceId(String(raw));
      if (!a) { items.push({ id: String(raw), spec: '', n: null, text: null }); continue; }
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      const list = idx[a.spec];
      const exists = Array.isArray(list) && a.n >= 1 && a.n <= list.length;
      items.push({ id: a.id, spec: a.spec, n: a.n, text: exists ? String(list[a.n - 1]) : null });
    }
    return { by: 'acceptance', items };
  }
  for (const spec of (uc && Array.isArray(uc.spec_ids) ? uc.spec_ids : [])) {
    const list = idx[spec];
    if (!list) { items.push({ id: String(spec), spec: String(spec), n: null, text: null }); continue; }
    list.forEach((text, i) => items.push({ id: `${spec}-${i + 1}`, spec: String(spec), n: i + 1, text: String(text) }));
  }
  return { by: 'spec', items };
}

module.exports = { acceptanceIndex, parseAcceptanceId, hasAcceptanceIds, hasNoAcceptance, uniqueUseCasesBySlug, ucAcceptance };
