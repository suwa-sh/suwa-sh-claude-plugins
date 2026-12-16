#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const commands = require('./lib/adoptionState');

function main() {
  const [command, ...args] = process.argv.slice(2);
  let output;
  try {
    const options = { repo: { type: 'string' } };
    if (['detect', 'begin'].includes(command)) options.source = { type: 'string' };
    if (command === 'update') Object.assign(options, { step: { type: 'string' }, 'pending-page': { type: 'string' } });
    if (command === 'finish') options.counts = { type: 'string' };
    const { values } = parseArgs({ args, options });
    if (!['workspace', 'detect', 'begin', 'update', 'finish', 'abort', 'integrate'].includes(command) || !values.repo) {
      throw new Error('adoptionState.js workspace|detect|begin|update|finish|abort|integrate --repo <リポのルート>');
    }
    output = { ok: true, ...commands[command](values) };
  } catch (error) {
    output = { ok: false, ...(command === 'detect' ? { action: 'stop' } : {}), errors: [error.message] };
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
  if (!output.ok) process.exitCode = 1;
}

main();
