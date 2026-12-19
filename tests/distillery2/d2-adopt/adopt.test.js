'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const PLUGIN = path.join(ROOT, 'plugins/distillery2/skills');
const SCRIPTS = path.join(PLUGIN, 'd2-adopt/scripts');
const { stringifyYaml, parseYaml } = require(path.join(PLUGIN, 'd2-common/scripts/lib/yaml'));
const { parseYaml: parseApprovalYaml } = require(path.join(SCRIPTS, 'lib/approvalYaml'));
const { parseLegacyYaml } = require(path.join(SCRIPTS, 'lib/legacyYaml'));
const { tagScenario } = require(path.join(SCRIPTS, 'lib/scenarios'));
const { canonicalHash, evidenceHash, RECORD_HASH_KEYS, VERDICT_HASH_KEYS } =
  require(path.join(PLUGIN, 'd2-implement/scripts/validateAssumptions'));
const IMPL = 'docs/impl/latest';
const CONF = `${IMPL}/impl-config.yaml`;
const REQ = 'docs/usdm/latest/requirements.yaml';
const UC_OUT = 'docs/requirements/use-cases.yaml';
const REQ_OUT = 'docs/requirements/requirements.yaml';
const ACCEPTANCE = 'features/atdd/criteria.feature';
const REVIEW = '20261101_000000_review_approved';
const ADOPTED = '.distillery/runs/send-notice/adopted';
const ASSUMPTIONS_OUT = `${ADOPTED}/tiers/service/S4_tier-impl.service.assumptions.yaml`;
const STEPS = ['copyDocuments', 'copyUseCases', 'copyContracts', 'tagScenarios', 'copyRecords', 'copyIssues'];

function git(repo, args, options = {}) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', ...options });
}

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(process.env.D2_ADOPT_TEST_TMP || os.tmpdir(), 'd2-adopt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(repo, file, text) {
  const out = path.join(repo, file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
}

const read = (repo, file) => fs.readFileSync(path.join(repo, file), 'utf8');
const writeYaml = (repo, file, data) => write(repo, file, `${stringifyYaml(data)}\n`);
const edit = (repo, file, change) => write(repo, file, change(read(repo, file)));

function commit(repo, label) {
  git(repo, ['add', '--all']);
  git(repo, ['-c', 'user.name=Adopt Test', '-c', 'user.email=adopt@example.test', 'commit', '-qm', label]);
}

function start(repo) {
  git(repo, ['init', '-q']);
  commit(repo, '旧版の状態');
  git(repo, ['tag', 'before-adoption']);
}

function call(repo, script, flags = [], expected = 0) {
  const phase = script === 'verifyCopies' && !flags.includes('--phase') ? ['--phase', 'copied'] : [];
  const args = [path.join(SCRIPTS, `${script}.js`), '--repo', repo, ...phase, ...flags];
  const run = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const out = JSON.parse(run.stdout);
  assert.equal(run.status, expected, JSON.stringify({ errors: out.errors, shape: out.old_shape, stderr: run.stderr }));
  assert.equal(out.ok, expected === 0);
  return out;
}

function oldFiles(repo) {
  const names = ['送信する', '確認する', '破棄する'];
  writeYaml(repo, REQ, {
    system_name: '通知帳', requirements: [{ id: 'REQ-001', priority: 'must', specifications: [
      { id: 'SPEC-001-01', acceptance_criteria: ['送信できる'] }, { id: 'SPEC-001-02', acceptance_criteria: ['確認できる'] },
    ] }],
  });
  write(repo, 'docs/rdra/latest/システム概要.json', '{"interface_kind":"cli"}\n');
  write(repo, 'docs/rdra/latest/BUC.tsv', '業務\tBUC\tUC\t関連モデル1\t関連オブジェクト1\n'
    + names.map((uc) => `連絡\t通知\t${uc}\tアクター\t利用者\n`).join(''));
  writeYaml(repo, 'docs/nfr/latest/nfr-grade.yaml', {
    categories: [{ subcategories: [{ items: [{ metrics: [{ id: 'A.1.1.1', grade: 2, reason: '毎日確認する' }] }] }] }],
  });
  writeYaml(repo, 'docs/arch/latest/arch-design.yaml', { system_architecture: { tiers: [{ id: 'service' }] } });
  writeYaml(repo, 'docs/specs/latest/spec-event.yaml', {
    use_cases: names.map((uc) => ({ business: '連絡', buc: '通知', uc, usdm: [{ spec_id: 'SPEC-001-01' }] })),
  });
  write(repo, 'docs/specs/latest/_cross-cutting/api/openapi.yaml', 'openapi: 3.1.0\npaths: {}\n');
  write(repo, 'docs/specs/latest/_cross-cutting/規約.md', '# 規約\n');
  write(repo, 'docs/specs/latest/連絡/通知/送信する/spec.md', '[規約](../../../_cross-cutting/規約.md)\n');
  write(repo, 'docs/todo.md', '## 2026-11-01 提案\n\n### DIST-001: 説明を追加する\n- **ステータス**: open\n\n'
    + '### DIST-002: 追加しない\n- **ステータス**: closed\n');
  write(repo, 'docs/infra/keep.md', '基盤の設計\n');
  write(repo, 'docs/other.md', '独自の文書\n');
}

function fixture(t, { implemented = true, sourceApart = false, change = () => {}, repo = tmp(t) } = {}) {
  const specs = sourceApart ? tmp(t) : repo;
  oldFiles(specs);
  write(repo, 'AGENTS.md', '# プロジェクトの指示\n');
  write(repo, 'service/src/main.txt', '送信\n');
  write(repo, '.gitignore', '# 設定\n');
  write(repo, CONF, `specs_root: "${sourceApart ? path.join(specs, 'docs') : 'docs'}"
repo_root: .
tiers:
- id: service
  dir: service
  commands:
    bdd: runner --config runner.conf
contracts:
- id: source-api
  type: openapi
  source: specs/latest/_cross-cutting/api/openapi.yaml
integration_commands:
  atdd: runner --config runner.conf
`);
  write(repo, `${IMPL}/uc-map.yaml`, `use_cases:
- uc_id: 01234567
  business: 連絡
  buc: 通知
  uc: 送信する
  uc_english_name: Send notice
  branch_slug: send-notice
  tiers:
  - service
  atdd_scenarios:
  - SPEC-001-01-1
  atdd_confirmed: true
  contract_elements:
  - contract: source-api
    element: send
- uc_id: abcdef02
  business: 連絡
  buc: 通知
  uc: 確認する
  uc_english_name: Check notice
  branch_slug: check-notice
  tiers: [service]
  atdd_scenarios: [SPEC-001-02-1]
  atdd_confirmed: true
  contract_elements:
  - contract: source-api
    element: check
- uc_id: abcdef03
  business: 連絡
  buc: 通知
  uc: 破棄する
  tiers: [service]
  atdd_scenarios: []
  atdd_confirmed: true
`);
  const api = 'docs/specs/latest/_cross-cutting/api/openapi.yaml';
  const at = '2026-11-01T00:00:00Z';
  writeYaml(repo, `${IMPL}/contracts.lock.yaml`, { schema_version: '1.1', generated_at: at,
    contracts: [{ id: 'source-api', type: 'openapi', source_read: 'none',
      input: { path: api, sha256: createHash('sha256').update(read(specs, api)).digest('hex') },
      generated: [{ dir: 'service/generated', generator: 'generator', audience: 'both', at }],
    }] });

  const phases = ['P1_preflight', 'P2_config', 'P3_skeleton', 'P4_contracts', 'P5_ui', 'P6_ci', 'P7_atdd'];
  const inputHash = (file) => createHash('sha256').update(read(specs, file)).digest('hex');
  writeYaml(repo, `${IMPL}/bootstrap.done.yaml`, {
    phases: Object.fromEntries(phases.map((key) => [key, { status: 'done' }])),
    inputs_sha256: {
      spec_event: inputHash('docs/specs/latest/spec-event.yaml'),
      arch: inputHash('docs/arch/latest/arch-design.yaml'), usdm: inputHash(REQ),
      contracts: { 'source-api': inputHash(api) },
      conditional_inputs: { openapi_legacy: { path: api, exists: true, sha256: inputHash(api) } },
    },
  });
  write(repo, 'features/uc/send-notice.feature', 'Feature: 送信\n  Scenario: 送れる\n    Given 準備する\n');
  write(repo, 'features/uc/check-notice.feature', 'Feature: 確認\n  Scenario: 確認できる\n    Given 準備する\n');
  write(repo, ACCEPTANCE, 'Feature: 受入\n  @old @atdd_SPEC-001-01-1\n  Scenario: 送れる\n    Given 準備する\n'
    + '  @atdd_SPEC-001-02-1\n  Scenario: 確認できる\n    Given 準備する\n');
  if (implemented) {
    const run = `${IMPL}/01234567`;
    const tier = { service: { status: 'done', attempt: 2 } };
    writeYaml(repo, `${run}/status.yaml`, { state: 'completed', current_attempt: 2,
      stages: { S4_tier_impl: tier, S5_verify: tier, S9_review: { status: 'approved', event: REVIEW } } });
    for (const attempt of [1, 2]) {
      writeYaml(repo, `${run}/stages/attempt-${attempt}/S4_tier-impl.service.assumptions.yaml`, {
        uc_id: '01234567', tier: 'service', attempt,
        extraction: { candidate_count: 1, excluded_as_explicit: 0, recorded_count: 1 },
        assumptions: [{ id: 'A-001', category: 'data_format', target: 'service/src/main.txt:1',
          assumption: `保存形式を決める (${attempt})`, reason: '形式の指定がない', confidence: 'medium', spec_refs: [REQ] }],
      });
    }
    const verdicts = [{ id: 'A-001', tier: 'service', verdict: 'spec_absent', evidence: '本文を照合した',
      target: 'service/src/main.txt:1', assumption: '保存形式を決める (2)' }];
    const final = `${run}/stages/attempt-2`;
    writeYaml(repo, `${final}/S5_verify.service.findings.yaml`, {
      uc_id: '01234567', tier: 'service', attempt: 2, assumption_verdicts: verdicts, findings: [],
    });
    for (const [stage, name] of [['S4', 'S4_tier-impl'], ['S5', 'S5_verify']]) {
      writeYaml(repo, `${final}/${name}.service.done.yaml`, { stage, uc_id: '01234567', tier: 'service', attempt: 2, result: 'pass',
        ...(stage === 'S4' ? { assumptions: { count: 1 } } : { assumption_verdicts_sha256: canonicalHash(verdicts, VERDICT_HASH_KEYS) }) });
    }
    edit(repo, `${final}/S4_tier-impl.service.assumptions.yaml`, (text) =>
      text.replace('形式の指定がない', String.raw`"値は \n で区切る"`));
    const digest = evidenceHash([{ tier: 'service',
      assumptions_sha256: canonicalHash(parseApprovalYaml(read(repo, `${final}/S4_tier-impl.service.assumptions.yaml`)).assumptions, RECORD_HASH_KEYS),
      assumption_verdicts_sha256: canonicalHash(verdicts, VERDICT_HASH_KEYS),
    }]);
    writeYaml(repo, `docs/impl/events/${REVIEW}/event.yaml`, { type: 'review_approved', event_id: REVIEW, uc_id: '01234567',
      created_at: '2026-11-01T00:00:00Z', attempt: 2, payload: {
        user_answer: '実装を承認',
        implementation_review_evidence: { assumption_evidence_sha256: digest },
        assumption_decisions: [{ tier: 'service', id: 'A-001', decision: 'confirmed' }],
      } });
  }
  change(repo);
  start(repo);
  return { repo, specs };
}

const ref = ['--ref', 'before-adoption'];

function adoption(repo, command, args = [], expected = 0, env = {}) {
  const result = spawnSync(process.execPath, [path.join(SCRIPTS, 'adoptionState.js'), command, '--repo', repo, ...args], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, ...env },
  });
  assert.equal(result.status, expected, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

function adoptionRepo(repo) {
  git(repo, ['branch', '-M', 'main']);
  git(repo, ['config', 'user.name', 'Adopt Test']);
  git(repo, ['config', 'user.email', 'adopt@example.test']);
}

function adoptionSnapshot(repo) {
  return {
    status: git(repo, ['status', '--porcelain=v1', '-uall']), branch: git(repo, ['branch', '--show-current']),
    refs: git(repo, ['show-ref']), config: git(repo, ['config', '--local', '--null', '--list']),
  };
}

test('開始と取りやめは未確定のファイルを列挙し、ファイル・ブランチ・設定に手を付けない', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const original = adoptionSnapshot(repo);
  for (const operation of ['begin', 'abort']) {
    if (operation === 'abort') adoption(repo, 'begin');
    write(repo, 'AGENTS.md', '手編集\n');
    write(repo, '作業メモ.txt', '控え\n');
    git(repo, ['add', 'AGENTS.md']);
    const before = adoptionSnapshot(repo);
    const output = adoption(repo, operation, [], 1);
    assert.match(output.errors[0], /AGENTS\.md/);
    assert.match(output.errors[0], /作業メモ\.txt/);
    assert.deepEqual(adoptionSnapshot(repo), before);
    assert.equal(read(repo, 'AGENTS.md'), '手編集\n');
    assert.equal(read(repo, '作業メモ.txt'), '控え\n');
    git(repo, ['restore', '--staged', '--worktree', 'AGENTS.md']);
    fs.unlinkSync(path.join(repo, '作業メモ.txt'));
  }
  assert.equal(adoption(repo, 'abort').action, 'aborted');
  assert.deepEqual(adoptionSnapshot(repo), original);
});

test('main に切り替えた後や設定の復元途中から取りやめを再試行できる', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  git(repo, ['config', '--local', '--add', 'core.hooksPath', '元の設定']);
  git(repo, ['config', '--local', '--add', 'core.hooksPath', 'もう一つの設定']);
  write(repo, '.gitignore', 'ignored.txt\n');
  commit(repo, '無視の設定');
  const original = adoptionSnapshot(repo);
  for (const value of ['乗り換え中の設定', '元の設定']) {
    adoption(repo, 'begin');
    git(repo, ['config', '--local', '--replace-all', 'core.hooksPath', value]);
    git(repo, ['switch', '-q', 'main']);
    write(repo, 'ignored.txt', '残す\n');
    assert.equal(adoption(repo, 'detect').next, 'switch-branch');
    write(repo, '作業メモ.txt', '残す\n');
    const before = adoptionSnapshot(repo);
    for (const op of ['detect', 'begin', 'abort']) {
      assert.match(adoption(repo, op, [], 1).errors[0], /作業メモ\.txt/);
      assert.deepEqual(adoptionSnapshot(repo), before);
    }
    fs.unlinkSync(path.join(repo, '作業メモ.txt'));
    assert.equal(adoption(repo, 'abort').action, 'aborted');
    assert.equal(adoption(repo, 'abort').action, 'unchanged');
    assert.equal(read(repo, 'ignored.txt'), '残す\n');
    assert.deepEqual(adoptionSnapshot(repo), original);
  }
});

test('別の worktree で使っている作業ブランチの取りやめを拒否する', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const other = path.join(tmp(t), '作業 コピー');
  const begun = adoption(repo, 'begin');
  git(repo, ['switch', '-q', 'main']);
  git(repo, ['worktree', 'add', '-q', other, begun.branch]);
  write(other, '作業メモ.txt', '残す\n');
  const before = [adoptionSnapshot(repo), adoptionSnapshot(other)];
  assert.match(adoption(repo, 'abort', [], 1).errors[0], /worktree/);
  assert.deepEqual([adoptionSnapshot(repo), adoptionSnapshot(other)], before);
  git(other, ['switch', '-q', '--detach']);
  assert.match(adoption(other, 'abort', [], 1).errors[0], /worktree/);
  assert.equal(adoption(repo, 'abort').action, 'aborted');
  assert.equal(read(other, '作業メモ.txt'), '残す\n');
});

test('切り替え先に同じ名前があっても、取りやめで無視対象のファイルを上書きしない', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  adoption(repo, 'begin');
  git(repo, ['rm', '--', 'AGENTS.md']);
  write(repo, '.gitignore', 'AGENTS.md\n');
  git(repo, ['add', '--', '.gitignore']);
  adoption(repo, 'update', ['--step', '2']);
  write(repo, 'AGENTS.md', '利用者が作成した控え\n');
  const before = adoptionSnapshot(repo);
  assert.equal(before.status, '');
  assert.match(adoption(repo, 'abort', [], 1).errors[0], /AGENTS\.md/);
  assert.deepEqual(adoptionSnapshot(repo), before);
  assert.equal(read(repo, 'AGENTS.md'), '利用者が作成した控え\n');
  fs.renameSync(path.join(repo, 'AGENTS.md'), path.join(tmp(t), 'AGENTS.md'));
  assert.equal(adoption(repo, 'abort').action, 'aborted');
  assert.equal(read(repo, 'AGENTS.md'), '# プロジェクトの指示\n');
});

test('取りやめは検査の控えを片付け、利用者の無視対象を残す', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const stateIgnore = '.distillery/preexisting-ignore/\n';
  write(repo, '.gitignore', `remain-ignored/\n${stateIgnore}`);
  commit(repo, '開始前の無視設定');
  adoption(repo, 'begin');
  write(repo, '.gitignore', `remain-ignored/\n${stateIgnore}reports/*\n!reports/memo.txt\n.distillery/runs/*/reports/\n`);
  git(repo, ['add', '--', '.gitignore']);
  adoption(repo, 'update', ['--step', '2']);
  write(repo, 'reports/result.json', '控え\n');
  const report = '.distillery/runs/sample/reports/foundation.json';
  const alreadyIgnored = '.distillery/preexisting-ignore/report.json';
  write(repo, report, '{}\n');
  write(repo, alreadyIgnored, '{}\n');
  write(repo, 'remain-ignored/file.txt', '利用者のファイル\n');
  assert.equal(adoptionSnapshot(repo).status, '');
  git(repo, ['switch', '-q', 'main']);
  assert.equal(adoption(repo, 'detect').next, 'switch-branch');
  assert.equal(adoption(repo, 'begin').next, 3);
  git(repo, ['switch', '-q', 'main']);
  write(repo, 'reports/memo.txt', '新しいメモ\n');
  const before = adoptionSnapshot(repo);
  assert.match(adoption(repo, 'abort', [], 1).errors[0], /reports\/memo\.txt/);
  assert.deepEqual(adoptionSnapshot(repo), before);
  fs.renameSync(path.join(repo, 'reports/memo.txt'), path.join(tmp(t), 'memo.txt'));
  const left = adoption(repo, 'abort').left_untracked;
  const untracked = git(repo, ['status', '--porcelain', '-z', '--untracked-files=normal']).split('\0')
    .filter(entry => entry.startsWith('?? ')).map(entry => entry.slice(3));
  assert.deepEqual(left, ['reports/']);
  assert.deepEqual(left, untracked);
  assert.equal(fs.existsSync(path.join(repo, report)), false);
  assert.equal(fs.existsSync(path.join(repo, alreadyIgnored)), false);
  assert.equal(read(repo, 'reports/result.json'), '控え\n');
  assert.equal(read(repo, 'remain-ignored/file.txt'), '利用者のファイル\n');
  fs.renameSync(path.join(repo, 'reports/result.json'), path.join(tmp(t), 'result.json'));
  assert.equal(adoptionSnapshot(repo).status, '');
  assert.equal(adoption(repo, 'begin').action, 'resume');
});

test('参照先の無い同名のシンボリック参照を上書きせずに停止する', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  git(repo, ['symbolic-ref', 'refs/heads/adopt/legacy', 'refs/heads/unborn-target']);
  const before = adoptionSnapshot(repo);
  assert.match(adoption(repo, 'begin', [], 1).errors[0], /adopt\/legacy/);
  assert.deepEqual(adoptionSnapshot(repo), before);
  assert.equal(git(repo, ['symbolic-ref', 'refs/heads/adopt/legacy']).trim(), 'refs/heads/unborn-target');
  git(repo, ['symbolic-ref', '--delete', 'refs/heads/adopt/legacy']);
  assert.equal(adoption(repo, 'begin').action, 'resume');
});

test('記録は同じフォルダで置き換え、残った一時ファイルは次の書き込みと取りやめで片付ける', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  adoption(repo, 'begin');
  const preload = path.join(tmp(t), 'rename.js');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const path = require('node:path');
    const rename = fs.renameSync;
    fs.renameSync = (src, dst) => {
      if (path.basename(dst) === 'adoption.json' && path.dirname(src) !== path.dirname(dst)) {
        throw Object.assign(new Error('EXDEV: 異なるファイルシステム'), { code: 'EXDEV' });
      }
      return rename(src, dst);
    };
  `);
  const env = { NODE_OPTIONS: `--require=${preload}` };
  assert.equal(adoption(repo, 'update', ['--step', '2'], 0, env).next, 3);
  const stale = '.distillery/adoption.json.d2-tmp-12345678-abcd-4bcd-8bcd-123456789abc';
  const interruptedWrite = () => fs.writeFileSync(path.join(repo, stale), '書き込み途中\n', { mode: 0o600 });
  interruptedWrite();
  assert.equal(adoption(repo, 'update', ['--step', '10']).next, 'finish');
  assert.equal(fs.existsSync(path.join(repo, stale)), false);
  interruptedWrite();
  assert.equal(adoption(repo, 'finish', ['--counts', '{"completed":0}'], 0, env).next, 'integrate');
  interruptedWrite();
  assert.equal(adoption(repo, 'abort').action, 'aborted');
  assert.equal(fs.existsSync(path.join(repo, stale)), false);
  assert.equal(adoptionSnapshot(repo).status, '');
});

test('取りやめは作業ブランチの .gitignore に当たる状態だけを消し、個人の除外設定を保つ', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const excludes = path.join(tmp(t), 'personal-excludes');
  fs.writeFileSync(excludes, 'personal.log\n');
  git(repo, ['config', 'core.excludesFile', excludes]);
  fs.appendFileSync(path.join(repo, '.git/info/exclude'), 'private.log\n');
  for (const file of ['personal.log', 'private.log']) write(repo, `.distillery/${file}`, file);
  adoption(repo, 'begin');
  write(repo, '.gitignore', '.distillery/generated.log\n');
  git(repo, ['add', '.gitignore']);
  adoption(repo, 'update', ['--step', '2']);
  write(repo, '.distillery/generated.log', '乗り換え用');
  const result = adoption(repo, 'abort');
  assert.deepEqual(result.left_untracked, []);
  for (const file of ['personal.log', 'private.log']) {
    assert.equal(fs.readFileSync(path.join(repo, '.distillery', file), 'utf8'), file);
  }
  assert.equal(fs.existsSync(path.join(repo, '.distillery/generated.log')), false);
});

test('状態の一時ファイルに似た利用者のファイルを取りやめで消さない', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  adoption(repo, 'begin');
  const file = '.distillery/.adoption-12345678-abcd-abcd-abcd-123456789abc.tmp';
  const similar = '.distillery/adoption.json.d2-tmp-12345678-abcd-4bcd-8bcd-123456789abc';
  write(repo, file, '利用者のファイル\n');
  write(repo, similar, '利用者の別のファイル\n');
  fs.chmodSync(path.join(repo, similar), 0o644);
  assert.match(adoption(repo, 'abort', [], 1).errors[0], /未追跡/);
  assert.equal(read(repo, file), '利用者のファイル\n');
  assert.equal(read(repo, similar), '利用者の別のファイル\n');
  fs.unlinkSync(path.join(repo, file));
  fs.unlinkSync(path.join(repo, similar));
  assert.equal(adoption(repo, 'abort').action, 'aborted');
});

test('TMPDIR が対象内でも、main からの検出は対象と Git 管理領域に書かない', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  adoption(repo, 'begin');
  write(repo, '.gitignore', '.distillery/report.txt\n');
  git(repo, ['add', '.gitignore']);
  adoption(repo, 'update', ['--step', '2']);
  git(repo, ['switch', '-q', 'main']);
  write(repo, '.distillery/report.txt', '途中の控え\n');
  const preload = path.join(tmp(t), 'monitor.cjs');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const path = require('node:path');
    const temp = fs.mkdtempSync;
    fs.mkdtempSync = (prefix, ...args) => {
      const parent = fs.realpathSync(path.dirname(prefix));
      if (parent === process.env.MONITOR_ROOT || parent.startsWith(process.env.MONITOR_ROOT + '/')) {
        throw new Error('対象に一時フォルダを書こうとした');
      }
      return temp(prefix, ...args);
    };
  `);
  const env = { NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${preload}`].filter(Boolean).join(' '),
    MONITOR_ROOT: fs.realpathSync(repo) };
  for (const TMPDIR of [repo, path.join(repo, '.git')]) {
    assert.equal(adoption(repo, 'detect', [], 0, { ...env, TMPDIR }).next, 'switch-branch');
  }
});

test('復旧用タグの消失と移動を検出し、元の commit に戻した後だけ再開・取りやめできる', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const begun = adoption(repo, 'begin');
  const { source_tag: tag, start_commit: startCommit } = begun.state;
  git(repo, ['tag', '-d', tag]);
  const states = [
    () => {},
    () => git(repo, ['tag', tag]),
    () => {
      git(repo, ['tag', '-d', tag]);
      git(repo, ['tag', 'user-tag', startCommit]);
      git(repo, ['symbolic-ref', `refs/tags/${tag}`, 'refs/tags/user-tag']);
    },
  ];
  for (const changeTag of states) {
    changeTag();
    const before = adoptionSnapshot(repo);
    for (const op of ['detect', 'begin', 'abort']) {
      assert.match(adoption(repo, op, [], 1).errors[0], /復旧用のタグ/);
      assert.deepEqual(adoptionSnapshot(repo), before);
    }
  }
  git(repo, ['symbolic-ref', '--delete', `refs/tags/${tag}`]);
  git(repo, ['tag', tag, startCommit]);
  assert.equal(adoption(repo, 'detect').next, 2);
  assert.equal(adoption(repo, 'abort').action, 'aborted');
  assert.equal(git(repo, ['rev-parse', 'user-tag']).trim(), startCommit);
});

test('無関係な同名ブランチと docs/impl のリンクがあっても通常の起動を選ぶ', (t) => {
  const repo = tmp(t);
  git(repo, ['init', '-qb', 'main']);
  write(repo, 'README.md', '# プロジェクト\n');
  commit(repo, '最初の commit');
  git(repo, ['branch', 'adopt/legacy']);
  assert.equal(adoption(repo, 'detect').action, 'normal');
  const other = tmp(t);
  fs.mkdirSync(path.join(repo, 'docs'));
  fs.symlinkSync(other, path.join(repo, 'docs/requirements'));
  assert.equal(adoption(repo, 'detect').action, 'normal');
  fs.unlinkSync(path.join(repo, 'docs/requirements'));
  fs.symlinkSync(other, path.join(repo, 'docs/impl'));
  assert.equal(adoption(repo, 'detect').action, 'normal');
  write(other, 'latest/impl-config.yaml', 'specs_root: docs\n');
  assert.match(adoption(repo, 'detect', [], 1).errors[0], /シンボリックリンク/);
  fs.unlinkSync(path.join(repo, 'docs/impl'));
  oldFiles(repo);
  commit(repo, '旧版の成果物');
  const before = adoptionSnapshot(repo);
  assert.equal(adoption(repo, 'detect').action, 'adopt');
  assert.match(adoption(repo, 'begin', [], 1).errors[0], /adopt\/legacy/);
  assert.deepEqual(adoptionSnapshot(repo), before);
});

test('開始前の置き場はリポ外に作り、再開で同じ場所を返し、リンクは拒む', (t) => {
  const parent = tmp(t);
  const repo = path.join(parent, 'repo');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  adoptionRepo(repo);
  const { directory } = adoption(repo, 'workspace');
  assert.equal(path.dirname(directory), fs.realpathSync(parent));
  assert.equal(adoption(repo, 'workspace').directory, directory);
  assert.equal(git(repo, ['status', '--porcelain']), '');
  fs.rmdirSync(directory);
  fs.symlinkSync(repo, directory);
  assert.match(adoption(repo, 'workspace', [], 1).errors[0], /通常のディレクトリ/);
});

test('起動は仕様を指定順に読み、読めない指定・YAML は通常の構築へ流さない', (t) => {
  const { repo, specs } = fixture(t, { sourceApart: true });
  adoptionRepo(repo);
  const broken = { D2_YAML_MODULE: path.join(repo, 'no-such-yaml.cjs') };
  const empty = tmp(t);
  git(empty, ['init', '-q', '-b', 'main']);
  assert.deepEqual(adoption(empty, 'detect', [], 0, broken), { ok: true, action: 'normal' });
  assert.equal(adoption(repo, 'detect', [], 1, broken).action, 'stop');
  assert.match(adoption(repo, 'detect', [], 1, broken).errors[0], /ライブラリ/);

  const persisted = () => git(repo, ['status', '--porcelain=v1']) + git(repo, ['show-ref']);
  const before = persisted();
  const location = { root: fs.realpathSync(path.join(specs, 'docs')), prefix: '' };
  assert.deepEqual(adoption(repo, 'detect').source, location);
  assert.equal(persisted(), before);
  writeYaml(repo, REQ, { requirements: [] });
  write(repo, CONF, 'storage: &storage {specs_root: missing}\n<<: *storage\n');
  const invalid = adoption(repo, 'detect', [], 1);
  assert.equal(invalid.action, 'stop');
  assert.match(invalid.errors[0], /missing/);
  assert.deepEqual(adoption(repo, 'detect', ['--source', path.join(specs, 'docs')]).source, location);
  assert.equal(adoption(repo, 'detect', ['--source', 'missing'], 1).action, 'stop');
  fs.rmSync(path.join(repo, CONF));
  fs.symlinkSync(path.join(specs, REQ), path.join(repo, CONF));
  assert.deepEqual(adoption(repo, 'detect', ['--source', path.join(specs, 'docs')]).source, location);
  assert.match(adoption(repo, 'detect', [], 1).errors[0], /シンボリックリンク/);
  fs.rmSync(path.join(repo, CONF));
  assert.equal(adoption(repo, 'detect').action, 'adopt');
  writeYaml(repo, UC_OUT, { use_cases: [] });
  assert.deepEqual(adoption(repo, 'detect', [], 0, broken), { ok: true, action: 'normal' });
});

for (const hooks of [[], ['--old hooks\nlocal', '.more-hooks']]) {
  test(`開始と取りやめで元の作業ツリー・ブランチ・タグ・hook 設定に戻る (設定 ${hooks.length ? 'あり' : 'なし'})`, (t) => {
    const { repo } = fixture(t, { implemented: false });
    adoptionRepo(repo);
    for (const value of hooks) git(repo, ['config', '--local', '--add', 'core.hooksPath', value]);
    const snapshot = () => ({
      status: git(repo, ['status', '--short']), branch: git(repo, ['branch', '--show-current']),
      refs: git(repo, ['show-ref']), config: git(repo, ['config', '--local', '--null', '--list']),
    });
    const before = snapshot();
    assert.equal(adoption(repo, 'abort').action, 'unchanged');
    assert.deepEqual(snapshot(), before);
    const begun = adoption(repo, 'begin');
    assert.equal(begun.next, 2);
    assert.equal(git(repo, ['rev-parse', 'main']).trim(), begun.state.start_commit);
    assert.equal(git(repo, ['rev-parse', begun.state.source_tag]).trim(), begun.state.start_commit);
    assert.deepEqual(begun.state.hooks_path, { present: Boolean(hooks.length), values: hooks });
    assert.deepEqual(adoption(repo, 'begin'), begun);
    git(repo, ['switch', '-q', 'main']);
    assert.equal(adoption(repo, 'detect').next, 'switch-branch');
    assert.deepEqual(adoption(repo, 'begin'), begun);
    git(repo, ['config', '--local', '--replace-all', 'core.hooksPath', '.githooks']);
    fs.rmSync(path.join(repo, REQ));
    writeYaml(repo, UC_OUT, { use_cases: [] });
    git(repo, ['add', '-A']);
    adoption(repo, 'update', ['--step', '2']);
    assert.equal(adoption(repo, 'detect').action, 'resume');
    assert.equal(adoption(repo, 'abort').action, 'aborted');
    assert.deepEqual(snapshot(), before);
    assert.equal(adoption(repo, 'detect').action, 'adopt');
  });
}

test('記録の更新は作業ブランチで行い、確認ページから再開し、取り込み用の記録に置き換える', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  adoption(repo, 'update', ['--step', '3'], 1);
  const begun = adoption(repo, 'begin');
  openDecidePage(repo);
  const page = { number: 2, url: 'https://example.test/review' };
  const waiting = adoption(repo, 'update', ['--step', '3', '--pending-page', JSON.stringify(page)]);
  assert.equal(waiting.next, 'await-page');
  assert.deepEqual(waiting.state.pending_page, page);
  const saved = (revision) => JSON.parse(git(repo, ['show', `${revision}:.distillery/adoption.json`]));
  assert.deepEqual(saved('HEAD'), waiting.state);
  assert.deepEqual(adoption(repo, 'detect'), waiting);
  adoption(repo, 'update', ['--step', '2'], 1);
  adoption(repo, 'finish', ['--counts', '{"completed":1}'], 1);
  assert.equal(adoption(repo, 'update', ['--step', '10', '--pending-page', 'null']).next, 'finish');
  const result = adoption(repo, 'finish', ['--counts', '{"completed":1}']);
  assert.equal(result.next, 'integrate');
  assert.deepEqual(result.state, {
    version: 1, status: 'completed', kind: 'implemented', source_tag: begun.state.source_tag, counts: { completed: 1 },
  });
  assert.deepEqual(saved('HEAD'), result.state);
  assert.deepEqual(adoption(repo, 'detect'), result);
  const integrated = adoption(repo, 'integrate');
  assert.equal(integrated.action, 'integrated');
  assert.deepEqual(adoption(repo, 'integrate'), integrated);
  assert.equal(adoption(repo, 'detect').action, 'normal');
  assert.equal(adoption(repo, 'abort').action, 'unchanged');
});

function pageDecision(repo, command, args = [], status = 0) {
  const decision = path.join(PLUGIN, 'd2-common/scripts/decisionLog.js');
  const result = spawnSync(process.execPath, [decision, command, '--root', repo, ...args],
    { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, status, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

function openDecidePage(repo) {
  const local = '.distillery/logs/reviews/決定の確認.html';
  const file = path.join(repo, local);
  write(repo, '.git/info/exclude', '.distillery/logs/\n');
  write(repo, local, '<html lang="ja"></html>');
  return pageDecision(repo, 'page-open', ['--stage', 'decide', '--file', file, '--ask', 'page:decide:approve']);
}

test('答え待ちを新しく記録する組をローカルと公開ページの両方で照合する', (t) => {
  const { repo } = fixture(t, { change: target =>
    edit(target, '.gitignore', text => text + '\n.distillery/logs/\n') });
  adoptionRepo(repo);
  adoption(repo, 'begin');
  const local = '.distillery/logs/reviews/承認.html';
  const file = path.join(repo, local);
  write(repo, local, '<html lang="ja"></html>');
  const open = (stage, ask) => pageDecision(repo, 'page-open', ['--stage', stage, '--file', file, '--ask', ask]);
  const decide = 'page:decide:approve';
  const approve = 'page:adopt-result:approve';
  const setPage = (page, status = 0) => adoption(repo, 'update', ['--pending-page', JSON.stringify(page)], status);
  open('decide', decide);
  assert.match(setPage({ number: 2, file }, 1).errors[0], /手順.*ページ番号/);
  for (const [step, number, stage, ask] of [[3, 2, 'decide', decide], [6, 2, 'decide', decide], [7, 2, 'decide', decide], [8, 3, 'adopt-result', approve]]) {
    adoption(repo, 'update', ['--step', String(step)]);
    for (const page of [{ number, file }, { number, url: 'https://example.test/review' }]) {
      const before = adoptionSnapshot(repo);
      open(stage, ask);
      assert.match(setPage({ ...page, number: 5 - number }, 1).errors[0], /手順.*ページ番号/);
      open(stage === 'decide' ? 'adopt-result' : 'decide', ask);
      assert.match(setPage(page, 1).errors[0], /段.*問いの ID/);
      open(stage, 'page:decide:another-question');
      assert.match(setPage(page, 1).errors[0], /段.*問いの ID/);
      assert.deepEqual(adoptionSnapshot(repo), before);
      open(stage, ask);
      const waiting = setPage(page);
      assert.equal(waiting.next, 'await-page');
      assert.equal(waiting.state.step, step);
      assert.deepEqual(waiting.state.pending_page, page);
      assert.equal(adoption(repo, 'detect').next, 'await-page');
      assert.match(adoption(repo, 'update', ['--step', String(step + 1)], 1).errors[0], /答え待ちを解除/);
      setPage(null);
    }
  }
});

test('公開しない確認ページを通常の控えと進行記録に残し、次の起動で待つ', (t) => {
  const { repo } = fixture(t, { change: target =>
    edit(target, '.gitignore', text => text + '\n.distillery/logs/\n') });
  adoptionRepo(repo);
  const begun = adoption(repo, 'begin');
  adoption(repo, 'update', ['--step', '3']);
  const local = '.distillery/logs/reviews/決定の確認.html';
  write(repo, local, '<html lang="ja"></html>');
  const page = { number: 2, file: path.join(repo, local) };
  const setPage = (value, status = 0) => adoption(repo, 'update', ['--pending-page', JSON.stringify(value)], status);
  assert.match(setPage(page, 1).errors[0], /答え待ちの控え/);
  const approval = 'page:decide:approve';
  const layout = 'page:decide:layout';
  const answer = (ask, choice) => pageDecision(repo, 'add',
    ['--page', ask, '--question', '確認', '--answer', choice, '--by', 'human']);
  answer(approval, '前回の承認');
  git(repo, ['add', '.distillery/decisions.jsonl']);
  const open = (file, flags = [], ask = layout, status = 0) => pageDecision(repo, 'page-open',
    [...flags, '--stage', 'decide', '--file', file, '--ask', approval, '--ask', ask], status);
  const { opened } = open(page.file);
  for (const invalid of [{ number: 2 }, { number: 2, file: opened.file }, { number: 2, url: 'file:///tmp/page.html' }]) {
    assert.match(adoption(repo, 'update', ['--pending-page', JSON.stringify(invalid)], 1).errors[0], /絶対パス/);
  }
  const other = '.distillery/logs/reviews/別の確認.html';
  write(repo, other, '<html lang="ja"></html>');
  for (const file of ['/', path.join(repo, other), path.join(repo, 'missing.html')]) {
    assert.match(setPage({ ...page, file }, 1).errors[0], /確認ページ/);
  }
  fs.unlinkSync(page.file);
  assert.match(setPage(page, 1).errors[0], /実在する通常ファイル/);
  write(repo, local, '<html lang="ja"></html>');
  assert.equal(adoption(repo, 'detect').state.pending_page, null);
  assert.equal(path.resolve(repo, opened.file), page.file);
  const receipt = '.distillery/logs/adoption/page2.json';
  const input = REQ;
  const capture = spawnSync(process.execPath, [path.join(PLUGIN, 'd2-adopt/scripts/dispatchState.js'), 'capture',
    '--repo', repo, '--ref', begun.state.source_tag, '--kind', 'accepted', '--path', input, '--receipt', receipt],
  { encoding: 'utf8' });
  assert.equal(capture.status, 0, capture.stdout + capture.stderr);
  setPage(page);
  assert.equal(adoption(repo, 'detect').next, 'await-page');
  answer(layout, '一覧で表示');
  git(repo, ['add', '.distillery/decisions.jsonl']);
  const newPage = { ...page, file: path.join(repo, other) };
  const flags = ['--replace-missing'];
  assert.match(open(newPage.file, flags, layout, 1).error, /まだ存在/);

  assert.match(setPage(newPage, 1).errors[0], /URL が無く.*ファイルが失われた/);

  fs.unlinkSync(page.file);
  const resumed = adoption(repo, 'detect');
  assert.equal(resumed.next, 'reopen-page');
  assert.equal(resumed.state.step, 3);
  assert.deepEqual(resumed.state.pending_page, page);
  const compare = spawnSync(process.execPath, [path.join(PLUGIN, 'd2-adopt/scripts/dispatchState.js'), 'compare',
    '--repo', repo, '--ref', begun.state.source_tag, '--receipt', receipt], { encoding: 'utf8' });
  assert.equal(compare.status, 0, compare.stdout + compare.stderr);
  write(repo, other, '<html lang="ja"><p>検査済みの成果から再作成した確認ページ</p></html>');
  assert.match(open(newPage.file, flags, 'page:decide:unexpected', 1).error, /問い/);
  const reopened = open(newPage.file, flags).opened;
  assert.deepEqual(reopened.log_lines, opened.log_lines);
  const stillMissing = pageDecision(repo, 'page-status');
  assert.deepEqual(stillMissing.missing, [approval]);
  assert.deepEqual(stillMissing.answers.find(entry => entry.id === layout),
    { id: layout, answer: '一覧で表示', by: 'human' });
  assert.equal(adoption(repo, 'detect').next, 'reopen-page');
  const waiting = setPage(newPage);
  assert.equal(waiting.next, 'await-page');
  assert.deepEqual(waiting.state.pending_page, newPage);
  assert.deepEqual(setPage(newPage), waiting);
  assert.deepEqual(adoption(repo, 'detect'), waiting);

  setPage(null);
  setPage({ ...newPage, url: 'https://example.test/review' });
  fs.unlinkSync(newPage.file);
  assert.equal(adoption(repo, 'detect').next, 'await-page');
  write(repo, local, '<html lang="ja"></html>');
  open(page.file);
  assert.match(setPage(page, 1).errors[0], /URL が無く.*ファイルが失われた/);
});

test('開始・更新・完了の commit に attribution を付け、改行入りは状態を変えず拒む', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const before = adoptionSnapshot(repo);
  const author = 'Adopt Assistant <assistant@example.test>';
  const flag = ['--co-author', author];
  assert.match(adoption(repo, 'begin', ['--co-author', author + '\nInjected: value'], 1).errors[0], /1 行/);
  assert.deepEqual(adoptionSnapshot(repo), before);
  const begun = adoption(repo, 'begin', flag);
  adoption(repo, 'update', ['--step', '10', ...flag]);
  adoption(repo, 'finish', ['--counts', '{"completed":1}', ...flag]);
  const trailers = git(repo, ['log', '--format=%(trailers:key=Co-Authored-By,valueonly)', `${begun.state.start_commit}..HEAD`]);
  assert.deepEqual(trailers.trim().split('\n').filter(Boolean), [author, author, author]);
  const head = git(repo, ['rev-parse', 'HEAD']);
  adoption(repo, 'integrate');
  assert.equal(git(repo, ['rev-parse', 'HEAD']), head);
});

test('進行記録と成果を一緒に commit し、記録の書き込み・ステージの後の中断を再試行できる', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const begun = adoption(repo, 'begin');
  const old = git(repo, ['rev-parse', 'HEAD']).trim();
  const file = begun.file;
  const writeRecord = state => write(repo, file, JSON.stringify(state, null, 2) + '\n');
  write(repo, 'new-work.txt', '手順の成果\n');
  const before = adoptionSnapshot(repo);
  assert.match(adoption(repo, 'update', ['--step', '2'], 1).errors[0], /new-work\.txt/);
  assert.deepEqual(adoptionSnapshot(repo), before);
  git(repo, ['add', 'new-work.txt']);
  openDecidePage(repo);
  const page = { number: 2, url: 'https://example.test/confirm' };
  const args = ['--step', '3', '--pending-page', JSON.stringify(page)];
  writeRecord({ ...begun.state, step: 3, pending_page: page });
  assert.equal(adoption(repo, 'detect').next, 'retry-update');
  assert.equal(adoption(repo, 'detect').state.step, 1);
  assert.deepEqual(adoption(repo, 'detect').retry, { step: 3, pending_page: page });
  const afterWrite = adoptionSnapshot(repo);
  assert.match(adoption(repo, 'update', ['--step', '2'], 1).errors[0], /同じ引数/);
  assert.deepEqual(adoptionSnapshot(repo), afterWrite);
  const updated = adoption(repo, 'update', args);
  assert.equal(updated.next, 'await-page');
  assert.equal(git(repo, ['rev-parse', 'HEAD^']).trim(), old);
  assert.equal(git(repo, ['show', 'HEAD:new-work.txt']), '手順の成果\n');
  assert.equal(adoptionSnapshot(repo).status, '');
  const afterUpdate = adoptionSnapshot(repo);
  assert.deepEqual(adoption(repo, 'update', args), updated);
  assert.deepEqual(adoptionSnapshot(repo), afterUpdate);

  const atEnd = adoption(repo, 'update', ['--step', '10', '--pending-page', 'null']);
  const { version, kind, source_tag } = atEnd.state;
  const finished = { version, status: 'completed', kind, source_tag, counts: { completed: 1 } };
  writeRecord(finished);
  for (const stage of [false, true]) {
    if (stage) git(repo, ['add', '--', file]);
    const interrupted = adoptionSnapshot(repo);
    const retry = adoption(repo, 'detect');
    assert.equal(retry.next, 'retry-finish');
    assert.equal(retry.state.status, 'in-progress');
    assert.deepEqual(retry.retry, { counts: { completed: 1 } });
    assert.match(adoption(repo, 'integrate', [], 1).errors[0], /completed/);
    assert.match(adoption(repo, 'abort', [], 1).errors[0], /adoption\.json/);
    assert.deepEqual(adoptionSnapshot(repo), interrupted);
  }
  const result = adoption(repo, 'finish', ['--counts', '{"completed":1}']);
  assert.deepEqual(result.state, finished);
  assert.equal(result.next, 'integrate');
  const afterFinish = adoptionSnapshot(repo);
  assert.deepEqual(adoption(repo, 'finish', ['--counts', '{"completed":1}']), result);
  assert.deepEqual(adoptionSnapshot(repo), afterFinish);
  // 手元の取り込みの途中で main に切り替えたところから再開する。
  git(repo, ['switch', '-q', 'main']);
  assert.equal(adoption(repo, 'integrate').action, 'integrated');
  assert.deepEqual(JSON.parse(git(repo, ['show', `main:${file}`])), finished);
});

test('記録が無ければ乗り換えの手元の取り込みを拒み、何も変えない', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  git(repo, ['branch', 'adopt/legacy']);
  const before = adoptionSnapshot(repo);
  assert.match(adoption(repo, 'integrate', [], 1).errors[0], /記録がありません/);
  assert.deepEqual(adoptionSnapshot(repo), before);
});

test('文書だけの乗り換えを main に取り込むと通常の基盤を選ぶ', (t) => {
  const repo = tmp(t);
  fs.cpSync(path.join(ROOT, 'samples/distillery/pipeline'), path.join(repo, 'docs'), { recursive: true });
  start(repo);
  adoptionRepo(repo);
  const begun = adoption(repo, 'begin');
  assert.equal(begun.state.kind, 'documents-only');
  const args = ['--ref', begun.state.source_tag];
  for (const script of ['copyDocuments', 'copyContracts']) call(repo, script, args);
  execFileSync(process.execPath, [path.join(PLUGIN, 'd2-requirements/scripts/genUseCases.js'),
    REQ_OUT, 'docs/requirements/rdra/BUC.tsv', UC_OUT], { cwd: repo, stdio: 'pipe' });
  write(repo, 'docs/adr/0001-tiers.md', '# ティアの決定\n');
  write(repo, 'docs/design/screens.yaml', 'screens: []\n');
  write(repo, 'packages/design/button.js', 'export const button = "button";\n');
  git(repo, ['add', '-A']);
  adoption(repo, 'update', ['--step', '10']);
  adoption(repo, 'finish', ['--counts', '{"completed":0}']);
  adoption(repo, 'integrate');
  assert.equal(adoption(repo, 'detect').action, 'normal');
  assert.ok(fs.existsSync(path.join(repo, 'contracts/planned')));
  assert.ok(fs.existsSync(path.join(repo, UC_OUT)));
  assert.ok(!fs.existsSync(path.join(repo, '.distillery/config.yaml')));
  const { decide } = require(path.join(PLUGIN, 'd2-common/scripts/nextAction'));
  assert.deepEqual(decide(repo), { action: 'foundation' });
});

test('旧版の完了印を持つ機能を飛ばし、記録・一括チェック・引き継ぎ・載せ直し・開き直しが扱える', (t) => {
  const { repo } = fixture(t);
  adoptionRepo(repo);
  const common = 'd2-common/scripts';
  const load = (file) => require(path.join(PLUGIN, file));
  const runState = load(`${common}/lib/runState`);
  const { decide } = load(`${common}/nextAction`);
  const { resume } = load(`${common}/resumeAfterUpstream`);
  const marker = '.distillery/runs/send-notice/stages/deliver.done.yaml';
  edit(repo, `${IMPL}/01234567/status.yaml`, (text) =>
    text + 'git_delivery:\n  base_head: "0123456789abcdef0123456789abcdef01234567"\n');
  commit(repo, '旧版の取り込み元の記録');
  for (const script of ['copyDocuments', 'copyUseCases', 'copyRecords', 'tagScenarios']) call(repo, script, ['--ref', 'HEAD']);
  const data = parseYaml(read(repo, marker));
  assert.deepEqual(data.adopted_from, { kind: 'distillery-impl', uc_id: '01234567', review_event: REVIEW, attempt: 2, index: 'adopted/index.yaml' });
  assert.equal(Object.hasOwn(data, 'squash'), false);
  assert.equal(Object.hasOwn(data, 'base_head'), false);
  const config = '.distillery/config.yaml';
  writeYaml(repo, config, { delivery: 'local', commands: { uc_bdd: 'node --version' }, tiers: [] });
  write(repo, '.gitignore', '.distillery/logs/\n');
  write(repo, 'docs/adr/0001-tiers.md', '# ティアの決定\n');
  const check = load('d2-foundation/scripts/genCheck');
  assert.equal(check.run({ cwd: repo, config }).code, 0);
  execFileSync(process.execPath, ['scripts/check.mjs', '--mode', 'ci', '--only', 'test'], { cwd: repo, stdio: 'pipe' });
  git(repo, ['config', '--local', '--unset-all', 'core.hooksPath']);
  commit(repo, '完了済みの機能を取り込む');
  const next = decide(repo);
  assert.equal(next.action, 'uc');
  assert.equal(next.slug, 'check-notice');

  const run = runState.runDirOf(repo, 'send-notice');
  assert.equal(runState.status(run).next_stage, null);
  assert.equal(load('d2-asbuilt/scripts/extractAsBuilt').run({ cwd: repo, run, config }).slug, 'send-notice');
  const handoff = path.join(repo, 'adoption-handoff.json');
  write(repo, 'adoption-handoff.json', JSON.stringify({ schema_version: 'distillery2.handoff/v1', step: 'verify', asks: [],
    upstream_issues: [{ id: 'I1', title: '通知動作を確認する', target_step: 'scenario', uc: 'send-notice',
      detail: '通知が届く場合の確認が必要', evidence: '通知の記録', recommended_fix: '事例を追加する' }] }));
  const drafted = spawnSync(process.execPath, [path.join(PLUGIN, common, 'handoff.js'), 'file-drafts', handoff, '--root', repo], { encoding: 'utf8' });
  assert.equal(drafted.status, 0, drafted.stdout + drafted.stderr);
  assert.equal(JSON.parse(drafted.stdout).written.length, 1);
  commit(repo, '引き継ぎと実装記録');

  const base = git(repo, ['rev-parse', 'HEAD']).trim();
  git(repo, ['switch', '-q', '-c', 'feature/check-notice']);
  const nextRun = runState.openRun(repo, 'check-notice');
  runState.appendEvent(nextRun, 'branch_started', { feature_branch: 'feature/check-notice', base_branch: 'main', base_head: base });
  write(repo, 'service/src/check.txt', '通知の確認\n');
  commit(repo, 'impl(check-notice): tier');
  git(repo, ['switch', '-q', 'main']);
  write(repo, 'docs/maintenance.md', '運用の記録\n');
  commit(repo, '運用の記録');
  assert.equal(resume(repo, 'check-notice', { reason: 'main-advanced', table: [] }).slug, 'check-notice');
  assert.deepEqual(parseYaml(read(repo, marker)), data);
  git(repo, ['switch', '-q', 'main']);
  const reopened = runState.reopen(repo, 'send-notice');
  assert.equal(reopened.status, 'planned');
  assert.deepEqual(parseYaml(read(repo, `${reopened.archived_to}/stages/deliver.done.yaml`)), data);
});

test('Cucumber の同名シナリオもファイルと例のステップで識別する', (t) => {
  const repo = tmp(t);
  const { capture, compare } = require(path.join(SCRIPTS, 'lib/reports'));
  const report = (uri, example) => JSON.stringify([{ name: '通知', uri, elements: [
    { name: '送信', steps: [{ name: example, result: { status: 'passed' } }] },
  ] }]);
  write(repo, 'reports.json', JSON.stringify([{ suite: '受入', file: 'result', format: 'cucumber-json' }]));
  write(repo, 'result', report('features/auth.feature', '受信先 A'));
  write(repo, 'before.json', JSON.stringify(capture(repo, 'reports.json')));
  write(repo, 'result', report(path.join(repo, 'features/auth.feature'), '受信先 A'));
  assert.equal(compare(repo, 'before.json', 'reports.json').ok, true);
  for (const [uri, example] of [['features/payments.feature', '受信先 A'], ['features/auth.feature', '受信先 B']]) {
    write(repo, 'result', report(uri, example));
    assert.match(compare(repo, 'before.json', 'reports.json').errors[0], /結果が変わったか消えました/);
  }
});

test('機能一覧にない旧版の状態記録と、追跡外の状態記録を点検で拒む', (t) => {
  const { repo } = fixture(t, { implemented: false });
  call(repo, 'inspect');
  const orphan = IMPL + '/abcdef04/status.yaml';
  writeYaml(repo, orphan, { state: 'completed' });
  commit(repo, '機能一覧にない状態');
  assert.match(call(repo, 'inspect', [], 1).errors.join(' '), /機能一覧にない/);
  assert.match(call(repo, 'verifyCopies', ['--ref', 'HEAD', '--only', 'records', '--phase', 'final'], 1).errors.join(' '), /機能一覧にない/);
  const known = IMPL + '/abcdef02/status.yaml';
  write(repo, '.gitignore', '/' + known + '\n');
  commit(repo, '状態を追跡外にする');
  writeYaml(repo, known, { state: 'running' });
  assert.match(call(repo, 'inspect', [], 1).errors.join(' '), /復旧用コミットから機能の状態記録/);
});

test('API カタログの対応欄が欠けたら空の対応として扱わない', (t) => {
  const { repo } = fixture(t, { implemented: false });
  const catalog = 'docs/specs/latest/_cross-cutting/api/contracts.json';
  const marker = IMPL + '/bootstrap.done.yaml';
  const done = parseLegacyYaml(read(repo, marker));
  const row = { business: '連絡', buc: '通知', uc: '送信する', provides: [], consumes: [] };
  for (const useCases of [[row], [{ ...row, consumes: undefined }], undefined]) {
    const contents = JSON.stringify({ use_cases: useCases });
    write(repo, catalog, contents);
    done.inputs_sha256.conditional_inputs.contracts_json = { path: catalog, exists: true,
      sha256: createHash('sha256').update(contents).digest('hex') };
    writeYaml(repo, marker, done);
    commit(repo, 'カタログの対応欄');
    if (useCases?.[0].consumes) call(repo, 'inspect');
    else assert.match(call(repo, 'inspect', [], 1).errors[0], /API カタログの (consumes|use_cases)/);
  }
});

test('仕様リポが写し先と重なる場合は別リポへの書き込みを拒む', (t) => {
  const repo = tmp(t);
  const legacy = tmp(t);
  oldFiles(legacy);
  const specs = path.join(repo, 'docs');
  fs.renameSync(path.join(legacy, 'docs'), specs);
  start(specs);
  write(repo, '.gitignore', '/docs/\n');
  start(repo);
  const args = ['--source', specs];
  call(repo, 'inspect', args);
  assert.match(call(repo, 'copyDocuments', [...args, ...ref], 1).errors[0], /別の仕様リポ/);
  assert.equal(fs.existsSync(path.join(specs, 'requirements')), false);
});

test('旧版に機能一覧がなくても既存シナリオの本文を照合する', (t) => {
  const repo = tmp(t);
  oldFiles(repo);
  write(repo, ACCEPTANCE, 'Feature: 受入\n  Scenario: 確認\n    Given 元の条件\n');
  start(repo);
  const args = [...ref, '--only', 'scenarios', '--phase', 'final'];
  call(repo, 'verifyCopies', args);
  edit(repo, ACCEPTANCE, (text) => text.replace('元の条件', '別の条件'));
  assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /criteria\.feature/);
});

test('第3回・指摘10: 分割契約の型・チャネルの消失と同一ファイルの参照切れを拒む', () => {
  const { openSource, shapeErrors } = require(path.join(SCRIPTS, 'lib/source'));
  const { verifyCopies } = require(path.join(SCRIPTS, 'lib/checks'));
  const source = openSource({ repo: ROOT, source: path.join(ROOT, 'samples/distillery/pipeline'), ref: 'HEAD' });
  assert.deepEqual(shapeErrors(source, 'spec'), []);
  for (const [kind, change] of [
    ['openapi', (doc) => { delete doc.components.schemas; }],
    ['asyncapi', (doc) => { delete doc.channels; }],
    ['openapi', (doc) => { doc.info['x-proof'] = { $ref: '#/missing' }; }],
    ['asyncapi', (doc) => { doc.channels.extra = { address: 'unused' }; }],
  ]) {
    const bundle = source.specPath(`specs/latest/_cross-cutting/api/generated/${kind}.bundle.yaml`);
    const doc = parseLegacyYaml(source.specs.read(bundle).toString());
    change(doc);
    const specs = { ...source.specs, read: (file) => file === bundle
      ? Buffer.from(stringifyYaml(doc)) : source.specs.read(file) };
    const bad = { ...source, specs };
    assert.match(shapeErrors(bad, 'spec').join(' '), /schemas|channels|参照先/);
    assert.match(verifyCopies(bad, new Set(['contracts']), 'final').errors[0], /schemas|channels|参照先/);
  }
});

test('第3回・指摘9: 条件付きの単一ファイルは現物と存在・ハッシュを照合する', (t) => {
  for (const mode of ['same', 'different', 'no-hash', 'no-row', 'false', 'gone', 'absent', 'directory']) {
    const { repo } = fixture(t, { implemented: false, change(target) {
      const doneFile = IMPL + '/bootstrap.done.yaml';
      const done = parseLegacyYaml(read(target, doneFile));
      const file = 'docs/specs/latest/_cross-cutting/api/cli-command-contract.yaml';
      if (mode === 'directory') write(target, file + '/.gitkeep', '');
      else if (!['gone', 'absent'].includes(mode)) write(target, file, 'commands: []\n');
      const input = { path: file, exists: !['false', 'absent'].includes(mode) };
      if (['same', 'different', 'gone'].includes(mode)) input.sha256 = createHash('sha256')
        .update(mode === 'different' ? 'commands: [other]\n' : 'commands: []\n').digest('hex');
      if (mode !== 'no-row') done.inputs_sha256.conditional_inputs.cli_command_contract = input;
      writeYaml(target, doneFile, done);
    } });
    const pass = ['same', 'absent'].includes(mode);
    const out = call(repo, 'inspect', [], pass ? 0 : 1);
    if (!pass) assert.match(out.errors.join(' '), /cli_command_contract/, mode);
  }
});

test('第3回・指摘8: S9 の確認資料と完了印のティア試行をそれぞれ照合する', (t) => {
  for (const mismatch of [null, 'event', 'marker', 'missing-tier-attempt', 'missing-marker']) {
    const { repo } = fixture(t, { change(target) {
      const id = '20261101_000000_review_generated';
      const approved = `docs/impl/events/${REVIEW}/event.yaml`;
      const approval = parseLegacyYaml(read(target, approved));
      approval.payload.review_evidence_event_id = id;
      writeYaml(target, approved, approval);
      const evidence = (kind) => ({ ...approval.payload.implementation_review_evidence,
        tiers: [{ tier: 'service', attempt: mismatch === 'missing-tier-attempt' ? undefined : mismatch === kind ? 1 : 2 }] });
      writeYaml(target, `docs/impl/events/${id}/event.yaml`, { event_id: id, uc_id: '01234567',
        stage: 'S9', type: 'stage_completed', payload: { implementation_review_evidence: evidence('event') } });
      if (mismatch !== 'missing-marker') {
        writeYaml(target, IMPL + '/01234567/stages/S9_review_generated.done.yaml', {
          stage: 'S9', uc_id: '01234567', implementation_review_evidence: evidence('marker'),
        });
      }
    } });
    const out = call(repo, 'inspect', [], mismatch ? 1 : 0);
    if (mismatch) assert.match(out.errors.join(' '), /S9.*(?:別の試行|完了の記録がありません)/);
    else {
      call(repo, 'copyRecords', ref);
      call(repo, 'verifyCopies', [...ref, '--only', 'records']);
    }
  }
});

test('第3回・指摘7: 入れ子の別リポから文書12件を写し、追跡外の必須入力を拒む', (t) => {
  const { repo, args } = nestedSpecs(t);
  const paths = [...args, ...ref];
  const verify = [...paths, '--only', 'documents'];
  assert.equal(Object.keys(call(repo, 'inspect', args).copy.documents).length, 12);
  assert.equal(call(repo, 'copyDocuments', paths).count, 12);
  assert.equal(call(repo, 'verifyCopies', verify).counts.documents, 12);
  fs.unlinkSync(path.join(repo, 'docs/requirements/rdra/BUC.tsv'));
  assert.match(call(repo, 'verifyCopies', verify, 1).errors.join(' '), /BUC\.tsv/);
  const missing = nestedSpecs(t, { untrackedBuc: true });
  const result = call(missing.repo, 'inspect', missing.args, 1);
  assert.match(result.errors.join(' '), /復旧用.*BUC\.tsv/);
  assert.match(call(missing.repo, 'verifyCopies', [...missing.args, ...ref, '--only', 'documents'], 1).errors.join(' '), /BUC\.tsv/);
});

function nestedSpecs(t, { untrackedBuc = false } = {}) {
  const repo = tmp(t);
  const specs = path.join(repo, 'spec-repo');
  oldFiles(specs);
  for (const file of ['アクター.tsv', '外部システム.tsv', '情報.tsv', '状態.tsv', '条件.tsv',
    'バリエーション.tsv', '関連データ.txt', 'ZeroOne.txt']) write(specs, 'docs/rdra/latest/' + file, '見本\n');
  start(specs);
  if (untrackedBuc) {
    const buc = 'docs/rdra/latest/BUC.tsv';
    git(specs, ['rm', '--cached', buc]);
    write(specs, '.gitignore', buc + '\n');
    git(specs, ['add', '.gitignore']);
    git(specs, ['-c', 'user.name=Adopt Test', '-c', 'user.email=adopt@example.test', 'commit', '-qm', '追跡外にする']);
  }
  write(repo, '.gitignore', '/spec-repo/\n');
  start(repo);
  return { repo, specs, args: ['--source', path.join(specs, 'docs')] };
}

test('第3回・指摘6: 入れ子の別仕様リポ全体へ控えを書かない', (t) => {
  const { repo, specs, args } = nestedSpecs(t);
  assert.equal(call(repo, 'inspect', args).kind, 'documents-only');
  const alias = path.join(tmp(t), 'repo-link');
  fs.symlinkSync(fs.realpathSync(repo), alias);
  assert.equal(call(fs.realpathSync(repo), 'inspect', ['--source', path.join(alias, 'spec-repo/docs')]).kind, 'documents-only');
  const sourceLink = path.join(repo, 'spec-link');
  fs.symlinkSync(specs, sourceLink);
  assert.match(call(repo, 'inspect', ['--source', sourceLink], 1).errors[0], /シンボリックリンク/);
  fs.unlinkSync(sourceLink);
  const forbidden = path.join(specs, 'scope.json');
  assert.match(call(repo, 'inspect', [...args, '--write-scope', forbidden], 1).errors[0], /仕様を読み込む場所の外/);
  assert.equal(fs.existsSync(forbidden), false);
  const allowed = path.join(repo, 'scope.json');
  call(repo, 'inspect', [...args, '--write-scope', allowed]);
  assert.ok(fs.existsSync(allowed));
});

test('第3回・指摘5: Cucumber の結果欠落を控えと比較の両方で拒む', (t) => {
  const repo = tmp(t);
  const { capture, compare } = require(path.join(SCRIPTS, 'lib/reports'));
  const report = (first, second) => JSON.stringify([{ name: '通知', elements: [
    { name: '送信', steps: [{ result: { status: first } }, { result: second && { status: second } }] },
  ] }]);
  write(repo, 'reports.json', JSON.stringify([{ suite: '受入', file: 'result', format: 'cucumber-json' }]));
  write(repo, 'result', report('passed', 'passed'));
  write(repo, 'before.json', JSON.stringify(capture(repo, 'reports.json')));
  assert.equal(compare(repo, 'before.json', 'reports.json').ok, true);
  for (const status of ['passed', 'skipped', 'failed']) {
    write(repo, 'result', report(status));
    assert.throws(() => {
      capture(repo, 'reports.json');
    }, /受入.*通知.*送信/);
    assert.throws(() => compare(repo, 'before.json', 'reports.json'), /受入.*通知.*送信/);
  }
});

test('第3回・指摘4: JUnit の親階層と Vitest/Jest のファイル名を照合する', (t) => {
  const repo = tmp(t);
  const { capture, compare } = require(path.join(SCRIPTS, 'lib/reports'));
  const check = (format, before, equivalent, other) => {
    write(repo, 'reports.json', JSON.stringify([{ suite: '単体', file: 'result', format }]));
    write(repo, 'result', before);
    write(repo, 'before.json', JSON.stringify(capture(repo, 'reports.json')));
    write(repo, 'result', equivalent);
    assert.equal(compare(repo, 'before.json', 'reports.json').ok, true);
    write(repo, 'result', other);
    assert.equal(compare(repo, 'before.json', 'reports.json').ok, false);
  };
  const xml = (name) => `<testsuite name="${name}"><testsuite name="shared"><testcase name="works"/></testsuite></testsuite>`;
  check('junit-xml', xml('auth'), xml('auth'), xml('payments'));
  const json = (file) => JSON.stringify({ testResults: [{ name: file, assertionResults: [{ fullName: 'works', status: 'passed' }] }] });
  check('vitest-json', json(path.join(repo, 'test/auth.test.js')), json('test/auth.test.js'), json('test/payments.test.js'));
});

test('第3回・指摘3: 未着手の機能にも試行と完了印の混入を拒む', (t) => {
  const { repo } = fixture(t);
  call(repo, 'copyUseCases', ref);
  call(repo, 'copyRecords', ref);
  const args = [...ref, '--only', 'records', '--phase', 'final'];
  write(repo, '.distillery/runs/.gitkeep', '');
  call(repo, 'verifyCopies', args);
  for (const file of ['attempt-7/attempt.json', 'stages/deliver.done.yaml']) {
    const run = '.distillery/runs/check-notice';
    write(repo, run + '/' + file, '{}');
    assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /check-notice/);
    fs.rmSync(path.join(repo, run), { recursive: true });
  }
  fs.mkdirSync(path.join(repo, '.distillery/runs/check-notice/stages/deliver.done.yaml'), { recursive: true });
  assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /check-notice/);
});

test('第3回・指摘2: API カタログの空欄は同じ機能の DB・コマンドに及ばない', (t) => {
  const { repo } = fixture(t, { implemented: false, change(target) {
    const file = IMPL + '/uc-map.yaml';
    const map = parseLegacyYaml(read(target, file));
    delete map.use_cases[0].contract_elements;
    writeYaml(target, file, map);
    write(target, 'docs/specs/latest/_cross-cutting/api/contracts.json', JSON.stringify({
      use_cases: [{ business: '連絡', buc: '通知', uc: '送信する', provides: [], consumes: [] }],
    }));
  } });
  call(repo, 'copyUseCases', ref);
  call(repo, 'copyContracts', ref);
  const doc = parseYaml(read(repo, UC_OUT));
  Object.assign(doc.use_cases[2], { slug: 'discard-notice', uc_english_name: 'Discard notice' });
  writeYaml(repo, UC_OUT, doc);
  const index = 'contracts/uc-index.yaml';
  const send = { slug: 'send-notice', tables: ['notices'], commands: ['send'] };
  const args = [...ref, '--only', 'contracts', '--phase', 'final'];
  writeYaml(repo, index, { schema_version: 'distillery2.uc-index/v1', ucs: [send] });
  call(repo, 'verifyCopies', args);
  writeYaml(repo, index, { schema_version: 'distillery2.uc-index/v1', ucs: [{ ...send, operations: ['extra'] }] });
  assert.match(call(repo, 'verifyCopies', args, 1).errors[0], /組が一致しません/);
});

test('第3回・指摘1: 実行属性が無くても旧版の配置で設定指定を拒む', (t) => {
  const paths = ['service/src/main.txt', 'service/test/main.test', 'service/features/steps/main.steps',
    'features/uc/steps/main.steps', 'features/atdd/steps/main.steps', 'features/step_definitions/main.steps',
    'service/migrations/001.sql'];
  const { repo } = fixture(t, { implemented: false, change(target) {
    for (const file of paths) write(target, file, '保護');
    edit(target, CONF, (text) => text + 'datastore_owner: service\n');
    write(target, 'service/runner.conf', '設定');
    fs.chmodSync(path.join(target, 'service/runner.conf'), 0o755);
  } });
  const results = paths.map((file) => spawnSync(process.execPath, [
    path.join(SCRIPTS, 'inspect.js'), '--repo', repo, '--allow-setting', file,
    '--write-scope', path.join(tmp(t), 'scope.json'),
  ], { encoding: 'utf8' }));
  assert.deepEqual(results.map((result) => result.status), paths.map(() => 1));
  assert.ok(results.every(({ stdout }) => /保護対象/.test(JSON.parse(stdout).errors[0])));
  inspectScope(t, repo, ['--allow-setting', 'service/runner.conf']);
});

function inspectScope(t, repo, flags = []) {
  const scope = path.join(tmp(t), 'scope.json');
  const info = call(repo, 'inspect', ['--write-scope', scope, ...flags]);
  return { info, scoped: [...ref, '--scope', scope], scope };
}

test('親と同じ深さの配列と数字だけの機能 ID を読む', () => {
  const yaml = parseLegacyYaml(`use_cases:
- uc_id: 01234567
  tiers:
  - service
  notes: |-
    - 本文を保つ
- uc_id: abcdef02
  tiers: []
tiers:
- id: service
contracts:
- type: openapi
`);
  assert.deepEqual(yaml.use_cases, [
    { uc_id: '01234567', tiers: ['service'], notes: '- 本文を保つ' },
    { uc_id: 'abcdef02', tiers: [] },
  ]);
  assert.equal(yaml.tiers.length, 1);
  assert.equal(yaml.contracts.length, 1);
});

test('公式の親コメント 3 例を読み、引用とブロック内の # を保つ', () => {
  const guide = read(ROOT, 'plugins/distillery-impl/skills/dist-impl-run/references/state-schema.md');
  const examples = [...guide.matchAll(/^```yaml\n([\s\S]*?)^```$/gm)].map((match) => match[1]);
  const config = examples.find((example) => example.includes('specs_root: "docs"'));
  const lock = examples.find((example) => example.includes('id: mart-tables'));
  const done = examples.find((example) => example.includes('P1_preflight: {status: done'));
  assert.equal(parseLegacyYaml(config).tiers[0].id, 'tier-frontend');
  assert.equal(parseLegacyYaml(lock).contracts[1].id, 'mart-tables');
  assert.equal(parseLegacyYaml(done).phases.P6_ci.status, 'done');
  assert.deepEqual(parseLegacyYaml(`tiers: # impl-config のティア
- id: service
contracts: # impl-config と同じ id
  - id: source-api
phases: # 準備の段
  P1_preflight: {status: done}
use_cases: # 順番
- id: example
  literal: "a # b" # 行末コメント
  block: |-
    # 本文
`), { tiers: [{ id: 'service' }], contracts: [{ id: 'source-api' }],
    phases: { P1_preflight: { status: 'done' } },
    use_cases: [{ id: 'example', literal: 'a # b', block: '# 本文' }] });
});

test('旧版 YAML の依存が無いと止まり、片方ずつ導入しても結果が一致する', (t) => {
  const parent = tmp(t);
  const { repo } = fixture(t, { repo: path.join(parent, 'repo'), change: (target) => {
    edit(target, REQ, (text) => text + `extra: &details
  double: "一行目
    二行目"
  single: '三行目
    四行目'
  uc_id: 000012345678
  exponent_id: {uc_id: 0123e004}
  other_number: 000012345678
  date: 2026-01-02
  timestamp: 2026-01-02T03:04:05Z
  yes_value: yes
  no_value: no
  octal: 0o17
  hex: 0x10
alias: *details
`);
    edit(target, `${IMPL}/bootstrap.done.yaml`, (text) =>
      text.replace(/usdm: .*/, `usdm: ${createHash('sha256').update(read(target, REQ)).digest('hex')}`));
    edit(target, '.gitignore', (text) => text + '\nnode_modules/\n');
    edit(target, 'docs/nfr/latest/nfr-grade.yaml', (text) =>
      text.replace('毎日確認する', '"毎日\n                  確認する"'));
  } });
  const isolated = path.join(parent, 'cache', 'distillery2');
  fs.cpSync(path.join(PLUGIN, '..'), isolated, { recursive: true });
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.D2_YAML_MODULE;
  delete env.NODE_OPTIONS;
  function run(script, args = [], status = 0) {
    const file = path.join(isolated, 'skills/d2-adopt/scripts', script + '.js');
    const command = script === 'adoptionState' ? args.splice(0, 1) : [];
    const result = spawnSync(process.execPath, ['--no-global-search-paths', file, ...command, '--repo', repo, ...args],
      { encoding: 'utf8', env });
    assert.equal(result.status, status, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  }

  for (const script of ['inspect', 'copyUseCases']) {
    const failed = run(script, [], 1);
    assert.equal(failed.ok, false);
    assert.match(failed.errors[0], /ライブラリ .* が見つかりません.*npm install --prefix <directory> --no-save yaml/);
  }
  const missing = run('adoptionState', ['detect'], 1);
  assert.equal(missing.action, 'stop');
  assert.match(missing.errors[0], /ライブラリ .*見つかりません.*npm install --prefix <directory> --no-save yaml/);

  const parentModule = 'node_modules/yaml/index.js';
  write(parent, parentModule, 'module.exports = {};');
  assert.match(run('inspect', [], 1).errors[0], /見つかりません/);
  assert.match(run('adoptionState', ['detect'], 1).errors[0], /見つかりません/);
  const escapedEntry = path.join(repo, 'node_modules/yaml/index.js');
  fs.mkdirSync(path.dirname(escapedEntry), { recursive: true });
  fs.symlinkSync(path.join(parent, parentModule), escapedEntry);
  assert.match(run('inspect', [], 1).errors[0], /許可した node_modules から外れています/);
  fs.rmSync(path.join(repo, 'node_modules'), { recursive: true });

  const results = [];
  for (const name of ['yaml', 'js-yaml']) {
    const module = path.join(repo, 'node_modules', name);
    fs.cpSync(path.dirname(require.resolve(name + '/package.json')), module, { recursive: true });
    results.push(run('inspect'));
    fs.rmSync(module, { recursive: true, force: true });
  }
  assert.deepEqual(results[0], results[1]);
  const { directory } = run('adoptionState', ['workspace']);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const outsideModule = path.join(directory, 'node_modules/yaml');
  fs.mkdirSync(path.dirname(outsideModule), { recursive: true });
  fs.symlinkSync(path.dirname(require.resolve('yaml/package.json')), outsideModule);
  assert.match(run('inspect', [], 1).errors[0], /シンボリックリンク.*D2_YAML_MODULE/);
  fs.unlinkSync(outsideModule);
  const installed = path.join(path.dirname(outsideModule), 'yaml-installed');
  fs.cpSync(path.dirname(require.resolve('yaml/package.json')), installed, { recursive: true });
  fs.symlinkSync(installed, outsideModule);
  assert.match(run('inspect', [], 1).errors[0], /シンボリックリンク.*D2_YAML_MODULE/);
  fs.unlinkSync(outsideModule);
  fs.renameSync(installed, outsideModule);
  assert.deepEqual(run('inspect'), results[0]);
  assert.equal(run('adoptionState', ['detect']).action, 'adopt');
  fs.rmSync(path.join(parent, 'node_modules'), { recursive: true });
  assert.equal(git(repo, ['status', '--porcelain']), '');
  fs.rmSync(outsideModule, { recursive: true });

  for (const name of ['yaml', 'js-yaml']) {
    const module = path.join(repo, 'node_modules', name);
    fs.cpSync(path.dirname(require.resolve(name + '/package.json')), module, { recursive: true });
    run('copyDocuments', ref);
    run('copyUseCases', ref);
    run('copyRecords', ref);
    run('verifyCopies', [...ref, '--phase', 'copied', '--only', 'documents,use-cases,records']);

    const requirements = parseYaml(read(repo, REQ_OUT));
    assert.deepEqual(requirements.extra, {
      double: '一行目 二行目', single: '三行目 四行目',
      uc_id: '000012345678', exponent_id: { uc_id: '0123e004' }, other_number: 12345678,
      date: '2026-01-02', timestamp: '2026-01-02T03:04:05Z',
      yes_value: 'yes', no_value: 'no', octal: 15, hex: 16,
    });
    assert.deepEqual(requirements.alias, requirements.extra);
    assert.equal(parseYaml(read(repo, UC_OUT)).use_cases[0].uc_id, '01234567');
    assert.equal(parseYaml(read(repo, `${ADOPTED}/index.yaml`)).decisions.length, 1);
    assert.match(read(repo, 'docs/nfr/nfr-grade.yaml'), /毎日 確認する/);
    fs.rmSync(module, { recursive: true, force: true });
  }
});

test('前提と承認イベントをそのまま写し、索引の判断種別と試行を照合する', (t) => {
  const { repo } = fixture(t);
  assert.equal(call(repo, 'copyRecords', ref).counts.decisions, 1);
  const args = [...ref, '--only', 'records'];
  assert.equal(call(repo, 'verifyCopies', args).counts.legacy_decisions, 1);
  const index = `${ADOPTED}/index.yaml`;
  const before = read(repo, index);
  const event = `events/${REVIEW}/event.yaml`;
  assert.equal(read(repo, `${ADOPTED}/${event}`), read(repo, `docs/impl/${event}`));
  assert.equal(read(repo, ASSUMPTIONS_OUT), read(repo, `${IMPL}/01234567/stages/attempt-2/S4_tier-impl.service.assumptions.yaml`));
  edit(repo, index, (text) => text.replace('decision: confirmed', 'decision: auto_confirmed'));
  assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /索引/);
  write(repo, index, before);
  const unwanted = '.distillery/runs/send-notice/attempt-7';
  fs.mkdirSync(path.join(repo, unwanted));
  assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /別の試行/);
  fs.rmdirSync(path.join(repo, unwanted));
  call(repo, 'verifyCopies', args);
});

test('2 ティアの段ごとの入力はそれぞれ保ち、判断がない判定を示す', (t) => {
  const { repo } = fixture(t, { change(target) {
    const uc = `${IMPL}/01234567`;
    const dir = `${uc}/stages/attempt-2`;
    const mapFile = `${IMPL}/uc-map.yaml`;
    const config = parseLegacyYaml(read(target, CONF));
    config.tiers.push({ id: 'worker', dir: 'worker' });
    writeYaml(target, CONF, config);
    const map = parseLegacyYaml(read(target, mapFile));
    map.use_cases[0].tiers.push('worker');
    writeYaml(target, mapFile, map);
    const status = parseYaml(read(target, `${uc}/status.yaml`));
    for (const phase of ['S4_tier_impl', 'S5_verify']) status.stages[phase].worker = { status: 'done', attempt: 2 };
    writeYaml(target, `${uc}/status.yaml`, status);
    for (const [name, field] of [['S4_tier-impl', 'assumptions'], ['S5_verify', 'findings']]) {
      const done = parseLegacyYaml(read(target, `${dir}/${name}.service.done.yaml`));
      const record = parseLegacyYaml(read(target, `${dir}/${name}.service.${field}.yaml`));
      writeYaml(target, `${dir}/${name}.service.done.yaml`, { ...done, manifest_sha256: '1'.repeat(64) });
      const rows = field === 'findings' ? [{ id: 'V-001', tier: 'worker', verdict: 'spec_absent' }] : [];
      writeYaml(target, `${dir}/${name}.worker.${field}.yaml`, { ...record, tier: 'worker',
        [field === 'findings' ? 'assumption_verdicts' : 'assumptions']: rows });
      writeYaml(target, `${dir}/${name}.worker.done.yaml`, { ...done, tier: 'worker', manifest_sha256: '2'.repeat(64),
        ...(field === 'findings' ? { assumption_verdicts_sha256: canonicalHash(rows, VERDICT_HASH_KEYS) } : {}) });
    }
    writeYaml(target, `${uc}/stages/S9_review_generated.done.yaml`, { stage: 'S9', uc_id: '01234567', manifest_sha256: '3'.repeat(64) });
    const eventPath = `docs/impl/events/${REVIEW}/event.yaml`;
    const event = parseLegacyYaml(read(target, eventPath));
    event.payload.assumption_decisions[0].decision = 'auto_confirmed';
    event.payload.implementation_review_evidence.gate_result = '5/6 pass';
    writeYaml(target, eventPath, event);
  } });
  const info = call(repo, 'inspect');
  assert.deepEqual(info.missing.assumption_decisions, [{ uc_id: '01234567', tier: 'worker', id: 'V-001' }]);
  assert.equal(info.unchecked.length, 3);
  assert.equal(call(repo, 'copyRecords', ref).counts.tiers, 2);
  const index = parseYaml(read(repo, `${ADOPTED}/index.yaml`));
  assert.deepEqual(index.decisions, [{ tier: 'service', id: 'A-001', decision: 'auto_confirmed' }]);
  assert.deepEqual(index.without_decision, [{ tier: 'worker', id: 'V-001' }]);
  assert.equal(index.files.length, 9);
  call(repo, 'verifyCopies', [...ref, '--only', 'records']);
});

test('現在の試行・ティア・段の完了・人の承認が欠けた機能で止まる', (t) => {
  const { repo } = fixture(t);
  call(repo, 'inspect');
  const status = `${IMPL}/01234567/status.yaml`;
  const done = `${IMPL}/01234567/stages/attempt-2/S5_verify.service.done.yaml`;
  const event = `docs/impl/events/${REVIEW}/event.yaml`;
  const mutations = [
    [status, (text) => text.replace('current_attempt: 2', 'current_attempt: 3'), /試行/],
    [status, (text) => text.replace(/S5_verify:[\s\S]*?  S9_review:/, 'S5_verify: {}\n  S9_review:'), /ティア/],
    [done, (text) => text.replace('attempt: 2', 'attempt: 1'), /完了の記録/],
    [done, (text) => text.replace(/assumption_verdicts_sha256: .*/, 'assumption_verdicts_sha256: incorrect'), /判定の指紋/],
    [done.replace('S5_verify', 'S4_tier-impl'), (text) => text.replace(/assumptions:[\s\S]*/, ''), /assumptions/],
    [event, (text) => text.replace(/^.*user_answer:.*\n/m, ''), /人の回答/],
    [event, (text) => text.replace(/^attempt: 2$/m, 'attempt: 1'), /S9 が別の試行/],
    [event, (text) => text.replace('id: A-001', 'id: A-999'), /承認判断/],
  ];
  for (const [file, mutate, reason] of mutations) {
    const before = read(repo, file);
    const after = mutate(before);
    assert.notEqual(after, before);
    write(repo, file, after);
    commit(repo, '実装記録の不整合');
    assert.match(call(repo, 'inspect', [], 1).errors.join(' '), reason);
    assert.match(call(repo, 'copyUseCases', [], 1).errors.join(' '), reason);
    assert.ok(!fs.existsSync(path.join(repo, UC_OUT)));
    write(repo, file, before);
    commit(repo, '実装記録の復元');
  }
});

test('文書だけの pipeline 見本を点検し、要求・契約・課題の写しを照合する', (t) => {
  const repo = tmp(t);
  fs.cpSync(path.join(ROOT, 'samples/distillery/pipeline'), path.join(repo, 'docs'), { recursive: true });
  start(repo);
  const info = call(repo, 'inspect');
  assert.equal(info.kind, 'documents-only');
  assert.deepEqual([info.counts.requirements, info.counts.specifications, info.counts.nfr], [7, 19, 97]);
  assert.ok(info.cross_cutting.length > 0);
  assert.ok(info.missing.rdb_enum_candidates.some(({ table, column }) => table === 'books' && column === 'current_status'));
  for (const script of ['copyDocuments', 'copyContracts', 'copyIssues']) call(repo, script, ref);
  const check = call(repo, 'verifyCopies', ref);
  assert.ok(check.counts.contracts > 0 && check.counts.issues > 0);
  const final = [...ref, '--phase', 'final'];
  assert.match(call(repo, 'verifyCopies', final).skipped.join(' '), /機能一覧が無い/);
  const planned = 'contracts/planned/uc-index.yaml';
  const original = read(repo, planned);
  for (const field of ['role', 'tier']) {
    edit(repo, planned, (text) => text.replace(new RegExp('^ *' + field + ':.*\\n', 'm'), ''));
    assert.match(call(repo, 'verifyCopies', final, 1).errors.join(' '), /予定の対応の組/);
    write(repo, planned, original);
  }
  const useCases = info.copy.use_cases.map((uc_id) => ({ uc_id }));
  writeYaml(repo, UC_OUT, { use_cases: useCases });
  assert.deepEqual(call(repo, 'verifyCopies', final).skipped, []);
  writeYaml(repo, UC_OUT, { use_cases: useCases.slice(1) });
  assert.match(call(repo, 'verifyCopies', final, 1).errors.join(' '), /機能一覧の ID/);
  t.diagnostic(JSON.stringify({ ...info.counts, ...check.counts }));
});

test('実装ありを写し、完了済みと未着手の対応を分け、削除のあともタグの原本から照合する', (t) => {
  const { repo } = fixture(t);
  const { info, scoped } = inspectScope(t, repo, ['--allow-setting', '.gitignore']);
  assert.equal(info.kind, 'implemented');
  assert.deepEqual(info.instructions, [{ path: 'AGENTS.md', repo: 'target' }]);
  assert.deepEqual(info.cross_cutting.find((entry) => entry.path.endsWith('規約.md')).referenced_by,
    ['docs/specs/latest/連絡/通知/送信する/spec.md']);
  for (const script of STEPS) {
    const copied = call(repo, script, ref);
    if (script === 'copyContracts') {
      assert.equal(copied.mappings.planned[0].uc_id, 'abcdef02');
      assert.equal(copied.mappings.completed[0].uc_id, '01234567');
    }
  }
  const ucs = parseYaml(read(repo, UC_OUT)).use_cases;
  assert.equal(ucs[0].uc_id, '01234567');
  assert.equal(ucs[0].status, 'done');
  assert.deepEqual(ucs[1].spec_ids, ['SPEC-001-01']);
  assert.deepEqual(ucs[1].acceptance_ids, ['SPEC-001-02-1']);
  assert.ok(ucs[2].no_acceptance_reason);
  assert.match(read(repo, ACCEPTANCE), /@uc:check-notice @acceptance @acceptance:SPEC-001-02-1/);
  assert.match(read(repo, 'features/uc/send-notice.feature'), /^@uc:send-notice\n/);
  assert.doesNotMatch(read(repo, 'features/uc/check-notice.feature'), /@uc:/);
  assert.equal(call(repo, 'tagScenarios', ref).files.length, 0);
  call(repo, 'verifyCopies', ref);
  assert.deepEqual(call(repo, 'verifyUnchanged', scoped).changed_settings, []);
  edit(repo, '.gitignore', (text) => `${text}ignored\n`);
  assert.deepEqual(call(repo, 'verifyUnchanged', scoped).changed_settings, ['.gitignore']);
  const preview = call(repo, 'removeLegacy', [...scoped, '--dry-run']);
  assert.deepEqual(preview.files, info.remove);
  assert.ok(fs.existsSync(path.join(repo, REQ)));
  call(repo, 'removeLegacy', scoped);
  assert.ok(!fs.existsSync(path.join(repo, REQ)));
  assert.ok(fs.existsSync(path.join(repo, 'docs/infra/keep.md')));
  assert.ok(fs.existsSync(path.join(repo, 'docs/other.md')));
  call(repo, 'verifyCopies', ref);
  call(repo, 'verifyUnchanged', scoped);
});

test('別の仕様の置き場を設定から見つけ、削除は実装リポ内だけで行う', (t) => {
  const { repo, specs } = fixture(t, { implemented: false, sourceApart: true, change(target) {
    for (const file of ['docs/todo.md', 'docs/specs/team-notes.md', 'docs/arch/policy.md', 'docs/impl/team.md']) {
      write(target, file, 'チームが管理する文書');
    }
    write(target, 'docs/dev-rules/test-strategy.md', read(ROOT, 'plugins/distillery-impl/skills/dist-impl-bootstrap/references/dev-rules/test-strategy.md'));
    write(target, 'docs/dev-rules/coding-rules.md', 'プロジェクト固有の設定');
  } });
  start(specs);
  const { info, scoped } = inspectScope(t, repo);
  assert.match(call(repo, 'inspect', ['--write-scope', path.join(specs, 'scope.json')], 1).errors[0], /仕様を読み込む場所の外/);
  assert.ok(!fs.existsSync(path.join(specs, 'scope.json')));
  assert.equal(info.kind, 'prepared');
  assert.equal(info.source.root, fs.realpathSync(path.join(specs, 'docs')));
  assert.ok(info.remove.includes('docs/dev-rules/test-strategy.md'));
  assert.deepEqual(info.retain, ['docs/arch/policy.md', 'docs/dev-rules/coding-rules.md', 'docs/impl/team.md', 'docs/specs/team-notes.md', 'docs/todo.md']);
  assert.match(call(repo, 'removeLegacy', [...scoped, '--source', specs, '--dry-run'], 1).errors[0], /範囲の控え/);
  assert.equal(call(repo, 'inspect', ['--source', specs]).kind, 'prepared');
  assert.match(call(repo, 'inspect', ['--source', path.join(specs, 'missing')], 1).errors[0], /ENOENT|読めません/);
  call(repo, 'copyDocuments', ref);
  call(repo, 'removeLegacy', scoped);
  assert.ok(fs.existsSync(path.join(specs, REQ)));
  for (const file of info.retain) assert.ok(fs.existsSync(path.join(repo, file)));
});

test('控えの外部の親は実体を使い、控え自体とリポ内の親のリンクは拒む', (t) => {
  const { repo } = fixture(t, { implemented: false });
  const outside = tmp(t);
  const destination = tmp(t);
  fs.symlinkSync(destination, path.join(outside, 'alias'), 'dir');
  const scope = path.join(outside, 'alias', 'scope.json');
  call(repo, 'inspect', ['--write-scope', scope]);
  fs.symlinkSync(scope, path.join(outside, 'scope-link.json'));
  assert.match(call(repo, 'inspect', ['--write-scope', path.join(outside, 'scope-link.json')], 1).errors[0], /シンボリックリンク/);
  fs.symlinkSync(path.join(repo, '.git'), path.join(outside, 'metadata'), 'dir');
  assert.match(call(repo, 'inspect', ['--write-scope', path.join(outside, 'metadata', 'scope.json')], 1).errors[0], /安全な相対パス/);
  call(repo, 'copyUseCases', ref);
  call(repo, 'tagScenarios', ref);
  call(repo, 'verifyUnchanged', [...ref, '--scope', scope]);
  const insideLink = path.join(repo, 'scope-target');
  fs.symlinkSync(destination, insideLink, 'dir');
  assert.match(call(repo, 'verifyUnchanged', [...ref, '--scope', path.join(insideLink, 'scope.json')], 1).errors[0], /シンボリックリンク/);
});

test('点検が挙げた補完だけを許し、補完後の英語名と受入基準でタグを足す', (t) => {
  const { repo } = fixture(t, { change(target) {
    edit(target, `${IMPL}/uc-map.yaml`, (text) => text.replace('atdd_scenarios: []\n  atdd_confirmed: true',
      'atdd_scenarios: []\n  atdd_confirmed: false'));
  } });
  const info = call(repo, 'inspect');
  assert.deepEqual(info.missing.unconfirmed_acceptance.map(({ uc_id }) => uc_id), ['abcdef03']);
  call(repo, 'copyUseCases', ref);
  const args = [...ref, '--only', 'use-cases', '--phase', 'final'];
  call(repo, 'verifyCopies', args, 1);
  const doc = parseYaml(read(repo, UC_OUT));
  const row = doc.use_cases[2];
  Object.assign(row, { slug: 'discard-notice', uc_english_name: 'Discard notice', acceptance_ids: ['SPEC-001-02-1'] });
  writeYaml(repo, UC_OUT, doc);
  call(repo, 'verifyCopies', args);
  call(repo, 'tagScenarios', ref);
  assert.match(read(repo, ACCEPTANCE), /@uc:discard-notice/);
  const previous = doc.use_cases[0].uc_english_name;
  doc.use_cases[0].uc_english_name = 'Changed';
  writeYaml(repo, UC_OUT, doc);
  assert.match(call(repo, 'verifyCopies', args, 1).errors[0], /uc_english_name/);
  doc.use_cases[0].uc_english_name = previous;
  row.acceptance_ids = ['SPEC-001-02-9'];
  writeYaml(repo, UC_OUT, doc);
  assert.match(call(repo, 'verifyCopies', args, 1).errors[0], /補った受入基準/);
  row.acceptance_ids = [];
  row.no_acceptance_reason = '操作が存在しないため';
  writeYaml(repo, UC_OUT, doc);
  call(repo, 'verifyCopies', args);
});

test('写した直後は予定の対応を、最後は正本と予定の対応を照合する', (t) => {
  const { repo } = fixture(t);
  for (const script of ['copyUseCases', 'copyContracts']) call(repo, script, ref);
  const doc = parseYaml(read(repo, UC_OUT));
  Object.assign(doc.use_cases[2], { slug: 'discard-notice', uc_english_name: 'Discard notice' });
  writeYaml(repo, UC_OUT, doc);
  const args = [...ref, '--only', 'contracts'];
  call(repo, 'verifyCopies', args);
  const final = [...args, '--phase', 'final'];
  assert.match(call(repo, 'verifyCopies', final, 1).errors[0], /正本に完了済み/);
  const index = 'contracts/uc-index.yaml';
  writeYaml(repo, index, { schema_version: 'distillery2.uc-index/v1', ucs: [
    { slug: 'send-notice', operations: ['send'] }, { slug: 'discard-notice', operations: ['discard'] },
  ] });
  call(repo, 'verifyCopies', final);
  edit(repo, index, (text) => text.replace('- send', '- send\n      - extra'));
  assert.match(call(repo, 'verifyCopies', final, 1).errors[0], /組が一致しません/);
});

test('旧版に契約対応欄が無いときに担当が作った正本の対応を許す', (t) => {
  const { repo } = fixture(t, { implemented: false, change(target) {
    const file = `${IMPL}/uc-map.yaml`;
    const map = parseLegacyYaml(read(target, file));
    for (const uc of map.use_cases) delete uc.contract_elements;
    writeYaml(target, file, map);
  } });
  call(repo, 'copyContracts', ref);
  writeYaml(repo, 'contracts/uc-index.yaml', { schema_version: 'distillery2.uc-index/v1', ucs: [
    { slug: 'send-notice', operations: ['send'] },
  ] });
  const args = [...ref, '--only', 'contracts', '--phase', 'final'];
  assert.match(call(repo, 'verifyCopies', args).skipped.join(' '), /旧版に対応が無い/);
  const contract = call(repo, 'copyContracts', ref).mappings;
  assert.equal(contract.supplied, false);
  fs.unlinkSync(path.join(repo, 'contracts/planned/docs/specs/latest/_cross-cutting/api/openapi.yaml'));
  assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /内容が一致しません/);
});

test('決定の受け取りの文書照合が非機能の理由の変更を拒む', (t) => {
  const { repo } = fixture(t);
  call(repo, 'copyDocuments', ref);
  const args = [...ref, '--phase', 'final', '--only', 'documents'];
  assert.equal(call(repo, 'verifyCopies', args).ok, true);
  edit(repo, 'docs/nfr/nfr-grade.yaml', text => text.replace('毎日確認する', '毎週確認する'));
  assert.match(call(repo, 'verifyCopies', args, 1).errors.join(' '), /非機能の等級または理由が一致しません/);
});

test('変更された欄・順・タグ行・本文・本番コード・別試行の記録を拒む', (t) => {
  const { repo } = fixture(t);
  const { scoped } = inspectScope(t, repo);
  for (const script of STEPS) call(repo, script, ref);
  const mutations = [
    [REQ_OUT, (text) => text.replace('    priority: must\n', ''), 'verifyCopies', 'documents'],
    [UC_OUT, (text) => {
      const doc = parseYaml(text);
      [doc.use_cases[0], doc.use_cases[1]] = [doc.use_cases[1], doc.use_cases[0]];
      return stringifyYaml(doc);
    }, 'verifyCopies', 'use-cases'],
    [ACCEPTANCE, (text) => text.replace('準備する', '準備した'), 'verifyCopies', 'scenarios'],
    [ACCEPTANCE, (text) => text.replace('@acceptance:SPEC-001-01-1', '@acceptance:SPEC-001-01-1 @unrelated'), 'verifyCopies', 'scenarios'],
    ['service/src/main.txt', (text) => text.replace('送信', '受信'), 'verifyUnchanged'],
    [ASSUMPTIONS_OUT, (text) => text.replace('保存形式を決める (2)', '保存形式を決める (1)'), 'verifyCopies', 'records'],
    [`${ADOPTED}/attempt-1/S4_tier-impl.service.assumptions.yaml`, () => 'attempt: 1\n', 'verifyCopies', 'records'],
    ['docs/nfr/nfr-grade.yaml', (text) => text.replace('毎日確認する', '毎週確認する'), 'verifyCopies', 'documents'],
    ['contracts/planned/uc-index.yaml', (text) => text.replace('element: check', 'element: create'), 'verifyCopies', 'contracts'],
  ];
  for (const [file, change, command, only] of mutations) {
    const before = fs.existsSync(path.join(repo, file)) ? read(repo, file) : null;
    const after = change(before);
    assert.notEqual(before, after, file);
    write(repo, file, after);
    call(repo, command, only ? [...ref, '--only', only] : scoped, 1);
    if (before === null) fs.unlinkSync(path.join(repo, file));
    else write(repo, file, before);
  }
  call(repo, 'verifyCopies', ref);
});

test('古い形、汚れた作業ツリー、進行中の機能、実装準備の途中、同じ種類の宣言を拒む', (t) => {
  const { repo } = fixture(t, { implemented: false });
  write(repo, 'untracked.txt', '変更\n');
  assert.match(call(repo, 'inspect', [], 1).errors.join(' '), /作業ツリー/);
  fs.unlinkSync(path.join(repo, 'untracked.txt'));
  const cases = [
    [`${IMPL}/contracts.lock.yaml`, 'inputs: {}\n', /dist-migre/],
    [`${IMPL}/abcdef02/status.yaml`, 'state: running\n', /進行中/],
    [`${IMPL}/bootstrap.done.yaml`, 'phases: {}\n', /準備が途中/],
    [CONF, read(repo, CONF).replace('integration_commands:', '- id: second\n  type: openapi\n  source: api.yaml\nintegration_commands:'), /同じ種類/],
  ];
  for (const [file, content, error] of cases) {
    write(repo, file, content);
    commit(repo, '点検が止まる状態');
    assert.match(call(repo, 'inspect', [], 1).errors.join(' '), error);
    git(repo, ['revert', '--no-edit', 'HEAD'], { env: { ...process.env,
      GIT_AUTHOR_NAME: 'Adopt Test', GIT_AUTHOR_EMAIL: 'adopt@example.test',
      GIT_COMMITTER_NAME: 'Adopt Test', GIT_COMMITTER_EMAIL: 'adopt@example.test' } });
  }
});

test('再実行待ち・許可外の準備スキップ・不一致の lock・古い BDD 名で止まる', (t) => {
  const { repo } = fixture(t);
  const done = `${IMPL}/bootstrap.done.yaml`;
  const lock = `${IMPL}/contracts.lock.yaml`;
  const status = `${IMPL}/01234567/status.yaml`;
  const config = read(repo, CONF);
  write(repo, CONF, config + 'capabilities: {has_design_system: false}\n');
  edit(repo, done, (text) => text.replace(/(P5_ui:\s+status:) done/, '$1 skipped'));
  commit(repo, '画面が無いので P5 を省略');
  call(repo, 'inspect');
  const mutations = [
    [status, (text) => text.replace('state: completed', 'state: invalidated'), /invalidated/],
    [done, (text) => text.replace(/(P6_ci:\s+status:) done/, '$1 skipped'), /P6_ci/],
    [done, (text) => text.replace(/inputs_sha256:[\s\S]*/, ''), /inputs_sha256/],
    [done, (text) => text.replace(/usdm: .*/, 'usdm: ' + 'a'.repeat(64)), /入力ハッシュ.*usdm/],
    [done, (text) => text.replace(/source-api: .*/, 'source-api: ' + 'a'.repeat(64)), /入力ハッシュ.*contracts.source-api/],
    [lock, () => 'contracts:\n- input: {path: missing}\n', /input|schema_version/],
    [lock, (text) => text.replace('id: source-api', 'id: unexpected'), /ID・種別/],
    [lock, (text) => text.replace(/sha256: [a-f0-9]{64}/, 'sha256: ' + 'f'.repeat(64)), /入力ハッシュ/],
    [lock, (text) => text.replace('path: docs/specs/latest/_cross-cutting/api/openapi.yaml', 'path: AGENTS.md'), /入力パス/],
  ];
  for (const [file, mutate, reason] of mutations) {
    const before = read(repo, file);
    const after = mutate(before);
    assert.notEqual(after, before);
    write(repo, file, after);
    commit(repo, '実装準備の不整合');
    const result = call(repo, 'inspect', [], 1);
    assert.match([...result.errors, ...result.old_shape].join(' '), reason);
    write(repo, file, before);
    commit(repo, '実装準備の復元');
  }
  for (const dir of ['features/uc', 'service/features']) {
    const feature = `${dir}/01234567.feature`;
    write(repo, feature, 'Feature: 旧名\n');
    commit(repo, '旧名を残す');
    assert.ok(call(repo, 'inspect', [], 1).old_shape.some((message) => message.includes(feature) && message.includes('BDD-FEATURE-SLUG')));
    fs.unlinkSync(path.join(repo, feature));
    commit(repo, '旧名を片付ける');
  }
  write(repo, 'service/features/send-notice.feature', 'Feature: 確定名\n');
  commit(repo, 'ティアシナリオを確定名で置く');
  call(repo, 'inspect');
});

test('分割契約の入口・各領域・所有索引・まとめと HTTP/非同期の参照を点検する', () => {
  const { openSource, shapeErrors } = require(path.join(SCRIPTS, 'lib/source'));
  const source = openSource({ repo: ROOT, source: path.join(ROOT, 'samples/distillery/pipeline'), ref: 'HEAD' });
  assert.deepEqual(shapeErrors(source, 'spec'), []);
  const paths = [
    'datastore/rdb-schema.yaml', 'datastore/domains/SD-001.yaml', 'datastore/generated/table-index.yaml',
    'datastore/generated/rdb-schema.bundle.yaml', 'api/openapi/openapi.yaml', 'api/openapi/paths/staff_books.yaml',
    'api/asyncapi/channels/return-notification.yaml', 'api/generated/asyncapi.bundle.yaml',
  ];
  for (const name of paths) {
    const file = source.specPath('specs/latest/_cross-cutting/' + name);
    assert.ok(source.specs.has(file), file);
    const specs = { ...source.specs, has: (path) => path !== file && source.specs.has(path),
      list: (dir) => source.specs.list(dir).filter((path) => path !== file) };
    assert.ok(shapeErrors({ ...source, specs }, 'spec').some((error) => error.includes(file)), name);
  }
  const file = source.specPath('specs/latest/_cross-cutting/datastore/generated/table-index.yaml');
  const specs = { ...source.specs, read: (path) => path === file
    ? Buffer.from(source.specs.read(path).toString().replace('table: audit_logs', 'table: unknown')) : source.specs.read(path) };
  assert.match(shapeErrors({ ...source, specs }, 'spec')[0], /所有索引が領域の正本と一致しません/);
  const variants = [
    ['openapi', 'operations', () => 'openapi: 3.1.0\n'],
    ['openapi', 'operations', (text) => {
      const doc = parseLegacyYaml(text);
      const operation = Object.values(doc.paths).flatMap(Object.values).find((value) => value?.operationId);
      operation.operationId = 'unknown';
      return stringifyYaml(doc);
    }],
    ['asyncapi', 'operations', () => 'asyncapi: 3.0.0\n'],
    ['asyncapi', 'messages', (text) => {
      const doc = parseLegacyYaml(text);
      delete doc.components.messages[Object.keys(doc.components.messages)[0]];
      return stringifyYaml(doc);
    }],
  ];
  for (const [kind, group, mutate] of variants) {
    const bundle = source.specPath(`specs/latest/_cross-cutting/api/generated/${kind}.bundle.yaml`);
    const current = source.specs.read(bundle);
    const changed = mutate(current.toString('utf8'));
    assert.notEqual(changed, current.toString('utf8'));
    const specs = { ...source.specs, read: (file) => file === bundle ? Buffer.from(changed) : source.specs.read(file) };
    assert.match(shapeErrors({ ...source, specs }, 'spec').join(' '),
      new RegExp(`まとめの ${group} が正本の ID と一致しません|参照先がありません: .*#/components/${group}/`));
  }
});

test('復旧用のタグに無い旧版の文書とシンボリックリンクを変更しない', (t) => {
  const { repo } = fixture(t, { implemented: false });
  const { scoped, scope } = inspectScope(t, repo);
  write(repo, 'docs/usdm/latest/extra.md', 'タグに無い文書\n');
  commit(repo, 'タグの後の変更');
  assert.ok(!call(repo, 'removeLegacy', [...scoped, '--dry-run']).files.includes('docs/usdm/latest/extra.md'));
  assert.match(call(repo, 'removeLegacy', [...scoped, '--ref', 'HEAD'], 1).errors[0], /commit/);
  const originalScope = fs.readFileSync(scope, 'utf8');
  edit(path.dirname(scope), path.basename(scope), (text) => {
    const document = JSON.parse(text);
    document.copy.use_cases = [];
    return JSON.stringify(document);
  });
  assert.match(call(repo, 'removeLegacy', scoped, 1).errors[0], /写しの一覧/);
  fs.writeFileSync(scope, originalScope);
  edit(path.dirname(scope), path.basename(scope), (text) => {
    const document = JSON.parse(text);
    document.remove.push('service/src/main.txt');
    return JSON.stringify(document);
  });
  assert.match(call(repo, 'removeLegacy', scoped, 1).errors[0], /削除一覧/);
  const outside = tmp(t);
  fs.symlinkSync(outside, path.join(repo, 'contracts'));
  assert.match(call(repo, 'copyContracts', ref, 1).errors[0], /シンボリックリンク/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('旧版のファイル一覧はディスクでも ref でも Git が追跡するものを使う', (t) => {
  const { repo } = fixture(t, { implemented: false, change(target) {
    write(target, 'docs/specs/latest/_cross-cutting/node_modules/tracked.md', '# 追跡する文書');
    write(target, '.gitignore', 'ignored.md\n');
  } });
  const dir = 'docs/specs/latest/_cross-cutting';
  write(repo, `${dir}/ignored.md`, '# 追跡外の文書');
  const { info, scoped } = inspectScope(t, repo);
  assert.ok(info.cross_cutting.some(({ path }) => path === `${dir}/node_modules/tracked.md`));
  assert.ok(info.cross_cutting.every(({ path }) => path !== `${dir}/ignored.md`));
  assert.ok(call(repo, 'removeLegacy', [...scoped, '--dry-run']).files.includes(`${dir}/node_modules/tracked.md`));
});

test('実行設定は保護を緩めず、控えの設定一覧と新規ファイルを分ける', (t) => {
  const { repo } = fixture(t, { implemented: false, change(target) {
    write(target, 'service/settings/custom.def', 'before');
    write(target, 'package.json', '{}');
  } });
  const rejected = new Map([
    ['service/**', /個別のファイル/], ['service', /通常ファイル/], ['unknown.conf', /通常ファイル/],
    [ACCEPTANCE, /シナリオ/], [REQ, /削除対象/], ['service/src/main.txt', /保護対象/],
  ]);
  for (const [file, reason] of rejected) {
    const out = call(repo, 'inspect', ['--write-scope', path.join(tmp(t), 'scope.json'), '--allow-setting', file], 1);
    assert.match(out.errors[0], reason);
  }
  const { scoped, info, scope } = inspectScope(t, repo, ['--allow-setting', 'service/settings/custom.def']);
  assert.deepEqual(info.settings_files, ['service/settings/custom.def']);
  assert.deepEqual(JSON.parse(fs.readFileSync(scope)).settings_files, info.settings_files);
  call(repo, 'copyUseCases', ref);
  call(repo, 'tagScenarios', ref);
  writeYaml(repo, '.distillery/config.yaml', { commands: { lint: 'runner --config service/src/main.txt' } });
  write(repo, 'service/settings/custom.def', 'after');
  assert.deepEqual(call(repo, 'verifyUnchanged', scoped).changed_settings, ['service/settings/custom.def']);
  assert.deepEqual(call(repo, 'verifyUnchanged', scoped).new_files, ['.distillery/config.yaml', UC_OUT]);
  write(repo, 'service/src/main.txt', 'changed');
  write(repo, 'package.json', '{"changed":true}');
  assert.match(call(repo, 'verifyUnchanged', scoped, 1).errors.join(' '), /保護対象.*package\.json.*保護対象.*service\/src/);
});

test('見本の step 定義は差し戻しで直しても新規とし、旧版の定義への変更は拒む', (t) => {
  const existing = 'features/step_definitions/existing.steps.js';
  const sample = 'features/step_definitions/foundation-sample.steps.js';
  const { repo } = fixture(t, { implemented: false, change(target) {
    write(target, existing, '// 既存の定義\n');
  } });
  const { scoped } = inspectScope(t, repo);
  call(repo, 'copyUseCases', ref);
  call(repo, 'tagScenarios', ref);
  write(repo, sample, '// 見本の定義\n');
  assert.ok(call(repo, 'verifyUnchanged', scoped).new_files.includes(sample));
  commit(repo, '乗り換えで見本を作成');
  write(repo, sample, '// 差し戻した後の定義\n');
  assert.ok(call(repo, 'verifyUnchanged', scoped).new_files.includes(sample));
  write(repo, existing, '// 既存の定義を変更\n');
  assert.ok(call(repo, 'verifyUnchanged', scoped, 1).errors.includes(`保護対象が変わりました: ${existing}`));
});

test('旧版の受入基準タグが Examples にあると点検で止まり、Scenario に移すと通る', (t) => {
  const { repo } = fixture(t);
  const tag = '@atdd_SPEC-001-01-1';
  const outline = 'Feature: 通知\n  Scenario Outline: 届ける\n    Then <結果>\n';
  const examples = '    Examples:\n      | 結果 |\n      | 届く |\n';
  write(repo, ACCEPTANCE, outline + '    ' + tag + '\n' + examples);
  commit(repo, '例に受入基準タグを付ける');
  const before = git(repo, ['rev-parse', 'HEAD']);
  const result = call(repo, 'inspect', [], 1);
  assert.ok(result.errors.some(message => message.includes(ACCEPTANCE + ':5')
    && message.includes('Examples') && message.includes('Scenario')), JSON.stringify(result.errors));
  assert.equal(git(repo, ['rev-parse', 'HEAD']), before);
  assert.equal(git(repo, ['status', '--porcelain']), '');
  write(repo, ACCEPTANCE, outline.replace('  Scenario', '  ' + tag + '\n  Scenario') + examples);
  commit(repo, 'シナリオに受入基準タグを移す');
  assert.ok(call(repo, 'inspect').copy.scenarios.includes(ACCEPTANCE));
});

test('受入の置き場にシナリオの無い受入基準の件数を乗り換えの写しの検査に出す', (t) => {
  const { repo } = fixture(t, { change: target => {
    const requirements = parseYaml(read(target, REQ));
    requirements.requirements[0].specifications[0].acceptance_criteria.push('再送できる');
    writeYaml(target, REQ, requirements);
  } });
  call(repo, 'copyDocuments', ref);
  call(repo, 'copyUseCases', ref);
  writeYaml(repo, '.distillery/config.yaml', {
    testing: { scenarios: { acceptance_first: true, acceptance: ['features/atdd/**/*.feature'] } },
  });
  call(repo, 'tagScenarios', ref);
  const result = call(repo, 'verifyCopies', [...ref, '--phase', 'final', '--only', 'scenarios']);
  assert.equal(result.counts.acceptance_without_scenarios, 1);
});

test('課題は完了した変更要求を除き、一部が保留の要求を残す', (t) => {
  const { repo } = fixture(t, { implemented: false, change(target) {
    write(target, 'docs/pipeline/feedback-requests/sample.md',
      '---\nfeedback_id: example\n---\n# 変更要求\n\n## CR-abc-001: 完了\n\n適用した\n\n## CR-abc-002: 一部保留\n\n残った\n');
    write(target, 'docs/pipeline/feedback-runs/example/result.json', JSON.stringify({
      schema_version: 'distillery.feedback-result/v1', status: 'completed', feedback_request_id: 'example',
      work_units: [{ work_unit_id: 'CR-abc-001#1', disposition: 'applied' },
        { work_unit_id: 'CR-abc-002#1', disposition: 'merged' }, { work_unit_id: 'CR-abc-002#2', disposition: 'deferred' }],
    }));
  } });
  const copied = call(repo, 'copyIssues', ref);
  assert.equal(copied.count, 2);
  const dated = copied.files.find((file) => read(repo, file).includes('説明を追加する'));
  const undated = copied.files.find((file) => read(repo, file).includes('一部保留'));
  assert.match(read(repo, dated), /^created: "2026-11-01"$/m);
  assert.doesNotMatch(read(repo, undated), /^created:/m);
  fs.unlinkSync(path.join(repo, copied.files[0]));
  assert.match(call(repo, 'verifyCopies', [...ref, '--only', 'issues'], 1).errors[0], /件数/);
});

test('レポートを名前で比べ、追加を報告し、欠落やスキップ状態の変化で止まる', (t) => {
  const { repo } = fixture(t, { implemented: false });
  const manifest = 'reports.json';
  write(repo, 'reports.json', JSON.stringify([{ suite: '単体', file: 'report.tap', format: 'tap' }]));
  write(repo, 'report.tap', '1..2\nok 1 送信\nok 2 外部 # SKIP\n');
  const args = ['--reports', manifest];
  const before = call(repo, 'testResults', [...args, '--mode', 'capture']);
  write(repo, 'before.json', JSON.stringify(before));
  const compare = [...args, '--mode', 'compare', '--before', 'before.json'];
  write(repo, 'report.tap', '1..2\nok 1 外部 # SKIP\nok 2 送信\n');
  assert.equal(call(repo, 'testResults', compare).after, 2);
  write(repo, 'report.tap', '1..3\nok 1 外部 # SKIP\nok 2 追加\nok 3 送信\n');
  const added = call(repo, 'testResults', compare);
  assert.deepEqual([added.before, added.after], [2, 3]);
  assert.deepEqual(added.added, {
    count: 1, items: [{ suite: '単体', name: '追加', path: ['追加'], status: 'passed' }],
  });
  write(repo, 'report.tap', '1..3\nok 1 外部 # SKIP\nok 2 追加\nok 3 別件\n');
  assert.match(call(repo, 'testResults', compare, 1).errors[0], /送信.*消えました/);
  write(repo, 'report.tap', '1..1\nok 1 送信\n');
  assert.match(call(repo, 'testResults', compare, 1).errors[0], /外部.*消えました/);
  write(repo, 'report.tap', '1..2\nok 1 外部\nok 2 別件\n');
  assert.equal(call(repo, 'testResults', compare, 1).errors.length, 2);
  for (const [extra, status] of [['not ok 3 送信', 'failed'], ['ok 3 送信 # SKIP', 'skipped']]) {
    write(repo, 'report.tap', `1..3\nok 1 送信\nok 2 外部 # SKIP\n${extra}\n`);
    const ambiguous = call(repo, 'testResults', compare, 1);
    assert.equal(ambiguous.ok, false);
    assert.equal(ambiguous.added.count, 0);
    assert.equal(ambiguous.retry_required.count, 0);
    assert.deepEqual(ambiguous.ambiguous, {
      count: 1, items: [{ suite: '単体', name: '送信', path: ['送信'], before: 1, after: { passed: 1, [status]: 1 } }],
    });
  }
  write(repo, 'report.tap', '1..3\nok 1 送信\nok 2 外部 # SKIP\nok 3 送信\n');
  assert.deepEqual(call(repo, 'testResults', compare).added, {
    count: 1, items: [{ suite: '単体', name: '送信', path: ['送信'], status: 'passed' }],
  });
  write(repo, 'second.tap', '1..1\nok 1 新工程\n');
  write(repo, manifest, JSON.stringify([
    { suite: '単体', file: 'report.tap', format: 'tap' },
    { suite: '契約', file: 'second.tap', format: 'tap' },
  ]));
  assert.deepEqual(call(repo, 'testResults', compare).added.items.map(({ suite, name }) => [suite, name]),
    [['契約', '新工程'], ['単体', '送信']]);
});

test('前後とも失敗したテストは同じ結果とし、前だけ失敗したテストは名前を返す', (t) => {
  const repo = testResultsRepo(t);
  write(repo, 'report.tap', '1..2\nnot ok 1 送信\nnot ok 2 外部\n');
  const capture = call(repo, 'testResults', ['--mode', 'capture', '--reports', 'reports.json']);
  write(repo, 'before.json', JSON.stringify(capture));
  const compare = ['--mode', 'compare', '--reports', 'reports.json', '--before', 'before.json'];
  assert.equal(call(repo, 'testResults', compare).previously_failed.count, 0);
  write(repo, 'report.tap', '1..2\nok 1 送信\nnot ok 2 外部\n');
  assert.deepEqual(call(repo, 'testResults', compare).previously_failed, {
    count: 1, items: [{ suite: '単体', name: '送信', path: ['送信'], before: 'failed', after: 'passed' }],
  });
  write(repo, 'report.tap', '1..2\nok 1 送信\nok 2 外部 # SKIP\n');
  const failed = call(repo, 'testResults', compare, 1);
  assert.match(failed.errors[0], /外部/);
  assert.equal(failed.previously_failed.count, 1);
});

test('後だけ失敗したテストには再実行を求め、同じテストが通ったときだけ不安定として進む', (t) => {
  const repo = testResultsRepo(t);
  write(repo, 'report.tap', '1..2\nok 1 送信\nok 2 外部\n');
  const capture = call(repo, 'testResults', ['--mode', 'capture', '--reports', 'reports.json']);
  write(repo, 'before.json', JSON.stringify(capture));
  const compare = ['--mode', 'compare', '--reports', 'reports.json', '--before', 'before.json'];
  write(repo, 'report.tap', '1..2\nnot ok 1 送信\nok 2 外部\n');
  const regression = { suite: '単体', name: '送信', path: ['送信'], before: 'passed', after: 'failed' };
  const pending = call(repo, 'testResults', compare, 1);
  assert.deepEqual(pending.retry_required, { count: 1, items: [regression] });
  assert.deepEqual(pending.errors, []);

  const retry = [...compare, '--retry-reports', 'retry/reports.json'];
  write(repo, 'retry/reports.json', read(repo, 'reports.json'));
  for (const result of ['not ok 1 送信', 'ok 1 外部', 'ok 1 送信 # SKIP']) {
    write(repo, 'retry/report.tap', `1..1\n${result}\n`);
    assert.match(call(repo, 'testResults', retry, 1).errors[0], /送信 の再実行で成功を確認できません/);
  }
  write(repo, 'retry/report.tap', '1..1\nok 1 送信\n');
  const passed = call(repo, 'testResults', retry);
  assert.deepEqual(passed.flaky, { count: 1, items: [{ ...regression, retry: 'passed' }] });
  assert.equal(passed.retry_required.count, 0);
  assert.equal(passed.after, 2);
  assert.match(call(repo, 'testResults', [...compare, '--retry-reports', '../reports.json'], 1).errors[0], /相対パス/);
});

function testResultsRepo(t) {
  const repo = tmp(t);
  write(repo, 'tracked.txt', 'report fixture');
  start(repo);
  write(repo, 'reports.json', JSON.stringify([{ suite: '単体', file: 'report.tap', format: 'tap' }]));
  return repo;
}

test('空・途中で切れた TAP と JUnit を控えず、正しい入れ子の TAP は控える', (t) => {
  const repo = tmp(t);
  write(repo, 'tracked.txt', 'report fixture');
  start(repo);
  const list = ['--mode', 'capture', '--reports', 'reports.json'];
  const manifest = (file, format) => write(repo, 'reports.json', JSON.stringify([{ suite: 'test', file, format }]));
  manifest('report.tap', 'tap');
  for (const text of ['1..0 # SKIP\n', '1..3\n', '1..2\nok 1 - A\n', 'ok 1 - A\n',
    '1..1\nBail out! 停止\nok 1 - A\n', '# Subtest: A\n    1..2\n    ok 1 - a\nok 1 - A\n1..1\n',
    '1..2\nok 1 - A\nok 1 - B\n']) {
    write(repo, 'report.tap', text);
    call(repo, 'testResults', list, 1);
  }
  write(repo, 'report.tap', 'TAP version 13\n# Subtest: A\n    ok 1 - a\n    1..1\nok 1 - A\n'
    + '# Subtest: B\n    ok 1 - b\n    ok 2 - c # SKIP\n    1..2\nok 2 - B\n1..2\n');
  assert.equal(call(repo, 'testResults', list).total, 5);
  manifest('report.xml', 'junit-xml');
  write(repo, 'report.xml', '<testsuites tests="2"><testsuite tests="1"><testcase name="A"/></testsuite></testsuites>');
  assert.match(call(repo, 'testResults', list, 1).errors[0], /JUnit/);
  write(repo, 'report.xml', '<testcase name="A"/><testcase name="B"');
  assert.match(call(repo, 'testResults', list, 1).errors[0], /JUnit/);
  write(repo, 'report.xml', '<testsuites tests="1"><testsuite tests="1"><testcase name="A"/></testsuite></testsuites>');
  assert.equal(call(repo, 'testResults', list).total, 1);
});

test('JUnit の両方の引用符、Cucumber の結果なし、TAP の親を前後で照合する', (t) => {
  const repo = tmp(t);
  write(repo, 'tracked.txt', 'report fixture');
  start(repo);
  const args = ['--reports', 'reports.json'];
  const capture = [...args, '--mode', 'capture'];
  const compare = [...args, '--mode', 'compare', '--before', 'before.json'];
  const tap = '# Subtest: Group\n    ok 1 - A\n    1..1\nok 1 - Group\n1..1\n';
  const cucumber = JSON.stringify([{ name: 'Feature', elements: [{ name: 'Scenario', steps: [{ result: { status: 'passed' } }] }] }]);
  const cases = [
    ['junit-xml', "<testcase classname='Unit' name='A'/>", '<testcase classname="Unit" name="A"/>',
      "<testcase classname='Unit' name='B'/>", '<testcase classname="Unit"/>'],
    ['cucumber-json', cucumber, cucumber, cucumber.replace('"result":{"status":"passed"}', '"name":"a"'),
      cucumber.replace('"name":"Scenario"', '"name":""')],
    ['tap', tap, tap, tap.replace('ok 1 - Group', 'not ok 1 - Group'), 'ok 1\n1..1\n'],
  ];
  for (const [format, before, equivalent, changed, unnamed] of cases) {
    write(repo, 'reports.json', JSON.stringify([{ suite: 'test', file: 'result', format }]));
    write(repo, 'result', before);
    write(repo, 'before.json', JSON.stringify(call(repo, 'testResults', capture)));
    write(repo, 'result', equivalent);
    call(repo, 'testResults', compare);
    write(repo, 'result', changed);
    if (format === 'cucumber-json') {
      assert.match(call(repo, 'testResults', capture, 1).errors[0], /step の結果.*Feature.*Scenario/);
    }
    const rejected = call(repo, 'testResults', compare, 1);
    if (format === 'tap') assert.equal(rejected.retry_required.count, 1);
    else assert.match(rejected.errors[0],
      format === 'cucumber-json' ? /step の結果.*Feature.*Scenario/ : /結果が変わったか消えました/);
    write(repo, 'result', unnamed);
    call(repo, 'testResults', capture, 1);
  }
  write(repo, 'reports.json', JSON.stringify([{ suite: 'test', file: 'result', format: 'vitest-json' }]));
  write(repo, 'result', JSON.stringify({ testResults: [{ assertionResults: [{ fullName: 'A' }] }] }));
  assert.match(call(repo, 'testResults', capture, 1).errors[0], /Vitest\/Jest の結果/);
});

test('レポート一覧・結果・比較元は安全なリポ相対パスからだけ読む', (t) => {
  const repo = tmp(t);
  write(repo, 'out/report.tap', '1..1\nok 1 - A\n');
  start(repo);
  const manifest = (file) => write(repo, 'out/reports.json', JSON.stringify([{ suite: 'test', file, format: 'tap' }]));
  const args = ['--reports', 'out/reports.json'];
  manifest('report.tap');
  const captured = call(repo, 'testResults', [...args, '--mode', 'capture']);
  write(repo, 'before.json', JSON.stringify(captured));
  fs.symlinkSync('out/reports.json', path.join(repo, 'reports-link.json'));
  fs.symlinkSync('report.tap', path.join(repo, 'out/report-link.tap'));
  fs.symlinkSync('before.json', path.join(repo, 'before-link.json'));
  for (const file of [path.join(repo, 'out/reports.json'), 'reports-link.json']) {
    assert.match(call(repo, 'testResults', ['--mode', 'capture', '--reports', file], 1).errors[0], /相対パス|シンボリック/);
  }
  for (const file of [path.join(repo, 'out/report.tap'), '../out/report.tap', 'report-link.tap']) {
    manifest(file);
    assert.match(call(repo, 'testResults', [...args, '--mode', 'capture'], 1).errors[0], /相対パス|シンボリック/);
  }
  manifest('report.tap');
  for (const file of [path.join(repo, 'before.json'), 'before-link.json']) {
    assert.match(call(repo, 'testResults', [...args, '--mode', 'compare', '--before', file], 1).errors[0], /相対パス|シンボリック/);
  }
});

test('CRLF と doc string 中のタグに見える本文を維持し、タグ足しは冪等', () => {
  const source = 'Feature: 通知\r\n  @atdd_SPEC-001-01-1\r\n  Scenario: 送信\r\n    Given 原文\r\n      """\r\n      @別のタグ\r\n      Scenario: 本文\r\n      """\r\n';
  const index = new Map([['SPEC-001-01-1', ['send-notice']]]);
  const output = tagScenario(source, index, null);
  assert.match(output, /@uc:send-notice @acceptance @acceptance:SPEC-001-01-1\r\n/);
  assert.equal(output.replace(/^.* @acceptance:SPEC-001-01-1\r\n/m, ''), source);
  assert.equal(tagScenario(output, index, null), output);
});

const commonGit = git(ROOT, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
const relay = process.env.D2_ADOPT_RELAY_ROOT || path.join(path.dirname(commonGit), 'tmp/trials/relay-gate-spike');
test('relay-gate の写しの 34 機能、4 ティア、1 契約宣言と移行結果を照合する', {
  skip: !fs.existsSync(path.join(relay, REQ)) && '題材を置いたときに実行する',
}, (t) => {
  const repo = tmp(t);
  const archive = path.join(tmp(t), 'relay.tar');
  git(relay, ['archive', '--output', archive, 'HEAD']);
  execFileSync('tar', ['-xf', archive, '-C', repo]);
  start(repo);
  const { info, scoped } = inspectScope(t, repo);
  assert.equal(info.kind, 'implemented');
  const { requirements, specifications, use_cases, completed, tiers, declarations, acceptance_feature_files } = info.counts;
  assert.deepEqual([requirements, specifications, use_cases, completed, tiers, declarations, acceptance_feature_files],
    [14, 59, 34, 3, 4, 1, 59]);
  assert.deepEqual(info.missing.nfr, ['A.1.2.1']);
  for (const script of STEPS) call(repo, script, ref);
  const result = call(repo, 'verifyCopies', ref);
  assert.equal(result.counts.legacy_decisions, 53);
  assert.equal(result.counts.records.decisions, 53);
  const byFeature = info.copy.records.map((slug) => parseYaml(read(repo, `.distillery/runs/${slug}/adopted/index.yaml`)));
  assert.deepEqual(byFeature.map(({ decisions }) => decisions.length).sort((a, b) => a - b), [4, 24, 25]);
  assert.equal(byFeature.flatMap(({ decisions }) => decisions).filter(({ decision }) => decision === 'auto_confirmed').length, 24);
  assert.equal(info.missing.assumption_decisions.length, 6);
  assert.equal(byFeature.flatMap(({ without_decision }) => without_decision).length, 6);
  const final = call(repo, 'verifyCopies', [...ref, '--phase', 'final'], 1);
  assert.match(final.errors.join(' '), /英語名を補ってください/);
  call(repo, 'verifyUnchanged', scoped);
  t.diagnostic(JSON.stringify({ counts: { ...info.counts, ...result.counts }, missing: info.missing }));
});
