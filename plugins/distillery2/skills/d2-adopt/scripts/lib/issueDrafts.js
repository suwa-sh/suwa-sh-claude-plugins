'use strict';

const { demand, asYaml, locateWritable, lstat, relative, writeAll } = require('./io');
const { PLANNED_CROSS_CUTTING } = require('./artifacts');
const { json, keyed, namedUseCases, nonempty, rows } = require('./handoff');

const requirementsLedger = 'docs/requirements/adoption-issues.json';

function draftContent(row, slugs, requiredUc) {
  demand(nonempty(row.title) && nonempty(row.body) && nonempty(row.evidence)
    && ['requirements', 'contract'].includes(row.target_step), '課題の下書きに表題・本文・根拠・戻し先が必要です');
  demand((!requiredUc && row.from_uc == null) || slugs.has(row.from_uc),
    `課題の下書きが未知の機能を参照しています: ${row.from_uc}`);
  const header = { kind: 'upstream', target_step: row.target_step, title: row.title,
    from_uc: row.from_uc ?? null, status: 'open', evidence: row.evidence };
  return `---\n${asYaml(header)}---\n\n${row.body.trim()}\n`;
}

function selectFile(target, requested, content, planned, reserved, existing) {
  demand(/^docs\/feedback\/[^/]+\.md$/.test(relative(requested)) && !/\/README\.md$/i.test(requested),
    `課題ファイルの置き場が不正です: ${requested}`);
  for (let n = 1; ; n += 1) {
    const file = n === 1 ? requested : requested.replace(/\.md$/, `-${n}.md`);
    if (planned.has(file) || existing.has(file) || (n > 1 && reserved.has(file))) continue;
    const stat = lstat(locateWritable(target, file));
    demand(!stat || stat.isFile(), `登録先が通常ファイルではありません: ${file}`);
    if (!stat || target.read(file).equals(Buffer.from(content))) return file;
  }
}

function fileIssueDrafts({ target }, kind) {
  demand(['requirements', 'cross-cutting'].includes(kind), '--drafts は requirements または cross-cutting です');
  const requiredUc = kind === 'requirements';
  const ledger = requiredUc ? requirementsLedger : PLANNED_CROSS_CUTTING;
  const entries = !requiredUc && !target.has(ledger) ? [] : rows(json(target, ledger), ledger);
  if (requiredUc) keyed(entries, row => row.file, ledger);
  const drafts = requiredUc ? entries.map(row => ({ row, key: 'file', draft: row }))
    : entries.filter(row => row.action === 'issue' && Object.hasOwn(row, 'draft'))
      .map(row => ({ row, key: 'to', draft: { ...row.draft, evidence: relative(row.path) } }));
  if (!drafts.length) return { files: [], registered: [], count: 0 };
  const slugs = namedUseCases(target);
  const reserved = new Set(requiredUc ? drafts.map(({ row }) => row.file)
    : entries.filter(row => row.action === 'issue').map(row => row.to));
  const existing = new Set(requiredUc ? [] : entries.filter(row => row.action === 'issue' && !Object.hasOwn(row, 'draft'))
    .map(row => row.to));
  const files = new Map();
  let renamed = false;
  for (const { row, key, draft } of drafts) {
    const content = draftContent(draft, slugs, requiredUc);
    const file = selectFile(target, row[key], content, files, reserved, existing);
    files.set(file, content);
    renamed ||= row[key] !== file;
    row[key] = file;
  }
  const written = writeAll(target, files);
  if (renamed) written.push(...writeAll(target, [[ledger, `${JSON.stringify(entries, null, 2)}\n`]], { replace: true }));
  return { files: written, registered: [...files.keys()], count: files.size };
}

module.exports = { fileIssueDrafts };
