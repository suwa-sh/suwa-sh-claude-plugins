'use strict';
/**
 * contractPaths.js — 契約テストと移行ファイルの置き場を、実行設定 (.distillery/config.yaml) から引く (0.5.0)
 *
 * 契約テストと移行ファイルは担当が書くファイルで、置き場は決定の記録が決める:
 *   契約テスト   tiers[].contract_tests (ティアのフォルダからの glob。機械チェックの ADR の checks.tiers.<id>.contract の files)
 *   移行ファイル test_db.migrations     (リポのルートからの glob。機械チェックの ADR の checks.test_db.migrations)
 * 設定に無い種類は「そのファイルは無い」として扱う (`test/contract/`・`migrations/` のような既定の置き場で補わない)。
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('./yaml');
const { tiersOf, tierOfPath, relToTier } = require('./tierPaths');
const { globToRe } = require('./scenarios');

const norm = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');

/**
 * 設定のオブジェクトから、置き場の判定を作る。設定が無ければ、どのパスも契約テストでも移行ファイルでもない。
 * @returns {{tiers: object[]|null, contractTestTier: (p: string) => string|null, isContractTest: (p: string) => boolean, isMigration: (p: string) => boolean}}
 */
function contractPathsOf(config) {
  const tiers = tiersOf(config || {});
  const testRes = new Map();
  for (const t of ((config && config.tiers) || []).filter((x) => x && x.id)) {
    const globs = Array.isArray(t.contract_tests) ? t.contract_tests.map(norm).filter(Boolean) : [];
    if (globs.length) testRes.set(String(t.id), globs.map(globToRe));
  }
  const db = config && config.test_db && typeof config.test_db === 'object' ? config.test_db : null;
  const migrationRes = (db && Array.isArray(db.migrations) ? db.migrations : []).map(norm).filter(Boolean).map(globToRe);
  /** 契約テストなら、そのティアの id。違えば null */
  const contractTestTier = (p) => {
    const s = norm(p);
    if (!tiers || !testRes.size) return null;
    const id = tierOfPath(s, tiers);
    const res = id ? testRes.get(id) : null;
    if (!res) return null;
    const rel = relToTier(s, tiers);
    return res.some((re) => re.test(rel)) ? id : null;
  };
  return {
    tiers,
    contractTestTier,
    isContractTest: (p) => contractTestTier(p) !== null,
    isMigration: (p) => { const s = norm(p); return migrationRes.some((re) => re.test(s)); },
  };
}

/** 実行設定を読んで判定を作る。設定が無い・読めないなら、どのパスも当たらない判定 */
function loadContractPaths(root, configRel = '.distillery/config.yaml') {
  const p = path.resolve(root, configRel);
  let config = null;
  if (fs.existsSync(p)) { try { config = parseYaml(fs.readFileSync(p, 'utf8')); } catch { config = null; } }
  return contractPathsOf(config);
}

module.exports = { contractPathsOf, loadContractPaths };
