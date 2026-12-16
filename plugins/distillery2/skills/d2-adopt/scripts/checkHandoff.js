#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { openSource } = require('./lib/source');
const { checkRepo } = require('./lib/repository');
const { demand } = require('./lib/io');
const { decisions, crossCutting, screens, instructions, issues } = require('./lib/handoff');
const { contracts } = require('./lib/handoffContracts');

const checks = { decisions, contracts, 'cross-cutting': crossCutting, screens, instructions, issues };

try {
  const [name, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    repo: { type: 'string' }, source: { type: 'string' }, ref: { type: 'string' },
  } });
  demand(Object.hasOwn(checks, name) && values.repo && values.ref,
    'checkHandoff.js decisions|contracts|cross-cutting|screens|instructions|issues --repo <リポ> --ref <復旧用参照> [--source <仕様の置き場>]');
  checkRepo(values);
  const { unchecked, unchecked_details, review, ...counts } = checks[name](openSource(values));
  console.log(JSON.stringify({ ok: true, counts, errors: [], unchecked, unchecked_details, ...(review && { review }) }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, errors: [error.message] }));
  process.exitCode = 1;
}
