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
  function cli(script, args, ref = ['--ref', 'before']) {
    return spawnSync(process.execPath, [path.join(adopt, script), ...args, '--repo', dir, ...ref], { encoding: 'utf8' });
  }
  function check(name, expected, envelope = false) {
    const result = cli('checkHandoff.js', [name]);
    assert.ifError(result.error);
    const out = JSON.parse(result.stdout);
    assert.equal(result.status, expected ? 1 : 0, JSON.stringify(out));
    assert.equal(out.ok, !expected);
    if (expected) assert.match(out.errors.join('\n'), expected);
    if (!expected) assert.ok(out.unchecked.length > 0 || out.counts.applicable === false);
    return envelope ? out : out.counts;
  }
  function copyContracts() {
    const result = cli('copyContracts.js', []);
    assert.equal(result.status, 0, result.stdout);
  }
  return { dir, write, check, copyContracts, cli, git };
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
  const { dir, write, check } = repo(t, (put) => {
    put('docs/arch/latest/decisions/sort.yaml', { artifact_id: 'arch-decision-sort' });
    put('docs/arch/latest/decisions/order.yaml', { artifact_id: 'arch-decision-order' });
    put(`${old}/technical-rules.md`, '## TR-SORT 並び順\n## TR-TITLE 表題\n');
  });
  const adr = 'docs/adr/0010-sort.md';
  const decisions = [{ id: 'arch-decision-sort', adr }, { id: 'arch-decision-order', adr }];
  const rules = [{ id: 'TR-SORT', adr, rule: 1 }, { id: 'TR-TITLE', adr, rule: 1 }];
  write(adr, '---\nid: "0010"\nrules:\n  - text: 名前で並べる\n---\n本文\n');
  write('docs/adr/adoption-map.json', { decisions, rules });
  check('decisions', /ADR の元 ID に行がありません/);
  const body = '---\nid: "0010"\nlegacy_decision_ids: [arch-decision-sort, arch-decision-order]\nrules:\n  - text: 名前で並べる\n    legacy_rule_ids: [TR-SORT, TR-TITLE]\n---\n本文\n';
  write(adr, body);
  const out = check('decisions', undefined, true);
  assert.deepEqual(out.counts, { decisions: 2, rules: 2 });
  assert.deepEqual(out.review.merged_decisions,
    { count: 1, items: [{ adr, legacy_decision_ids: ['arch-decision-sort', 'arch-decision-order'] }] });
  assert.deepEqual(out.review.merged_rules, { count: 1, items: [{ adr, rule: 1, legacy_rule_ids: ['TR-SORT', 'TR-TITLE'] }] });
  const { loadAdrDir } = require(path.join(skills, 'd2-decide/scripts/validateAdr'));
  const standard = body.replace('id: "0010"\n', 'id: "0010"\ntitle: 名前で並べる\nstatus: proposed\ndate: 2026-12-16\nbasis: requirements@abc\nscope: [infra]\n')
    .replace('  - text:', '  - scope: common\n    text:');
  write(adr, standard);
  assert.deepEqual(loadAdrDir(path.join(dir, 'docs/adr')).errors, []);
  write(adr, standard.replace('[TR-SORT, TR-TITLE]', 'TR-SORT'));
  assert.ok(loadAdrDir(path.join(dir, 'docs/adr')).errors.some(({ message }) => message.includes('legacy_rule_ids')));
  write(adr, body.replace('arch-decision-order]', 'arch-decision-order, extra]'));
  check('decisions', /元にない行/);
  write(adr, body);
  write('docs/adr/adoption-map.json', { decisions: decisions.concat(decisions), rules });
  check('decisions', /重複/);
  write('docs/adr/adoption-map.json', { decisions, rules: [{ ...rules[0], rule: 2 }, rules[1]] });
  check('decisions', /実在/);
  write('docs/adr/adoption-map.json', { decisions, rules: [] });
  write(adr, body.replace('legacy_rule_ids: [TR-SORT, TR-TITLE]', 'legacy_rule_ids: []'));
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

test('契約が参照する規約はコピーし、正本の参照を保持する', (t) => {
  const from = `${old}/api/cli-command.yaml`;
  const rule = `${old}/usage.md`;
  const to = 'contracts/notes/usage.md';
  const ledger = `${plan}/cross-cutting.json`;
  const { write, check, copyContracts } = repo(t, (put) => {
    put(from, 'conventions: "規約は `../usage.md` にある"\ncommands: []\n');
    put(rule, '# 使い方\n実行すると `note.json` ができる。\n');
  });
  copyContracts();
  const planned = { path: from, action: 'planned' };
  const copy = { path: rule, action: 'copy', to };
  write(ledger, [planned, { path: rule, action: 'remove', reason: '不要' }]);
  check('cross-cutting', /規約はコピー/);
  write(ledger, [planned, copy]);
  write(to, '# 使い方\n実行すると `note.json` ができる。\n');
  assert.deepEqual(check('cross-cutting'), { files: 2, copies: 1 });
  write('contracts/contracts.json', { contracts: [{ type: 'cli-command', source: 'cli/commands.yaml' }] });
  write('contracts/cli/commands.yaml', 'conventions: 規約なし\ncommands: []\n');
  check('cross-cutting', /規約への参照がありません/);
  write('contracts/cli/commands.yaml', 'conventions: "規約は `../notes/usage.md` にある"\ncommands: []\n');
  assert.equal(check('cross-cutting').copies, 1);
});

test('KVS と Object Storage の各項目も移管先の値と照合する', (t) => {
  const dir = `${old}/datastore`;
  const { write, copyContracts, check } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [] });
    put(`${dir}/kvs-schema.yml`, { key_patterns: [{ pattern: 'note:{id}' }] });
    put(`${dir}/object-storage-schema.yaml`, { buckets: [{ name: 'notices' }] });
  });
  copyContracts();
  const target = 'contracts/db/datastores.yaml';
  const db_items = [
    { file: `${plan}/${dir}/kvs-schema.yml`, pointer: '/key_patterns/0', to: target, destination: '/keys/0' },
    { file: `${plan}/${dir}/object-storage-schema.yaml`, pointer: '/buckets/0', to: target, destination: '/buckets/0' },
  ];
  write(`${plan}/transfers.json`, { elements: [], db_items });
  write(target, { keys: [{ pattern: 'note:{id}' }], buckets: [{ name: 'wrong' }] });
  check('contracts', /値が元と一致しません/);
  write(target, { keys: [{ pattern: 'note:{id}' }], buckets: [{ name: 'notices' }] });
  assert.equal(check('contracts').db_items, 2);
});

test('移した表・索引の内容と印、未着手の機能、DB の残りの項目の行き先を確かめる', (t) => {
  const table = { name: 'cards', description: 'カード', columns: [{ name: 'id', type: 'string', nullable: false, description: '識別子' }],
    primary_key: ['id'], indexes: [{ name: 'by_id', unique: true, columns: ['id'] }] };
  const later = { ...table, name: 'notes' };
  const oldDb = `${old}/datastore/rdb-schema.yaml`;
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/impl-config.yaml', { datastore_owner: 'data', tiers: [{ id: 'data', dir: 'storage' }] });
    put('storage/migrations/init.txt', 'cards\n');
    put(oldDb, { tables: [{ ...table, entity_id: 'CARD' }, later], roles: ['reader'] });
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, slug: 'make-notes', status: 'todo' }] });
  write(`${plan}/uc-index.yaml`, { mappings: [{ uc_id: same, contract: 'rdb-schema', element: 'notes' }] });
  const to = 'contracts/db/rdb-schema.yaml';
  const domain = 'contracts/db/domains/storage.yaml';
  const entry = { domains: [{ id: 'storage', file: 'domains/storage.yaml' }] };
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema', source: 'db/rdb-schema.yaml' }] });
  write(domain, { tables: [table] });
  write(to, { ...entry, metadata: { roles: ['reader'], entity: 'CARD' } });
  const elements = [
    { type: 'rdb-schema', id: 'cards', status: 'moved', canonical_id: 'cards', uc_ids: [], migration: 'storage/migrations/init.txt' },
    { type: 'rdb-schema', id: 'notes', status: 'planned', uc_ids: [same] },
  ];
  const file = `${plan}/${oldDb}`;
  const db_items = [{ file, pointer: '/roles', to, destination: '/metadata/roles' },
    { file, pointer: '/tables/0/entity_id', to, destination: '/metadata/entity' }];
  const ledger = `${plan}/transfers.json`;
  write(ledger, { elements, db_items });
  assert.deepEqual(check('contracts'), { moved: 1, pending: 1, db_items: 2, unmapped_db_items: 0 });
  write(to, { ...entry, metadata: { roles: ['writer'], entity: 'CARD' } });
  check('contracts', /値が元と一致しません/);
  write(to, { ...entry, metadata: { roles: ['reader'], entity: 'CARD' } });
  const detached = 'contracts/db/metadata.yaml';
  write(detached, { roles: ['reader'] });
  write(ledger, { elements, db_items: [{ ...db_items[0], to: detached, destination: '/roles' }, db_items[1]] });
  check('contracts', /入口からたどれません/);
  write(ledger, { elements, db_items });
  const adr = 'docs/adr/0001-roles.md';
  const destination = '権限';
  write(ledger, { elements, db_items: [{ ...db_items[0], to: adr, destination }, db_items[1]] });
  write(adr, '---\nid: "0001"\n---\n本文に権限と書く\n');
  check('contracts', /節が実在しません/);
  write(adr, '---\nid: "0001"\n---\n## 権限\n本文\n');
  check('contracts', /元の項目がありません/);
  write(adr, `---\nid: "0001"\n---\n## 権限\n- 元の項目: \`${file}#/roles\`\n`);
  assert.equal(check('contracts', undefined, true).unchecked_details.db_adr_meaning.count, 1);
  write(ledger, { elements, db_items });
  write(domain, { tables: [{ ...table, indexes: [{ ...table.indexes[0], unique: false }] }] });
  check('contracts', /要素が一致しません/);
  write(domain, { tables: [table] });
  write(ledger, { elements: [elements[1]], db_items });
  check('contracts', /行がありません/);
  write(ledger, { elements, db_items: db_items.slice(0, 1) });
  check('contracts', /entity_id/);
  write(ledger, { elements, db_items });
  write(uc, { use_cases: [{ uc_id: same, slug: 'make-notes', status: 'done' }] });
  check('contracts', /未着手/);
});

test('移した HTTP の例とコマンドのテスト例を認め、完了済み機能と未着手機能の対応を照合する', (t) => {
  const later = 'baae0001';
  const command = { name: 'send-letter', defined_in_uc: '郵便/手紙/送る',
    used_by_ucs: ['郵便/手紙/再送する(テストで起動: 再試行を確認)'], exit_codes: [{ code: 0 }] };
  const media = { schema: { type: 'object', properties: { id: { type: 'integer' } } } };
  const operation = { operationId: 'sendLetter', responses: { 200: { description: '送信済み',
    content: { 'application/json': media } } } };
  const http = (item) => ({ openapi: '3.1.0', paths: { '/letters': { post: item } } });
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [
      { uc_id: same, business: '郵便', buc: '手紙', uc: '送る' },
      { uc_id: later, business: '郵便', buc: '手紙', uc: '再送する' },
    ] });
    put(`docs/impl/latest/${same}/status.yaml`, { state: 'completed' });
    put(`${old}/api/cli-command.yaml`, { commands: [command] });
    put(`${old}/api/openapi.yml`, http(operation));
  });
  copyContracts();
  write(uc, { use_cases: [
    { uc_id: same, slug: 'send-letter', status: 'done', business: '郵便', buc: '手紙', uc: '送る' },
    { uc_id: later, slug: 'resend-letter', status: 'todo', business: '郵便', buc: '手紙', uc: '再送する' },
  ] });
  write('contracts/contracts.json', { contracts: [
    { type: 'cli-command', source: 'cli/commands.yaml' }, { type: 'openapi', source: 'openapi/openapi.yaml' },
  ] });
  write('contracts/cli/commands.yaml', { commands: [{ ...command, tier: 'service', 'x-test-command': ['send-letter'] }] });
  const withExamples = { ...operation, 'x-test-requests': { 200: { body: {} } } };
  const response = withExamples.responses[200];
  response.content['application/json'] = { ...media, example: { id: 1 } };
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-letter', commands: ['send-letter'], operations: ['sendLetter'] }] });
  const elements = [
    { type: 'cli-command', id: 'send-letter', uc_ids: [same, later], status: 'moved', canonical_id: 'send-letter' },
    { type: 'openapi', id: 'sendLetter', uc_ids: [same], status: 'moved', canonical_id: 'sendLetter' },
  ];
  const ledger = `${plan}/transfers.json`;
  const db_items = [{ file: `${plan}/${old}/api/openapi.yml`, pointer: '/openapi',
    to: 'contracts/openapi/openapi.yaml', destination: '/openapi' }];
  write('contracts/openapi/openapi.yaml', http(withExamples));
  write(ledger, { elements: [{ ...elements[0], uc_ids: [same] }, elements[1]], db_items });
  check('contracts', /旧版の機能対応がありません/);
  write(ledger, { elements, db_items });
  check('contracts', /未着手の機能との予定の対応/);
  write(`${plan}/uc-index.yaml`, { mappings: [{ uc_id: later, contract: 'cli-command', element: 'send-letter' }] });
  const result = check('contracts', undefined, true);
  assert.equal(result.counts.moved, 2);
  assert.deepEqual(result.unchecked_details.contract_uses, {
    count: 1, items: [{ type: 'openapi', id: 'sendLetter', uc_id: same }],
  });
  write('contracts/uc-index.yaml', { ucs: [
    { slug: 'send-letter', commands: ['send-letter'], operations: ['sendLetter'] },
    { slug: 'resend-letter', commands: ['send-letter'] },
  ] });
  check('contracts', /移管一覧にない正本の機能対応/);
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-letter', commands: ['send-letter'], operations: ['sendLetter'] }] });
  response.content['application/json'] = { ...media, schema: { ...media.schema,
    properties: { ...media.schema.properties, example: { type: 'integer' } } } };
  write('contracts/openapi/openapi.yaml', http(withExamples));
  check('contracts', /要素が一致しません/);
  response.content['application/json'] = media;
  write('contracts/openapi/openapi.yaml', http(withExamples));
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-letter', operations: ['sendLetter'] }] });
  check('contracts', /完了済み機能との対応/);
});

test('分割された非同期契約の参照をたどり、正本では機能とメッセージの対応を確かめる', (t) => {
  const endpoint = `${old}/api/asyncapi`;
  const second = 'bbbe0000';
  const notice = { payload: { type: 'string' } };
  const channel = { address: 'inbox', messages: { Notice: { $ref: '../asyncapi.yaml#/components/messages/Notice' } } };
  const operation = { action: 'send', channel: { $ref: '../asyncapi.yaml#/channels/inbox' },
    messages: [{ $ref: '../asyncapi.yaml#/channels/inbox/messages/Notice' }] };
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [{ uc_id: same }, { uc_id: second }] });
    put(`docs/impl/latest/${same}/status.yaml`, { state: 'completed' });
    put(`docs/impl/latest/${second}/status.yaml`, { state: 'completed' });
    put(`${endpoint}/asyncapi.yaml`, {
      operations: { sendNotice: { $ref: 'operations/send.yaml' },
        sendSecond: { action: 'send', channel: { $ref: '#/channels/second' },
          messages: [{ $ref: '#/channels/second/messages/Second' }] } },
      channels: { inbox: { $ref: 'channels/inbox.yaml' },
        second: { address: 'second', messages: { Second: { $ref: '#/components/messages/Second' } } } },
      components: { messages: { Notice: notice, Second: notice } },
    });
    put(`${endpoint}/operations/send.yaml`, operation);
    put(`${endpoint}/channels/inbox.yaml`, channel);
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, slug: 'send-notice', status: 'done' },
    { uc_id: second, slug: 'send-second', status: 'done' }] });
  write('contracts/contracts.json', { contracts: [{ type: 'asyncapi', source: 'asyncapi/asyncapi.yaml' }] });
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'send-notice', messages: ['Notice'] },
    { slug: 'send-second', messages: ['Second'] }] });
  const canonical = { operations: { sendNotice: { action: 'send', channel: { $ref: '#/channels/inbox' },
    messages: [{ $ref: '#/channels/inbox/messages/Notice' }] },
  sendSecond: { action: 'send', channel: { $ref: '#/channels/second' },
    messages: [{ $ref: '#/channels/second/messages/Second' }] } },
  channels: { inbox: { address: 'inbox', messages: { Notice: { $ref: '#/components/messages/Notice' } } },
    second: { address: 'second', messages: { Second: { $ref: '#/components/messages/Second' } } } },
  components: { messages: { Notice: notice, Second: notice } } };
  const target = 'contracts/asyncapi/asyncapi.yaml';
  write(target, canonical);
  write(`${plan}/transfers.json`, { elements: [['sendNotice', same], ['Notice', same],
    ['sendSecond', second], ['Second', second]].map(([id, uc_id]) => ({
    type: 'asyncapi', id, uc_ids: [uc_id], status: 'moved', canonical_id: id,
  })), db_items: ['inbox', 'second'].map((id) => ({ file: `${plan}/${endpoint}/asyncapi.yaml`,
    pointer: `/channels/${id}`, to: target, destination: `/channels/${id}` })) });
  assert.equal(check('contracts').moved, 4);
  canonical.operations.sendNotice.messages[0].$ref = '#/channels/second/messages/Second';
  write(target, canonical);
  check('contracts', /要素が一致しません/);
  canonical.operations.sendNotice.messages[0].$ref = '#/channels/inbox/messages/Missing';
  write(target, canonical);
  check('contracts', /参照が切れています/);
});

test('画面の成果が新旧ともに無い場合だけ、対象なしとして通る', (t) => {
  const screens = 'docs/design/screens.yaml';
  const oldList = 'docs/design/latest/design-event.yaml';
  const oldStory = 'docs/design/latest/storybook-app/src/Example.stories.js';
  const newStory = 'docs/design/storybook-app/src/Example.stories.js';
  const noScreens = repo(t, () => {});
  const empty = noScreens.check('screens', null, true);
  assert.deepEqual(empty.counts, { screens: 0, files: 0, applicable: false });
  assert.deepEqual(empty.unchecked, []);
  noScreens.write(screens, { screens: [] });
  noScreens.check('screens', /旧版の画面一覧と Storybook が必要/);
  const onlyNewStory = repo(t, () => {});
  onlyNewStory.write(newStory, 'export default {};\n');
  onlyNewStory.check('screens', /旧版の画面一覧と Storybook が必要/);
  repo(t, (put) => put(oldList, { screens: [] })).check('screens', /旧版の画面一覧と Storybook が必要/);
  repo(t, (put) => put(oldStory, 'export default {};\n')).check('screens', /旧版の画面一覧と Storybook が必要/);
  const old = repo(t, (put) => {
    put(oldList, { screens: [] });
    put(oldStory, 'export default {};\n');
  });
  old.check('screens', /通常ファイルがありません/);
});

test('Storybook のバイト列と元の画面名・経路・機能の対応を確かめる', (t) => {
  const list = 'docs/design/screens.yaml';
  const app = 'storybook-app/src/Plain.stories.tsx';
  const other = 'storybook-app/src/Other.stories.jsx';
  const story = 'const meta = { parameters: {title: "別の値"}, title: "Pages/閲覧画面" };\nexport default meta;\nexport const Default = {};\n';
  const otherStory = 'export default { title: "Pages/別画面" };\nexport const Default = {};\n';
  const screen = { name: '閲覧画面', route: '/read', uc: '読む', story: 'Pages/閲覧画面' };
  const { write, check } = repo(t, (put) => {
    put('docs/design/latest/design-event.yaml', { screens: [screen] });
    put(`docs/design/latest/${app}`, story);
    put(`docs/design/latest/${other}`, otherStory);
  });
  write(uc, { use_cases: [{ slug: 'read', uc: '読む' }] });
  const entry = { original_name: screen.name, original_route: screen.route, uc_slugs: ['read'], story: 'Plain.stories.tsx' };
  write(list, { screens: [entry] });
  write(`docs/design/${app}`, story);
  write(`docs/design/${other}`, otherStory);
  assert.deepEqual(check('screens'), { screens: 1, files: 2 });
  write(list, { screens: [{ ...entry, story: 'Other.stories.jsx' }] });
  check('screens', /表示名が一致しません/);
  write(uc, { use_cases: [{ slug: `uc-${same}`, uc: '読む' }] });
  check('screens', /仮の slug/);
  write(uc, { use_cases: [{ slug: 'read', uc: '読む' }] });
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
    put('docs/arch/latest/利用規約.yaml', 'version: 1\n');
    put('docs/infra/keep.md', '保持する\n');
  });
  write('AGENTS.md', '独自の決まり。docs/infra/keep.md と d2-decide を使う。\n');
  assert.equal(check('instructions').files, 1);
  write('AGENTS.md', 'distillery:dist-architecture で開始する。\n');
  check('instructions', /旧版のスキル名/);
  write('AGENTS.md', '[設計](docs/arch/latest/arch-design.yaml)\n');
  check('instructions', /削除予定/);
  for (const ref of ['@docs/arch/latest/arch-design.yaml', '**docs/arch/latest/arch-design.yaml**',
    '**@docs/arch/latest/arch-design.yaml**', '__docs/arch/latest/arch-design.yaml__',
    '参照：@docs/arch/latest/arch-design.yaml', '参照：@docs/arch/latest/arch-design.yaml:12',
    '@docs/arch/latest/arch-design.yamlを参照', '参照先はdocs/arch/latest/arch-design.yamlです。',
    '参照:docs/arch/latest/arch-design.yaml', '次は@docs/arch/latest/利用規約.yamlを参照',
    '~~docs/arch/latest/利用規約.yaml~~', './docs/arch/latest/**']) {
    write('AGENTS.md', `${ref}\n`);
    check('instructions', /削除予定/);
  }
  for (const ref of ['.distillery/config.yaml', '@.distillery/runs/foo/adopted/index.yaml',
    'other/docs/arch/latest/arch-design.yaml', 'docs/arch/latest/arch-design.yaml.bak',
    'docs/arch/latest/利用規約.yaml別版.json', 'https://example.org/docs/arch/latest/arch-design.yaml']) {
    write('AGENTS.md', `${ref}\n`);
    assert.equal(check('instructions').files, 1);
  }
  write('AGENTS.md', '設計は docs/arch/latest/ を読む。\n');
  check('instructions', /削除予定/);
  write('docs/arch/latest/new-grade.yaml', 'version: 2\n');
  assert.equal(check('instructions').files, 1, '新しいファイルが残るフォルダへの参照は通す');
});

test('詳細仕様の課題は通常の戻し先、本文、元の根拠を持つ', (t) => {
  const { write, check } = repo(t, () => {});
  const file = 'docs/feedback/01-notice.md';
  const ledger = 'docs/requirements/adoption-issues.json';
  const draft = { file, target_step: 'requirements', evidence: 'spec.md#表示条件',
    title: '表示条件', body: '根拠を転記する。', from_uc: 'read' };
  const registered = '---\nkind: requirement\ntarget_step: requirements\ntitle: 表示条件\nstatus: open\nevidence: spec.md#表示条件\nfrom_uc: read\n---\n根拠を転記する。\n';
  write(uc, { use_cases: [{ slug: 'read' }, { slug: 'write' }] });
  write(ledger, [draft]);
  write(file, registered);
  assert.equal(check('issues').issues, 1);
  write(file, registered.replace('from_uc: read', 'from_uc: nonexistent'));
  check('issues', /未知の機能/);
  for (const [before, after] of [['from_uc: read', 'from_uc: write'], ['title: 表示条件', 'title: 別件'],
    ['根拠を転記する。', '別の本文。'], ['spec.md#表示条件', 'other.md#表示条件']]) {
    write(file, registered.replace(before, after));
    check('issues', /下書きと一致しません/);
  }
  write(file, registered);
  write(uc, { use_cases: [{ slug: `uc-${same}` }] });
  check('issues', /仮の slug/);
  write(uc, { use_cases: [{ slug: 'read' }] });
  write(ledger, [{ file, target_step: 'requirements' }]);
  check('issues', /根拠/);
  write(file, '---\nkind: requirement\ntarget_step: invalid\ntitle: 表示条件\nstatus: open\n---\n本文\n');
  check('issues', /戻し先/);
});

test('詳細仕様と全体横断文書の下書きを登録し、衝突時は表の登録先も直す', (t) => {
  const original = `${old}/運用.md`;
  const { dir, write, check, cli } = repo(t, put => put(original, '# 運用\n'));
  const requested = 'docs/feedback/運用.md';
  const requirements = 'docs/requirements/adoption-issues.json';
  const cross = `${plan}/cross-cutting.json`;
  const draft = { target_step: 'requirements', title: '運用', body: '一日に一度確認する。', from_uc: 'read' };
  write(uc, { use_cases: [{ slug: 'read' }] });
  write(requested, '既にある別の課題\n');
  write(requirements, [{ ...draft, file: requested, evidence: 'spec.md#運用' },
    { ...draft, file: 'docs/feedback/invalid.md', evidence: 'spec.md#運用', from_uc: 'missing' }]);
  const register = (kind, status = 0) => {
    const result = cli('copyIssues.js', ['--drafts', kind]);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.match(register('requirements', 1).errors[0], /未知の機能/);
  assert.equal(fs.existsSync(path.join(dir, 'docs/feedback/運用-2.md')), false);
  write(requirements, [{ ...draft, file: requested, evidence: 'spec.md#運用' }]);
  assert.deepEqual(register('requirements').registered, ['docs/feedback/運用-2.md']);
  assert.equal(check('issues').issues, 1);
  write(cross, [{ path: original, action: 'issue', to: 'docs/feedback/新規.md', draft }]);
  check('cross-cutting', /通常ファイルがありません: docs\/feedback\/新規\.md/);
  assert.deepEqual(register('cross-cutting').registered, ['docs/feedback/新規.md']);
  assert.equal(check('cross-cutting').files, 1);
  write(cross, [{ path: original, action: 'issue', to: requested, draft }]);
  assert.deepEqual(register('cross-cutting').registered, ['docs/feedback/運用-3.md']);
  assert.equal(check('cross-cutting').files, 1);
  assert.deepEqual(register('cross-cutting').files, []);
  assert.deepEqual(register('requirements').files, []);
  assert.equal(fs.readFileSync(path.join(dir, requested), 'utf8'), '既にある別の課題\n');
  write(cross, [{ path: original, action: 'issue', to: 'docs/feedback/README.md', draft }]);
  assert.match(register('cross-cutting', 1).errors[0], /置き場が不正/);
});

test('コピーされた契約入口を要素として読めなければ停止する', (t) => {
  const { check, copyContracts } = repo(t, (put) => {
    put(`${old}/api/openapi.yml`, { openapi: '3.1.0', info: { title: '受付' } });
  });
  copyContracts();
  check('contracts', /paths を読めません/);
});

test('派遣前からの差分、許可範囲、Git の index と検査済み成果を照合する', (t) => {
  const { dir, write, cli, git } = repo(t, put => {
    put('.gitignore', '.distillery/logs/\n');
    put('docs/requirements/既存.md', '開始時\n');
    put('outside.md', '保護する\n');
  });
  const file = 'docs/requirements/既存.md';
  const newFile = 'docs/requirements/新規.md';
  const outside = 'outside.md';
  const report = '.distillery/logs/adoption/report.json';
  const dispatch = '.distillery/logs/adoption/dispatch.json';
  const accepted = '.distillery/logs/adoption/accepted.json';
  function state(mode, receipt, args = [], status = 0) {
    const result = cli('dispatchState.js', [mode, '--receipt', receipt, ...args]);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  }
  write(file, '派遣前の差分\n');
  const flags = ['--kind', 'dispatch', '--glob', 'docs/requirements/*.md', '--path', report];
  state('capture', dispatch, flags);
  assert.deepEqual(state('compare', dispatch).changed, []);
  write(file, '派遣で追記\n');
  write(newFile, '派遣で作成\n');
  write(report, '{}');
  const received = state('compare', dispatch);
  assert.deepEqual(received.changed, [report, file, newFile].sort());
  assert.deepEqual(received.new_files, [report, newFile]);
  assert.deepEqual(received.untracked, [newFile]);
  assert.match(state('capture', dispatch, flags, 1).errors[0], /別のファイル/);
  write(outside, '範囲外の変更\n');
  assert.match(state('compare', dispatch, [], 1).errors.join(' '), /書き込み範囲外.*outside\.md/);
  git('restore', '--', outside);
  git('add', '--', file);
  assert.match(state('compare', dispatch, [], 1).errors.join(' '), /index が変わりました/);
  git('restore', '--staged', '--', file);
  const link = path.join(dir, 'docs/requirements/link.md');
  fs.symlinkSync(path.join(dir, outside), link);
  assert.match(state('compare', dispatch, [], 1).errors.join(' '), /通常ファイル以外/);
  fs.unlinkSync(link);
  fs.symlinkSync(path.join(dir, outside), link);
  for (const invalid of ['no-such-output.md', 'docs/requirements', 'docs/requirements/link.md']) {
    assert.match(state('capture', accepted, ['--kind', 'accepted', '--path', invalid], 1).errors[0], /実在する通常ファイル/);
    assert.equal(fs.existsSync(path.join(dir, accepted)), false);
  }
  fs.unlinkSync(link);
  assert.match(state('capture', accepted, ['--kind', 'accepted'], 1).errors[0], /--path/);
  assert.match(state('capture', accepted, ['--kind', 'accepted', '--empty', '--path', newFile], 1).errors[0], /--empty/);
  assert.match(state('capture', accepted, ['--kind', 'dispatch', '--empty'], 1).errors[0], /--empty/);
  const { base } = JSON.parse(fs.readFileSync(path.join(dir, dispatch)));
  write(accepted, { kind: 'accepted', base, files: { 'no-such-output.md': null } });
  assert.match(state('compare', accepted, [], 1).errors[0], /通常ファイル.*控え直してください/);
  write(accepted, { kind: 'accepted', base, files: {} });
  assert.match(state('compare', accepted, [], 1).errors[0], /成果のパスが無い/);
  fs.unlinkSync(path.join(dir, accepted));
  assert.deepEqual(state('capture', accepted, ['--kind', 'accepted', '--empty']).paths, []);
  assert.deepEqual(state('compare', accepted).changed, []);
  fs.unlinkSync(path.join(dir, accepted));
  state('capture', accepted, ['--kind', 'accepted', '--path', newFile]);
  git('add', '--', file, newFile);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '検査済み');
  assert.deepEqual(state('compare', accepted).changed, []);
  write(newFile, '検査後の差分\n');
  const retried = '.distillery/logs/adoption/dispatch-retry.json';
  state('capture', retried, flags);
  git('restore', '--', newFile);
  assert.deepEqual(state('compare', retried).new_files, [newFile]);
  fs.chmodSync(path.join(dir, newFile), 0o755);
  assert.deepEqual(state('compare', accepted, [], 1).changed, [newFile]);
  fs.unlinkSync(path.join(dir, newFile));
  assert.deepEqual(state('compare', accepted, [], 1).changed, [newFile]);
  assert.match(state('capture', 'docs/requirements/untracked.json', ['--kind', 'accepted'], 1).errors[0], /置き場|--receipt/);
});

test('差し戻しからの受け取りは最初の派遣前を基準に範囲外の変更と復元を判定する', (t) => {
  const { dir, write, cli } = repo(t, put => put('.gitignore', '.distillery/logs/\n'));
  const first = '.distillery/logs/adoption/first.json';
  const retaken = '.distillery/logs/adoption/retaken.json';
  const run = (command, receipt, ...args) => {
    const result = cli('dispatchState.js', [command, '--receipt', receipt, ...args]);
    return { status: result.status, ...JSON.parse(result.stdout) };
  };
  const capture = receipt => run('capture', receipt, '--kind', 'dispatch', '--path', 'allowed.md');
  const compare = receipt => run('compare', receipt);
  assert.equal(capture(first).status, 0);
  write('outside.md', '担当の範囲外\n');
  assert.deepEqual(compare(first).errors, ['派遣の書き込み範囲外です: outside.md']);
  assert.equal(capture(first).status, 1);
  // 控えを取り直したときに結果が逆になることを、別名の控えで確かめる。
  assert.equal(capture(retaken).status, 0);
  assert.deepEqual(compare(retaken).errors, []);
  fs.unlinkSync(path.join(dir, 'outside.md'));
  assert.deepEqual(compare(retaken).errors, ['派遣の書き込み範囲外です: outside.md']);
  write('allowed.md', '担当の成果\n');
  assert.deepEqual(compare(first).errors, []);
  assert.deepEqual(compare(first).changed, ['allowed.md']);
});

test('既存の保護された移行ファイルに表名がある場合だけ移管根拠にできる', (t) => {
  const table = { name: 'receipts', columns: [] };
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/impl-config.yaml', { datastore_owner: 'data', tiers: [{ id: 'data', dir: 'storage' }] });
    put('storage/migrations/init.txt', 'receipts_backup\n');
    put('storage/migrations/add.txt', 'receipts\n');
    put('README.md', 'receipts\n');
    put(`${old}/datastore/rdb-schema.yaml`, { tables: [table] });
  });
  copyContracts();
  write(uc, { use_cases: [] });
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema', source: 'db/rdb-schema.yaml' }] });
  write('contracts/db/rdb-schema.yaml', { tables: [table] });
  const ledger = `${plan}/transfers.json`;
  const transfer = (migration) => write(ledger, { elements: [
    { type: 'rdb-schema', id: 'receipts', status: 'moved', canonical_id: 'receipts', uc_ids: [], migration },
  ], db_items: [] });
  transfer('README.md');
  check('contracts', /既存の移行ファイルがありません/);
  transfer('storage/migrations/init.txt');
  check('contracts', /表の名前がありません/);
  transfer('storage/migrations/add.txt');
  assert.equal(check('contracts').moved, 1);
  write('storage/migrations/add.txt', 'receipts\n後から変更\n');
  check('contracts', /既存の移行ファイルが変更されています/);
});

test('文書だけの DB 表は乗り換えで移さず、利用機能の名前を予定の対応と照合する', (t) => {
  const table = { name: 'cards', columns: [] };
  const second = 'bbbe0000';
  const { write, check, copyContracts } = repo(t, (put) => {
    put(`${old}/datastore/rdb-schema.yml`, { tables: [
      { ...table, used_by: [{ uc: 'カードを見る' }] },
    ] });
  });
  copyContracts();
  write(uc, { use_cases: [
    { uc_id: same, uc: 'カードを見る', slug: 'view-card' },
    { uc_id: second, uc: 'ノートを書く', slug: 'write-note' },
  ] });
  const file = `${plan}/${old}/datastore/rdb-schema.yml`;
  const db_items = [{ file, pointer: '/tables/0/used_by' }];
  const writeTransfer = (uc_id, moved = false) => {
    write(`${plan}/uc-index.yaml`, { mappings: [{ uc_id, contract: 'rdb-schema', element: 'cards' }] });
    write(`${plan}/transfers.json`, { elements: [{ type: 'rdb-schema', id: 'cards', uc_ids: [uc_id],
      ...(moved ? { status: 'moved', canonical_id: 'cards' } : { status: 'planned' }) }], db_items });
  };
  writeTransfer(second);
  check('contracts', /旧版の機能対応がありません/);
  writeTransfer(same);
  const result = check('contracts', undefined, true);
  assert.equal(result.counts.pending, 1);
  assert.equal(result.unchecked_details.contract_uses.count, 0);
  writeTransfer(same, true);
  check('contracts', /文書だけ/);
  writeTransfer(same);
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema', source: 'db/rdb-schema.yaml' }] });
  write('contracts/db/rdb-schema.yaml', { tables: [table] });
  check('contracts', /文書だけ/);
});

test('一意に決まる DB の利用機能は照合し、重複する名前だけを確認ページに出す', (t) => {
  const second = 'bbbe0000';
  const third = 'ccce0000';
  const path = `${old}/datastore/rdb-schema.yaml`;
  const uses = [{ uc: 'カードを見る', operations: ['SELECT'] }, { uc: '編集する', operations: ['UPDATE'] }];
  const indexUses = ['履歴を見る'];
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [] });
    put(path, { tables: [{ name: 'cards', columns: [], used_by: uses, indexes: [{ name: 'history', used_by: indexUses }] }] });
  });
  copyContracts();
  const to = 'contracts/notes/db-uses.json';
  write(to, uses);
  write('contracts/notes/index-uses.json', indexUses);
  const fourth = 'ddde0000';
  write(uc, { use_cases: [{ uc_id: same, uc: 'カードを見る' }, { uc_id: second, uc: '編集する' },
    { uc_id: third, uc: '編集する' }, { uc_id: fourth, uc: '履歴を見る' }] });
  const db_items = [{ file: `${plan}/${path}`, pointer: '/tables/0/used_by', to, destination: '' },
    { file: `${plan}/${path}`, pointer: '/tables/0/indexes/0/used_by', to: 'contracts/notes/index-uses.json', destination: '' }];
  const writeTransfer = (uc_ids) => {
    write(`${plan}/transfers.json`, { elements: [{ type: 'rdb-schema', id: 'cards', status: 'planned', uc_ids }], db_items });
    write(`${plan}/uc-index.yaml`, { mappings: uc_ids.map((uc_id) => ({ uc_id, contract: 'rdb-schema', element: 'cards' })) });
  };
  writeTransfer([same, second]);
  check('contracts', /旧版の機能対応がありません.*ddde0000/);
  writeTransfer([same, second, fourth]);
  const { unchecked_details } = check('contracts', undefined, true);
  assert.deepEqual(unchecked_details.contract_source_names,
    { count: 1, items: [{ type: 'rdb-schema', id: 'cards', name: '編集する' }] });
  assert.equal(unchecked_details.contract_uses.count, 0);
  write(to, uses.slice(0, 1));
  check('contracts', /値が元と一致しません/);
});

test('分割 HTTP の共通型は、同じ定義の型を別々の名前で保持し、未使用の型も照合する', (t) => {
  const entry = `${old}/api/openapi/openapi.yaml`;
  const schema = { type: 'string' };
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [] });
    put(entry, { paths: {}, components: { schemas: { First: { $ref: 'types/first.yml' }, Second: { $ref: 'types/second.json' } } } });
    put(`${old}/api/openapi/types/first.yml`, schema);
    put(`${old}/api/openapi/types/second.json`, schema);
  });
  copyContracts();
  const to = 'contracts/openapi/openapi.yaml';
  write(`${plan}/transfers.json`, { elements: [],
    db_items: [{ file: `${plan}/${entry}`, pointer: '/components', to, destination: '/components' }] });
  write(to, { components: { schemas: { First: schema } } });
  check('contracts', /値が元と一致しません/);
  write(to, { components: { schemas: { First: schema, Second: schema } } });
  assert.equal(check('contracts').db_items, 1);
});

test('分割コマンドだけが指す規約にもコピーが要る', (t) => {
  const entry = `${old}/api/cli-command.yml`;
  const part = `${old}/api/commands/run.yaml`;
  const rule = `${old}/usage.md`;
  const notes = 'contracts/notes/usage.md';
  const { write, check, copyContracts } = repo(t, (put) => {
    put(entry, { command_files: ['commands/run.yaml'] });
    put(part, { commands: [{ name: 'run', description: '[規約](../../usage.md)' }] });
    put(rule, '# 規約\n');
  });
  copyContracts();
  const cross = `${plan}/cross-cutting.json`;
  const planned = [entry, part].map((path) => ({ path, action: 'planned' }));
  write(cross, [...planned, { path: rule, action: 'remove', reason: '不要' }]);
  check('cross-cutting', /規約はコピー/);
  write(cross, [...planned, { path: rule, action: 'copy', to: notes }]);
  write(notes, '# 規約\n');
  assert.equal(check('cross-cutting').copies, 1);
});

test('入口から未参照の分割契約を起点に、構造の参照先と規約を引き継ぐ', (t) => {
  const entry = `${old}/api/openapi/openapi.yaml`;
  const part = `${old}/api/openapi/components/unused.yaml`;
  const policy = `${old}/shared/policy.yaml`;
  const rule = `${old}/usage.md`;
  const notes = 'contracts/notes/usage.md';
  const { write, check, copyContracts, cli, dir } = repo(t, (put) => {
    const api = { openapi: '3.1.0', paths: {} };
    put(entry, api);
    put(`${old}/api/contracts.json`, { openapi: 'openapi/openapi.yaml', use_cases: [] });
    put(`${old}/api/generated/openapi.bundle.yaml`, api);
    put(part, { $ref: '../../../shared/policy.yaml', description: '[規約](../../../usage.md)' });
    put(policy, { type: 'string' });
    put(rule, '# 規約\n');
  });
  copyContracts();
  assert.ok(fs.existsSync(path.join(dir, plan, policy)));
  const cross = `${plan}/cross-cutting.json`;
  const planned = [entry, part, `${old}/api/contracts.json`, `${old}/api/generated/openapi.bundle.yaml`]
    .map((path) => ({ path, action: 'planned' }));
  const copy = { path: rule, action: 'copy', to: notes };
  const remove = (path) => ({ path, action: 'remove', reason: '不要' });
  write(notes, '# 規約\n');
  const policyRow = { path: policy, action: 'planned' };
  write(cross, [...planned, policyRow, remove(rule)]);
  check('cross-cutting', /規約はコピー.*usage\.md/);
  write(cross, [...planned, remove(policy), copy]);
  check('cross-cutting', /予定の契約に残して.*policy\.yaml/);
  write(cross, [...planned, policyRow, copy]);
  assert.equal(check('cross-cutting').copies, 1);
  assert.equal(cli('verifyCopies.js', ['--phase', 'final', '--only', 'contracts']).status, 0);
  fs.unlinkSync(path.join(dir, plan, policy));
  const result = cli('verifyCopies.js', ['--phase', 'final', '--only', 'contracts']);
  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).errors.join('\n'), /policy\.yaml|ファイル集合/);
});

test('未知の共通の欄も行き先と値を照合する', (t) => {
  const entry = `${old}/api/cli-command.yml`;
  const part = `${old}/api/commands/run.yaml`;
  const rule = `${old}/usage.md`;
  const conventions = { exits: [{ code: 0, class: '成功' }], guide: '規約は \`../usage.md\`' };
  const target = 'contracts/cli/commands.yaml';
  const alternate = 'contracts/cli/rules.json';
  const notes = 'contracts/notes/usage.md';
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [] });
    put(entry, { command_files: ['commands/run.yaml'], conventions });
    put(part, { commands: [], extra_rules: '規約は \`../../usage.md\`' });
    put(rule, '# 規約\n');
  });
  copyContracts();
  const cross = `${plan}/cross-cutting.json`;
  write(cross, [{ path: rule, action: 'copy', to: notes }]);
  write(notes, '# 規約\n');
  const ledger = `${plan}/transfers.json`;
  write(ledger, { elements: [], db_items: [] });
  check('contracts', /行がありません/);
  const db_items = [[entry, 'conventions'], [part, 'extra_rules']].map(([file, key]) =>
    ({ file: `${plan}/${file}`, pointer: `/${key}`, to: target, destination: `/${key}` }));
  const rewritten = { ...conventions, guide: '規約は \`../notes/usage.md\`' };
  const current = { commands: [], conventions: rewritten, extra_rules: '規約は \`../notes/usage.md\`' };
  write('contracts/contracts.json', { contracts: [{ type: 'cli-command', source: 'cli/commands.yaml' }] });
  write(ledger, { elements: [], db_items: [{ ...db_items[0], destination: '/shared_conventions' }, db_items[1]] });
  write(target, { ...current, shared_conventions: { ...rewritten, exits: [{ code: 0, class: '失敗' }] } });
  check('contracts', /値が元と一致しません/);
  write(target, { ...current, shared_conventions: rewritten });
  assert.equal(check('contracts').db_items, 2);
  write(ledger, { elements: [], db_items });
  write(target, current);
  assert.equal(check('contracts').db_items, 2);
  write(alternate, { conventions: rewritten });
  write(ledger, { elements: [], db_items: [{ ...db_items[0], to: alternate }, db_items[1]] });
  check('contracts', /入口からたどれません/);
  write(target, { ...current, shared: { $ref: 'rules.json' } });
  assert.equal(check('contracts').db_items, 2);
  write(target, { ...current, shared: { $ref: 'rules.json' }, conventions: { ...rewritten, exits: [{ code: 0, class: '失敗' }] } });
  check('contracts', /正本の同じ欄の値が元と一致しません/);
});

test('移した分割要素の規約への参照を、参照を書いた元と正本のファイルから解く', (t) => {
  const entry = `${old}/api/cli-command.yaml`;
  const part = `${old}/api/commands/check.yaml`;
  const api = `${old}/api/openapi.yml`;
  const operation = `${old}/api/operations/check.yml`;
  const rule = `${old}/guide.md`;
  const notes = 'contracts/notes/guide.md';
  const currentCli = 'contracts/cli/commands.yaml';
  const currentPart = 'contracts/cli/parts/check.yaml';
  const currentApi = 'contracts/openapi/openapi.yaml';
  const currentOperation = 'contracts/openapi/operations/check.yaml';
  const cli = (ref) => ({ commands: [{ name: 'check', description: `[規約](${ref})` }] });
  const http = (ref) => ({ operationId: 'check', description: `[規約](${ref})` });
  const { write, check, copyContracts } = repo(t, (put) => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [{ uc_id: same }] });
    put(`docs/impl/latest/${same}/status.yaml`, { state: 'completed' });
    put(entry, { command_files: ['commands/check.yaml'] });
    put(part, cli('../../guide.md'));
    put(api, { paths: { '/check': { get: { $ref: 'operations/check.yml' } } } });
    put(operation, http('../../guide.md'));
    put(rule, '# 規約\n');
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, slug: 'check', status: 'done' }] });
  write('contracts/contracts.json', { contracts: [
    { type: 'cli-command', source: 'cli/commands.yaml' }, { type: 'openapi', source: 'openapi/openapi.yaml' },
  ] });
  write(currentCli, { command_files: ['parts/check.yaml'] });
  write(currentApi, { paths: { '/check': { get: { $ref: 'operations/check.yaml' } } } });
  write('contracts/uc-index.yaml', { ucs: [{ slug: 'check', commands: ['check'], operations: ['check'] }] });
  write(`${plan}/transfers.json`, { elements: ['cli-command', 'openapi'].map((type) =>
    ({ type, id: 'check', uc_ids: [same], status: 'moved', canonical_id: 'check' })), db_items: [] });
  write(`${plan}/cross-cutting.json`, [entry, part, api, operation].map((path) => ({ path, action: 'planned' }))
    .concat({ path: rule, action: 'copy', to: notes }));
  write(notes, '# 規約\n');
  write(currentPart, cli('../../notes/guide.md'));
  write(currentOperation, http('../../notes/guide.md'));
  assert.equal(check('contracts').moved, 2);
  assert.equal(check('cross-cutting').copies, 1);
  write(currentPart, cli('../notes/guide.md'));
  check('contracts', /要素が一致しません.*cli-command/);
  write(currentPart, cli('guide.md'));
  check('contracts', /要素が一致しません.*cli-command/);
  write(currentPart, cli('../../notes/guide.md'));
  write(currentOperation, http('../notes/guide.md'));
  check('contracts', /要素が一致しません.*openapi/);
  write(currentOperation, http('../../notes/guide.md'));
  write(currentCli, { commands: [] });
  check('contracts', /移管先がありません.*cli-command/);
});

test('文書だけでは全項目を予定に置き、基盤の契約担当が行き先を照合する', (t) => {
  const oldDb = `${old}/datastore/rdb-schema.yaml`;
  const oldCli = `${old}/api/cli-command.yaml`;
  const roles = ['reader'];
  const conventions = { exits: [{ code: 0, class: '成功' }] };
  const { write, check, copyContracts, cli, git } = repo(t, (put) => {
    put(oldDb, { tables: [], roles });
    put(oldCli, { commands: [], conventions });
  });
  copyContracts();
  const ledger = `${plan}/transfers.json`;
  const db_items = [{ file: `${plan}/${oldDb}`, pointer: '/roles' }, { file: `${plan}/${oldCli}`, pointer: '/conventions' }];
  const transfer = (items) => write(ledger, { elements: [], db_items: items });
  transfer(db_items.slice(0, 1));
  check('contracts', /契約の項目の行き先 に行がありません.*conventions/);
  transfer([...db_items, { ...db_items[0], pointer: '/unknown' }]);
  check('contracts', /元にない行.*unknown/);
  for (const attempt of [{ to: 'contracts/db/rdb-schema.yaml' }, { destination: '' }]) {
    transfer([{ ...db_items[0], ...attempt }, db_items[1]]);
    check('contracts', /元のファイルと項目だけ/);
  }
  transfer(db_items);
  assert.deepEqual(check('contracts'), { moved: 0, pending: 0, db_items: 2, unmapped_db_items: 0 });
  git('add', 'contracts');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '予定の契約を取り込む');
  git('tag', '-d', 'before');
  const basis = () => cli('checkHandoff.js', ['contract-items'], ['--base', 'HEAD']);
  const verify = (error) => {
    const result = basis();
    assert.equal(result.status, error ? 1 : 0, result.stdout);
    const out = JSON.parse(result.stdout);
    if (error) assert.match(out.errors.join('\n'), error);
    return out;
  };
  verify(/契約の項目の行き先がありません/);
  const db = 'contracts/db/metadata.yaml';
  const command = 'contracts/cli/commands.yaml';
  write('contracts/contracts.json', { contracts: [{ type: 'cli-command', source: 'cli/commands.yaml' }] });
  transfer([{ ...db_items[0], to: db, destination: '/roles' }, { ...db_items[1], to: command, destination: '/conventions' }]);
  write(db, { roles: ['writer'] });
  write(command, { commands: [], conventions });
  verify(/値が元と一致しません/);
  write(db, { roles });
  assert.deepEqual(verify().counts, { db_items: 2, unmapped_db_items: 0 });
  write(db_items[0].file, { tables: [], roles: ['writer'] });
  verify(/予定の契約が比較元と一致しません/);
});

test('DB の入口の版は正本の形式の値にし、元の値は行き先の欄で照合する', (t) => {
  const oldDb = `${old}/datastore/rdb-schema.yaml`;
  const legacy = 'distillery.rdb-split/v0';
  const { write, copyContracts, cli, git } = repo(t, (put) => {
    put(oldDb, { schema_version: legacy, tables: [], roles: ['reader'] });
  });
  copyContracts();
  const ledger = `${plan}/transfers.json`;
  const file = `${plan}/${oldDb}`;
  write(ledger, { elements: [], db_items: [{ file, pointer: '/schema_version' }, { file, pointer: '/roles' }] });
  git('add', 'contracts');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '予定の契約を取り込む');
  git('tag', '-d', 'before');
  const verify = (error) => {
    const result = cli('checkHandoff.js', ['contract-items'], ['--base', 'HEAD']);
    const out = JSON.parse(result.stdout);
    assert.equal(result.status, error ? 1 : 0, result.stdout);
    if (error) assert.match(out.errors.join('\n'), error);
  };
  const db = 'contracts/db/rdb-schema.yaml';
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema', source: 'db/rdb-schema.yaml' }] });
  const items = (destination, to = db) => write(ledger, { elements: [], db_items: [
    { file, pointer: '/schema_version', to, destination }, { file, pointer: '/roles', to: db, destination: '/roles' }] });
  const entry = { schema_version: 'distillery2.rdb-split/v1', domains: [], roles: ['reader'] };
  items('/metadata/legacy/schema_version');
  write(db, { ...entry, metadata: { legacy: { schema_version: legacy } } });
  verify();
  write(db, { ...entry, metadata: { legacy: { schema_version: 'other' } } });
  verify(/行き先の値が元と一致しません/);
  write(db, entry);
  const adr = 'docs/adr/0001-db.md';
  write(adr, `---\nid: "0001"\n---\n## 旧版\n- 元の項目: \`${file}#/schema_version\`\n`);
  items('旧版', adr);
  verify(/正本の入口からたどれる別の欄/);
  items('/schema_version');
  verify(/正本の入口からたどれる別の欄/);
  items('copy', 'contracts/policy.md');
  verify(/正本の入口からたどれる別の欄/);
  const part = 'contracts/db/part.json';
  write(part, { tables: [], schema_version: legacy });
  items('/schema_version', part);
  verify(/正本の入口からたどれません/);
  write(db, { ...entry, domains: [{ id: 'part', file: 'part.json' }] });
  verify();
  items('/metadata/legacy/schema_version');
  write(db, { ...entry, roles: ['writer'], metadata: { legacy: { schema_version: legacy } } });
  verify(/値が元と一致しません/);
});

test('移す表が無い準備済み構成は、DB の正本を置かずに旧版の入口の版を照合できる', (t) => {
  const datastore = `${old}/datastore`;
  const table = { name: 'cards', columns: [{ name: 'id', type: 'integer', nullable: false }] };
  const version = 'distillery.rdb-split/v0';
  const { write, copyContracts, check, cli, git } = repo(t, put => {
    put('docs/impl/latest/uc-map.yaml', { use_cases: [] });
    put(`${datastore}/rdb-schema.yaml`, { schema_version: version, domains: [{ id: 'cards', file: 'cards.yaml' }] });
    put(`${datastore}/cards.yaml`, { tables: [table], notes: 'カードの保管' });
  });
  copyContracts();
  write(uc, { use_cases: [{ uc_id: same, uc: 'カードを見る', slug: 'view-card' }] });
  write(`${plan}/uc-index.yaml`, { mappings: [{ uc_id: same, contract: 'rdb-schema', element: 'cards' }] });
  const elements = [{ type: 'rdb-schema', id: 'cards', uc_ids: [same], status: 'planned' }];
  const file = `${plan}/${datastore}/rdb-schema.yaml`;
  const metadata = 'contracts/db/legacy.json';
  const format = { file, pointer: '/schema_version', to: metadata, destination: '/legacy_version' };
  const notes = { file: `${plan}/${datastore}/cards.yaml`, pointer: '/notes', to: metadata, destination: '/notes' };
  const transfers = row => write(`${plan}/transfers.json`, { elements, db_items: [row, notes] });
  const legacyMetadata = { legacy_version: version, notes: 'カードの保管' };
  transfers(format);
  write(metadata, legacyMetadata);
  assert.deepEqual(check('contracts'), { moved: 0, pending: 1, db_items: 2, unmapped_db_items: 0 });
  write(metadata, { ...legacyMetadata, legacy_version: '別の版' });
  check('contracts', /行き先の値が元と一致しません/);
  write(metadata, legacyMetadata);
  const adr = 'docs/adr/0001-db.md';
  write(adr, `---\nid: "0001"\n---\n## 旧版\n- 元の項目: \`${file}#/schema_version\`\n`);
  transfers({ ...format, to: adr, destination: '旧版' });
  check('contracts', /入口の形式欄.*YAML・JSON/);
  transfers({ ...format, to: 'contracts/policy.md', destination: 'copy' });
  check('contracts', /入口の形式欄.*YAML・JSON/);
  transfers({ ...format, destination: '' });
  check('contracts', /入口の形式欄.*YAML・JSON/);

  // 文書だけの場合の比較元から、最初の表を正本へ移す。
  write(`${plan}/transfers.json`, { elements, db_items: [
    { file, pointer: format.pointer }, { file: notes.file, pointer: notes.pointer },
  ] });
  git('add', 'contracts/planned');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '予定の契約を取り込む');
  const db = 'contracts/db/rdb-schema.yaml';
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema', source: 'db/rdb-schema.yaml' }] });
  const canonical = { schema_version: 'distillery2.rdb-split/v1', domains: [{ id: 'cards', file: 'cards.yaml' }] };
  write(db, canonical);
  write('contracts/db/cards.yaml', { tables: [table] });
  transfers(format);
  const verify = () => cli('checkHandoff.js', ['contract-items'], ['--base', 'HEAD']);
  const disconnected = verify();
  assert.equal(disconnected.status, 1, disconnected.stdout);
  assert.match(JSON.parse(disconnected.stdout).errors[0], /入口からたどれません/);
  write(db, { ...canonical, legacy: { $ref: 'legacy.json' } });
  const connected = verify();
  assert.equal(connected.status, 0, connected.stdout);
  assert.deepEqual(JSON.parse(connected.stdout).counts, { db_items: 2, unmapped_db_items: 0 });
});

test('DB の分割ファイル直下の版は入口の形式欄として扱わない', (t) => {
  const dir = `${old}/datastore`;
  const { write, copyContracts, cli, git } = repo(t, (put) => {
    put(`${dir}/rdb-schema.yaml`, { domains: [{ id: 'items', file: 'items.yaml' }] });
    put(`${dir}/items.yaml`, { tables: [], schema_version: '備品の版' });
  });
  copyContracts();
  const ledger = `${plan}/transfers.json`;
  const file = `${plan}/${dir}/items.yaml`;
  const item = { file, pointer: '/schema_version' };
  write(ledger, { elements: [], db_items: [item] });
  git('add', 'contracts');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', '予定の契約を取り込む');
  const db = 'contracts/db/rdb-schema.yaml';
  const part = 'contracts/db/items.yaml';
  write('contracts/contracts.json', { contracts: [{ type: 'rdb-schema', source: 'db/rdb-schema.yaml' }] });
  write(db, { schema_version: 'distillery2.rdb-split/v1', domains: [{ id: 'items', file: 'items.yaml' }] });
  write(part, { tables: [], schema_version: '変更した版', legacy_item_version: '備品の版' });
  write(ledger, { elements: [], db_items: [{ ...item, to: part, destination: '/legacy_item_version' }] });
  const verify = () => cli('checkHandoff.js', ['contract-items'], ['--base', 'HEAD']);
  const wrong = verify();
  assert.equal(wrong.status, 1, wrong.stdout);
  assert.match(JSON.parse(wrong.stdout).errors[0], /正本の同じ欄の値が元と一致しません/);
  write(part, { tables: [], schema_version: '備品の版' });
  write(ledger, { elements: [], db_items: [{ ...item, to: part, destination: '/schema_version' }] });
  const right = verify();
  assert.equal(right.status, 0, right.stdout);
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
