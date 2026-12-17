'use strict';

const { posix } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, relative, yaml } = require('./io');
const { crossCutting: crossInventory, listGit } = require('./checks');
const { removalPaths } = require('./source');
const { UC_OUT, PLANNED_CROSS_CUTTING, contractPaths, contractOwnership, contractEntries } = require('./artifacts');
const { contractFiles } = require('./contractShape');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { parseFrontMatter, ADR_FILE_RE } = require('../../../d2-decide/scripts/validateAdr');

const ADR_MAP = 'docs/adr/adoption-map.json';
const SCREENS = 'docs/design/screens.yaml';
const APP = 'docs/design/storybook-app';
const storybookOutput = (part) => ['node_modules', 'storybook-static'].includes(part);
const LEGACY_INSTRUCTIONS = /(?<![\w.-])(?:distillery-impl|distillery)(?=[:/])|(?<![\w.-])dist-(?:impl-(?:bootstrap|feedback|implement|migre|review|run|ui-review|verify)|architecture|design-system|harvest|infrastructure|migre|pipeline|quality-attributes|requirements|spec-stories|spec)(?![\w-])/;
const text = (tree, file) => tree.read(file).toString('utf8');
const json = (tree, file) => JSON.parse(text(tree, file));
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const uncheckedLabels = {
  decisions: { decision_meaning: '旧版の決定・規則と ADR の文の意味、統合の妥当性' },
  contracts: {
    contract_uses: '元に対応の情報が無い契約要素と機能の対応',
    contract_source_names: '旧版の DB 表にある機能名のうち、機能一覧から一意に決まらないもの',
    db_adr_meaning: 'ADR に組み直した契約項目の文の意味',
    migration_effect: '移行ファイルが実際に表を作ること',
  },
  'contract-items': { db_adr_meaning: 'ADR に組み直した契約項目の文の意味' },
  'cross-cutting': { disposition_meaning: '規則・課題への組み直しの意味と削除・再生成の妥当性' },
  screens: { design_meaning: '新しい画面名と画面状態の選び方の妥当性' },
  instructions: { instruction_meaning: 'プロジェクト独自の指示の意味の保持' },
  issues: { issue_meaning: '詳細仕様から拾った決めごとの意味と網羅性' },
};

function unchecked(check, details = {}) {
  return { unchecked: Object.values(uncheckedLabels[check]),
    unchecked_details: Object.fromEntries(Object.entries(details).map(([key, items]) => [key, { count: items.length, items }])) };
}

function rows(value, label) {
  demand(Array.isArray(value), `${label} は配列で書いてください`);
  return value;
}

function keyed(value, key, label) {
  const result = new Map();
  for (const row of rows(value, label)) {
    const id = key(row);
    demand(nonempty(id) && !result.has(id), `${label} のキーが空か重複しています: ${id}`);
    result.set(id, row);
  }
  return result;
}

function sameKeys(expected, actual, label) {
  for (const id of expected.keys()) demand(actual.has(id), `${label} に行がありません: ${id}`);
  for (const id of actual.keys()) demand(expected.has(id), `${label} に元にない行があります: ${id}`);
}

const frontmatter = (body) => parseYaml(body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] || '');
const markdownBody = (body) => body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();

function adrSection(tree, file, heading) {
  const body = text(tree, file);
  demand(ADR_FILE_RE.test(posix.basename(file)) && nonempty(parseFrontMatter(body)?.id),
    `決定の記録ではありません: ${file}`);
  const lines = markdownBody(body).split(/\r?\n/);
  const headings = [];
  let fence;
  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      lines[index] = '';
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    const match = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) headings.push({ index, level: match[1].length, title: match[2] });
  }
  const matches = headings.filter(({ title }) => title === heading);
  if (matches.length !== 1) return undefined;
  const start = matches[0];
  const end = headings.find(({ index, level }) => index > start.index && level <= start.level);
  return lines.slice(start.index + 1, end?.index).join('\n');
}

function markdownIds(body) {
  return new Set([...body.matchAll(/^#{1,6}\s+`?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)`?(?=\s|$)/gm)]
    .map((match) => match[1]));
}

function archRules(node, ids = new Set(), seen = new WeakSet()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return ids;
  seen.add(node);
  for (const [key, value] of Object.entries(node)) {
    if (/(?:^|_)(?:rules|policies)$/.test(key) && Array.isArray(value)) {
      for (const rule of value) if (nonempty(rule?.id)) ids.add(rule.id);
    }
    archRules(value, ids, seen);
  }
  return ids;
}

function decisionInventory({ specs, specPath }) {
  const decisions = new Map();
  const rules = new Map();
  for (const domain of ['arch', 'specs', 'design', 'nfr']) {
    for (const file of specs.list(specPath(`${domain}/latest/decisions`)).filter((file) => /\.ya?ml$/.test(file))) {
      const doc = yaml(specs, file);
      demand(nonempty(doc.artifact_id || doc.decision_id || doc.id), `旧版の決定 ID がありません: ${file}`);
      const id = doc.artifact_id || doc.decision_id || doc.id;
      demand(!decisions.has(id), `旧版の決定 ID が重複しています: ${id}`);
      decisions.set(id, file);
    }
  }
  const arch = specPath('arch/latest/arch-design.yaml');
  if (specs.has(arch)) for (const id of archRules(yaml(specs, arch))) rules.set(id, arch);
  for (const { path } of crossInventory({ specs, specPath })) {
    if (!path.endsWith('.md')) continue;
    for (const id of markdownIds(text(specs, path))) {
      demand(!rules.has(id) || rules.get(id) === path, `旧版の規則 ID が重複しています: ${id}`);
      rules.set(id, path);
    }
  }
  return { decisions, rules };
}

function decisions(source) {
  const { target } = source;
  const expected = decisionInventory(source);
  const doc = json(target, ADR_MAP);
  const actual = {};
  for (const group of ['decisions', 'rules']) {
    actual[group] = keyed(doc[group], (row) => row.id, group);
    sameKeys(expected[group], actual[group], group);
    for (const [id, { adr, rule }] of actual[group]) {
      demand(/^docs\/adr\/[^/]+\.md$/.test(relative(adr)), `ADR のパスが不正です: ${id}`);
      const data = parseFrontMatter(text(target, adr));
      demand(ADR_FILE_RE.test(posix.basename(adr)) && nonempty(data?.id), `決定の記録ではありません: ${id} → ${adr}`);
      if (group === 'rules') {
        demand(Number.isInteger(rule) && rule > 0 && nonempty(data.rules?.[rule - 1]?.text),
          `決定の規則が実在しません: ${id} → ${adr} の ${rule} 番`);
      }
    }
  }
  const recorded = { decisions: new Map(), rules: new Map() };
  const merged = [];
  const mergedDecisions = [];
  function record(group, ids, location) {
    for (const id of rows(ids, 'legacy_ids')) {
      demand(nonempty(id) && !recorded[group].has(id), `ADR に元 ID が重複しているか空です: ${id}`);
      recorded[group].set(id, location);
    }
  }
  for (const adr of target.list('docs/adr').filter((file) => /^docs\/adr\/[^/]+\.md$/.test(file))) {
    const data = parseFrontMatter(text(target, adr));
    if (!data) continue;
    const decisionIds = data.legacy_decision_ids ?? [];
    record('decisions', decisionIds, { adr });
    if (decisionIds.length > 1) mergedDecisions.push({ adr, legacy_decision_ids: decisionIds });
    for (const [index, entry] of (data.rules || []).entries()) {
      const rule = index + 1;
      const ids = entry.legacy_rule_ids ?? [];
      record('rules', ids, { adr, rule });
      if (ids.length > 1) merged.push({ adr, rule, legacy_rule_ids: ids });
    }
  }
  for (const group of ['decisions', 'rules']) {
    sameKeys(actual[group], recorded[group], 'ADR の元 ID');
    for (const [id, location] of recorded[group]) {
      const { adr, rule } = actual[group].get(id);
      demand(location.adr === adr && location.rule === rule, `ADR の元 ID が対応表と一致しません: ${id}`);
    }
  }
  return { decisions: expected.decisions.size, rules: expected.rules.size,
    review: { merged_rules: { count: merged.length, items: merged },
      merged_decisions: { count: mergedDecisions.length, items: mergedDecisions } }, ...unchecked('decisions') };
}

// Markdown の明示リンク、インラインコードのファイル参照、YAML/JSON の $ref を比較する。
const link = /(!?\[[^\]\n]*\]\(<?)([^<>\n)]+?)(>?\s*(?:["'][^\n)]*["'])?\))|((?:"\$ref"|\$ref)\s*:\s*["']?)([^\s"',}\n]+)()|(`)([^\s`<>]+\.(?:md|ya?ml|json)(?:#[^`\n]*)?)(`)/g;
const fileReference = /[^\s`"'<>()[\]|#、。：「」『』（）【】？！，；]+\.(?:md|ya?ml|json)(?:#[^\s`"'<>()[\]|、。：「」『』（）【】？！，；]+)?/gi;
const remote = (value) => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value);

function localLink(file, link, tree) {
  const i = link.indexOf('#');
  const name = decodeURIComponent(i < 0 ? link : link.slice(0, i));
  const fragment = i < 0 ? '' : decodeURIComponent(link.slice(i + 1));
  const destination = name ? relative(posix.normalize(posix.join(posix.dirname(file), name))) : file;
  demand(!name.startsWith('/') && tree.has(destination), `参照先がありません: ${file} → ${link}`);
  if (fragment && destination.endsWith('.md')) {
    const body = text(tree, destination);
    const anchor = [...body.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)].some((match) => match[1] === fragment);
    const heading = [...body.matchAll(/^#{1,6} (.+)$/gm)].some((match) =>
      match[1].trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-') === fragment);
    demand(anchor || heading, `参照先の見出しがありません: ${file} → ${link}`);
  }
  if (fragment && /\.(ya?ml|json)$/i.test(destination) && fragment.startsWith('/')) {
    let node = yaml(tree, destination);
    for (const part of fragment.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))) {
      demand(node && Object.hasOwn(node, part), `参照先の項目がありません: ${file} → ${link}`);
      node = node[part];
    }
  }
  return { destination, fragment, fragmentText: i < 0 ? '' : link.slice(i) };
}

function copiedReference(file, value, destinations, exact = false) {
  if (remote(value)) return undefined;
  const i = value.indexOf('#');
  let name;
  try { name = decodeURIComponent(i < 0 ? value : value.slice(0, i)); } catch { return undefined; }
  if (!name || posix.isAbsolute(name)) return undefined;
  const adjacent = posix.normalize(posix.join(posix.dirname(file), name));
  const aliases = [...destinations.keys()].filter((candidate) => candidate.endsWith(`/${name.replace(/^\.\//, '')}`));
  const to = destinations.get(adjacent) || (!exact && (destinations.get(name)
    || (aliases.length === 1 && destinations.get(aliases[0]))));
  return to && { to, fragment: i < 0 ? '' : value.slice(i) };
}

function rewriteCopiedReferences(value, from, to, destinations, target, options = {}) {
  if (Array.isArray(value)) return value.map((item) => rewriteCopiedReferences(item, from, to, destinations, target, options));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, rewriteCopiedReferences(item, from, to, destinations, target, options)]));
  if (typeof value !== 'string') return value;
  const rewrite = (ref) => {
    const copy = copiedReference(from, ref, destinations, options.exact);
    if (!copy) return ref;
    const destination = posix.relative(posix.dirname(to), copy.to).split('/').map(encodeURIComponent).join('/');
    localLink(to, destination + copy.fragment, target);
    // 照合時は未解決の文字列と区別し、双方が対応表の同じコピー先を指すことを求める。
    return (options.compare ? '\u0000' : '') + destination + copy.fragment;
  };
  const wholeValue = rewrite(value);
  if (wholeValue !== value) return wholeValue;
  return value.replace(new RegExp(`${link.source}|(${fileReference.source})`, 'gi'),
    (whole, a, b, c, d, e, f, g, h, i, bare) => bare ? rewrite(bare)
      : (a || d || g) + rewrite(b || e || h) + (c || f || i || ''));
}

function sameCopy(source, from, to, destinations, removed) {
  const oldLinks = [];
  const inlineReference = (file, value, tree, paths) => {
    const name = decodeURIComponent(value.split('#')[0]);
    const destination = posix.normalize(posix.join(posix.dirname(file), name));
    return name.startsWith('.') || tree.has(destination)
      || [...paths].some((candidate) => candidate.endsWith(`/${name}`));
  };
  const replacement = (body, file, tree, paths, rewrite) => body.replace(link, (whole, a, b, c, d, e, f, g, h, i) => {
    const value = b || e || h;
    if (remote(value)) return whole;
    // 実行時に生成されるファイルの名前など、単なるファイル名の記載は本文として比較する。
    if (h && !inlineReference(file, value, tree, paths)) return whole;
    return (a || d || g) + rewrite(value) + (c || f || i || '');
  });
  const before = replacement(text(source.specs, from), from, source.specs, [...destinations.keys()], (value) => {
    const i = value.indexOf('#');
    oldLinks.push({ name: decodeURIComponent(i < 0 ? value : value.slice(0, i)), suffix: i < 0 ? '' : value.slice(i) });
    return '#';
  });
  let index = 0;
  const after = replacement(text(source.target, to), to, source.target, [...destinations.values()], (value) => {
    const old = oldLinks[index++];
    const next = localLink(to, value, source.target);
    demand(!removed.has(next.destination), `削除予定のパスを参照しています: ${to} → ${value}`);
    demand(old && old.suffix === next.fragmentText, `参照の断片が変わっています: ${to} → ${value}`);
    const oldFile = old.name ? posix.normalize(posix.join(posix.dirname(from), old.name)) : from;
    const aliases = [...destinations.keys()].filter((file) => file.endsWith(`/${old.name.replace(/^\.\//, '')}`));
    const oldApp = source.specPath('design/latest/storybook-app');
    const expected = destinations.get(oldFile) || (aliases.length === 1 && !source.specs.has(oldFile) && destinations.get(aliases[0]))
      || (oldFile.startsWith(`${oldApp}/`) && `${APP}/${oldFile.slice(oldApp.length + 1)}`) || oldFile;
    demand(expected === next.destination,
      `参照が対応表と一致しません: ${to} → ${value}`);
    return '#';
  });
  demand(before === after && index === oldLinks.length, `コピーの本文が一致しません: ${from} → ${to}`);
}

function sourceContractReferences(expected, ownership, types) {
  return new Map([...expected].map(([file, row]) => [file, ownership.has(file) && !file.endsWith('.md')
    ? [] : [...new Set(row.referenced_by.flatMap((ref) =>
      /\.(?:ya?ml|json)$/i.test(ref) ? [...(ownership.get(ref)?.[types] || [])] : []))]]));
}

function verifyCanonicalReferences(target, catalog, required, destinations) {
  for (const { type, source } of catalog) {
    const regulations = [...required].filter(([, types]) => types.includes(type));
    if (!regulations.length) continue;
    const copies = regulations.map(([file]) => destinations.get(file));
    const names = new Set([...regulations.map(([file]) => file), ...copies].map((file) => posix.basename(file)));
    const root = `contracts/${relative(source)}`;
    const references = new Set();
    for (const file of contractFiles(target, root, type,
      (path) => path.startsWith('contracts/') && !path.startsWith('contracts/planned/'))) {
      const body = text(target, file);
      for (const token of body.matchAll(fileReference)) {
        if (remote(token[0])) continue;
        const name = decodeURIComponent(token[0].split('#')[0]);
        if (!names.has(posix.basename(name))) continue;
        references.add(localLink(file, token[0], target).destination);
      }
      for (const match of body.matchAll(link)) {
        const value = match[2] || match[5] || match[8];
        if (remote(value)) continue;
        const name = decodeURIComponent(value.split('#')[0]);
        const resolved = posix.normalize(posix.join(posix.dirname(file), name));
        if (copies.includes(resolved)) references.add(localLink(file, value, target).destination);
      }
    }
    for (const [file] of regulations) demand(references.has(destinations.get(file)),
      `正本の契約からコピーした規約への参照がありません: ${type} → ${file}`);
  }
}

function crossCutting(source) {
  const expected = keyed(crossInventory(source), (row) => row.path, '点検一覧');
  const actual = expected.size || source.target.has(PLANNED_CROSS_CUTTING)
    ? keyed(json(source.target, PLANNED_CROSS_CUTTING), (row) => row.path, PLANNED_CROSS_CUTTING) : new Map();
  sameKeys(expected, actual, PLANNED_CROSS_CUTTING);
  const ownership = contractOwnership(source);
  const copiedPaths = contractPaths(source, ownership);
  const entries = contractEntries(source);
  const required = sourceContractReferences(expected, ownership, 'types');
  const destinations = new Map();
  const catalogPath = 'contracts/contracts.json';
  const catalog = source.target.has(catalogPath) ? rows(json(source.target, catalogPath).contracts, catalogPath) : [];
  for (const [file, row] of actual) {
    demand(!required.get(file).length || row.action === 'copy', `契約が指す規約はコピーしてください: ${file}`);
    demand(!copiedPaths.has(file) || row.action === (required.get(file).length ? 'copy' : 'planned'),
      `契約の参照先は予定の契約に残してください: ${file}`);
    if (row.action === 'copy') {
      demand(relative(row.to).startsWith('contracts/') && !row.to.startsWith('contracts/planned/'),
        `規約は正本の契約の横に置いてください: ${file}`);
      demand(![...destinations.values()].includes(row.to), `規約のコピー先が重複しています: ${row.to}`);
      destinations.set(file, row.to);
    } else if (row.action === 'planned') {
      demand(copiedPaths.has(file), `予定の契約の対象ではありません: ${file}`);
      const planned = `contracts/planned/${file}`;
      demand(source.target.read(planned).equals(source.specs.read(file)), `予定の契約が一致しません: ${file}`);
      const type = [...entries].find(([, entry]) => entry.file === file)?.[0];
      const entry = catalog.find((contract) => contract.type === type);
      destinations.set(file, entry?.source ? `contracts/${relative(entry.source)}` : planned);
    } else if (row.action === 'rules') {
      const ids = markdownIds(text(source.specs, file));
      const rules = keyed(json(source.target, ADR_MAP).rules, (rule) => rule.id, ADR_MAP);
      const listed = keyed(row.ids.map((id) => ({ id })), (rule) => rule.id, file);
      demand(listed.size > 0, `規則 ID がありません: ${file}`);
      sameKeys(new Map([...ids].map((id) => [id])), listed, file);
      for (const id of listed.keys()) demand(rules.has(id), `決定の対応表に規則がありません: ${file} → ${id}`);
    } else if (row.action === 'issue') {
      const issue = checkIssue(source.target, row.to);
      demand(issue.evidence === file || issue.evidence?.startsWith(`${file}#`),
        `登録した課題に元の文書への参照がありません: ${file}`);
    } else {
      demand(['remove', 'regenerate'].includes(row.action) && nonempty(row.reason), `行き先または理由がありません: ${file}`);
    }
  }
  const removed = new Set(removalPaths(source, [...source.baseline.entries.keys()]));
  for (const [file, row] of actual) if (row.action === 'copy') sameCopy(source, file, row.to, destinations, removed);
  verifyCanonicalReferences(source.target, catalog, sourceContractReferences(expected, ownership, 'entryTypes'), destinations);
  return { files: expected.size, copies: [...actual.values()].filter((row) => row.action === 'copy').length,
    ...unchecked('cross-cutting') };
}

function namedUseCases(target) {
  const useCases = keyed(rows(parseYaml(text(target, UC_OUT)).use_cases, UC_OUT), (row) => row.slug, UC_OUT);
  for (const slug of useCases.keys()) demand(!/^uc-(?:[a-f\d]{8}|[a-f\d]{12})$/i.test(slug),
    `機能の仮の slug が残っています: ${slug}`);
  return useCases;
}

function storyTitle(body) {
  body = body.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g,
    (token) => token.startsWith('/') ? token.replace(/[^\r\n]/g, ' ') : token);
  const exported = [...body.matchAll(/^\s*export\s+default\s+(\{|[$\w]+\b)/gm)];
  if (exported.length !== 1) return undefined;
  const [statement, name] = exported[0];
  let meta = body.slice(exported[0].index + statement.length);
  if (name !== '{') {
    const declaration = new RegExp(`^\\s*(?:const|let)\\s+${name.replaceAll('$', '\\$')}(?:\\s*:[^=\\n]+)?\\s*=\\s*\\{`, 'm');
    const match = declaration.exec(body);
    if (!match) return undefined;
    meta = body.slice(match.index + match[0].length);
  }
  // 既定 export のオブジェクト直下にある文字列の title だけを読む。ソースは実行しない。
  const tokens = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[$\w]+|[^\s]/g;
  const parts = [];
  const titles = [];
  let depth = 0;
  for (const [token] of meta.matchAll(tokens)) {
    if (/^\/[/\*]/.test(token)) continue;
    if (depth === 0 && (token === ',' || token === '}')) {
      if (parts.length && (parts[0] === '...' || parts[0] === '.' || parts[0] === '[')) return undefined;
      if (['title', '"title"', "'title'"].includes(parts[0])) {
        if (parts.length !== 3 || parts[1] !== ':' || !/^(['"])[^\\]*\1$/.test(parts[2])) return undefined;
        titles.push(parts[2].slice(1, -1));
      }
      parts.length = 0;
      if (token === '}') return titles.length === 1 ? titles[0] : undefined;
      continue;
    }
    if (!depth) parts.push(token);
    if (['{', '[', '('].includes(token)) depth++;
    if (['}', ']', ')'].includes(token)) depth--;
  }
  return undefined;
}

function screens({ specs, specPath, target }) {
  const event = specPath('design/latest/design-event.yaml');
  const oldApp = specPath('design/latest/storybook-app');
  const oldFiles = specs.list(oldApp, { skip: storybookOutput }).filter((file) => !file.split('/').some(storybookOutput));
  const hasOldList = specs.has(event);
  const outputFiles = target.list(APP, { skip: storybookOutput });
  if (!hasOldList && !oldFiles.length && !target.has(SCREENS) && !outputFiles.length) {
    return { screens: 0, files: 0, applicable: false, unchecked: [], unchecked_details: {} };
  }
  demand(hasOldList && oldFiles.length, '旧版の画面一覧と Storybook が必要です');
  const before = rows(yaml(specs, event).screens, event);
  const after = rows(parseYaml(text(target, SCREENS)).screens, SCREENS);
  const bySlug = namedUseCases(target);
  const key = (name, route, useCase) => JSON.stringify([name, route, useCase].map((value) => value?.normalize('NFC') ?? null));
  const expected = keyed(before, (row) => key(row.name, row.route, row.uc), event);
  const actual = after.flatMap((row) => (rows(row.uc_slugs, 'uc_slugs').length ? row.uc_slugs : [null]).map((slug) => {
    demand(slug === null || bySlug.has(slug), `未知の機能です: ${slug}`);
    return key(row.original_name, row.original_route, bySlug.get(slug)?.uc);
  }));
  demand(isDeepStrictEqual([...new Set(actual)].sort(), [...expected.keys()].sort())
    && actual.length === new Set(actual).size, '元の画面名・経路・機能の組が一致しません');
  const paths = oldFiles.map((file) => `${APP}/${file.slice(oldApp.length + 1)}`).sort();
  demand(isDeepStrictEqual(outputFiles.sort(), paths), 'Storybook のファイル一覧が一致しません');
  for (const file of oldFiles) {
    const to = `${APP}/${file.slice(oldApp.length + 1)}`;
    demand(target.read(to).equals(specs.read(file)), `Storybook の内容が一致しません: ${to}`);
  }
  for (const row of after) {
    const file = `${APP}/src/${relative(row.story)}`;
    demand(paths.includes(file) && /\.stories\.[cm]?[jt]sx?$/.test(file), `Story のファイルを特定できません: ${row.story}`);
    const title = storyTitle(text(target, file));
    const slugs = row.uc_slugs.length ? row.uc_slugs : [null];
    for (const slug of slugs) {
      const original = expected.get(key(row.original_name, row.original_route, bySlug.get(slug)?.uc));
      demand(nonempty(original.story) && nonempty(title) && title.normalize('NFC') === original.story.normalize('NFC'),
        `旧版の画面と Story の表示名が一致しません: ${row.original_name} → ${row.story}`);
    }
  }
  return { screens: before.length, files: oldFiles.length, ...unchecked('screens') };
}

function mentionsPath(body, path, directory) {
  for (let index = body.indexOf(path); index >= 0; index = body.indexOf(path, index + 1)) {
    const before = body.slice(0, index);
    const after = body.slice(index + path.length);
    // 日本語はパスに続く本文にも使われる。別のパスの区切りと拡張子は先に除く。
    const left = /^(?:__|_(?!_)|~~)/.exec(after)?.[0];
    const prefix = left && before.endsWith(left) ? before.slice(0, -left.length) : before;
    if (/[a-z\d._/%+~-]$/i.test(prefix)
      || /\/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(prefix)) continue;
    if (after.startsWith('/')) {
      if (directory && /^\/(?:\*+)?(?=$|[\s`"'<>()[\]|#、。）」』】])/u.test(after)) return true;
      continue;
    }
    if (/^(?:[a-z\d%+-]|\.[a-z\d]|\p{L}+[/.])/iu.test(after)
      || (/^_/.test(after) && !/^_+(?![\w/])/.test(after))) continue;
    return true;
  }
  return false;
}

function instructions(source) {
  const { target, baseline } = source;
  const removed = new Set(removalPaths(source, [...baseline.entries.keys()]));
  const current = listGit(source, ['--cached', '--others', '--exclude-standard']);
  const candidates = new Set([...baseline.entries.keys(), ...current]);
  const directories = new Set();
  const keptParents = new Set();
  for (const entry of baseline.entries.keys()) {
    const parents = removed.has(entry) ? directories : keptParents;
    for (let dir = posix.dirname(entry); dir !== '.'; dir = posix.dirname(dir)) parents.add(dir);
  }
  // 消した後に新しいファイルが残るフォルダ (例: 非機能の表の置き場) は、消す予定のフォルダではない。
  for (const entry of current) {
    if (removed.has(entry)) continue;
    for (let dir = posix.dirname(entry); dir !== '.'; dir = posix.dirname(dir)) keptParents.add(dir);
  }
  const paths = [...[...removed].map((path) => ({ path, directory: false })),
    ...[...directories].filter((dir) => !keptParents.has(dir)).map((path) => ({ path, directory: true }))];
  let files = 0;
  for (const file of [...candidates].filter((file) => /(?:^|\/)(?:CLAUDE|AGENTS)\.md$/.test(file))) {
    if (removed.has(file) || file.startsWith(`${APP}/`) || file.split('/').includes('node_modules')) continue;
    const body = text(target, file);
    demand(!LEGACY_INSTRUCTIONS.test(body), `旧版のスキル名が残っています: ${file}`);
    const decoded = body.replace(/(?:%[\da-f]{2})+/gi, (part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    for (const { path, directory } of paths) {
      const adjacent = posix.relative(posix.dirname(file), path);
      const aliases = [path, `./${path}`, `/${path}`, `${target.root}/${path}`, adjacent, `./${adjacent}`];
      demand(!aliases.some((alias) => alias !== '' && mentionsPath(decoded, alias, directory)),
        `削除予定のパスへの参照が残っています: ${file} → ${path}`);
    }
    files++;
  }
  return { files, ...unchecked('instructions') };
}

function checkIssue(tree, file) {
  demand(/^docs\/feedback\/[^/]+\.md$/.test(relative(file)), `課題ファイルの置き場が不正です: ${file}`);
  const body = text(tree, file);
  const issue = frontmatter(body);
  demand(nonempty(issue?.title) && nonempty(issue.kind) && issue.status === 'open'
    && ['requirements', 'decide', 'foundation', 'scenario', 'contract', 'implementation'].includes(issue.target_step)
    && nonempty(markdownBody(body)), `課題に表題、戻し先、本文が必要です: ${file}`);
  return issue;
}

function issues({ target }) {
  const ledger = 'docs/requirements/adoption-issues.json';
  const files = keyed(json(target, ledger), (row) => row.file, ledger);
  const useCases = namedUseCases(target);
  for (const [file, row] of files) {
    const issue = checkIssue(target, file);
    demand(['requirements', 'contract'].includes(issue.target_step)
      && row.target_step === issue.target_step && nonempty(row.evidence), `課題に元の根拠と行き先が必要です: ${file}`);
    demand(useCases.has(issue.from_uc) && useCases.has(row.from_uc), `課題が未知の機能を参照しています: ${file}`);
    demand(row.from_uc === issue.from_uc && row.title === issue.title && row.evidence === issue.evidence
      && nonempty(row.body) && row.body.trim() === markdownBody(text(target, file)),
    `課題の表題・本文・根拠・機能が下書きと一致しません: ${file}`);
  }
  return { issues: files.size, ...unchecked('issues') };
}

module.exports = { decisions, decisionInventory, crossCutting, screens, instructions, issues, rows, keyed, sameKeys,
  copiedReference, rewriteCopiedReferences,
  json, nonempty, namedUseCases, adrSection, unchecked };
