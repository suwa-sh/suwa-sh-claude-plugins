'use strict';

const { parseYaml: parseApprovalYaml } = require('./approvalYaml');
const { createHash } = require('node:crypto');
const { asYaml, demand, optionalYaml, relative, yaml } = require('./io');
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

function approvalFor(source, ucId) {
  const status = source.status.get(ucId);
  const review = status.stages?.S9_review;
  demand(review?.status === 'approved' || (review?.status === 'done' && review.state === 'approved'),
    `S9 の人の承認がありません: ${ucId}`);
  const id = review.approval_event || review.approved_event || review.event;
  const event = loadEvent(source, id, ucId, 'review_approved');
  demand(typeof event.payload?.user_answer === 'string' && event.payload.user_answer.trim(),
    `S9 の人の回答がありません: ${ucId}`);
  const attempt = status.current_attempt;
  const recorded = [event.attempt, event.payload.attempt].filter((value) => value !== undefined);
  demand(recorded.every((value) => value === attempt), `S9 が別の試行です: ${ucId}`);
  const digest = event.payload.implementation_review_evidence.assumption_evidence_sha256;
  const generatedId = event.payload.review_evidence_event_id;
  const expectedId = review.review_evidence_event || review.review_event;
  if (generatedId || expectedId) {
    demand(generatedId && (!expectedId || generatedId === expectedId), `S9 の確認資料が一致しません: ${ucId}`);
    const generated = loadEvent(source, generatedId, ucId, 'stage_completed');
    demand(generated.stage === 'S9' && (generated.attempt === undefined || generated.attempt === attempt)
      && generated.payload.implementation_review_evidence.assumption_evidence_sha256 === digest,
    `S9 の確認資料の試行または指紋が一致しません: ${ucId}`);
  }
  const marker = optionalYaml(source.original, `${IMPL}/${ucId}/stages/S9_review_generated.done.yaml`);
  if (marker) {
    demand(marker.stage === 'S9' && marker.uc_id === ucId
      && (marker.tier_impl_attempt === undefined || marker.tier_impl_attempt === attempt)
      && marker.implementation_review_evidence?.assumption_evidence_sha256 === digest,
    `S9 の完了の記録が承認と一致しません: ${ucId}`);
  }
  demand(recorded.length || (generatedId && marker?.manifest_sha256) || event.payload.implementation_review_evidence.tiers?.length,
    `S9 の承認と現在の試行を結ぶ記録がありません: ${ucId}`);
  return { event, marker };
}

const decisionKey = ({ tier, id }) => JSON.stringify([tier, id]);

function sourceDecisions(approval) {
  const decisions = approval.payload.assumption_decisions ?? [];
  demand(Array.isArray(decisions), `前提の承認判断を読めません: ${approval.event_id}`);
  return decisions;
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
    const { event: approval, marker } = approvalFor(source, uc.uc_id);
    const reviewId = approval.event_id;
    const run = `.distillery/runs/${uc.slug}`;
    const hashes = [];
    const oldHashes = [];
    const eligible = new Map();
    const evidence = approval.payload.implementation_review_evidence;
    const approvalTiers = evidence.tiers;
    const attempt = status.current_attempt;
    const tiers = uc.tiers || [];
    const verifyTiers = status.stages?.S5_verify || {};
    const implTiers = status.stages?.S4_tier_impl || {};
    const sameTiers = (ids) => ids.length === tiers.length && new Set(ids).size === tiers.length
      && tiers.every((tier) => ids.includes(tier));
    demand(Number.isInteger(attempt) && attempt > 0 && new Set(tiers).size === tiers.length
      && sameTiers(Object.keys(implTiers)) && sameTiers(Object.keys(verifyTiers)),
    `現在の試行に必要な実装・検証ティアがそろっていません: ${uc.uc_id}`);
    demand(approvalTiers === undefined || (Array.isArray(approvalTiers) && sameTiers(approvalTiers.map(({ tier }) => tier))),
      `承認のティアが一致しません: ${uc.uc_id}`);
    for (const tier of tiers) {
      segment(tier);
      const impl = implTiers[tier];
      const verify = verifyTiers[tier];
      demand(impl?.status === 'done' && verify?.status === 'done' && impl.attempt === attempt && verify.attempt === attempt,
        `有効な実装と検証の試行を特定できません: ${uc.uc_id}/${tier}`);
      const dir = `${IMPL}/${uc.uc_id}/stages/attempt-${attempt}`;
      const errors = shapeErrors(source, 'attempt', { dir, tier });
      demand(!errors.length, `古い実装記録です。dist-impl-migre を実行してください: ${errors.join('、')}`);
      const recordFile = `${dir}/S4_tier-impl.${tier}.assumptions.yaml`;
      const findingsFile = `${dir}/S5_verify.${tier}.findings.yaml`;
      for (const [stage, name] of [['S4', 'S4_tier-impl'], ['S5', 'S5_verify']]) {
        const done = yaml(source.original, `${dir}/${name}.${tier}.done.yaml`);
        demand(done.stage === stage && done.uc_id === uc.uc_id && done.tier === tier
          && done.attempt === attempt && done.result === 'pass', `完了の記録が一致しません: ${uc.uc_id}/${tier}/${stage}`);
        if (marker?.manifest_sha256) demand(done.manifest_sha256 === marker.manifest_sha256,
          `S9 と完了の記録の入力が一致しません: ${uc.uc_id}/${tier}/${stage}`);
      }
      const oldRecord = parseApprovalYaml(source.original.read(recordFile).toString('utf8'));
      const oldFindings = parseApprovalYaml(source.original.read(findingsFile).toString('utf8'));
      const oldHash = {
        tier,
        assumptions_sha256: canonicalHash(oldRecord.assumptions, RECORD_HASH_KEYS),
        assumption_verdicts_sha256: canonicalHash(oldFindings.assumption_verdicts, VERDICT_HASH_KEYS),
      };
      oldHashes.push(oldHash);
      const record = yaml(source.original, recordFile);
      const findings = yaml(source.original, findingsFile);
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
      const proof = approvalTiers?.find((item) => item.tier === tier);
      const recheck = tiers.length === 1 ? approval.payload.assumption_hash_recheck : null;
      const sameHashes = (entry) => entry.assumptions_sha256 === oldHash.assumptions_sha256
        && entry.assumption_verdicts_sha256 === oldHash.assumption_verdicts_sha256;
      demand((!proof || (proof.attempt === attempt && sameHashes(proof))) && (!recheck || sameHashes(recheck)),
        `旧版の承認時の指紋または試行が一致しません: ${uc.uc_id}/${tier}`);
      eligible.set(tier, { verdictsById, recordsById });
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
    const digest = evidenceHash(hashes);
    demand(evidenceHash(oldHashes) === evidence.assumption_evidence_sha256,
      `旧版の承認時の全体の指紋が一致しません: ${uc.uc_id}`);
    const decisions = [];
    const seen = new Set();
    for (const decision of sourceDecisions(approval)) {
      const key = decisionKey(decision);
      demand(eligible.get(decision.tier)?.verdictsById.has(decision.id) && !seen.has(key)
        && ['confirmed', 'auto_confirmed', 'rejected'].includes(decision.decision)
        && (decision.decision !== 'rejected' || decision.resolution === 'spec_change')
        && (decision.attempt === undefined || decision.attempt === attempt),
      `旧版の承認判断の行き先を特定できません: ${uc.uc_id}/${decision.tier}/${decision.id}`);
      seen.add(key);
      if (decision.decision === 'auto_confirmed') {
        decisions.push({ ...decision, decision: 'confirmed', by: 'recommended', legacy_decision: 'auto_confirmed' });
      } else {
        decisions.push({ ...decision, by: decision.by || 'human' });
      }
    }
    for (const [tier, { recordsById }] of eligible) for (const id of recordsById.keys()) {
      demand(seen.has(decisionKey({ tier, id })), `前提に対する旧版の承認判断がありません: ${uc.uc_id}/${tier}/${id}`);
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

// 変換結果から件数を逆算せず、旧版の S9 イベントを直接読む。
function checkDecisionCoverage(source) {
  const errors = [];
  let total = 0;
  for (const uc of useCaseData(source).doc.use_cases.filter((entry) => entry.status === 'done')) {
    const expected = sourceDecisions(approvalFor(source, uc.uc_id).event).map(decisionKey).sort();
    total += expected.length;
    const file = `.distillery/runs/${uc.slug}/events.jsonl`;
    if (!source.target.has(file)) {
      errors.push(`承認判断の記録がありません: ${file}`);
      continue;
    }
    const actual = source.target.read(file).toString('utf8').trim().split('\n')
      .map((line) => JSON.parse(line)).filter((event) => event.type === 'review_approved')
      .flatMap((event) => event.assumption_decisions || []).map(decisionKey).sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) errors.push(`旧版と先の承認判断の対応が一致しません: ${uc.uc_id}`);
  }
  return { errors, total };
}

module.exports = { completedRecords, checkDecisionCoverage };
