'use strict';
/**
 * tierPaths.js — ティアのフォルダを、実行設定 (.distillery/config.yaml の tiers[].dir) から引く (0.5.0)
 *
 * 0.4.0 までは各スクリプトが `apps/<tier>/` を正規表現に直書きしていた。ティアのフォルダは決定の記録が決めるので
 * (リポの直下の `facade/` でも、`services/api/` でもよい)、パスの判定はここを通す。
 * 設定が無い・読めないときは、`apps/<名前>/` をティアのフォルダとみなす (0.4.0 までと同じ)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('./yaml');

const norm = (d) => String(d || '').replace(/^\.\//, '').replace(/\/+$/, '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ティアのフォルダ (リポのルートからの相対パス)。ティア構成の ADR か設定の tiers[] の dir をそのまま使い、無ければ apps/<id> */
function tierDir(tier) {
  return norm(tier && tier.dir) || `apps/${tier.id}`;
}

/** 設定のティア ([{id, dir}])。設定が無い・読めない・ティアが無いなら null */
function loadTiers(root, configRel = '.distillery/config.yaml') {
  const p = path.resolve(root, configRel);
  if (!fs.existsSync(p)) return null;
  let cfg = null;
  try { cfg = parseYaml(fs.readFileSync(p, 'utf8')); } catch { return null; }
  return tiersOf(cfg);
}

/** 設定のオブジェクトからティア ([{id, dir}])。無ければ null */
function tiersOf(config) {
  const tiers = ((config && config.tiers) || []).filter((t) => t && t.id).map((t) => ({ id: String(t.id), dir: norm(t.dir) || `apps/${t.id}` }));
  return tiers.length ? tiers : null;
}

/** ティアのフォルダに当たる正規表現の断片 (先頭の ^ と末尾の / は付けない)。tiers が null なら `apps/[^/]+` */
function tierDirPattern(tiers) {
  if (!tiers || !tiers.length) return 'apps\\/[^/]+';
  // 長いフォルダを先に (services/api と services/api-admin のような前方一致を取り違えない)
  const dirs = [...new Set(tiers.map((t) => t.dir))].sort((a, b) => b.length - a.length);
  return `(?:${dirs.map((d) => escapeRe(d).replace(/\//g, '\\/')).join('|')})`;
}

/** `<ティアのフォルダ>/<rest>` に当たる正規表現。rest は正規表現の断片 (例: 'test\\/contract\\/') */
function tierPathRe(tiers, rest = '') {
  return new RegExp(`^${tierDirPattern(tiers)}\\/${rest}`);
}

/** パスが属するティアの id (どのティアのフォルダの下でもなければ null)。tiers が null なら `apps/<名前>/` の名前 */
function tierOfPath(p, tiers) {
  const s = norm(p);
  if (!tiers || !tiers.length) {
    const m = /^apps\/([^/]+)\//.exec(s);
    return m ? m[1] : null;
  }
  let best = null;
  for (const t of tiers) if ((s === t.dir || s.startsWith(`${t.dir}/`)) && (!best || t.dir.length > best.dir.length)) best = t;
  return best ? best.id : null;
}

/** ティアのフォルダからの相対パス (どのティアの下でもなければ null) */
function relToTier(p, tiers) {
  const s = norm(p);
  if (!tiers || !tiers.length) {
    const m = /^apps\/[^/]+\/(.*)$/.exec(s);
    return m ? m[1] : null;
  }
  const id = tierOfPath(s, tiers);
  if (!id) return null;
  const dir = tiers.find((t) => t.id === id).dir;
  return s === dir ? '' : s.slice(dir.length + 1);
}

/** ティアのフォルダの、リポ直下の名前 (commit や検査の対象にするパスの組み立てに使う)。tiers が null なら ['apps'] */
function tierTopDirs(tiers) {
  if (!tiers || !tiers.length) return ['apps'];
  return [...new Set(tiers.map((t) => t.dir.split('/')[0]))];
}

module.exports = { tierDir, loadTiers, tiersOf, tierDirPattern, tierPathRe, tierOfPath, relToTier, tierTopDirs };
