'use strict';
// 0.5.0: 契約の種類の表 (lib/contractKinds.js) と、コマンドの契約 (cli-command)、bash の組の契約からのコード
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const { SCRIPTS, FIXTURES, CONFIG, freshContracts, outRoot } = require('./support');

const SKILLS = path.resolve(SCRIPTS, '../..');
const K = require(path.join(SCRIPTS, 'lib/contractKinds.js'));
const cli = require(path.join(SCRIPTS, 'lib/kinds/cliCommand.js'));
const rdb = require(path.join(SCRIPTS, 'lib/kinds/rdbSchema.js'));
const compileContracts = require(path.join(SCRIPTS, 'compileContracts.js'));
const compileRdbSchema = require(path.join(SCRIPTS, 'compileRdbSchema.js'));
const validateUcIndex = require(path.join(SCRIPTS, 'validateUcIndex.js'));
const genContractTests = require(path.join(SCRIPTS, 'genContractTests.js'));
const genRdbDdl = require(path.join(SCRIPTS, 'genRdbDdl.js'));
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
/** node:test の中から node --test を起こすと、子が親のテストの一部として振る舞う。目印の環境変数を外す */
function childEnv() { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; return env; }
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
    assert.ok(['genContractTests', 'genRdbDdl'].includes(kind.generatedBy), `${kind.type}.generatedBy`);
    assert.equal(typeof (kind.compiledBy === 'compileContracts' ? kind.load : kind.compile), 'function', `${kind.type} のまとめ`);
    if (kind.generatedBy === 'genContractTests') assert.equal(typeof kind.generate, 'function', `${kind.type}.generate`);
    for (const impl of Object.values(kind.codegen || {})) {
      assert.ok(Array.isArray(impl.outputs) && impl.outputs.length, `${kind.type}.codegen の outputs`);
      assert.equal(typeof impl.files, 'function');
    }
  }
  assert.equal(K.kindOf('cli-command').ucIndexKey, 'commands');
  assert.equal(K.kindOf('kvs-schema'), null);
  assert.deepEqual(K.sliceFiles(), ['contract-slice.json', 'rdb-slice.yaml']);
});

test('スクリプトは種類の名前を直書きしない (表を回す)', () => {
  for (const script of ['compileContracts.js', 'validateUcIndex.js', 'genContractTests.js']) {
    const code = fs.readFileSync(path.join(SCRIPTS, script), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /'(openapi|asyncapi|rdb-schema|cli-command)'(?!\))/, `${script} に種類の名前の直書きがある`);
    assert.doesNotMatch(code, /uc\.(operations|messages|tables|commands)\b/, `${script} に対応表のキーの直書きがある`);
  }
});

test('既存の 3 種類 (openapi / asyncapi / rdb-schema) の生成物は、表に載せ替える前と 1 バイトも変わらない', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'outputs.golden.json'), 'utf8'));
  const { contractsDir } = freshContracts();
  const out = outRoot();
  compileContracts.run(contractsDir);
  compileRdbSchema.run(contractsDir);
  genContractTests.run(contractsDir, { configPath: CONFIG, outRoot: out });
  genRdbDdl.run(contractsDir, { configPath: CONFIG, outRoot: out });
  const actual = {};
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, `${prefix}${e.name}/`);
      else actual[`${prefix}${e.name}`] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(path.join(contractsDir, 'generated'), 'contracts/generated/');
  walk(out, 'repo/');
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

test('cli-command: 契約テストを node:test の形で作り、実際に回すと通る。コマンドの振る舞いが契約と違えば落ちる', () => {
  const p = compiled();
  const r = genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  // 提供するティアはコマンドごとの tier。ティアのフォルダは実行設定から引く (tools/ops)
  assert.deepEqual(r.files, ['facade/test/contract/greet.sh.test.mjs', 'tools/ops/test/contract/slot-runner.test.mjs']);
  assert.equal(r.unsupported, undefined);
  const text = read(p.root, 'facade/test/contract/greet.sh.test.mjs');
  assert.match(text, /^\/\/ generated by distillery2 — do not edit\n/);
  assert.match(text, /\/\/ distillery2-owner: d2-contract\/genContractTests/);
  assert.match(text, /import \{ test \} from 'node:test';/);
  assert.match(text, /const root = resolve\(dirname\(fileURLToPath\(import\.meta\.url\)\), "\.\.\/\.\.\/\.\."\);/);
  // 例の無いコマンドは todo。フォルダが 2 段のティアでは、リポのルートまで 4 つ上がる必要は無い (todo はルートを使わない)
  assert.match(read(p.root, 'tools/ops/test/contract/slot-runner.test.mjs'), /test\.todo\("slot-runner — x-test-command \(契約テストが起動するコマンド\) を追加する"\);/);
  assert.equal(genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, check: true }).status, 'current');

  const runTests = () => spawnSync(process.execPath, ['--test', '--test-reporter=tap', path.join(p.root, 'facade/test/contract/greet.sh.test.mjs'), path.join(p.root, 'tools/ops/test/contract/slot-runner.test.mjs')], { encoding: 'utf8', env: childEnv() });
  const pass = runTests();
  assert.equal(pass.status, 0, pass.stdout);
  assert.match(pass.stdout, /# pass 4\n/);
  assert.match(pass.stdout, /# fail 0\n/);
  assert.match(pass.stdout, /# todo 1\n/);
  for (const name of ['ok', 'loud_from_file', 'from_stdin', 'no_args']) assert.match(pass.stdout, new RegExp(`\\nok \\d+ - greet\\.sh \\(example: ${name}\\)`));

  // コマンドの出力を変えると、完全一致と正規表現の例が落ちる (環境変数で挨拶を変える例と、終了コード 2 の例は通る)
  w(p.root, 'facade/bin/greet.sh', GREET_SH.replace(':-hello}', ':-bye}'), 0o755);
  const fail = runTests();
  assert.equal(fail.status, 1);
  assert.match(fail.stdout, /\nnot ok \d+ - greet\.sh \(example: ok\)/);
  assert.match(fail.stdout, /\nnot ok \d+ - greet\.sh \(example: from_stdin\)/);
  assert.match(fail.stdout, /\nok \d+ - greet\.sh \(example: loud_from_file\)/);
  assert.match(fail.stdout, /\nok \d+ - greet\.sh \(example: no_args\)/);
  // 終了コードを変えると落ちる
  w(p.root, 'facade/bin/greet.sh', GREET_SH.replace('exit 2', 'exit 3'), 0o755);
  assert.match(runTests().stdout, /\nnot ok \d+ - greet\.sh \(example: no_args\)/);
});

test('cli-command: 2 段のフォルダのティアでも、契約テストはリポのルートからコマンドを解決して通る', () => {
  const entry = CLI_ENTRY.replace('    tier: facade\n', '    tier: ops\n').replace('{root}/facade/bin/greet.sh', 'tools/ops/bin/greet.sh').replace('["bash", ', '[');
  const p = compiled({ cliEntry: entry });
  w(p.root, 'tools/ops/bin/greet.sh', GREET_SH, 0o755);
  genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  const file = path.join(p.root, 'tools/ops/test/contract/greet.sh.test.mjs');
  assert.match(fs.readFileSync(file, 'utf8'), /"\.\.\/\.\.\/\.\.\/\.\."\);/);
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env: childEnv() });
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /# pass 4\n/);
});

test('cli-command: --uc はその機能のコマンドと生成済みのコマンドだけを作る。全生成は、契約から消えたコマンドのテストを消す', () => {
  const p = compiled();
  const uc = genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, uc: 'greet-user' });
  assert.deepEqual(uc.files, ['facade/test/contract/greet.sh.test.mjs'], 'まだ作っていないコマンド (slot-runner) は作らない');
  genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  assert.ok(fs.existsSync(path.join(p.root, 'tools/ops/test/contract/slot-runner.test.mjs')));
  assert.equal(genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, uc: 'greet-user' }).files.length, 2, '生成済みのコマンドは作り直す');
  // 手書きのテストは消さない
  w(p.root, 'tools/ops/test/contract/manual.test.mjs', "import { test } from 'node:test';\ntest.todo('手書き');\n");
  w(p.root, 'contracts/cli/cli-commands.yaml', CLI_ENTRY.replace('command_files:\n  - commands/ops.yaml\n', ''));
  compileContracts.run(p.contractsDir);
  assert.throws(() => genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, check: true }), /tools\/ops\/test\/contract\/slot-runner\.test\.mjs \(obsolete\)/);
  const all = genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  assert.deepEqual(all.removed, ['tools/ops/test/contract/slot-runner.test.mjs']);
  assert.ok(fs.existsSync(path.join(p.root, 'tools/ops/test/contract/manual.test.mjs')));
});

test('cli-command: 例の形が誤っているコマンドからは契約テストを作らない。実行設定に無いティアのコマンドは誤り', () => {
  const bad = compiled({ cliEntry: CLI_ENTRY.replace('        args: ["world"]\n', '        arg: ["world"]\n') });
  assert.throws(() => genContractTests.run(bad.contractsDir, { configPath: bad.configPath, outRoot: bad.root }), /command greet\.sh の x-test-examples の誤り: ok\.arg: 知らない項目/);
  const ghost = compiled({ cliEntry: CLI_ENTRY.replace('    tier: facade\n', '    tier: ghost\n') });
  assert.throws(() => genContractTests.run(ghost.contractsDir, { configPath: ghost.configPath, outRoot: ghost.root }), /tier not found: ghost/);
});

test('rdb-schema: bash の組には定数のファイル・定義の写し・README と、node:test の DB 契約テストを作る。TypeScript の契約テストと row 型は作らない', () => {
  const p = compiled();
  const r = genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  assert.deepEqual(r.files, [
    'tools/ops/migrations/0001_schema.sql',
    'tools/ops/test/contract/db-schema.test.mjs',
    'packages/contracts/management-db/management-db.sh',
    'packages/contracts/management-db/schema.json',
    'packages/contracts/management-db/README.md',
  ]);
  assert.equal(r.unsupported, undefined);
  assert.ok(!fs.existsSync(path.join(p.root, 'tools/ops/test/contract/db-schema.test.ts')));
  assert.ok(!fs.existsSync(path.join(p.root, 'packages/contracts/management-db/tables.ts')));
  assert.match(read(p.root, 'tools/ops/migrations/0001_schema.sql'), /CREATE TABLE IF NOT EXISTS "parallel_runs"/);

  const sh = read(p.root, 'packages/contracts/management-db/management-db.sh');
  assert.equal(sh.split('\n')[0], '#!/usr/bin/env bash');
  assert.match(sh, /^# generated by distillery2 — do not edit$/m);
  assert.match(sh, /^# basis:/m);
  assert.match(sh, /^# contract: management-db \(rdb-schema\) \/ source: contracts\/db\/rdb-schema\.yaml$/m);
  assert.match(sh, /^# provider: ops \/ consumers: facade$/m);
  // 接頭辞はカタログの const_prefix (RG)
  for (const line of [
    '# ---- parallel_runs: 並行稼働実行',
    'readonly RG_TABLE_PARALLEL_RUNS="parallel_runs"',
    'readonly RG_PK_PARALLEL_RUNS="run_id"',
    'readonly RG_COLUMNS_PARALLEL_RUNS="run_id status completed_at"',
    '# run_id: string',
    'readonly RG_COL_PARALLEL_RUNS_RUN_ID="run_id"',
    'readonly RG_ENUM_PARALLEL_RUNS_STATUS="STARTED in-progress"',
    'readonly RG_PARALLEL_RUNS_STATUS_STARTED="STARTED"',
    'readonly RG_PARALLEL_RUNS_STATUS_IN_PROGRESS="in-progress"',
    '# completed_at: datetime nullable',
  ]) assert.ok(sh.split('\n').includes(line), `行が無い: ${line}`);
  assert.doesNotMatch(sh, /[ \t]$/m, '行末に空白を残さない (shfmt)');
  // bash で読めて、定数を引ける
  const out = spawnSync('bash', ['-c', 'source "$1"; printf "%s|%s" "$RG_TABLE_PARALLEL_RUNS" "$RG_PARALLEL_RUNS_STATUS_IN_PROGRESS"', '_', path.join(p.root, 'packages/contracts/management-db/management-db.sh')], { encoding: 'utf8' });
  assert.equal(out.stdout, 'parallel_runs|in-progress', out.stderr);

  const copy = JSON.parse(read(p.root, 'packages/contracts/management-db/schema.json'));
  assert.equal(copy.contract_id, 'management-db');
  assert.equal(copy.type, 'rdb-schema');
  assert.equal(copy.source, 'contracts/db/rdb-schema.yaml');
  assert.deepEqual(copy.scope, ['parallel_runs']);
  assert.deepEqual(copy.tables[0].columns.map((c) => c.name), ['run_id', 'status', 'completed_at']);
  assert.match(read(p.root, 'packages/contracts/management-db/README.md'), /`management-db\.sh`: 表の名前 \(`RG_TABLE_\*`\)/);

  // 鮮度の検査: basis の行だけの違いは古いと数えない。中身が違えば古い
  assert.equal(genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, check: true }).status, 'current');
  w(p.root, 'packages/contracts/management-db/management-db.sh', sh.replace(/^# basis:.*$/m, '# basis: requirements@0000000 adr@0000000'));
  assert.equal(genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, check: true }).status, 'current');
  w(p.root, 'packages/contracts/management-db/management-db.sh', sh.replace('RG_PK_', 'RG_KEY_'));
  assert.throws(() => genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, check: true }), /Stale generated files: packages\/contracts\/management-db\/management-db\.sh/);
});

test('rdb-schema: 使うティアに typescript と bash が混ざれば、両方の契約からのコードを作る', () => {
  const p = compiled();
  w(p.root, '.distillery/config.yaml', PROJECT_CONFIG.replace('  - id: ops\n    dir: tools/ops\n    kind: cli\n    lang: bash\n', '  - id: ops\n    dir: tools/ops\n    kind: backend\n    lang: typescript\n'));
  const r = genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  assert.deepEqual(r.files, [
    'tools/ops/migrations/0001_schema.sql',
    'tools/ops/test/contract/db-schema.test.ts',
    'packages/contracts/management-db/tables.ts',
    'packages/contracts/management-db/management-db.sh',
    'packages/contracts/management-db/schema.json',
    'packages/contracts/management-db/README.md',
  ]);
  assert.equal(r.unsupported, undefined);
});

test('rdb-schema: bash の定数は、接頭辞の既定・値の退避・名前の重なり・空白入りの列挙値を扱う', () => {
  const table = (cols) => [{ name: 'job_runs', description: '実行\n2 行目', columns: cols, primary_key: ['id'] }];
  const header = ['# generated'];
  const base = rdb.bashConsts(table([{ name: 'id', type: 'string', nullable: false }]), { contract: { id: 'job-db' }, header });
  assert.match(base, /^readonly JOB_DB_TABLE_JOB_RUNS="job_runs"$/m, '接頭辞の既定は契約の id を大文字にしたもの');
  assert.match(base, /^# ---- job_runs: 実行$/m, '見出しは説明の 1 行目');
  assert.equal(rdb.constPrefix({ id: 'x', const_prefix: 'rg' }), 'RG');
  assert.throws(() => rdb.constPrefix({ id: 'x', const_prefix: '9' }), /定数の接頭辞にできない/);
  const quoted = rdb.bashConsts(table([{ name: 'id', type: 'string', nullable: false, enum: ['a"b', '$HOME'] }]), { contract: { id: 'd' }, header });
  assert.ok(quoted.includes('readonly D_JOB_RUNS_ID_A_B="a\\"b"'));
  assert.ok(quoted.includes('readonly D_JOB_RUNS_ID_HOME="\\$HOME"'));
  assert.throws(() => rdb.bashConsts(table([{ name: 'id', type: 'string', nullable: false, enum: ['a-b', 'a_b'] }]), { contract: { id: 'd' }, header }), /bash の定数の名前が重なる: D_JOB_RUNS_ID_A_B/);
  const spaced = rdb.bashConsts(table([{ name: 'id', type: 'string', nullable: false, enum: ['not yet', 'done'] }]), { contract: { id: 'd' }, header });
  assert.doesNotMatch(spaced, /D_ENUM_JOB_RUNS_ID=/);
  assert.match(spaced, /^# \(列挙値に空白を含むので、空白区切りの一覧は出さない\)$/m);
  assert.ok(spaced.includes('readonly D_JOB_RUNS_ID_NOT_YET="not yet"'));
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
  // 同梱の生成器の書く先のパターンは、表が持つ断片と同じ (直書きを増やさない)
  const sources = K.outputPatterns(null).map((re) => re.source);
  for (const kind of K.KINDS) for (const impl of Object.values(kind.codegen || {})) for (const frag of impl.outputs) assert.ok(sources.some((s) => s.endsWith(frag)), `${kind.type}: ${frag}`);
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
  const tiers = [{ id: 'facade', dir: 'facade' }, { id: 'ops', dir: 'tools/ops' }];
  const r = classify({ slug: 'greet-user', ucIndex, tiers, files: [
    'facade/test/contract/greet.sh.test.mjs', 'tools/ops/test/contract/slot-runner.test.mjs',
    'contracts/generated/cli-command.bundle.yaml', 'packages/contracts/management-db/management-db.sh', 'contracts/cli/cli-commands.yaml',
  ] });
  assert.deepEqual(r.own, [{ file: 'facade/test/contract/greet.sh.test.mjs', operation: 'greet.sh', also_used_by: ['run-slot'] }]);
  assert.deepEqual(r.other_uc, [{ file: 'tools/ops/test/contract/slot-runner.test.mjs', operation: 'slot-runner', used_by: ['run-slot'] }]);
  assert.deepEqual(r.shared, ['contracts/generated/cli-command.bundle.yaml', 'packages/contracts/management-db/management-db.sh']);
  assert.equal(r.ignored, 1, '正本の分割ファイルは生成物に数えない');
});

test('bash の組: 契約テストの既定は node:test (TAP)。コマンドは、ティアのフォルダの契約テストを glob で渡す', () => {
  const { loadProfiles } = require(path.join(SKILLS, 'd2-common/scripts/lib/profiles'));
  const bash = loadProfiles().bash;
  assert.equal(bash.tier.defaults.contract, 'node-test');
  assert.deepEqual(bash.tier.tools.contract['node-test'], { cmd: 'node --test --test-reporter=tap {dir}/test/contract/*.test.mjs >{report}', report: 'tap' });
  // 生成される契約テストのファイル名が、この glob に当たる
  assert.match(cli.tests['*'].file('facade', 'greet.sh'), /^facade\/test\/contract\/[^/]+\.test\.mjs$/);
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

test('cli-command: typescript の組のティアには、vitest で回る .test.ts を作る。照合の本文は node:test の版と同じ', () => {
  const p = compiled();
  // ops を typescript の組にする (facade は bash のまま)。slot-runner に例を足す
  w(p.root, '.distillery/config.yaml', PROJECT_CONFIG.replace('  - id: ops\n    dir: tools/ops\n    kind: cli\n    lang: bash\n', '  - id: ops\n    dir: tools/ops\n    kind: cli\n    lang: typescript\n'));
  w(p.root, 'contracts/cli/commands/ops.yaml', `${CLI_OPS}    x-test-command: ["node", "{root}/tools/ops/bin/runner.mjs"]\n    x-test-examples:\n      bad_args:\n        expect:\n          exit_code: 2\n`);
  compileContracts.run(p.contractsDir);
  const r = genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  assert.deepEqual(r.files, ['facade/test/contract/greet.sh.test.mjs', 'tools/ops/test/contract/slot-runner.test.ts']);
  const ts = read(p.root, 'tools/ops/test/contract/slot-runner.test.ts');
  const mjs = read(p.root, 'facade/test/contract/greet.sh.test.mjs');
  assert.match(ts, /\n\/\/ @ts-nocheck\nimport \{ expect, test \} from 'vitest';\n/);
  assert.doesNotMatch(ts, /node:test|node:assert/);
  assert.match(ts, /const equal = \(actual, expected, message\) => expect\(actual, message\)\.toBe\(expected\);/);
  assert.match(ts, /const each = \(name, timeoutMs, fn\) => test\(name, fn, timeoutMs\);/);
  // 照合の本文 (check と、例ごとのテスト) は 2 つの版で 1 字も違わない
  const body = (text) => text.slice(text.indexOf('\nconst escapeRe'));
  assert.equal(body(ts), body(mjs));
  assert.ok(body(ts).length > 1000);
  // 構文として正しい TypeScript (vitest はこのリポに無いので、実行はしない)
  const typescript = require('typescript');
  const out = typescript.transpileModule(ts, { reportDiagnostics: true, fileName: 'slot-runner.test.ts', compilerOptions: { module: typescript.ModuleKind.ESNext, target: typescript.ScriptTarget.ES2022 } });
  assert.deepEqual(out.diagnostics.map((d) => typescript.flattenDiagnosticMessageText(d.messageText, '\n')), []);
  // 例の無いコマンドの todo も vitest の形
  const todo = cli.vitestTest({ cmd: { name: 'x.sh', tier: 'ops', exit_codes: [{ code: 0 }] }, tierDir: 'tools/ops', head: '// h' });
  assert.equal(todo, "// h\n// @ts-nocheck\nimport { test } from 'vitest';\n\ntest.todo(\"x.sh — x-test-command (契約テストが起動するコマンド) を追加する\");\n");
  // 組を変えた後の全生成は、前の版のファイルを消す
  w(p.root, '.distillery/config.yaml', PROJECT_CONFIG);
  assert.deepEqual(genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root }).removed, ['tools/ops/test/contract/slot-runner.test.ts']);
  assert.ok(fs.existsSync(path.join(p.root, 'tools/ops/test/contract/slot-runner.test.mjs')));
});

test('cli-command: 同梱の組が無い言語のティアには、node:test の版を作る', () => {
  const p = compiled();
  w(p.root, '.distillery/config.yaml', PROJECT_CONFIG.replace('    dir: facade\n    kind: cli\n    lang: bash\n', '    dir: facade\n    kind: cli\n    lang: go\n'));
  const r = genContractTests.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  assert.deepEqual(r.files, ['facade/test/contract/greet.sh.test.mjs', 'tools/ops/test/contract/slot-runner.test.mjs']);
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
  const cfg = buildConfig({ tiers, datastore_owner: 'ops' }, contracts, {}, [], checksForTiers(tiers), null, path.join(root, 'contracts'));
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
  const plan = planGate('contract', cfg, { slug: 'greet-user', reportsDir: path.join(root, 'reports') });
  const jobs = Object.fromEntries(plan.jobs.map((j) => [j.tier, j]));
  for (const id of ids) {
    assert.equal(jobs[id].required, true, id);
    assert.ok(!jobs[id].skipped, id);
  }
  assert.equal(jobs['docs-site'].skipped, true);
  // 契約の置き場を渡さない呼び出し (0.4.0 までの形) は、カタログの provider だけ
  const legacy = buildConfig({ tiers, datastore_owner: 'ops' }, contracts, {}, [], checksForTiers(tiers));
  assert.deepEqual(legacy.tiers.map((t) => Boolean(t.commands.contract)), [true, false, false, true, false]);
});

// ---- DB の契約テストの typescript 以外の版 (node:test と一時の PostgreSQL) ----

const TEMPLATES = path.join(SKILLS, 'd2-foundation/templates/features-support-shared');
/** 対象リポに基盤が置く一時の PostgreSQL の部品を、プロジェクトに置く */
function withPostgresTemp(root) {
  w(root, 'features/support/db/postgres-temp.cjs', fs.readFileSync(path.join(TEMPLATES, 'db/postgres-temp.cjs'), 'utf8'));
  w(root, 'features/support/lib/runtime.cjs', fs.readFileSync(path.join(TEMPLATES, 'lib/runtime.cjs'), 'utf8'));
}
const hasPostgres = ['initdb', 'pg_ctl', 'psql'].every((tool) => spawnSync(tool, ['--version'], { encoding: 'utf8' }).status === 0);
const runNodeTest = (file, env = childEnv()) => spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env });

test('rdb-schema: typescript 以外の組の DB 契約テストは、typescript の版と同じ期待値を埋め込み、対象リポの一時の PostgreSQL の部品を読む', () => {
  const p = compiled();
  genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  const mjs = read(p.root, 'tools/ops/test/contract/db-schema.test.mjs');
  assert.match(mjs, /^\/\/ generated by distillery2 — do not edit\n/);
  assert.match(mjs, /import \{ after, before, describe, it \} from 'node:test';/);
  // 2 段のフォルダのティア (tools/ops) から、リポのルートの features/support の部品を読む (プラグインのパスを指さない)
  assert.match(mjs, /const root = resolve\(here, "\.\.\/\.\.\/\.\.\/\.\."\);/);
  assert.match(mjs, /const harness = join\(root, "features", "support", "db", "postgres-temp\.cjs"\);/);
  assert.doesNotMatch(mjs, /d2-foundation|templates|pglite|vitest/);
  // 期待値 (表ごとの列・型・NULL 可否・主キーと、一意制約ごとの 2 件の行) は typescript の版と同じもの
  const tables = parseYaml(read(p.contractsDir, 'generated/rdb-schema.bundle.yaml')).tables;
  const data = rdb.schemaTestData(tables);
  const ts = rdb.dbSchemaTest(tables, 'tools/ops', '// h');
  for (const text of [mjs, ts]) {
    assert.ok(text.includes(`const expected = ${data.embedded};`));
    assert.ok(text.includes(`${data.uniqueKeys};`));
  }
  // 確かめる項目の見出しも同じ
  for (const title of ['db schema contract', 'db unique constraints contract', ' matches the contract bundle', ' rejects a second row with the same (']) {
    assert.ok(mjs.includes(title), title);
    assert.ok(ts.includes(title), title);
  }
  assert.equal(genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root, check: true }).status, 'current');
  // 同梱の組が無い言語のティアも同じ版
  w(p.root, '.distillery/config.yaml', PROJECT_CONFIG.replace('    dir: tools/ops\n    kind: cli\n    lang: bash\n', '    dir: tools/ops\n    kind: cli\n    lang: go\n'));
  assert.ok(genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root }).files.includes('tools/ops/test/contract/db-schema.test.mjs'));
});

test('rdb-schema: テスト用の DB の起こし方 (testing.db) が契約テストの版と合わなければ、生成の時に誤りにする (黙って 0 件にしない)', () => {
  const p = compiled();
  const gen = (testing) => {
    w(p.root, '.distillery/config.yaml', `${PROJECT_CONFIG}${testing}`);
    return () => genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  };
  assert.throws(gen('testing:\n  steps: javascript\n  drivers:\n    - command\n  db: none\n'), /testing\.db\) が none なのに、DB の契約 \(rdb-schema\) がある。DB の契約を提供するティア ops \(言語の組: bash\) の DB 契約テストを回せない。テスト方針の ADR の testing\.db を postgres-temp にする/);
  assert.throws(gen('testing:\n  steps: typescript\n  drivers:\n    - command\n  db: pglite\n'), /testing\.db\) が pglite だが、DB の契約を提供するティア ops \(言語の組: bash\) の DB 契約テストは一時の PostgreSQL \(postgres-temp\) で回す/);
  assert.ok(!fs.existsSync(path.join(p.root, 'tools/ops/test/contract/db-schema.test.mjs')), '誤りのときは何も書かない');
  assert.doesNotThrow(gen('testing:\n  steps: javascript\n  drivers:\n    - command\n  db: postgres-temp\n'));
  // 書かなければ、ティアの構成から決まる既定 (bash の移行元は postgres-temp)
  assert.doesNotThrow(gen(''));
  // typescript の移行元は pglite の版。none は誤り、postgres-temp と書いてあっても pglite の版のまま (0.4.0 までと同じ生成物)
  assert.equal(rdb.testDbProblem(rdb.tests.typescript, 'pglite', { owner: 'api', profile: 'typescript' }), null);
  assert.equal(rdb.testDbProblem(rdb.tests.typescript, 'postgres-temp', { owner: 'api', profile: 'typescript' }), null);
  assert.match(rdb.testDbProblem(rdb.tests.typescript, 'none', { owner: 'api', profile: 'typescript' }), /testing\.db を pglite にする/);
  assert.match(rdb.testDbProblem(rdb.tests['*'], 'pglite', { owner: 'svc', profile: null }), /言語の組: 同梱の組なし/);
});

test('rdb-schema: 一時の PostgreSQL の部品が対象リポに無ければ、DB 契約テストは分かる文で落ちる (飛ばさない)', () => {
  const p = compiled();
  genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  const r = runNodeTest(path.join(p.root, 'tools/ops/test/contract/db-schema.test.mjs'));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /features\/support\/db\/postgres-temp\.cjs が無い。基盤のテストの土台を作り直す/);
  assert.match(r.stdout, /# pass 0\n/);
});

test('rdb-schema: initdb が PATH に無い環境では、DB 契約テストは分かる文で落ちる (飛ばさない)', () => {
  const p = compiled();
  withPostgresTemp(p.root);
  genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  const r = runNodeTest(path.join(p.root, 'tools/ops/test/contract/db-schema.test.mjs'), { ...childEnv(), PATH: path.join(p.root, 'no-such-bin') });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /postgres-temp: initdb が見つからない/);
  assert.match(r.stdout, /# pass 0\n/);
});

test('rdb-schema: 一時の PostgreSQL に移行ファイルを流して、契約と合えば通り、食い違えば落ちる (initdb / pg_ctl / psql がある環境だけ)', { skip: hasPostgres ? false : 'initdb / pg_ctl / psql が PATH に無い' }, () => {
  const p = compiled();
  withPostgresTemp(p.root);
  // 一意制約 (UNIQUE) と外部キーと列挙値も持つ契約にする
  w(p.root, 'contracts/db/domains/runs.yaml', `${read(p.root, 'contracts/db/domains/runs.yaml')}    indexes:
      - name: parallel_runs_status_completed_at_key
        columns: [status, completed_at]
        unique: true
  - name: slot_executions
    description: slot 実行
    columns:
      - name: run_id
        type: string
        nullable: false
        description: run の識別子
      - name: slot
        type: string
        nullable: false
        description: slot
        enum: [blue, green]
      - name: pid
        type: integer
        nullable: true
        description: プロセス ID
    primary_key: [run_id, slot]
    foreign_keys:
      - columns: [run_id]
        references:
          table: parallel_runs
          columns: [run_id]
        on_delete: RESTRICT
`);
  compileRdbSchema.run(p.contractsDir);
  genRdbDdl.run(p.contractsDir, { configPath: p.configPath, outRoot: p.root });
  const file = path.join(p.root, 'tools/ops/test/contract/db-schema.test.mjs');
  const migration = path.join(p.root, 'tools/ops/migrations/0001_schema.sql');
  const sql = fs.readFileSync(migration, 'utf8');
  const pass = runNodeTest(file);
  assert.equal(pass.status, 0, pass.stdout);
  // 表ごとの突合 2 件 + 一意制約の存在 3 件 + 2 件目の行の弾き 3 件
  assert.match(pass.stdout, /# tests 8\n/);
  assert.match(pass.stdout, /# fail 0\n/);

  const failing = (from, to) => {
    assert.ok(sql.includes(from), `移行ファイルに無い: ${from}`);
    fs.writeFileSync(migration, sql.replace(from, to));
    const r = runNodeTest(file);
    assert.equal(r.status, 1, r.stdout);
    return r.stdout;
  };
  // 列の型が違う
  assert.match(failing('"pid" integer', '"pid" text'), /not ok \d+ - slot_executions matches the contract bundle[\s\S]*slot_executions\.pid の型/);
  // NULL 可否が違う
  assert.match(failing('"pid" integer', '"pid" integer NOT NULL'), /slot_executions\.pid の NULL 可否/);
  // 列が足りない
  assert.match(failing('  "completed_at" timestamptz,\n', ''), /not ok \d+ - parallel_runs matches the contract bundle/);
  // 一意制約が無い: カタログの確認と、2 件目の行の弾きの両方が落ちる
  const noUnique = failing(',\n  CONSTRAINT "parallel_runs_status_completed_at_key" UNIQUE ("status", "completed_at")', '');
  assert.match(noUnique, /not ok \d+ - parallel_runs has the unique constraint \(status, completed_at\)/);
  assert.match(noUnique, /not ok \d+ - parallel_runs rejects a second row with the same \(status, completed_at\)[\s\S]*the second row was inserted/);
  // 主キーの列が違う
  assert.match(failing('PRIMARY KEY ("run_id", "slot")', 'PRIMARY KEY ("run_id")'), /not ok \d+ - slot_executions has the primary key \(run_id, slot\)/);
  fs.writeFileSync(migration, sql);
  assert.equal(runNodeTest(file).status, 0);
});

test('unsupported: 作り方の無い組のティアが契約を提供するとき、何が足りないかを 1 文で言う', () => {
  const { contractsDir } = freshContracts();
  compileContracts.run(contractsDir);
  const out = outRoot();
  const config = path.join(out, 'config.yaml');
  fs.writeFileSync(config, fs.readFileSync(CONFIG, 'utf8').replace('    kind: backend\n    lang: typescript\n', '    kind: backend\n    lang: bash\n'));
  const r = genContractTests.run(contractsDir, { configPath: config, outRoot: out });
  const tests = r.unsupported.filter((u) => u.what === 'tests');
  assert.deepEqual(tests.map((u) => [u.contract, u.type, u.profile]), [['api', 'openapi', 'bash'], ['events', 'asyncapi', 'bash']]);
  assert.equal(tests[0].message, '契約 api (openapi) の契約テストは、言語の組 bash の版が無い (ある版: typescript)。このティアの契約テストは生成されないので、契約テストのゲートは 0 件で落ちる。提供するティアの組を変えるか、種類の表 (d2-contract/scripts/lib/kinds/) にこの組の作り方を足す');
  assert.match(r.unsupported.find((u) => u.what === 'codegen' && u.contract === 'events').message, /契約 events \(asyncapi\) の契約からのコードは、言語の組 bash の版が無い \(ある版: typescript\)/);
  // 契約テストは 1 つも作らない (スタブと、typescript の使う側のコードだけ)
  assert.ok(!r.files.some((f) => /\/test\/contract\//.test(f)));
  assert.ok(r.files.includes('packages/contracts/api/stubs/createLoan.201.json'));
});
