'use strict';
// 0.5.0: 契約の種類の表 (lib/contractKinds.js) と、コマンドの契約 (cli-command)、bash の組の契約からのコード
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { SCRIPTS, FIXTURES, freshContracts } = require('./support');

const SKILLS = path.resolve(SCRIPTS, '../..');
const K = require(path.join(SCRIPTS, 'lib/contractKinds.js'));
const cli = require(path.join(SCRIPTS, 'lib/kinds/cliCommand.js'));
const rdb = require(path.join(SCRIPTS, 'lib/kinds/rdbSchema.js'));
const compileContracts = require(path.join(SCRIPTS, 'compileContracts.js'));
const compileRdbSchema = require(path.join(SCRIPTS, 'compileRdbSchema.js'));
const validateUcIndex = require(path.join(SCRIPTS, 'validateUcIndex.js'));
const { parseYaml } = require(path.join(SKILLS, 'd2-common/scripts/lib/yaml'));

function w(root, rel, text, mode) {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  if (mode) fs.chmodSync(f, mode);
}
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const PROJECT_CONFIG = `schema_version: "2.0"
docs_root: docs
tiers:
  - id: facade
    dir: facade
    kind: cli
    lang: bash
  - id: ops
    dir: tools/ops
    kind: cli
    lang: bash
datastore_owner: ops
contracts:
  - id: cli
    type: cli-command
    source: cli/cli-commands.yaml
    provider: facade
    consumers: []
  - id: management-db
    type: rdb-schema
    source: db/rdb-schema.yaml
    provider: ops
    consumers:
      - facade
`;
const CATALOG = {
  schema_version: 'distillery2.contracts/v1',
  contracts: [
    { id: 'cli', type: 'cli-command', source: 'cli/cli-commands.yaml', provider: 'facade', consumers: [] },
    { id: 'management-db', type: 'rdb-schema', source: 'db/rdb-schema.yaml', provider: 'ops', consumers: ['facade'], const_prefix: 'RG' },
  ],
};
const GREET_COMMAND = `  - name: greet.sh
    tier: facade
    synopsis: "greet.sh [--loud] <name>"
    exit_codes:
      - code: 0
        meaning: 成功
      - code: 2
        meaning: 引数の誤り
      - code: 6
        meaning: 内部の失敗
        x-test-required: false
    x-test-command: ["bash", "{root}/facade/bin/greet.sh"]
    x-test-examples:
      ok:
        args: ["world"]
        expect:
          exit_code: 0
          stdout: "hello world\\n"
          stderr: ""
      loud_from_file:
        args: ["--loud", "--from", "{workdir}/name.txt"]
        env:
          GREETING: hi
        files:
          name.txt: "taro\\n"
        expect:
          exit_code: 0
          stdout:
            contains_lines: ["HI TARO"]
      from_stdin:
        args: ["-"]
        stdin: "hanako\\n"
        expect:
          exit_code: 0
          stdout:
            matches: "^hello hanako$"
      no_args:
        expect:
          exit_code: 2
          stderr:
            contains_lines: ["error: missing argument name"]
`;
const CLI_ENTRY = `schema_version: distillery2.cli-command/v1
version: "1.0"
system_name: 試しのコマンド
conventions:
  option_style: "--kebab-case"
command_files:
  - commands/ops.yaml
commands:
${GREET_COMMAND}`;
const CLI_OPS = `commands:
  - name: "$BLUE_RUNNER / $GREEN_RUNNER"
    id: slot-runner
    tier: ops
    consumers:
      - facade
    invoked_by: facade が起動する
    exit_codes:
      - code: "exitcode.txt の値"
      - code: 2
`;
const GREET_SH = `#!/usr/bin/env bash
set -euo pipefail
loud=0
name=""
while [ $# -gt 0 ]; do
  case "$1" in
    --loud) loud=1 ;;
    --from) shift; name="$(cat "$1")" ;;
    -) name="$(cat)" ;;
    *) name="$1" ;;
  esac
  shift
done
if [ -z "$name" ]; then
  echo "error: missing argument name" >&2
  exit 2
fi
msg="\${GREETING:-hello} $name"
if [ "$loud" = 1 ]; then msg="$(printf '%s' "$msg" | tr '[:lower:]' '[:upper:]')"; fi
echo "$msg"
`;
const UC_INDEX = `schema_version: distillery2.uc-index/v1
ucs:
  - slug: greet-user
    commands:
      - greet.sh
    tables:
      - parallel_runs
`;

/** bash のコマンドライン型の小さなプロジェクト (ティアは facade と tools/ops。コマンドの契約と DB の契約を持つ) */
function project({ cliEntry = CLI_ENTRY, ucIndex = UC_INDEX } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-kinds-')));
  w(root, '.distillery/config.yaml', PROJECT_CONFIG);
  w(root, 'contracts/contracts.json', `${JSON.stringify(CATALOG, null, 2)}\n`);
  w(root, 'contracts/cli/cli-commands.yaml', cliEntry);
  w(root, 'contracts/cli/commands/ops.yaml', CLI_OPS);
  w(root, 'contracts/db/rdb-schema.yaml', "schema_version: distillery2.rdb-split/v1\nversion: '1.0'\ndatastore: rdb\ndomains:\n  - id: runs\n    file: domains/runs.yaml\n");
  w(root, 'contracts/db/domains/runs.yaml', `subdomain_id: runs
tables:
  - name: parallel_runs
    description: 並行稼働実行
    columns:
      - name: run_id
        type: string
        nullable: false
        description: run の識別子
      - name: status
        type: string
        nullable: false
        description: 状態
        enum:
          - STARTED
          - in-progress
      - name: completed_at
        type: datetime
        nullable: true
        description: 終わった日時
    primary_key:
      - run_id
`);
  w(root, 'contracts/uc-index.yaml', ucIndex);
  w(root, 'facade/bin/greet.sh', GREET_SH, 0o755);
  return { root, contractsDir: path.join(root, 'contracts'), configPath: path.join(root, '.distillery/config.yaml') };
}
function compiled(opts) {
  const p = project(opts);
  compileContracts.run(p.contractsDir);
  compileRdbSchema.run(p.contractsDir);
  return p;
}
const errorsOf = (p) => validateUcIndex.validate(p.contractsDir).errors;
/** greet.sh の契約の一部を書き換えたプロジェクトで、対応表の検査の誤りを返す */
function errorsWith(from, to) {
  assert.ok(CLI_ENTRY.includes(from), `置き換える文字列が無い: ${from}`);
  return errorsOf(compiled({ cliEntry: CLI_ENTRY.replace(from, to) })).join('\n');
}

test('契約の種類の表: 4 つの種類を持ち、対応表のキーと、スクリプトが使う項目がそろっている', () => {
  assert.deepEqual(K.TYPES, ['openapi', 'asyncapi', 'rdb-schema', 'cli-command']);
  assert.deepEqual(K.UC_INDEX_KEYS, ['operations', 'messages', 'tables', 'commands']);
  for (const kind of K.KINDS) {
    for (const key of ['type', 'ucIndexKey', 'elementLabel', 'source', 'bundleFile', 'missingBundle']) assert.equal(typeof kind[key], 'string', `${kind.type}.${key}`);
    for (const key of ['readBundle', 'elementIds', 'missingElement', 'tiers']) assert.equal(typeof kind[key], 'function', `${kind.type}.${key}`);
    assert.equal(typeof kind.slice.file, 'string', `${kind.type}.slice.file`);
    assert.ok(['compileContracts', 'compileRdbSchema'].includes(kind.compiledBy), `${kind.type}.compiledBy`);
    assert.equal(typeof (kind.compiledBy === 'compileContracts' ? kind.load : kind.compile), 'function', `${kind.type} のまとめ`);
    // 契約テスト・移行ファイル・契約からのコードの作り方は持たない (担当が書く)
    for (const key of ['generatedBy', 'generate', 'tests', 'codegen', 'outputs', 'migration']) assert.equal(kind[key], undefined, `${kind.type}.${key}`);
  }
  assert.equal(K.kindOf('cli-command').ucIndexKey, 'commands');
  assert.equal(K.kindOf('kvs-schema'), null);
  assert.deepEqual(K.sliceFiles(), ['contract-slice.json', 'rdb-slice.yaml']);
});

test('スクリプトは種類の名前を直書きしない (表を回す)', () => {
  for (const script of ['compileContracts.js', 'validateUcIndex.js']) {
    const code = fs.readFileSync(path.join(SCRIPTS, script), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /'(openapi|asyncapi|rdb-schema|cli-command)'(?!\))/, `${script} に種類の名前の直書きがある`);
    assert.doesNotMatch(code, /uc\.(operations|messages|tables|commands)\b/, `${script} に対応表のキーの直書きがある`);
  }
});

test('既存の 3 種類 (openapi / asyncapi / rdb-schema) のまとめと切り出しは、表に載せ替える前と 1 バイトも変わらない', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'outputs.golden.json'), 'utf8'));
  const { contractsDir } = freshContracts();
  compileContracts.run(contractsDir);
  compileRdbSchema.run(contractsDir);
  const actual = {};
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, `${prefix}${e.name}/`);
      else actual[`${prefix}${e.name}`] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(path.join(contractsDir, 'generated'), 'contracts/generated/');
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(golden).sort(), '生成物の一覧');
  for (const rel of Object.keys(golden)) assert.equal(actual[rel], golden[rel], `${rel} の中身が変わった`);
  // コマンドの契約が無いプロジェクトの切り出しに、新しい種類のキーを足さない
  const slice = JSON.parse(read(contractsDir, 'generated/slices/loan-register/contract-slice.json'));
  assert.deepEqual(Object.keys(slice).sort(), ['asyncapi', 'fixtures', 'openapi', 'schema_version', 'uc']);
});

test('cli-command: 入口と分割ファイルを 1 つにまとめ、知らないキー (規約・説明) をそのまま残す', () => {
  const { contractsDir } = compiled();
  const bundle = parseYaml(read(contractsDir, 'generated/cli-command.bundle.yaml'));
  assert.deepEqual(bundle.commands.map(cli.idOf), ['greet.sh', 'slot-runner']);
  assert.equal(bundle.system_name, '試しのコマンド');
  assert.deepEqual(bundle.conventions, { option_style: '--kebab-case' });
  assert.equal(bundle.command_files, undefined, '分割の一覧はまとめに残さない');
  const runner = bundle.commands[1];
  assert.equal(runner.name, '$BLUE_RUNNER / $GREEN_RUNNER');
  assert.equal(runner.invoked_by, 'facade が起動する');
  assert.deepEqual(runner.exit_codes, [{ code: 'exitcode.txt の値' }, { code: 2 }], '終了コードは整数か説明の文字列');
  // 鮮度の検査: 正本を変えると古いと分かる
  assert.equal(compileContracts.run(contractsDir, true).status, 'current');
  fs.appendFileSync(path.join(contractsDir, 'cli/commands/ops.yaml'), '      - code: 3\n');
  assert.throws(() => compileContracts.run(contractsDir, true), /Stale generated contracts: generated\/cli-command\.bundle\.yaml/);
});

test('cli-command: 必須はコマンドの名前・提供するティア・終了コードだけ。名前がファイル名にならなければ id を求める', () => {
  const ok = { name: 'a.sh', tier: 'facade', exit_codes: [{ code: 0 }], anything: { free: true } };
  assert.doesNotThrow(() => cli.validateCommands([ok]));
  assert.throws(() => cli.validateCommands([{ ...ok, name: '' }]), /name \(コマンドの名前\) が要る/);
  assert.throws(() => cli.validateCommands([{ ...ok, tier: undefined }]), /a\.sh: tier \(提供するティア\) が要る/);
  assert.throws(() => cli.validateCommands([{ ...ok, exit_codes: [] }]), /a\.sh: exit_codes \(終了コード\) が要る/);
  assert.throws(() => cli.validateCommands([{ ...ok, exit_codes: [{ code: 256 }] }]), /0〜255 の整数か、説明の文字列/);
  assert.throws(() => cli.validateCommands([{ ...ok, exit_codes: [{ code: 2 }, { code: 2 }] }]), /終了コード 2 が重なる/);
  assert.throws(() => cli.validateCommands([{ ...ok, name: '$RUNNER / x' }]), /名前をファイル名にできない。id/);
  assert.doesNotThrow(() => cli.validateCommands([{ ...ok, name: '$RUNNER / x', id: 'runner' }]));
  assert.throws(() => cli.validateCommands([ok, { ...ok }]), /コマンドの ID が重なる: a\.sh/);
  assert.throws(() => cli.validateCommands([{ ...ok, 'x-test-command': [] }]), /x-test-command は文字列か、文字列の配列/);
});

test('cli-command: 入口の版・分割ファイルの置き場とキーを確かめる', () => {
  const bad = (entry, extra = {}) => {
    const p = project({ cliEntry: entry });
    for (const [rel, text] of Object.entries(extra)) w(p.root, rel, text);
    return () => compileContracts.run(p.contractsDir);
  };
  assert.throws(bad(CLI_ENTRY.replace('distillery2.cli-command/v1', 'v0')), /need schema_version: distillery2\.cli-command\/v1/);
  assert.throws(bad(CLI_ENTRY.replace('commands/ops.yaml', '../outside.yaml')), /入口のフォルダの中の相対パス: \.\.\/outside\.yaml/);
  assert.throws(bad(CLI_ENTRY, { 'contracts/cli/commands/ops.yaml': `conventions: {}\n${CLI_OPS}` }), /commands\/ops\.yaml: 分割ファイルに書けるのは commands だけ/);
  assert.throws(bad(CLI_ENTRY.replace('  - commands/ops.yaml', '  - commands/none.yaml')), /missing or symlink/);
});

test('cli-command: 機能ごとの切り出しは、機能が使うコマンドと入口の規約を入れる。使わない機能は null', () => {
  const { contractsDir } = compiled({ ucIndex: `${UC_INDEX}  - slug: only-table\n    tables:\n      - parallel_runs\n` });
  const slice = JSON.parse(read(contractsDir, 'generated/slices/greet-user/contract-slice.json'));
  assert.deepEqual(slice['cli-command'].commands.map((c) => c.name), ['greet.sh']);
  assert.equal(slice['cli-command'].conventions.option_style, '--kebab-case');
  assert.equal(slice.openapi, null);
  assert.equal(slice.asyncapi, null);
  assert.equal(JSON.parse(read(contractsDir, 'generated/slices/only-table/contract-slice.json'))['cli-command'], null);
  // 対応表が無いコマンドを指したら、まとめの時点で止める (operation と同じ)
  const p = project({ ucIndex: UC_INDEX.replace('greet.sh', 'nope.sh') });
  assert.throws(() => compileContracts.run(p.contractsDir), /Unknown cli-command command: nope\.sh/);
});

test('cli-command: 対応表の commands を検査する (まとめが無い・無いコマンド・起動するコマンドと例の必須)', () => {
  const fresh = project();
  assert.match(errorsOf(fresh).join('\n'), /greet-user: cli-command\.bundle\.yaml が無い。compileContracts を先に実行/);
  assert.deepEqual(errorsOf(compiled()), [], '例のそろった契約は通る');
  const p = compiled({ ucIndex: UC_INDEX.replace('      - greet.sh\n', '      - greet.sh\n      - slot-runner\n') });
  const errors = errorsOf(p).join('\n');
  assert.match(errors, /greet-user: command slot-runner に x-test-command \(契約テストが起動するコマンド\) がない/);
  assert.match(errors, /greet-user: command slot-runner に例 \(x-test-examples\) がない — examples 必須/);
  w(p.root, 'contracts/uc-index.yaml', UC_INDEX.replace('greet.sh', 'nope.sh'));
  assert.match(errorsOf(p).join('\n'), /greet-user: command nope\.sh は cli-command\.bundle に存在しない/);
});

test('cli-command: 宣言した整数の終了コードごとに例を求める (x-test-required: false を除く)。例の終了コードは宣言に無ければ誤り', () => {
  // 終了コード 2 の例を消す
  const noCode2 = errorsWith(/      no_args:[\s\S]*$/.exec(CLI_ENTRY)[0], '');
  assert.match(noCode2, /command greet\.sh の終了コード 2 に例がない \(x-test-examples\) — examples 必須/);
  assert.doesNotMatch(noCode2, /終了コード 6 に例がない/, '契約テストで起こせないと書いた終了コードは求めない');
  assert.match(errorsWith('          exit_code: 2\n', '          exit_code: 3\n'), /command greet\.sh の例 "no_args" の終了コード 3 が exit_codes に無い/);
  // exit_codes に説明の文字列の code があれば、どの整数でも通す
  const open = errorsWith('      - code: 2\n        meaning: 引数の誤り\n', '      - code: "入力の誤りの種類ごとの値"\n');
  assert.doesNotMatch(open, /exit_codes に無い/);
});

test('cli-command: 例の形の誤り (知らない項目・型) と、同じ入力で期待する結果が違う例を止める', () => {
  assert.match(errorsWith('        args: ["world"]\n', '        arg: ["world"]\n'), /x-test-examples の ok\.arg: 知らない項目/);
  assert.match(errorsWith('          stderr: ""\n', '          stderr: 1\n'), /ok\.expect\.stderr: 文字列 \(完全一致\) か、equals \/ contains_lines \/ matches を持つ mapping/);
  assert.match(errorsWith('            matches: "^hello hanako$"\n', '            matches: "("\n'), /from_stdin\.expect\.stdout\.matches: 正規表現として読めない/);
  assert.match(errorsWith('            contains_lines: ["HI TARO"]\n', '            contain_lines: ["HI TARO"]\n'), /loud_from_file\.expect\.stdout\.contain_lines: 知らない項目/);
  assert.match(errorsWith('          name.txt: "taro\\n"\n', '          ../name.txt: "taro\\n"\n'), /loud_from_file\.files\.\.\.\/name\.txt: 一時フォルダの中の相対パス/);
  assert.match(errorsWith('          exit_code: 2\n', '          exit_code: "2"\n'), /no_args\.expect\.exit_code: 0〜255 の整数が要る/);
  // no_args と同じ入力 (引数なし) で、期待する結果だけが違う例
  const same = errorsWith('      no_args:\n', '      no_args_again:\n        expect:\n          exit_code: 0\n      no_args:\n');
  assert.match(same, /command greet\.sh の例 "no_args" と "no_args_again" は同じ入力 .* なのに期待する結果が違うので区別できない/);
});

test('cli-command: --keep-from はコマンドの定義の変更と消えたコマンドを見つけ、対応表で省いたキーを変更に数えない', () => {
  const p = compiled();
  const g = (...args) => execFileSync('git', args, { cwd: p.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  g('add', '-A');
  g('commit', '-q', '-m', 'base');
  assert.deepEqual(validateUcIndex.keepFrom(p.contractsDir, 'HEAD'), [], '対応表が operations / messages を省いていても変更に数えない');
  w(p.root, 'contracts/cli/cli-commands.yaml', CLI_ENTRY.replace('greet.sh [--loud] <name>', 'greet.sh <name>'));
  compileContracts.run(p.contractsDir);
  const changed = validateUcIndex.keepFrom(p.contractsDir, 'HEAD').join('\n');
  assert.match(changed, /greet-user: command greet\.sh の定義が HEAD から変わった/);
  assert.match(changed, /greet-user: contract-slice\.json \(参照先まで展開した UC の契約\) が HEAD から変わった/);
  w(p.root, 'contracts/generated/cli-command.bundle.yaml', 'schema_version: distillery2.cli-command/v1\ncommands: []\n');
  assert.match(validateUcIndex.keepFrom(p.contractsDir, 'HEAD').join('\n'), /greet-user: command greet\.sh が消えた/);
  w(p.root, 'contracts/uc-index.yaml', UC_INDEX.replace('      - greet.sh\n', '      - greet.sh\n      - slot-runner\n'));
  assert.match(validateUcIndex.keepFrom(p.contractsDir, 'HEAD').join('\n'), /greet-user: uc-index のエントリが HEAD から変わった/);
});

test('cli-command: 関与ティアは、機能が使うコマンドの tier と consumers から引く (runState.js uc-tiers)', () => {
  const rs = require(path.join(SKILLS, 'd2-common/scripts/lib/runState'));
  const USE_CASES = 'schema_version: distillery2.use-cases/v1\nuse_cases:\n  - uc_id: UC-001\n    slug: greet-user\n    status: planned\n  - uc_id: UC-002\n    slug: run-slot\n    status: planned\n  - uc_id: UC-003\n    slug: store-run\n    status: planned\n';
  const p = compiled({ ucIndex: `${UC_INDEX.replace('    tables:\n      - parallel_runs\n', '')}  - slug: run-slot\n    commands:\n      - slot-runner\n  - slug: store-run\n    commands:\n      - greet.sh\n    tables:\n      - parallel_runs\n` });
  w(p.root, 'docs/requirements/use-cases.yaml', USE_CASES);
  // カタログの provider (facade) ではなく、コマンドごとの tier を使う
  assert.deepEqual(rs.ucTiers(p.root, 'greet-user').tiers, ['facade']);
  // tier: ops と consumers: [facade]。並びは実行設定のティアの順
  assert.deepEqual(rs.ucTiers(p.root, 'run-slot').tiers, ['facade', 'ops']);
  // コマンド (facade) と表 (DB の契約の provider: ops と consumers: facade) の両方
  const both = rs.ucTiers(p.root, 'store-run');
  assert.deepEqual(both.tiers, ['facade', 'ops']);
  assert.deepEqual(both.contracts, ['cli', 'management-db']);
  assert.deepEqual(parseYaml(read(p.root, 'docs/requirements/use-cases.yaml')).use_cases.map((u) => u.tiers), [['facade'], ['facade', 'ops'], ['facade', 'ops']]);
  // まとめが無ければ、コマンドのティアを引けないので止める
  fs.rmSync(path.join(p.contractsDir, 'generated/cli-command.bundle.yaml'));
  assert.throws(() => rs.ucTiers(p.root, 'greet-user', { dryRun: true }), /cli-command\.bundle\.yaml が無い。compileContracts を先に実行/);
});

test('作り直せる生成物の表に入る契約の生成物は、まとめと切り出しだけ。契約テスト・移行ファイル・契約からのコードは担当が書くファイルで、生成物に数えない', () => {
  const { GENERATORS, generatorsFor, isOutput } = require(path.join(SKILLS, 'd2-common/scripts/lib/generators'));
  const table = generatorsFor([{ id: 'facade', dir: 'facade' }, { id: 'ops', dir: 'tools/ops' }]);
  for (const rel of ['contracts/generated/openapi.bundle.yaml', 'contracts/generated/cli-command.bundle.yaml', 'contracts/generated/slices/greet-user/contract-slice.json']) {
    assert.ok(isOutput(rel, GENERATORS), rel);
    assert.ok(isOutput(rel, table), rel);
  }
  // 0.4.0 までは生成物として作り直していたもの (写し直しが main の側で置き換え、一括チェックが鮮度を比べていた)
  for (const rel of ['apps/backend-api/test/contract/createLoan.test.ts', 'apps/backend-api/migrations/0001_schema.sql', 'apps/backend-api/migrations/0002_more.sql',
    'packages/contracts/api/stubs/createLoan.201.json', 'packages/contracts/api/client.ts', 'packages/contracts/api/server.ts', 'packages/contracts/api/types.ts',
    'packages/contracts/events/validators.ts', 'packages/contracts/db/tables.ts', 'packages/contracts/api/test-headers.json',
    'packages/contracts/management-db/management-db.sh', 'facade/test/contract/greet.sh.test.mjs', 'tools/ops/migrations/0001_schema.sql',
    'apps/backend-api/src/index.ts', 'contracts/openapi/openapi.yaml', 'contracts/cli/cli-commands.yaml']) {
    assert.ok(!isOutput(rel, GENERATORS), rel);
    assert.ok(!isOutput(rel, table), rel);
  }
  const contracts = GENERATORS.find((e) => e.id === 'contracts');
  assert.deepEqual([...contracts.gen, ...contracts.check].map((c) => path.basename(c[0])), ['compileContracts.js', 'compileRdbSchema.js', 'compileContracts.js', 'compileRdbSchema.js']);
});

test('契約の要素の一覧: 契約のまとめから全要素を、機能と契約の対応表から機能が使う要素を引く (契約テストとの照合の対象)', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-kinds-elements-')));
  const dir = path.join(root, 'contracts');
  assert.deepEqual(K.bundleElements(dir), [], 'まとめが無ければ空');
  assert.equal(K.ucElements(dir, 'record-receipt'), null, '対応表が無ければ null');
  w(root, 'contracts/generated/rdb-schema.bundle.yaml', 'tables:\n  - name: stock_movements\n  - name: stock_items\n');
  w(root, 'contracts/generated/cli-command.bundle.yaml', 'commands:\n  - name: stock-receive\n');
  w(root, 'contracts/uc-index.yaml', 'schema_version: distillery2.uc-index/v1\nucs:\n  - slug: record-receipt\n    tables:\n      - stock_movements\n    commands:\n      - stock-receive\n');
  assert.deepEqual(K.bundleElements(dir).map((e) => `${e.type}:${e.id}`), ['rdb-schema:stock_movements', 'rdb-schema:stock_items', 'cli-command:stock-receive']);
  assert.deepEqual(K.bundleElements(dir, ['rdb-schema']).map((e) => e.id), ['stock_movements', 'stock_items']);
  assert.deepEqual(K.ucElements(dir, 'record-receipt'), [{ type: 'rdb-schema', key: 'tables', id: 'stock_movements' }, { type: 'cli-command', key: 'commands', id: 'stock-receive' }]);
  assert.deepEqual(K.ucElements(dir, 'no-such-uc'), [], '対応表に無い機能は、使う要素が無い');
});

test('変わった生成物の分類: コマンドの契約テストも、使う機能で自分の分と他の機能の分に分ける', () => {
  const { classify } = require(path.join(SCRIPTS, 'classifyContractChanges.js'));
  const ucIndex = { ucs: [{ slug: 'greet-user', commands: ['greet.sh'] }, { slug: 'run-slot', commands: ['slot-runner', 'greet.sh'] }] };
  const config = { tiers: [{ id: 'facade', dir: 'facade', contract_tests: ['test/contract/**'] }, { id: 'ops', dir: 'tools/ops', contract_tests: ['test/contract/**'] }] };
  const r = classify({ slug: 'greet-user', ucIndex, config, files: [
    'facade/test/contract/greet.sh.test.mjs', 'tools/ops/test/contract/slot-runner.test.mjs',
    'contracts/generated/cli-command.bundle.yaml', 'packages/contracts/management-db/management-db.sh', 'contracts/cli/cli-commands.yaml',
  ] });
  assert.deepEqual(r.own, [{ file: 'facade/test/contract/greet.sh.test.mjs', operation: 'greet.sh', also_used_by: ['run-slot'] }]);
  assert.deepEqual(r.other_uc, [{ file: 'tools/ops/test/contract/slot-runner.test.mjs', operation: 'slot-runner', used_by: ['run-slot'] }]);
  assert.deepEqual(r.shared, ['contracts/generated/cli-command.bundle.yaml']);
  assert.equal(r.ignored, 2, '正本の分割ファイルと、契約から作るコード (置き場は決定の記録が決める) は数えない');
});

test('cli-command: コマンドを提供するティアの一覧は、カタログの provider とコマンドごとの tier (まとめが無ければ正本から)', () => {
  const p = project();
  const contract = CATALOG.contracts[0];
  assert.deepEqual(K.providerTiers(contract, { contractsDir: p.contractsDir }), ['facade', 'ops'], 'まとめが無くても正本から引く');
  compileContracts.run(p.contractsDir);
  assert.deepEqual(K.providerTiers(contract, { contractsDir: p.contractsDir }), ['facade', 'ops']);
  // 正本もまとめも読めなければ、カタログの provider だけ (骨格の前)
  assert.deepEqual(K.providerTiers(contract, { contractsDir: path.join(p.root, 'none') }), ['facade']);
  // ほかの種類と、表に無い種類はカタログの provider
  assert.deepEqual(K.providerTiers(CATALOG.contracts[1], { contractsDir: p.contractsDir }), ['ops']);
  assert.deepEqual(K.providerTiers({ id: 'kv', type: 'kvs-schema', provider: 'ops' }, { contractsDir: p.contractsDir }), ['ops']);
});

test('実行設定: コマンドを提供するティアは、どれも provides にコマンドの契約が入り、契約テストのコマンドを持つ。契約テストのゲートも全ティアを必須で組む', () => {
  const { buildConfig } = require(path.join(SKILLS, 'd2-foundation/scripts/genConfig.js'));
  const { planGate } = require(path.join(SKILLS, 'd2-common/scripts/runGates.js'));
  const ids = ['facade', 'rapid-crosscheck', 'final-crosscheck', 'ops'];
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-kinds-cfg-')));
  const command = (tier) => `  - name: ${tier}.sh\n    tier: ${tier}\n    exit_codes:\n      - code: 0\n`;
  w(root, 'contracts/cli/cli-commands.yaml', `schema_version: distillery2.cli-command/v1\ncommands:\n${ids.map(command).join('')}`);
  const contracts = [
    { id: 'cli', type: 'cli-command', source: 'cli/cli-commands.yaml', provider: 'facade', consumers: [] },
    { id: 'management-db', type: 'rdb-schema', source: 'db/rdb-schema.yaml', provider: 'ops', consumers: ['facade'] },
  ];
  const tiers = [...ids.map((id) => ({ id, dir: id, kind: 'cli', lang: 'bash' })), { id: 'docs-site', dir: 'site', kind: 'frontend', lang: 'bash' }];
  const { checksForTiers } = require('../checksFixture');
  const cfg = buildConfig({ tiers, datastore_owner: 'ops' }, contracts, {}, [], checksForTiers(tiers), { steps: 'javascript' }, path.join(root, 'contracts'));
  for (const id of ids) {
    const t = cfg.tiers.find((x) => x.id === id);
    assert.deepEqual(t.provides, id === 'ops' ? ['cli', 'management-db'] : ['cli'], id);
    assert.equal(t.commands.contract, `node --test --test-reporter=tap ${id}/test/contract/*.test.mjs >{report}`, id);
    assert.equal(t.reports.contract, 'tap', id);
  }
  const site = cfg.tiers.find((x) => x.id === 'docs-site');
  assert.deepEqual(site.provides, []);
  assert.equal(site.commands.contract, undefined, 'コマンドを提供しないティアには出さない');
  // カタログの provider は変えない
  assert.equal(cfg.contracts[0].provider, 'facade');
  const plan = planGate('contract', cfg, { cwd: root, slug: 'greet-user', reportsDir: path.join(root, 'reports') });
  const jobs = Object.fromEntries(plan.jobs.map((j) => [j.tier, j]));
  for (const id of ids) {
    assert.equal(jobs[id].required, true, id);
    assert.ok(!jobs[id].skipped, id);
  }
  assert.equal(jobs['docs-site'].skipped, true);
  // 契約の置き場を渡さない呼び出し (0.4.0 までの形) は、カタログの provider だけ
  const legacy = buildConfig({ tiers, datastore_owner: 'ops' }, contracts, {}, [], checksForTiers(tiers), { steps: 'javascript' });
  assert.deepEqual(legacy.tiers.map((t) => Boolean(t.commands.contract)), [true, false, false, true, false]);
});
