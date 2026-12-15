'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { demand, git, locate, lstat, relative, disk, inside, snapshot, writeAll, rootDir } = require('./io');
const { removalPaths } = require('./source');
const { equalBytes, scenarioContext, scenarioContent, listGit, copyInventory } = require('./checks');
const { globToRe, globProblems } = require('../../../d2-common/scripts/lib/glob');

const plainFile = ({ mode }) => /^100[67]/.test(mode);

function settingFiles(patterns, entries, removal) {
  demand(Array.isArray(patterns), '設定を変更できるパスの一覧が不正です');
  const rules = patterns.map((pattern) => {
    relative(pattern);
    demand(!globProblems(pattern).length, `設定のパスの形が不正です: ${pattern}`);
    return globToRe(pattern);
  });
  return [...entries].filter(([file, entry]) => plainFile(entry) && !removal.has(file) && !file.endsWith('.feature')
    && rules.some((rule) => rule.test(file))).map(([file]) => file).sort();
}

function scopeLocation(root, file) {
  const absolute = path.resolve(file);
  let current = path.parse(absolute).root;
  const parts = absolute.slice(current.length).split(path.sep);
  while (parts.length > 1 && !inside(root, current)) {
    const next = path.join(current, parts.shift());
    current = lstat(next) ? rootDir(next) : next;
  }
  return locate(current, parts.join('/'));
}

function specificationRepo(source) {
  if (source.specs.root === source.target.root) return source.target.root;
  let top;
  try { top = git(source.specs.root, ['rev-parse', '--show-toplevel']).trim(); }
  catch { return source.specs.root; }
  return rootDir(top);
}

function saveScope(source, inspection, file, settings, commit) {
  demand(git(source.target.root, ['rev-parse', 'HEAD']).trim() === commit, '点検中に乗り換え先の commit が変わりました');
  const entries = snapshot(source.target.root, commit).entries;
  const remove = inspection.remove.map(relative).sort();
  demand(remove.every((entry) => entries.has(entry) && plainFile(entries.get(entry))), '点検した commit に通常ファイルとして存在しない削除候補があります');
  const scope = { version: 1, source: inspection.source, repo: inspection.repo, commit,
    copy: inspection.copy, remove, settings,
    settings_files: settingFiles(settings, entries, new Set(remove)) };
  const absolute = scopeLocation(source.target.root, file);
  const specRoot = path.join(source.specs.root, source.prefix);
  const specRepo = specificationRepo(source);
  demand(!inside(specRoot, absolute) && (specRepo === source.target.root || !inside(specRepo, absolute)),
    '範囲の控えは仕様を読み込む場所の外に書いてください');
  writeAll(disk(path.dirname(absolute)), [[path.basename(absolute), `${JSON.stringify(scope, null, 2)}\n`]]);
  return scope;
}

function readScope(source, file) {
  demand(file && source.baseline, '範囲の控え --scope と復旧用の --ref が必要です');
  const absolute = scopeLocation(source.target.root, file);
  const scope = JSON.parse(disk(path.dirname(absolute)).read(path.basename(absolute)));
  demand(scope?.version === 1 && scope.repo === source.target.root && scope.commit === source.baseline.sha
    && scope.source?.root === source.specs.root && scope.source?.prefix === source.prefix,
  '範囲の控えの仕様の置き場・リポ・commit が引数と一致しません');
  try { git(source.target.root, ['merge-base', '--is-ancestor', scope.commit, 'HEAD']); }
  catch { throw new Error('点検した commit が現在の履歴にありません'); }
  const entries = source.baseline.entries;
  const expected = removalPaths(source, [...entries.keys()]).sort();
  demand(isDeepStrictEqual(scope.remove, expected) && expected.every((entry) => plainFile(entries.get(entry))),
    '範囲の控えの削除一覧が点検した commit と一致しません');
  demand(isDeepStrictEqual(scope.settings_files, settingFiles(scope.settings, entries, new Set(expected))),
    '範囲の控えの設定一覧が点検した commit と一致しません');
  const expectedCopy = JSON.parse(JSON.stringify(copyInventory(source)));
  demand(isDeepStrictEqual(scope.copy, expectedCopy),
    '範囲の控えの写しの一覧が仕様の置き場または点検した commit と一致しません');
  return scope;
}

function verifyUnchanged(source, scopeFile) {
  const scope = readScope(source, scopeFile);
  const legacy = new Set(scope.remove);
  const settings = new Set(scope.settings_files);
  const classifyFiles = { legacy_documents: [], scenarios: [], protected: [], settings: [] };
  const changedSettings = [];
  const errors = [];
  const context = scenarioContext(source);
  for (const [file, entry] of source.baseline.entries) {
    const kind = legacy.has(file) ? 'legacy_documents' : file.endsWith('.feature') ? 'scenarios'
      : settings.has(file) ? 'settings' : 'protected';
    classifyFiles[kind].push(file);
    if (kind === 'legacy_documents') continue;
    // サブモジュールやリンクを読み込み先として使わない。
    if (!plainFile(entry)) {
      errors.push(`復旧用の参照に通常ファイル以外があります: ${file}`);
      continue;
    }
    const unchanged = kind === 'scenarios'
      ? equalBytes(source.target, file, scenarioContent(source, context, file))
      : source.target.has(file) && git(source.target.root, ['hash-object', '--no-filters', '--', file]).trim() === entry.id;
    if (unchanged) continue;
    if (kind === 'settings') changedSettings.push(file);
    else errors.push(`${kind === 'scenarios' ? 'シナリオ' : '保護対象'}が変わりました: ${file}`);
  }
  const newFiles = [...new Set(listGit(source, ['--cached', '--others', '--exclude-standard']))]
    .filter((file) => !source.baseline.entries.has(file) && lstat(locate(source.target.root, file))).sort();
  return { ok: !errors.length, errors, classified: classifyFiles, changed_settings: changedSettings, new_files: newFiles };
}

function removeLegacy(source, scopeFile, dryRun) {
  const files = readScope(source, scopeFile).remove;
  const pending = files.filter((file) => lstat(locate(source.target.root, file)));
  for (const file of pending) {
    demand(source.baseline.has(file), `復旧用の参照に無いので削除できません: ${file}`);
    demand(equalBytes(source.target, file, source.baseline.read(file)), `復旧用の参照から変更されているため削除できません: ${file}`);
  }
  if (!dryRun) for (const file of pending) fs.unlinkSync(locate(source.target.root, file));
  return { ref: source.baseline.sha, dry_run: dryRun, files: pending, skipped: files.filter((file) => !pending.includes(file)) };
}

function checkRepo(opts) {
  const root = fs.realpathSync(path.resolve(opts.repo));
  demand(git(root, ['rev-parse', '--show-toplevel']).trim() === root, '--repo は Git リポのルートを指定してください');
}

module.exports = { checkRepo, verifyUnchanged, removeLegacy, saveScope };
