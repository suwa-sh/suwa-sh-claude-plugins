'use strict';

const { parseYaml, BLOCK_SCALAR_RE } = require('../../../d2-common/scripts/lib/yaml');

function stripInlineComment(value) {
  let quote = null;
  for (let i = 0; i < value.length; i++) {
    const token = value[i];
    const previous = value[i - 1];
    if (quote) {
      if ((quote === '"' && token === '\\') || (quote === "'" && token === "'" && value[i + 1] === "'")) i++;
      else if (token === quote) quote = null;
    } else if (token === '#' && (i === 0 || /\s/.test(previous))) {
      return value.slice(0, i).trimEnd();
    } else if ((token === '"' || token === "'") && (i === 0 || /[\s[{:,-]/.test(previous))) {
      quote = token;
    }
  }
  return value;
}

// 同じ列から始まるシーケンスだけを字下げする。ブロックスカラーの本文は構文として見ない。
function parseLegacyYaml(text) {
  // 共通の読み取りは本文の先頭にあるコメント形の行を飛ばす。本文内の印だけ一時的に置き換える。
  let marker = '\uE000';
  while (text.includes(marker)) marker += '\uE000';
  const sequences = [];
  let key = null;
  let scalar = null;
  const normalized = text.split('\n').map((line) => {
    if (!line.trim()) return line;
    const indent = line.search(/\S/);
    if (scalar && indent > scalar.column) {
      return scalar.pad + (line[indent] === '#' ? line.slice(0, indent) + marker + line.slice(indent) : line);
    }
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
    const value = stripInlineComment(entry?.[2]?.trim() || '');
    key = entry && !value ? column : null;
    if (entry && BLOCK_SCALAR_RE.test(value)) scalar = { column, pad };
    // 旧版には数字だけのハッシュ ID も引用せず書かれている。先頭の 0 を含めて文字列で読む。
    const id = /^(\s*(?:- +)?uc_id:\s*)([0-9]{8}|[0-9]{12})(\s*(?:#.*)?)$/.exec(line);
    if (!id && entry?.[2] && value !== entry[2].trim()) {
      const heading = line.slice(0, indent + entry[0].length - entry[2].length);
      return pad + (heading + value).trimEnd();
    }
    return pad + (id ? `${id[1]}"${id[2]}"${id[3]}` : line);
  }).join('\n');
  const restore = (value) => {
    if (typeof value === 'string') return value.replaceAll(marker, '');
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) value[key] = restore(value[key]);
    }
    return value;
  };
  const parsed = parseYaml(normalized);
  return normalized.includes(marker) ? restore(parsed) : parsed;
}

module.exports = { parseLegacyYaml };
