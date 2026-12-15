'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { demand, git, locate, lstat, optionalYaml } = require('./io');
const { removalPaths } = require('./source');
const { equalBytes, scenarioContext, scenarioContent, listGit } = require('./checks');
const { WORKFLOWS_DIR } = require('../../../d2-common/scripts/lib/ciWorkflows');
const { ADR_FILE_RE, parseFrontMatter } = require('../../../d2-decide/scripts/validateAdr');
const { tiersOf, tierOfPath, relToTier } = require('../../../d2-common/scripts/lib/tierPaths');
const { contractPathsOf } = require('../../../d2-common/scripts/lib/contractPaths');
const { scenariosOf, isStepPath, globToRe } = require('../../../d2-common/scripts/lib/scenarios');

function classifier(source) {
  const config = optionalYaml(source.target, '.distillery/config.yaml') || {};
  const adrTiers = source.target.list('docs/adr').filter((file) => ADR_FILE_RE.test(path.posix.basename(file)))
    .map((file) => parseFrontMatter(source.target.read(file).toString()))
    .filter((adr) => adr?.status === 'accepted').flatMap((adr) => adr.tiers || []);
  const tiers = tiersOf({ tiers: [...(config.tiers || []), ...adrTiers, ...(source.config?.tiers || [])] });
  const layout = scenariosOf(config);
  const contracts = contractPathsOf(config);
  const settings = new Set(['.distillery/config.yaml', '.gitignore', '.gitattributes', '.editorconfig']);
  function commandSettings(dir, commands) {
    for (const command of Object.values(commands || {})) {
      if (typeof command !== 'string') continue;
      const tool = /^\s*([a-z][a-z0-9-]*)(?:\s|$)/i.exec(command)?.[1];
      if (tool) settings.add(path.posix.join(dir, `.${tool}/${tool}.toml`));
      for (const match of command.matchAll(/(?:^|\s)--config(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/g)) {
        const file = path.posix.normalize(path.posix.join(dir, match[1] || match[2] || match[3]));
        settings.add(file);
      }
    }
  }
  commandSettings('', source.config?.integration_commands);
  commandSettings('', config.commands);
  for (const tier of [...(source.config?.tiers || []), ...(config.tiers || [])]) commandSettings(tier.dir || '', tier.commands);
  const unit = (config.tiers || []).flatMap((tier) =>
    (Array.isArray(tier.unit_tests) ? tier.unit_tests : []).map((pattern) => globToRe(path.posix.join(tier.dir, pattern))));
  const legacy = new Set(removalPaths(source, [...source.baseline.entries.keys()]));
  return (file) => {
    if (legacy.has(file)) return 'legacy_documents';
    if (file.endsWith('.feature')) return 'scenarios';
    if (contracts.isMigration(file) || contracts.isContractTest(file) || isStepPath(layout, file)
      || unit.some((pattern) => pattern.test(file))) return 'protected';
    const base = path.posix.basename(file);
    if (/^(?:AGENTS|CLAUDE)\.md$/.test(base) || /^(?:\.gitignore|\.gitattributes|\.editorconfig)$/.test(base)) return 'settings';
    if (file.startsWith(`${WORKFLOWS_DIR}/`) && /\.ya?ml$/.test(base)) return 'settings';
    const tier = tierOfPath(file, tiers);
    const local = tier ? relToTier(file, tiers) : file;
    // ティア直下とリポ直下の依存定義。設定として特定できないファイルは保護する。
    if (!local.includes('/') && /^(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|pyproject\.toml|requirements\.txt|uv\.lock|go\.(?:mod|sum)|Cargo\.(?:toml|lock)|Gemfile(?:\.lock)?|pom\.xml)$/.test(base)) return 'settings';
    if (!local.includes('/') && /^(?:[\w.-]+\.config\.[\w]+|\.[a-z][\w-]*rc(?:\.[\w]+)?)$/i.test(base)) return 'settings';
    if (settings.has(file)) return 'settings';
    return 'protected';
  };
}

function verifyUnchanged(source) {
  demand(source.baseline, '変えていないことの検査には --ref が必要です');
  const classify = classifier(source);
  const classifyFiles = { legacy_documents: [], scenarios: [], protected: [], settings: [] };
  const changedSettings = [];
  const errors = [];
  const context = scenarioContext(source);
  for (const [file, entry] of source.baseline.entries) {
    const kind = classify(file);
    classifyFiles[kind].push(file);
    if (kind === 'legacy_documents') continue;
    // サブモジュールやリンクを読み込み先として使わない。
    if (!/^100[67]/.test(entry.mode)) {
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

function removeLegacy(source, dryRun) {
  demand(source.baseline, '削除には --ref が必要です');
  const tracked = listGit(source, ['--cached']);
  const files = removalPaths(source, [...new Set([...tracked, ...source.baseline.entries.keys()])]);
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

module.exports = { checkRepo, verifyUnchanged, removeLegacy };
