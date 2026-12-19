'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const TEMP_PREFIX = '.d2-write-';
const TEMP_NAME = /^\.d2-write-([1-9]\d*)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(.+)$/;
const TEMP_IGNORE = '.d2-write-[0-9]*-????????-????-4???-[89ab]???-????????????.*';

function processEnded(pid) {
  if (!Number.isSafeInteger(pid) || pid > 0x7fffffff) return false;
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return true; }
  return false;
}

function removeInterruptedWrites(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const match = TEMP_NAME.exec(entry.name);
    if (!entry.isFile() || !match || match[2] !== name || !processEnded(Number(match[1]))) continue;
    const file = path.join(dir, entry.name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.nlink === 1 && (process.getuid === undefined || stat.uid === process.getuid())) {
      fs.rmSync(file, { force: true });
    }
  }
}

/** 同じフォルダで書き切ってから出力を置き換える。 */
function replaceGeneratedFile(file, content, mode) {
  const dir = path.dirname(file);
  const name = path.basename(file);
  const previous = fs.lstatSync(file, { throwIfNoEntry: false });
  if (previous && !previous.isFile()) throw new Error(`生成物の出力先が通常ファイルではありません: ${file}`);
  removeInterruptedWrites(dir, name);
  const pending = path.join(dir, `${TEMP_PREFIX}${process.pid}-${randomUUID()}.${name}`);
  const fd = fs.openSync(pending, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, content);
      fs.fchmodSync(fd, mode ?? (previous ? previous.mode & 0o777 : 0o666 & ~process.umask()));
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(pending, file);
  } finally {
    fs.rmSync(pending, { force: true });
  }
}

const isTemporaryOutput = name => TEMP_NAME.test(name);

module.exports = { replaceGeneratedFile, isTemporaryOutput, TEMP_IGNORE };
