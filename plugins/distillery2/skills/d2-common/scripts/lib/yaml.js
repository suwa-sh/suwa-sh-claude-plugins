/**
 * yaml.js — 外部依存なしの YAML サブセット パーサ / シリアライザ
 *
 * distillery v1 の 2 つの yaml-parser.js (dist-spec 版と distillery-impl 版) の上位集合。
 * - ブロックスカラー (`|`, `|-`, `>`, `|2-` 等) と本文が "- " で始まるケース
 * - JSON (YAML 1.2 の部分集合) はそのまま JSON.parse
 * - flow 形式の配列 `[a, b]` とマップ `{a: 1, b: x}` (値の位置では複数行でも読める)
 * - 配列要素の先頭キーが入れ子オブジェクトになる `- key:\n    nested: v` (v1 では壊れていた形)
 *
 * distillery2 のスクリプトは全部これを使う。他プラグインから require しない (install cache は plugin 単位)。
 */
'use strict';

const BLOCK_SCALAR_RE = /^[|>](?:[1-9][-+]?|[-+][1-9]?)?$/;

function parseYaml(text) {
  if (/^[\s]*[\[{]/.test(text)) return JSON.parse(text);
  const lines = text.split(/\r\n?|\n/);
  const first = findNextNonEmpty(lines, 0);
  if (first < lines.length && isArrayItem(lines[first].trim())) return parseArray(lines, first, -1).value;
  return parseNode(lines, 0, -1).value;
}

function isArrayItem(content) { return content === '-' || content.startsWith('- '); }

const QUOTED_TOKEN = /^(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*')/;

function* unquotedCharacters(text, flowDepth = 0) {
  let tokenStart = true;
  let quotedToken = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) continue;
    if (tokenStart && (ch === '"' || ch === "'")) {
      const quoted = QUOTED_TOKEN.exec(text.slice(i));
      if (!quoted) throw new Error(`引用が閉じていない YAML の値: ${text}`);
      i += quoted[0].length - 1;
      quotedToken = true;
      tokenStart = false;
      continue;
    }
    yield { ch, i, flowDepth };
    if (tokenStart && (ch === '[' || ch === '{')) {
      flowDepth++;
      continue;
    }
    if (flowDepth && (ch === ']' || ch === '}')) flowDepth--;
    tokenStart = flowDepth > 0 && (ch === ',' || (ch === ':' && (quotedToken || /\s/.test(text[i + 1] || ' '))));
    quotedToken = false;
  }
}

function stripComment(text) {
  for (const { ch, i } of unquotedCharacters(text)) {
    if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i).trimEnd();
  }
  return text;
}

function mappingColon(text, flow = false) {
  if (!text.startsWith('"') && !text.startsWith("'")) {
    const idx = text.search(/:(?=\s|$)|(?:^|\s)#/);
    return text[idx] === ':' ? idx : -1;
  }
  // 引用したキーの内部にあるコロンを区切りにしない。二重引用のエスケープと単一引用の重ね書きも飛ばす。
  const quotedKey = QUOTED_TOKEN.exec(text);
  if (!quotedKey) return -1;
  const separator = /^\s*:/.exec(text.slice(quotedKey[0].length));
  if (!separator) return -1;
  const idx = quotedKey[0].length + separator[0].length - 1;
  return flow || /\s/.test(text[idx + 1] || ' ') ? idx : -1;
}

function isFlow(value) { return value.startsWith('[') || value.startsWith('{'); }

function parseFlowLines(lines, start, parentIndent, firstValue) {
  let text = firstValue;
  let i = start;
  while (true) {
    for (const { ch, flowDepth } of unquotedCharacters(text)) {
      if (flowDepth === 1 && (ch === ']' || ch === '}')) return { value: parseValue(text), nextIdx: i };
    }
    const next = findNextNonEmpty(lines, i);
    if (next >= lines.length || lines[next].search(/\S/) <= parentIndent) {
      throw new Error(`閉じていない YAML の配列またはマップ: ${firstValue}`);
    }
    text += ' ' + stripComment(lines[next].trim());
    i = next + 1;
  }
}

function parseNode(lines, startIdx, parentIndent) {
  let i = startIdx;
  const result = {};
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.replace(/\s+$/, '');
    if (trimmed === '' || trimmed.trimStart().startsWith('#')) { i++; continue; }
    const indent = line.search(/\S/);
    if (indent <= parentIndent) break;
    const content = trimmed.trimStart();
    if (isArrayItem(content)) break;
    const colonIdx = mappingColon(content);
    if (colonIdx !== -1) {
      const key = unquoteKey(content.slice(0, colonIdx).trim());
      const rawValue = stripComment(content.slice(colonIdx + 1).trim());
      if (isFlow(rawValue)) {
        const flow = parseFlowLines(lines, i + 1, indent, rawValue);
        result[key] = flow.value; i = flow.nextIdx; continue;
      }
      if (BLOCK_SCALAR_RE.test(rawValue)) {
        const scalar = parseBlockScalar(lines, i + 1, indent, rawValue);
        result[key] = scalar.value; i = scalar.nextIdx; continue;
      }
      if (rawValue === '') {
        const nextLineIdx = findNextNonEmpty(lines, i + 1);
        if (nextLineIdx < lines.length) {
          const nextIndent = lines[nextLineIdx].search(/\S/);
          if (nextIndent >= indent && isArrayItem(lines[nextLineIdx].trim())) {
            const arr = parseArray(lines, nextLineIdx, nextIndent - 1);
            result[key] = arr.value; i = arr.nextIdx; continue;
          }
          if (nextIndent > indent) {
            const nextContent = stripComment(lines[nextLineIdx].trim());
            if (isFlow(nextContent)) {
              const flow = parseFlowLines(lines, nextLineIdx + 1, indent, nextContent);
              result[key] = flow.value; i = flow.nextIdx; continue;
            }
            const child = parseNode(lines, i + 1, indent);
            result[key] = child.value; i = child.nextIdx; continue;
          }
        }
        result[key] = null;
        i++; continue;
      }
      result[key] = parseValue(rawValue);
      i++; continue;
    }
    i++;
  }
  return { value: result, nextIdx: i };
}

function parseArray(lines, startIdx, parentIndent) {
  let i = startIdx;
  const arr = [];
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.replace(/\s+$/, '');
    if (trimmed === '' || trimmed.trimStart().startsWith('#')) { i++; continue; }
    const indent = line.search(/\S/);
    if (indent <= parentIndent) break;
    const content = trimmed.trimStart();
    if (!isArrayItem(content)) break;
    const rawItem = content.slice(2).trim();
    const itemContent = rawItem.startsWith('#') ? '' : rawItem;
    const itemIndent = indent;
    const keyCol = itemIndent + 2;

    const colonIdx = isFlow(itemContent) ? -1 : mappingColon(itemContent);
    if (colonIdx !== -1) {
      const obj = {};
      const k = unquoteKey(itemContent.slice(0, colonIdx).trim());
      const v = stripComment(itemContent.slice(colonIdx + 1).trim());
      if (BLOCK_SCALAR_RE.test(v)) {
        const scalar = parseBlockScalar(lines, i + 1, keyCol, v);
        obj[k] = scalar.value;
        i = scalar.nextIdx - 1;
      } else if (isFlow(v)) {
        const flow = parseFlowLines(lines, i + 1, keyCol, v);
        obj[k] = flow.value;
        i = flow.nextIdx - 1;
      } else if (v === '') {
        const nextLineIdx = findNextNonEmpty(lines, i + 1);
        if (nextLineIdx < lines.length && lines[nextLineIdx].search(/\S/) > itemIndent) {
          const nextIndent = lines[nextLineIdx].search(/\S/);
          const nextContent = lines[nextLineIdx].trim();
          if (isArrayItem(nextContent) && nextIndent >= keyCol) {
            const sub = parseArray(lines, nextLineIdx, itemIndent);
            obj[k] = sub.value;
            const rest = parseNode(lines, sub.nextIdx, itemIndent);
            Object.assign(obj, rest.value);
            arr.push(obj); i = rest.nextIdx; continue;
          }
          if (nextIndent > keyCol) {
            if (isFlow(nextContent)) {
              const flow = parseFlowLines(lines, nextLineIdx + 1, keyCol, stripComment(nextContent));
              const rest = parseNode(lines, flow.nextIdx, itemIndent);
              obj[k] = flow.value;
              Object.assign(obj, rest.value);
              arr.push(obj); i = rest.nextIdx; continue;
            }
            // `- key:` の入れ子オブジェクト。キー列より深い行が本体、キー列の行は兄弟キー
            const nested = parseNode(lines, i + 1, keyCol);
            obj[k] = nested.value;
            const rest = parseNode(lines, nested.nextIdx, itemIndent);
            Object.assign(obj, rest.value);
            arr.push(obj); i = rest.nextIdx; continue;
          }
          obj[k] = null;
          const rest = parseNode(lines, i + 1, itemIndent);
          Object.assign(obj, rest.value);
          arr.push(obj); i = rest.nextIdx; continue;
        }
        obj[k] = null;
      } else {
        obj[k] = parseValue(v);
      }
      const rest = parseNode(lines, i + 1, itemIndent);
      Object.assign(obj, rest.value);
      arr.push(obj); i = rest.nextIdx; continue;
    }
    const scalar = stripComment(itemContent);
    if (isFlow(scalar)) {
      const flow = parseFlowLines(lines, i + 1, itemIndent, scalar);
      arr.push(flow.value); i = flow.nextIdx; continue;
    }
    if (BLOCK_SCALAR_RE.test(scalar)) {
      const block = parseBlockScalar(lines, i + 1, itemIndent, scalar);
      arr.push(block.value); i = block.nextIdx; continue;
    }
    if (itemContent === '') {
      // `-` 単独: 次行以降が要素本体
      const nextLineIdx = findNextNonEmpty(lines, i + 1);
      if (nextLineIdx < lines.length && lines[nextLineIdx].search(/\S/) > itemIndent) {
        const nextContent = lines[nextLineIdx].trim();
        if (isArrayItem(nextContent)) { const sub = parseArray(lines, nextLineIdx, itemIndent); arr.push(sub.value); i = sub.nextIdx; continue; }
        if (isFlow(nextContent)) {
          const flow = parseFlowLines(lines, nextLineIdx + 1, itemIndent, stripComment(nextContent));
          arr.push(flow.value); i = flow.nextIdx; continue;
        }
        const child = parseNode(lines, i + 1, itemIndent); arr.push(child.value); i = child.nextIdx; continue;
      }
      arr.push(null); i++; continue;
    }
    arr.push(parseValue(itemContent));
    i++;
  }
  return { value: arr, nextIdx: i };
}

function parseBlockScalar(lines, startIdx, parentIndent, indicator) {
  let i = startIdx;
  const raw = [];
  const offset = indicator.match(/[1-9]/);
  let baseIndent = offset ? parentIndent + Number(offset[0]) : null;
  while (i < lines.length) {
    const line = lines[i];
    if (line === '' && i === lines.length - 1) break;
    const indent = line.search(/\S/);
    if (indent !== -1) {
      if (indent <= parentIndent || (baseIndent !== null && indent < baseIndent)) break;
      if (baseIndent === null) baseIndent = indent;
    }
    raw.push(indent === -1 && baseIndent === null ? '' : line.slice(baseIndent));
    i++;
  }
  const last = raw.findLastIndex(line => line !== '');
  const hasBreak = startIdx + last < lines.length - 1;
  const fold = indicator.startsWith('>');
  let value = '';
  for (let j = 0; j <= last; j++) {
    value += raw[j];
    if (j === last) break;
    if (!fold || !raw[j] || /^\s/.test(raw[j])) { value += '\n'; continue; }
    let next = j + 1;
    while (next <= last && raw[next] === '') next++;
    if (/^\s/.test(raw[next])) value += '\n';
    else if (next === j + 1) value += ' ';
  }
  if (!indicator.includes('-') && last >= 0 && hasBreak) value += '\n';
  if (indicator.includes('+')) {
    const blankCount = raw.length - last - 1;
    value += '\n'.repeat(blankCount);
  }
  return { value, nextIdx: i };
}

function parseValue(str) {
  str = stripComment(str);
  if (str === '' || /^(null|Null|NULL|~)$/.test(str)) return null;
  if (str === '[]') return [];
  if (str === '{}') return {};
  if (/^(true|True|TRUE)$/.test(str)) return true;
  if (/^(false|False|FALSE)$/.test(str)) return false;
  if (/^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?$/.test(str) ||
      /^0(?:x[0-9a-fA-F]+|o[0-7]+|b[01]+)$/.test(str)) return Number(str);
  if (isQuotedString(str)) return unquote(str);
  if (str.startsWith('[') && str.endsWith(']')) {
    const inner = str.slice(1, -1).trim();
    if (inner === '') return [];
    return splitFlow(inner).map(s => parseValue(s.trim()));
  }
  if (str.startsWith('{') && str.endsWith('}')) {
    const inner = str.slice(1, -1).trim();
    const obj = {};
    if (inner === '') return obj;
    for (const part of splitFlow(inner)) {
      const entry = part.trimStart();
      const idx = mappingColon(entry, true);
      if (idx < 0) throw new Error(`未対応の YAML の flow マップの要素: ${entry}`);
      obj[unquoteKey(entry.slice(0, idx).trim())] = parseValue(entry.slice(idx + 1).trim());
    }
    return obj;
  }
  if (isFlow(str) || isArrayItem(str) || /^[&*!]/.test(str) || /^[-+]?\.(?:inf|nan)$/i.test(str)) {
    throw new Error(`未対応の YAML の値: ${str}`);
  }
  return str;
}

function splitFlow(inner) {
  const parts = [];
  let start = 0;
  for (const { ch, i, flowDepth } of unquotedCharacters(inner, 1)) {
    if (ch === ',' && flowDepth === 1) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  if (inner.slice(start).trim() !== '') parts.push(inner.slice(start));
  return parts;
}

function isQuotedString(s) {
  return s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")));
}
function unquote(s) {
  if (s.startsWith('"')) return JSON.parse(s);
  return s.slice(1, -1).replace(/''/g, "'");
}
function unquoteKey(k) { return isQuotedString(k) ? unquote(k) : k; }

function findNextNonEmpty(lines, startIdx) {
  let i = startIdx;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (t !== '' && !t.startsWith('#')) return i;
    i++;
  }
  return i;
}

// ---------------------------------------------------------------------------
// シリアライザ (parseYaml で読み戻せる範囲に限定)
// ---------------------------------------------------------------------------

function isScalar(v) { return v === null || ['string', 'number', 'boolean'].includes(typeof v); }

function scalarText(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  // YAML 1.1 の読み手 (PyYAML の safe_load、js-yaml の既定) が文字列以外に読む形も囲う: 日付・時刻、yes/no/on/off、大文字の真偽値と null、
  // 16 進・8 進・指数・符号付き・区切り付きの数、.inf/.nan (bundle の日付が無引用で出た。0.3.0 の実地確認)
  const needsQuote = s === '' || /^(true|false|null|~|\[\]|\{\})$/i.test(s) || /^-?[0-9]+(\.[0-9]+)?$/.test(s)
    || /^(y|n|yes|no|on|off)$/i.test(s) || /^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}/.test(s)
    || /^[-+]?(0x[0-9a-f_]+|0o?[0-7_]+|0b[01_]+|[0-9][0-9_]*(\.[0-9_]*)?(e[-+]?[0-9]+)?|\.[0-9]+(e[-+]?[0-9]+)?|\.(inf|nan))$/i.test(s)
    || /[:#\[\]{}]|^[-|>'"&*!%@`?]|^\s|\s$/.test(s) || s.includes('\n') || s.startsWith('- ');
  return needsQuote ? JSON.stringify(s) : s;
}

function stringifyYaml(value, indent = 0) {
  if (isScalar(value)) return scalarText(value);
  if (Array.isArray(value)) return value.length ? arrayLines(value, indent).join('\n') : '[]';
  const lines = objectLines(value, indent);
  return lines.length ? lines.join('\n') : '{}';
}

function objectLines(obj, indent) {
  const pad = ' '.repeat(indent);
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    const key = scalarText(k) === k ? k : JSON.stringify(k);
    if (isScalar(v)) out.push(`${pad}${key}: ${scalarText(v)}`);
    else if (Array.isArray(v)) { if (!v.length) out.push(`${pad}${key}: []`); else { out.push(`${pad}${key}:`); out.push(...arrayLines(v, indent + 2)); } }
    else if (!Object.keys(v).length) out.push(`${pad}${key}: {}`);
    else { out.push(`${pad}${key}:`); out.push(...objectLines(v, indent + 2)); }
  }
  return out;
}

function arrayLines(arr, indent) {
  const pad = ' '.repeat(indent);
  const out = [];
  for (const v of arr) {
    if (isScalar(v)) { out.push(`${pad}- ${scalarText(v)}`); continue; }
    if (Array.isArray(v)) {
      out.push(v.length ? `${pad}-` : `${pad}- []`);
      out.push(...arrayLines(v, indent + 2));
      continue;
    }
    const lines = objectLines(v, indent + 2);
    if (!lines.length) { out.push(`${pad}- {}`); continue; }
    out.push(`${pad}- ${lines[0].trimStart()}`);
    out.push(...lines.slice(1));
  }
  return out;
}

module.exports = { parseYaml, stringifyYaml, parseValue, parseNode, parseArray, findNextNonEmpty, isQuotedString, BLOCK_SCALAR_RE };
