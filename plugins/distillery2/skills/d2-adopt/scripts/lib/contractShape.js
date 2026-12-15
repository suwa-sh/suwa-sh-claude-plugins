'use strict';

const { posix } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, relative, yaml, optionalYaml } = require('./io');

const API = 'specs/latest/_cross-cutting/api';
const DATASTORE = 'specs/latest/_cross-cutting/datastore';
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const object = (node) => Boolean(node && typeof node === 'object' && !Array.isArray(node));

function referencePath(file, ref, root) {
  demand(!posix.isAbsolute(ref), `分割契約に絶対パスの参照があります: ${file}`);
  const next = relative(posix.normalize(posix.join(posix.dirname(file), ref)));
  demand(!root || next.startsWith(`${root}/`), `分割契約の参照が仕様の置き場の外を指しています: ${file} → ${next}`);
  return next;
}

function localReferences(data) {
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data).flatMap(([key, value]) => {
    if (key !== '$ref' || typeof value !== 'string') return localReferences(value);
    const [file] = value.split('#');
    return file && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(file) ? [decodeURIComponent(file)] : [];
  });
}

function checkReferences(tree, entry, root) {
  const pending = new Set([entry]);
  const documents = new Map();
  for (const file of pending) {
    demand(tree.has(file), `分割契約の参照先がありません: ${file}`);
    const doc = yaml(tree, file);
    documents.set(file, doc);
    for (const ref of localReferences(doc)) pending.add(referencePath(file, ref, root));
  }
  return documents;
}

function resolveDefinition(node, file, documents, seen = new Set()) {
  demand(object(node), `分割契約の要素がオブジェクトではありません: ${file}`);
  if (!Object.hasOwn(node, '$ref')) return { node, file };
  const [ref, fragment = ''] = node.$ref.split('#');
  const next = ref ? referencePath(file, decodeURIComponent(ref)) : file;
  const key = JSON.stringify([next, fragment]);
  demand(!seen.has(key) && documents.has(next) && (!fragment || fragment.startsWith('/')),
    `分割契約の参照から要素を特定できません: ${file} → ${node.$ref}`);
  seen.add(key);
  const parts = fragment ? fragment.slice(1).split('/').map((part) => decodeURIComponent(part)
    .replaceAll('~1', '/').replaceAll('~0', '~')) : [];
  const resolved = parts.reduce((value, part) => value && Object.hasOwn(value, part) ? value[part] : undefined, documents.get(next));
  return resolveDefinition(resolved, next, documents, seen);
}

function apiIds(kind, entry, documents) {
  const doc = documents.get(entry);
  function definitions(section, type) {
    const entries = section ?? {};
    demand(object(entries), `分割契約の ${type} を読めません: ${entry}`);
    return Object.entries(entries).map(([id, value]) => {
      demand(Boolean(id.trim()), `分割契約の ${type} に ID がありません: ${entry}`);
      return { id, ...resolveDefinition(value, entry, documents) };
    });
  }
  if (kind === 'asyncapi') {
    return {
      operations: definitions(doc.operations, 'operations').map(({ id }) => id).sort(),
      messages: definitions(doc.components?.messages, 'messages').map(({ id }) => id).sort(),
    };
  }
  const ids = new Set();
  for (const { id: url, node, file } of definitions(doc.paths, 'paths')) {
    for (const method of HTTP_METHODS.filter((name) => Object.hasOwn(node, name))) {
      const { operationId: id } = resolveDefinition(node[method], file, documents).node;
      demand(typeof id === 'string' && id.trim() && !ids.has(id),
        `分割 HTTP 契約の operationId が空か重複しています: ${file} (${method} ${url})`);
      ids.add(id);
    }
  }
  return { operations: [...ids].sort() };
}

function splitApiErrors(source) {
  const { specs, specPath } = source;
  const base = specPath(API);
  const catalog = optionalYaml(specs, `${base}/contracts.json`);
  const errors = [];
  for (const kind of ['openapi', 'asyncapi']) {
    const entry = `${kind}/${kind}.yaml`;
    const file = `${base}/${entry}`;
    const pointer = catalog?.[kind];
    const bundle = `${base}/generated/${kind}.bundle.yaml`;
    const split = typeof pointer === 'string' || specs.has(file) || specs.has(bundle)
      || specs.list(`${base}/${kind}`).length > 0;
    if (!split) continue;
    try {
      demand(pointer === entry && Array.isArray(catalog.use_cases), `契約カタログが現在の入口を指していません: ${file}`);
      demand(typeof optionalYaml(specs, file)?.[kind] === 'string', `分割契約の入口を読めません: ${file}`);
      demand(typeof optionalYaml(specs, bundle)?.[kind] === 'string', `分割契約のまとめを読めません: ${bundle}`);
      const canonical = apiIds(kind, file, checkReferences(specs, file, source.prefix));
      const generated = apiIds(kind, bundle, checkReferences(specs, bundle, source.prefix));
      for (const [group, ids] of Object.entries(canonical)) {
        demand(isDeepStrictEqual(ids, generated[group]), `分割契約のまとめの ${group} が正本の ID と一致しません: ${bundle}`);
      }
    } catch (error) {
      errors.push(`${error.message} (API-CATALOG / API-DIRECTORIES)`);
    }
  }
  return errors;
}

function rdbDomains(source) {
  const { specs, specPath } = source;
  const base = specPath(DATASTORE);
  const file = `${base}/rdb-schema.yaml`;
  const entry = optionalYaml(specs, file);
  const split = entry?.schema_version === 'distillery.rdb-split/v1' || Array.isArray(entry?.domains)
    || specs.list(`${base}/domains`).length > 0 || specs.has(`${base}/generated/table-index.yaml`)
    || specs.has(`${base}/generated/rdb-schema.bundle.yaml`);
  if (!split) return { entry, domains: entry ? [{ file, data: entry }] : [], split };
  demand(entry?.schema_version === 'distillery.rdb-split/v1' && Array.isArray(entry.domains) && entry.domains.length
    && entry.datastore === 'rdb' && !Object.hasOwn(entry, 'tables'), `分割 DB の入口がありませんか、形が不正です: ${file}`);
  const seen = new Set();
  const domains = entry.domains.map(({ id, file: name }) => {
    demand(typeof id === 'string' && /^[\w-]+$/.test(id) && !seen.has(id) && name === `domains/${id}.yaml`,
      `分割 DB の領域定義が不正です: ${file} (${id})`);
    seen.add(id);
    const domainFile = `${base}/${name}`;
    const data = optionalYaml(specs, domainFile);
    demand(data?.subdomain_id === id && Array.isArray(data.tables), `分割 DB の領域の正本がありませんか、形が不正です: ${domainFile}`);
    return { id, file: domainFile, data };
  });
  return { entry, domains, split };
}

function rdbShapeErrors(source) {
  try {
    const { entry, domains, split } = rdbDomains(source);
    if (!split) return [];
    const base = source.specPath(DATASTORE);
    const indexFile = `${base}/generated/table-index.yaml`;
    const bundleFile = `${base}/generated/rdb-schema.bundle.yaml`;
    const index = optionalYaml(source.specs, indexFile);
    const bundle = optionalYaml(source.specs, bundleFile);
    demand(index?.schema_version === 'distillery.rdb-table-index/v1' && index.generated === true
      && Array.isArray(index.tables), `分割 DB の所有索引を読めません: ${indexFile}`);
    demand(bundle?.datastore === 'rdb' && bundle.version === entry.version && Array.isArray(bundle.tables),
      `分割 DB のまとめを読めません: ${bundleFile}`);
    const tables = new Map();
    const owners = new Map();
    for (const { id, data } of domains) for (const { entity_id, ...table } of data.tables) {
      demand(typeof table.name === 'string' && table.name && !tables.has(table.name), `分割 DB の表名が不正または重複しています: ${table.name}`);
      tables.set(table.name, table);
      owners.set(table.name, { table: table.name, subdomain_id: id, source: `../domains/${id}.yaml` });
    }
    const sortBy = (rows, key) => [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
    demand(tables.size && isDeepStrictEqual(sortBy(index.tables, 'table'), sortBy(owners.values(), 'table')),
      `分割 DB の所有索引が領域の正本と一致しません: ${indexFile}`);
    // 旧版のパーサー群は説明文の折り返し方が異なる。テーブルの対応は構造と制約で比較する。
    const structural = (rows) => JSON.parse(JSON.stringify(sortBy(rows, 'name'),
      (key, value) => key === 'description' ? undefined : value));
    demand(isDeepStrictEqual(structural(bundle.tables), structural(tables.values())),
      `分割 DB のまとめが領域の正本と一致しません: ${bundleFile}`);
    return [];
  } catch (error) {
    return [`${error.message} (ASYNC-RDB-SPLIT / RDB-OWNER-INDEX)`];
  }
}

function enumCandidates(source) {
  const catalog = [];
  for (const [name, modelKey, valueKeys] of [
    ['状態', '状態モデル', ['状態', '遷移先状態']], ['バリエーション', 'バリエーション', ['値']],
  ]) {
    const file = source.specPath(`rdra/latest/${name}.tsv`);
    if (!source.specs.has(file)) continue;
    const [header, ...rows] = source.specs.read(file).toString('utf8').replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/)
      .map((line) => line.split('\t').map((field) => field.trim().replace(/^"(.*)"$/, '$1')));
    const byModel = new Map();
    for (const row of rows) {
      const model = row[header.indexOf(modelKey)];
      const values = valueKeys.flatMap((key) => (row[header.indexOf(key)] || '').split(/[、・,]/)).map((v) => v.trim()).filter(Boolean);
      if (!model || !values.length) continue;
      if (!byModel.has(model)) byModel.set(model, new Set());
      for (const value of values) byModel.get(model).add(value);
    }
    for (const [model, values] of byModel) catalog.push({ model, file, values: [...values] });
  }
  const candidates = [];
  for (const { file, data } of rdbDomains(source).domains) for (const table of data.tables || []) {
    for (const column of table.columns || []) {
      if (!/^(?:string|text|(?:var)?char(?:\(\d+\))?)$/i.test(column.type) || Object.hasOwn(column, 'enum')) continue;
      const description = String(column.description || '').replace(/^["']/, '');
      const classifiedName = /(?:^|[_-])(?:status|state|type|kind|mode|role|category)(?:$|[_-])|状態|種別|区分|モード/i.test(column.name);
      const rdra = catalog.filter(({ model, values }) => column.name === model
        || (description.startsWith(model) && !/^\s*(?:ID|識別子)/i.test(description.slice(model.length)))
        || ['状態モデル', 'バリエーション'].some((label) =>
          [`${label}: ${model}`, `${label}「${model}」`].some((ref) => description.includes(ref)))
        || (classifiedName && values.filter((value) => value.length >= 2 && description.includes(value)).length >= 2));
      if (rdra.length) candidates.push({ path: file, table: table.name, column: column.name, rdra });
    }
  }
  return candidates;
}

module.exports = { API, DATASTORE, localReferences, splitApiErrors, rdbShapeErrors, enumCandidates };
