'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { fileURLToPath } = require('node:url');
const { demand, disk, gitRoot, locate, lstat, relative, rootDir, snapshot, yaml } = require('./io');
const { IMPL, REQUIREMENTS, openSpecs, openSource } = require('./source');
const { legacyYamlParser } = require('./legacyYaml');
const { inspect } = require('./checks');
const { ADOPTION_PREFIX, readRecord, recordPath } = require('../../../d2-common/scripts/lib/delivery');

const BRANCH = `${ADOPTION_PREFIX}legacy`;
const BRANCH_REF = `refs/heads/${BRANCH}`;
const MAIN = 'refs/heads/main';
const ABORT_REF = 'refs/distillery2/adoption-abort';
const FILE = '.distillery/adoption.json';
const TEMP_STATE = /^\.distillery\/adoption\.json\.d2-tmp-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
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
const rawRef = (root, name) => command(root, ['rev-parse', '--verify', '--quiet', name], { allow: [1] })?.trim();
const symref = (root, name) => command(root, ['symbolic-ref', '--quiet', name], { allow: [1] }) !== null;
const branch = (root) => command(root, ['symbolic-ref', '--quiet', '--no-recurse', '--short', 'HEAD'], { allow: [1] })?.trim();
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

function adoptionHistory(root, head, state) {
  // 完了の記録で省いた復旧情報も、作業ブランチの履歴から読む。
  const initial = command(root, ['log', '--first-parent', '--format=%H', '--diff-filter=A', '--reverse', head, '--', FILE]).split('\n')[0];
  const saved = initial && recordAt(root, initial);
  demand(saved?.status === 'in-progress' && saved.source_tag === state.source_tag
    && ref(root, `${initial}^1`) === saved.start_commit, '開始時の乗り換えの記録を確認できません');
  return { initial, saved };
}

function beginningOfCompletedAdoption(root, head) {
  return adoptionHistory(root, head, requireCompleted(root, head)).initial;
}

function activeAdoption(root) {
  const head = ref(root, BRANCH_REF);
  const main = ref(root, MAIN);
  const incorporated = main && requireCompleted(root, main, { required: false });
  const state = head && recordAt(root, head);
  if (!state || incorporated?.source_tag === state.source_tag) return { incorporated };
  demand(!symref(root, BRANCH_REF), `${BRANCH} が別の参照を指しています。作業ブランチを確認してください`);
  const { saved } = adoptionHistory(root, head, state);
  const tag = sourceTagRef(saved);
  demand(rawRef(root, tag) === saved.start_commit && !symref(root, tag),
    `復旧用のタグ ${saved.source_tag} が見つからないか、開始時の commit と違います。タグを ${saved.start_commit} を直接指す状態に戻してください`);
  return { head, state, saved };
}

function abortStarted(root) {
  return symref(root, ABORT_REF) || Boolean(rawRef(root, ABORT_REF));
}

function requireNotAborting(root) {
  demand(!abortStarted(root), '乗り換えの取りやめが進行中です。abort をもう一度呼んでください');
}

function readRemoteBranch(root, url, branchRef) {
  const matches = command(root, ['ls-remote', '--symref', '--refs', '--', url, branchRef]).split('\n')
    .map(line => line.split('\t')).filter(([, name]) => name === branchRef).map(([value]) => value);
  const head = matches.find(id => fullId.test(id));
  if (matches.some(value => value.startsWith('ref: '))) return { symbolic: true, head };
  // Git の広告に出ない参照先の無いシンボリック参照も、手元のリポなら直接確認できる。
  const local = url.startsWith('file://') ? fileURLToPath(url)
    : !/^[^/]*:/.test(url) ? path.resolve(root, url) : null;
  return { head, symbolic: local !== null && symref(local, branchRef) };
}

function remoteAdoptionBranch(root, { tolerateUnreadable = false } = {}) {
  const remotes = command(root, ['remote']).trim().split('\n').filter(Boolean);
  for (const remote of remotes) {
    let urls;
    try {
      urls = new Set([[], ['--push']].flatMap(mode =>
        command(root, ['remote', 'get-url', '--all', ...mode, '--', remote]).trim().split('\n')));
    } catch {
      demand(tolerateUnreadable, `リモート ${remote} を読めないため取りやめを止めました。接続を確認してください`);
      continue;
    }
    for (const url of urls) {
      try {
        const { head, symbolic } = readRemoteBranch(root, url, BRANCH_REF);
        if (head || symbolic) return remote;
      } catch {
        demand(tolerateUnreadable, `リモート ${remote} を読めないため取りやめを止めました。接続を確認してください`);
      }
    }
  }
  return null;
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
  if (abortStarted(root)) return { action: 'resume', file: FILE, branch: BRANCH, next: 'abort' };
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
        const staged = command(root, ['show', `:${FILE}`], { allow: [128] });
        const retryState = !isDeepStrictEqual(diskState, state) ? diskState : staged && parseRecord(staged);
        const recovery = retryState?.status === 'completed'
          ? { next: 'retry-finish', retry: { counts: retryState.counts } }
          : { next: 'retry-update', ...(retryState && { retry: { step: retryState.step, pending_page: retryState.pending_page } }) };
        return { action: 'resume', file: FILE, branch: BRANCH, state, ...recovery };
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
  if (command(root, ['cat-file', '-e', `main:${USE_CASES}`], { allow: [1, 128] }) !== null) {
    return { action: 'normal' };
  }
  const hasConfig = opts.source === undefined && candidate(root, CONFIG);
  if (opts.source === undefined && !hasConfig && !candidate(root, `docs/${REQUIREMENTS}`)) {
    return { action: 'normal' };
  }
  if (tree.has(USE_CASES)) return { action: 'normal' };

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
  requireNotAborting(root);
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
  demand(!symref(root, BRANCH_REF) && !rawRef(root, BRANCH_REF),
    `${BRANCH} はすでに存在します。既存のブランチを確認してください`);
  const remote = remoteAdoptionBranch(root, { tolerateUnreadable: true });
  demand(!remote, `${remote} に ${BRANCH} がすでに存在します。既存のブランチを確認してください`);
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
  demand(branch(root) === 'main' && !symref(root, MAIN) && rawRef(root, MAIN) === start, '点検中に main が変わりました');
  requireClean(root);
  // タグと進行記録を持つブランチを同時に公開する。切り替え前に止まっても main から見つけられる。
  changeRefs(root, [`verify ${ABORT_REF} ${'0'.repeat(start.length)}`, `verify ${MAIN} ${start}`,
    `create ${sourceTagRef(state)} ${start}`, `create ${BRANCH_REF} ${commit}`]);
  switchTo(root, BRANCH);
  return currentAdoption(root);
}

function changeRefs(root, changes) {
  command(root, [...NO_HOOKS, 'update-ref', '--stdin'], {
    input: ['start', ...changes.flatMap(change => ['option no-deref', change]), 'prepare', 'commit', ''].join('\n'),
  });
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

function outsideTemp(root, prefix) {
  const common = command(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).replace(/\n$/, '');
  const excluded = [root, gitDir(root), common].map(dir => fs.realpathSync(dir));
  for (const candidate of [os.tmpdir(), '/tmp', '/var/tmp']) {
    const base = fs.realpathSync(candidate);
    if (excluded.every(dir => path.relative(dir, base).startsWith(`..${path.sep}`) || path.relative(dir, base) === '..')) {
      return fs.mkdtempSync(path.join(base, prefix));
    }
  }
  throw new Error('対象リポと Git 管理領域の外に一時フォルダを作れません');
}

function ignoredInAdoption(root, head, paths) {
  // 作業ツリーの代わりに、作業ブランチの無視規則だけを置いた場所で Git に判定させる。
  const isIgnore = (file) => path.posix.basename(file) === '.gitignore';
  const directory = gitDir(root);
  const temp = outsideTemp(root, 'd2-adopt-ignore-');
  try {
    const tree = snapshot(root, head);
    const sources = new Set(tree.list('').filter(isIgnore));
    for (const file of sources) {
      const output = locate(temp, file);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, tree.read(file), { flag: 'wx' });
    }
    const matches = command(temp, [`--git-dir=${directory}`, `--work-tree=${temp}`, 'check-ignore',
      '--no-index', '--stdin', '-z', '--verbose'], { allow: [1], input: `${paths.join('\0')}\0` });
    const records = matches?.split('\0') ?? [];
    const ignored = new Set();
    for (let i = 0; i + 3 < records.length; i += 4) {
      if (sources.has(records[i]) && records[i + 2] && !records[i + 2].startsWith('!')) {
        ignored.add(records[i + 3]);
      }
    }
    return ignored;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function untrackedStateTemps(root) {
  if (!lstat(path.join(root, '.distillery'))?.isDirectory()) return [];
  return command(root, ['ls-files', '--others', '-z', '--', '.distillery/']).split('\0')
    .filter(file => TEMP_STATE.test(file))
    .flatMap(file => {
      const info = lstat(path.join(root, file));
      return info?.isFile() && info.nlink === 1 && (info.mode & 0o777) === 0o600
        && (process.getuid === undefined || info.uid === process.getuid()) ? [{ file, info }] : [];
    });
}

function removeStateTemps(root, files) {
  for (const { file, info } of files) {
    const target = locate(root, file);
    const current = lstat(target);
    if (current?.dev === info.dev && current.ino === info.ino) fs.unlinkSync(target);
  }
}

function requireClean(root, adoptionHead) {
  const temps = new Set(adoptionHead ? untrackedStateTemps(root).map(({ file }) => file) : []);
  let dirty = status(root).filter(entry => !entry.startsWith('?? ') || !temps.has(entry.slice(3)));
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
  requireNotAborting(root);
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
  const temps = untrackedStateTemps(root);
  const stale = new Set(temps.map(({ file }) => file));
  const dirty = status(root);
  const refused = dirty.filter(entry => entry.slice(3) !== FILE
    && !(entry.startsWith('?? ') && stale.has(entry.slice(3)))
    && (!stagedWork || entry[1] !== ' ' || !'AMDT'.includes(entry[0])));
  demand(!refused.length, `手順の成果だけを git add してください。commit できない変更: ${dirtyPaths(refused)}`);
  const diskState = recordOnDisk(root);
  demand(isDeepStrictEqual(diskState, previous) || isDeepStrictEqual(diskState, next),
    `${FILE} が変更されています。中断したときと同じ引数で再試行するか、記録を確認してください`);
  const staged = command(root, ['show', `:${FILE}`], { allow: [128] });
  const stagedState = staged && parseRecord(staged);
  demand(isDeepStrictEqual(stagedState, previous) || isDeepStrictEqual(stagedState, next),
    `${FILE} のステージ済みの記録が違います。記録を確認してください`);
  requireNotAborting(root);
  removeStateTemps(root, temps);
  if (dirty.every(entry => entry.startsWith('?? ') && stale.has(entry.slice(3)))
    && isDeepStrictEqual(previous, next)) return;
  if (!isDeepStrictEqual(diskState, next)) writeState(root, next);
  command(root, ['add', '--', FILE]);
  const toCommit = parseRecord(command(root, ['show', `:${FILE}`]));
  demand(isDeepStrictEqual(toCommit, next), `${FILE} が Git の変換で書き換わりました。属性とフィルターを確認してください`);
  command(root, [...NO_HOOKS, 'commit', '--no-gpg-sign', '-m', message]);
}

function writeState(root, state) {
  const file = locate(root, FILE);
  const pending = `${file}.d2-tmp-${randomUUID()}`;
  const fd = fs.openSync(pending, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, json(state)); }
    finally { fs.closeSync(fd); }
    fs.renameSync(pending, file);
  } finally {
    fs.rmSync(pending, { force: true });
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
  requireNotAborting(root);
  const { head, saved, incorporated } = activeAdoption(root);
  if (incorporated && !head) return { action: 'integrated', commit: ref(root, MAIN) };
  demand(head, '取り込む乗り換えの記録がありません');
  requireCompleted(root, head);
  requireWorktree(root, saved);
  requireNoPr(root);
  requireClean(root, head);
  const current = branch(root);
  demand(current === BRANCH || current === 'main', `main か ${BRANCH} で実行してください`);
  demand(!symref(root, MAIN), 'main が別の参照を指しています');
  const main = ref(root, MAIN);
  demand(command(root, ['merge-base', '--is-ancestor', main, head], { allow: [1] }) !== null,
    '作業ブランチの土台が今の main に追いついていません');
  if (current === BRANCH) switchTo(root, 'main');
  requireNotAborting(root);
  demand(ref(root, MAIN) === main, '取り込みの前に main が変わりました');
  command(root, [...NO_HOOKS, 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', head]);
  return { action: 'integrated', commit: head };
}

function requireNoRemoteBranch(root) {
  const remote = remoteAdoptionBranch(root);
  demand(!remote, `${remote} に ${BRANCH} があります。PR を閉じ、リモートのブランチを消してから、もう一度 abort を呼んでください`);
}

function requireNoIgnoredCollision(root, head, start) {
  const targets = new Set(command(root, ['diff-tree', '-r', '--no-renames', '--name-only', '--diff-filter=AMT',
    '-z', head, start]).split('\0').filter(Boolean));
  const parents = (file) => {
    const dirs = [];
    for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) dirs.push(dir);
    return dirs;
  };
  const targetDirs = new Set([...targets].flatMap(parents));
  const files = command(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  const collisions = files.map(file => file.replace(/\/$/, '')).filter(file =>
    targets.has(file) || targetDirs.has(file) || parents(file).some(dir => targets.has(dir)));
  demand(!collisions.length, `main への切り替え先に無視対象のファイルがあるため止めました: ${collisions.map(file => JSON.stringify(file)).join('、')}`);
}

function removeAbortFiles(root, head) {
  removeStateTemps(root, untrackedStateTemps(root));
  const stateFiles = command(root, ['ls-files', '--others', '-z', '--', '.distillery/']).split('\0').filter(Boolean);
  const otherFiles = status(root).filter(entry => entry.startsWith('?? '))
    .map(entry => entry.slice(3)).filter(file => !file.startsWith('.distillery/'));
  const untracked = [...stateFiles, ...otherFiles];
  const ignored = untracked.length ? ignoredInAdoption(root, head, untracked) : new Set();
  const left = [];
  for (const file of ignored) {
    if (file.startsWith('.distillery/') && !file.endsWith('/')) {
      // 親をたどらない。末端のリンクはリンク自体だけを消す。
      const parent = locate(root, path.posix.dirname(file));
      relative(file);
      fs.unlinkSync(path.join(parent, path.posix.basename(file)));
    } else left.push(file);
  }
  return left.sort();
}

function writeAbortMarker(root, head, saved) {
  // 印は開始時の commit を指す。注釈に作業ブランチの先頭を控え、参照や reflog の削除が途中で切れても復元できるようにする。
  const tagger = command(root, ['var', 'GIT_COMMITTER_IDENT']).trimEnd();
  const marker = command(root, ['mktag'], {
    input: `object ${saved.start_commit}\ntype commit\ntag distillery2/adoption-abort\ntagger ${tagger}\n\n${head}\n`,
  }).trim();
  changeRefs(root, [`verify ${MAIN} ${saved.start_commit}`, `verify ${BRANCH_REF} ${head}`,
    `verify ${sourceTagRef(saved)} ${saved.start_commit}`, `create ${ABORT_REF} ${marker}`]);
  return marker;
}

function abort(opts) {
  const root = repo(opts.repo);
  demand(!symref(root, ABORT_REF), '取りやめの印が別の参照を指しています');
  let marker = rawRef(root, ABORT_REF);
  const started = Boolean(marker);
  let head, saved;
  if (started) {
    const [headers, entry] = command(root, ['cat-file', 'tag', marker]).trimEnd().split('\n\n');
    head = entry ?? '';
    demand(headers.split('\n')[2] === 'tag distillery2/adoption-abort' && fullId.test(head),
      '取りやめを始めた作業ブランチの先頭を確認できません');
    ({ saved } = adoptionHistory(root, head, recordAt(root, head) ?? {}));
    demand(ref(root, marker) === saved.start_commit, '取りやめの印が開始時の commit と違います');
  } else ({ head, saved } = activeAdoption(root));
  if (!saved) return { action: 'unchanged' };
  const localHead = rawRef(root, BRANCH_REF);
  const tag = sourceTagRef(saved);
  const tagId = rawRef(root, tag);
  demand(!symref(root, BRANCH_REF) && (localHead === head || (started && !localHead)), '取りやめ中に作業ブランチが変わりました');
  demand(!symref(root, tag) && (tagId === saved.start_commit || (started && !tagId)), '取りやめ中に復旧用のタグが変わりました');
  requireWorktree(root, saved);
  requireClean(root, head);
  demand(!symref(root, MAIN) && rawRef(root, MAIN) === saved.start_commit,
    'main が開始時から変わっています。復旧先を確認してください');
  requireNoRemoteBranch(root);
  requireNoPr(root);
  const current = branch(root);
  demand(current === BRANCH || current === 'main', `main か ${BRANCH} で実行してください`);
  if (current === BRANCH) requireNoIgnoredCollision(root, head, saved.start_commit);
  if (!started) marker = writeAbortMarker(root, head, saved);
  if (current === BRANCH) switchTo(root, 'main');
  requireClean(root, head);
  requireWorktree(root, saved);
  if (!isDeepStrictEqual(localHooks(root), saved.hooks_path.values)) {
    if (localHooks(root).length) command(root, ['config', '--local', '--unset-all', HOOKS]);
    for (const value of saved.hooks_path.values) command(root, ['config', '--local', '--add', HOOKS, value]);
  }
  const left_untracked = removeAbortFiles(root, head);
  requireWorktree(root, saved);
  requireNoRemoteBranch(root);
  const zero = '0'.repeat(head.length);
  changeRefs(root, [`verify ${MAIN} ${saved.start_commit}`,
    tagId ? `delete ${tag} ${tagId}` : `verify ${tag} ${zero}`,
    localHead ? `delete ${BRANCH_REF} ${localHead}` : `verify ${BRANCH_REF} ${zero}`,
    `delete ${ABORT_REF} ${marker}`]);
  return { action: 'aborted', commit: saved.start_commit, left_untracked };
}

module.exports = { detect, begin, update, finish, abort, integrate, requireCompleted, abortStarted,
  beginningOfCompletedAdoption, readRemoteBranch };
