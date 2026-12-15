'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const { demand, disk, rootDir, inside, locate, lstat, relative, optionalYaml, yaml, snapshot } = require('./io');
const shapes = require('./current-shape.json');

const IMPL = 'docs/impl/latest';
const REQUIREMENTS = 'usdm/latest/requirements.yaml';
const SPEC_EVENT = 'specs/latest/spec-event.yaml';
const API = 'specs/latest/_cross-cutting/api';
const LEGACY_DOMAINS = [
  'usdm', 'rdra', 'nfr', 'arch', 'specs', 'design', 'harvest', 'pipeline', 'impl', '_indexes', 'dev-rules',
];
const legacyPath = (file, prefix = 'docs') => {
  const domain = prefix ? file.startsWith(`${prefix}/`) && file.slice(prefix.length + 1) : file;
  if (!domain) return false;
  if (domain === 'todo.md') return true;
  const [first, second] = domain.split('/');
  if (!LEGACY_DOMAINS.includes(first) || !second) return false;
  if (['design', 'nfr', 'rdra'].includes(first)) return ['events', 'latest', '.work'].includes(second);
  return true;
};

function specPrefix(tree, preferred) {
  return [preferred, 'docs', ''].filter((value) => value !== undefined)
    .find((prefix) => tree.has(path.posix.join(prefix, REQUIREMENTS)));
}

function openSource(opts) {
  const root = rootDir(opts.repo);
  const target = disk(root);
  const baseline = opts.ref ? snapshot(root, opts.ref) : null;
  const original = baseline || target;
  const config = optionalYaml(original, `${IMPL}/impl-config.yaml`);
  let specs = original;
  let preferred;
  const input = opts.source ?? config?.specs_root;
  if (input !== undefined) {
    const absolute = path.resolve(opts.source === undefined ? root : process.cwd(), input);
    const relativeRoot = path.relative(root, absolute);
    if (inside(root, absolute)) {
      preferred = relativeRoot;
      if (relativeRoot) locate(root, relativeRoot);
    } else {
      const sourceRoot = rootDir(absolute);
      demand(!inside(sourceRoot, root) && !inside(root, sourceRoot), '仕様の置き場と実装リポの実体が重なっています');
      specs = disk(sourceRoot);
    }
    if (preferred !== undefined) {
      const candidates = [preferred, path.posix.join(preferred, 'docs')];
      preferred = candidates.find((prefix) => specs.has(path.posix.join(prefix, REQUIREMENTS)));
      demand(preferred !== undefined, `指定された仕様の置き場を読めません: ${input}`);
    }
  } else {
    preferred = 'docs';
  }
  const prefix = specPrefix(specs, preferred);
  demand(prefix !== undefined && (input !== undefined || prefix === 'docs'),
    '旧版の要求を読めません。仕様の置き場を --source で指定してください。古い形には dist-migre を先に実行してください');
  const specPath = (file) => path.posix.join(prefix, file);
  const map = optionalYaml(original, `${IMPL}/uc-map.yaml`);
  const useCases = Array.isArray(map?.use_cases) ? map.use_cases : [];
  const status = new Map(useCases.map((uc) => {
    const id = relative(String(uc.uc_id));
    demand(!id.includes('/'), `機能 ID が不正です: ${id}`);
    return [id, optionalYaml(original, `${IMPL}/${id}/status.yaml`)];
  }));
  return { target, original, baseline, specs, prefix, specPath, config, map, useCases, status,
    kind: [...status.values()].some((s) => s?.state === 'completed') ? 'implemented'
      : config || map ? 'prepared' : 'documents-only' };
}

const typeTests = {
  array: Array.isArray,
  'optional-array': (v) => v === undefined || Array.isArray(v),
  'api-summary': (v) => v === 'distillery.api-summary/v2',
  'uc-id': (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:[a-f0-9]{4})?$/.test(v),
  sha256: (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v),
  missing: (v) => v === undefined,
  'nonempty-array': (v) => Array.isArray(v) && v.length > 0,
  object: (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v)),
  boolean: (v) => typeof v === 'boolean',
  string: (v) => typeof v === 'string' && Boolean(v),
};

function matches(value, parts, test, optionalParent) {
  if (!parts.length) return test(value);
  const [head, ...rest] = parts;
  if (head === '*') return (optionalParent && value === undefined)
    || (Array.isArray(value) && value.every((v) => matches(v, rest, test, optionalParent)));
  return matches(value?.[head], rest, test, optionalParent);
}

function isSplit(source, kind) {
  return source.specs.has(source.specPath(`${API}/${kind}/${kind}.yaml`));
}

function shapeErrors(source, scope, attempt = null) {
  const cache = new Map();
  const conditions = {
    contracts: Array.isArray(source.config?.contracts) && source.config.contracts.length,
    'split-openapi': isSplit(source, 'openapi'),
    'split-asyncapi': isSplit(source, 'asyncapi'),
  };
  conditions['split-api'] = conditions['split-openapi'] || conditions['split-asyncapi'];
  const errors = shapes.filter((rule) => rule.scope === scope && (!rule.when || conditions[rule.when])).flatMap((rule) => {
    const file = scope === 'spec' ? source.specPath(rule.file)
      : scope === 'impl' ? `${IMPL}/${rule.file}`
        : `${attempt.dir}/${rule.file.replace('<tier>', attempt.tier || '')}`;
    const tree = ['spec', 'summary'].includes(scope) ? source.specs : source.original;
    const error = `${file}${rule.field ? ` の ${rule.field}` : ''} (${rule.guide})`;
    if (!tree.has(file)) return [error];
    if (rule.type === 'file') return [];
    if (!cache.has(file)) cache.set(file, yaml(tree, file));
    return matches(cache.get(file), rule.field?.split('.') || [], typeTests[rule.type], rule.optionalParent) ? [] : [error];
  });
  if (scope === 'spec' && !errors.length && conditions['split-api']) {
    const event = cache.get(source.specPath(SPEC_EVENT));
    for (const uc of event.use_cases) {
      const dir = source.specPath(`specs/latest/${[uc.business, uc.buc, uc.uc].map(relative).join('/')}`);
      errors.push(...shapeErrors(source, 'summary', { dir }));
    }
  }
  return errors;
}

// 旧版 bootstrap が配った原本の指紋。改訂済みのローカルルールは保存する。
const devRules = {
  'coding-rules.md': '0b59d4488e5d85ab223210291cc8b697c7071f26200fb0e2b2c56219f0833391',
  'test-strategy.md': 'c56e4d4391bc45196750483c3481b342caf8bb65c6bf304e6f72fdf0f5b4cdfb',
  'tier-rules.md': '5b277cb22e180c5443fe6ed1396edd3f9b0c6894c5480a33da8d94aa560e5878',
};

function implementationPath(source, file) {
  const tree = source.original;
  if (file.startsWith('docs/dev-rules/')) {
    const expected = devRules[file.slice('docs/dev-rules/'.length)];
    return Boolean(expected && tree.has(file) && createHash('sha256').update(tree.read(file)).digest('hex') === expected);
  }
  if (!source.config || !source.map || !file.startsWith('docs/impl/') || !tree.has(file)) return false;
  const rest = file.slice('docs/impl/'.length);
  if (/^latest\/(?:impl-config|uc-map|contracts\.lock|bootstrap\.done)\.yaml$/.test(rest)) return true;
  const event = /^events\/([^/]+)\/event\.yaml$/.exec(rest);
  if (event) {
    const data = yaml(tree, file);
    return data?.event_id === event[1] && typeof data.type === 'string' && Boolean(data.type);
  }
  const record = /^latest\/([a-f0-9]{8}(?:[a-f0-9]{4})?)\/(.+)$/.exec(rest);
  if (!record || !source.status.get(record[1])?.state) return false;
  const name = record[2];
  return /^(?:status|input-manifest)\.yaml$/.test(name)
    || /^(?:(?:stages|invalidated\/[^/]+)(?:\/stages)?\/)(?:attempt-\d+\/)?S[1-9][\w.-]*\.(?:done|assumptions|findings)\.yaml$/.test(name);
}

function removalPaths(source, files) {
  const specInTarget = source.specs.root === source.target.root;
  return files.filter((file) => {
    if (file.startsWith('docs/impl/') || file.startsWith('docs/dev-rules/')) return implementationPath(source, file);
    return specInTarget && legacyPath(file, source.prefix);
  });
}

module.exports = { IMPL, REQUIREMENTS, SPEC_EVENT, API, openSource, shapeErrors, removalPaths, legacyPath };
