'use strict';

const { createHash } = require('node:crypto');
const { asYaml, demand, relative, yaml } = require('./io');
const { IMPL, REQUIREMENTS, shapeErrors } = require('./source');
const { useCaseData } = require('./artifacts');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { acceptanceIndex, ucAcceptance } = require('../../../d2-common/scripts/lib/acceptance');
const { evidenceHash, canonicalHash, RECORD_HASH_KEYS, VERDICT_HASH_KEYS } = require('../../../d2-implement/scripts/validateAssumptions');

function segment(value) {
  demand(typeof value === 'string' && relative(value) === value && !value.includes('/'), `記録の識別子が不正です: ${value}`);
  return value;
}

function loadEvent(source, id, ucId, type) {
  const dir = `docs/impl/events/${segment(id)}`;
  const errors = shapeErrors(source, 'approval', { dir });
  demand(!errors.length, `旧版の承認の証跡を読み取れません。dist-impl-migre を実行してください: ${errors.join('、')}`);
  const event = yaml(source.original, `${dir}/event.yaml`);
  demand(event.type === type && event.uc_id === ucId && event.event_id === id, `旧版のイベントが一致しません: ${id}`);
  return event;
}

function acceptanceDigest(uc, requirements) {
  // runState の acceptance_ids 形式と同じ指紋を旧版の読み取り専用データから作る。
  const items = ucAcceptance(uc, requirements).items.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const bytes = ['acceptance_ids', ...items.map(({ id, text }) => `${id}\n${text ?? ''}`)].join('\n\n');
  return createHash('sha256').update(bytes).digest('hex');
}

function completedRecords(source) {
  const files = new Map();
  const counts = { completed: 0, tiers: 0, assumptions: 0, verdicts: 0, decisions: 0 };
  const notes = [];
  if (!source.useCases.length) return { files, counts, notes };
  const requirements = acceptanceIndex(parseYaml(source.specs.read(source.specPath(REQUIREMENTS)).toString('utf8')));
  for (const uc of useCaseData(source).doc.use_cases.filter((entry) => entry.status === 'done')) {
    counts.completed++;
    const status = source.status.get(uc.uc_id);
    const review = status.stages?.S9_review;
    const reviewId = review?.approval_event || review?.approved_event || (review?.status === 'approved' && review.event);
    const approval = loadEvent(source, reviewId, uc.uc_id, 'review_approved');
    const run = `.distillery/runs/${uc.slug}`;
    const hashes = [];
    const eligible = new Map();
    const approvalTiers = approval.payload?.implementation_review_evidence?.tiers || [];
    for (const [tier, verify] of Object.entries(status.stages?.S5_verify || {})) {
      segment(tier);
      const attempt = verify.attempt;
      const impl = status.stages?.S4_tier_impl?.[tier];
      demand(impl?.status === 'done' && verify.status === 'done' && Number.isInteger(attempt)
        && attempt > 0 && impl.attempt === attempt && attempt <= status.current_attempt,
      `有効な実装と検証の試行を特定できません: ${uc.uc_id}/${tier}`);
      const dir = `${IMPL}/${uc.uc_id}/stages/attempt-${attempt}`;
      const errors = shapeErrors(source, 'attempt', { dir, tier });
      demand(!errors.length, `古い実装記録です。dist-impl-migre を実行してください: ${errors.join('、')}`);
      const record = yaml(source.original, `${dir}/S4_tier-impl.${tier}.assumptions.yaml`);
      const findings = yaml(source.original, `${dir}/S5_verify.${tier}.findings.yaml`);
      for (const value of [record, findings]) {
        demand(value.uc_id === uc.uc_id && value.tier === tier && value.attempt === attempt,
          `別の試行の記録です: ${uc.uc_id}/${tier}/${attempt}`);
        delete value.uc_id;
        value.uc = uc.slug;
        // この版では見出しが省略可能。元の前提と検証根拠の文面を保つ。
        value.schema_version = '2.0';
      }
      const recordsById = new Map(record.assumptions.map((entry) => [entry.id, entry]));
      const verdictsById = new Map(findings.assumption_verdicts.map((entry) => [entry.id, entry]));
      demand(recordsById.size === record.assumptions.length && verdictsById.size === findings.assumption_verdicts.length,
        `前提または判定の ID が重複しています: ${uc.uc_id}/${tier}`);
      for (const [id, entry] of recordsById) {
        const verdict = verdictsById.get(id);
        demand(verdict && verdict.assumption === entry.assumption && verdict.target === entry.target,
          `前提と検証が一致しません: ${uc.uc_id}/${tier}/${id}`);
      }
      const assumptions_sha256 = canonicalHash(record.assumptions, RECORD_HASH_KEYS);
      const assumption_verdicts_sha256 = canonicalHash(findings.assumption_verdicts, VERDICT_HASH_KEYS);
      const proof = approvalTiers.find((item) => item.tier === tier);
      demand(!proof || proof.attempt === attempt, `承認が別の試行を参照しています: ${uc.uc_id}/${tier}`);
      const recheck = approval.payload?.assumption_hash_recheck;
      const approvedProof = proof || (Object.keys(status.stages.S5_verify).length === 1 ? recheck : null);
      const sameProof = !approvedProof || (approvedProof.assumptions_sha256 === assumptions_sha256
        && approvedProof.assumption_verdicts_sha256 === assumption_verdicts_sha256);
      if (!sameProof) notes.push({ uc_id: uc.uc_id, tier, attempt, reason: '承認時の指紋と現存する検証記録が異なるため、前提ごとの承認を持ち込めません。' });
      eligible.set(tier, { attempt, hasProof: Boolean(approvedProof), verdicts: sameProof ? verdictsById : new Map() });
      if (findings.assumptions_sha256 && findings.assumptions_sha256 !== assumptions_sha256) {
        findings.legacy_assumptions_sha256 = findings.assumptions_sha256;
      }
      findings.assumptions_sha256 = assumptions_sha256;
      hashes.push({ tier, assumptions_sha256, assumption_verdicts_sha256 });
      files.set(`${run}/attempt-${attempt}/assumptions.${tier}.yaml`, asYaml(record));
      files.set(`${run}/attempt-${attempt}/findings.${tier}.yaml`, asYaml(findings));
      counts.tiers++;
      counts.assumptions += recordsById.size;
      counts.verdicts += verdictsById.size;
    }
    demand(hashes.length || !uc.tiers?.length, `完了した機能の検証記録がありません: ${uc.uc_id}`);
    const digest = evidenceHash(hashes);
    const oldDigest = approval.payload.implementation_review_evidence.assumption_evidence_sha256;
    if (digest !== oldDigest) for (const [tier, record] of eligible) {
      if (record.hasProof) continue;
      record.verdicts.clear();
      notes.push({ uc_id: uc.uc_id, tier, attempt: record.attempt,
        reason: '承認時と現存する検証記録の全体の指紋が異なり、このティアの承認時の指紋がありません。' });
    }
    const decisions = [];
    for (const decision of approval.payload?.assumption_decisions || []) {
      const relevant = eligible.get(decision.tier);
      if (!relevant?.verdicts.has(decision.id) || (decision.attempt !== undefined && decision.attempt !== relevant.attempt)) continue;
      if (decision.decision === 'auto_confirmed') {
        decisions.push({ ...decision, decision: 'confirmed', by: 'recommended', legacy_decision: 'auto_confirmed' });
      } else {
        decisions.push({ ...decision, by: decision.by || 'human' });
      }
    }
    counts.decisions += decisions.length;
    const ts = approval.created_at;
    demand(typeof ts === 'string' && Number.isFinite(Date.parse(ts)), `承認時刻がありません: ${reviewId}`);
    const event = {
      seq: 1, ts, type: 'review_approved', by: 'human', legacy_event_id: reviewId, attempt: status.current_attempt,
      assumption_decisions: decisions,
      assumption_evidence_sha256: digest,
      legacy_review_evidence: approval.payload?.implementation_review_evidence,
      legacy_assumption_decisions: approval.payload?.assumption_decisions,
      legacy_assumption_hash_recheck: approval.payload?.assumption_hash_recheck,
      legacy_user_answer: approval.payload?.user_answer,
    };
    files.set(`${run}/events.jsonl`, `${JSON.stringify(event)}\n`);
    files.set(`${run}/stages/deliver.done.yaml`, asYaml({
      stage: 'deliver', completed_at: status.completed_at || ts,
      base_head: status.git_delivery?.base_head, acceptance_sha256: acceptanceDigest(uc, requirements),
      adopted_from: { kind: 'distillery-impl', uc_id: uc.uc_id, review_event: reviewId, attempt: status.current_attempt },
    }));
  }
  return { files, counts, notes };
}

module.exports = { completedRecords };
