'use strict';

const { posix } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, relative, yaml } = require('./io');
const { API, DATASTORE, resolvePointer } = require('./contractShape');
const { PLANNED, PLANNED_INDEX, PLANNED_TRANSFERS, UC_OUT, contractPaths, contractTypes, plannedMappings } = require('./artifacts');
const { resolveContractInput } = require('./source');
const { rows, keyed, sameKeys, json, nonempty } = require('./handoff');

const METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const KINDS = ['openapi', 'asyncapi', 'cli-command', 'rdb-schema'];
const RDB_ENTRY = new Set(['schema_version', 'version', 'datastore', 'tables', 'domains']);
const TABLE = new Set(['name', 'description', 'columns', 'primary_key', 'indexes', 'foreign_keys', 'checks']);
const INDEX = new Set(['name', 'unique', 'columns', 'where', 'description']);
const CLI_ADDITIONS = new Set(['id', 'tier', 'consumers', 'x-test-command', 'x-test-examples', 'x-test-required']);
const HTTP_ADDITIONS = new Set(['example', 'examples', 'x-test-requests', 'x-test-headers', 'x-test-fixtures']);
const remote = (value) => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value);
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const elementKey = (type, id) => JSON.stringify([type, id]);
const itemKey = (file, pointer) => JSON.stringify([file, pointer]);
const escapePointer = (value) => String(value).replaceAll('~', '~0').replaceAll('/', '~1');

function from(source, kind) {
  const dir = source.specPath(kind === 'rdb-schema' ? DATASTORE : API);
  const entries = {
    openapi: ['openapi/openapi.yaml', 'openapi.yaml'],
    asyncapi: ['asyncapi/asyncapi.yaml', 'asyncapi.yaml'],
    'cli-command': ['cli-command-contract.yaml', 'cli-command.yaml'],
    'rdb-schema': ['rdb-schema.yaml'],
  };
  const standard = entries[kind].map((entry) => `${dir}/${entry}`).find((file) => source.specs.has(file));
  if (standard) return standard;
  const declaration = source.config?.contracts?.find(({ type }) => type === kind);
  if (!declaration) return undefined;
  const input = typeof declaration.source === 'string' ? declaration.source : declaration.source?.path;
  return resolveContractInput(source, input).file;
}

function contractReader(tree, root) {
  const documents = new Map();
  function read(file) {
    demand(file.startsWith(`${root}/`), `契約の置き場の外を参照しています: ${file}`);
    if (!documents.has(file)) documents.set(file, yaml(tree, file));
    return documents.get(file);
  }
  function resolve(file, ref, seen = new Set()) {
    const i = ref.indexOf('#');
    const path = decodeURIComponent(i < 0 ? ref : ref.slice(0, i));
    const fragment = decodeURIComponent(i < 0 ? '' : ref.slice(i + 1));
    demand(!posix.isAbsolute(path), `契約が絶対パスを参照しています: ${file}`);
    const next = path ? relative(posix.normalize(posix.join(posix.dirname(file), path))) : file;
    const key = JSON.stringify([next, fragment]);
    demand(!seen.has(key) && (!fragment || fragment.startsWith('/')), `契約の参照を解決できません: ${file} → ${ref}`);
    const visited = new Set(seen).add(key);
    let result = { file: next, value: read(next) };
    if (fragment) for (const part of fragment.slice(1).split('/')) {
      while (object(result.value) && nonempty(result.value.$ref) && !remote(result.value.$ref)) {
        const nestedKey = JSON.stringify([result.file, result.value.$ref]);
        demand(!visited.has(nestedKey), `契約の参照が循環しています: ${file} → ${ref}`);
        result = resolve(result.file, result.value.$ref, visited);
        visited.add(nestedKey);
      }
      result.value = resolvePointer(result.value, `/${encodeURIComponent(part)}`);
    }
    demand(result.value !== undefined, `契約の参照が切れています: ${file} → ${ref}`);
    return result;
  }
  function expand(value, file, seen = new Set()) {
    if (!value || typeof value !== 'object') return value;
    demand(!seen.has(value), `循環する YAML エイリアスは展開できません: ${file}`);
    const nextSeen = new Set(seen).add(value);
    if (Array.isArray(value)) return value.map((item) => expand(item, file, nextSeen));
    const ref = value.$ref;
    if (nonempty(ref) && !remote(ref)) {
      const { file: next, value: definition } = resolve(file, ref);
      const siblings = Object.fromEntries(Object.entries(value).filter(([key]) => key !== '$ref')
        .map(([key, item]) => [key, expand(item, file, nextSeen)]));
      // 再帰型の辺では、定義をもう一度展開せず参照の断片を保持する。
      const body = nextSeen.has(definition) ? { $ref: ref.includes('#') ? ref.slice(ref.indexOf('#')) : '#' }
        : expand(definition, next, nextSeen);
      demand(object(body), `契約の参照がマッピングを指していません: ${file} → ${ref}`);
      return { ...body, ...siblings };
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expand(item, file, nextSeen)]));
  }
  return { read, expand };
}

function apiElements(kind, file, reader, add) {
  const doc = reader.read(file);
  if (kind === 'openapi') {
    for (const [route, raw] of Object.entries(doc.paths || {})) {
      const item = reader.expand(raw, file);
      for (const [method, operation] of Object.entries(item).filter(([method]) => METHODS.has(method))) {
        add(operation.operationId, { route, method, operation, parameters: item.parameters || [] });
      }
    }
  } else {
    const messages = new Map(Object.entries(doc.components?.messages || {})
      .map(([id, raw]) => [id, reader.expand(raw, file)]));
    for (const [id, raw] of Object.entries(doc.operations || {})) {
      const { channel, messages: ownMessages, ...operation } = reader.expand(raw, file);
      const { messages: channelMessages, ...channelDefinition } = channel || {};
      const values = ownMessages ?? Object.values(channelMessages || {});
      const messageIds = [...messages].filter(([, body]) => values.some((value) => isDeepStrictEqual(body, value)))
        .map(([name]) => name);
      add(id, { ...operation, channel: channelDefinition, messages: values }, messageIds);
    }
    for (const [id, raw] of Object.entries(doc.channels || {})) {
      const channel = reader.expand(raw, file);
      if (channel.publish || channel.subscribe) add(id, channel);
    }
    for (const [id, message] of messages) add(id, message, [id]);
  }
}

function legacyRdb(file, reader, add, item) {
  const doc = reader.read(file);
  const metadata = (data, path, prefix, known) => {
    for (const key of Object.keys(data).filter((key) => !known.has(key))) item(path, `${prefix}/${escapePointer(key)}`);
  };
  metadata(doc, file, '', RDB_ENTRY);
  function tables(list, path) {
    for (const [i, table] of rows(list, path).entries()) {
      const pointer = `/tables/${i}`;
      metadata(table, path, pointer, TABLE);
      const normalized = Object.fromEntries(Object.entries(table).filter(([key]) => TABLE.has(key)));
      if (table.indexes) normalized.indexes = table.indexes.map((index, j) => {
        metadata(index, path, `${pointer}/indexes/${j}`, INDEX);
        return Object.fromEntries(Object.entries(index).filter(([key]) => INDEX.has(key)));
      });
      add(table.name, normalized);
    }
  }
  if (doc.tables !== undefined) tables(doc.tables, file);
  if (doc.domains !== undefined) for (const [i, domain] of rows(doc.domains, file).entries()) {
    metadata(domain, file, `/domains/${i}`, new Set(['id', 'file']));
    const path = posix.join(posix.dirname(file), relative(domain.file));
    const part = reader.read(path);
    metadata(part, path, '', new Set(['subdomain_id', 'tables']));
    tables(part.tables, path);
  }
}

function inventory(source) {
  const old = new Map();
  const canonical = new Map();
  const residual = new Map();
  const put = (map, type) => (id, value, messages) => {
    const key = elementKey(type, id);
    demand(nonempty(id) && !map.has(key), `契約要素の ID が空か重複しています: ${key}`);
    map.set(key, { id, type, value, messages });
  };
  const catalogPath = 'contracts/contracts.json';
  const catalog = source.target.has(catalogPath) ? rows(json(source.target, catalogPath).contracts, catalogPath) : [];
  const planned = contractReader(source.target, PLANNED);
  const current = contractReader(source.target, 'contracts');
  for (const type of KINDS) {
    const file = from(source, type);
    if (!file) continue;
    const path = `${PLANNED}/${file}`;
    const add = put(old, type);
    if (type === 'rdb-schema') {
      legacyRdb(path, planned, add, (file, pointer) => residual.set(itemKey(file, pointer), { file, pointer }));
    } else if (type === 'cli-command') {
      for (const command of rows(planned.read(path).commands, path)) add(command.id ?? command.name, command);
    } else {
      apiElements(type, path, planned, add);
    }
    if (!catalog.some((row) => row.type === type)) continue;
    const canonicalPath = `contracts/generated/${type}.bundle.yaml`;
    const addCurrent = put(canonical, type);
    if (type === 'rdb-schema') {
      for (const table of rows(current.read(canonicalPath).tables, canonicalPath)) addCurrent(table.name, table);
    } else if (type === 'cli-command') {
      for (const command of rows(current.read(canonicalPath).commands, canonicalPath)) addCurrent(command.id ?? command.name, command);
    } else {
      apiElements(type, canonicalPath, current, addCurrent);
    }
  }
  return { old, canonical, residual };
}

function sameElement(before, after, additions) {
  if (Array.isArray(before)) return Array.isArray(after) && before.length === after.length
    && before.every((item, i) => sameElement(item, after[i], additions));
  if (!object(before) || !object(after)) return isDeepStrictEqual(before, after);
  return Object.entries(before).every(([key, value]) => Object.hasOwn(after, key) && sameElement(value, after[key], additions))
    && Object.keys(after).every((key) => Object.hasOwn(before, key) || additions.has(key));
}

function contracts(source) {
  const { target } = source;
  for (const [file, tree] of contractPaths(source)) {
    demand(target.read(`${PLANNED}/${file}`).equals(tree.read(file)), `予定の契約が元と一致しません: ${file}`);
  }
  const { old, canonical, residual } = inventory(source);
  const doc = old.size || residual.size || target.has(PLANNED_TRANSFERS)
    ? json(target, PLANNED_TRANSFERS) : { elements: [], db_items: [] };
  const mapped = keyed(doc.elements, (row) => elementKey(row.type, row.id), PLANNED_TRANSFERS);
  const dbItems = keyed(doc.db_items, (row) => itemKey(row.file, row.pointer), 'DB の行き先');
  sameKeys(old, mapped, '契約の移管一覧');
  sameKeys(residual, dbItems, 'DB の行き先');

  const useCases = old.size ? keyed(yaml(target, UC_OUT).use_cases, (row) => row.uc_id, UC_OUT) : new Map();
  const types = contractTypes(source);
  const oldMappings = plannedMappings(source);
  const plannedRows = target.has(PLANNED_INDEX) ? rows(yaml(target, PLANNED_INDEX).mappings, PLANNED_INDEX) : [];
  const inIndex = (type, id, ucId) => plannedRows.some((row) => (types.get(row.contract) || row.contract) === type
    && (row.element === id || (type === 'asyncapi' && old.get(elementKey(type, row.element))?.messages?.includes(id)))
    && row.uc_id === ucId);
  const currentIndex = 'contracts/uc-index.yaml';
  const currentRows = target.has(currentIndex) ? rows(yaml(target, currentIndex).ucs, currentIndex) : [];
  const fields = { openapi: 'operations', asyncapi: 'messages', 'rdb-schema': 'tables', 'cli-command': 'commands' };
  const movedKeys = new Set();
  for (const [key, element] of old) {
    const row = mapped.get(key);
    const ucIds = rows(row.uc_ids, `機能対応 ${key}`);
    demand(new Set(ucIds).size === ucIds.length && ucIds.every((id) => useCases.has(id)), `機能対応が不正です: ${key}`);
    for (const entry of [...oldMappings.planned, ...oldMappings.completed]) {
      if ((types.get(entry.contract) || entry.contract) !== row.type
        || (entry.element !== row.id && !(row.type === 'asyncapi'
          && old.get(elementKey(row.type, entry.element))?.messages?.includes(row.id)))) continue;
      demand(ucIds.includes(entry.uc_id), `旧版の機能対応がありません: ${key} → ${entry.uc_id}`);
    }
    if (row.status === 'planned') {
      demand(ucIds.length && ucIds.every((id) => source.status.get(id)?.state !== 'completed'
        && useCases.get(id).status !== 'done' && inIndex(row.type, row.id, id)), `未着手の機能だけが予定に残れます: ${key}`);
      continue;
    }
    demand(row.status === 'moved' && nonempty(row.canonical_id), `移した印がありません: ${key}`);
    const targetKey = elementKey(row.type, row.canonical_id);
    const next = canonical.get(targetKey);
    demand(next && !movedKeys.has(targetKey), `移管先がありませんか重複しています: ${key} → ${targetKey}`);
    const additions = row.type === 'openapi' ? HTTP_ADDITIONS : row.type === 'cli-command' ? CLI_ADDITIONS : new Set();
    demand(sameElement(element.value, next.value, additions), `予定と正本の要素が一致しません: ${key} → ${targetKey}`);
    if (row.type === 'rdb-schema' && source.kind !== 'documents-only') {
      demand(source.baseline.has(row.migration), `表を作る既存の移行ファイルがありません: ${key}`);
    } else if (row.type !== 'rdb-schema') {
      demand(ucIds.some((id) => source.status.get(id)?.state === 'completed'),
        `完了済み機能が使う契約だけを移してください: ${key}`);
    }
    for (const id of ucIds.filter((id) => source.status.get(id)?.state === 'completed')) {
      const slug = useCases.get(id).slug;
      const ids = next.messages ?? [row.canonical_id];
      demand(ids.length && currentRows.some((entry) => entry.slug === slug && ids.every((item) => entry[fields[row.type]]?.includes(item))),
      `正本に完了済み機能との対応がありません: ${key} → ${slug}`);
    }
    movedKeys.add(targetKey);
  }
  for (const key of canonical.keys()) demand(movedKeys.has(key), `正本の要素に移した印がありません: ${key}`);

  for (const [key, row] of dbItems) {
    demand(relative(row.to).startsWith('docs/adr/') || (row.to.startsWith('contracts/') && !row.to.startsWith(`${PLANNED}/`)),
      `DB の行き先は正本の契約か決定の記録に指定してください: ${key}`);
    demand(nonempty(row.destination), `DB の行き先の欄または節がありません: ${key}`);
    if (row.to.endsWith('.md')) {
      demand(target.read(row.to).toString('utf8').includes(row.destination), `DB の行き先の節が実在しません: ${key}`);
    } else {
      demand(row.destination.startsWith('/') && resolvePointer(yaml(target, row.to), row.destination) !== undefined,
        `DB の行き先の欄が実在しません: ${key}`);
    }
  }
  return { moved: movedKeys.size, pending: old.size - movedKeys.size, db_items: residual.size, unmapped_db_items: 0 };
}

module.exports = { contracts, inventory };
