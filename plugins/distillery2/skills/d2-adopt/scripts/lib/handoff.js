'use strict';

const { posix } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, relative, yaml } = require('./io');
const { crossCutting: crossInventory, listGit } = require('./checks');
const { removalPaths } = require('./source');
const { UC_OUT, PLANNED_CROSS_CUTTING } = require('./artifacts');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');

const ADR_MAP = 'docs/adr/adoption-map.json';
const SCREENS = 'docs/design/screens.yaml';
const APP = 'docs/design/storybook-app';
const storybookOutput = (part) => ['node_modules', 'storybook-static'].includes(part);
const LEGACY_INSTRUCTIONS = /(?<![\w-])(?:distillery-impl|distillery)(?=[:/])|(?<![\w-])dist-(?:impl-(?:bootstrap|feedback|implement|migre|review|run|ui-review|verify)|architecture|design-system|harvest|infrastructure|migre|pipeline|quality-attributes|requirements|spec-stories|spec)(?![\w-])/;
const text = (tree, file) => tree.read(file).toString('utf8');
const json = (tree, file) => JSON.parse(text(tree, file));
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;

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
  const expected = decisionInventory(source);
  const doc = json(source.target, ADR_MAP);
  for (const group of ['decisions', 'rules']) {
    const actual = keyed(doc[group], (row) => row.id, group);
    sameKeys(expected[group], actual, group);
    for (const [id, { adr, rule }] of actual) {
      demand(/^docs\/adr\/[^/]+\.md$/.test(relative(adr)), `ADR のパスが不正です: ${id}`);
      const data = frontmatter(text(source.target, adr));
      demand(nonempty(data?.id), `決定の記録ではありません: ${id} → ${adr}`);
      if (group === 'rules') {
        demand(Number.isInteger(rule) && rule > 0 && nonempty(data.rules?.[rule - 1]?.text),
          `決定の規則が実在しません: ${id} → ${adr} の ${rule} 番`);
      }
    }
  }
  return { decisions: expected.decisions.size, rules: expected.rules.size };
}

// Markdown の明示リンクと YAML/JSON の $ref を比較する。インラインコードや URL 本文は保持する。
const link = /(!?\[[^\]\n]*\]\(<?)([^\s<>\n)]+)(>?[^)\n]*\))|((?:"\$ref"|\$ref)\s*:\s*["']?)([^\s"',}\n]+)()/g;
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

function sameCopy(source, from, to, destinations, removed) {
  const oldLinks = [];
  const replacement = (body, rewrite) => body.replace(link, (whole, a, b, c, d, e, f) => {
    const value = b || e;
    if (remote(value)) return whole;
    return (a || d) + rewrite(value) + (c || f || '');
  });
  const before = replacement(text(source.specs, from), (value) => {
    const i = value.indexOf('#');
    oldLinks.push({ name: decodeURIComponent(i < 0 ? value : value.slice(0, i)), suffix: i < 0 ? '' : value.slice(i) });
    return '#';
  });
  let index = 0;
  const after = replacement(text(source.target, to), (value) => {
    const old = oldLinks[index++];
    const next = localLink(to, value, source.target);
    demand(!removed.has(next.destination), `削除予定のパスを参照しています: ${to} → ${value}`);
    demand(old && old.suffix === next.fragmentText, `参照の断片が変わっています: ${to} → ${value}`);
    const oldFile = old.name ? posix.normalize(posix.join(posix.dirname(from), old.name)) : from;
    const expected = destinations.get(oldFile);
    demand(!expected || expected === next.destination, `参照が対応表と一致しません: ${to} → ${value}`);
    return '#';
  });
  demand(before === after && index === oldLinks.length, `コピーの本文が一致しません: ${from} → ${to}`);
}

function crossCutting(source) {
  const expected = keyed(crossInventory(source), (row) => row.path, '点検一覧');
  const actual = expected.size || source.target.has(PLANNED_CROSS_CUTTING)
    ? keyed(json(source.target, PLANNED_CROSS_CUTTING), (row) => row.path, PLANNED_CROSS_CUTTING) : new Map();
  sameKeys(expected, actual, PLANNED_CROSS_CUTTING);
  const destinations = new Map();
  for (const [file, row] of actual) {
    if (row.action === 'copy') {
      demand(relative(row.to).startsWith('contracts/') && !row.to.startsWith('contracts/planned/'),
        `規約は正本の契約の横に置いてください: ${file}`);
      demand(![...destinations.values()].includes(row.to), `規約のコピー先が重複しています: ${row.to}`);
      destinations.set(file, row.to);
    } else if (row.action === 'planned') {
      const planned = `contracts/planned/${file}`;
      demand(source.target.read(planned).equals(source.specs.read(file)), `予定の契約が一致しません: ${file}`);
      destinations.set(file, planned);
    } else if (row.action === 'rules') {
      const ids = markdownIds(text(source.specs, file));
      const rules = keyed(json(source.target, ADR_MAP).rules, (rule) => rule.id, ADR_MAP);
      const listed = keyed(row.ids.map((id) => ({ id })), (rule) => rule.id, file);
      demand(listed.size > 0, `規則 ID がありません: ${file}`);
      if (ids.size) sameKeys(new Map([...ids].map((id) => [id])), listed, file);
      for (const id of listed.keys()) demand(rules.has(id), `決定の対応表に規則がありません: ${file} → ${id}`);
    } else if (row.action === 'issue') {
      checkIssue(source.target, row.to);
    } else {
      demand(['remove', 'regenerate'].includes(row.action) && nonempty(row.reason), `行き先または理由がありません: ${file}`);
    }
  }
  const removed = new Set(removalPaths(source, [...source.baseline.entries.keys()]));
  for (const [file, row] of actual) if (row.action === 'copy') sameCopy(source, file, row.to, destinations, removed);
  return { files: expected.size, copies: [...actual.values()].filter((row) => row.action === 'copy').length };
}

function screens({ specs, specPath, target }) {
  const event = specPath('design/latest/design-event.yaml');
  const oldApp = specPath('design/latest/storybook-app');
  const oldFiles = specs.list(oldApp, { skip: storybookOutput }).filter((file) => !file.split('/').some(storybookOutput));
  demand(specs.has(event) && oldFiles.length, '旧版の画面一覧と Storybook が必要です');
  const before = rows(yaml(specs, event).screens, event);
  const after = rows(parseYaml(text(target, SCREENS)).screens, SCREENS);
  const uc = rows(parseYaml(text(target, UC_OUT)).use_cases, UC_OUT);
  const bySlug = keyed(uc, (row) => row.slug, UC_OUT);
  const key = (name, route, useCase) => JSON.stringify([name, route, useCase].map((value) => value?.normalize('NFC') ?? null));
  const expected = before.map((row) => key(row.name, row.route, row.uc));
  const actual = after.flatMap((row) => (row.uc_slugs.length ? row.uc_slugs : [null]).map((slug) => {
    demand(slug === null || bySlug.has(slug), `未知の機能です: ${slug}`);
    return key(row.original_name, row.original_route, bySlug.get(slug)?.uc);
  }));
  demand(isDeepStrictEqual([...new Set(actual)].sort(), [...new Set(expected)].sort())
    && actual.length === new Set(actual).size, '元の画面名・経路・機能の組が一致しません');
  const outputFiles = target.list(APP, { skip: storybookOutput });
  const paths = oldFiles.map((file) => `${APP}/${file.slice(oldApp.length + 1)}`).sort();
  demand(isDeepStrictEqual(outputFiles.sort(), paths), 'Storybook のファイル一覧が一致しません');
  for (const file of oldFiles) {
    const to = `${APP}/${file.slice(oldApp.length + 1)}`;
    demand(target.read(to).equals(specs.read(file)), `Storybook の内容が一致しません: ${to}`);
  }
  return { screens: before.length, files: oldFiles.length };
}

function instructions(source) {
  const { target, baseline } = source;
  const removed = new Set(removalPaths(source, [...baseline.entries.keys()]));
  const candidates = new Set([...baseline.entries.keys(), ...listGit(source, ['--cached', '--others', '--exclude-standard'])]);
  const directories = new Map();
  let files = 0;
  for (const file of [...candidates].filter((file) => /(?:^|\/)(?:CLAUDE|AGENTS)\.md$/.test(file))) {
    if (removed.has(file) || file.startsWith(`${APP}/`) || file.split('/').includes('node_modules')) continue;
    const body = text(target, file);
    demand(!LEGACY_INSTRUCTIONS.test(body), `旧版のスキル名が残っています: ${file}`);
    for (const [token] of body.matchAll(/[^\s`"'<>()[\]|#]+\/[^\s`"'<>()[\]|#]*/g)) {
      if (remote(token)) continue;
      const value = token.replace(/[.,:;、。]+$/, '').replace(/\/\*.*$/, '').replace(/\/$/, '');
      const variants = [value];
      try { variants.push(decodeURIComponent(value)); } catch { /* 文字として扱う */ }
      const candidates = variants.flatMap((variant) => [
        variant.startsWith(`${target.root}/`) ? variant.slice(target.root.length + 1) : variant.replace(/^\//, ''),
        posix.normalize(posix.join(posix.dirname(file), variant)),
      ]);
      for (const entry of candidates) {
        if (!directories.has(entry)) {
          const children = entry === '.' ? [] : baseline.list(entry);
          directories.set(entry, children.length > 0 && children.every((path) => removed.has(path)));
        }
        demand(!removed.has(entry) && !directories.get(entry), `削除予定のパスへの参照が残っています: ${file} → ${token}`);
      }
    }
    files++;
  }
  return { files };
}

function checkIssue(tree, file) {
  demand(/^docs\/feedback\/[^/]+\.md$/.test(relative(file)), `課題ファイルの置き場が不正です: ${file}`);
  const body = text(tree, file);
  const issue = frontmatter(body);
  demand(nonempty(issue?.title) && nonempty(issue.kind) && issue.status === 'open'
    && ['requirements', 'decide', 'foundation', 'scenario', 'contract', 'implementation'].includes(issue.target_step)
    && nonempty(body.replace(/^---\r?\n[\s\S]*?\r?\n---/, '')), `課題に表題、戻し先、本文が必要です: ${file}`);
  return issue;
}

function issues({ target }) {
  const ledger = 'docs/requirements/adoption-issues.json';
  const files = keyed(json(target, ledger), (row) => row.file, ledger);
  for (const [file, row] of files) {
    const issue = checkIssue(target, file);
    demand(['requirements', 'contract'].includes(issue.target_step)
      && row.target_step === issue.target_step && nonempty(row.evidence), `課題に元の根拠と行き先が必要です: ${file}`);
    demand(issue.target_step !== 'contract' || /^[a-z\d]+(?:-[a-z\d]+)*$/.test(issue.from_uc || ''),
      `契約の課題には対象の機能の slug が必要です: ${file}`);
  }
  return { issues: files.size };
}

module.exports = { decisions, decisionInventory, crossCutting, screens, instructions, issues, rows, keyed, sameKeys, json, nonempty };
