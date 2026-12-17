'use strict';

const path = require('node:path');
const { demand, git, nulList } = require('./io');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { removalPaths } = require('./source');
const { targetUseCases, unique } = require('./artifacts');
const { parseFeature, parseAcceptanceTag } = require('../../../d2-common/scripts/lib/gherkin');
const { acceptanceIndex } = require('../../../d2-common/scripts/lib/acceptance');
const { scenariosOf, ucFeaturePath, globToRe, effectiveTags } = require('../../../d2-common/scripts/lib/scenarios');

function tagScenario(text, slugsByAcceptance, featureSlug) {
  const feature = parseFeature(text);
  const lines = text.split(/(?<=\n)/);
  const insertions = new Map();
  function add(line, tags, existing) {
    const needed = unique(tags).filter((tag) => !existing.includes(tag));
    if (!needed.length) return;
    const original = lines[line - 1];
    const newline = original.endsWith('\r\n') ? '\r\n' : '\n';
    insertions.set(line - 1, `${/^\s*/.exec(original)[0]}${needed.join(' ')}${newline}`);
  }
  if (feature.line && featureSlug) add(feature.line, [`@uc:${featureSlug}`], feature.tags);
  function addAcceptance(node, inherited) {
    const existing = [...inherited, ...node.tags];
    const ids = unique(existing.flatMap((tag) => {
      const match = /^@atdd_(SPEC-\d{3}-\d{2}-[1-9]\d*)$/.exec(tag);
      return match ? [match[1]] : [];
    }));
    if (!ids.length) return;
    const tags = ids.flatMap((id) => (slugsByAcceptance.get(id) || []).map((slug) => `@uc:${slug}`));
    add(node.line, [...tags, '@acceptance', ...ids.map((id) => `@acceptance:${id}`)], existing);
  }
  for (const scenario of feature.scenarios) {
    addAcceptance(scenario, feature.tags);
    for (const examples of scenario.examples) {
      if (examples.tags.some((tag) => tag.startsWith('@atdd_'))) addAcceptance(examples, [...feature.tags, ...scenario.tags]);
    }
  }
  if (!insertions.size) return text;
  return lines.map((line, i) => (insertions.get(i) || '') + line).join('');
}

function scenarioContext(source) {
  const index = new Map();
  const done = new Set();
  const configured = new Map();
  const config = '.distillery/config.yaml';
  const layout = scenariosOf(source.target.has(config) ? parseYaml(source.target.read(config).toString('utf8')) : {});
  if (source.useCases.length) for (const uc of targetUseCases(source, { allowIncomplete: true })) {
    if (uc.status === 'done') {
      done.add(uc.slug);
      configured.set(ucFeaturePath(layout, uc), uc.slug);
    }
    for (const id of uc.acceptance_ids) {
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(uc.slug);
    }
  }
  return { index, done, configured, layout };
}

function scenarioContent(source, context, file) {
  const original = source.original.read(file);
  const text = original.toString('utf8');
  demand(original.equals(Buffer.from(text)), `UTF-8 としてシナリオを読めません: ${file}`);
  const slug = path.posix.basename(file, '.feature');
  const legacySlug = file.startsWith('features/uc/') && context.done.has(slug) ? slug : null;
  const featureSlug = context.configured.get(file) || legacySlug;
  return tagScenario(text, context.index, featureSlug);
}

function scenarioFiles(source) {
  const files = source.baseline ? [...source.baseline.entries.keys()]
    : nulList(git(source.target.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']));
  const legacy = new Set(removalPaths(source, files));
  const scenarios = unique(files).filter((file) => file.endsWith('.feature') && !legacy.has(file));
  for (const file of scenarios) demand(source.original.has(file), `シナリオがありません: ${file}`);
  return scenarios;
}

function countWithoutScenarios(layout, taggedFiles, requirements) {
  const globs = layout.acceptance.map(globToRe);
  const covered = new Set();
  for (const [file, text] of taggedFiles) {
    if (!globs.some(glob => glob.test(file))) continue;
    const feature = parseFeature(text);
    for (const scenario of feature.scenarios) {
      const tags = [...effectiveTags(feature, scenario), ...scenario.examples.flatMap(example => example.tags)];
      for (const tag of tags) {
        const id = parseAcceptanceTag(tag);
        if (id) covered.add(`${id.spec}-${id.n}`);
      }
    }
  }
  let count = 0;
  for (const [spec, criteria] of Object.entries(acceptanceIndex(requirements))) {
    criteria.forEach((_, i) => { if (!covered.has(`${spec}-${i + 1}`)) count++; });
  }
  return count;
}

module.exports = { tagScenario, scenarioContext, scenarioContent, scenarioFiles, countWithoutScenarios };
