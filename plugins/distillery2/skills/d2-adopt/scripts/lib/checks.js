'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { demand, git, locate, lstat, nulList, yaml, optionalYaml, asYaml, writeAll } = require('./io');
const { IMPL, API, REQUIREMENTS, SPEC_EVENT, openSource, shapeErrors, removalPaths, legacyPath,
  resolveContractInput, contractInputCandidates, statusFiles, orphanStatusErrors } = require('./source');
const { REQUIREMENTS_OUT, NFR_OUT, UC_OUT, PLANNED, PLANNED_INDEX, PLANNED_TRANSFERS, PLANNED_CROSS_CUTTING, NFR, documentPaths,
  nfrMetrics, useCaseData, targetUseCases, contractPaths, plannedMappings, plannedFiles, issueData, specCaseIds, specCases,
  contractPair, contractTypes, missingDocuments } = require('./artifacts');
const { scenarioContext, scenarioContent, scenarioFiles, unsupportedScenarioTags, countWithoutScenarios } = require('./scenarios');
const { DATASTORE, enumCandidates, resolvePointer, splitApiErrors, rdbShapeErrors } = require('./contractShape');
const { completedRecords, verifyRecords } = require('./records');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { KINDS, kindOf } = require('../../../d2-contract/scripts/lib/contractKinds');
const { catalogMetricIds } = require('../../../d2-decide/scripts/validateNfrGrade');
const { migrationFiles } = require('./protection');

const size = (value) => value.length;
const listGit = (source, flags) => nulList(git(source.target.root, ['ls-files', '-z', ...flags]));
const stable = (values) => [...new Set(values.map((v) => JSON.stringify(v)))].sort();
const mappingTuple = ({ uc_id, contract, element, role, tier }) => [uc_id, contract, element, role, tier];
const posix = path.posix;
const unchecked = [
  '段の完了記録どうし、および承認イベントとの入力ハッシュの一致',
  '承認のゲート結果、未解決件数、変更要求件数などと他の記録との一致',
  '宣言や複数ファイルから合成した入力ハッシュの再計算',
];

// 旧版 bootstrap が条件付き入力として記録する既知の置き場。
const conditionalPaths = {
  openapi_legacy: API + '/openapi.yaml',
  openapi_bundle: API + '/generated/openapi.bundle.yaml',
  contracts_json: API + '/contracts.json',
  asyncapi_legacy: API + '/asyncapi.yaml',
  asyncapi_bundle: API + '/generated/asyncapi.bundle.yaml',
  cli_command_contract: API + '/cli-command-contract.yaml',
  rdb_schema: DATASTORE + '/rdb-schema.yaml',
  rdb_schema_bundle: DATASTORE + '/generated/rdb-schema.bundle.yaml',
  kvs_schema: DATASTORE + '/kvs-schema.yaml',
  object_storage_schema: DATASTORE + '/object-storage-schema.yaml',
  storybook_app: 'design/latest/storybook-app',
};

function conditionalErrors(source, entries, verifyHash) {
  if (entries !== undefined && (!entries || typeof entries !== 'object' || Array.isArray(entries))) {
    return ['実装準備の条件付き入力を読めません'];
  }
  const errors = [];
  const recorded = entries || {};
  function actual(candidates) {
    for (const candidate of candidates) {
      const stat = lstat(locate(candidate.tree.root, candidate.file));
      if (stat) return { ...candidate, stat };
    }
    return null;
  }
  for (const label of new Set([...Object.keys(conditionalPaths), ...Object.keys(recorded)])) {
    try {
      const input = recorded[label];
      const expected = Object.hasOwn(conditionalPaths, label) && actual([
        { tree: source.specs, file: source.specPath(conditionalPaths[label]) },
      ]);
      if (!Object.hasOwn(recorded, label) && !expected) continue;
      demand(typeof input?.path === 'string', `実装準備の条件付き入力の記録またはパスがありません: ${label}`);
      const found = actual(contractInputCandidates(source, input.path));
      const stat = found?.stat;
      demand(!expected || (found?.tree === expected.tree && found.file === expected.file),
        `実装準備の条件付き入力のパスが一致しません: ${label}`);
      demand(input.exists === Boolean(stat), `実装準備の条件付き入力の存在が一致しません: ${label} (${input.path})`);
      if (!stat) continue;
      const validType = label === 'storybook_app' ? stat.isDirectory()
        : stat.isFile() || (!Object.hasOwn(conditionalPaths, label) && stat.isDirectory());
      demand(validType, `実装準備の条件付き入力のファイル種別が一致しません: ${label}`);
      if (stat.isFile()) verifyHash(label, found.tree, found.file, input.sha256);
    } catch (error) { errors.push(error.message); }
  }
  return errors;
}

function crossCutting(source) {
  const dir = source.specPath('specs/latest/_cross-cutting');
  const paths = source.specs.list(dir);
  const byName = new Map();
  for (const file of paths) {
    const name = posix.basename(file);
    byName.set(name, [...(byName.get(name) || []), file]);
  }
  const references = new Map(paths.map((file) => [file, new Set()]));
  const candidates = [
    ...source.specs.list(source.specPath('specs/latest')),
    ...source.specs.list(source.specPath('design/latest')).filter((file) => !file.includes('/storybook-app/')),
  ];
  for (const from of candidates) {
    if (!/\.(?:md|ya?ml|json)$/i.test(from)) continue;
    const text = source.specs.read(from).toString('utf8');
    for (const line of text.split('\n')) {
      const tokens = line.matchAll(/[^\s`"'<>()[\]|#]+\.(?:md|ya?ml|json)(?![\w.])/g);
      for (const match of tokens) {
        const token = match[0].replace(/^\$ref:/, '');
        const forms = [token];
        try { forms.push(decodeURIComponent(token)); } catch { /* 文字どおりのパスも調べる */ }
        for (const form of forms) {
          if (/^[a-z]+:\/\//i.test(form)) continue;
          const hits = [form, posix.normalize(posix.join(posix.dirname(from), form)), source.specPath(form),
            posix.join(dir, form.split('_cross-cutting/').at(-1))].filter((file) => references.has(file));
          const basenames = byName.get(form) || [];
          if (!hits.length && basenames.length === 1) hits.push(basenames[0]);
          for (const to of hits) if (from !== to) references.get(to).add(from);
        }
      }
      // 空白を含む名前の Markdown リンクは単語分割せず解決する。
      for (const [, token] of line.matchAll(/\]\(<?([^#)>]+)(?:#[^)>]*)?>?\)/g)) {
        const to = posix.normalize(posix.join(posix.dirname(from), token));
        if (from !== to && references.has(to)) references.get(to).add(from);
      }
    }
  }
  return paths.map((file) => ({ path: file, referenced_by: [...references.get(file)].sort() }));
}

function prepareErrors(source) {
  const hasImpl = source.original.list(IMPL).length > 0 || source.original.list('docs/impl/events').length > 0;
  if (!hasImpl) return [];
  const done = optionalYaml(source.original, `${IMPL}/bootstrap.done.yaml`);
  const errors = [];
  for (const name of ['P1_preflight', 'P2_config', 'P3_skeleton', 'P4_contracts', 'P5_ui', 'P6_ci', 'P7_atdd']) {
    const state = done?.phases?.[name]?.status;
    const noStoryboard = source.config?.capabilities?.has_design_system === false
      && !source.specs.list(source.specPath('design/latest/storybook-app')).length;
    if (state === 'done' || (name === 'P5_ui' && state === 'skipped' && noStoryboard)) continue;
    errors.push(`実装準備が途中です: ${name}`);
  }
  const hashes = done?.inputs_sha256;
  if (!hashes || typeof hashes !== 'object' || Array.isArray(hashes)) {
    errors.push('実装準備の完了記録に inputs_sha256 がありません');
    return errors;
  }
  function verifyHash(label, tree, file, expected) {
    if (!tree.has(file) || createHash('sha256').update(tree.read(file)).digest('hex') !== expected) {
      errors.push(`実装準備の入力ハッシュが一致しません: ${label} (${file})`);
    }
  }
  const inputs = { spec_event: SPEC_EVENT, arch: 'arch/latest/arch-design.yaml', usdm: REQUIREMENTS };
  if (source.config?.capabilities?.has_design_system === true || Object.hasOwn(hashes, 'design')) {
    inputs.design = 'design/latest/design-event.yaml';
  }
  for (const [label, file] of Object.entries(inputs)) verifyHash(label, source.specs, source.specPath(file), hashes[label]);
  for (const { id, source: input } of Array.isArray(source.config?.contracts) ? source.config.contracts : []) {
    try {
      const { tree, file } = resolveContractInput(source, typeof input === 'string' ? input : input?.path);
      verifyHash(`contracts.${id}`, tree, file, hashes.contracts?.[id]);
    } catch (error) { errors.push(error.message); }
  }
  errors.push(...conditionalErrors(source, hashes.conditional_inputs, verifyHash));
  return errors;
}

function copyInventory(source, useCases = source.useCases.length ? useCaseData(source) : null) {
  const ucIds = useCases ? useCases.doc.use_cases.map((uc) => uc.uc_id) : [...specCaseIds(specCases(source)).values()];
  const mapped = plannedMappings(source);
  return { documents: Object.fromEntries(documentPaths(source)), contracts: [...contractPaths(source).keys()].sort(),
    use_cases: ucIds, planned_mappings: mapped.planned, completed_mappings: mapped.completed,
    scenarios: scenarioFiles(source).sort(), records: useCases?.doc.use_cases.filter((uc) => uc.status === 'done').map((uc) => uc.slug) || [],
    issues: [...issueData(source).keys()].sort() };
}

function inspect(source) {
  const errors = missingDocuments(source);
  const shape = [...shapeErrors(source, 'spec')];
  if (source.config || source.map || source.original.list(IMPL).length) shape.push(...shapeErrors(source, 'impl'));
  if (shape.length) errors.push('旧版の成果物を dist-migre → dist-impl-migre の順で最新の形にそろえてください');
  const dirty = nulList(git(source.target.root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  if (dirty.length) errors.push('乗り換え先の作業ツリーに未確定の変更があります');
  if (source.specs.root !== source.target.root) {
    let sourceTop;
    try { sourceTop = git(source.specs.root, ['rev-parse', '--show-toplevel']).trim(); } catch { /* Git 外の読み取り用スナップショット */ }
    if (sourceTop && git(source.specs.root, ['status', '--porcelain=v1', '--', '.']).trim()) {
      errors.push('仕様の置き場の作業ツリーに未確定の変更があります');
    }
  }
  errors.push(...prepareErrors(source));
  if (source.original.has(`${IMPL}/run-lease.yaml`)) errors.push('旧版の実行リースが残っています');
  const oldStatuses = statusFiles(source);
  errors.push(...orphanStatusErrors(source, oldStatuses));
  const trackedStatuses = new Set(oldStatuses);
  for (const id of source.target.children(IMPL).filter((name) => /^[a-f0-9]{8}(?:[a-f0-9]{4})?$/.test(name))) {
    const file = `${IMPL}/${id}/status.yaml`;
    if (!trackedStatuses.has(file) && source.target.has(file)) {
      errors.push(`復旧用コミットから機能の状態記録を読めません: ${file}`);
    }
  }
  for (const file of oldStatuses) {
    const { state } = yaml(source.original, file);
    if (state !== 'completed') errors.push(`進行中の機能があります: ${file} (${state})`);
  }
  const types = new Set();
  for (const { type } of Array.isArray(source.config?.contracts) ? source.config.contracts : []) {
    if (types.has(type)) errors.push(`同じ種類の契約が複数あります: ${type}`);
    types.add(type);
  }
  const cross = crossCutting(source);
  const tracked = listGit(source, ['--cached']);
  const instructions = [];
  const foundInstructions = (tree, files, repo) => [...new Set(files)]
    .filter((file) => /(?:^|\/)(?:CLAUDE|AGENTS)\.md$/.test(file) && tree.has(file))
    .map((file) => ({ path: file, repo }));
  instructions.push(...foundInstructions(source.target, [...tracked, 'CLAUDE.md', 'AGENTS.md'], 'target'));
  if (source.specs.root !== source.target.root) {
    instructions.push(...foundInstructions(source.specs, source.specs.list(source.prefix), 'source'));
  }
  const remove = removalPaths(source, tracked);
  const removal = new Set(remove);
  if (!errors.length) errors.push(...unsupportedScenarioTags(source));
  const output = {
    ok: !errors.length, kind: source.kind, source: { root: source.specs.root, prefix: source.prefix },
    repo: source.target.root, errors, old_shape: shape, dirty, cross_cutting: cross, instructions, unchecked,
    remove, retain: tracked.filter((file) => legacyPath(file) && !removal.has(file)),
    migration_files: migrationFiles(source), missing: {}, copy: {},
  };
  if (errors.length) return output;
  if (source.kind === 'implemented') {
    try { output.missing.assumption_decisions = completedRecords(source).notes; }
    catch (e) { return { ...output, ok: false, errors: [e.message] }; }
  }
  const metrics = nfrMetrics(yaml(source.specs, source.specPath(NFR)));
  const useCases = source.useCases.length ? useCaseData(source) : null;
  const requirements = yaml(source.specs, source.specPath('usdm/latest/requirements.yaml')).requirements;
  const copy = copyInventory(source, useCases);
  const casesDone = [...source.status.values()].filter((x) => x?.state === 'completed').length;
  return { ...output,
    counts: { requirements: size(requirements), specifications: requirements.reduce((n, req) => n + req.specifications.length, 0),
      nfr: metrics.size, use_cases: copy.use_cases.length, completed: casesDone, tiers: source.config?.tiers?.length || 0,
      declarations: source.config?.contracts?.length || 0, contracts: copy.contracts.length,
      acceptance_feature_files: copy.scenarios.filter((file) => /@atdd_SPEC-/.test(source.original.read(file).toString())).length },
    missing: { ...output.missing, nfr: catalogMetricIds().filter((id) => !metrics.has(id)), ...useCases?.missing, rdb_enum_candidates: enumCandidates(source) },
    copy,
  };
}

function documentCopy(source, out, input) {
  const bytes = source.specs.read(input);
  if (out !== REQUIREMENTS_OUT && out !== NFR_OUT) return bytes;
  const text = bytes.toString('utf8');
  const value = yaml(source.specs, input);
  try {
    if (isDeepStrictEqual(parseYaml(text), value)) return bytes;
  } catch {
    // 旧版だけが使う構文があれば、移行先で読める YAML を書き出す。
  }
  const converted = asYaml(value);
  demand(isDeepStrictEqual(parseYaml(converted), value),
    `distillery2 の YAML に変換できません: ${input}`);
  return converted;
}

function copyDocuments(source) {
  const documents = documentPaths(source);
  return { files: writeAll(source.target, [...documents].map(([out, input]) => [out, documentCopy(source, out, input)])),
    count: documents.size,
    regenerate: [
      ['d2-requirements/scripts/generateRequirementsMd.js', REQUIREMENTS_OUT],
      ['d2-requirements/scripts/generateRdraMd.js', 'docs/requirements/rdra'],
      ['d2-decide/scripts/generateNfrGradeMd.js', NFR_OUT],
    ] };
}

function copyUseCases(source) {
  if (!source.useCases.length) return { files: [], count: 0 };
  const { doc, missing } = useCaseData(source);
  if (source.kind === 'implemented') completedRecords(source);
  return { files: writeAll(source.target, [[UC_OUT, asYaml(doc)]]), count: doc.use_cases.length, missing };
}

function copyContracts(source) {
  const { files, mappings } = plannedFiles(source);
  return { files: writeAll(source.target, files), count: files.size - Number(mappings.supplied), mappings };
}

function copyScenarios(source) {
  const context = scenarioContext(source);
  const files = new Map(scenarioFiles(source).map((file) => [file, scenarioContent(source, context, file)]));
  if (source.baseline) for (const [file, content] of files) {
    const current = source.target.read(file);
    demand(current.equals(source.original.read(file)) || current.equals(Buffer.from(content)), `元のシナリオと一致しません: ${file}`);
  }
  return { files: writeAll(source.target, files, { replace: true }), count: files.size };
}

function equalBytes(tree, file, bytes) {
  return tree.has(file) && tree.read(file).equals(Buffer.from(bytes));
}

function verifyFinalMappings(source, completed, explicit, targetYaml) {
  const declarations = contractTypes(source);
  const canonicalFile = 'contracts/uc-index.yaml';
  const index = source.target.has(canonicalFile) ? targetYaml(canonicalFile) : null;
  demand(!index || index.schema_version === 'distillery2.uc-index/v1', '正本の契約対応表の版が不正です');
  const rows = index ? index.ucs : [];
  demand(Array.isArray(rows), '正本の契約対応表の ucs を読めません');
  const bySlug = new Map();
  if (rows.length) {
    const useCases = source.useCases.length ? targetUseCases(source) : targetYaml(UC_OUT).use_cases;
    demand(Array.isArray(useCases), '正本の契約対応表を照合する機能一覧がありません');
    for (const { slug, uc_id } of useCases) {
      demand(!bySlug.has(slug), `機能一覧の slug が重複しています: ${slug}`);
      bySlug.set(slug, uc_id);
    }
  }
  const canonical = rows.flatMap((row) => {
    demand(bySlug.has(row.slug), `正本の契約対応表に未知の機能があります: ${row.slug}`);
    const ucId = bySlug.get(row.slug);
    return KINDS.flatMap(({ type, ucIndexKey }) => {
      if (!explicit.has(contractPair(ucId, type))) return [];
      const elements = row[ucIndexKey] ?? [];
      demand(Array.isArray(elements) && elements.every((id) => typeof id === 'string' && id),
        `正本の契約対応表の ${ucIndexKey} が不正です: ${row.slug}`);
      return elements.map((element) => [ucId, type, element]);
    });
  });
  const bundleFile = source.specPath(`${API}/generated/asyncapi.bundle.yaml`);
  const asyncBundle = optionalYaml(source.specs, bundleFile);
  const dereference = (ref) => ref?.startsWith('#/') ? resolvePointer(asyncBundle, ref.slice(1)) : undefined;
  const tuples = ({ uc_id, contract, element }) => {
    const type = declarations.get(contract) || contract;
    demand(kindOf(type) && typeof uc_id === 'string' && typeof element === 'string' && element,
      `契約対応を照合できません: ${uc_id}/${contract}/${element}`);
    const operation = type === 'asyncapi' && asyncBundle?.operations?.[element];
    if (!operation) return [[uc_id, type, element]];
    const messages = operation.messages ?? Object.values(dereference(operation.channel?.$ref)?.messages || {});
    demand(messages.length, `旧版の非同期操作にメッセージがありません: ${element}`);
    return messages.map((message) => {
      const pointer = message.$ref?.startsWith('#/components/messages/') ? message.$ref : dereference(message.$ref)?.$ref;
      const name = pointer?.match(/^#\/components\/messages\/(.+)$/)?.[1]?.replaceAll('~1', '/').replaceAll('~0', '~');
      demand(name && Object.hasOwn(asyncBundle.components?.messages || {}, name),
        `旧版の非同期操作のメッセージを照合できません: ${element}`);
      return [uc_id, type, name];
    });
  };
  const canonicalSet = new Set(stable(canonical));
  demand(stable(completed.flatMap(tuples)).every((key) => canonicalSet.has(key)), '正本に完了済み機能の契約対応がありません');
  demand(isDeepStrictEqual(stable(canonical), stable(completed.flatMap(tuples))), '正本の契約対応の組が一致しません');
}

function verifyCopies(source, groups, phase) {
  const { target } = source;
  const errors = [];
  const counts = {};
  const skipped = [];
  const targetYaml = (file) => parseYaml(target.read(file).toString('utf8'));
  function bytes(file, expected) {
    if (!equalBytes(target, file, expected)) errors.push(`内容が一致しません: ${file}`);
  }
  function check(group, checkGroup) {
    if (!groups.has(group)) return;
    try { checkGroup(); } catch (e) { errors.push(e.message); }
  }
  check('documents', () => {
    const missing = missingDocuments(source, target);
    demand(!missing.length, missing.join('、'));
    const pairs = documentPaths(source);
    for (const [out, file] of pairs) if (out !== NFR_OUT) bytes(out, documentCopy(source, out, file));
    const before = nfrMetrics(yaml(source.specs, pairs.get(NFR_OUT)));
    const after = nfrMetrics(targetYaml(NFR_OUT));
    for (const [id, grade] of before) if (!isDeepStrictEqual(after.get(id), grade)) errors.push(`非機能の等級または理由が一致しません: ${id}`);
    counts.documents = pairs.size;
    counts.nfr = before.size;
  });
  check('use-cases', () => {
    if (!source.useCases.length) {
      if (!target.has(UC_OUT)) {
        if (phase === 'final') skipped.push('文書だけの乗り換えで機能一覧が無いため、機能 ID を比較していません');
        return;
      }
      const expected = [...specCaseIds(specCases(source)).values()].sort();
      const actual = targetYaml(UC_OUT).use_cases.map((uc) => uc.uc_id).sort();
      if (!isDeepStrictEqual(expected, actual)) errors.push('文書だけの旧版の仕様と生成済み機能一覧の ID が一致しません');
      counts.use_cases = expected.length;
      return;
    }
    counts.use_cases = targetUseCases(source, { allowIncomplete: phase === 'copied' }).length;
  });
  check('contracts', () => {
    const shape = [...splitApiErrors(source), ...rdbShapeErrors(source)];
    demand(!shape.length, shape.join('、'));
    const original = contractPaths(source);
    for (const [file, tree] of original) bytes(`${PLANNED}/${file}`, tree.read(file));
    const expectedFiles = new Set([...original.keys()].map((file) => `${PLANNED}/${file}`));
    // 担当が書いた表は受け取りの検査で確かめ、旧版から写したファイルは全件を照合する。
    const handoffFiles = new Set([PLANNED_INDEX, PLANNED_TRANSFERS, PLANNED_CROSS_CUTTING]);
    const actual = target.list(PLANNED).filter((file) => expectedFiles.has(file) || !handoffFiles.has(file));
    if (!isDeepStrictEqual(actual.sort(), [...expectedFiles].sort())) {
      errors.push('予定の契約のファイル集合が一致しません');
    }
    const { supplied, planned, completed, explicit_pairs } = plannedMappings(source);
    if (phase === 'final' && !explicit_pairs.length) {
      skipped.push('旧版に対応が無いため、契約対応を比較していません');
    } else {
      const rows = supplied || target.has(PLANNED_INDEX) ? targetYaml(PLANNED_INDEX).mappings : [];
      demand(Array.isArray(rows), '予定の対応の mappings を読めません');
      const explicit = new Set(explicit_pairs.map(([ucId, type]) => contractPair(ucId, type)));
      const types = contractTypes(source);
      const comparable = phase === 'final' ? rows.filter(({ uc_id, contract }) =>
        explicit.has(contractPair(uc_id, types.get(contract) || contract))) : rows;
      if (!isDeepStrictEqual(stable(comparable.map(mappingTuple)), stable(planned.map(mappingTuple)))) {
        errors.push('予定の対応の組が一致しません');
      }
      if (!supplied && target.has(PLANNED_INDEX)) errors.push('旧版に機能と契約の対応欄がありません');
      if (phase === 'final') verifyFinalMappings(source, completed, explicit, targetYaml);
    }
    Object.assign(counts, { contracts: original.size, planned_mappings: planned.length, completed_mappings: completed.length });
  });
  check('scenarios', () => {
    const files = scenarioFiles(source);
    const context = scenarioContext(source);
    if (files.length || context.layout.acceptance_first) demand(source.baseline, 'シナリオの一致検査には --ref が必要です');
    const tagged = files.map(file => [file, scenarioContent(source, context, file)]);
    for (const [file, content] of tagged) bytes(file, content);
    if (files.length) counts.scenarios = files.length;
    if (context.layout.acceptance_first) counts.acceptance_without_scenarios = countWithoutScenarios(context.layout, tagged, targetYaml(REQUIREMENTS_OUT));
  });
  check('records', () => {
    const verified = verifyRecords(source);
    errors.push(...verified.errors);
    if (source.useCases.length) counts.legacy_decisions = verified.counts.decisions;
    counts.records = verified.counts;
    counts.record_notes = verified.notes;
  });
  check('issues', () => {
    const expected = issueData(source).size;
    const actual = target.list('docs/feedback').filter((file) => /^docs\/feedback\/adopt-[a-f0-9]{16}\.md$/.test(file)).length;
    if (actual !== expected) errors.push(`移した課題の件数が一致しません: 元 ${expected} / 先 ${actual}`);
    counts.issues = expected;
  });
  return { ok: !errors.length, errors, counts, skipped };
}

module.exports = { openSource, inspect, crossCutting, copyInventory, copyDocuments, copyUseCases, copyContracts, copyScenarios,
  verifyCopies, completedRecords, issueData, writeAll, equalBytes, scenarioContext, scenarioContent, listGit };
