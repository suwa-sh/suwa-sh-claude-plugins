'use strict';

const path = require('node:path');
const { resolveDep } = require('../../../d2-common/scripts/lib/resolveDep');

const options = { env: 'D2_YAML_MODULE' };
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
  const key = JSON.stringify([cwd || process.cwd(), process.env[options.env] || '']);
  if (parsers.has(key)) return parsers.get(key);
  const resolved = resolveDep('yaml', { ...options, cwd }) || resolveDep('js-yaml', { cwd }) || workspaceYaml(cwd);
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

function workspaceYaml(cwd) {
  const { gitRoot, inside, locate } = require('./io');
  const root = gitRoot(cwd || process.cwd());
  if (!root) return null;
  const dir = require('./workspace').workspace(root);
  const packageDir = locate(dir, 'node_modules/yaml');
  let entry;
  try { entry = require.resolve(packageDir); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') return null; throw error; }
  if (!inside(packageDir, entry)) throw new Error(`YAML の読み込み先が作業用の置き場から外れています: ${path.relative(dir, entry)}`);
  return entry;
}

function parseLegacyYaml(text, cwd) {
  return restoreIds(legacyYamlParser(cwd)(text)) ?? {};
}

module.exports = { legacyYamlParser, parseLegacyYaml };
