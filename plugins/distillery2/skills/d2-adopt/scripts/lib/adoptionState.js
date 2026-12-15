'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { demand, disk, gitRoot, locate, lstat, relative, rootDir, yaml } = require('./io');
const { IMPL, REQUIREMENTS, openSpecs, openSource } = require('./source');
const { legacyYamlParser } = require('./legacyYaml');
const { inspect } = require('./checks');
const { ADOPTION_PREFIX, readRecord, recordPath } = require('../../../d2-common/scripts/lib/delivery');

const BRANCH = `${ADOPTION_PREFIX}legacy`;
const BRANCH_REF = `refs/heads/${BRANCH}`;
const MAIN = 'refs/heads/main';
const FILE = '.distillery/adoption.json';
const CONFIG = `${IMPL}/impl-config.yaml`;
const USE_CASES = 'docs/requirements/use-cases.yaml';
const KINDS = ['documents-only', 'prepared', 'implemented'];
const LAST_STEP = 10;
const HOOKS = 'core.hooksPath';
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null'];
const fullId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const tagName = /^distillery2\/pre-adopt\/[0-9a-f-]{36}$/;
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function command(root, args, { allow = [], input, env } = {}) {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env },
    input, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  demand(result.status === 0 || allow.includes(result.status),
    `git ${args[0]} が失敗しました: ${result.stderr.trim()}`);
  return result.status === 0 ? result.stdout : null;
}

function repo(value) {
  const root = rootDir(value);
  demand(gitRoot(root) === root, '--repo は Git リポのルートを指定してください');
  return root;
}

const ref = (root, name) => command(root, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`], { allow: [1] })?.trim();
const branch = (root) => command(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allow: [1] })?.trim();
const status = (root) => command(root, ['status', '--porcelain=v1', '--untracked-files=all']);
const localHooks = (root) => command(root, ['config', '--local', '--null', '--get-all', HOOKS], { allow: [1] })?.split('\0').slice(0, -1) ?? [];
const sourceTagRef = (record) => `refs/tags/${record.source_tag}`;
const validCounts = (counts) => object(counts) && Object.keys(counts).length > 0
  && Object.entries(counts).every(([key, n]) => /^[a-z][a-z0-9_]*$/.test(key) && Number.isSafeInteger(n) && n >= 0);

function validPage(page) {
  if (page === null) return true;
  return object(page) && [2, 3].includes(page.number)
    && typeof page.url === 'string' && /^https?:\/\/[^\s]+$/i.test(page.url);
}

function parseRecord(text) {
  const record = JSON.parse(text);
  demand(record?.version === 1 && tagName.test(record.source_tag) && KINDS.includes(record.kind),
    `乗り換えの記録の形式が不正です: ${FILE}`);
  if (record.status === 'completed') {
    demand(validCounts(record.counts), '乗り換えた件数が不正です');
    return record;
  }
  demand(record.status === 'in-progress' && record.branch === BRANCH && fullId.test(record.start_commit)
    && Number.isInteger(record.step) && record.step >= 1 && record.step <= LAST_STEP
    && object(record.source) && typeof record.source.root === 'string' && path.isAbsolute(record.source.root)
    && typeof record.source.prefix === 'string'
    && object(record.hooks_path) && Array.isArray(record.hooks_path.values)
    && record.hooks_path.values.every((value) => typeof value === 'string')
    && record.hooks_path.present === Boolean(record.hooks_path.values.length)
    && validPage(record.pending_page), `乗り換えの進行記録が不正です: ${FILE}`);
  if (record.source.prefix) relative(record.source.prefix);
  return record;
}

function recordAt(root, commit) {
  const entry = command(root, ['ls-tree', commit, '--', FILE]);
  if (!entry) return null;
  demand(/^100[67]\d{2} blob /.test(entry), `乗り換えの記録が通常ファイルではありません: ${FILE}`);
  return parseRecord(command(root, ['show', `${commit}:${FILE}`]));
}

function recordOnDisk(root) {
  const file = locate(root, FILE);
  const info = lstat(file);
  if (!info) return null;
  demand(info.isFile(), `乗り換えの記録が通常ファイルではありません: ${FILE}`);
  return parseRecord(fs.readFileSync(file, 'utf8'));
}

function currentAdoption(root) {
  const head = ref(root, BRANCH_REF);
  const current = branch(root);
  const main = ref(root, MAIN);
  const incorporated = main && recordAt(root, main);
  demand(!incorporated || incorporated.status === 'completed', `main に進行中の記録があります: ${FILE}`);
  if (head) {
    const record = current === BRANCH ? recordOnDisk(root) : recordAt(root, head);
    demand(record, `${BRANCH} に乗り換えの記録がありません: ${FILE}`);
    if (incorporated?.source_tag !== record.source_tag) {
      return { action: 'resume', file: FILE, branch: BRANCH, state: record,
        next: current !== BRANCH ? 'switch-branch' : record.status === 'completed' ? 'integrate'
          : record.pending_page ? 'await-page' : record.step + 1 };
    }
  }
  const record = recordOnDisk(root);
  demand(!record || record.status === 'completed', `進行中の記録が ${BRANCH} の外にあります: ${FILE}`);
  return incorporated || record ? { action: 'normal' } : null;
}

function detect(opts) {
  const root = repo(opts.repo);
  const adoption = currentAdoption(root);
  if (adoption) return adoption;
  const tree = disk(root);
  if (tree.has(USE_CASES) || command(root, ['cat-file', '-e', `main:${USE_CASES}`], { allow: [1, 128] }) !== null) {
    return { action: 'normal' };
  }
  const hasConfig = opts.source === undefined && lstat(locate(root, CONFIG));
  if (opts.source === undefined && !hasConfig && !lstat(locate(root, `docs/${REQUIREMENTS}`))) {
    return { action: 'normal' };
  }

  // 候補がなければ依存を解決しない。指定された場所や旧版のファイルが読めなければ起動を止める。
  legacyYamlParser(root);
  const config = hasConfig ? yaml(tree, CONFIG) : null;
  const input = opts.source ?? config?.specs_root;
  const { specs, prefix, specPath } = openSpecs(root, tree, input, opts.source === undefined ? root : process.cwd());
  yaml(specs, specPath(REQUIREMENTS));
  return { action: 'adopt', source: { root: specs.root, prefix } };
}

function begin(opts) {
  const root = repo(opts.repo);
  const action = detect(opts);
  const current = branch(root);
  if (action.action === 'resume' && action.state.status === 'in-progress') {
    if (current === 'main' && action.next === 'switch-branch') {
      demand(!status(root), '乗り換えの再開には変更のない作業ツリーが必要です');
      switchTo(root, BRANCH);
    } else demand(current === BRANCH, `${BRANCH} に切り替えてください`);
    return currentAdoption(root);
  }
  demand(action.action === 'adopt', '乗り換えの対象が見つかりません');
  demand(current === 'main' && !status(root), '乗り換えの開始には変更のない main が必要です');
  const start = ref(root, MAIN);
  demand(start, 'main に commit がありません');
  const inspected = inspect(openSource(opts));
  demand(inspected.ok, inspected.errors.join('、'));
  const values = localHooks(root);
  const state = { version: 1, status: 'in-progress', kind: inspected.kind, step: 1, branch: BRANCH,
    start_commit: start, source_tag: `distillery2/pre-adopt/${randomUUID()}`, source: inspected.source,
    hooks_path: { present: values.length > 0, values }, pending_page: null };
  demand(command(root, ['check-ignore', '--quiet', '--', FILE], { allow: [1] }) === null,
    `乗り換えの記録が gitignore の対象です: ${FILE}`);
  locate(root, FILE);
  const commit = initialCommit(root, state);
  demand(branch(root) === 'main' && ref(root, MAIN) === start && !status(root), '点検中に main が変わりました');
  // タグと進行記録を持つブランチを同時に公開する。切り替え前に止まっても main から見つけられる。
  command(root, [...NO_HOOKS, 'update-ref', '--stdin'], {
    input: `start\nverify ${MAIN} ${start}\ncreate ${sourceTagRef(state)} ${start}\ncreate ${BRANCH_REF} ${commit}\nprepare\ncommit\n`,
  });
  switchTo(root, BRANCH);
  return currentAdoption(root);
}

function initialCommit(root, state) {
  const gitDir = command(root, ['rev-parse', '--absolute-git-dir']).trimEnd();
  const dir = fs.mkdtempSync(path.join(gitDir, 'd2-adopt-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  try {
    command(root, ['read-tree', state.start_commit], { env });
    const blob = command(root, ['hash-object', '-w', '--stdin'], { input: json(state) }).trim();
    command(root, ['update-index', '--add', '--cacheinfo', `100644,${blob},${FILE}`], { env });
    const tree = command(root, ['write-tree'], { env }).trim();
    return command(root, ['commit-tree', tree, '-p', state.start_commit, '--no-gpg-sign', '-m', 'chore: distillery2 adoption started']).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function switchTo(root, name, extra = []) {
  command(root, [...NO_HOOKS, 'switch', '--no-overwrite-ignore', ...extra, '--', name]);
}

function update(opts) {
  const root = repo(opts.repo);
  const state = workingState(root);
  demand(state.status === 'in-progress', '取り込み用の記録に置き換え済みです');
  demand(opts.step !== undefined || opts['pending-page'] !== undefined, '--step または --pending-page が必要です');
  if (opts.step !== undefined) {
    const step = Number(opts.step);
    demand(/^\d+$/.test(opts.step) && step >= state.step && step <= LAST_STEP,
      `--step は現在の手順 (${state.step}) から ${LAST_STEP} までの整数を指定してください`);
    state.step = step;
  }
  if (opts['pending-page'] !== undefined) {
    state.pending_page = JSON.parse(opts['pending-page']);
    demand(validPage(state.pending_page), '--pending-page は {"number":2 または 3,"url":"https://…"} か null を指定してください');
  }
  writeState(root, state);
  return currentAdoption(root);
}

function workingState(root) {
  demand(branch(root) === BRANCH, `${BRANCH} で実行してください`);
  const state = recordOnDisk(root);
  demand(state, `乗り換えの記録がありません: ${FILE}`);
  return state;
}

function writeState(root, state) {
  const file = locate(root, FILE);
  const temp = fs.mkdtempSync(path.join(path.dirname(file), '.d2-adopt-'));
  try {
    const pending = path.join(temp, 'record');
    fs.writeFileSync(pending, json(state), { flag: 'wx' });
    fs.renameSync(pending, file);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function finish(opts) {
  const root = repo(opts.repo);
  const state = workingState(root);
  const counts = JSON.parse(opts.counts ?? 'null');
  demand(validCounts(counts), '--counts は件数名と 0 以上の整数の JSON オブジェクトを指定してください');
  demand(state.status === 'completed' || (state.step === LAST_STEP && state.pending_page === null),
    '手順 10 の終了を記録し、確認ページの答え待ちを閉じてください');
  writeState(root, { version: 1, status: 'completed', kind: state.kind, source_tag: state.source_tag, counts });
  return currentAdoption(root);
}

function abort(opts) {
  const root = repo(opts.repo);
  const adoption = currentAdoption(root);
  if (adoption?.action !== 'resume') return { action: 'unchanged' };
  const head = ref(root, BRANCH_REF);
  // 取り込み用の記録に置き換えた後も、最初の commit から手元の設定を戻せる。
  const initial = command(root, ['log', '--format=%H', '--diff-filter=A', '--reverse', head, '--', FILE]).split('\n')[0];
  const saved = initial && recordAt(root, initial);
  demand(saved?.status === 'in-progress' && saved.source_tag === adoption.state.source_tag,
    '開始時の乗り換えの記録を確認できません');
  demand(ref(root, sourceTagRef(saved)) === saved.start_commit && ref(root, MAIN) === saved.start_commit,
    '復旧用のタグか main が開始時から変わっています。復旧先を確認してください');
  locate(root, path.relative(root, recordPath(root, BRANCH)));
  demand(!readRecord(root, BRANCH), '取り込みを待っている PR があります。閉じて控えを片付けてください');
  const current = branch(root);
  demand(current === BRANCH || (current === 'main' && !status(root)), `${BRANCH} に切り替えてください`);
  if (current === BRANCH) {
    switchTo(root, 'main', ['--discard-changes']);
    command(root, ['clean', '-fd']);
  }
  demand(!status(root), '乗り換えの作業ファイルが残っています。git status を確認してください');
  if (localHooks(root).length) command(root, ['config', '--local', '--unset-all', HOOKS]);
  for (const value of saved.hooks_path.values) command(root, ['config', '--local', '--add', HOOKS, value]);
  command(root, [...NO_HOOKS, 'update-ref', '--stdin'], {
    input: `start\nverify ${MAIN} ${saved.start_commit}\ndelete ${BRANCH_REF} ${head}\ndelete ${sourceTagRef(saved)} ${saved.start_commit}\nprepare\ncommit\n`,
  });
  return { action: 'aborted', commit: saved.start_commit };
}

module.exports = { detect, begin, update, finish, abort };
