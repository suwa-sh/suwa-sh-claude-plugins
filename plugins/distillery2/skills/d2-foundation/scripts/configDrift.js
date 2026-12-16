#!/usr/bin/env node
'use strict';
/**
 * configDrift.js — 決定の記録から実行設定を作り直したら、今の実行設定と変わるかを調べる (決定の差分の終わりに回す)
 *
 *   node configDrift.js [--cwd <repo>] [--adr docs/adr] [--contracts contracts/contracts.json]
 *                       [--config .distillery/config.yaml] [--file-issue [--chain-from <docs/feedback/<id>.md>]]
 *
 * 決定の差分が作り直すのは、開発ルールと依存の向きの検査の設定だけである。決定が、実行設定に出る欄
 * (コマンド・テスト用の DB・CI の準備・取り込みの方式など) を変えても、実行設定と、それを元に作った一括チェック・CI の定義は古いまま残る。
 * このスクリプトは、genConfig.js を一時の出力先 (.distillery/logs/config-drift/。git 管理外) に回し、今の実行設定と中身を比べる。
 * 今の実行設定は書き換えない (書き換えるのは、基盤の差分の進行役)。
 *
 * --file-issue を付けると、差があるときに基盤への課題 (docs/feedback/。戻し先 foundation) を 1 件書く。
 * 実行設定の差の課題が既にあれば書かずに、その課題を返す (回し直しても重ねない)。
 * 既にある課題の「変わる欄」が今の差と違えば、課題の題名と欄の一覧を今の差に書き換える (後から増えた差が、課題に載らないままにしない)。
 *
 * 出力: JSON 1 行 {changed, paths, issue, duplicate, updated}
 *   changed   差があるか
 *   paths     変わった欄 (例 ci.setup、tiers[backend-api].commands.unit)
 *   issue     基盤への課題ファイル (リポ相対)。--file-issue を付けて差があれば、必ず入る (今回書いたものか、既にあったもの)。
 *             --file-issue を付けないとき・差が無いときは null
 *   duplicate 課題が既にあって、今回は書かなかったら true (issue は既にあった課題)
 *   updated   既にあった課題の題名と「変わる欄」を、今の差に書き換えたら true
 * 終了コード: 0 調べた (差の有無は changed で見る) / 1 実行設定を作り直せない (理由は標準エラー) / 2 使い方の誤り
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml, stringifyYaml } = require('../../d2-common/scripts/lib/yaml');
const { fileDrafts } = require('../../d2-common/scripts/handoff');

const TMP_REL = path.join('.distillery', 'logs', 'config-drift');

function parseArgs(argv) {
  const o = { cwd: process.cwd(), adr: 'docs/adr', contracts: 'contracts/contracts.json', config: '.distillery/config.yaml', fileIssue: false, chainFrom: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--cwd') o.cwd = path.resolve(next());
    else if (a === '--adr') o.adr = next();
    else if (a === '--contracts') o.contracts = next();
    else if (a === '--config') o.config = next();
    else if (a === '--file-issue') o.fileIssue = true;
    else if (a === '--chain-from') o.chainFrom = next();
    else throw new Error(`Unknown arg: ${a}`);
  }
  if (o.chainFrom && !o.fileIssue) throw new Error('--chain-from は --file-issue と一緒に使う');
  return o;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** 一覧の項目が id を持つ表 (tiers・contracts) か */
const idList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => isObj(x) && typeof x.id === 'string');

/**
 * 2 つの設定の違う欄を、点でつないだ名前で返す。入れ子の表は中まで辿り、値と、id を持たない一覧 (手順の並びなど) はその欄ごと比べる。
 * id を持つ一覧 (tiers・contracts) は、id ごとに `tiers[<id>]` として辿る (並びだけの違いも欄として出す)
 */
function diffPaths(a, b, prefix = '') {
  if (isObj(a) && isObj(b)) {
    const out = [];
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      out.push(...diffPaths(a[k], b[k], prefix ? `${prefix}.${k}` : k));
    }
    return out;
  }
  if (idList(a) && idList(b)) {
    const out = [];
    const ids = [...new Set([...a.map((x) => x.id), ...b.map((x) => x.id)])];
    for (const id of ids) out.push(...diffPaths(a.find((x) => x.id === id), b.find((x) => x.id === id), `${prefix}[${id}]`));
    if (!out.length && JSON.stringify(a.map((x) => x.id)) !== JSON.stringify(b.map((x) => x.id))) out.push(prefix);
    return out;
  }
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b) ? [] : [prefix || '(全体)'];
}

function regenerate(o, sample) {
  const tmpDir = path.join(o.cwd, TMP_REL);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  const outRel = path.join(TMP_REL, 'config.yaml');
  const args = [path.join(__dirname, 'genConfig.js'), '--adr', o.adr, '--contracts', o.contracts, '--out', outRel, '--cwd', o.cwd];
  if (sample !== undefined) {
    if (typeof sample !== 'string') throw new Error('foundation_sample は kebab-case の slug');
    args.push('--sample', sample);
  }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const out = path.join(o.cwd, outRel);
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`実行設定を作り直せない (genConfig.js が exit ${r.status}): ${String(r.stderr || '').trim()}`);
  return out;
}

const LIST_HEAD = '変わる欄:\n\n';
const listOf = (paths) => paths.map((p) => `- \`${p}\``).join('\n');

/** 基盤への課題の中身 (引き継ぎファイルの upstream_issues と同じ形) */
function issueOf(paths) {
  const list = listOf(paths);
  return {
    id: 'config-drift',
    target_step: 'foundation',
    title: `決定の直しで実行設定が変わる: ${paths.slice(0, 3).join('、')}${paths.length > 3 ? ` ほか ${paths.length - 3} 件` : ''}`,
    detail: `決定の記録を直した結果、決定の記録から作り直した実行設定が、今の実行設定 (.distillery/config.yaml) と違う。決定の差分は開発ルールと依存の向きの検査の設定しか作り直さないので、実行設定と、それを元にしたもの (一括チェック・hook・CI の定義・道具の設定) が古いまま残っている。\n\n${LIST_HEAD}${list}`,
    evidence: 'd2-foundation/scripts/configDrift.js が、決定の記録から作り直した実行設定と今の実行設定を比べた結果',
    recommended_fix: '進行役が、実行設定と一括チェックを作り直す (基盤の手順 5 の 1 のスクリプト)。続けて基盤の担当が、変わった欄に合わせて、担当が作ったもの (CI の定義・hook の導入・道具の設定・テストの土台) を直す。変わった欄が担当の作ったものに影響しないと担当が判断したら、理由を報告に書く',
  };
}

function run(o) {
  const cur = path.resolve(o.cwd, o.config);
  if (!fs.existsSync(cur)) throw new Error(`今の実行設定が無い: ${o.config} (基盤の段の前では回さない)`);
  const current = parseYaml(fs.readFileSync(cur, 'utf8')) || {};
  const next = regenerate(o, current.foundation_sample);
  const paths = diffPaths(current, parseYaml(fs.readFileSync(next, 'utf8')) || {});
  const result = { changed: paths.length > 0, paths, issue: null, duplicate: false, updated: false };
  if (result.changed && o.fileIssue) {
    const chainFrom = o.chainFrom ? path.resolve(o.cwd, o.chainFrom) : null;
    const r = fileDrafts('config-drift.json', { step: 'decide', upstream_issues: [issueOf(paths)] }, { root: o.cwd, chainFrom });
    const rel = (p) => path.relative(o.cwd, p).split(path.sep).join('/');
    if (r.written.length) result.issue = rel(r.written[0]);
    else {
      // 既にある課題 (同じ名前か、同じ題名) を返す。手順は「差があれば課題がある」前提で進むので、課題の無い changed: true を返さない
      const existing = existingIssue(o.cwd, issueOf(paths).title);
      if (!existing) throw new Error('実行設定の差の課題を書けず、既にある課題も見つからない (docs/feedback/ を確かめる)');
      result.issue = rel(existing);
      result.duplicate = true;
      result.updated = refreshIssue(existing, paths);
    }
  }
  return result;
}

/**
 * 既にある課題の題名と「変わる欄」の一覧を、今の差に書き換える。変わっていなければ書かずに false。
 * 書き換えるのは、front matter の title と、本文の「変わる欄:」の下の一覧だけ (止まった印・連鎖の欄・ほかの節は残す)。
 * 一覧の形が見つからない課題 (手で書き換えたもの) は触らない
 */
function refreshIssue(file, paths) {
  const text = fs.readFileSync(file, 'utf8');
  const i = text.indexOf(LIST_HEAD);
  if (i < 0) return false;
  const start = i + LIST_HEAD.length;
  const rest = text.slice(start);
  const m = rest.match(/^(?:- `[^`\n]*`\n?)+/);
  if (!m) return false;
  const tail = rest.slice(m[0].length);
  let next = `${text.slice(0, start)}${listOf(paths)}${m[0].endsWith('\n') ? '\n' : ''}${tail}`;
  // 題名 (止まった印「止まった: 」が付いていれば残す)
  next = next.replace(/^title: .*$/m, (line) => {
    let cur = null;
    try { cur = String(parseYaml(line).title || ''); } catch { return line; }
    const held = /^止まった:\s*/.test(cur) ? '止まった: ' : '';
    return stringifyYaml({ title: `${held}${issueOf(paths).title}` }).trimEnd();
  });
  if (next === text) return false;
  fs.writeFileSync(file, next);
  return true;
}

/** 既にある実行設定の差の課題 (課題ファイルの名前の末尾か、題名が同じもの)。無ければ null。複数あれば新しいもの */
function existingIssue(cwd, title) {
  const dir = path.join(cwd, 'docs', 'feedback');
  if (!fs.existsSync(dir)) return null;
  const squash = (s) => String(s).replace(/\s+/g, '');
  const hits = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort().filter((n) => {
    if (n.endsWith('_decide_config-drift_config-drift.md')) return true;
    const m = fs.readFileSync(path.join(dir, n), 'utf8').match(/^---\n([\s\S]*?)\n---/);
    let fm = null;
    try { fm = m ? parseYaml(m[1]) : null; } catch { fm = null; }
    return Boolean(fm && fm.target_step === 'foundation' && squash(fm.title) === squash(title));
  });
  return hits.length ? path.join(dir, hits[hits.length - 1]) : null;
}

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  try { console.log(JSON.stringify(run(o))); return 0; }
  catch (e) { console.error(`configDrift: ${e.message}`); return e.code === 2 ? 2 : 1; }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { parseArgs, diffPaths, issueOf, existingIssue, refreshIssue, run };
