'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SKILLS_ROOT, PLUGIN_ROOT } = require('../../../d2-common/scripts/lib/resolveDep');

const idSpelling = /^(?:[0-9a-f]{8}|[0-9a-f]{12})$/;
const parsers = new Map();

class NumericIdCandidate {
  constructor(source, value) {
    this.source = source;
    this.value = value;
  }

  toString() { return String(this.value); }
}

// 数字だけの ID に加え、e を含むハッシュが指数表記として解決される場合も元の綴りを残す。
const keepIdSpelling = (source, value) => idSpelling.test(source) && typeof value === 'number'
  ? new NumericIdCandidate(source, value) : value;

function restoreIds(value, key, seen = new WeakSet()) {
  if (value instanceof NumericIdCandidate) return key === 'uc_id' ? value.source : value.value;
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const name of Object.keys(value)) value[name] = restoreIds(value[name], name, seen);
  return value;
}

function yamlParser(yaml) {
  return (text) => {
    const doc = yaml.parseDocument(text, { version: '1.2', schema: 'core', merge: true });
    if (doc.errors.length) throw doc.errors[0];
    yaml.visit(doc, {
      Scalar(_, node) {
        node.value = keepIdSpelling(node.source, node.value);
      },
    });
    return doc.toJS();
  };
}

function jsYamlParser(yaml) {
  // 数値を解決する時点で元の表記を控え、構築された木の uc_id にだけ残す。
  if (yaml.intCoreTag) {
    const { intCoreTag, floatCoreTag, mergeTag, CORE_SCHEMA } = yaml;
    const preserve = (tag) => ({
      ...tag,
      resolve: (source, explicit) => keepIdSpelling(source, tag.resolve(source, explicit)),
    });
    const schema = CORE_SCHEMA.withTags(mergeTag, preserve(intCoreTag), preserve(floatCoreTag));
    return (text) => {
      const docs = yaml.loadAll(text, { schema });
      if (docs.length > 1) throw new Error('旧版の YAML は 1 文書ずつ指定してください。');
      return docs[0];
    };
  }
  const { int, float, merge, timestamp } = yaml.types;
  const preserve = (tag) => new yaml.Type(tag.tag, {
    kind: 'scalar',
    resolve: tag.resolve,
    construct: (source) => keepIdSpelling(source, tag.construct(source)),
  });
  const schema = yaml.CORE_SCHEMA.extend({
    implicit: [preserve(int), preserve(float), merge],
    explicit: [timestamp, ...yaml.DEFAULT_SCHEMA.explicit],
  });
  return (text) => yaml.load(text, { schema });
}

function legacyYamlParser(cwd) {
  const dir = cwd || process.cwd();
  const override = process.env.D2_YAML_MODULE;
  const key = JSON.stringify([dir, override || '']);
  if (parsers.has(key)) return parsers.get(key);
  const resolved = override ? path.resolve(override) : installedYaml(dir);
  const remedy = 'adoptionState.js workspace --repo <repo> が返す directory に npm install --prefix <directory> --no-save yaml で導入するか、D2_YAML_MODULE にモジュールの絶対パスを指定してください。';
  if (!resolved) throw new Error(`旧版の YAML を読むライブラリ (yaml または js-yaml) が見つかりません。 ${remedy}`);
  try {
    const yaml = require(resolved);
    const parse = yaml.parseDocument && yaml.visit ? yamlParser(yaml) : jsYamlParser(yaml);
    parsers.set(key, parse);
    return parse;
  } catch (error) {
    throw new Error(`旧版の YAML を読むライブラリを読み込めません (${resolved}): ${error.message}。 ${remedy}`);
  }
}

function localModule(root, name) {
  const { demand, inside, lstat } = require('./io');
  const modules = path.join(root, 'node_modules');
  const pkg = path.join(modules, name);
  const overrideHint = 'D2_YAML_MODULE に信頼するモジュールの絶対パスを指定してください。';
  const dir = lstat(modules);
  demand(!dir?.isSymbolicLink(), `シンボリックリンクは扱えません: ${modules}。 ${overrideHint}`);
  if (!dir?.isDirectory()) return null;
  demand(!lstat(pkg)?.isSymbolicLink(), `シンボリックリンクは扱えません: ${pkg}。 ${overrideHint}`);
  let entry;
  // パッケージ名を探索させず、許可した node_modules の直下を絶対パスで指定する。
  try { entry = fs.realpathSync(require.resolve(pkg)); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') return null; throw error; }
  demand(inside(modules, entry), `YAML の読み込み先が許可した node_modules から外れています: ${entry}。 ${overrideHint}`);
  return entry;
}

function installedYaml(cwd) {
  const { gitRoot, rootDir } = require('./io');
  const root = gitRoot(cwd);
  // 配布先の親を開発用リポと見なさない。
  const development = gitRoot(PLUGIN_ROOT);
  const installed = new Set([
    root || rootDir(cwd),
    development === rootDir(path.resolve(PLUGIN_ROOT, '../..')) ? development : null,
    rootDir(PLUGIN_ROOT),
    rootDir(path.join(SKILLS_ROOT, 'd2-common')),
  ].filter(Boolean));
  for (const name of ['yaml', 'js-yaml']) {
    for (const dir of installed) {
      const found = localModule(dir, name);
      if (found) return found;
    }
  }
  return root ? localModule(require('./workspace').workspace(root), 'yaml') : null;
}

function parseLegacyYaml(text, cwd) {
  return restoreIds(legacyYamlParser(cwd)(text)) ?? {};
}

module.exports = { legacyYamlParser, parseLegacyYaml };
