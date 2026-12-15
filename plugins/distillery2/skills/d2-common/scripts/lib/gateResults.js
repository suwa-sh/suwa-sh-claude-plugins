'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('./yaml');
const { hasNoAcceptance, uniqueUseCasesBySlug } = require('./acceptance');

const GATES = ['static', 'unit', 'contract', 'uc-bdd', 'acceptance'];
const NOT_APPLICABLE = 'not_applicable';

function findUseCase(cwd, docsRoot, slug) {
  const file = path.join(cwd, docsRoot, 'requirements', 'use-cases.yaml');
  if (!fs.existsSync(file)) return null;
  const doc = parseYaml(fs.readFileSync(file, 'utf8'));
  return uniqueUseCasesBySlug(doc).get(slug) || null;
}

function acceptanceExemption(name, uc) {
  return name === 'acceptance' && hasNoAcceptance(uc) ? uc.no_acceptance_reason.trim() : null;
}

function gateSucceeded(gate, uc) {
  const reason = acceptanceExemption(gate.name, uc);
  return reason ? gate.status === NOT_APPLICABLE && gate.note === reason : gate.status === 'pass';
}

function gateRecordReady(record, uc, slug) {
  const list = record && record.gates;
  return Boolean(record) && typeof slug === 'string' && uc?.slug === slug && record.uc === slug && record.all_recorded === true && Array.isArray(list)
    && list.length === GATES.length
    && GATES.every(name => list.filter(g => g?.name === name && gateSucceeded(g, uc)).length === 1);
}

module.exports = { GATES, NOT_APPLICABLE, findUseCase, acceptanceExemption, gateSucceeded, gateRecordReady };
