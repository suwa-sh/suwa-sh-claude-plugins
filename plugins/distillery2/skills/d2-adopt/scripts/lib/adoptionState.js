'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { demand, disk, gitRoot, locate, lstat, relative, rootDir, snapshot, yaml } = require('./io');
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
const gitDir = (root) => command(root, ['rev-parse', '--absolute-git-dir']).replace(/\n$/, '');
const status = (root) => command(root, ['status', '--porcelain=v1', '-z', '--no-renames',
  '--untracked-files=all', '--ignore-submodules=none']).split('\0').filter(Boolean);
const dirtyPaths = (entries) => [...new Set(entries.map((entry) => entry.slice(3)))].map((file) => JSON.stringify(file)).join('、');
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
    && typeof record.worktree === 'string' && path.isAbsolute(record.worktree)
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

function requireCompleted(root, head, { required = true } = {}) {
  const record = recordAt(root, head);
  demand(record?.status === 'completed' || (!required && !record),
    `対象 commit ${head} の ${FILE} に完了 (completed) の記録が必要です`);
  return record;
}

function activeAdoption(root) {
  const head = ref(root, BRANCH_REF);
  const main = ref(root, MAIN);
  const incorporated = main && requireCompleted(root, main, { required: false });
  const state = head && recordAt(root, head);
  if (!state || incorporated?.source_tag === state.source_tag) return { incorporated };
  demand(command(root, ['symbolic-ref', '--quiet', BRANCH_REF], { allow: [1] }) === null,
    `${BRANCH} が別の参照を指しています。作業ブランチを確認してください`);

  // 完了の記録で省いた復旧情報も、作業ブランチの履歴から読む。
  const initial = command(root, ['log', '--first-parent', '--format=%H', '--diff-filter=A', '--reverse', head, '--', FILE]).split('\n')[0];
  const saved = initial && recordAt(root, initial);
  demand(saved?.status === 'in-progress' && saved.source_tag === state.source_tag
    && ref(root, `${initial}^1`) === saved.start_commit, '開始時の乗り換えの記録を確認できません');
  const tag = sourceTagRef(saved);
  const tagId = command(root, ['rev-parse', '--verify', '--quiet', tag], { allow: [1] })?.trim();
  demand(tagId === saved.start_commit && command(root, ['symbolic-ref', '--quiet', tag], { allow: [1] }) === null,
    `復旧用のタグ ${saved.source_tag} が見つからないか、開始時の commit と違います。タグを ${saved.start_commit} を直接指す状態に戻してください`);
  return { head, state, saved };
}

function requireWorktree(root, saved) {
  demand(root === saved.worktree, `乗り換えを始めた worktree (${saved.worktree}) で実行してください`);
  const worktrees = command(root, ['worktree', 'list', '--porcelain', '-z']).split('\0\0');
  for (const entry of worktrees) {
    const fields = entry.split('\0');
    const worktree = fields[0].slice('worktree '.length);
    demand(worktree === root || !fields.includes(`branch ${BRANCH_REF}`),
      `${BRANCH} は別の worktree (${worktree}) で使われています`);
  }
}

function currentAdoption(root) {
  const { head, state, saved, incorporated } = activeAdoption(root);
  if (state) {
    requireWorktree(root, saved);
    const current = branch(root);
    demand(current === BRANCH || current === 'main', `main か ${BRANCH} で実行してください`);
    let next;
    if (current !== BRANCH) {
      requireClean(root, head);
      next = 'switch-branch';
    } else {
      const diskState = recordOnDisk(root);
      const changed = status(root).some(entry => entry.slice(3) === FILE);
      if (changed || !isDeepStrictEqual(diskState, state)) {
        next = diskState?.status === 'completed' ? 'retry-finish' : 'retry-update';
      } else if (state.status === 'completed') next = 'integrate';
      else next = state.pending_page ? 'await-page' : state.step === LAST_STEP ? 'finish' : state.step + 1;
    }
    return { action: 'resume', file: FILE, branch: BRANCH, state, next };
  }
  const record = candidate(root, FILE) && recordOnDisk(root);
  demand(!record || record.status === 'completed', `進行中の記録が ${BRANCH} の外にあります: ${FILE}`);
  return incorporated || record ? { action: 'normal' } : null;
}

// 存在確認だけを先に行い、候補がある場合は locate を通してリンクを拒む。
function candidate(root, file) {
  try { return lstat(path.join(root, file)); }
  catch (error) { if (error.code === 'ENOTDIR') return null; throw error; }
}

function detect(opts) {
  const root = repo(opts.repo);
  const adoption = currentAdoption(root);
  if (adoption) return adoption;
  const tree = disk(root);
  if (tree.has(USE_CASES) || command(root, ['cat-file', '-e', `main:${USE_CASES}`], { allow: [1, 128] }) !== null) {
    return { action: 'normal' };
  }
  const hasConfig = opts.source === undefined && candidate(root, CONFIG);
  if (opts.source === undefined && !hasConfig && !candidate(root, `docs/${REQUIREMENTS}`)) {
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
  if (action.action === 'resume') {
    if (current === 'main' && action.next === 'switch-branch') {
      switchTo(root, BRANCH);
    } else demand(current === BRANCH, `${BRANCH} に切り替えてください`);
    return currentAdoption(root);
  }
  demand(action.action === 'adopt', '乗り換えの対象が見つかりません');
  demand(current === 'main', '乗り換えの開始には main が必要です');
  requireClean(root);
  demand(!ref(root, BRANCH_REF), `${BRANCH} はすでに存在します。既存のブランチを確認してください`);
  const start = ref(root, MAIN);
  demand(start, 'main に commit がありません');
  const inspected = inspect(openSource(opts));
  demand(inspected.ok, inspected.errors.join('、'));
  const values = localHooks(root);
  const state = { version: 1, status: 'in-progress', kind: inspected.kind, step: 1, branch: BRANCH,
    start_commit: start, source_tag: `distillery2/pre-adopt/${randomUUID()}`, source: inspected.source,
    hooks_path: { present: values.length > 0, values }, pending_page: null, worktree: root };
  demand(command(root, ['check-ignore', '--quiet', '--', FILE], { allow: [1] }) === null,
    `乗り換えの記録が gitignore の対象です: ${FILE}`);
  locate(root, FILE);
  const commit = initialCommit(root, state);
  demand(branch(root) === 'main' && ref(root, MAIN) === start, '点検中に main が変わりました');
  requireClean(root);
  // タグと進行記録を持つブランチを同時に公開する。切り替え前に止まっても main から見つけられる。
  command(root, [...NO_HOOKS, 'update-ref', '--stdin'], {
    input: `start\nverify ${MAIN} ${start}\ncreate ${sourceTagRef(state)} ${start}\ncreate ${BRANCH_REF} ${commit}\nprepare\ncommit\n`,
  });
  switchTo(root, BRANCH);
  return currentAdoption(root);
}

function initialCommit(root, state) {
  const dir = fs.mkdtempSync(path.join(gitDir(root), 'd2-adopt-'));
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

function ignoredInAdoption(root, head, paths) {
  // main に戻っても、乗り換え中の無視規則に当たるファイルはそのまま残す。
  // 作業ツリーの代わりに、作業ブランチの無視規則だけを置いた場所で Git に判定させる。
  const isIgnore = (file) => path.posix.basename(file) === '.gitignore';
  const directory = gitDir(root);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-adopt-ignore-'));
  try {
    const tree = snapshot(root, head);
    for (const file of tree.list('').filter(isIgnore)) {
      const output = locate(temp, file);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, tree.read(file), { flag: 'wx' });
    }
    const matches = command(temp, [`--git-dir=${directory}`, `--work-tree=${temp}`, 'check-ignore',
      '--no-index', '--stdin', '-z', '--verbose'], { allow: [1], input: `${paths.join('\0')}\0` });
    const records = matches?.split('\0') ?? [];
    const ignored = new Set();
    for (let i = 0; i + 3 < records.length; i += 4) {
      if (records[i + 2] && !records[i + 2].startsWith('!')) ignored.add(records[i + 3]);
    }
    return ignored;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function requireClean(root, adoptionHead) {
  let dirty = status(root);
  if (adoptionHead && branch(root) === 'main') {
    const untracked = dirty.filter(entry => entry.startsWith('?? ')).map(entry => entry.slice(3));
    if (untracked.length) {
      const ignored = ignoredInAdoption(root, adoptionHead, untracked);
      dirty = dirty.filter(entry => !entry.startsWith('?? ') || !ignored.has(entry.slice(3)));
    }
  }
  demand(!dirty.length, `未 commit の変更または未追跡のファイルがあります: ${dirtyPaths(dirty)}`);
}

function switchTo(root, name) {
  command(root, [...NO_HOOKS, 'switch', '--no-overwrite-ignore', '--', name]);
}

function update(opts) {
  const root = repo(opts.repo);
  const previous = workingState(root);
  const state = { ...previous };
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
  commitState(root, previous, state, `chore: distillery2 adoption step ${state.step}`, { stagedWork: true });
  return currentAdoption(root);
}

function workingState(root) {
  demand(branch(root) === BRANCH, `${BRANCH} で実行してください`);
  const { state, saved } = activeAdoption(root);
  demand(state, `乗り換えの記録がありません: ${FILE}`);
  requireWorktree(root, saved);
  for (const refName of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
    demand(!ref(root, refName), `進行中の Git 操作 (${refName}) を終えてください`);
  }
  return state;
}

function commitState(root, previous, next, message, { stagedWork = false } = {}) {
  const dirty = status(root);
  const refused = dirty.filter(entry => entry.slice(3) !== FILE
    && (!stagedWork || entry[1] !== ' ' || !'AMDT'.includes(entry[0])));
  demand(!refused.length, `手順の成果だけを git add してください。commit できない変更: ${dirtyPaths(refused)}`);
  const diskState = recordOnDisk(root);
  demand(isDeepStrictEqual(diskState, previous) || isDeepStrictEqual(diskState, next),
    `${FILE} が変更されています。中断したときと同じ引数で再試行するか、記録を確認してください`);
  const staged = command(root, ['show', `:${FILE}`], { allow: [128] });
  const stagedState = staged && parseRecord(staged);
  demand(isDeepStrictEqual(stagedState, previous) || isDeepStrictEqual(stagedState, next),
    `${FILE} のステージ済みの記録が違います。記録を確認してください`);
  if (!dirty.length && isDeepStrictEqual(previous, next)) return;
  if (!isDeepStrictEqual(diskState, next)) writeState(root, next);
  command(root, ['add', '--', FILE]);
  const toCommit = parseRecord(command(root, ['show', `:${FILE}`]));
  demand(isDeepStrictEqual(toCommit, next), `${FILE} が Git の変換で書き換わりました。属性とフィルターを確認してください`);
  command(root, [...NO_HOOKS, 'commit', '--no-gpg-sign', '-m', message]);
}

function writeState(root, state) {
  const file = locate(root, FILE);
  const temp = fs.mkdtempSync(path.join(gitDir(root), 'd2-adopt-'));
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
  const completed = { version: 1, status: 'completed', kind: state.kind, source_tag: state.source_tag, counts };
  demand(state.status !== 'completed' || isDeepStrictEqual(state, completed), 'すでに別の件数で完了しています');
  commitState(root, state, completed, 'chore: distillery2 adoption completed');
  return currentAdoption(root);
}

function requireNoPr(root) {
  locate(root, path.relative(root, recordPath(root, BRANCH)));
  demand(!readRecord(root, BRANCH), '取り込みを待っている PR があります。PR の取り込みを続けるか、閉じて控えを片付けてください');
}

function integrate(opts) {
  const root = repo(opts.repo);
  const { head, saved, incorporated } = activeAdoption(root);
  if (incorporated && !head) return { action: 'integrated', commit: ref(root, MAIN) };
  demand(head, '取り込む乗り換えの記録がありません');
  requireCompleted(root, head);
  requireWorktree(root, saved);
  requireNoPr(root);
  requireClean(root, head);
  const current = branch(root);
  demand(current === BRANCH || current === 'main', `main か ${BRANCH} で実行してください`);
  const main = ref(root, MAIN);
  demand(command(root, ['merge-base', '--is-ancestor', main, head], { allow: [1] }) !== null,
    '作業ブランチの土台が今の main に追いついていません');
  if (current === BRANCH) switchTo(root, 'main');
  command(root, [...NO_HOOKS, 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', head]);
  return { action: 'integrated', commit: head };
}

function abort(opts) {
  const root = repo(opts.repo);
  const { head, saved } = activeAdoption(root);
  if (!saved) return { action: 'unchanged' };
  requireWorktree(root, saved);
  requireClean(root, head);
  demand(ref(root, MAIN) === saved.start_commit, 'main が開始時から変わっています。復旧先を確認してください');
  requireNoPr(root);
  const current = branch(root);
  demand(current === BRANCH || current === 'main', `main か ${BRANCH} で実行してください`);
  if (current === BRANCH) switchTo(root, 'main');
  requireClean(root, head);
  requireWorktree(root, saved);
  if (!isDeepStrictEqual(localHooks(root), saved.hooks_path.values)) {
    if (localHooks(root).length) command(root, ['config', '--local', '--unset-all', HOOKS]);
    for (const value of saved.hooks_path.values) command(root, ['config', '--local', '--add', HOOKS, value]);
  }
  requireWorktree(root, saved);
  command(root, [...NO_HOOKS, 'update-ref', '--stdin'], {
    input: `start\nverify ${MAIN} ${saved.start_commit}\noption no-deref\ndelete ${BRANCH_REF} ${head}\noption no-deref\ndelete ${sourceTagRef(saved)} ${saved.start_commit}\nprepare\ncommit\n`,
  });
  return { action: 'aborted', commit: saved.start_commit };
}

module.exports = { detect, begin, update, finish, abort, integrate, requireCompleted };
