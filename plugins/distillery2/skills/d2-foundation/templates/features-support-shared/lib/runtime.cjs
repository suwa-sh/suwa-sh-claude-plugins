'use strict';
/**
 * runtime.cjs — シナリオの support が共通で使う部品 (d2-foundation テンプレート)
 *
 * step の言語 (TypeScript / JavaScript) のどちらからも読めるように CommonJS で書く。外部の依存は無い。
 * - readConfig: `.distillery/config.yaml` のティア (id・フォルダ・言語) と、DB の移行ファイルを持つティアを読む
 * - ucSlug / sanitizeScenarioId / traceFileFor: シナリオの名前と、実行の記録 (トレース) の置き場
 * - traceEnv: 起動するコマンドに渡す記録用の環境変数 (外付けの計装が読む)
 */
const crypto = require('node:crypto');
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

/** トレースのファイル名に使える形にする (TypeScript の計装 tracer.ts の sanitizeScenarioId と同じ決まり) */
function sanitizeScenarioId(scenarioId) {
  const ascii = scenarioId
    .replace(/[^A-Za-z0-9._#-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  const hash = crypto.createHash('sha256').update(scenarioId, 'utf8').digest('hex').slice(0, 8);
  return `${ascii || 'scenario'}-${hash}`;
}

/** この実行で初めて書くトレースのファイル。前回の実行分に追記すると図に経路が二重に載るため、初回だけ作り直す */
const resetTraceFiles = new Set();

/**
 * シナリオの実行の記録の置き場 (絶対パス): `${D2_TRACE_DIR}/<sanitizeScenarioId(scenario)>.jsonl`。
 * D2_TRACE_DIR が未設定なら `.distillery/runs/<slug>/traces/` にする。フォルダは作っておく (外付けの計装は追記するだけ)。
 */
function traceFileFor(scenarioId, slug) {
  if (!process.env.D2_TRACE_DIR)
    process.env.D2_TRACE_DIR = path.join('.distillery', 'runs', slug, 'traces');
  const dir = path.resolve(process.env.D2_TRACE_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sanitizeScenarioId(scenarioId)}.jsonl`);
  if (!resetTraceFiles.has(file)) {
    fs.rmSync(file, { force: true });
    resetTraceFiles.add(file);
  }
  return file;
}

/**
 * 外付けの計装の定義。d2-foundation の genTestSupport.js が `packages/test-support/profiles/trace.json` に書く:
 *   { "<言語の組>": { "aliases": [...], "dir": "packages/test-support/profiles/<組>", "env": { "<変数>": "{profile_dir}/..." } } }
 * 無ければ空 (計装の環境変数を付けない)。
 */
function loadTraceProfiles(repoRoot = process.cwd()) {
  const file = path.join(repoRoot, 'packages', 'test-support', 'profiles', 'trace.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/** ティアの言語の組の、外付けの計装の定義 (無ければ null) */
function traceProfileOf(tier, profiles) {
  const want = String(tier.profile || tier.lang || '').toLowerCase();
  if (profiles[want]) return profiles[want];
  return Object.values(profiles).find((p) => (p.aliases || []).includes(want)) || null;
}

/**
 * 起動するコマンドに渡す記録用の環境変数。パスはすべて絶対パス (コマンドの作業フォルダは sandbox なので)。
 *   D2_TRACE_FILE     記録の出力先 (scenario.traceFile)
 *   D2_TRACE_SCENARIO `<uc_slug>#<シナリオ名>`
 *   D2_TRACE_TIERS    `<ティア id>=<ティアのフォルダ>` をカンマ区切り (計装がソースの位置からティアを引く)
 *   計装のファイル     起動するティアの言語の組が外付けの計装を持つときだけ (例: BASH_ENV)
 * scenario が無い (シナリオの外) ときは何も付けない。
 */
function traceEnv({ repoRoot = process.cwd(), tiers, profiles, scenario, tier }) {
  if (!scenario) return {};
  const env = {
    D2_TRACE_FILE: scenario.traceFile,
    D2_TRACE_SCENARIO: scenario.id,
    D2_TRACE_TIERS: tiers.map((t) => `${t.id}=${path.resolve(repoRoot, t.dir)}`).join(','),
  };
  const profile = tier ? traceProfileOf(tier, profiles) : null;
  if (profile) {
    const dir = path.resolve(repoRoot, profile.dir);
    for (const [k, v] of Object.entries(profile.env || {}))
      env[k] = String(v).replace(/\{profile_dir\}/g, dir);
  }
  return env;
}

module.exports = {
  readConfig,
  tierDir,
  tierOfPath,
  migrationsDir,
  ucSlug,
  sanitizeScenarioId,
  traceFileFor,
  loadTraceProfiles,
  traceProfileOf,
  traceEnv,
};
