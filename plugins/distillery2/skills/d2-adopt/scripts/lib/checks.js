'use strict';

const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, git, nulList, yaml, optionalYaml, asYaml, writeAll } = require('./io');
const { IMPL, openSource, shapeErrors, removalPaths, legacyPath } = require('./source');
const { REQUIREMENTS_OUT, NFR_OUT, UC_OUT, PLANNED, PLANNED_INDEX, NFR, documentPaths,
  nfrMetrics, useCaseData, contractPaths, plannedMappings, plannedFiles, issueData, specCaseIds, specCases } = require('./artifacts');
const { scenarioContext, scenarioContent, scenarioFiles } = require('./scenarios');
const { completedRecords, checkDecisionCoverage } = require('./records');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { catalogMetricIds } = require('../../../d2-decide/scripts/validateNfrGrade');

const size = (value) => value.length;
const listGit = (source, flags) => nulList(git(source.target.root, ['ls-files', '-z', ...flags]));
const stable = (values) => [...new Set(values.map((v) => JSON.stringify(v)))].sort();
const posix = path.posix;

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
    if (['done', 'skipped'].includes(done?.phases?.[name]?.status)) continue;
    errors.push(`実装準備が途中です: ${name}`);
  }
  return errors;
}

function inspect(source) {
  const errors = [];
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
  for (const file of source.original.list(IMPL).filter((f) => /^docs\/impl\/latest\/[^/]+\/status\.yaml$/.test(f))) {
    const { state } = yaml(source.original, file);
    if (!['completed', 'invalidated'].includes(state)) errors.push(`進行中の機能があります: ${file} (${state})`);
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
  const output = {
    ok: !errors.length, kind: source.kind, source: { root: source.specs.root, prefix: source.prefix },
    repo: source.target.root, errors, old_shape: shape, dirty, cross_cutting: cross, instructions,
    remove, retain: tracked.filter((file) => legacyPath(file) && !removal.has(file)), missing: {}, copy: {},
  };
  if (errors.length) return output;
  if (source.kind === 'implemented') {
    try { output.record_notes = completedRecords(source).notes; }
    catch (e) { return { ...output, ok: false, errors: [e.message] }; }
  }
  const metrics = nfrMetrics(yaml(source.specs, source.specPath(NFR)));
  const useCases = source.useCases.length ? useCaseData(source) : null;
  const requirements = yaml(source.specs, source.specPath('usdm/latest/requirements.yaml')).requirements;
  const ucIds = useCases ? useCases.doc.use_cases.map((uc) => uc.uc_id) : [...specCaseIds(specCases(source)).values()];
  const casesDone = [...source.status.values()].filter((x) => x?.state === 'completed').length;
  const mapped = plannedMappings(source);
  const contract = [...contractPaths(source).keys()];
  const scenarios = scenarioFiles(source);
  return { ...output,
    counts: { requirements: size(requirements), specifications: requirements.reduce((n, req) => n + req.specifications.length, 0),
      nfr: metrics.size, use_cases: ucIds.length, completed: casesDone, tiers: source.config?.tiers?.length || 0,
      declarations: source.config?.contracts?.length || 0, contracts: contract.length,
      acceptance_feature_files: scenarios.filter((file) => /@atdd_SPEC-/.test(source.original.read(file).toString())).length },
    missing: { nfr: catalogMetricIds().filter((id) => !metrics.has(id)), ...useCases?.missing },
    copy: { documents: Object.fromEntries(documentPaths(source)), contracts: contract,
      use_cases: ucIds,
      planned_mappings: mapped.planned, completed_mappings: mapped.completed,
      scenarios, records: useCases?.doc.use_cases.filter((uc) => uc.status === 'done').map((uc) => uc.slug) || [],
      issues: [...issueData(source).keys()] },
  };
}

function copyDocuments(source) {
  const documents = documentPaths(source);
  return { files: writeAll(source.target, [...documents].map(([out, input]) => [out, source.specs.read(input)])),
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

function verifyCopies(source, groups) {
  const { target } = source;
  const errors = [];
  const counts = {};
  const targetYaml = (file) => parseYaml(target.read(file).toString('utf8'));
  function bytes(file, expected) {
    if (!equalBytes(target, file, expected)) errors.push(`内容が一致しません: ${file}`);
  }
  function check(group, checkGroup) {
    if (!groups.has(group)) return;
    try { checkGroup(); } catch (e) { errors.push(e.message); }
  }
  check('documents', () => {
    const pairs = documentPaths(source);
    for (const [out, file] of pairs) if (out !== NFR_OUT) bytes(out, source.specs.read(file));
    const before = nfrMetrics(yaml(source.specs, pairs.get(NFR_OUT)));
    const after = nfrMetrics(targetYaml(NFR_OUT));
    for (const [id, grade] of before) if (!isDeepStrictEqual(after.get(id), grade)) errors.push(`非機能の等級または理由が一致しません: ${id}`);
    counts.documents = pairs.size;
    counts.nfr = before.size;
  });
  check('use-cases', () => {
    if (!source.useCases.length) {
      if (!target.has(UC_OUT)) return;
      const expected = [...specCaseIds(specCases(source)).values()].sort();
      const actual = targetYaml(UC_OUT).use_cases.map((uc) => uc.uc_id).sort();
      if (!isDeepStrictEqual(expected, actual)) errors.push('文書だけの旧版の仕様と生成済み機能一覧の ID が一致しません');
      counts.use_cases = expected.length;
      return;
    }
    const expected = useCaseData(source).doc.use_cases;
    const actual = targetYaml(UC_OUT).use_cases;
    demand(Array.isArray(actual), '機能の一覧を読めません');
    const project = (uc) => {
      for (const field of ['spec_ids', 'acceptance_ids', 'actors']) demand(Array.isArray(uc[field]), `機能の ${field} がありません: ${uc.uc_id}`);
      return { uc_id: uc.uc_id, business: uc.business, buc: uc.buc, uc: uc.uc, slug: uc.slug,
        uc_english_name: uc.uc_english_name, status: uc.status, tiers: uc.tiers,
        spec_ids: stable(uc.spec_ids), acceptance_ids: stable(uc.acceptance_ids), actors: stable(uc.actors),
        no_acceptance_reason: uc.no_acceptance_reason };
    };
    if (!isDeepStrictEqual(actual.map(project), expected.map(project))) errors.push('機能の ID・順番・名前・ティア・状態・仕様または受入基準の対応が一致しません');
    counts.use_cases = expected.length;
  });
  check('contracts', () => {
    const original = contractPaths(source);
    for (const [file, tree] of original) bytes(`${PLANNED}/${file}`, tree.read(file));
    const actual = target.list(PLANNED).filter((file) => file !== PLANNED_INDEX);
    if (!isDeepStrictEqual(actual.sort(), [...original.keys()].map((file) => `${PLANNED}/${file}`).sort())) {
      errors.push('予定の契約のファイル集合が一致しません');
    }
    const { supplied, planned, completed } = plannedMappings(source);
    if (supplied) {
      const index = targetYaml(PLANNED_INDEX);
      const rows = index.mappings;
      demand(Array.isArray(rows), '予定の対応の mappings を読めません');
      const tuple = ({ uc_id, contract, element, role, tier }) => [uc_id, contract, element, role, tier];
      if (!isDeepStrictEqual(stable(rows.map(tuple)), stable(planned.map(tuple)))) errors.push('予定の対応の組が一致しません');
    } else if (target.has(PLANNED_INDEX)) errors.push('旧版に機能と契約の対応欄がありません');
    Object.assign(counts, { contracts: original.size, planned_mappings: planned.length, completed_mappings: completed.length });
  });
  check('scenarios', () => {
    if (!source.useCases.length) return;
    demand(source.baseline, 'シナリオの一致検査には --ref が必要です');
    const context = scenarioContext(source);
    const files = scenarioFiles(source);
    for (const file of files) bytes(file, scenarioContent(source, context, file));
    counts.scenarios = files.length;
  });
  check('records', () => {
    const { files, counts: records, notes } = completedRecords(source);
    for (const [file, value] of files) {
      if (file.endsWith('.yaml')) {
        const expected = parseYaml(value);
        if (!isDeepStrictEqual(targetYaml(file), expected)) errors.push(`実装の前提・検証・完了の記録が一致しません: ${file}`);
      } else bytes(file, value);
    }
    for (const file of files.keys()) if (file.endsWith('/events.jsonl')) {
      const dir = posix.dirname(file);
      for (const record of target.list(dir).filter((p) => /\/attempt-\d+\/(?:assumptions|findings)\./.test(p))) {
        if (!files.has(record)) errors.push(`別の試行の記録が混ざっています: ${record}`);
      }
    }
    if (source.useCases.length) {
      const coverage = checkDecisionCoverage(source);
      errors.push(...coverage.errors);
      counts.legacy_decisions = coverage.total;
    }
    counts.records = records;
    counts.record_notes = notes;
  });
  check('issues', () => {
    const expected = issueData(source).size;
    const actual = target.list('docs/feedback').filter((file) => /^docs\/feedback\/adopt-[a-f0-9]{16}\.md$/.test(file)).length;
    if (actual !== expected) errors.push(`移した課題の件数が一致しません: 元 ${expected} / 先 ${actual}`);
    counts.issues = expected;
  });
  return { ok: !errors.length, errors, counts };
}

module.exports = { openSource, inspect, copyDocuments, copyUseCases, copyContracts, copyScenarios,
  verifyCopies, completedRecords, issueData, writeAll, equalBytes, scenarioContext, scenarioContent, listGit };
