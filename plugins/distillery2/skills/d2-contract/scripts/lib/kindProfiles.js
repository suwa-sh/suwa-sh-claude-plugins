'use strict';

/**
 * kindProfiles.js — 契約の種類 (lib/contractKinds.js) の「言語ごとの組で分かれる所」を引く。
 *
 * 契約テストは提供するティアの組、契約からのコードは使うティア (提供するティアを含む) の組で決まる。
 * 組は実行設定 (.distillery/config.yaml) の tiers[].profile、無ければ tiers[].lang (d2-common/scripts/lib/profiles.js)。
 * 種類が `tests['*']` を持つときは、提供するティアの言語を問わない契約テスト (例: コマンドを子プロセスで起動して照合する)。
 */

const { profileNameOf } = require('../../../d2-common/scripts/lib/profiles');

/** ティアの組の名前。設定に無いティアは undefined、同梱に無い言語 (組なし) は null */
function profileNameOfTier(config, tierId) {
  const tier = ((config && config.tiers) || []).find(t => t && t.id === tierId);
  return tier ? profileNameOf(tier) : undefined;
}

/** 提供するティアの組に合う契約テストの作り方 (無ければ null) */
function testsFor(kind, config, tierId) {
  const tests = kind.tests || {};
  const name = profileNameOfTier(config, tierId);
  return (name && tests[name]) || tests['*'] || null;
}

/**
 * 作り方が無くて作らなかったものの記録 (生成のスクリプトの結果の unsupported に出す)。
 * message は、何が足りないか (どの契約の、契約テストかコードか、どの組の版が無いか、ある版はどれか) を 1 文で言う。
 * 契約テストが無いティアは、ゲートが「契約テストが 0 件」で落ちる。そのときに原因を追えるようにする
 */
function unsupportedEntry(kind, contract, what, profile) {
  const impls = Object.keys((what === 'tests' ? kind.tests : kind.codegen) || {}).map(n => (n === '*' ? 'どの組でも' : n));
  const label = what === 'tests' ? '契約テスト' : '契約からのコード';
  const who = profile ? `言語の組 ${profile} ` : '同梱の組が無い言語';
  const next = what === 'tests'
    ? 'このティアの契約テストは生成されないので、契約テストのゲートは 0 件で落ちる。提供するティアの組を変えるか、種類の表 (d2-contract/scripts/lib/kinds/) にこの組の作り方を足す'
    : '使う側は契約のまとめ (contracts/generated/) と切り出しを直接読む。種類の表 (d2-contract/scripts/lib/kinds/) にこの組の作り方を足すと生成される';
  return {
    contract: contract.id, type: kind.type, what, profile,
    message: `契約 ${contract.id} (${kind.type}) の${label}は、${who}の版が無い (ある版: ${impls.join(' / ') || 'なし'})。${next}`,
  };
}

/**
 * ティアの並びから、契約からのコードの作り方を組ごとに 1 つずつ返す ([{ profile, impl }])。
 * 設定に無いティアは数えない。作り方を持たない組は unsupported に { contract, type, what: 'codegen', profile } を足す
 */
function codegensFor(kind, config, tierIds, contract, unsupported = []) {
  const names = [];
  for (const id of tierIds) {
    const name = profileNameOfTier(config, id);
    if (name === undefined) continue;
    if (!names.includes(name)) names.push(name);
  }
  const out = [];
  for (const name of names) {
    const impl = name && kind.codegen ? kind.codegen[name] : null;
    if (impl) out.push({ profile: name, impl });
    else unsupported.push(unsupportedEntry(kind, contract, 'codegen', name));
  }
  return out;
}

module.exports = { profileNameOfTier, testsFor, codegensFor, unsupportedEntry };
