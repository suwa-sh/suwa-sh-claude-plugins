'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseLegacyYaml } = require('./legacyYaml');
const { stringifyYaml } = require('../../../d2-common/scripts/lib/yaml');

function demand(condition, message) {
  if (!condition) throw new Error(message);
}

function lstat(file) {
  try { return fs.lstatSync(file); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
}

function relative(file) {
  demand(typeof file === 'string' && file && !path.isAbsolute(file)
    && !/[\\\u0000-\u001f]/.test(file)
    && file.split('/').every((part) => part && !['.', '..', '.git'].includes(part.toLowerCase())),
  `安全な相対パスではありません: ${JSON.stringify(file)}`);
  return file;
}

function locate(root, file) {
  let absolute = root;
  for (const part of relative(file).split('/')) {
    absolute = path.join(absolute, part);
    demand(!lstat(absolute)?.isSymbolicLink(), `シンボリックリンクは扱えません: ${file}`);
  }
  return absolute;
}

function git(root, args, encoding = 'utf8') {
  return execFileSync('git', args, { cwd: root, encoding, maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
}

const nulList = (value) => value.split('\0').filter(Boolean);
const under = (dir, file) => !dir || file.startsWith(`${dir}/`);

function snapshot(root, ref) {
  const sha = git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
  const entries = new Map(nulList(git(root, ['ls-tree', '-rz', sha])).map((line) => {
    const tab = line.indexOf('\t');
    const [mode, , id] = line.slice(0, tab).split(' ');
    return [line.slice(tab + 1), { mode, id }];
  }));
  return {
    root, entries, sha,
    has: (file) => entries.has(file),
    read(file) {
      const entry = entries.get(relative(file));
      demand(entry && /^100[67]/.test(entry.mode), `復旧用の参照に通常ファイルがありません: ${file}`);
      return git(root, ['cat-file', 'blob', entry.id], 'buffer');
    },
    list: (dir) => [...entries.keys()].filter((file) => under(dir, file)).sort(),
  };
}

function disk(root, { tracked = false } = {}) {
  let trackedFiles;
  if (tracked) {
    let inWorktree;
    try { inWorktree = git(root, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; }
    catch { /* Git 外の読み取り用スナップショットも使える。 */ }
    if (inWorktree) trackedFiles = [...new Set(nulList(git(root, ['ls-files', '-z', '--cached', '--', '.'])))].sort();
  }
  function list(dir) {
    const absolute = dir ? locate(root, dir) : root;
    if (trackedFiles) return trackedFiles.filter((file) => under(dir, file));
    if (!lstat(absolute)) return [];
    return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
      const file = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.name === '.git') return [];
      return entry.isDirectory() ? list(file) : [file];
    }).sort();
  }
  return {
    root, list,
    children(dir) {
      const absolute = locate(root, dir);
      return lstat(absolute) ? fs.readdirSync(absolute) : [];
    },
    has: (file) => Boolean(lstat(locate(root, file))?.isFile()),
    read(file) {
      const absolute = locate(root, file);
      demand(lstat(absolute)?.isFile(), `通常ファイルがありません: ${file}`);
      return fs.readFileSync(absolute);
    },
  };
}

const yaml = (tree, file) => parseLegacyYaml(tree.read(file).toString('utf8'));
const optionalYaml = (tree, file) => tree.has(file) ? yaml(tree, file) : null;
const asYaml = (value) => `${stringifyYaml(value)}\n`;

function writeAll(target, files, { replace = false } = {}) {
  const pending = [...files].map(([file, content]) => {
    const absolute = locate(target.root, file);
    const stat = lstat(absolute);
    if (stat && stat.isFile() && fs.readFileSync(absolute).equals(Buffer.from(content))) return null;
    demand(!stat || (replace && stat.isFile() && stat.nlink === 1), `出力先に別のファイルがあります: ${file}`);
    return { file, absolute, content, mode: stat?.mode };
  }).filter(Boolean);
  for (const { absolute, content, mode } of pending) {
    const parent = path.dirname(absolute);
    fs.mkdirSync(parent, { recursive: true });
    // 完全なファイルを書き終えてから公開する。途中で失敗した場合は同じ引数で続きから写せる。
    const temp = fs.mkdtempSync(path.join(parent, '.d2-adopt-'));
    try {
      const staged = path.join(temp, 'file');
      fs.writeFileSync(staged, content, { flag: 'wx', mode: mode ?? 0o666 });
      if (mode !== undefined) {
        fs.chmodSync(staged, mode & 0o777);
        fs.renameSync(staged, absolute);
      } else {
        fs.linkSync(staged, absolute);
      }
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }
  return pending.map(({ file }) => file);
}

const rootDir = (value) => fs.realpathSync(path.resolve(value));
function gitRoot(dir) {
  if (!lstat(dir)?.isDirectory()) return null;
  let top;
  try { top = git(dir, ['rev-parse', '--show-toplevel']).trim(); }
  catch { return null; }
  return rootDir(top);
}

function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}

module.exports = { demand, lstat, relative, locate, git, nulList, snapshot, disk, yaml,
  optionalYaml, asYaml, writeAll, rootDir, gitRoot, inside };
