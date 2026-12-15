#!/usr/bin/env node
/**
 * resumeAfterUpstream.js — 上流 (要求・決定・基盤) で止めた機能を、上流を直した後の main の上に写し直す (0.3.0)
 *
 * 機能の作業を捨てずに、止めたときの feature の変更を新しい main の上へ 3 方向で統合して 1 commit にし、影響する段から続ける。
 * merge commit も rebase も使わない (main マージの squash の検査は feature に merge commit が無いことを求め、basis は commit の ID を使う)。
 *
 * CLI (結果は JSON 1 行):
 *   node resumeAfterUpstream.js run <root> <slug> [--override-limit] [--co-author "<attribution の値>"]
 *     前提: 作業ツリーが clean、今の branch が main、feature/<slug> の run の最後の止まりが blocked_on_upstream で、その課題ファイルがすべて main から消えている (反映か取り下げ)
 *     出力: {slug, reason, from_stage, conflicts, diffs, regenerated, regenerate_failed, stale, counted, overlap, resumes, limit, base_head, from_head, commit}
 *       resumes は、回数に数える写し直しの数 (今回を含む)。counted が false の載せ直しは数えない (下の --reason main-advanced)
 *   node resumeAfterUpstream.js run <root> <slug> --reason main-advanced [--override-limit] [--co-author "<attribution の値>"]
 *     main が進んだことを理由にした入口 (0.5.0。PR で取り込む前に、ほかの取り込みで main が進んだとき)。止めた課題が無くても回せる。処理の中身は同じ。
 *     前提: 作業ツリーが clean、今の branch が main、手元の main が feature/<slug> の有効な base_head より先に進んでいる、上流で止めた機能ではない。
 *     続きの段は、衝突したパスと古くなった生成物の段・まだ終わっていない段の最も早いもの。どれも無ければ deliver (main マージをやり直す。ゲートは main マージ 1 が全段を回し直す)。
 *     古くなった生成物は、基にした上流 (要求・決定・契約) の内容が、載せ直しの前後で変わったものだけ (commit の ID が変わっただけでは古いとしない。
 *     載せ直すと機能の変更が 1 commit にまとまり、機能が変えた上流のフォルダの commit の ID は必ず変わる)。
 *     古くなった生成物があれば (基にした要求・決定・契約の内容が main で変わった)、実装がその変更に合うかを確かめ直すので、実装の記録でも続きの段は tier (人レビューの承認も退避する)。
 *     機能の一覧 (use-cases.yaml) の、この機能の行 (status と tiers を除く) を main が変えていたら、続きの段は scenario (仕様・受入基準の割り当てが変わった)。
 *     衝突しなくても、機能が変えたファイルを main も変えていたら (overlap)、組み合わせた結果を確かめ直すので、続きの段は verify より後にならない (検証と人レビューをやり直す)。
 *     衝突が無く、機能が変えたファイルに main の差分が掛からない載せ直し (counted: false) は、写し直しの回数に数えない (上限に達していても回せる)。
 *     完了の記録 (deliver の done) は退避されるので、載せ直した後の commit の ID で作り直す。途中で止まった続きは --reason を付けなくても同じ理由で終わる
 *   node resumeAfterUpstream.js check-diffs <runDir> --handoff <引き継ぎファイル> [--handoff ...] [--stage scenario|contract|tier|integrate] [--tier <id>]
 *     最後の写し直しの差分ファイル (統合できなかった機能側の変更) を担当が扱ったかを確かめる。--stage (と --tier) はその段 (とティア) が受け持つ差分だけを見る
 *     (段ごとの受理。受け持ちは差分のパスの最も早い段)。全件は全担当の引き継ぎファイルを渡して確かめる: 引き継ぎファイルの resume_diffs に全件あり、
 *     applied は差分の追加行 (空白を詰めて比べる) がすべて where のファイルにあり、dropped は理由がある。出力 {ok, errors[], applied, dropped}
 *
 * 写し直しの段 (処理の記録 .distillery/logs/resume-<slug>.json に段ごとに残し、途中で止まったら最初の終わっていない段から続ける):
 *   2 古い feature を refs/distillery2/paused/<slug>/<ts> に控える
 *   3 git merge-tree --write-tree --name-only -z --merge-base <有効な base_head> <main_sha> feature/<slug>
 *   4 一時の index に tree を読み、衝突したパスと作り直せる生成物を main の側に置き換えて write-tree (衝突の印が残れば止まる)。
 *     上流の段の決めたことの記録 (.distillery/decisions.jsonl。追記だけ) が衝突したら、衝突に数えず、両方の行を残す
 *   5 commit-tree -p <main_sha> → feature を付け替える (main が進んでいたら main_sha を更新して 3 から) → feature に切り替える
 *   6 衝突したパスごとに機能側の差分を <run>/resume/<n>/ に保存する
 *   7 生成物を作り直す (機能が変えていた生成物だけ)。衝突したファイルを入力にする生成物の作り直しが落ちたら、止めずに出力を main の側へ戻して進む
 *     (regenerate_failed に残す。機能側の入力は差分で担当に渡るので、差分を反映する段が作り直す)
 *   8 続きの段を決める (課題の resume_from・戻し先・止めた段・衝突したパスの段・古くなった生成物の段の最も早いもの)
 *   9 続きの段以降の done とレビューの置き場を退避し、resumed_after_upstream を記録して commit (main が進んでいたら止まる)
 *
 * 途中で止まったら (exit 1)、人が原因を直して同じコマンドを回すと続きから終わる。付け替えの後 (5 より後) に人が直してよいのは、
 * 処理の記録の conflicts に載ったファイルだけ (続きの commit に入る)。ほかの追跡済みの変更は commit に混ぜずに止まる
 *
 * 終了コード: 0 成功 / 1 失敗 (理由は JSON の error。処理の記録は残る) / 2 使い方の誤り / 3 写し直しの回数の上限 (何も変えない)
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const runState = require('./lib/runState');
const { parseHeader, check: basisCheck, excludeSpecs } = require('./lib/basis');

const SKILLS_ROOT = path.resolve(__dirname, '..', '..');
const STEPS = [2, 3, 4, 5, 6, 7, 8, 9];
const SUBJECT_COMMIT = (slug) => `impl(${slug}): resume after upstream`;
// 9 の commit に入れる置き場 (機能の run のほか、作り直す生成物の置き場すべて。lib/generators.js の outputs と揃える)
const COMMIT_PATHS = ['docs', 'contracts', 'apps', 'packages', 'features', '.dependency-cruiser.cjs', 'scripts/check.mjs', '.githooks', '.distillery/distillery2.lock.json', '.distillery/config.yaml'];
/** commit に入れるパス。ティアのフォルダは実行設定から引く (apps/ の下とは限らない。0.5.0) */
const commitPaths = (tiers, layout = null) => [...new Set([...COMMIT_PATHS, ...tierTopDirs(tiers), ...scenarioTopDirs(layout)])];
const SUBJECT_RECORDS = (slug) => `impl(${slug}): resume records`;
// 写し直しの理由 (処理の記録と resumed_after_upstream に残す)。upstream = 上流で止めた課題が消えた / main_advanced = 取り込む前に main が進んだ (0.5.0)
const REASON_UPSTREAM = 'upstream';
const REASON_MAIN = 'main_advanced';
// 追記だけの記録 (行の順に意味が無い JSON Lines)。両方が足していたら、main の行の後に、機能の側だけにある行を足す
const APPEND_ONLY = ['.distillery/decisions.jsonl'];

// 作り直せる生成物の表は lib/generators.js が正本 (一括チェックの generate と同じ表)。
// 表に入るのは distillery2 が作るものだけ。契約テスト・移行ファイル・契約からのコードは担当が書くファイルなので、
// 写し直しでも普通のファイルとして統合する (衝突しなければ機能の側が残り、衝突すれば機能側の差分を担当に渡す。main の側で黙って置き換えない。0.5.0)
const { GENERATORS: REGENERABLE, generatorsFor } = require('./lib/generators');
const { loadTiers, tierOfPath, tierTopDirs } = require('./lib/tierPaths');
const { loadContractPaths } = require('./lib/contractPaths');
const { loadScenarios, isScenarioPath, isStepPath, scenarioTopDirs } = require('./lib/scenarios');

class Fail extends Error { constructor(msg, code = 1, extra = {}) { super(msg); this.code = code; this.extra = extra; } }

function git(root, args, { allowFail = false, env = null, input = null, raw = false } = {}) {
  const r = spawnSync('git', args, { cwd: root, encoding: raw ? 'buffer' : 'utf8', env: env ? { ...process.env, ...env } : process.env, input, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) throw new Fail(`git ${args.join(' ')} が失敗: ${String(r.stderr || '').trim()}`);
  return { ok: r.status === 0, status: r.status, out: raw ? r.stdout : String(r.stdout || '').replace(/\n$/, ''), err: String(r.stderr || '').trim() };
}
const revParse = (root, ref) => { const r = git(root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`], { allowFail: true }); return r.ok ? r.out : null; };
const existsAt = (root, rev, p) => git(root, ['cat-file', '-e', `${rev}:${p}`], { allowFail: true }).ok;
const showAt = (root, rev, p) => { const r = git(root, ['show', `${rev}:${p}`], { allowFail: true }); return r.ok ? r.out : null; };
const currentBranch = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).out;
function trackedDirty(root) {
  return git(root, ['status', '--porcelain=v1', '--untracked-files=no']).out.split('\n').filter(Boolean);
}
function stamp() { return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); }

function eventsAt(root, rev, slug) {
  const text = showAt(root, rev, `.distillery/runs/${slug}/events.jsonl`);
  return text ? text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

function journalPath(root, slug) { return path.join(root, '.distillery', 'logs', `resume-${slug}.json`); }
/** 処理の記録を読む。無ければ null。あるのに読めなければ止まる (新しい写し直しとして始めると、済んだ段をもう一度行う) */
function readJournal(p) {
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { throw new Fail(`写し直しの処理の記録が読めない (${e.message})。人が git の状態と照らして直すか消す: ${p}`); }
}
/** 処理の記録を書く。一時ファイルに書いてから rename する (書く途中で止まっても、前の記録か新しい記録のどちらかが残る) */
function writeJournal(p, j) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

/**
 * パス → 続きの段 (機能の中でそのパスを書く担当の段。dataflow.yaml の write-set に揃える)。
 * step 定義と Cucumber の support は scaffold も骨格を書くが、写し直しでは結合 (integrate) に渡す (scaffold は red を前提にするので、実装の済んだ機能では回し直せない)。
 * シナリオ・step 定義・support の置き場は実行設定の testing.scenarios から引く (layout。lib/scenarios.js。null なら既定の features/ 配下)。
 * 契約テストと移行ファイルの置き場も実行設定から引く (contractPaths。lib/contractPaths.js。設定に無い種類は、そのファイルが無いものとして扱う)
 */
function stageOfPath(p, tiers = null, layout = null, contractPaths = null) {
  if (isScenarioPath(layout, p)) return 'scenario';
  if (/^contracts\//.test(p) || p === 'docs/requirements/use-cases.yaml' || (contractPaths && (contractPaths.isContractTest(p) || contractPaths.isMigration(p)))) return 'contract';
  if (isStepPath(layout, p)) return 'integrate';
  return 'tier';
}
/**
 * 古くなった生成物のパス → 続きの段。そのパスを書く段 (stageOfPath) と同じ。実装の記録 (docs/as-built/) も tier になる:
 * 古いと判定するのは、基にした上流 (要求・決定・契約) の内容が main で変わったときだけで、実装がその変更に合うかは確かめ直すまで分からない
 * (実装の記録だけを作り直して、前の実装と人レビューの承認のまま取り込まない)
 */
function stageOfStale(p, tiers = null, layout = null, contractPaths = null) {
  return stageOfPath(p, tiers, layout, contractPaths);
}
function earliest(stages) {
  const idx = stages.filter(Boolean).map((s) => runState.STAGES.indexOf(s)).filter((i) => i >= 0);
  return idx.length ? runState.STAGES[Math.min(...idx)] : null;
}
const isRegenerable = (p, table) => table.some((e) => e.outputs.some((re) => re.test(p)));

/**
 * merge-tree の -z の出力を読む: <tree>\0<衝突したパス>\0...\0\0 の後に、情報の記録 <N>\0<パス×N>\0<種類>\0<文>\0 が続く。
 * 種類が CONFLICT で始まる記録のパスはすべて衝突したパスに入れる (rename/delete の旧名は 1 つ目の欄に出ないので、記録から拾う)。
 * 記録ごとのパスの組 (rename の旧名と新名) を groups に返す (差分ファイルの単位)
 */
function parseMergeTree(buf) {
  const parts = buf.toString('utf8').split('\0');
  const tree = parts[0];
  let i = 1;
  const first = [];
  while (i < parts.length && parts[i] !== '') first.push(parts[i++]);
  i++;
  const groups = [];
  while (i < parts.length) {
    const n = Number(parts[i]);
    if (!Number.isInteger(n) || n < 1) break;
    const paths = parts.slice(i + 1, i + 1 + n);
    const type = parts[i + 1 + n] || '';
    i += n + 3;
    if (type.startsWith('CONFLICT')) groups.push({ type, paths });
  }
  const all = new Set(first);
  for (const g of groups) for (const p of g.paths) all.add(p);
  for (const p of first) if (!groups.some((g) => g.paths.includes(p))) groups.push({ type: 'CONFLICT', paths: [p] });
  // 同じパスを持つ記録はまとめる (rename/delete と内容の衝突が同じ新名に出るなど。差分ファイルは 1 つ)
  const merged = [];
  for (const g of groups) {
    const hit = merged.filter((m) => m.paths.some((p) => g.paths.includes(p)));
    const into = hit[0] || { types: [], paths: [] };
    for (const h of hit.slice(1)) { into.types.push(...h.types); into.paths.push(...h.paths); merged.splice(merged.indexOf(h), 1); }
    into.types.push(g.type);
    for (const p of g.paths) if (!into.paths.includes(p)) into.paths.push(p);
    if (!hit.length) merged.push(into);
  }
  return { tree, conflicts: [...all].sort(), groups: merged.map((m) => ({ type: [...new Set(m.types)].join(', '), paths: m.paths })) };
}

function lsTree(root, rev) {
  return git(root, ['ls-tree', '-r', '-z', '--full-tree', rev], { raw: true }).out.toString('utf8').split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t');
    const [mode, , sha] = l.slice(0, tab).split(' ');
    return { mode, sha, path: l.slice(tab + 1) };
  });
}

// ---- 段 ----

function step3(ctx, j) {
  const r = git(ctx.root, ['merge-tree', '--write-tree', '--name-only', '-z', '--merge-base', j.base_head, j.main_sha, j.old_head], { allowFail: true, raw: true });
  if (r.status !== 0 && r.status !== 1) throw new Fail(`git merge-tree が失敗 (exit ${r.status}): ${r.err}`);
  const m = parseMergeTree(r.out);
  const runPrefix = `.distillery/runs/${ctx.slug}/`;
  const inRun = m.conflicts.filter((p) => p.startsWith(runPrefix));
  if (inRun.length) throw new Fail(`機能の run の記録が main 側と衝突した (main が進行中の run を変えている。写し直さずに止める): ${inRun.join(', ')}`);
  j.merge_tree = m.tree;
  // 追記だけの記録は、衝突に数えず 4 で両方の行を残す (担当の書き込み範囲に無いので、差分を渡す相手がいない)
  j.merged_logs = m.conflicts.filter((p) => APPEND_ONLY.includes(p));
  j.conflict_groups = m.groups.filter((g) => !g.paths.every((p) => isRegenerable(p, ctx.table) || APPEND_ONLY.includes(p)));
  j.conflicts = [...new Set(j.conflict_groups.flatMap((g) => g.paths))].sort();
  j.regenerable_conflicts = m.conflicts.filter((p) => isRegenerable(p, ctx.table));
  // 回数に数えるか: main が進んだだけの載せ直しで、衝突が無く、機能が変えたファイルに main の差分が掛からないものは数えない
  j.overlap = overlapOf(ctx, j.base_head, j.main_sha, j.old_head);
  j.counted = !(j.reason === REASON_MAIN && !j.conflicts.length && !j.overlap.length);
}

/**
 * 機能が変えたファイルのうち、main の側でも変わったもの (分岐元から見て、両方が同じパスを変えた)。
 * 作り直せる生成物・追記だけの記録は数えない (どちらも、両方が変えるのがふつうで、写し直しが機械で片付ける)。
 * 機能の一覧 (use-cases.yaml) も数えない: 取り込みのたびに、どの機能も自分の行の status を書き換える (main マージの手順 3)。
 * ファイルの単位で見ると、ほかの機能が取り込まれるたびに重なる。この機能の行を main が変えたかは ucEntryMoved が行の単位で見る
 * (行が衝突したときは、衝突として別に数える)
 */
const UC_LIST = 'docs/requirements/use-cases.yaml';
function overlapOf(ctx, base, mainSha, featureHead) {
  const names = (to) => git(ctx.root, ['diff', '--name-only', '--no-renames', '-z', base, to]).out.split('\0').filter(Boolean);
  const onMain = new Set(names(mainSha));
  return names(featureHead).filter((p) => onMain.has(p) && p !== UC_LIST && !isRegenerable(p, ctx.table) && !APPEND_ONLY.includes(p)).sort();
}

/** 生成物の基準 (basis) に出る上流のフォルダ */
const UPSTREAM_DIRS = { requirements: 'docs/requirements', adr: 'docs/adr', contracts: 'contracts' };

/**
 * 機能の一覧 (docs/requirements/use-cases.yaml) の、この機能の行を main が変えたか (分岐元と main を比べる)。
 * 一覧は基準 (basis) の比較から外してある (取り込みのたびに status が書き換わる) ので、ここで行の単位で見る。
 * status (取り込みで変わる) と tiers (機能の契約の段が書き戻す) は比べない。仕様・受入基準の割り当てなど、ほかの欄が変われば true。
 * 読めないとき・行が片方にしか無いときも true (分からないものは、変わったものとして扱う)。どちらにも一覧が無ければ false
 */
function ucEntryMoved(ctx, base, mainSha) {
  const { parseYaml } = require('./lib/yaml');
  const entry = (rev) => {
    const text = showAt(ctx.root, rev, 'docs/requirements/use-cases.yaml');
    if (text === null) return null;
    const doc = parseYaml(text);
    const uc = ((doc && doc.use_cases) || []).find((u) => u && u.slug === ctx.slug);
    if (!uc) return null;
    const { status, tiers, ...rest } = uc;
    return JSON.stringify(rest, Object.keys(rest).sort());
  };
  try { return entry(base) !== entry(mainSha); } catch { return true; }
}

/** 入口の前に (何も変えずに)、この載せ直しが回数に数えるものかを見る。衝突の有無は merge-tree で読む (ref と作業ツリーは変えない) */
function wouldCount(ctx, base, mainSha, featureHead) {
  const r = git(ctx.root, ['merge-tree', '--write-tree', '--name-only', '-z', '--merge-base', base, mainSha, featureHead], { allowFail: true, raw: true });
  if (r.status !== 0 && r.status !== 1) return true;
  const conflicts = parseMergeTree(r.out).conflicts.filter((p) => !isRegenerable(p, ctx.table) && !APPEND_ONLY.includes(p));
  if (conflicts.length || overlapOf(ctx, base, mainSha, featureHead).length || ucEntryMoved(ctx, base, mainSha)) return true;
  // main が上流 (要求・決定・契約) の内容を変えていたら、機能の生成物が古くなって実装まで戻ることがある (8 の判定)。
  // 入口では生成物ごとの基準までは読まない: 上流のどれかが変わっていれば、数えるものとして扱う (上限に達していれば人に返す)
  return Object.entries(UPSTREAM_DIRS).some(([name, dir]) => !git(ctx.root, ['diff', '--quiet', base, mainSha, '--', dir, ...excludeSpecs(dir, name)], { allowFail: true }).ok);
}

function step4(ctx, j) {
  const idx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-resume-')), 'index');
  const env = { GIT_INDEX_FILE: idx };
  try {
    git(ctx.root, ['read-tree', j.merge_tree], { env });
    const mainEntries = new Map(lsTree(ctx.root, j.main_sha).map((e) => [e.path, e]));
    const treePaths = lsTree(ctx.root, j.merge_tree).map((e) => e.path);
    const replace = new Set(j.conflicts);
    for (const p of [...treePaths, ...mainEntries.keys()]) if (isRegenerable(p, ctx.table)) replace.add(p);
    for (const p of [...replace].sort()) {
      const m = mainEntries.get(p);
      if (m) git(ctx.root, ['update-index', '--add', '--cacheinfo', `${m.mode},${m.sha},${p}`], { env });
      else git(ctx.root, ['update-index', '--force-remove', '--', p], { env });
    }
    for (const p of j.merged_logs || []) {
      const lines = (rev) => (showAt(ctx.root, rev, p) || '').split('\n').filter(Boolean);
      const mainLines = lines(j.main_sha);
      const seen = new Set(mainLines);
      const merged = [...mainLines, ...lines(j.old_head).filter((l) => !seen.has(l))];
      const blob = git(ctx.root, ['hash-object', '-w', '--stdin'], { input: `${merged.join('\n')}\n` }).out;
      git(ctx.root, ['update-index', '--add', '--cacheinfo', `100644,${blob},${p}`], { env });
    }
    j.tree = git(ctx.root, ['write-tree'], { env }).out;
  } finally { fs.rmSync(path.dirname(idx), { recursive: true, force: true }); }
  const marks = git(ctx.root, ['grep', '-I', '-l', '-E', '^(<<<<<<<|>>>>>>>) ', j.tree], { allowFail: true });
  if (marks.ok && marks.out) throw new Fail(`写し直した tree に衝突の印が残っている: ${marks.out.split('\n').map((l) => l.replace(/^[^:]+:/, '')).join(', ')}`);
  const featureChanged = git(ctx.root, ['diff', '--name-only', '-z', j.base_head, j.old_head]).out.split('\0').filter(Boolean);
  // 機能が生成物か、その入力を変えていた項目を作り直す (main の側を採った生成物に、機能側の入力の変更を反映する)
  const hit = (e, p) => e.outputs.some((re) => re.test(p)) || (e.inputs || []).some((re) => re.test(p));
  j.regenerate = ctx.table.filter((e) => featureChanged.some((p) => hit(e, p)) || j.regenerable_conflicts.some((p) => hit(e, p))).map((e) => e.id);
}

function step5(ctx, j, journal) {
  if (j.new_commit && revParse(ctx.root, `refs/heads/feature/${ctx.slug}`) === j.new_commit) return null; // 付け替えの後に止まった
  const msg = [SUBJECT_COMMIT(ctx.slug), '', `写し直し ${j.resume_no} 回目: ${j.old_head} の変更を ${j.main_sha} の上へ統合した。衝突 ${j.conflicts.length} 件は main の側を採り、機能側の差分を担当に渡す`];
  if (ctx.coAuthor) msg.push('', `Co-Authored-By: ${ctx.coAuthor}`);
  j.new_commit = git(ctx.root, ['commit-tree', j.tree, '-p', j.main_sha, '-F', '-'], { input: msg.join('\n') + '\n' }).out;
  writeJournal(journal, j);
  const mainNow = revParse(ctx.root, 'main');
  if (mainNow !== j.main_sha) return 'main-moved';
  git(ctx.root, ['update-ref', '-m', 'distillery2: resume after upstream', `refs/heads/feature/${ctx.slug}`, j.new_commit, j.old_head]);
  return null;
}

function switchToFeature(ctx) {
  if (currentBranch(ctx.root) === `feature/${ctx.slug}`) return;
  const dirty = trackedDirty(ctx.root);
  if (dirty.length) throw new Fail(`feature に切り替えられない (追跡済みの変更がある): ${dirty.join(', ')}`);
  git(ctx.root, ['switch', `feature/${ctx.slug}`]);
}

function step6(ctx, j) {
  const dir = path.join(ctx.runDir, 'resume', String(j.resume_no));
  fs.rmSync(dir, { recursive: true, force: true });
  j.diffs = [];
  for (const g of j.conflict_groups) {
    const d = git(ctx.root, ['diff', '-M', j.base_head, j.old_head, '--', ...g.paths]).out;
    if (!d.trim()) continue;
    const name = `${g.paths[0].replace(/[\\/]/g, '__')}.diff`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), d + '\n');
    j.diffs.push({ diff: path.relative(ctx.root, path.join(dir, name)).split(path.sep).join('/'), paths: g.paths, type: g.type });
  }
}

function step7(ctx, j) {
  j.regenerated = [];
  j.regenerate_failed = [];
  for (const e of ctx.table.filter((x) => j.regenerate.includes(x.id))) {
    if (e.needs && !fs.existsSync(path.join(ctx.root, e.needs))) continue;
    let failed = null;
    for (const c of e.gen) {
      const args = c.map((a) => a.replace('<skills>', SKILLS_ROOT));
      const r = spawnSync(process.execPath, args, { cwd: ctx.root, encoding: 'utf8' });
      if (r.status === 0) continue;
      failed = `node ${args.join(' ')}: ${String(r.stderr || r.stdout || '').trim().slice(-600)}`;
      break;
    }
    if (!failed) { j.regenerated.push(e.id); continue; }
    // 衝突して main の側を採ったファイルが入力なら、機能側の入力 (差分で担当に渡す分) が欠けているための失敗なので止めない。
    // 出力は main の側に戻し (作りかけを残さない)、差分を反映する段の担当が作り直す。入力が衝突していない失敗は今までどおり止まる
    const viaConflict = j.conflicts.some((p) => (e.inputs || []).some((re) => re.test(p)));
    if (!viaConflict) throw new Fail(`生成物の作り直しが失敗 (${e.id}): ${failed}`);
    restoreOutputs(ctx, e);
    j.regenerate_failed.push({ id: e.id, error: failed });
  }
}

/** 作り直しに失敗した項目の出力を、写し直した commit の中身 (main の側) に戻す。追跡していない作りかけは消す */
function restoreOutputs(ctx, e) {
  const isOut = (f) => e.outputs.some((re) => re.test(f));
  const tracked = trackedDirty(ctx.root).map((l) => l.slice(3).replace(/^.* -> /, '')).filter(isOut);
  if (tracked.length) git(ctx.root, ['checkout', 'HEAD', '--', ...tracked]);
  const untracked = git(ctx.root, ['ls-files', '--others', '--exclude-standard', '-z']).out.split('\0').filter(Boolean).filter(isOut);
  for (const f of untracked) fs.rmSync(path.join(ctx.root, f), { force: true });
}

function step8(ctx, j) {
  const st = runState.status(ctx.runDir);
  const fromIssues = j.issues.map((i) => i.resume_from === 'implementation' ? 'tier' : (i.resume_from || (i.target === 'requirements' ? 'scenario' : 'tier')));
  // 機能が作った生成物のうち、新しい上流から古くなったもの (basis の行を持つファイル)
  const stale = [];
  const changed = git(ctx.root, ['diff', '--name-only', '-z', j.base_head, j.old_head]).out.split('\0').filter(Boolean);
  const dirs = UPSTREAM_DIRS;
  // 上流のフォルダの内容が、載せ直しの前 (止めたときの feature) と今 (作り直した後の作業ツリー) で変わったか。
  // commit の ID では比べない: 載せ直すと機能の変更が 1 commit にまとまり、機能が変えた上流のフォルダ (契約など) を最後に変えた commit の ID は必ず変わる。
  // ID だけで古いとすると、main の変更が関係の無いファイルだけでも、実装の記録 (基準に契約の commit を持つ) が必ず古く見える
  const moved = {};
  const contentMoved = (name) => {
    if (!(name in moved)) moved[name] = dirs[name] ? !git(ctx.root, ['diff', '--quiet', j.old_head, '--', dirs[name], ...excludeSpecs(dirs[name], name)], { allowFail: true }).ok : false;
    return moved[name];
  };
  for (const p of changed) {
    const f = path.join(ctx.root, p);
    if (isRegenerable(p, ctx.table) || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    if (!parseHeader(fs.readFileSync(f, 'utf8').split('\n').slice(0, 10).join('\n'))) continue;
    const r = basisCheck(f, dirs, ctx.root);
    if (r && r.entries.some((e) => e.stale && contentMoved(e.name))) stale.push(p);
  }
  j.stale = stale;
  // 機能の一覧の、この機能の行 (仕様・受入基準の割り当てなど) を main が変えていたら、シナリオからやり直す (一覧は basis の比較の外なので、ここで見る)
  j.uc_entry_moved = ucEntryMoved(ctx, j.base_head, j.main_sha);
  // 上流の内容が変わって古くなった生成物がある載せ直し・機能の行が変わった載せ直しは、回数に数える (前の段まで戻るやり直し)
  if (stale.length || j.uc_entry_moved) j.counted = true;
  const candidates = [...fromIssues, ...j.conflicts.map((p) => stageOfPath(p, ctx.tiers, ctx.layout, ctx.contractPaths)), ...stale.map((p) => stageOfStale(p, ctx.tiers, ctx.layout, ctx.contractPaths))];
  // 衝突しなくても、機能が変えたファイルを main も変えていたら、組み合わせた結果は検証も人レビューもまだ見ていない: 検証からやり直す
  if ((j.overlap || []).length) candidates.push('verify');
  if (j.uc_entry_moved) candidates.push('scenario');
  if (st.next_stage) candidates.push(st.next_stage); // 止めた段 (まだ done でない段) より後からは始めない
  // main が進んだだけ (衝突も古い生成物も無く、全段が済んでいる) なら、main マージだけをやり直す
  j.from_stage = earliest(candidates) || (j.reason === REASON_MAIN ? 'deliver' : 'tier');
}

function step9(ctx, j) {
  const events = runState.readEvents(ctx.runDir);
  const last = [...events].reverse().find((e) => e.type === 'resumed_after_upstream');
  if (!(last && last.from_head === j.old_head)) {
    runState.invalidateFrom(ctx.runDir, j.from_stage, j.reason === REASON_MAIN ? `main が進んだので載せ直した (${j.resume_no} 回目)` : `上流の直しの後に写し直した (${j.resume_no} 回目)`, { reviews: true });
    runState.appendEvent(ctx.runDir, 'resumed_after_upstream', {
      ...(j.reason === REASON_MAIN ? { reason: REASON_MAIN } : {}),
      base_head: j.main_sha, from_head: j.old_head, from_stage: j.from_stage, paused_ref: j.paused_ref,
      issues: j.issues, conflicts: j.conflicts, diffs: j.diffs.map((d) => d.diff), diff_paths: Object.fromEntries(j.diffs.map((d) => [d.diff, d.paths])), regenerated: j.regenerated, stale: j.stale,
      ...((j.regenerate_failed || []).length ? { regenerate_failed: j.regenerate_failed } : {}),
      ...(j.counted === false ? { counted: false } : {}),
    });
  }
  if (revParse(ctx.root, 'main') !== j.main_sha) throw new Fail(`写し直しの途中で main が進んだ (${j.main_sha} → ${revParse(ctx.root, 'main')})。feature は付け替え済みなので止める: 人が main の変更を確かめる`);
  const paths = [`.distillery/runs/${ctx.slug}`, ...commitPaths(ctx.tiers, ctx.layout)].filter((p) => fs.existsSync(path.join(ctx.root, p)));
  git(ctx.root, ['add', '-A', '--', ...paths]);
  // 止まっている間に人が直した「衝突したファイル」も同じ commit に入れる (置き場が上の一覧の外でも。直していなければ何も足されない)
  const fixed = conflictEdits(ctx.root, j.conflicts);
  if (fixed.length) git(ctx.root, ['add', '-A', '--', ...fixed]);
  const msg = [SUBJECT_RECORDS(ctx.slug), '', `続きの段: ${j.from_stage}`];
  if (ctx.coAuthor) msg.push('', `Co-Authored-By: ${ctx.coAuthor}`);
  git(ctx.root, ['commit', '-q', '-F', '-'], { input: msg.join('\n') + '\n' });
  j.final_commit = revParse(ctx.root, 'HEAD');
  const left = trackedDirty(ctx.root);
  if (left.length) throw new Fail(`写し直しの commit の後に追跡済みの変更が残った (作り直した生成物の置き場が commit の対象に無い): ${left.join(', ')}`);
}

/** 衝突したファイルのうち、作業ツリーで変わっているもの (追跡していない新しいファイルも含む。人の手直し) */
function conflictEdits(root, conflicts) {
  if (!(conflicts || []).length) return [];
  const want = new Set(conflicts);
  return git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).out.split('\0').filter(Boolean).map((l) => l.slice(3)).filter((f) => want.has(f));
}

/** 処理の記録と git の状態を突き合わせる。9 の commit まで済んでいれば記録を片付けて結果を返す */
function reconcile(ctx, j, journal) {
  const tip = revParse(ctx.root, `refs/heads/feature/${ctx.slug}`);
  if (tip === j.old_head) { j.done_steps = j.done_steps.filter((s) => s < 5); return null; }
  if (j.new_commit && tip === j.new_commit) return null;
  const parent = tip ? revParse(ctx.root, `${tip}^`) : null;
  const done9 = parent && j.new_commit && parent === j.new_commit && eventsAt(ctx.root, tip, ctx.slug).some((e) => e.type === 'resumed_after_upstream' && e.from_head === j.old_head);
  if (done9) {
    // 9 の commit の後に止まった。commit の後に追跡済みの変更が残って止まった場合も、ここで同じ検査をしてから終える
    const left = trackedDirty(ctx.root);
    if (left.length) throw new Fail(`写し直しの commit の後に追跡済みの変更が残っている (作り直した生成物の置き場が commit の対象に無い): ${left.join(', ')}`);
    j.final_commit = tip; j.done_steps = STEPS.slice(); writeJournal(journal, j); return finish(ctx, j, journal);
  }
  throw new Fail(`写し直しの記録と git の状態が食い違う (feature の先端 ${tip} が old_head ${j.old_head}・new_commit ${j.new_commit}・その次の commit のどれでもない)。人が確かめる: ${path.relative(ctx.root, journal)}`);
}

function finish(ctx, j, journal) {
  fs.rmSync(journal, { force: true });
  return { slug: ctx.slug, reason: j.reason || REASON_UPSTREAM, from_stage: j.from_stage, conflicts: j.conflicts, diffs: j.diffs.map((d) => d.diff), regenerated: j.regenerated, regenerate_failed: j.regenerate_failed || [], stale: j.stale, counted: j.counted !== false, overlap: j.overlap || [], resumes: (j.counted_before || 0) + (j.counted !== false ? 1 : 0), limit: runState.MAX_RESUMES, base_head: j.main_sha, from_head: j.old_head, paused_ref: j.paused_ref, commit: j.final_commit };
}

/** stopAfter はテスト用: その段を行った直後 (処理の記録に段を足す前) に止まる。途中で落ちた起動を再現する */
function resume(rootArg, slug, { overrideLimit = false, coAuthor = null, table = null, stopAfter = null, reason = null } = {}) {
  const root = path.resolve(rootArg);
  if (!/^[a-z][a-z0-9-]*$/.test(String(slug || ''))) throw new Fail(`slug が不正: ${slug}`, 2);
  if (reason && reason !== 'main-advanced') throw new Fail(`--reason は main-advanced だけ: ${reason}`, 2);
  const mainAdvanced = reason === 'main-advanced';
  // ティアのフォルダは実行設定から引く (生成物の表・段の判定・commit するパス)
  const tiers = loadTiers(root);
  const layout = loadScenarios(root);
  if (!table) table = generatorsFor(tiers, layout);
  const ctx = { root, slug, table, tiers, layout, contractPaths: loadContractPaths(root), coAuthor, runDir: runState.runDirOf(root, slug) };
  const journal = journalPath(root, slug);
  let j = readJournal(journal);
  if (j) {
    const done = reconcile(ctx, j, journal);
    if (done) return done;
    // 付け替えの後から続けるとき、止まっている間に足された変更を写し直しの commit に混ぜない。
    // 残ってよいのは、写し直しの段が作るもの (機能の run の記録と、作り直す生成物) と、
    // 衝突して main の側を採ったファイルへの人の手直し (止まった原因を人が直す所。段 9 の commit に入れる) だけ
    if (j.done_steps.includes(5)) {
      const runPrefix = `.distillery/runs/${slug}/`;
      const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).out.split('\0').map((f) => f.trim()).filter(Boolean);
      const extra = [...trackedDirty(root).map((l) => l.slice(3).replace(/^.* -> /, '')), ...untracked].filter((f) => !f.startsWith(runPrefix) && !isRegenerable(f, table) && !(j.conflicts || []).includes(f));
      if (extra.length) throw new Fail(`写し直しの途中で、写し直しが作らない変更が作業ツリーに足されている (commit に混ぜない。人が退避するか戻す。衝突したファイル (処理の記録の conflicts) への手直しは残してよい): ${extra.join(', ')}`);
    }
  } else {
    const tip = revParse(root, `refs/heads/feature/${slug}`);
    if (!tip) throw new Fail(`feature/${slug} が無い`);
    if (currentBranch(root) !== 'main') throw new Fail(`main の上で回す (今は ${currentBranch(root)})`);
    const dirty = trackedDirty(root);
    if (dirty.length) throw new Fail(`作業ツリーに追跡済みの変更がある: ${dirty.join(', ')}`);
    // 未追跡のファイルも残さない: 段 9 の commit に混ざり、作り直しが落ちたときの後始末で、生成物の置き場にあるものは消える
    const stray = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).out.split('\0').map((f) => f.trim()).filter(Boolean);
    if (stray.length) throw new Fail(`作業ツリーに未追跡のファイルがある (写し直しの commit に混ぜない。人が commit するか退避する): ${stray.join(', ')}`);
    const events = eventsAt(root, tip, slug);
    const paused = runState.pausedEvent(events);
    // 入口は 2 つ: 上流で止めた機能 (止めた課題がすべて main から消えた) と、main が進んだ機能 (--reason main-advanced。止めた課題が無くても回せる)
    if (mainAdvanced && paused) throw new Fail(`feature/${slug} は上流で止まっている。止めた課題が main から消えてから、--reason を付けずに写し直す`);
    if (!mainAdvanced && !paused) throw new Fail(`feature/${slug} は上流で止まっていない`);
    // 回数: 数えるのは counted が false でない記録だけ。差分の置き場の番号 (resume_no) は、数えない載せ直しも含めた通し番号
    const total = events.filter((e) => e.type === 'resumed_after_upstream').length;
    const resumes = runState.countedResumes(events);
    const limitReached = resumes >= runState.MAX_RESUMES && !overrideLimit;
    const issues = runState.blockedIssues(paused);
    // 回避済みのプラグイン宛の課題 (main に残る) は、止めた課題に数えない
    const left = issues.filter((i) => runState.issueStillBlocks(showAt(root, 'main', `docs/feedback/${i.id}.md`)));
    if (left.length) throw new Fail(`止めた課題がまだ main に残っている (上流の差分で反映か取り下げをしてから): ${left.map((i) => i.id).join(', ')}`);
    const base = runState.effectiveBaseHead(events);
    if (!base) throw new Fail(`feature/${slug} の run に branch_started の base_head が無い`);
    const mainSha = revParse(root, 'main');
    if (mainAdvanced) {
      if (mainSha === base) throw new Fail(`main は feature/${slug} の分岐元 (${base}) から進んでいない (載せ直すものが無い。手元の main を origin/main へ早送りしてから回す)`);
      if (!git(root, ['merge-base', '--is-ancestor', base, mainSha], { allowFail: true }).ok) throw new Fail(`手元の main (${mainSha}) が feature/${slug} の分岐元 (${base}) の先に無い。人が確かめる`);
    }
    // 上限に達していても、回数に数えない載せ直し (main が進んだだけで、衝突も、機能が変えたファイルへの main の差分も無い) は回せる
    if (limitReached && !(mainAdvanced && !wouldCount(ctx, base, mainSha, tip))) throw new Fail(`写し直しが上限 (${runState.MAX_RESUMES} 回) に達した (${resumes} 回)。人に返す`, 3, { limit_reached: true });
    j = { slug, reason: mainAdvanced ? REASON_MAIN : REASON_UPSTREAM, main_sha: mainSha, old_head: tip, base_head: base, resume_no: total + 1, counted_before: resumes, issues, done_steps: [], started_at: new Date().toISOString() };
    writeJournal(journal, j);
  }
  for (;;) {
    const step = STEPS.find((s) => !j.done_steps.includes(s));
    if (step === undefined) break;
    if (step === 2) {
      j.paused_ref = j.paused_ref || `refs/distillery2/paused/${slug}/${stamp()}`;
      git(root, ['update-ref', j.paused_ref, j.old_head]);
    } else if (step === 3) step3(ctx, j);
    else if (step === 4) step4(ctx, j);
    else if (step === 5) {
      if (step5(ctx, j, journal) === 'main-moved') {
        j.main_sha = revParse(root, 'main');
        j.done_steps = j.done_steps.filter((s) => s < 3);
        writeJournal(journal, j);
        continue;
      }
      switchToFeature(ctx);
    } else {
      switchToFeature(ctx);
      if (step === 6) step6(ctx, j);
      else if (step === 7) step7(ctx, j);
      else if (step === 8) step8(ctx, j);
      else step9(ctx, j);
    }
    if (stopAfter === step) throw new Fail(`(テスト) ${step} の後で止めた`, 1, { stopped_after: step });
    j.done_steps.push(step);
    writeJournal(journal, j);
  }
  return finish(ctx, j, journal);
}

// ---- check-diffs ----

const squash = (s) => String(s).replace(/\s+/g, '');

/** 差分の追加行 (+ で始まり +++ でない行) を空白を詰めて返す (空になる行は除く) */
function addedLines(diffText) {
  return diffText.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => squash(l.slice(1))).filter(Boolean);
}

/** 差分を受け持つ段とティア (差分のパスのうち最も早い段。ティアはティアのフォルダの下のとき) */
function ownerOfDiff(paths, tiers = null, layout = null, contractPaths = null) {
  const stage = earliest(paths.map((p) => stageOfPath(p, tiers, layout, contractPaths))) || 'tier';
  const tier = paths.map((p) => tierOfPath(p, tiers)).find(Boolean);
  return { stage, tier: stage === 'tier' && tier ? tier : null };
}

/**
 * 最後の写し直しの差分を担当が扱ったかを確かめる。handoffFiles は 1 つ以上 (全件の確認は全担当の引き継ぎファイルを渡す)。
 * stage / tier を渡すと、その段 (とティア) が受け持つ差分だけを見る (段ごとの受理)
 */
function checkDiffs(runDirArg, handoffFiles, { stage = null, tier = null } = {}) {
  const runDir = path.resolve(runDirArg);
  const root = path.resolve(runDir, '..', '..', '..');
  const last = [...runState.readEvents(runDir)].reverse().find((e) => e.type === 'resumed_after_upstream');
  const all = last ? (last.diffs || []) : [];
  const tiers = loadTiers(root);
  const layout = loadScenarios(root);
  const contractPaths = loadContractPaths(root);
  const owner = (d) => ownerOfDiff((last.diff_paths || {})[d] || [], tiers, layout, contractPaths);
  const expected = all.filter((d) => (!stage || owner(d).stage === stage) && (!tier || owner(d).tier === tier));
  const { parseYaml } = require('./lib/yaml');
  const files = (Array.isArray(handoffFiles) ? handoffFiles : [handoffFiles]).filter(Boolean);
  if (!files.length) throw new Fail('--handoff <引き継ぎファイル> が要る', 2);
  const rows = [];
  for (const f of files) {
    if (!fs.existsSync(f)) throw new Fail(`引き継ぎファイルが無い: ${f}`, 2);
    const text = fs.readFileSync(f, 'utf8');
    const data = f.endsWith('.json') ? JSON.parse(text) : parseYaml(text);
    rows.push(...(Array.isArray(data && data.resume_diffs) ? data.resume_diffs : []));
  }
  const errors = [];
  let applied = 0;
  let dropped = 0;
  for (const d of expected) {
    const row = rows.find((r) => r && r.diff === d);
    if (!row) { errors.push(`resume_diffs に無い: ${d}`); continue; }
    if (row.result === 'dropped') {
      dropped++;
      if (!row.reason || !String(row.reason).trim()) errors.push(`dropped には理由が要る: ${d}`);
      continue;
    }
    if (row.result !== 'applied') { errors.push(`result は applied か dropped: ${d} (${row.result})`); continue; }
    applied++;
    const where = String(row.where || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!where.length) { errors.push(`applied には where (反映したファイル) が要る: ${d}`); continue; }
    const body = where.map((w) => (fs.existsSync(path.join(root, w)) ? squash(fs.readFileSync(path.join(root, w), 'utf8')) : '')).join('\n');
    const diffFile = path.join(root, d);
    const missing = fs.existsSync(diffFile) ? addedLines(fs.readFileSync(diffFile, 'utf8')).filter((l) => !body.includes(l)) : [`(差分ファイルが無い: ${d})`];
    if (missing.length) errors.push(`applied なのに差分の追加行が ${where.join(', ')} に無い (${d}): ${missing.slice(0, 5).join(' / ')}${missing.length > 5 ? ` ほか ${missing.length - 5} 行` : ''}`);
  }
  for (const r of rows) if (r && !all.includes(r.diff)) errors.push(`最後の写し直しの差分ではない: ${r.diff}`);
  return { ok: errors.length === 0, errors, applied, dropped, expected: expected.length, of_all: all.length };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const pos = [];
  const o = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--override-limit') o.overrideLimit = true;
    else if (rest[i] === '--co-author') o.coAuthor = rest[++i];
    else if (rest[i] === '--reason') o.reason = rest[++i];
    else if (rest[i] === '--handoff') (o.handoff = o.handoff || []).push(rest[++i]);
    else if (rest[i] === '--stage') o.stage = rest[++i];
    else if (rest[i] === '--tier') o.tier = rest[++i];
    else if (rest[i].startsWith('--')) throw new Fail(`不明な引数: ${rest[i]}`, 2);
    else pos.push(rest[i]);
  }
  if (cmd === 'run') {
    if (pos.length !== 2) throw new Fail('run <root> <slug> [--reason main-advanced] [--override-limit] [--co-author <値>]', 2);
    return { out: resume(pos[0], pos[1], o), code: 0 };
  }
  if (cmd === 'check-diffs') {
    if (pos.length !== 1) throw new Fail('check-diffs <runDir> --handoff <引き継ぎファイル> [--handoff ...] [--stage scenario|contract|tier|integrate] [--tier <id>]', 2);
    if (o.stage && !['scenario', 'contract', 'tier', 'integrate'].includes(o.stage)) throw new Fail(`--stage は scenario / contract / tier / integrate: ${o.stage}`, 2);
    const r = checkDiffs(pos[0], o.handoff, { stage: o.stage || null, tier: o.tier || null });
    return { out: r, code: r.ok ? 0 : 1 };
  }
  throw new Fail('resumeAfterUpstream.js run|check-diffs ...', 2);
}

if (require.main === module) {
  try {
    const { out, code } = main(process.argv.slice(2));
    console.log(JSON.stringify(out));
    process.exit(code);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: e.message, ...(e.extra || {}) }));
    process.exit(e instanceof Fail ? e.code : 1);
  }
}

module.exports = { resume, checkDiffs, parseMergeTree, stageOfPath, stageOfStale, overlapOf, isRegenerable, REGENERABLE, addedLines, journalPath, Fail };
