'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const skills = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const adopt = path.join(skills, 'd2-adopt/scripts');
const old = 'docs/specs/latest/_cross-cutting';
const plan = 'contracts/planned';
const uc = 'docs/requirements/use-cases.yaml';
const same = 'aaae0000';

function repo(t, setup) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(process.env.D2_ADOPT_TEST_TMP || os.tmpdir(), 'd2-handoff-')));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  function write(file, value) {
    const output = path.join(dir, file);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, typeof value === 'string' ? value : JSON.stringify(value));
  }
  function git(...args) {
    execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  }
  write('docs/usdm/latest/requirements.yaml', 'requirements: []\n');
  write('docs/rdra/latest/BUC.tsv', '業務\tBUC\tUC\n');
  setup(write);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '旧版');
  git('tag', 'before');
  function cli(script, args) {
    return spawnSync(process.execPath, [path.join(adopt, script), ...args, '--repo', dir, '--ref', 'before'], { encoding: 'utf8' });
  }
  function check(name, expected) {
    const result = cli('checkHandoff.js', [name]);
    assert.ifError(result.error);
    const out = JSON.parse(result.stdout);
    assert.equal(result.status, expected ? 1 : 0, JSON.stringify(out));
    assert.equal(out.ok, !expected);
    if (expected) assert.match(out.errors.join('\n'), expected);
    return out.counts;
  }
  function copyContracts() {
    const result = cli('copyContracts.js', []);
    assert.equal(result.status, 0, result.stdout);
  }
  return { dir, write, check, copyContracts, cli };
}

test('予定のファイルの一致検査は担当が作った表を除き、ほかの増減を止める', (t) => {
  const source = `${old}/api/openapi.yaml`;
  const { write, copyContracts, cli } = repo(t, (put) => {
    put(source, { openapi: '3.1.0', paths: {} });
  });
  copyContracts();
  const args = ['--phase', 'final', '--only', 'contracts'];
  write(`${plan}/transfers.json`, { elements: [], db_items: [] });
  write(`${plan}/cross-cutting.json`, [{ path: source, action: 'planned' }]);
  assert.equal(cli('verifyCopies.js', args).status, 0);
  write(`${plan}/unrelated.json`, []);
  const result = cli('verifyCopies.js', args);
  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).errors.join('\n'), /ファイル集合が一致しません/);
});

test('決定の ID と規則の ID の対応は全件一度ずつで、ADR と規則の実在を求める', (t) => {
  const { write, check } = repo(t, (put) => {
    put('docs/arch/latest/decisions/sort.yaml', { artifact_id: 'arch-decision-sort' });
    put(`${old}/technical-rules.md`, '## TR-SORT 並び順\n');
  });
  const adr = 'docs/adr/0010-sort.md';
  const decisions = [{ id: 'arch-decision-sort', adr }];
  const rules = [{ id: 'TR-SORT', adr, rule: 1 }];
  write(adr, '---\nid: "0010"\nrules:\n  - text: 名前で並べる\n---\n本文\n');
  write('docs/adr/adoption-map.json', { decisions, rules });
  assert.deepEqual(check('decisions'), { decisions: 1, rules: 1 });
  write('docs/adr/adoption-map.json', { decisions: decisions.concat(decisions), rules });
  check('decisions', /重複/);
  write('docs/adr/adoption-map.json', { decisions, rules: [{ ...rules[0], rule: 2 }] });
  check('decisions', /実在/);
  write('docs/adr/adoption-map.json', { decisions, rules: [] });
  check('decisions', /TR-SORT/);
});

test('横断文書の全件に行き先を求め、コピーは参照先が変わっても本文と参照の有効性を確かめる', (t) => {
  const rule = `${old}/rule.md`;
  const guide = `${old}/guide.md`;
  const to = 'contracts/notes/rule.md';
  const guideTo = 'contracts/guide.md';
  const { write, check } = repo(t, (put) => {
    put(rule, '説明 [手引き](guide.md#anchor)\n');
    put(guide, '<a id="anchor"></a>\n本文\n');
  });
  const rows = [{ path: rule, action: 'copy', to }, { path: guide, action: 'copy', to: guideTo }];
  write(`${plan}/cross-cutting.json`, rows);
  write(to, '説明 [手引き](../guide.md#anchor)\n');
  write(guideTo, '<a id="anchor"></a>\n本文\n');
  assert.deepEqual(check('cross-cutting'), { files: 2, copies: 2 });
  write(to, '説明 [手引き](../absent.md#anchor)\n');
  check('cross-cutting', /参照先がありません/);
  write(to, '変えた本文 [手引き](../guide.md#anchor)\n');
  check('cross-cutting', /本文が一致しません/);
  write(`${plan}/cross-cutting.json`, rows.slice(0, 1));
  check('cross-cutting', /行がありません/);
});

test('移した表・索引の内容と印、未着手の機能、DB の残りの項目の行き先を確かめる', (t) => {
  const table = { name: 'cards', description: 'カード', columns: [{ name: 'id', type: 'string', nullable: false, description: '識別子' }],
    primary_key: ['id'], indexes: [{ name: 'by_id', unique: true, columns: ['id'] }] };
  const later = { ...table, name: 'notes' };
  const oldDb = `${old}/datastore/rdb-schema.yaml`;
  const { write, check, copyContracts } = repo(t, (put) => {
    put(oldDb, { tables: [{ ...table, entity_id: 'CARD' }, later], roles: ['reader'] });
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, slug: 'make-notes', status: 'todo' }] });
  write(`${plan}/uc-index.yaml`, { mappings: [{ uc_id: same, contract: 'rdb-schema', element: 'notes' }] });
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema' }] });
  const bundle = 'contracts/generated/rdb-schema.bundle.yaml';
  write(bundle, { tables: [table] });
  write('contracts/db/metadata.yaml', { roles: ['reader'], entity: 'CARD' });
  const elements = [
    { type: 'rdb-schema', id: 'cards', status: 'moved', canonical_id: 'cards', uc_ids: [] },
    { type: 'rdb-schema', id: 'notes', status: 'planned', uc_ids: [same] },
  ];
  const file = `${plan}/${oldDb}`;
  const to = 'contracts/db/metadata.yaml';
  const db_items = [{ file, pointer: '/roles', to, destination: '/roles' },
    { file, pointer: '/tables/0/entity_id', to, destination: '/entity' }];
  const ledger = `${plan}/transfers.json`;
  write(ledger, { elements, db_items });
  assert.deepEqual(check('contracts'), { moved: 1, pending: 1, db_items: 2, unmapped_db_items: 0 });
  write(bundle, { tables: [{ ...table, indexes: [{ ...table.indexes[0], unique: false }] }] });
  check('contracts', /要素が一致しません/);
  write(bundle, { tables: [table] });
  write(ledger, { elements: [elements[1]], db_items });
  check('contracts', /行がありません/);
  write(ledger, { elements, db_items: db_items.slice(0, 1) });
  check('contracts', /entity_id/);
  write(ledger, { elements, db_items });
  write(uc, { use_cases: [{ uc_id: same, slug: 'make-notes', status: 'done' }] });
  check('contracts', /未着手/);
});

test('移した HTTP の例とコマンドのテスト例を認め、完了済み機能の対応を照合する', (t) => {
  const command = { name: 'send-letter', exit_codes: [{ code: 0 }] };
  const operation = { operationId: 'sendLetter', responses: { 200: { description: '送信済み' } } };
  const http = (item) => ({ openapi: '3.1.0', paths: { '/letters': { post: item } } });
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [{ uc_id: same }] });
    put(`docs/impl/latest/${same}/status.yaml`, { state: 'completed' });
    put(`${old}/api/cli-command.yaml`, { commands: [command] });
    put(`${old}/api/openapi.yaml`, http(operation));
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, slug: 'send-letter', status: 'done' }] });
  write('contracts/contracts.json', { contracts: [{ type: 'cli-command' }, { type: 'openapi' }] });
  write('contracts/generated/cli-command.bundle.yaml', { commands: [{ ...command, tier: 'service', 'x-test-command': ['send-letter'] }] });
  write('contracts/generated/openapi.bundle.yaml', http({ ...operation, 'x-test-requests': { 200: { body: {} } } }));
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-letter', commands: ['send-letter'], operations: ['sendLetter'] }] });
  write(`${plan}/transfers.json`, { elements: [
    { type: 'cli-command', id: 'send-letter', uc_ids: [same], status: 'moved', canonical_id: 'send-letter' },
    { type: 'openapi', id: 'sendLetter', uc_ids: [same], status: 'moved', canonical_id: 'sendLetter' },
  ], db_items: [] });
  assert.equal(check('contracts').moved, 2);
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-letter', operations: ['sendLetter'] }] });
  check('contracts', /完了済み機能との対応/);
});

test('分割された非同期契約の参照をたどり、正本では機能とメッセージの対応を確かめる', (t) => {
  const endpoint = `${old}/api/asyncapi`;
  const notice = { payload: { type: 'string' } };
  const channel = { address: 'inbox', messages: { Notice: { $ref: '../asyncapi.yaml#/components/messages/Notice' } } };
  const operation = { action: 'send', channel: { $ref: '../asyncapi.yaml#/channels/inbox' },
    messages: [{ $ref: '../asyncapi.yaml#/channels/inbox/messages/Notice' }] };
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [{ uc_id: same }] });
    put(`docs/impl/latest/${same}/status.yaml`, { state: 'completed' });
    put(`${endpoint}/asyncapi.yaml`, {
      operations: { sendNotice: { $ref: 'operations/send.yaml' } },
      channels: { inbox: { $ref: 'channels/inbox.yaml' } },
      components: { messages: { Notice: notice } },
    });
    put(`${endpoint}/operations/send.yaml`, operation);
    put(`${endpoint}/channels/inbox.yaml`, channel);
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, slug: 'send-notice', status: 'done' }] });
  write('contracts/contracts.json', { contracts: [{ type: 'asyncapi' }] });
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-notice', messages: ['Notice'] }] });
  const bundle = 'contracts/generated/asyncapi.bundle.yaml';
  const canonical = { operations: { sendNotice: { action: 'send', channel: { $ref: '#/channels/inbox' },
    messages: [{ $ref: '#/channels/inbox/messages/Notice' }] } },
  channels: { inbox: { address: 'inbox', messages: { Notice: { $ref: '#/components/messages/Notice' } } } },
  components: { messages: { Notice: notice } } };
  write(bundle, canonical);
  write(`${plan}/transfers.json`, { elements: ['sendNotice', 'Notice'].map((id) => ({
    type: 'asyncapi', id, uc_ids: [same], status: 'moved', canonical_id: id,
  })), db_items: [] });
  assert.equal(check('contracts').moved, 2);
  canonical.operations.sendNotice.messages[0].$ref = '#/channels/inbox/messages/Missing';
  write(bundle, canonical);
  check('contracts', /参照が切れています/);
});

test('Storybook のバイト列と元の画面名・経路・機能の対応を確かめる', (t) => {
  const list = 'docs/design/screens.yaml';
  const app = 'storybook-app/src/Plain.stories.tsx';
  const screen = { name: '閲覧画面', route: '/read', uc: '読む' };
  const { write, check } = repo(t, (put) => {
    put('docs/design/latest/design-event.yaml', { screens: [screen] });
    put(`docs/design/latest/${app}`, 'export const Default = {};\n');
  });
  write(uc, { use_cases: [{ slug: 'read', uc: '読む' }] });
  const entry = { original_name: screen.name, original_route: screen.route, uc_slugs: ['read'] };
  write(list, { screens: [entry] });
  write(`docs/design/${app}`, 'export const Default = {};\n');
  assert.deepEqual(check('screens'), { screens: 1, files: 1 });
  write(list, { screens: [{ ...entry, original_route: '/wrong' }] });
  check('screens', /組が一致しません/);
  write(list, { screens: [entry] });
  write(`docs/design/${app}`, 'export const Other = {};\n');
  check('screens', /内容が一致しません/);
});

test('指示ファイルに旧版のスキル名と削除するパスが残っていると止まる', (t) => {
  const { write, check } = repo(t, (put) => {
    put('AGENTS.md', '独自の決まり\n');
    put('docs/arch/latest/arch-design.yaml', 'version: 1\n');
    put('docs/infra/keep.md', '保持する\n');
  });
  write('AGENTS.md', '独自の決まり。docs/infra/keep.md と d2-decide を使う。\n');
  assert.equal(check('instructions').files, 1);
  write('AGENTS.md', 'distillery:dist-architecture で開始する。\n');
  check('instructions', /旧版のスキル名/);
  write('AGENTS.md', '[設計](docs/arch/latest/arch-design.yaml)\n');
  check('instructions', /削除予定/);
});

test('詳細仕様の課題は通常の戻し先、本文、元の根拠を持つ', (t) => {
  const { write, check } = repo(t, () => {});
  const file = 'docs/feedback/01-notice.md';
  const ledger = 'docs/requirements/adoption-issues.json';
  write(ledger, [{ file, target_step: 'requirements', evidence: 'spec.md#表示条件' }]);
  write(file, '---\nkind: requirement\ntarget_step: requirements\ntitle: 表示条件\nstatus: open\n---\n根拠を転記する。\n');
  assert.equal(check('issues').issues, 1);
  write(ledger, [{ file, target_step: 'requirements' }]);
  check('issues', /根拠/);
  write(file, '---\nkind: requirement\ntarget_step: invalid\ntitle: 表示条件\nstatus: open\n---\n本文\n');
  check('issues', /戻し先/);
});

test('旧版の完了済み機能は実装記録から元の証拠を参照し、新しい試行を作らない', (t) => {
  const { dir, write } = repo(t, () => {});
  const run = '.distillery/runs/read-card';
  const file = `${run}/adopted/index.yaml`;
  write(file, { uc_id: same, attempt: 4, assumptions: 2, verdicts: 2 });
  write(`${run}/stages/deliver.done.yaml`, 'adopted_from:\n  kind: distillery-impl\n  index: adopted/index.yaml\n');
  write(uc, 'use_cases:\n  - slug: read-card\n    uc: カードを読む\n    business: 閲覧\n    status: done\n');
  const script = path.join(skills, 'd2-asbuilt/scripts/extractAsBuilt.js');
  const args = [script, '--cwd', dir, '--run', run];
  execFileSync(process.execPath, args);
  const body = fs.readFileSync(path.join(dir, 'docs/as-built/閲覧/カードを読む/index.md'), 'utf8');
  assert.match(body, /\[旧版の証拠の索引\]\(\.\.\/\.\.\/\.\.\/\.\.\/\.distillery\/runs\/read-card\/adopted\/index\.yaml\)/);
  assert.doesNotMatch(body, /実装者が決めた前提なし/);
  const { checkSections } = require(path.join(skills, 'd2-asbuilt/scripts/checkAsBuilt'));
  assert.deepEqual(checkSections(body), []);
  const report = JSON.parse(fs.readFileSync(path.join(dir, run, 'reports/asbuilt.json')));
  assert.equal(report.attempt, null);
  assert.ok(!fs.readdirSync(path.join(dir, run)).some((name) => name.startsWith('attempt-')));
  fs.unlinkSync(path.join(dir, file));
  const failed = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.notEqual(failed.status, 0);
});
