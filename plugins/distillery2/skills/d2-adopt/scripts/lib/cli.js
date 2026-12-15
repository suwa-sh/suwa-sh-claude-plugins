'use strict';

const { parseArgs } = require('node:util');
const { demand } = require('./io');
const C = require('./checks');
const { checkRepo, verifyUnchanged, removeLegacy } = require('./repository');
const { capture, compare } = require('./reports');

const groups = ['documents', 'use-cases', 'contracts', 'scenarios', 'records', 'issues'];

const commands = {
  inspect: C.inspect,
  'copy-documents': C.copyDocuments,
  'copy-use-cases': C.copyUseCases,
  'copy-contracts': C.copyContracts,
  'tag-scenarios': C.copyScenarios,
  'copy-records': (source) => {
    const { files, counts, notes } = C.completedRecords(source);
    return { files: C.writeAll(source.target, files), counts, notes };
  },
  'copy-issues': (source) => {
    const files = C.issueData(source);
    return { files: C.writeAll(source.target, files), count: files.size };
  },
  'verify-copies': (source, opts) => {
    const selected = (opts.only || groups.join(',')).split(',');
    demand(selected.every((group) => groups.includes(group)), '--only に指定した成果物の種類が不明です');
    return C.verifyCopies(source, new Set(selected));
  },
  'verify-unchanged': verifyUnchanged,
  'remove-legacy': (source, opts) => removeLegacy(source, opts['dry-run'] || false),
};

function run(command) {
  let result;
  try {
    const options = { repo: { type: 'string' }, source: { type: 'string' } };
    if (command !== 'inspect' && command !== 'test-results') options.ref = { type: 'string' };
    if (command === 'remove-legacy') options['dry-run'] = { type: 'boolean' };
    if (command === 'verify-copies') options.only = { type: 'string' };
    if (command === 'test-results') Object.assign(options, {
      mode: { type: 'string' }, reports: { type: 'string' }, before: { type: 'string' },
    });
    const { values: opts } = parseArgs({ options });
    demand(opts.repo, '--repo が必要です');
    checkRepo(opts);
    if (command === 'test-results') {
      demand(opts.reports, '--reports にレポート一覧を指定してください');
      demand(opts.mode === 'capture' || (opts.mode === 'compare' && opts.before), '--mode capture または --mode compare --before <JSON> を指定してください');
      result = opts.mode === 'capture' ? capture(opts.reports) : compare(opts.before, opts.reports);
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
