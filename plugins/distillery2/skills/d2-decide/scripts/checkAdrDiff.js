#!/usr/bin/env node
'use strict';
/**
 * checkAdrDiff.js — 1 回の決定の直しの中で、足した決定の記録が、同じ直しの中で置き換えられていないかを確かめる
 *
 *   node checkAdrDiff.js <adr-dir> --base <直しを始める前の commit> [--cwd <repo>]
 *
 * 決定の差分は、課題ごとに決定の記録を 1 本足す。1 本しか持てない決定 (機械チェック・ティア構成など) に課題が重なると、
 * 課題ごとに丸ごと置き換えることになり、1 回の直しの中で 0006 → 0015 → 0016 → 0018 のように置き換えが連なる。
 * 途中の記録は、足した直後に無効になる記録で、読む人には直しの経過しか伝えない。
 * 1 回の直しの中では、同じ決定への変更を、その直しで足した 1 本にまとめる。
 *
 * 見るもの: <base> から後に足した決定の記録 (commit 済みと、まだ commit していないもの) のうち、status が superseded のもの。
 * <base> より前からある記録が置き換えられるのは、正しい置き換えなので数えない。
 *
 *   node checkAdrDiff.js --result <決定の直しの結果ファイル> --handoff <その担当の引き継ぎファイル>
 *     決定の直しの結果ファイルの形と、決定の直しが生む基盤の作業が基盤への課題になっているかを確かめる (課題ごとの派遣の受理。担当も、終える前に同じコマンドで確かめる)。
 *     結果ファイルの形 (d2-decide/references/feedback.md「手順 7: 結果ファイル」と同じ):
 *       status          applied | blocked (必須)
 *       reason          1 行の文 (必須)
 *       targets         applied のとき必須。足した・書き足した決定の記録と、置き換えた旧い記録、直した非機能グレード表のパスの配列 (1 件以上)
 *       foundation_work applied のとき必須。[{what, issue}] (基盤の作業が無ければ空の配列)
 *       reason_kind     blocked のとき必須。plugin | scope
 *     結果ファイル (status: applied) の foundation_work の issue がすべて、
 *     引き継ぎファイルの upstream_issues に、戻し先 (target_step) が foundation で blocking: true の課題としてあること。
 *     引き継ぎファイルの止める基盤への課題も、すべて foundation_work に載っていること。
 *     実行設定に出ない基盤の作業 (道具の設定・版の固定など) は、実行設定の差の検査 (configDrift.js) が拾えない。
 *     担当が報告の本文にだけ書くと、基盤の直しが始まらない。出力: JSON 1 行 {ok, errors}。終了コード: 0 よい / 1 形か対応が足りない / 2 ファイルが無い・読めない
 *   node checkAdrDiff.js --help   使い方を出す (exit 0)
 *
 * 出力: JSON 1 行 {ok, added, violations}
 *   added       <base> から後に足した決定の記録 (リポ相対)
 *   violations  [{file, superseded_by}] 足した直しの中で置き換えられた記録
 * 終了コード: 0 よい / 1 置き換えが連なっている / 2 使い方・git の誤り
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const USAGE = [
  'Usage:',
  '  node checkAdrDiff.js <adr-dir> --base <直しを始める前の commit> [--cwd <repo>]',
  '      この直しで足した決定の記録が、同じ直しの中で置き換えられていないか。出力 {ok, added, violations}。exit 0 よい / 1 置き換えが連なっている / 2 使い方・git の誤り',
  '  node checkAdrDiff.js --result <決定の直しの結果ファイル> --handoff <その担当の引き継ぎファイル> [--cwd <repo>]',
  '      結果ファイルの形と、foundation_work の issue と引き継ぎファイルの止める基盤への課題が対応するか。出力 {ok, errors}。exit 0 よい / 1 足りない / 2 ファイルが無い・読めない',
  '      結果ファイル (JSON): {"status": "applied" | "blocked", "reason": "<1 行>", "targets": ["<パス>", ...], "foundation_work": [{"what": "<作業>", "issue": "<引き継ぎファイルの upstream_issues の id>"}], "reason_kind": "plugin" | "scope"}',
  '      applied は targets (1 件以上) と foundation_work (無ければ []) が必須。blocked は reason_kind が必須',
].join('\n');

function parseArgs(argv) {
  const o = { cwd: process.cwd(), dir: null, base: null, result: null, handoff: null, help: argv.includes('--help') || argv.includes('-h') };
  if (o.help) return o;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--base') o.base = next();
    else if (a === '--result') o.result = next();
    else if (a === '--handoff') o.handoff = next();
    else if (a.startsWith('--')) throw new Error(`Unknown arg: ${a}`);
    else if (!o.dir) o.dir = a;
    else throw new Error(`余分な引数: ${a}`);
  }
  if (o.result || o.handoff) {
    if (!o.result || !o.handoff || o.dir || o.base) throw new Error('Usage: checkAdrDiff.js --result <結果ファイル> --handoff <引き継ぎファイル>');
    return o;
  }
  if (!o.dir) throw new Error('Usage: checkAdrDiff.js <adr-dir> --base <commit> [--cwd <repo>]');
  if (!/^[0-9A-Za-z][0-9A-Za-z._/~^-]*$/.test(String(o.base || ''))) throw new Error('--base <直しを始める前の commit> が要る');
  return o;
}

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} が失敗: ${String(r.stderr).trim()}`);
  return r.stdout.split('\n').filter(Boolean);
}

/** front matter の 1 行の値 (引用符を外す)。無ければ null */
function fmValue(text, key) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!fm) return null;
  const m = new RegExp(`^${key}:\\s*["']?([^"'\\n#]+?)["']?\\s*(?:#.*)?$`, 'm').exec(fm[1]);
  return m ? m[1].trim() : null;
}

function run(o) {
  const dir = o.dir.replace(/\/+$/, '');
  const isAdr = (f) => /(^|\/)\d{4}-[^/]+\.md$/.test(f);
  // <base> から後に足したもの: commit 済み (作業ツリーとの差で、まだ commit していない追跡済みも入る) と、未追跡
  const added = [...new Set([
    ...git(o.cwd, ['diff', '--name-only', '--diff-filter=A', o.base, '--', dir]),
    ...git(o.cwd, ['ls-files', '-o', '--exclude-standard', '--', dir]),
  ])].filter(isAdr).filter((f) => fs.existsSync(path.join(o.cwd, f))).sort();
  const violations = [];
  for (const f of added) {
    const text = fs.readFileSync(path.join(o.cwd, f), 'utf8');
    if (String(fmValue(text, 'status')).toLowerCase() === 'superseded') violations.push({ file: f, superseded_by: fmValue(text, 'superseded_by') });
  }
  return { ok: violations.length === 0, added, violations };
}

/** 決定の直しの結果ファイルの基盤の作業が、引き継ぎファイルの基盤への課題になっているか */
function checkResult(o) {
  const load = (f, what) => {
    if (!fs.existsSync(f)) throw new Error(`${what}が無い: ${f}`);
    const text = fs.readFileSync(f, 'utf8');
    return /\.ya?ml$/.test(f) ? require('../../d2-common/scripts/lib/yaml').parseYaml(text) : JSON.parse(text);
  };
  const result = load(path.resolve(o.cwd, o.result), '結果ファイル') || {};
  const handoff = load(path.resolve(o.cwd, o.handoff), '引き継ぎファイル') || {};
  // 結果ファイルの形 (手引きの「手順 7: 結果ファイル」と同じ)。進行役は、このファイルで分岐する
  const errors = [];
  const text = (v) => typeof v === 'string' && v.trim() !== '';
  if (typeof result !== 'object' || Array.isArray(result)) return { ok: false, errors: ['結果ファイルは JSON のオブジェクト 1 つにする'] };
  if (!['applied', 'blocked'].includes(result.status)) return { ok: false, errors: [`結果ファイルの status は applied か blocked: ${JSON.stringify(result.status === undefined ? null : result.status)}`] };
  if (!text(result.reason)) errors.push('結果ファイルに reason (1 行の文) が無い');
  if (result.status === 'blocked') {
    if (!['plugin', 'scope'].includes(result.reason_kind)) errors.push(`結果ファイルの reason_kind は plugin か scope (blocked のとき必須): ${JSON.stringify(result.reason_kind === undefined ? null : result.reason_kind)}`);
    return { ok: errors.length === 0, errors };
  }
  if (!Array.isArray(result.targets) || !result.targets.length || !result.targets.every(text)) errors.push('結果ファイルの targets は、足した・書き足した決定の記録 (と、置き換えた旧い記録・直した非機能グレード表) のパスの配列 (1 件以上)');
  const work = result.foundation_work;
  if (!Array.isArray(work)) return { ok: false, errors: [...errors, '結果ファイルに foundation_work が無い (この決定に合わせて基盤で要る作業の一覧。無ければ空の配列を書く)'] };
  const filed = new Map((handoff.upstream_issues || []).filter((u) => u && u.target_step === 'foundation').map((u) => [u.id, u]));
  const listed = new Set(work.map((w) => w?.issue));
  work.forEach((w, i) => {
    if (!w || !String(w.what || '').trim()) errors.push(`foundation_work[${i}]: what (基盤で要る作業) が要る`);
    if (!w || !w.issue) errors.push(`foundation_work[${i}]: issue (引き継ぎファイルの課題の id) が要る`);
    else if (!filed.has(w.issue)) errors.push(`foundation_work[${i}]: 引き継ぎファイルの upstream_issues に、戻し先が foundation の課題 ${w.issue} が無い (基盤で要る作業は、報告の本文だけに書かず、基盤への課題にする)`);
    else if (filed.get(w.issue).blocking !== true) errors.push(`foundation_work[${i}]: 基盤への課題 ${w.issue} は blocking: true が要る (決定を確定する前に基盤の直しが要る)`);
  });
  for (const [id, issue] of filed) {
    if (issue.blocking === true && !listed.has(id)) errors.push(`foundation_work に止める基盤への課題 ${id} が無い (引き継ぎファイルの blocking: true の課題をすべて載せる)`);
  }
  return { ok: errors.length === 0, errors };
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); console.error(USAGE); return 2; }
  if (o.help) { console.log(USAGE); return 0; }
  if (o.result) {
    let c;
    try { c = checkResult(o); } catch (e) { console.error(`checkAdrDiff: ${e.message}`); return 2; }
    console.log(JSON.stringify(c));
    return c.ok ? 0 : 1;
  }
  let r;
  try { r = run(o); } catch (e) { console.error(`checkAdrDiff: ${e.message}`); return 2; }
  console.log(JSON.stringify(r));
  if (!r.ok) console.error(`この直しで足した決定の記録が、同じ直しの中で置き換えられている: ${r.violations.map((v) => `${v.file} → ${v.superseded_by || '?'}`).join(', ')}。同じ決定への変更は、この直しで足した 1 本にまとめる (置き換えた側に中身を寄せ、置き換えられた側を消す)`);
  return r.ok ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseArgs, run, fmValue, checkResult, USAGE };
