#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { openSource } = require('./lib/source');
const { checkRepo } = require('./lib/repository');
const { demand, disk, rootDir, snapshot } = require('./lib/io');
const { decisions, crossCutting, screens, instructions, issues } = require('./lib/handoff');
const { contracts, contractItems } = require('./lib/handoffContracts');

const checks = { decisions, contracts, 'cross-cutting': crossCutting, screens, instructions, issues };

try {
  const [name, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    repo: { type: 'string' }, source: { type: 'string' }, ref: { type: 'string' }, base: { type: 'string' },
  } });
  const items = name === 'contract-items';
  demand(values.repo && (items ? values.base && values.ref === undefined && values.source === undefined
    : Object.hasOwn(checks, name) && values.ref && values.base === undefined),
  'checkHandoff.js decisions|contracts|cross-cutting|screens|instructions|issues --repo <リポ> --ref <復旧用参照> [--source <仕様の置き場>]\n'
    + 'checkHandoff.js contract-items --repo <リポ> --base <基盤の契約を作る前の commit>');
  checkRepo(values);
  const root = rootDir(values.repo);
  const { unchecked, unchecked_details, review, ...counts } = items
    ? contractItems(disk(root), snapshot(root, values.base)) : checks[name](openSource(values));
  console.log(JSON.stringify({ ok: true, counts, errors: [], unchecked, unchecked_details, ...(review && { review }) }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, errors: [error.message] }));
  process.exitCode = 1;
}
