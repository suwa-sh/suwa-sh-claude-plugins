'use strict';
/**
 * runtime.cjs — シナリオの support が共通で使う部品 (d2-foundation テンプレート)
 *
 * step の言語 (TypeScript / JavaScript) のどちらからも読めるように CommonJS で書く。外部の依存は無い。
 * - readConfig: `.distillery/config.yaml` のティア (id・フォルダ・言語) と、DB の移行ファイルを持つティアを読む
 * - ucSlug: シナリオが属する機能の slug
 */
const fs = require('node:fs');
const path = require('node:path');

const unquote = (v) => v.trim().replace(/^(["'])(.*)\1$/, '$2');
const nullable = (v) => (v === '' || v === 'null' || v === '~' ? null : v);

/**
 * 実行設定のティアと datastore_owner を読む。設定は d2-foundation の genConfig.js が書いた形
 * (`tiers:` の下に `- id:` と同じ字下げの `dir:` / `lang:` / `profile:`) を前提にする。
 * dir が無いティアのフォルダは `apps/<id>`。
 */
function readConfig(repoRoot = process.cwd()) {
  const out = { tiers: [], datastoreOwner: null };
  const file = path.join(repoRoot, '.distillery', 'config.yaml');
  if (!fs.existsSync(file)) return out;
  let inTiers = false;
  let current = null;
  let keyIndent = -1;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (top) {
      inTiers = top[1] === 'tiers';
      if (top[1] === 'datastore_owner') out.datastoreOwner = nullable(unquote(top[2]));
      continue;
    }
    if (!inTiers) continue;
    const item = /^(\s*-\s+)id:\s*(.+)$/.exec(line);
    if (item) {
      keyIndent = item[1].length;
      current = { id: unquote(item[2]), dir: '', lang: '', profile: '' };
      out.tiers.push(current);
      continue;
    }
    const kv = /^(\s+)(dir|lang|profile):\s*(.+)$/.exec(line);
    if (kv && current && kv[1].length === keyIndent) current[kv[2]] = unquote(kv[3]);
  }
  for (const t of out.tiers)
    t.dir = (t.dir || `apps/${t.id}`).replace(/^\.\//, '').replace(/\/+$/, '');
  return out;
}

/** ティアのフォルダ (絶対パス)。設定に無いティアは誤り */
function tierDir(tierId, { repoRoot = process.cwd(), tiers = readConfig(repoRoot).tiers } = {}) {
  const tier = tiers.find((t) => t.id === tierId);
  if (!tier)
    throw new Error(
      `ティア ${tierId} が .distillery/config.yaml に無い (ある: ${tiers.map((t) => t.id).join(', ') || 'なし'})`,
    );
  return path.resolve(repoRoot, tier.dir);
}

/** パスが属するティア (どのティアのフォルダの下でもなければ null)。入れ子のフォルダは長いほうを採る */
function tierOfPath(p, { repoRoot = process.cwd(), tiers = readConfig(repoRoot).tiers } = {}) {
  const abs = path.resolve(repoRoot, p);
  let best = null;
  for (const t of tiers) {
    const dir = path.resolve(repoRoot, t.dir);
    if (
      (abs === dir || abs.startsWith(dir + path.sep)) &&
      (!best || t.dir.length > best.dir.length)
    )
      best = t;
  }
  return best;
}

/** DB の移行ファイルの置き場: `<datastore_owner のティアのフォルダ>/migrations`。D2_DATASTORE_OWNER で上書きできる */
function migrationsDir(repoRoot = process.cwd()) {
  const config = readConfig(repoRoot);
  const owner = process.env.D2_DATASTORE_OWNER || config.datastoreOwner;
  if (!owner) return null;
  const tier = config.tiers.find((t) => t.id === owner);
  return path.resolve(repoRoot, tier ? tier.dir : path.join('apps', owner), 'migrations');
}

/** 機能の slug: feature のタグ @uc:<slug>。無ければ feature のファイル名 */
function ucSlug(pickle) {
  const tag = pickle.tags.map((t) => t.name).find((n) => n.startsWith('@uc:'));
  if (tag) return tag.slice('@uc:'.length);
  const uri = pickle.uri || 'unknown.feature';
  return (uri.split('/').pop() || uri).replace(/\.feature$/, '');
}

module.exports = {
  readConfig,
  tierDir,
  tierOfPath,
  migrationsDir,
  ucSlug,
};
