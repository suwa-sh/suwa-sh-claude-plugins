'use strict';
/**
 * glob.js — glob の読み手 (ここ 1 か所だけ)
 *
 * 決定の記録に書く glob (単体テスト・契約テスト・移行ファイル・シナリオの置き場・依存の向きの規則) を読む所は、すべてこの読み方を使う。
 * 決定の検査が受け付ける書き方と、後の検査が読める書き方を食い違わせない (受け付けたのに、後の検査がどのファイルにも当てられない、を無くす)。
 *
 * 対応する書き方 (決定の書式の文書 d2-decide/references/adr-format.md の「glob の書き方」と同じ):
 *   **      フォルダをまたいで、0 文字以上。`**` に `/` が続くときは、フォルダ 0 個以上 (`a/**` + `/b` は a/b にも a/x/y/b にも当たる)
 *   *       1 つの名前の中で、0 文字以上 (`/` をまたがない)
 *   {a,b}   並びのどれか (入れ子にできる。中に * と ** を書ける)。`,` の無い波括弧と、閉じていない波括弧は、文字として扱う
 *   ほか    その文字そのもの
 * 対応しない書き方 (globProblems が誤りにする): `?` (任意の 1 文字)・`[...]` (文字の集まり)・先頭の `!` (除外)・`\` (打ち消し)
 */

/** 波括弧の並び `{a,b}` の閉じ括弧の位置 (入れ子を数える)。対になる閉じ括弧が無ければ -1 */
function braceEnd(glob, start) {
  let depth = 0;
  for (let i = start; i < glob.length; i++) {
    if (glob[i] === '{') depth++;
    else if (glob[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** 波括弧の中身を、いちばん外側の `,` で分ける */
function braceParts(body) {
  const parts = [];
  let depth = 0, cur = '';
  for (const c of body) {
    if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    cur += c;
  }
  parts.push(cur);
  return parts;
}

/** glob の本体を正規表現の断片にする (先頭の ^ と末尾の $ は付けない) */
function globBody(glob) {
  const g = String(glob);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
        else { re += '.*'; i++; }
      } else re += '[^/]*';
    } else if (c === '{') {
      const end = braceEnd(g, i);
      const parts = end < 0 ? [] : braceParts(g.slice(i + 1, end));
      if (parts.length < 2) { re += '\\{'; continue; }
      re += `(?:${parts.map(globBody).join('|')})`;
      i = end;
    } else if ('.+?^${}()|[]\\'.includes(c)) re += `\\${c}`;
    else re += c;
  }
  return re;
}

/** glob の全体に当てる正規表現 (パスの先頭から末尾まで) */
function globToRe(glob) {
  return new RegExp(`^${globBody(glob)}$`);
}

/** glob の先頭から当てる正規表現の文字列 (その下のファイルすべてに当てる規則用。末尾を止めない) */
function globToPrefixSource(glob) {
  return `^${globBody(glob)}`;
}

/** 対応しない書き方の一覧 (無ければ空)。決定の検査が、読めない glob を受け付けないために使う */
function globProblems(glob) {
  const g = String(glob);
  const out = [];
  if (g.includes('?')) out.push('? (任意の 1 文字) は使えない');
  if (/[[\]]/.test(g)) out.push('[...] (文字の集まり) は使えない');
  if (g.startsWith('!')) out.push('先頭の ! (除外) は使えない');
  if (g.includes('\\')) out.push('\\ (打ち消し) は使えない');
  return out;
}

/** 使える書き方の説明 (誤りの文に添える) */
const GLOB_SYNTAX = '使えるのは ** (フォルダをまたぐ)・* (1 つの名前の中)・{a,b} (並びのどれか) だけ';

module.exports = { globBody, globToRe, globToPrefixSource, globProblems, GLOB_SYNTAX };
