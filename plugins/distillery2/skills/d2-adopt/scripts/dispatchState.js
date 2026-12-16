#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual, parseArgs } = require('node:util');
const { demand, disk, git, gitRoot, locate, lstat, nulList, relative, rootDir, snapshot, writeAll } = require('./lib/io');

const hash = content => createHash('sha256').update(content).digest('hex');
const head = root => git(root, ['rev-parse', '--verify', 'HEAD']).trim();
const index = root => hash(git(root, ['ls-files', '--stage', '-z'], 'buffer'));

function fingerprint(root, file) {
  relative(file);
  const parent = path.posix.dirname(file);
  const absolute = path.join(parent === '.' ? root : locate(root, parent), path.posix.basename(file));
  const stat = lstat(absolute);
  if (!stat) return null;
  if (stat.isFile()) {
    const fd = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(fd);
      demand(opened.isFile() && opened.ino === stat.ino && opened.dev === stat.dev, `読み取り中にファイルが変わりました: ${file}`);
      return { type: 'file', executable: Boolean(opened.mode & 0o100), sha256: hash(fs.readFileSync(fd)) };
    } finally { fs.closeSync(fd); }
  }
  if (stat.isSymbolicLink()) return { type: 'link', sha256: hash(fs.readlinkSync(absolute, { encoding: 'buffer' })) };
  return { type: 'other', mode: stat.mode };
}

function changedPaths(root, watched) {
  const tracked = nulList(git(root, ['diff', 'HEAD', '--name-only', '--no-renames', '-z', '--ignore-submodules=none', '--']));
  const untracked = nulList(git(root, ['ls-files', '--others', '--exclude-standard', '-z']));
  const paths = [...new Set([...tracked, ...untracked, ...watched])].sort();
  return { files: Object.fromEntries(paths.map(file => [file, fingerprint(root, file)])), untracked };
}

function matchedGlobs(root, globs) {
  if (!globs.length) return [];
  return nulList(git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
    ...globs.map(glob => `:(top,glob)${relative(glob)}`)]));
}

function ignoredReceipt(root, file) {
  demand(relative(file).startsWith('.distillery/logs/adoption/') && file.endsWith('.json'),
    '--receipt は .distillery/logs/adoption/ 内の JSON を指定してください');
  locate(root, file);
  const check = spawnSync('git', ['check-ignore', '-q', '--', file], { cwd: root });
  demand(check.status === 0, `控えの置き場が Git の管理外になっていません: ${file}`);
  return file;
}

function capture(root, target, file, base, opts) {
  demand(['dispatch', 'accepted'].includes(opts.kind), '--kind は dispatch または accepted を指定してください');
  const paths = [...new Set((opts.path || []).map(relative))].sort();
  const globs = opts.glob || [];
  demand(!opts.empty || opts.kind === 'accepted', '--empty は検査済み成果の控えにだけ使えます');
  const tip = head(root);
  let receipt;
  if (opts.kind === 'dispatch') {
    const beforeIndex = index(root);
    receipt = { kind: opts.kind, base, head: tip, index: beforeIndex, paths, globs,
      matched: matchedGlobs(root, globs), files: changedPaths(root, paths).files };
    demand(index(root) === beforeIndex, '派遣前の控えを取る間に index が変わりました');
  } else {
    demand(!globs.length, '検査済み成果は --path で個別に指定してください');
    demand(opts.empty ? !paths.length : paths.length > 0,
      '検査済み成果は --path を指定してください。成果が 0 件と確認した場合だけ --empty を単独で指定してください');
    receipt = { kind: opts.kind, base, files: Object.fromEntries(paths.map(name => [name, fingerprint(root, name)])),
      ...(opts.empty ? { empty: true } : {}) };
    for (const [name, entry] of Object.entries(receipt.files)) {
      demand(entry?.type === 'file', `検査済み成果の --path は実在する通常ファイルを指定してください: ${name}`);
    }
  }
  demand(head(root) === tip, '控えを取る間に HEAD が変わりました');
  writeAll(target, [[file, `${JSON.stringify(receipt, null, 2)}\n`]]);
  return { receipt: file, kind: opts.kind, head: tip, paths: Object.keys(receipt.files) };
}

function compare(root, receipt, baseline) {
  demand(receipt.base === baseline.sha, '控えの復旧用参照が一致しません');
  const before = receipt.files;
  const errors = [];
  if (receipt.kind === 'accepted') {
    const paths = Object.keys(before);
    demand(paths.length || receipt.empty === true, '成果のパスが無い控えです。--path または --empty で控え直してください');
    demand(Object.values(before).every(entry => entry?.type === 'file'),
      '通常ファイルの記録が無い成果を含む控えです。--path または --empty で控え直してください');
    const changed = paths.filter(file => !isDeepStrictEqual(before[file], fingerprint(root, file)));
    return { kind: receipt.kind, changed, errors: changed.map(file => `検査済み成果が変わりました: ${file}`) };
  }
  demand(receipt.kind === 'dispatch', '控えの種類が不明です');
  const { files: after, untracked } = changedPaths(root, receipt.paths);
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter(file => !Object.hasOwn(before, file) || !Object.hasOwn(after, file) || !isDeepStrictEqual(before[file], after[file]));
  const allowed = new Set([...receipt.paths, ...receipt.matched, ...matchedGlobs(root, receipt.globs)]);
  if (head(root) !== receipt.head) errors.push('派遣前後で HEAD が変わりました');
  if (index(root) !== receipt.index) errors.push('派遣前後で index が変わりました');
  const newFiles = [];
  for (const file of changed) {
    if (!allowed.has(file)) errors.push(`派遣の書き込み範囲外です: ${file}`);
    const current = Object.hasOwn(after, file) ? after[file] : fingerprint(root, file);
    const previous = Object.hasOwn(before, file) ? before[file] : null;
    if ((current && current.type !== 'file') || (previous && previous.type !== 'file')) {
      errors.push(`通常ファイル以外の変更です: ${file}`);
    }
    if (current?.type === 'file' && !baseline.entries.has(file)) newFiles.push(file);
  }
  return { kind: receipt.kind, changed, errors, untracked: changed.filter(file => untracked.includes(file)),
    new_files: newFiles };
}

function main() {
  try {
    const [command, ...args] = process.argv.slice(2);
    const options = { repo: { type: 'string' }, ref: { type: 'string' }, receipt: { type: 'string' } };
    if (command === 'capture') Object.assign(options, { kind: { type: 'string' },
      path: { type: 'string', multiple: true }, glob: { type: 'string', multiple: true }, empty: { type: 'boolean' } });
    const { values: opts } = parseArgs({ args, options });
    demand(['capture', 'compare'].includes(command) && opts.repo && opts.ref && opts.receipt,
      'dispatchState.js capture|compare --repo <repo> --ref <tag> --receipt <JSON> を指定してください');
    const root = rootDir(opts.repo);
    demand(gitRoot(root) === root, '--repo は Git リポのルートを指定してください');
    const target = disk(root);
    const file = ignoredReceipt(root, opts.receipt);
    const baseline = snapshot(root, opts.ref);
    const result = command === 'capture' ? capture(root, target, file, baseline.sha, opts)
      : compare(root, JSON.parse(target.read(file)), baseline);
    print({ ok: !result.errors?.length, ...result });
  } catch (error) { print({ ok: false, errors: [error.message] }); }
}

function print(output) {
  process.stdout.write(`${JSON.stringify(output)}\n`);
  if (!output.ok) process.exitCode = 1;
}

main();
