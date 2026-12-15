'use strict';

const { parseYaml: parseApprovalYaml } = require('./approvalYaml');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const { asYaml, demand, optionalYaml, relative, yaml } = require('./io');
const { IMPL, REQUIREMENTS, shapeErrors, statusFiles, orphanStatusErrors } = require('./source');
const { useCaseData } = require('./artifacts');
const { parseYaml } = require('../../../d2-common/scripts/lib/yaml');
const { acceptanceIndex, ucAcceptance } = require('../../../d2-common/scripts/lib/acceptance');
const { canonicalHash, VERDICT_HASH_KEYS } = require('../../../d2-implement/scripts/validateAssumptions');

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

function approvalFor(source, uc) {
  const { uc_id: ucId, tiers } = uc;
  const status = source.status.get(ucId);
  const review = status.stages?.S9_review;
  demand(review?.status === 'approved' || (review?.status === 'done' && review.state === 'approved'),
    `S9 の人の承認がありません: ${ucId}`);
  const id = review.approval_event || review.approved_event || review.event;
  const event = loadEvent(source, id, ucId, 'review_approved');
  demand(typeof event.payload?.user_answer === 'string' && event.payload.user_answer.trim(),
    `S9 の人の回答がありません: ${ucId}`);
  const attempt = status.current_attempt;
  const tierAttempts = (holder) => {
    const rows = holder?.implementation_review_evidence?.tiers;
    if (rows === undefined) return [];
    demand(Array.isArray(rows) && isDeepStrictEqual(rows.map((row) => row?.tier).sort(), [...tiers].sort()),
      `S9 の証拠のティアが現在の試行と一致しません: ${ucId}`);
    return rows.map((row) => row.attempt ?? null);
  };
  const recorded = [event.attempt, event.payload.attempt, ...tierAttempts(event.payload)];
  const generatedId = event.payload.review_evidence_event_id;
  const expectedId = review.review_evidence_event || review.review_event;
  if (generatedId || expectedId) {
    demand(generatedId && (!expectedId || generatedId === expectedId), `S9 の確認資料が一致しません: ${ucId}`);
    const generated = loadEvent(source, generatedId, ucId, 'stage_completed');
    demand(generated.stage === 'S9', `S9 の確認資料が一致しません: ${ucId}`);
    recorded.push(generated.attempt, generated.payload?.attempt, ...tierAttempts(generated.payload));
  }
  const marker = optionalYaml(source.original, `${IMPL}/${ucId}/stages/S9_review_generated.done.yaml`);
  demand(!generatedId || marker, `S9 の確認資料に対応する完了の記録がありません: ${ucId}`);
  if (marker) {
    demand(marker.stage === 'S9' && marker.uc_id === ucId, `S9 の完了の記録が承認と一致しません: ${ucId}`);
    recorded.push(marker.tier_impl_attempt, marker.attempt, ...tierAttempts(marker));
  }
  const attempts = recorded.filter((value) => value !== undefined);
  demand(attempts.every((value) => value === attempt), `S9 が別の試行です: ${ucId}`);
  // 試行番号が無い版では、現行 status が参照する S9 生成イベントと完了印をたどる。
  demand(attempts.length || (generatedId && generatedId === expectedId && marker),
    `S9 の承認と現在の試行を結ぶ記録がありません: ${ucId}`);
  return event;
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

function legacyRecord(source, uc, tier, attempt) {
  const { S4_tier_impl: implementation, S5_verify: verification } = source.status.get(uc.uc_id).stages;
  const dir = `${IMPL}/${uc.uc_id}/stages/attempt-${attempt}`;
  const errors = shapeErrors(source, 'attempt', { dir, tier });
  demand(!errors.length, `古い実装記録です。dist-impl-migre を実行してください: ${errors.join('、')}`);
  const files = new Map();
  const data = [];
  for (const [stage, name, suffix, state] of [
    ['S4', 'S4_tier-impl', 'assumptions', implementation[tier]],
    ['S5', 'S5_verify', 'findings', verification[tier]],
  ]) {
    demand(state?.status === 'done' && state.attempt === attempt,
      `有効な実装と検証の試行を特定できません: ${uc.uc_id}/${tier}/${stage}`);
    const recordName = `${name}.${tier}.${suffix}.yaml`;
    const doneName = `${name}.${tier}.done.yaml`;
    const done = yaml(source.original, `${dir}/${doneName}`);
    demand(done.stage === stage && done.uc_id === uc.uc_id && done.tier === tier
      && done.attempt === attempt && done.result === 'pass',
    `完了の記録が一致しません: ${uc.uc_id}/${tier}/${stage}`);
    const bytes = source.original.read(`${dir}/${recordName}`);
    const record = yaml(source.original, `${dir}/${recordName}`);
    demand(record.uc_id === uc.uc_id && record.tier === tier && record.attempt === attempt,
      `別の試行の記録です: ${uc.uc_id}/${tier}/${attempt}`);
    if (stage === 'S4') {
      demand(Object.hasOwn(done, 'assumptions') && done.assumptions !== null,
        `実装の完了の記録に assumptions がありません: ${uc.uc_id}/${tier}`);
      data.push(record.assumptions);
    } else {
      const verdicts = record.assumption_verdicts;
      // 記録済みの指紋だけは、指紋を作った旧版と同じ引用符・ブロックの解釈で再計算する。
      const hashedVerdicts = parseApprovalYaml(bytes.toString('utf8')).assumption_verdicts;
      demand(Array.isArray(hashedVerdicts)
        && isDeepStrictEqual(hashedVerdicts.map(({ id }) => id), verdicts.map(({ id }) => id))
        && done.assumption_verdicts_sha256 === canonicalHash(hashedVerdicts, VERDICT_HASH_KEYS),
        `検証の完了の記録と判定の指紋が一致しません: ${uc.uc_id}/${tier}`);
      data.push(verdicts);
    }
    files.set(`tiers/${tier}/${recordName}`, bytes);
    files.set(`tiers/${tier}/${doneName}`, source.original.read(`${dir}/${doneName}`));
  }
  const [assumptions, verdicts] = data;
  for (const rows of data) {
    demand(rows.every(({ id }) => typeof id === 'string' && id) && new Set(rows.map(({ id }) => id)).size === rows.length,
      `前提または判定の ID が空か重複しています: ${uc.uc_id}/${tier}`);
  }
  return { files, assumptions, verdicts };
}

function* evidenceRecords(source) {
  for (const uc of useCaseData(source).doc.use_cases.filter((entry) => entry.status === 'done')) {
    const status = source.status.get(uc.uc_id);
    const attempt = status.current_attempt;
    const tiers = uc.tiers || [];
    const sameTiers = (ids) => ids.length === tiers.length && new Set(ids).size === tiers.length
      && tiers.every((tier) => ids.includes(tier));
    demand(Number.isInteger(attempt) && attempt > 0 && tiers.length > 0
      && sameTiers(Object.keys(status.stages?.S4_tier_impl || {}))
      && sameTiers(Object.keys(status.stages?.S5_verify || {})),
    `現在の試行に必要な実装・検証ティアがそろっていません: ${uc.uc_id}`);
    const approval = approvalFor(source, uc);
    const reviewId = approval.event_id;
    const event = `events/${reviewId}/event.yaml`;
    const files = new Map([[event, source.original.read(`docs/impl/${event}`)]]);
    let assumptions = 0;
    const verdicts = new Map();
    for (const tier of tiers) {
      const record = legacyRecord(source, uc, segment(tier), attempt);
      assumptions += record.assumptions.length;
      for (const { id } of record.verdicts) verdicts.set(decisionKey({ tier, id }), { tier, id });
      for (const [file, bytes] of record.files) files.set(file, bytes);
    }
    const decisions = sourceDecisions(approval).map(({ tier, id, decision, attempt: decisionAttempt }) => {
      demand(verdicts.has(decisionKey({ tier, id })) && typeof decision === 'string' && decision
        && (decisionAttempt === undefined || decisionAttempt === attempt),
      `旧版の承認判断の行き先を特定できません: ${uc.uc_id}/${tier}/${id}`);
      return { tier, id, decision };
    });
    const decided = new Set(decisions.map(decisionKey));
    demand(decided.size === decisions.length, `旧版の承認判断が重複しています: ${uc.uc_id}`);
    const index = {
      uc_id: uc.uc_id, attempt, tiers, assumptions, verdicts: verdicts.size, decisions,
      without_decision: [...verdicts].filter(([key]) => !decided.has(key)).map(([, verdict]) => verdict),
      files: [...files].map(([path, bytes]) => ({ path, sha256: createHash('sha256').update(bytes).digest('hex') })),
    };
    yield { uc, status, approval, index, files, run: `.distillery/runs/${segment(uc.slug)}` };
  }
}

function recordSummary() {
  const counts = { completed: 0, tiers: 0, assumptions: 0, verdicts: 0, decisions: 0 };
  const notes = [];
  return {
    counts, notes,
    add(index) {
      counts.completed++;
      counts.tiers += index.tiers.length;
      counts.assumptions += index.assumptions;
      counts.verdicts += index.verdicts;
      counts.decisions += index.decisions.length;
      notes.push(...index.without_decision.map((entry) => ({ uc_id: index.uc_id, ...entry })));
    },
  };
}

function deliverMarker(source, { uc, status, approval, index }) {
  const requirements = acceptanceIndex(yaml(source.specs, source.specPath(REQUIREMENTS)));
  const ts = approval.created_at;
  demand(typeof ts === 'string' && Number.isFinite(Date.parse(ts)), `承認時刻がありません: ${approval.event_id}`);
  return {
    stage: 'deliver', completed_at: status.completed_at || ts,
    base_head: status.git_delivery?.base_head, acceptance_sha256: acceptanceDigest(uc, requirements),
    adopted_from: { kind: 'distillery-impl', uc_id: uc.uc_id, review_event: approval.event_id, attempt: index.attempt,
      index: 'adopted/index.yaml' },
  };
}

function completedRecords(source) {
  const errors = orphanStatusErrors(source, statusFiles(source));
  demand(!errors.length, errors.join('、'));
  const files = new Map();
  const { counts, notes, add } = recordSummary();
  if (!source.useCases.length) return { files, counts, notes };
  for (const evidence of evidenceRecords(source)) {
    const { index, run } = evidence;
    add(index);
    for (const [file, bytes] of evidence.files) files.set(`${run}/adopted/${file}`, bytes);
    files.set(`${run}/adopted/index.yaml`, asYaml(index));
    files.set(`${run}/stages/deliver.done.yaml`, asYaml(deliverMarker(source, evidence)));
  }
  return { files, counts, notes };
}

function verifyRecords(source) {
  const { counts, notes, add } = recordSummary();
  const errors = orphanStatusErrors(source, statusFiles(source));
  const { target } = source;
  const runs = '.distillery/runs';
  const completed = new Set();
  const delivered = new Set();
  for (const slug of target.children(runs)) {
    const run = `${runs}/${segment(slug)}`;
    if (target.has(run)) continue;
    if (target.children(run).some((name) => name.startsWith('attempt-'))) {
      errors.push(`別の試行の記録が混ざっています: ${run}`);
    }
    if (target.children(`${run}/stages`).includes('deliver.done.yaml')) delivered.add(run);
  }
  // 写しの出力を利用せず、旧版のファイルと承認イベントから索引を集計する。
  for (const evidence of source.useCases.length ? evidenceRecords(source) : []) {
    const { index, files, run } = evidence;
    const adopted = `${run}/adopted`;
    add(index);
    completed.add(run);
    const expected = [...files.keys(), 'index.yaml'].map((file) => `${adopted}/${file}`).sort();
    if (!isDeepStrictEqual(target.list(adopted), expected)) errors.push(`引き継いだファイルの集合が一致しません: ${adopted}`);
    for (const [file, bytes] of files) {
      const dest = `${adopted}/${file}`;
      if (!target.has(dest) || !target.read(dest).equals(bytes)) errors.push(`旧版の記録の内容が一致しません: ${dest}`);
    }
    const indexFile = `${adopted}/index.yaml`;
    if (!target.has(indexFile) || !isDeepStrictEqual(parseYaml(target.read(indexFile).toString('utf8')), index)) {
      errors.push(`旧版の記録の索引が一致しません: ${indexFile}`);
    }
    const marker = `${run}/stages/deliver.done.yaml`;
    if (!target.has(marker) || !isDeepStrictEqual(parseYaml(target.read(marker).toString('utf8')), parseYaml(asYaml(deliverMarker(source, evidence))))) {
      errors.push(`完了の記録が一致しません: ${marker}`);
    }
  }
  for (const run of delivered) {
    if (!completed.has(run)) errors.push(`旧版で完了していない機能に完了の記録があります: ${run}`);
  }
  return { counts, notes, errors };
}

module.exports = { completedRecords, verifyRecords };
