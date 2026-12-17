'use strict';

/**
 * contractKinds.js — 契約の種類の表 (0.5.0)。
 *
 * 契約の種類ごとの扱い (正本の読み方・まとめ・機能ごとの切り出し・機能との対応表のキー・関与ティア) を
 * 1 件ずつ持つ。各スクリプト (compileContracts / compileRdbSchema / validateUcIndex) と、
 * d2-common の runState.js (関与ティア)・runGates.js (契約の要素と契約テストの照合) は、この表を回す。
 * 契約テスト・移行ファイル・契約からのコードの作り方は持たない (担当が書く。0.5.0)。
 * 種類を足すときは、kinds/<名前>.js を書いて KINDS に 1 件足す (スクリプトに種類の名前を書き足さない)。
 *
 * 1 件の形 (書き方の説明は references/contract-registry.md):
 *   type            カタログ (contracts.json) の type
 *   ucIndexKey      機能と契約の対応表 (uc-index.yaml) のキー (operations / messages / tables / commands)
 *   elementLabel    要素の呼び名 (誤りの文に出す)
 *   source          正本の入口の既定の置き場 (contracts/ からの相対パス。文書と骨格の手順が使う)
 *   compiledBy      まとめを作るスクリプト ('compileContracts' | 'compileRdbSchema')
 *   bundleFile      まとめのファイル名 (contracts/generated/ の下)
 *   load(contractsDir, contract)        compiledBy が compileContracts の種類: 正本を読み、検査して、まとめを返す
 *   compile(contractsDir)               compiledBy が compileRdbSchema の種類: { files: Map<generated/ からの相対パス, 本文> } を返す
 *   readBundle(contractsDir)            生成済みのまとめを読む (無ければ null)
 *   missingBundle                       まとめが無いときの誤りの文
 *   elementIds(bundle)                  要素の ID の一覧
 *   missingElement(id)                  対応表の ID がまとめに無いときの誤りの文
 *   definition(bundle, id)              要素の定義 (--keep-from が変更を比べる。持たない種類は切り出しの比較だけ)
 *   checkUse(bundle, id)                機能が使う要素の検査 (例の必須など)。誤りの文の配列
 *   slice.file                          切り出しのファイル名 (contract-slice.json か、種類が自分で書くファイル)
 *   slice.build(bundle, ids)            contract-slice.json に入れる値 (キーは type)。slice.always が false の種類は、カタログに契約があるときだけキーを出す
 *   slice.fixtures(bundle, ids)         切り出しの fixtures に足すテスト用データ (名前 → 説明)
 *   tiers(contract, ids, { contractsDir })   機能が使う要素から、提供するティアと使うティアを返す (関与ティアの元)
 *   elementTier(bundle, id)             要素ごとに提供するティアが決まる種類だけが持つ (cli-command のコマンドの tier)。無い種類は、カタログの provider
 *   providerTiers(contract, { contractsDir })  契約の要素を提供するティアの一覧 (実行設定の provides と、契約テストのコマンドを出すティアの元。genConfig.js)
 *   testPerElement                      担当が契約テストを要素ごとに 1 ファイル書く種類は true (変わったファイルを機能ごとに分ける classifyContractChanges.js が使う)
 */

const openapi = require('./kinds/openapi');
const asyncapi = require('./kinds/asyncapi');
const rdbSchema = require('./kinds/rdbSchema');
const cliCommand = require('./kinds/cliCommand');

const KINDS = [openapi, asyncapi, rdbSchema, cliCommand];

const TYPES = KINDS.map(k => k.type);
/** DB の契約とみなす契約の種類 (テスト用の DB が要るかの判定に使う) */
const DB_CONTRACT_TYPES = ['rdb-schema'];
const UC_INDEX_KEYS = KINDS.map(k => k.ucIndexKey);
const kindOf = type => KINDS.find(k => k.type === type) || null;
/** 契約の要素を提供するティアの一覧。表に無い種類はカタログの provider */
function providerTiers(contract, { contractsDir } = {}) {
  const kind = kindOf(contract && contract.type);
  if (kind && kind.providerTiers && contractsDir) return kind.providerTiers(contract, { contractsDir });
  return [contract && contract.provider].filter(Boolean);
}
const kindsCompiledBy = script => KINDS.filter(k => k.compiledBy === script);
/** 実行設定のカタログに載る契約の提供側。ADR だけにある予定の契約は含めない */
function catalogProviderIds(config, contractsDir) {
  return new Set((config.contracts || []).flatMap(contract => providerTiers(contract, { contractsDir })));
}
/** 切り出しのファイル名 (重なりを除く)。--keep-from が機能ごとに比べる */
const sliceFiles = () => [...new Set(KINDS.map(k => k.slice && k.slice.file).filter(Boolean))];

/**
 * 契約のまとめ (contracts/generated/<種類>.bundle.yaml) にある要素の一覧 ([{type, key, id}])。
 * まとめが無い種類・読めない種類は飛ばす。types を渡すと、その種類だけ (例: ['rdb-schema'] で表の一覧)
 */
function bundleElements(contractsDir, types = null) {
  const out = [];
  for (const kind of KINDS) {
    if (types && !types.includes(kind.type)) continue;
    let bundle = null;
    try { bundle = kind.readBundle(contractsDir); } catch { bundle = null; }
    if (!bundle) continue;
    for (const id of kind.elementIds(bundle)) out.push({ type: kind.type, key: kind.ucIndexKey, id });
  }
  return out;
}

/**
 * 機能が使う契約の要素 (contracts/uc-index.yaml の、その機能の欄。[{type, key, id}])。
 * 対応表が無い・読めないなら null、対応表にその機能が無ければ空の並び
 */
function ucElements(contractsDir, slug) {
  let ucIndex;
  try { ucIndex = require('./contractsDir').readUcIndex(contractsDir); } catch { return null; }
  const uc = ucIndex.ucs.find(u => u.slug === slug);
  if (!uc) return [];
  return KINDS.flatMap(kind => (uc[kind.ucIndexKey] || []).map(id => ({ type: kind.type, key: kind.ucIndexKey, id })));
}

/**
 * 契約の要素 1 つを提供するティアの一覧。要素ごとに決まる種類 (コマンド) はその tier、ほかはカタログの同じ種類の契約の provider。
 * catalog は契約の一覧 ([{type, provider}]。実行設定の contracts か contracts.json の contracts)。決められなければ空の並び
 */
function elementProviderTiers(contractsDir, element, catalog) {
  const kind = kindOf(element.type);
  if (kind && kind.elementTier) {
    let bundle = null;
    try { bundle = kind.readBundle(contractsDir); } catch { bundle = null; }
    const tier = bundle ? kind.elementTier(bundle, element.id) : null;
    if (tier) return [tier];
  }
  return [...new Set((catalog || []).filter(c => c && c.type === element.type).map(c => c.provider).filter(Boolean))];
}

module.exports = { KINDS, TYPES, DB_CONTRACT_TYPES, UC_INDEX_KEYS, kindOf, providerTiers, catalogProviderIds, elementProviderTiers, kindsCompiledBy, sliceFiles, bundleElements, ucElements };
