'use strict';

const { parseArgs } = require('node:util');
const { demand, git, rootDir } = require('./io');
const C = require('./checks');
const { checkRepo, verifyUnchanged, removeLegacy, saveScope } = require('./repository');
const { capture, compare } = require('./reports');
const { fileIssueDrafts } = require('./issueDrafts');

const groups = ['documents', 'use-cases', 'contracts', 'scenarios', 'records', 'issues'];

const commands = {
  inspect: (source, opts) => {
    const commit = opts['write-scope'] ? git(source.target.root, ['rev-parse', 'HEAD']).trim() : null;
    const result = C.inspect(source);
    if (result.ok && opts['write-scope']) {
      const scope = saveScope(source, result, opts['write-scope'], opts['allow-setting'] || [], commit);
      result.scope = { file: opts['write-scope'], commit: scope.commit };
      result.settings_files = scope.settings_files;
    }
    return result;
  },
  'copy-documents': C.copyDocuments,
  'copy-use-cases': C.copyUseCases,
  'copy-contracts': C.copyContracts,
  'tag-scenarios': C.copyScenarios,
  'copy-records': (source) => {
    const { files, counts, notes } = C.completedRecords(source);
    return { files: C.writeAll(source.target, files), counts, notes };
  },
  'copy-issues': (source, opts) => {
    if (opts.drafts !== undefined) return fileIssueDrafts(source, opts.drafts);
    const files = C.issueData(source);
    return { files: C.writeAll(source.target, files), count: files.size };
  },
  'verify-copies': (source, opts) => {
    const selected = (opts.only || groups.join(',')).split(',');
    demand(selected.every((group) => groups.includes(group)), '--only に指定した成果物の種類が不明です');
    demand(['copied', 'final'].includes(opts.phase), '--phase copied または --phase final を指定してください');
    return C.verifyCopies(source, new Set(selected), opts.phase);
  },
  'verify-unchanged': (source, opts) => verifyUnchanged(source, opts.scope),
  'remove-legacy': (source, opts) => removeLegacy(source, opts.scope, opts['dry-run'] || false),
};

function run(command) {
  let result;
  try {
    const options = { repo: { type: 'string' }, source: { type: 'string' } };
    if (command !== 'inspect' && command !== 'test-results') options.ref = { type: 'string' };
    if (command === 'inspect') {
      options['write-scope'] = { type: 'string' };
      options['allow-setting'] = { type: 'string', multiple: true };
    }
    if (['remove-legacy', 'verify-unchanged'].includes(command)) options.scope = { type: 'string' };
    if (command === 'remove-legacy') options['dry-run'] = { type: 'boolean' };
    if (command === 'verify-copies') Object.assign(options, { only: { type: 'string' }, phase: { type: 'string' } });
    if (command === 'copy-issues') options.drafts = { type: 'string' };
    if (command === 'test-results') Object.assign(options, {
      mode: { type: 'string' }, reports: { type: 'string' }, before: { type: 'string' }, 'retry-reports': { type: 'string' },
    });
    const { values: opts } = parseArgs({ options });
    demand(opts.repo, '--repo が必要です');
    checkRepo(opts);
    demand(!opts['allow-setting'] || opts['write-scope'], '--allow-setting には --write-scope が必要です');
    if (command === 'test-results') {
      demand(opts.reports, '--reports にレポート一覧を指定してください');
      demand(opts.mode === 'capture' || (opts.mode === 'compare' && opts.before), '--mode capture または --mode compare --before <JSON> を指定してください');
      demand(!opts['retry-reports'] || opts.mode === 'compare', '--retry-reports は比較時だけ指定できます');
      const root = rootDir(opts.repo);
      result = opts.mode === 'capture' ? capture(root, opts.reports) : compare(root, opts.before, opts.reports, opts['retry-reports']);
    } else {
      result = commands[command](C.openSource(opts), opts);
    }
  } catch (error) {
    result = { ok: false, errors: [error.message] };
  }
  const output = { ok: true, ...result };
  process.stdout.write(`${JSON.stringify(output)}\n`);
  if (!output.ok) process.exitCode = 1;
}

module.exports = { run };
