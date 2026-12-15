'use strict';

const { parseYaml, BLOCK_SCALAR_RE } = require('../../../d2-common/scripts/lib/yaml');

// 同じ列から始まるシーケンスだけを字下げする。ブロックスカラーの本文は構文として見ない。
function parseLegacyYaml(text) {
  const sequences = [];
  let key = null;
  let scalar = null;
  const normalized = text.split('\n').map((line) => {
    if (!line.trim()) return line;
    const indent = line.search(/\S/);
    if (scalar && indent > scalar.column) return scalar.pad + line;
    scalar = null;
    const content = line.trim();
    if (content.startsWith('#')) return line;
    const item = /^-(?:\s|$)/.test(content);
    while (sequences.length) {
      const column = sequences.at(-1);
      if (indent > column || (indent === column && item)) break;
      sequences.pop();
    }
    if (item && key === indent) sequences.push(indent);
    const pad = '  '.repeat(sequences.length);
    const entry = /^(?:(- +))?(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:[\]{}]+?):(?:\s+(.*)|$)/.exec(content);
    const column = indent + (entry?.[1]?.length || 0);
    const value = entry?.[2]?.trim() || '';
    key = entry && (!value || value.startsWith('#')) ? column : null;
    if (entry && BLOCK_SCALAR_RE.test(value)) scalar = { column, pad };
    // 旧版には数字だけのハッシュ ID も引用せず書かれている。先頭の 0 を含めて文字列で読む。
    const id = /^(\s*(?:- +)?uc_id:\s*)([0-9]{8}|[0-9]{12})(\s*(?:#.*)?)$/.exec(line);
    return pad + (id ? `${id[1]}"${id[2]}"${id[3]}` : line);
  }).join('\n');
  return parseYaml(normalized);
}

module.exports = { parseLegacyYaml };
