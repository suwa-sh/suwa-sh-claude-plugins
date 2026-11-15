'use strict';
/**
 * testing.js — テストの土台の方式 (シナリオの step の言語・ドライバ・テスト用の DB) の表と、既定の決め方 (0.5.0)
 *
 * 方式はテスト方針の ADR (scope に testing を含む) の front matter の `testing` で決める。
 *   testing:
 *     steps: javascript          # step 定義と support の言語
 *     drivers: [command]         # シナリオが対象を動かす口
 *     db: postgres-temp          # テスト用の DB の起こし方
 *     scenarios: {...}           # シナリオと step 定義の置き場 (欄と既定は lib/scenarios.js)
 * 書かなかった欄は、ティア構成の ADR から既定を決める (defaultTesting)。scenarios の既定は 0.4.0 までの固定の置き場。
 *
 * 種類は下の 3 つの表で持つ。種類を足すときは表に 1 行足し、ひな形 (d2-foundation/templates) を置く。
 * 使う側: d2-decide の validateAdr (欄の検査)、d2-foundation の genConfig (設定に出す) と genTestSupport (ひな形を作り分ける)。
 */
const { profileNameOf } = require('./profiles');
const { validateScenarios, scenariosForConfig } = require('./scenarios');

/** step 定義と support の言語。config は cucumber の設定ファイルの名前、ext は step 定義の拡張子 */
const STEP_LANGS = {
  typescript: { config: 'cucumber.js', ext: 'ts', note: 'ESM。tsx で読む' },
  javascript: { config: 'cucumber.cjs', ext: 'js', note: 'CommonJS。変換なしで読む' },
};

/**
 * ドライバ (シナリオが対象を動かす口)。
 *   kinds:      この種類のティアがあれば既定で使う
 *   capability: テスト方針の ADR の capabilities のこの欄が true なら既定で使う
 *   steps:      ひな形がある step の言語
 */
const DRIVERS = {
  http: { kinds: ['backend'], steps: ['typescript'], note: 'テスト用の composition root をプロセスの中で叩く' },
  command: { kinds: ['cli'], steps: ['typescript', 'javascript'], note: 'コマンドを起動して終了コードと出力を見る' },
  browser: { capability: 'browser', steps: ['typescript'], note: '@browser のシナリオをブラウザで動かす' },
};
/** どの種類のティアにも当たらないときのドライバ (0.4.0 までと同じ) */
const FALLBACK_DRIVER = 'http';

/**
 * テスト用の DB の起こし方。
 *   profiles: DB の移行ファイルを持つティアの言語の組がこれなら既定で使う
 *   fallback: どの profiles にも当たらないときの既定
 *   steps:    ひな形がある step の言語
 */
const DB_MODES = {
  pglite: { profiles: ['typescript'], steps: ['typescript'], note: 'プロセスの中の埋め込み PostgreSQL' },
  'postgres-temp': { fallback: true, steps: ['typescript', 'javascript'], note: 'initdb と pg_ctl で起こす一時インスタンス' },
  none: { steps: ['typescript', 'javascript'], note: 'DB を起こさない' },
};
/** DB の契約とみなす契約の種類 */
const DB_CONTRACT_TYPES = ['rdb-schema'];

const KEYS = ['steps', 'drivers', 'db', 'scenarios'];
const DEFAULT_STEPS = 'typescript';
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
/** ドライバを表の順に並べる (重複も落とす) */
const orderDrivers = (list) => Object.keys(DRIVERS).filter((d) => list.includes(d));

/** DB の移行ファイルを持つティア (datastore_owner → 最初の backend → 最初のティア。genConfig と同じ) */
function ownerTier(tiers, datastoreOwner) {
  return tiers.find((t) => t.id === datastoreOwner) || tiers.find((t) => t.kind === 'backend') || tiers[0] || null;
}

/**
 * 既定の方式。ctx = { tiers, datastore_owner, browser, contracts }
 *   tiers:     ティア構成の ADR か設定の tiers[] ({id, kind, lang, profile?})
 *   browser:   capabilities.browser
 *   contracts: 契約のカタログ ({type})。null は「まだ分からない」(基盤の F3 は契約より前に回る) で、DB の契約があるものとして決める
 */
function defaultTesting(ctx = {}, declared = {}) {
  const tiers = ctx.tiers || [];
  const steps = declared.steps
    || (!tiers.length || tiers.some((t) => profileNameOf(t) === 'typescript') ? DEFAULT_STEPS : 'javascript');
  const picked = Object.entries(DRIVERS)
    .filter(([, d]) => (d.kinds || []).some((k) => tiers.some((t) => (t.kind || 'backend') === k)) || (d.capability && Boolean(ctx[d.capability])))
    .map(([name]) => name);
  // ブラウザだけでは UC のシナリオを動かせないので、口が 1 つも決まらないときは既定の口を足す
  const drivers = picked.some((d) => !DRIVERS[d].capability) ? picked : orderDrivers([FALLBACK_DRIVER, ...picked]);
  return { steps, drivers, db: defaultDb(ctx, steps) };
}

function defaultDb(ctx, steps) {
  const tiers = ctx.tiers || [];
  if (Array.isArray(ctx.contracts) && !ctx.contracts.some((c) => DB_CONTRACT_TYPES.includes(c.type))) return 'none';
  const owner = ownerTier(tiers, ctx.datastore_owner);
  const profile = owner ? profileNameOf(owner) : DEFAULT_STEPS;
  const usable = ([, m]) => (m.steps || []).includes(steps);
  const byProfile = Object.entries(DB_MODES).filter(usable).find(([, m]) => (m.profiles || []).includes(profile));
  if (byProfile) return byProfile[0];
  const fallback = Object.entries(DB_MODES).filter(usable).find(([, m]) => m.fallback);
  return fallback ? fallback[0] : 'none';
}

/**
 * ADR に書いた欄 (declared。無ければ null) に既定を補った方式 {steps, drivers, db}。
 * シナリオの置き場 (scenarios) は、既定と違う欄があるときだけ、その欄を付ける (読む側は lib/scenarios.js の scenariosOf で既定を補う)
 */
function resolveTesting(declared, ctx = {}) {
  const d = declared && typeof declared === 'object' ? declared : {};
  const def = defaultTesting(ctx, d);
  const steps = d.steps || def.steps;
  const scenarios = scenariosForConfig(d.scenarios, (STEP_LANGS[steps] || {}).ext);
  return {
    steps,
    drivers: Array.isArray(d.drivers) ? orderDrivers(d.drivers) : def.drivers,
    db: d.db || def.db,
    ...(scenarios ? { scenarios } : {}),
  };
}

/**
 * 欄の検査。誤りの文の配列を返す (空なら通る)。
 * declared が無くても、既定で決まった組み合わせにひな形が無ければ誤りにする (黙って別の方式に落とさない)。
 */
function validateTesting(declared, ctx = {}) {
  const errors = [];
  if (declared !== undefined && declared !== null) {
    if (typeof declared !== 'object' || Array.isArray(declared)) return ['testing は {steps, drivers, db, scenarios} の形にする'];
    for (const k of Object.keys(declared)) if (!KEYS.includes(k)) errors.push(`testing に知らない欄: ${k} (使える欄: ${KEYS.join(' / ')})`);
    if (declared.steps !== undefined && !STEP_LANGS[declared.steps]) errors.push(`testing.steps に知らない値: ${JSON.stringify(declared.steps)} (${Object.keys(STEP_LANGS).join(' / ')})`);
    if (declared.drivers !== undefined) {
      if (!Array.isArray(declared.drivers) || !declared.drivers.length) errors.push(`testing.drivers は 1 つ以上の配列にする (${Object.keys(DRIVERS).join(' / ')})`);
      else for (const d of declared.drivers) if (!DRIVERS[d]) errors.push(`testing.drivers に知らない値: ${JSON.stringify(d)} (${Object.keys(DRIVERS).join(' / ')})`);
    }
    if (declared.db !== undefined && !DB_MODES[declared.db]) errors.push(`testing.db に知らない値: ${JSON.stringify(declared.db)} (${Object.keys(DB_MODES).join(' / ')})`);
    errors.push(...validateScenarios(declared.scenarios));
    if (errors.length) return errors;
  }
  const t = resolveTesting(declared, ctx);
  const how = declared ? '' : ' (テスト方針の ADR に testing が無く、ティアの構成から決めた既定)';
  for (const d of t.drivers) {
    if (!DRIVERS[d].steps.includes(t.steps)) errors.push(`testing: ${d} ドライバのひな形は steps: ${DRIVERS[d].steps.join(' / ')} にだけある (いまは steps: ${t.steps})${how}。テスト方針の ADR の testing で steps か drivers を決める`);
  }
  if (!DB_MODES[t.db].steps.includes(t.steps)) errors.push(`testing: db: ${t.db} のひな形は steps: ${DB_MODES[t.db].steps.join(' / ')} にだけある (いまは steps: ${t.steps})${how}`);
  // ブラウザのドライバと capabilities.browser は同じ決定の 2 つの書き方なので、食い違いを誤りにする
  if (declared && Array.isArray(declared.drivers) && ctx.browser !== undefined) {
    const has = declared.drivers.includes('browser');
    if (has && !ctx.browser) errors.push('testing.drivers に browser があるが、capabilities.browser が false');
    if (!has && ctx.browser) errors.push('capabilities.browser が true なのに、testing.drivers に browser が無い');
  }
  return errors;
}

/** 0.4.0 までの固定の方式 (TypeScript・HTTP・pglite) と同じ形か。同じなら設定に testing を書かない */
function isLegacyShape(t) {
  return t.steps === 'typescript' && t.drivers.includes('http') && t.drivers.every((d) => d === 'http' || d === 'browser') && (t.db === 'pglite' || t.db === 'none');
}

/** 設定に書く testing (書かないなら null)。既定どおりで 0.4.0 までと同じ形で、シナリオの置き場も既定なら書かない (TypeScript のプロジェクトの設定を変えない) */
function testingForConfig(declared, ctx = {}) {
  const t = resolveTesting(declared, ctx);
  const def = defaultTesting(ctx);
  const isDefault = t.steps === def.steps && sameList(t.drivers, def.drivers) && t.db === def.db;
  return isDefault && isLegacyShape(t) && !t.scenarios ? null : t;
}

/** 設定 (.distillery/config.yaml を読んだもの) の方式。testing が無ければ、設定のティアと契約から既定を決める */
function testingOf(config) {
  const c = config || {};
  const ctx = { tiers: c.tiers || [], datastore_owner: c.datastore_owner, browser: Boolean(c.capabilities && c.capabilities.browser), contracts: Array.isArray(c.contracts) ? c.contracts : null };
  return resolveTesting(c.testing, ctx);
}

module.exports = { STEP_LANGS, DRIVERS, DB_MODES, DB_CONTRACT_TYPES, FALLBACK_DRIVER, ownerTier, defaultTesting, resolveTesting, validateTesting, isLegacyShape, testingForConfig, testingOf };
