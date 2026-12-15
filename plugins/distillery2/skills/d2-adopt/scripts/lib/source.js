'use strict';

const { legacyYamlParser } = require('./legacyYaml');

const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { demand, disk, rootDir, gitRoot, inside, locate, lstat, relative, optionalYaml, yaml, snapshot } = require('./io');
const shapes = require('./current-shape.json');
const { API, DATASTORE, splitApiErrors, rdbShapeErrors } = require('./contractShape');

const IMPL = 'docs/impl/latest';
const REQUIREMENTS = 'usdm/latest/requirements.yaml';
const SPEC_EVENT = 'specs/latest/spec-event.yaml';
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

function sourceLocation(root, absolute) {
  // /var など外側の別名は実体に直し、リポの中へ入った後は locate でリンクを拒む。
  let current = path.parse(absolute).root;
  const parts = absolute.slice(current.length).split(path.sep).filter(Boolean);
  while (parts.length && !inside(root, current)) {
    const next = path.join(current, parts.shift());
    current = lstat(next) ? rootDir(next) : next;
    demand(!inside(root, current) || current === root, '仕様の置き場と実装リポの実体が重なっています');
  }
  return parts.length ? locate(current, parts.join('/')) : current;
}

function openSource(opts) {
  const root = rootDir(opts.repo);
  legacyYamlParser(root);
  const target = disk(root);
  const baseline = opts.ref ? snapshot(root, opts.ref) : null;
  const original = baseline || disk(root, { tracked: true });
  const config = optionalYaml(original, `${IMPL}/impl-config.yaml`);
  let specs = original;
  let preferred;
  const input = opts.source ?? config?.specs_root;
  if (input !== undefined) {
    const absolute = sourceLocation(root, path.resolve(opts.source === undefined ? root : process.cwd(), input));
    const relativeRoot = path.relative(root, absolute);
    if (inside(root, absolute)) {
      const top = gitRoot(absolute);
      if (top && top !== root) {
        specs = disk(top, { tracked: true });
        preferred = path.relative(top, absolute);
      } else preferred = relativeRoot;
    } else {
      const sourceRoot = rootDir(absolute);
      demand(!inside(sourceRoot, root) && !inside(root, sourceRoot), '仕様の置き場と実装リポの実体が重なっています');
      specs = disk(sourceRoot, { tracked: true });
    }
    if (preferred !== undefined) {
      const candidates = [preferred, path.posix.join(preferred, 'docs')];
      preferred = candidates.find((prefix) => specs.has(path.posix.join(prefix, REQUIREMENTS)));
      demand(preferred !== undefined, `指定された仕様の置き場の復旧用コミットから必須の要求を読めません: ${input} (${REQUIREMENTS})`);
    }
  } else {
    preferred = 'docs';
  }
  const prefix = specPrefix(specs, preferred);
  demand(prefix !== undefined && (input !== undefined || prefix === 'docs'),
    `復旧用コミットから必須の要求を読めません (${REQUIREMENTS})。仕様の置き場を --source で指定してください。古い形には dist-migre を先に実行してください`);
  const specPath = (file) => path.posix.join(prefix, file);
  specs.yamlCwd = root;
  const specRepo = gitRoot(path.join(specs.root, prefix)) || specs.root;
  if (specRepo !== root && inside(root, specRepo)) target.readOnlyRoot = specRepo;
  const map = optionalYaml(original, `${IMPL}/uc-map.yaml`);
  const useCases = Array.isArray(map?.use_cases) ? map.use_cases : [];
  const status = new Map(useCases.map((uc) => {
    const id = relative(String(uc.uc_id));
    demand(!id.includes('/'), `機能 ID が不正です: ${id}`);
    return [id, optionalYaml(original, `${IMPL}/${id}/status.yaml`)];
  }));
  return { target, original, baseline, specs, specRepo, prefix, specPath, config, map, useCases, status,
    kind: [...status.values()].some((s) => s?.state === 'completed') ? 'implemented'
      : config || map ? 'prepared' : 'documents-only' };
}

const typeTests = {
  array: Array.isArray,
  'lock-version': (v) => v === '1.1',
  'read-set': (v) => ['none', 'scope', 'full'].includes(v),
  'audience': (v) => ['provider', 'consumers', 'both'].includes(v),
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

function shapeErrors(source, scope, attempt = null) {
  const cache = new Map();
  const conditions = { contracts: Array.isArray(source.config?.contracts) && source.config.contracts.length };
  const rules = shapes.filter((rule) => rule.scope === scope && (!rule.when || conditions[rule.when]));
  const errors = rules.filter((rule) => !rule.check).flatMap((rule) => {
    const file = scope === 'spec' ? source.specPath(rule.file)
      : scope === 'impl' ? `${IMPL}/${rule.file}`
        : `${attempt.dir}/${rule.file.replace('<tier>', attempt.tier || '')}`;
    const tree = scope === 'spec' ? source.specs : source.original;
    const error = `${file}${rule.field ? ` の ${rule.field}` : ''} (${rule.guide})`;
    if (!tree.has(file)) return [error];
    if (rule.type === 'file') return [];
    if (!cache.has(file)) cache.set(file, yaml(tree, file));
    return matches(cache.get(file), rule.field?.split('.') || [], typeTests[rule.type], rule.optionalParent) ? [] : [error];
  });
  if (!errors.length) {
    const checks = { 'split-api': splitApiErrors, 'split-rdb': rdbShapeErrors,
      'contract-lock': contractLockErrors, 'scenario-name': scenarioNameErrors };
    for (const { check } of rules.filter((rule) => rule.check)) errors.push(...checks[check](source));
  }
  return errors;
}

function contractInputCandidates(source, input) {
  const { specs, specPath, original } = source;
  demand(typeof input === 'string', '契約の入力パスがありません');
  const file = relative(input.replace(/^\.\//, ''));
  return [...new Set([file, specPath(file), file.replace(/^docs\//, '')])]
    .map((candidate) => ({ file: candidate, tree: specs })).concat({ file, tree: original });
}

function resolveContractInput(source, input) {
  const match = contractInputCandidates(source, input).find(({ file, tree }) => tree.has(file));
  demand(match, `契約の入力を読めません: ${input}`);
  return match;
}

function contractLockErrors(source) {
  const declared = source.config?.contracts;
  if (!Array.isArray(declared)) return [];
  const lock = optionalYaml(source.original, `${IMPL}/contracts.lock.yaml`);
  if (!declared.length && !lock) return [];
  const entries = lock?.contracts;
  if (!Array.isArray(entries) || entries.length !== declared.length
    || new Set(entries.map((entry) => entry?.id)).size !== entries.length) {
    return ['契約宣言と lock の ID の集合が一致しません'];
  }
  const errors = [];
  for (const declaration of declared) {
    const { id, type, source: input, scope } = declaration;
    try {
      const locked = entries.find((entry) => entry?.id === id);
      demand(id && locked?.type === type, `契約宣言と lock の ID・種別が一致しません: ${id}`);
      const declaredInput = resolveContractInput(source, typeof input === 'string' ? input : input?.path);
      const recordedInput = resolveContractInput(source, locked.input?.path);
      demand(declaredInput.file === recordedInput.file && declaredInput.tree === recordedInput.tree,
        `契約宣言と lock の入力パスが一致しません: ${id}`);
      const generated = {
        openapi: `${API}/generated/openapi.bundle.yaml`,
        asyncapi: `${API}/generated/asyncapi.bundle.yaml`,
        'rdb-schema': `${DATASTORE}/generated/rdb-schema.bundle.yaml`,
      }[type];
      if (generated && source.specs.has(source.specPath(generated))) {
        demand(declaredInput.tree === source.specs && declaredInput.file === source.specPath(generated),
          `分割契約の入力がまとめを指していません: ${id}`);
      }
      const hash = createHash('sha256').update(recordedInput.tree.read(recordedInput.file)).digest('hex');
      demand(locked.input.sha256 === hash, `契約 lock の入力ハッシュが一致しません: ${id}`);
      const scopes = (rows) => Array.isArray(rows) && rows.length && rows.every((item) => typeof item === 'string') ? [...rows].sort() : null;
      if (locked.source_read === 'scope' || scope !== undefined || locked.scope !== undefined) {
        demand(scopes(scope) && isDeepStrictEqual(scopes(scope), scopes(locked.scope)), `契約 lock の読み取り範囲が一致しません: ${id}`);
      }
    } catch (error) { errors.push(error.message); }
  }
  return errors;
}

function scenarioNameErrors(source) {
  if (!source.useCases.length) return [];
  const directories = new Map([['features/uc', source.useCases]]);
  for (const tier of source.config?.tiers || []) {
    const dir = tier.dir === '.' ? 'features' : `${relative(tier.dir)}/features`;
    directories.set(dir, source.useCases.filter((uc) => uc.tiers.includes(tier.id)));
  }
  const errors = [];
  for (const [dir, useCases] of directories) {
    const allowed = new Set(useCases.filter((uc) => typeof uc.branch_slug === 'string').map((uc) => uc.branch_slug));
    for (const file of source.original.list(dir)) {
      if (!file.endsWith('.feature') || (dir === 'features' && /^(?:features\/uc|features\/atdd)\//.test(file))) continue;
      const name = path.posix.basename(file, '.feature');
      if (!allowed.has(name)) errors.push(`機能一覧の英語 slug とシナリオの名前が一致しません: ${file} (BDD-FEATURE-SLUG)`);
    }
  }
  return errors;
}

function statusFiles(source) {
  return source.original.list(IMPL).filter((file) => /^docs\/impl\/latest\/[^/]+\/status\.yaml$/.test(file));
}

function orphanStatusErrors(source, files) {
  return files.filter((file) => !source.status.has(path.posix.basename(path.posix.dirname(file))))
    .map((file) => `旧版の機能一覧にない機能の状態記録があります: ${file}`);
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

module.exports = { IMPL, REQUIREMENTS, SPEC_EVENT, API, openSource, shapeErrors, removalPaths, legacyPath,
  contractLockErrors, scenarioNameErrors, resolveContractInput, contractInputCandidates, statusFiles, orphanStatusErrors };
