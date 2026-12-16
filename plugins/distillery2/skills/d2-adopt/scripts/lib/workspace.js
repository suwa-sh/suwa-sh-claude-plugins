'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { demand, git, inside, lstat } = require('./io');

function workspace(root, { create = false } = {}) {
  const id = createHash('sha256').update(root).digest('hex');
  const dir = path.join(path.dirname(root), `.distillery2-adopt-${id}`);
  const gitDirs = ['--absolute-git-dir', '--git-common-dir'].map(arg =>
    fs.realpathSync(git(root, ['rev-parse', '--path-format=absolute', arg]).replace(/\n$/, '')));
  demand([root, ...gitDirs].every(base => !inside(base, dir) && !inside(dir, base)),
    '乗り換えの作業用の置き場が対象リポまたは Git 管理領域と重なっています');
  if (create && !lstat(dir)) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stat = lstat(dir);
  demand(!stat || (stat.isDirectory() && stat.uid === process.getuid?.() && !(stat.mode & 0o077)),
    `乗り換えの作業用の置き場には自分だけが使える通常のディレクトリが必要です: ${dir}`);
  return dir;
}

module.exports = { workspace };
