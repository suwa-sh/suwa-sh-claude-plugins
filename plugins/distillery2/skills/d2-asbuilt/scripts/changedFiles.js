/**
 * changedFiles.js — 機能の変更ファイルを引き、ティアごとに分ける純関数群
 *
 *   - changedFilesFromGit: `git diff --name-only <base>..HEAD` (日本語のパスをそのまま返す)
 *   - groupChangedFiles  : 変更ファイルを、ティアのフォルダ (実行設定の tiers[].dir) ごとに分ける
 *   - cmpStr / sortUnique: コードポイント順の比較と、重複を除いた昇順 (決定論のため localeCompare は使わない)
 *
 * すべて入力が同じなら出力が同じ (ソート済み)。npm 依存なし。
 */
'use strict';

/** コードポイント順の比較 */
function cmpStr(a, b) { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; }

function sortUnique(arr) {
  return [...new Set((arr || []).filter((x) => x != null && x !== ''))].sort((a, b) => cmpStr(a, b));
}

/**
 * 変更ファイルを、ティアのフォルダごとに分ける。
 * @param {string[]} files
 * @param {Array<{id:string, dir:string}>} tiers
 */
function groupChangedFiles(files, tiers) {
  const byTier = {};
  const other = [];
  const tierList = (Array.isArray(tiers) ? tiers : []).map((t) => ({ id: t.id, dir: (t.dir || '').replace(/\/+$/, '') }));
  for (const f of Array.isArray(files) ? files : []) {
    const norm = String(f).replace(/^\.\//, '');
    let matched = null;
    for (const t of tierList) {
      if (!t.dir) continue;
      if (norm === t.dir || norm.startsWith(t.dir + '/')) { matched = t.id; break; }
    }
    if (matched) {
      (byTier[matched] = byTier[matched] || []).push(norm);
    } else {
      other.push(norm);
    }
  }
  for (const k of Object.keys(byTier)) byTier[k] = sortUnique(byTier[k]);
  return { byTier, other: sortUnique(other), all: sortUnique(files || []) };
}

/** git diff --name-only <base>..HEAD。base が無ければ null。 */
function changedFilesFromGit(cwd, baseHead) {
  if (!baseHead) return null;
  const { execFileSync } = require('node:child_process');
  try {
    // -z で NUL 区切りにする (既定の core.quotePath だと日本語のパスが引用符と八進数の文字列になり、実在しないパスが載る)
    const out = execFileSync('git', ['diff', '--name-only', '-z', `${baseHead}..HEAD`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

module.exports = { cmpStr, sortUnique, groupChangedFiles, changedFilesFromGit };
