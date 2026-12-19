'use strict';

const { posix } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, relative, yaml } = require('./io');
const { contractFiles, resolvePointer } = require('./contractShape');
const { PLANNED, PLANNED_INDEX, PLANNED_TRANSFERS, PLANNED_CROSS_CUTTING, UC_OUT, contractPaths,
  contractEntries, contractTypes, plannedMappings } = require('./artifacts');
const { migrationFiles } = require('./protection');
const { rows, keyed, sameKeys, json, nonempty, adrSection, unchecked, copiedReference, rewriteCopiedReferences } = require('./handoff');

const METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const KINDS = ['openapi', 'asyncapi', 'cli-command', 'rdb-schema'];
const RDB_ENTRY = new Set(['tables', 'domains']);
// 正本の入口で、形式が値を決める欄 (DB の入口の版は d2-contract の rdbSchema.js が固定する)
const FORMAT_FIELDS = { 'rdb-schema': new Set(['/schema_version']) };
const TABLE = new Set(['name', 'description', 'columns', 'primary_key', 'indexes', 'foreign_keys', 'checks']);
const INDEX = new Set(['name', 'unique', 'columns', 'where', 'description']);
const remote = (value) => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value);
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const elementKey = (type, id) => JSON.stringify([type, id]);
const itemKey = (file, pointer) => JSON.stringify([file, pointer]);
const escapePointer = (value) => String(value).replaceAll('~', '~0').replaceAll('/', '~1');

function contractReader(tree, root, rewrite = (value) => value) {
  const documents = new Map();
  function read(file) {
    demand(file.startsWith(`${root}/`), `契約の置き場の外を参照しています: ${file}`);
    if (!documents.has(file)) documents.set(file, yaml(tree, file));
    return documents.get(file);
  }
  function resolve(file, ref, seen = new Set(), optional = false) {
    const i = ref.indexOf('#');
    const path = decodeURIComponent(i < 0 ? ref : ref.slice(0, i));
    const fragment = decodeURIComponent(i < 0 ? '' : ref.slice(i + 1));
    demand(!posix.isAbsolute(path), `契約が絶対パスを参照しています: ${file}`);
    const next = path ? relative(posix.normalize(posix.join(posix.dirname(file), path))) : file;
    const key = JSON.stringify([next, fragment]);
    demand(!seen.has(key) && (!fragment || fragment.startsWith('/')), `契約の参照を解決できません: ${file} → ${ref}`);
    const visited = new Set(seen).add(key);
    let result = { file: next, pointer: '', value: read(next) };
    if (fragment) for (const part of fragment.slice(1).split('/')) {
      while (object(result.value) && nonempty(result.value.$ref) && !remote(result.value.$ref)) {
        const nestedKey = JSON.stringify([result.file, result.value.$ref]);
        demand(!visited.has(nestedKey), `契約の参照が循環しています: ${file} → ${ref}`);
        result = resolve(result.file, result.value.$ref, visited);
        visited.add(nestedKey);
      }
      result.value = resolvePointer(result.value, `/${encodeURIComponent(part)}`);
      result.pointer += `/${part}`;
    }
    demand(optional || result.value !== undefined, `契約の参照が切れています: ${file} → ${ref}`);
    return result;
  }
  function expand(value, file, seen = new Set()) {
    if (!value || typeof value !== 'object') return rewrite(value, file);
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
  function referenceChain(value, file) {
    const chain = [];
    const seen = new Set();
    while (nonempty(value?.$ref) && !remote(value.$ref)) {
      const resolved = resolve(file, value.$ref);
      const key = itemKey(resolved.file, resolved.pointer);
      demand(!seen.has(key), `契約の参照が循環しています: ${file} → ${value.$ref}`);
      seen.add(key);
      chain.push(key);
      ({ value, file } = resolved);
    }
    return { value, file, chain };
  }
  const at = (file, pointer, optional) => resolve(file, `#${encodeURIComponent(pointer)}`, new Set(), optional);
  return { read, expand, referenceChain, at, rewrite };
}

function commonFields(data, file, item, excluded, prefix = '') {
  for (const key of Object.keys(data)) {
    if (!excluded.has(key)) item(file, `${prefix}/${escapePointer(key)}`);
  }
}

function apiElements(kind, file, reader, add, item) {
  const doc = reader.read(file);
  if (kind === 'openapi') {
    demand(object(doc?.paths), `HTTP 契約の paths を読めません: ${file}`);
    if (item) commonFields(doc, file, item, new Set(['paths']));
    for (const [route, raw] of Object.entries(doc.paths)) {
      const pathItem = reader.expand(raw, file);
      if (item && (route.startsWith('x-') || (object(pathItem) && !Object.keys(pathItem).some((key) => METHODS.has(key))))) {
        item(file, `/paths/${escapePointer(route)}`);
        continue;
      }
      if (route.startsWith('x-')) continue;
      demand(object(pathItem), `HTTP 契約の経路を読めません: ${file} → ${route}`);
      const pathFields = Object.fromEntries(Object.entries(pathItem).filter(([key]) => !METHODS.has(key)));
      pathFields.parameters ??= [];
      for (const [method, operation] of Object.entries(pathItem).filter(([method]) => METHODS.has(method))) {
        add(operation.operationId, { route, method, operation, pathFields });
      }
    }
  } else {
    demand(object(doc) && (object(doc.operations) || object(doc.channels) || object(doc.components?.messages))
      && [doc.operations, doc.channels, doc.components?.messages].every((value) => value === undefined || object(value)),
    `非同期契約の要素を読めません: ${file}`);
    if (item) {
      commonFields(doc, file, item, new Set(['operations', 'channels', 'components']));
      if (object(doc.components) && Object.keys(doc.components).length) {
        commonFields(doc.components, file, item, new Set(['messages']), '/components');
      } else if (Object.hasOwn(doc, 'components')) {
        item(file, '/components');
      }
    }
    const messages = new Map(Object.entries(doc.components?.messages || {}));
    const messagePointers = new Map();
    const splitLocations = new Map();
    for (const [id, raw] of messages) {
      const { chain } = reader.referenceChain(raw, file);
      messagePointers.set(itemKey(file, `/components/messages/${escapePointer(id)}`), id);
      for (const key of chain) {
        if (!splitLocations.has(key)) splitLocations.set(key, new Set());
        splitLocations.get(key).add(id);
      }
    }
    const idsOf = (value, origin) => {
      const { chain } = reader.referenceChain(value, origin);
      for (const key of chain) if (messagePointers.has(key)) return [messagePointers.get(key)];
      for (const key of chain) {
        const ids = splitLocations.get(key);
        if (ids?.size === 1) return [...ids];
      }
      return [];
    };
    for (const [id, raw] of Object.entries(doc.operations || {})) {
      const definition = reader.referenceChain(raw, file);
      const own = definition.value.messages;
      const rawChannel = reader.referenceChain(definition.value.channel, definition.file);
      const messageIds = [...new Set((own ?? Object.values(rawChannel.value?.messages || {}))
        .flatMap((value) => idsOf(value, own ? definition.file : rawChannel.file)))];
      const { channel, messages: ownMessages, ...operation } = reader.expand(raw, file);
      const { messages: channelMessages, ...channelDefinition } = channel || {};
      const values = ownMessages ?? Object.values(channelMessages || {});
      add(id, { ...operation, channel: channelDefinition, messages: values }, messageIds);
    }
    for (const [id, raw] of Object.entries(doc.channels || {})) {
      const channel = reader.expand(raw, file);
      if (channel.publish || channel.subscribe) add(id, channel);
      else if (item) item(file, `/channels/${escapePointer(id)}`);
    }
    for (const [id, message] of messages) add(id, reader.expand(message, file), [id]);
  }
}

function rdbElements(file, reader, add, item) {
  const doc = reader.read(file);
  demand(object(doc) && (Array.isArray(doc.tables) || Array.isArray(doc.domains)), `DB 契約の表を読めません: ${file}`);
  if (item) commonFields(doc, file, item, RDB_ENTRY);
  function tables(list, path) {
    for (const [i, table] of rows(list, path).entries()) {
      if (!item) {
        add(table.name, reader.rewrite(table, path));
        continue;
      }
      const pointer = `/tables/${i}`;
      commonFields(table, path, item, TABLE, pointer);
      const normalized = Object.fromEntries(Object.entries(table).filter(([key]) => TABLE.has(key)));
      const uses = table.used_by === undefined ? [] : rows(table.used_by, `${table.name}.used_by`).map(({ uc }) => uc);
      if (table.indexes) normalized.indexes = table.indexes.map((index, j) => {
        commonFields(index, path, item, INDEX, `${pointer}/indexes/${j}`);
        if (index.used_by !== undefined) {
          uses.push(...rows(index.used_by, `${index.name}.used_by`));
        }
        return Object.fromEntries(Object.entries(index).filter(([key]) => INDEX.has(key)));
      });
      add(table.name, reader.rewrite(normalized, path), undefined, uses.length ? uses : undefined);
    }
  }
  if (doc.tables !== undefined) tables(doc.tables, file);
  if (doc.domains !== undefined) for (const [i, domain] of rows(doc.domains, file).entries()) {
    if (item) commonFields(domain, file, item, new Set(['id', 'file']), `/domains/${i}`);
    const path = posix.join(posix.dirname(file), relative(domain.file));
    const part = reader.read(path);
    if (item) commonFields(part, path, item, new Set(['subdomain_id', 'tables']));
    tables(part.tables, path);
  }
}

function cliElements(file, reader, add, item) {
  const entry = reader.read(file);
  const parts = entry.command_files === undefined ? [] : rows(entry.command_files, file);
  demand(entry.commands !== undefined || parts.length, `コマンド契約の commands を読めません: ${file}`);
  if (item) commonFields(entry, file, item, new Set(['commands', 'command_files']));
  for (const command of rows(entry.commands ?? [], file)) add(command.id ?? command.name, reader.rewrite(command, file));
  for (const part of parts) {
    const path = posix.join(posix.dirname(file), relative(part));
    const doc = reader.read(path);
    if (item) commonFields(doc, path, item, new Set(['commands']));
    for (const command of rows(doc.commands, path)) add(command.id ?? command.name, reader.rewrite(command, path));
  }
}

const canonicalFile = (file) => file.startsWith('contracts/') && !/^contracts\/(?:planned|generated)\//.test(file);

function canonicalEntries(target) {
  const file = 'contracts/contracts.json';
  const catalog = target.has(file) ? rows(json(target, file).contracts, file) : [];
  return new Map([...keyed(catalog, (row) => row.type, file)].map(([type, row]) => {
    demand(KINDS.includes(type), `契約の要素を読めない種類です: ${type}`);
    const entry = `contracts/${relative(row.source)}`;
    return [type, { entry, members: contractFiles(target, entry, type, canonicalFile) }];
  }));
}

function inventory(source, { catalog = canonicalEntries(source.target), rewritePlanned, rewriteCurrent } = {}) {
  const old = new Map();
  const canonical = new Map();
  const residual = new Map();
  const put = (map, type) => (id, value, messages, uses) => {
    const key = elementKey(type, id);
    demand(nonempty(id) && !map.has(key), `契約要素の ID が空か重複しています: ${key}`);
    map.set(key, { id, type, value, messages, uses });
  };
  const planned = contractReader(source.target, PLANNED, rewritePlanned);
  const current = contractReader(source.target, 'contracts', rewriteCurrent);
  for (const [type, { file }] of contractEntries(source)) {
    const path = `${PLANNED}/${file}`;
    const add = put(old, type);
    const addResidual = (file, pointer) => residual.set(itemKey(file, pointer), { type, entry: path });
    if (type === 'rdb-schema') {
      rdbElements(path, planned, add, addResidual);
    } else if (['kvs-schema', 'object-storage-schema'].includes(type)) {
      const doc = planned.read(path);
      const field = type === 'kvs-schema' ? 'key_patterns' : 'buckets';
      demand(object(doc) && Array.isArray(doc[field]), `旧版のデータストア定義を読めません: ${file} → ${field}`);
      for (const [key, value] of Object.entries(doc)) {
        if (key !== field || !value.length) addResidual(path, `/${escapePointer(key)}`);
        else for (const [index, item] of value.entries()) {
          demand(object(item), `旧版のデータストア項目を読めません: ${file} → ${field}/${index}`);
          addResidual(path, `/${field}/${index}`);
        }
      }
    } else if (type === 'cli-command') {
      cliElements(path, planned, add, addResidual);
    } else {
      demand(KINDS.includes(type), `契約の要素を読めない種類です: ${type} → ${file}`);
      apiElements(type, path, planned, add, addResidual);
    }
  }
  for (const [type, { entry }] of catalog) {
    const addCurrent = put(canonical, type);
    if (type === 'rdb-schema') {
      rdbElements(entry, current, addCurrent);
    } else if (type === 'cli-command') {
      cliElements(entry, current, addCurrent);
    } else {
      apiElements(type, entry, current, addCurrent);
    }
  }
  return { old, canonical, residual };
}

function allowAddition(type, parts, key) {
  if (type === 'cli-command') {
    if (!parts.length) return ['id', 'tier', 'consumers', 'x-test-command', 'x-test-examples'].includes(key);
    return parts.length === 2 && parts[0] === 'exit_codes' && key === 'x-test-required';
  }
  if (type !== 'openapi' || parts[0] !== 'operation') return false;
  if (parts.length === 1) return ['x-test-requests', 'x-test-headers', 'x-test-fixtures'].includes(key);
  const requestMedia = parts.length === 4 && parts[1] === 'requestBody' && parts[2] === 'content';
  const responseMedia = parts.length === 5 && parts[1] === 'responses' && parts[3] === 'content';
  return (requestMedia || responseMedia) && ['example', 'examples'].includes(key);
}

function sameElement(before, after, type, parts = []) {
  if (Array.isArray(before)) return Array.isArray(after) && before.length === after.length
    && before.every((item, i) => sameElement(item, after[i], type, [...parts, String(i)]));
  if (!object(before) || !object(after)) return isDeepStrictEqual(before, after);
  return Object.entries(before).every(([key, value]) => Object.hasOwn(after, key)
    && sameElement(value, after[key], type, [...parts, key]))
    && Object.keys(after).every((key) => Object.hasOwn(before, key) || allowAddition(type, parts, key));
}

function embeddedUses(element, useCases) {
  const value = element.type === 'openapi' ? element.value.operation : element.value;
  const fromTable = element.uses !== undefined;
  if (!fromTable && !Object.hasOwn(value, 'defined_in_uc') && !Object.hasOwn(value, 'used_by_ucs')) return null;
  const names = element.uses ?? [...(value.defined_in_uc === undefined ? [] : [value.defined_in_uc]),
    ...(value.used_by_ucs === undefined ? [] : rows(value.used_by_ucs, 'used_by_ucs'))];
  const ids = new Set();
  const unresolved = new Set();
  for (const name of names) {
    demand(nonempty(name), `契約が参照する機能名が空です: ${element.id}`);
    const normalized = name.trim().normalize('NFC');
    const exact = (ref) => [...useCases.values()].filter((uc) =>
      uc.uc_id === ref || [uc.business, uc.buc, uc.uc].join('/').normalize('NFC') === ref);
    const literal = exact(normalized);
    // 旧版は、機能のフルネームの直後に「(テストで起動: …)」などの補足も書く。
    const annotation = normalized.match(/^(.+?)\s*[(（][^()（）:：]+[:：][^()（）]+[)）]$/);
    let matches = literal.length || !annotation ? literal : exact(annotation[1]);
    if (fromTable && !matches.length) {
      matches = [...useCases.values()].filter((uc) => uc.uc?.trim().normalize('NFC') === normalized);
    }
    if (matches.length === 1) ids.add(matches[0].uc_id);
    else if (fromTable) unresolved.add(name);
    else demand(false, `契約が参照する機能を特定できません: ${element.id} → ${name}`);
  }
  return { ids, unresolved };
}

function referenceComparison(target) {
  const copies = new Map((target.has(PLANNED_CROSS_CUTTING) ? rows(json(target, PLANNED_CROSS_CUTTING), PLANNED_CROSS_CUTTING) : [])
    .filter((row) => row.action === 'copy').map((row) => [row.path, row.to]));
  const destinations = new Map([...copies.values()].map((file) => [file, file]));
  const rewrite = (value, file, map, exact) =>
    rewriteCopiedReferences(value, file, 'contracts/comparison.yaml', map, target, { exact, compare: true });
  return {
    copies,
    rewritePlanned: (value, file) => rewrite(value, file.slice(PLANNED.length + 1), copies, false),
    rewriteCurrent: (value, file) => rewrite(value, file, destinations, true),
  };
}

function contracts(source) {
  const { target } = source;
  const documentsOnly = source.kind === 'documents-only';
  for (const [file, tree] of contractPaths(source)) {
    demand(target.read(`${PLANNED}/${file}`).equals(tree.read(file)), `予定の契約が元と一致しません: ${file}`);
  }
  const catalog = documentsOnly ? new Map() : canonicalEntries(target);
  const comparison = documentsOnly ? {} : referenceComparison(target);
  const { old, canonical, residual } = inventory(source, { catalog, ...comparison });
  const doc = old.size || residual.size || target.has(PLANNED_TRANSFERS)
    ? json(target, PLANNED_TRANSFERS) : { elements: [], db_items: [] };
  const mapped = keyed(doc.elements, (row) => elementKey(row.type, row.id), PLANNED_TRANSFERS);
  const dbItems = keyed(doc.db_items, (row) => itemKey(row.file, row.pointer), '契約の項目の行き先');
  sameKeys(old, mapped, '契約の移管一覧');
  sameKeys(residual, dbItems, '契約の項目の行き先');
  if (documentsOnly) {
    demand(!target.has('contracts/contracts.json') && !target.has('contracts/uc-index.yaml')
      && [...mapped.values()].every((row) => row.status === 'planned'
        && !Object.hasOwn(row, 'canonical_id') && !Object.hasOwn(row, 'migration')),
    '文書だけの場合、乗り換え中に契約要素を正本へ移せません');
    for (const [key, row] of dbItems) {
      demand(Object.keys(row).length === 2, `文書だけの場合、契約の項目は元のファイルと項目だけを記録してください: ${key}`);
    }
  }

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
  const currentUses = new Set(currentRows.flatMap(({ slug, ...row }) => Object.entries(fields)
    .flatMap(([type, field]) => rows(row[field] ?? [], field).map((id) => JSON.stringify([type, id, slug])))));
  const expectedUses = new Set();
  const movedKeys = new Set();
  const migrations = new Set(migrationFiles(source));
  const missingUses = [];
  const unresolvedUses = [];
  const missingElements = [];
  const complete = (id) => source.status.get(id)?.state === 'completed';
  const oldRows = [...oldMappings.planned, ...oldMappings.completed];
  const explicit = new Set(oldMappings.explicit_pairs.map((pair) => JSON.stringify(pair)));
  const sourceUseCases = source.useCases.length ? new Map(source.useCases.map((uc) => [uc.uc_id, uc])) : useCases;
  const refers = (entry, type, id) => (types.get(entry.contract) || entry.contract) === type
    && (entry.element === id || (type === 'asyncapi' && old.get(elementKey(type, entry.element))?.messages?.includes(id)));
  for (const entry of oldRows) demand(old.has(elementKey(types.get(entry.contract) || entry.contract, entry.element)),
    `元の機能対応が未知の契約要素を指しています: ${entry.contract} → ${entry.element}`);
  for (const [key, element] of old) {
    const row = mapped.get(key);
    const ucIds = rows(row.uc_ids, `機能対応 ${key}`);
    demand(new Set(ucIds).size === ucIds.length && ucIds.every((id) => useCases.has(id)), `機能対応が不正です: ${key}`);
    const embedded = embeddedUses(element, sourceUseCases);
    const original = oldRows.filter((entry) => refers(entry, row.type, row.id)).map((entry) => entry.uc_id);
    const known = new Set([...original, ...(embedded?.ids || [])]);
    for (const id of known) demand(ucIds.includes(id), `旧版の機能対応がありません: ${key} → ${id}`);
    const unknown = ucIds.filter((id) => !known.has(id));
    demand(!unknown.some((id) => (embedded && !embedded.unresolved.size) || explicit.has(JSON.stringify([id, row.type]))),
      `元にない機能対応です: ${key}`);
    if (!embedded && !known.size && !ucIds.length) {
      missingElements.push({ type: row.type, id: row.id });
    }
    if (!embedded) for (const uc_id of unknown) missingUses.push({ type: row.type, id: row.id, uc_id });
    for (const name of embedded?.unresolved || []) unresolvedUses.push({ type: row.type, id: row.id, name });
    for (const id of ucIds.filter((id) => !complete(id))) {
      demand(useCases.get(id).status !== 'done' && inIndex(row.type, row.id, id),
        `未着手の機能との予定の対応がありません: ${key} → ${id}`);
    }
    if (row.status === 'planned') {
      demand(ucIds.length && ucIds.every((id) => !complete(id)), `未着手の機能だけが予定に残れます: ${key}`);
      continue;
    }
    demand(row.status === 'moved' && nonempty(row.canonical_id), `移した印がありません: ${key}`);
    const targetKey = elementKey(row.type, row.canonical_id);
    const next = canonical.get(targetKey);
    demand(next && !movedKeys.has(targetKey), `移管先がありませんか重複しています: ${key} → ${targetKey}`);
    demand(row.type !== 'asyncapi' || row.id === row.canonical_id, `正本の非同期要素に元の ID を保持してください: ${key}`);
    demand(sameElement(element.value, next.value, row.type)
      && isDeepStrictEqual(element.messages?.slice().sort(), next.messages?.slice().sort()),
    `予定と正本の要素が一致しません: ${key} → ${targetKey}`);
    if (row.type === 'rdb-schema') {
      demand(migrations.has(row.migration) && target.has(row.migration), `表を作る既存の移行ファイルがありません: ${key}`);
      const baseline = source.baseline.read(row.migration);
      demand(target.read(row.migration).equals(baseline), `既存の移行ファイルが変更されています: ${key} → ${row.migration}`);
      const tokens = baseline.toString('utf8').match(/[\p{L}\p{N}_]+/gu) || [];
      demand(tokens.includes(row.id), `移行ファイルに表の名前がありません: ${key} → ${row.migration}`);
    } else {
      demand(ucIds.some((id) => source.status.get(id)?.state === 'completed'),
        `完了済み機能が使う契約だけを移してください: ${key}`);
    }
    for (const id of ucIds.filter(complete)) {
      const slug = useCases.get(id).slug;
      const ids = next.messages ?? [row.canonical_id];
      const pairs = ids.map((item) => JSON.stringify([row.type, item, slug]));
      demand(pairs.length && pairs.every((pair) => currentUses.has(pair)),
        `正本に完了済み機能との対応がありません: ${key} → ${slug}`);
      for (const pair of pairs) expectedUses.add(pair);
    }
    movedKeys.add(targetKey);
  }
  for (const pair of currentUses) demand(expectedUses.has(pair), `移管一覧にない正本の機能対応です: ${pair}`);
  for (const entry of plannedRows) {
    const row = mapped.get(elementKey(types.get(entry.contract) || entry.contract, entry.element));
    demand(row?.uc_ids.includes(entry.uc_id) && !complete(entry.uc_id),
      `移管一覧にない予定の機能対応です: ${entry.contract} → ${entry.element} → ${entry.uc_id}`);
  }
  for (const key of canonical.keys()) demand(movedKeys.has(key), `正本の要素に移した印がありません: ${key}`);

  const adrItems = documentsOnly ? [] : verifyItemDestinations(target, residual, dbItems, catalog, comparison);
  return { moved: movedKeys.size, pending: old.size - movedKeys.size, db_items: residual.size, unmapped_db_items: 0,
    ...unchecked('contracts', { contract_uses: missingUses, contract_source_names: unresolvedUses, contract_elements_without_source: missingElements,
      db_adr_meaning: adrItems }) };
}

function verifyItemDestinations(target, residual, dbItems, catalog, comparison) {
  const adrItems = [];
  const planned = contractReader(target, PLANNED, comparison.rewritePlanned);
  const current = contractReader(target, 'contracts', comparison.rewriteCurrent);
  for (const [key, row] of dbItems) {
    demand(nonempty(row.to), `契約の項目の行き先がありません: ${key}`);
    demand(relative(row.to).startsWith('docs/adr/') || (row.to.startsWith('contracts/') && !row.to.startsWith(`${PLANNED}/`)),
      `契約の項目の行き先は正本の契約か決定の記録に指定してください: ${key}`);
    const marker = `${row.file}#${row.pointer}`;
    const origin = planned.at(row.file, row.pointer);
    const original = planned.expand(origin.value, origin.file);
    const { type, entry } = residual.get(key);
    const canonicalContract = catalog.get(type);
    const formatPointer = FORMAT_FIELDS[type]?.has(row.pointer);
    const formatField = row.file === entry && formatPointer;
    const structuredDestination = /^contracts\/(?!planned\/|generated\/).+\.(?:ya?ml|json)$/i.test(row.to)
      && typeof row.destination === 'string' && (!row.destination || row.destination.startsWith('/'));
    if (formatField) {
      if (canonicalContract) {
        demand(structuredDestination && row.destination
          && (row.to !== canonicalContract.entry || row.destination !== row.pointer),
        `入口の形式欄の元の値は正本の入口からたどれる別の欄に移してください: ${key}`);
      } else {
        demand(structuredDestination && row.destination,
          `入口の形式欄の元の値は正本の置き場の YAML・JSON の欄に移してください: ${key}`);
      }
    } else if (canonicalContract) {
      // 分割ファイルの同名欄は、入口の形式欄ではなく移管先のファイルで照合する。
      const slotFile = formatPointer && structuredDestination && canonicalContract.members.has(row.to)
        ? row.to : canonicalContract.entry;
      const slot = current.at(slotFile, row.pointer, true);
      demand(slot.value === undefined || isDeepStrictEqual(original, current.expand(slot.value, slot.file)),
        `正本の同じ欄の値が元と一致しません: ${key}`);
    }
    if (/^docs\/adr\/[^/]+\.md$/.test(row.to)) {
      const section = adrSection(target, row.to, row.destination);
      demand(nonempty(row.destination) && section !== undefined, `契約の項目の行き先の節が実在しません: ${key}`);
      demand(section.split(/\r?\n/).some((line) => line.trim() === `- 元の項目: \`${marker}\``),
        `契約の項目の行き先の節に元の項目がありません: ${key}`);
      adrItems.push({ from: marker, to: row.to, heading: row.destination });
    } else {
      const from = origin.file.slice(PLANNED.length + 1);
      if (/\.md$/i.test(row.to) && row.destination === 'copy') {
        const copy = typeof origin.value === 'string' && copiedReference(from, origin.value, comparison.copies);
        demand(copy?.to === row.to && !copy.fragment && target.has(row.to), `コピーした規約への参照が元と一致しません: ${key}`);
        continue;
      }
      demand(structuredDestination, `契約の項目の行き先の形式が不正です: ${key}`);
      demand(!canonicalContract || canonicalContract.members.has(row.to),
        `契約の項目の行き先を正本の入口からたどれません: ${key} → ${row.to}`);
      const next = current.at(row.to, row.destination);
      const value = current.expand(next.value, next.file);
      demand(isDeepStrictEqual(original, value), `契約の項目の行き先の値が元と一致しません: ${key}`);
    }
  }
  return adrItems;
}

function contractItems(target, base) {
  const files = base.list(PLANNED).filter((file) => ![PLANNED_TRANSFERS, PLANNED_INDEX, PLANNED_CROSS_CUTTING].includes(file));
  const prefixes = new Set(files.map((file) => /^contracts\/planned\/((?:.*?\/)?)specs\/latest\/_cross-cutting\//.exec(file)?.[1])
    .filter((prefix) => prefix !== undefined));
  demand(prefixes.size === 1, '比較元の予定の契約の置き場を特定できません');
  for (const file of files) {
    demand(target.read(file).equals(base.read(file)), `予定の契約が比較元と一致しません: ${file}`);
  }
  if (base.has(PLANNED_CROSS_CUTTING)) {
    demand(target.read(PLANNED_CROSS_CUTTING).equals(base.read(PLANNED_CROSS_CUTTING)), '規約のコピー先の表が比較元と一致しません');
  }
  const sources = files.map((file) => file.slice(PLANNED.length + 1));
  const specs = { list: (dir) => sources.filter((file) => file.startsWith(`${dir}/`)) };
  const [prefix] = prefixes;
  const { residual } = inventory({ target, specs, specPath: (file) => prefix + file }, { catalog: new Map() });
  const itemKeyOf = (row) => itemKey(row.file, row.pointer);
  const dbItems = keyed(json(target, PLANNED_TRANSFERS).db_items, itemKeyOf, '契約の項目の行き先');
  sameKeys(residual, dbItems, '契約の項目の行き先');
  const baseItems = keyed(json(base, PLANNED_TRANSFERS).db_items, itemKeyOf, '比較元の契約の項目');
  sameKeys(baseItems, dbItems, '比較元の契約の項目');
  const catalog = canonicalEntries(target);
  const adrItems = verifyItemDestinations(target, residual, dbItems, catalog, referenceComparison(target));
  return { db_items: residual.size, unmapped_db_items: 0, ...unchecked('contract-items', { db_adr_meaning: adrItems }) };
}

module.exports = { contracts, contractItems, inventory };
