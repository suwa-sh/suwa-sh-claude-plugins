'use strict';

const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { acceptanceIndex, ucAcceptance } = require('../../../d2-common/scripts/lib/acceptance');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { createHash } = require('node:crypto');
const { demand, relative, yaml, asYaml } = require('./io');
const { IMPL, REQUIREMENTS, SPEC_EVENT, resolveContractInput } = require('./source');
const { API, DATASTORE, contractFiles } = require('./contractShape');
const { parseLegacyYaml } = require('./legacyYaml');
const { parseBucTsv, ucId } = require('../../../d2-requirements/scripts/genUseCases');
const { kindOf } = require('../../../d2-contract/scripts/lib/contractKinds');

const REQUIREMENTS_OUT = 'docs/requirements/requirements.yaml';
const NFR_OUT = 'docs/nfr/nfr-grade.yaml';
const UC_OUT = 'docs/requirements/use-cases.yaml';
const PLANNED = 'contracts/planned';
const PLANNED_INDEX = `${PLANNED}/uc-index.yaml`;
const PLANNED_TRANSFERS = `${PLANNED}/transfers.json`;
const PLANNED_CROSS_CUTTING = `${PLANNED}/cross-cutting.json`;
const NFR = 'nfr/latest/nfr-grade.yaml';
const REQUIRED_DOCUMENTS = new Map([
  [REQUIREMENTS_OUT, REQUIREMENTS],
  ['docs/requirements/rdra/システム概要.json', 'rdra/latest/システム概要.json'],
  ['docs/requirements/rdra/BUC.tsv', 'rdra/latest/BUC.tsv'],
  [NFR_OUT, NFR],
]);
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const unique = (values) => [...new Set(values)];
const identity = ({ business, buc, uc }) => JSON.stringify([business, buc, uc].map((s) => s?.normalize('NFC')));
const contractPair = (ucId, type) => JSON.stringify([ucId, type]);
const contractTypes = (source) => new Map((source.config?.contracts || []).map(({ id, type }) => [id, type]));

function specCases(source) {
  const { specs, specPath } = source;
  const event = specPath(SPEC_EVENT);
  const data = specs.has(event) ? yaml(specs, event).use_cases : null;
  if (Array.isArray(data) && data.length
    && data.every((row) => ['business', 'buc', 'uc'].every((key) => typeof row?.[key] === 'string' && row[key]))) return data;
  return parseBucTsv(specs.read(specPath('rdra/latest/BUC.tsv')).toString('utf8'));
}

function specCaseIds(entries) {
  const keys = entries.map(identity);
  const id = (key, length) => ucId(JSON.parse(key), length);
  const length = new Set(keys.map((key) => id(key, 8))).size === keys.length ? 8 : 12;
  return new Map(keys.map((key) => [key, id(key, length)]));
}

function implementedSpecIds(source, detail) {
  if (Array.isArray(detail.usdm) && detail.usdm.every((item) => typeof item?.spec_id === 'string')) return unique(detail.usdm.map((item) => item.spec_id));
  const dir = [detail.business, detail.buc, detail.uc].map(relative).join('/');
  const file = source.specPath(`specs/latest/${dir}/spec.md`);
  const text = source.specs.read(file).toString('utf8');
  const section = text.split(/^##\s+関連\s*USDM\s*$/m)[1]?.split(/^##\s/m)[0];
  demand(section, `機能が実現する仕様の対応表がありません: ${file}`);
  return unique([...section.matchAll(/^\|\s*`?REQ-\d{3}`?\s*\|\s*`?(SPEC-\d{3}-\d{2})`?\s*\|/gm)].map((m) => m[1]));
}

function documentPaths(source) {
  const { specs, specPath } = source;
  const missing = missingDocuments(source);
  demand(!missing.length, missing.join('、'));
  const rdra = specPath('rdra/latest');
  return new Map([
    [REQUIREMENTS_OUT, specPath(REQUIREMENTS)],
    ...specs.list(rdra).filter((file) => {
      const rel = file.slice(rdra.length + 1);
      return !rel.includes('/') && (/\.tsv$/.test(rel) || ['システム概要.json', '関連データ.txt', 'ZeroOne.txt'].includes(rel));
    }).map((file) => [`docs/requirements/rdra/${path.posix.basename(file)}`, file]),
    [NFR_OUT, specPath(NFR)],
  ]);
}

function missingDocuments(source, target = null) {
  return [...REQUIRED_DOCUMENTS].flatMap(([out, input]) => {
    const file = source.specPath(input);
    if (!source.specs.has(file)) return [`復旧用のコミットから必須の文書を読めません: ${file}`];
    return target && !target.has(out) ? [`写しに必須の文書がありません: ${out}`] : [];
  });
}

function nfrMetrics(data) {
  const metrics = new Map();
  for (const cat of data.categories) for (const sub of cat.subcategories || []) {
    for (const item of sub.items || []) for (const metric of item.metrics || []) {
      demand(!metrics.has(metric.id), `非機能の項目が重複しています: ${metric.id}`);
      metrics.set(metric.id, { grade: metric.grade, reason: metric.reason });
    }
  }
  return metrics;
}

function useCaseData(source) {
  const requirements = yaml(source.specs, source.specPath(REQUIREMENTS));
  const entries = specCases(source);
  const byName = new Map(entries.map((uc) => [identity(uc), uc]));
  const rdra = parseBucTsv(source.specs.read(source.specPath('rdra/latest/BUC.tsv')).toString('utf8'));
  const actorByName = new Map(rdra.map((uc) => [identity(uc), [...uc.actors]]));
  const missing = { english_names: [], unconfirmed_acceptance: [], specifications: [] };
  const useCases = source.useCases.map((old) => {
    const { uc_id, business, buc, uc, tiers } = old;
    const key = identity(old);
    const detail = byName.get(key);
    demand(detail, `仕様との対応を読めません: ${uc_id}`);
    const spec_ids = implementedSpecIds(source, detail);
    const acceptance_ids = old.atdd_scenarios;
    const done = source.status.get(uc_id)?.state === 'completed';
    const slug = old.branch_slug || `uc-${uc_id}`;
    demand(slugPattern.test(slug), `機能の英語 slug が不正です: ${uc_id}`);
    if (!old.branch_slug || !old.uc_english_name) missing.english_names.push({ uc_id, uc, slug });
    if (!acceptance_ids.length && !old.atdd_confirmed) missing.unconfirmed_acceptance.push({ uc_id, uc });
    const zero = !acceptance_ids.length && old.atdd_confirmed;
    if (!spec_ids.length) missing.specifications.push({ uc_id, uc });
    return {
      uc_id, business, buc, uc, slug, uc_english_name: old.uc_english_name,
      tiers, spec_ids, acceptance_ids,
      no_acceptance_reason: zero ? old.no_acceptance_reason || '旧版の機能一覧で受入基準が 0 件と確定済み。' : undefined,
      no_spec_reason: !spec_ids.length && !zero && !done ? '旧版の仕様に対応する仕様 ID が未記載。' : undefined,
      actors: actorByName.get(key) || [],
      status: done ? 'done' : !spec_ids.length && !zero ? 'blocked' : 'planned',
    };
  });
  demand(new Set(useCases.map((uc) => uc.uc_id)).size === useCases.length, '機能 ID が重複しています');
  demand(new Set(useCases.map((uc) => uc.slug)).size === useCases.length, '機能の slug が重複しています');
  return { doc: { version: '1.0', system_name: requirements.system_name, use_cases: useCases }, missing };
}

function targetUseCases(source, { allowIncomplete = false } = {}) {
  const { doc, missing } = useCaseData(source);
  const actual = parseYaml(source.target.read(UC_OUT).toString('utf8')).use_cases;
  demand(Array.isArray(actual) && actual.length === doc.use_cases.length, '機能の一覧の件数が一致しません');
  const requirements = acceptanceIndex(yaml(source.specs, source.specPath(REQUIREMENTS)));
  const english = new Set(missing.english_names.map(({ uc_id }) => uc_id));
  const acceptance = new Set(missing.unconfirmed_acceptance.map(({ uc_id }) => uc_id));
  const asSet = (values) => [...new Set(values)].sort();
  const nonempty = (value) => typeof value === 'string' && Boolean(value.trim());
  for (const [i, expected] of doc.use_cases.entries()) {
    const uc = actual[i];
    const old = source.useCases[i];
    const fixed = ['uc_id', 'business', 'buc', 'uc', 'status', 'tiers', 'no_spec_reason'];
    if (!english.has(expected.uc_id) || old.branch_slug) fixed.push('slug');
    if (!english.has(expected.uc_id) || old.uc_english_name) fixed.push('uc_english_name');
    if (!acceptance.has(expected.uc_id)) fixed.push('no_acceptance_reason');
    for (const key of fixed) {
      demand(isDeepStrictEqual(uc?.[key], expected[key]), `機能の ${key} が一致しません: ${expected.uc_id}`);
    }
    for (const key of ['spec_ids', 'actors', 'acceptance_ids']) {
      demand(Array.isArray(uc[key]), `機能の ${key} がありません: ${expected.uc_id}`);
      if (key === 'acceptance_ids' && acceptance.has(expected.uc_id)) continue;
      demand(isDeepStrictEqual(asSet(uc[key]), asSet(expected[key])), `機能の ${key} が一致しません: ${expected.uc_id}`);
    }
    demand(typeof uc.slug === 'string' && slugPattern.test(uc.slug), `機能の slug が不正です: ${expected.uc_id}`);
    if (english.has(expected.uc_id)) {
      demand(nonempty(uc.uc_english_name) || (allowIncomplete && uc.uc_english_name === expected.uc_english_name),
        `未確定の機能の英語名を補ってください: ${expected.uc_id}`);
      if (!old.branch_slug && !allowIncomplete) demand(uc.slug !== expected.slug, `仮の slug を確定してください: ${expected.uc_id}`);
    }
    if (acceptance.has(expected.uc_id)) {
      if (uc.acceptance_ids.length) {
        const { items } = ucAcceptance(uc, requirements);
        demand(!uc.no_acceptance_reason && items.length === uc.acceptance_ids.length
          && items.every(({ id, text }, index) => text !== null && id === uc.acceptance_ids[index]),
        `補った受入基準が不正です: ${expected.uc_id}`);
      } else {
        demand(nonempty(uc.no_acceptance_reason) || (allowIncomplete && uc.no_acceptance_reason === undefined),
          `受入基準が 0 件の理由を補ってください: ${expected.uc_id}`);
      }
    }
  }
  demand(new Set(actual.map(({ slug }) => slug)).size === actual.length, '機能の slug が重複しています');
  return actual;
}

function contractEntries(source) {
  const entries = new Map();
  const { specs, specPath, config } = source;
  const add = (type, file, tree) => {
    const previous = entries.get(type);
    demand(!previous || (previous.file === file && previous.tree === tree), `同じ種類の契約入口が複数あります: ${type}`);
    entries.set(type, { file, tree });
  };
  for (const file of specs.list(specPath(API))) {
    const name = file.slice(specPath(API).length + 1);
    const api = name.match(/^(?:(openapi|asyncapi)\/)?(openapi|asyncapi)\.ya?ml$/);
    if (api && (!api[1] || api[1] === api[2])) add(api[2], file, specs);
    if (/^cli-command(?:-contract)?\.ya?ml$/.test(name)) add('cli-command', file, specs);
  }
  for (const file of specs.list(specPath(DATASTORE))) {
    const name = file.slice(specPath(DATASTORE).length + 1);
    const db = name.match(/^(rdb|kvs|object-storage)-schema\.ya?ml$/);
    if (db) add(`${db[1]}-schema`, file, specs);
  }
  for (const { source: declaration, id, type } of config?.contracts || []) {
    const input = typeof declaration === 'string' ? declaration : declaration?.path;
    demand(typeof input === 'string', `契約の入力パスがありません: ${id}`);
    const { file, tree } = resolveContractInput(source, input);
    add(type, file, tree);
  }
  return entries;
}

function splitContractFiles(source) {
  const { specs, specPath } = source;
  const api = specPath(API);
  const datastore = specPath(DATASTORE);
  const files = new Map();
  for (const file of specs.list(api)) {
    const name = file.slice(api.length + 1);
    const kind = /^(openapi|asyncapi)\//.exec(name)?.[1];
    if (kind || /^(?:generated\/|contracts\.json$|\.contracts-build\.json$)/.test(name)) {
      files.set(file, kind ?? /^generated\/(openapi|asyncapi)[./]/.exec(name)?.[1]);
    }
  }
  for (const file of specs.list(datastore)) {
    if (/^(?:domains\/|generated\/)/.test(file.slice(datastore.length + 1))) files.set(file, 'rdb-schema');
  }
  return files;
}

function contractOwnership(source) {
  const ownership = new Map();
  function collect(type, file, tree, fromEntry = false) {
    if (ownership.get(file)?.tree === tree && ownership.get(file).types.has(type)) return;
    for (const member of contractFiles(tree, file, type)) {
      if (!ownership.has(member)) ownership.set(member, { tree, types: new Set(), entryTypes: new Set() });
      const owner = ownership.get(member);
      demand(owner.tree === tree, `契約の参照先が複数の置き場にあります: ${member}`);
      if (type) owner.types.add(type);
      if (fromEntry) owner.entryTypes.add(type);
    }
  }
  for (const [type, { file, tree }] of contractEntries(source)) collect(type, file, tree, true);
  for (const [file, type] of splitContractFiles(source)) collect(type, file, source.specs);
  return ownership;
}

function contractPaths(source, ownership = contractOwnership(source)) {
  return new Map([...ownership].map(([file, { tree }]) => [file, tree]));
}

function plannedMappings(source) {
  const rows = { planned: [], completed: [] };
  const explicit = new Set();
  const types = contractTypes(source);
  const apiKinds = ['openapi', 'asyncapi'];
  function put(row) {
    const group = source.status.get(row.uc_id)?.state === 'completed' ? 'completed' : 'planned';
    rows[group].push(row);
  }
  for (const uc of source.useCases) {
    const elements = uc.contract_elements;
    if (elements === undefined) continue;
    demand(Array.isArray(elements), `contract_elements は配列が必要です: ${uc.uc_id}`);
    if (!elements.length) for (const type of types.values()) explicit.add(contractPair(uc.uc_id, type));
    for (const entry of elements) {
      demand(typeof entry.contract === 'string' && entry.contract && typeof entry.element === 'string' && entry.element,
        `契約 ID と要素 ID が必要です: ${uc.uc_id}`);
      const type = types.get(entry.contract) || entry.contract;
      demand(kindOf(type), `契約の種類を照合できません: ${uc.uc_id}/${entry.contract}`);
      explicit.add(contractPair(uc.uc_id, type));
      put({ uc_id: uc.uc_id, contract: entry.contract, element: entry.element });
    }
  }
  const catalog = source.specPath(`${API}/contracts.json`);
  const suppliedCatalog = source.specs.has(catalog);
  const entries = suppliedCatalog ? yaml(source.specs, catalog)?.use_cases : [];
  demand(Array.isArray(entries), `API カタログの use_cases を読めません: ${catalog}`);
  if (suppliedCatalog) {
    const useCasesByName = new Map(source.useCases.map((uc) => [identity(uc), uc]));
    const names = specCaseIds(specCases(source));
    const declarations = new Map([...types].map(([id, type]) => [type, id]));
    const seen = new Set();
    for (const entry of entries) {
      const key = identity(entry);
      const uc = useCasesByName.get(key);
      const uc_id = uc?.uc_id || names.get(key);
      demand(uc_id, `契約カタログが未知の機能を参照しています: ${entry.uc}`);
      demand(!seen.has(uc_id), `API カタログで機能が重複しています: ${entry.uc}`);
      seen.add(uc_id);
      const catalogKinds = apiKinds.filter((type) => !explicit.has(contractPair(uc_id, type)));
      for (const type of catalogKinds) explicit.add(contractPair(uc_id, type));
      for (const role of ['provides', 'consumes']) {
        demand(Array.isArray(entry[role]), `API カタログの ${role} を読めません: ${entry.uc}`);
        for (const operation of entry[role]) {
          const { kind, operation_id: element, tier } = operation;
          demand(apiKinds.includes(kind) && typeof element === 'string' && element && typeof tier === 'string' && tier,
            `契約要素が不正です: ${entry.uc}`);
          if (!catalogKinds.includes(kind)) continue;
          put({ uc_id, contract: declarations.get(kind) || kind, element, role, tier });
        }
      }
    }
  }
  return {
    supplied: suppliedCatalog || source.useCases.some((uc) => Object.hasOwn(uc, 'contract_elements')),
    explicit_pairs: [...explicit].sort().map((key) => JSON.parse(key)),
    planned: [...new Map(rows.planned.map((row) => [JSON.stringify(row), row])).values()],
    completed: [...new Map(rows.completed.map((row) => [JSON.stringify(row), row])).values()],
  };
}

function plannedFiles(source) {
  const mappings = plannedMappings(source);
  const entries = [...contractPaths(source)].map(([file, tree]) => [`${PLANNED}/${file}`, tree.read(file)]);
  if (mappings.supplied) entries.push([PLANNED_INDEX, asYaml({ version: '1.0', mappings: mappings.planned })]);
  return { files: new Map(entries), mappings };
}

const closed = /^(?:closed|resolved|adopted|rejected|done|superseded|withdrawn|applied|反映済み|解決済み|却下|採用済み)$/i;
function issueState(text) {
  return /^(?:[-*]\s+)?(?:\*\*)?(?:status|ステータス)(?:\*\*)?\s*[:：](?:\*\*)?\s*([^\s]+)/im.exec(text)?.[1];
}

function closedFeedback(source) {
  const closedRequests = new Set();
  const runs = source.specPath('pipeline/feedback-runs');
  const files = source.specs.list(runs).filter((file) => file.endsWith('/result.json'));
  for (const file of files) {
    const result = JSON.parse(source.specs.read(file).toString('utf8'));
    if (result.schema_version !== 'distillery.feedback-result/v1' || result.status !== 'completed') continue;
    const byRequest = new Map();
    for (const unit of result.work_units || []) {
      const id = unit.work_unit_id?.split('#')[0];
      if (!id) continue;
      byRequest.set(id, [...(byRequest.get(id) || []), unit.disposition]);
    }
    for (const [id, dispositions] of byRequest) {
      if (dispositions.every((value) => ['applied', 'merged', 'rejected'].includes(value))) {
        closedRequests.add(`${result.feedback_request_id}#${id}`);
      }
    }
  }
  return closedRequests;
}

function issueData(source) {
  const result = [];
  const add = (file, { title, text, id = '', step = 'requirements', uc, created }) => {
    if (closed.test(issueState(text) || '')) return;
    const hash = createHash('sha256').update(`${file}#${id}`).digest('hex').slice(0, 16);
    const header = { kind: 'upstream', target_step: step, title, from_uc: uc?.branch_slug || 'adoption',
      status: 'open', created: created || undefined, legacy_source: `${file}${id ? `#${id}` : ''}` };
    result.push([`docs/feedback/adopt-${hash}.md`, `---\n${asYaml(header)}---\n\n${text.trim()}\n`]);
  };
  const todo = source.specPath('todo.md');
  if (source.specs.has(todo)) {
    const text = source.specs.read(todo).toString('utf8');
    const headings = [...text.matchAll(/^###\s+([A-Z][A-Z0-9]+-[\w-]+)\s*[:：]\s*(.+)\r?$/gm)];
    headings.forEach((heading, i) => add(todo, {
      id: heading[1], title: heading[2], text: text.slice(heading.index, headings[i + 1]?.index).split(/^##\s/m)[0],
      step: /NFR|Arch|設計/.test(text.slice(heading.index, headings[i + 1]?.index).match(/\*\*種別\*\*:\s*(.*)/)?.[1] || '') ? 'decide' : 'requirements',
      created: [...text.slice(0, heading.index).matchAll(/^## (\d{4}-\d{2}-\d{2})/gm)].at(-1)?.[1],
    }));
  }
  const implFiles = source.original.list(IMPL).filter((file) =>
    /^docs\/impl\/latest\/[^/]+\/(?:issues\/[^/]+|feedback-requests\/[^/]+|feedback\/draft)\.md$/.test(file));
  const pipelineFiles = source.specs.list(source.specPath('pipeline/feedback-requests')).filter((file) => file.endsWith('.md'));
  const requests = [];
  const byFeedbackId = new Set();
  for (const [file, tree] of [
    ...implFiles.map((file) => [file, source.original]), ...pipelineFiles.map((file) => [file, source.specs]),
  ]) {
    const raw = tree.read(file).toString('utf8');
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(raw);
    const meta = front ? parseLegacyYaml(front[1], source.target.root) : {};
    const text = front ? raw.slice(front[0].length) : raw;
    const uc = source.useCases.find((uc) => uc.uc_id === meta.uc_id || file.startsWith(`${IMPL}/${uc.uc_id}/`));
    if (closed.test(meta.status || '')) continue;
    const timestamp = /\/(\d{4})(\d\d)(\d\d)_/.exec(file);
    const created = meta.created_at || (timestamp && timestamp.slice(1).join('-'));
    if (file.includes('/issues/')) add(file, {
      title: /^#\s+(.+)/m.exec(text)?.[1] || path.basename(file), text, uc, created,
      step: meta.target_step || 'requirements',
    });
    else if (!meta.feedback_id || !byFeedbackId.has(meta.feedback_id)) {
      if (meta.feedback_id) byFeedbackId.add(meta.feedback_id);
      requests.push({ file, text, meta, uc, created });
    }
  }
  const superseded = new Set(requests.flatMap(({ meta }) => meta.supersedes || []));
  const executed = closedFeedback(source);
  for (const { file, text, meta, uc, created } of requests) {
    if (superseded.has(meta.feedback_id)) continue;
    const headings = [...text.matchAll(/^##\s+(CR-[\w-]+)(?:\s*[:：]\s*|\s+)?(.*)\r?$/gm)];
    if (!headings.length) add(file, { title: /^#\s+(.+)/m.exec(text)?.[1] || path.basename(file), text, uc, created });
    headings.forEach((heading, i) => {
      if (!executed.has(`${meta.feedback_id}#${heading[1]}`)) add(file, {
        id: heading[1], title: heading[2] || heading[1], text: text.slice(heading.index, headings[i + 1]?.index), uc, created,
      });
    });
  }
  return new Map(result);
}

module.exports = { REQUIREMENTS_OUT, NFR_OUT, UC_OUT, PLANNED, PLANNED_INDEX, PLANNED_TRANSFERS, PLANNED_CROSS_CUTTING,
  NFR, documentPaths, specCaseIds, specCases,
  nfrMetrics, useCaseData, targetUseCases, contractPaths, contractOwnership, plannedMappings, plannedFiles, issueData, unique, contractPair,
  contractTypes, contractEntries, missingDocuments };
