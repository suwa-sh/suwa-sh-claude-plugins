#!/usr/bin/env node
/**
 * reviewStep.js — 成果物の縦・横レビューを別系統のモデル (Codex) に 1 ラウンド回す。起動・待ち・回収までを 1 回の呼び出しで行う
 *
 * Usage:
 *   node reviewStep.js run --point <場所> --target <パス> [--target ...] [--run <機能の run>] [--cwd <repo>] [--round <n> --previous <前のラウンドの md>]
 *                       [--known <課題ファイル> ...] [--known-note <文> ...] [--recheck <観点 ID> ...] [--runner <codex-review-job.sh>] [--deadline <秒。既定 540>] [--poll <秒。既定 30>]
 *   node reviewStep.js prompt --point <場所> --target <パス> ... [--run <機能の run>] [--round ...] [--recheck <観点 ID> ...]   # 依頼文だけを書く (同じモデルで代わりにレビューするとき)
 *   node reviewStep.js summarize <round<k>.md> --point <場所> [--cwd <repo>] [--diff-base <rev>]   # 同じモデルで代わりにレビューした結果を、run と同じ基準で確かめて集計する
 *
 * 置き場は <場所の置き場>/<n>/ (0.3.0)。1 ラウンド目は新しい <n> (今ある最大 + 1 を排他的に作る)、2 ラウンド目からは --previous (前のラウンドの結果) の <n> に書く (前の結果を上書きしない)。
 * 上流は .distillery/reviews/<場所>。機能のレビューには --run <run> を渡し、<run>/reviews/<場所>[-<tier>] を使う。--out を渡した場合は正規の置き場と一致する必要がある。
 * --targets-file <一覧> [--prefix <前方一致>]: 対象を一覧のファイルから読む (1 行に 1 パス。最初の空行まで)。--prefix があれば、それで始まるパスだけを対象にする。
 *   実装のレビューで、検証役に渡す変更ファイルの一覧 (runState.js verify-list) からそのティアの分を対象にするために使う。--target と併用できる
 * --tier <ティアの id>: --prefix の代わり。そのティアのフォルダ (実行設定の tiers[].dir。設定が無ければ apps/<id>) で始まるパスだけを対象にする (0.5.0)。
 *   画面のティア (実行設定の tiers[].kind が frontend) では、共通の画面部品の置き場 (取り込み先) の下のパスも対象にする (機能が足した部品を、実装のレビューが見る)
 * --known: 課題にした指摘 (課題ファイル) を依頼文の「既知 (報告不要)」に載せる (課題にした既存の欠陥が次のラウンドで出直さない)。
 * --known-note: 課題ファイルの無い既知のこと (上流で止めている機能が持つ、まだ main に載っていない変更など) を、同じ「既知 (報告不要)」に 1 行で載せる。
 * --diff-base <rev>: 上流の直し (要求・決定・基盤の差分) のレビューで渡す。<rev> (直す前の main) との分かれ目から作業ツリーまでに変わったファイルを依頼文に載せ、
 *   指摘ごとに「この直しの差分に関わるか」(diff_related: yes | no) を書かせる。集計は、後回しにする指摘を機械で決める (postponed):
 *   レビュアーが no と書き、指摘の対象がこの直しで変わった箇所を指さず、重さが high / critical でない指摘だけ。ほかは、この直しの中で扱う (in_scope)。
 *   「変わった箇所を指す」の決め方 (ファイルが変わったかではなく、指す行で決める):
 *     - 対象が、変わったファイルの行を指す (`<パス>:<行>`・`<パス>:<行>-<行>`・`<パス>:<行>,<行>`) → その行が、変わった行の前後 3 行までに入るとき
 *     - 対象が、変わったファイルを行なしで指す → 指す。ただし、直しのたびに書き換わるファイル (人に見せる要約 _review-summary.md と、
 *       distillery2 が作り直す生成物 = 索引・開発ルール・入口の文書など。lib/generators.js の出力) は数えない
 *   観点の FAIL (has_fail) は、後回しの指摘だけによるものを数えない。最初の段と機能の中のレビューでは渡さない (全体を見る)
 * runner のロック (同じ workspace の別のジョブ) で起動できないときは、unavailable にせず締め切りまで待って起動し直す (ティアごとのレビューを順に回す)。
 *
 * 場所と観点は <skills>/d2-common/references/review-points.md の yaml の定義。
 * runner は toolbox プラグインの review-refute-loop の codex-review-job.sh (既定は ~/.claude/plugins/cache/ の最新版。--runner か D2_REVIEW_RUNNER で上書き)。
 * 進行役は Bash の timeout を 600000 ms にして呼ぶ。このスクリプトは --deadline (既定 540 秒) で切り上げて cancel する。
 *
 * 出力 (JSON 1 行): {status: reviewed|unavailable|timed_out|failed, point, round, dir, prompt, result_path, result?, perspectives{P1: PASS|CONCERN|FAIL}, findings, in_scope, postponed[], high_or_critical[], has_fail, unchecked?, diff_base?, waited_for_lock?, reason?}
 * result_path は正規の結果の置き場。result は実際に回収したファイル (形が崩れた場合は退避先)。
 *   in_scope: この中で扱う指摘の数 (findings - postponed)。postponed: 後回しにする指摘 (「指摘 N」。--diff-base が無ければ空)
 * 終了コード: 0 = reviewed / 4 = 未レビュー (unavailable・timed_out・failed) / 2 = 引数の誤り
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseYaml } = require('./lib/yaml');
const { loadTiers } = require('./lib/tierPaths');
const { isOutput } = require('./lib/generators');

const POINTS_DOC = path.join(__dirname, '..', 'references', 'review-points.md');
const FEATURE_POINTS = new Set(['scenario', 'contract', 'implementation', 'asbuilt']);

class Fail extends Error { constructor(msg, code = 2) { super(msg); this.code = code; } }

function loadPoints(doc = POINTS_DOC) {
  const m = fs.readFileSync(doc, 'utf8').match(/## 観点の定義\n+```yaml\n([\s\S]*?)\n```/);
  if (!m) throw new Fail(`観点の定義が無い: ${doc}`);
  return parseYaml(m[1]);
}

function perspectivesFor(point) {
  const points = loadPoints();
  const perspectives = points[point];
  if (!Array.isArray(perspectives) || !perspectives.length) throw new Fail(`場所の定義が無い: ${point} (${Object.keys(points).join(', ')})`);
  return perspectives;
}

/** ティアの種類 (実行設定の tiers[].kind)。設定が無い・読めない・ティアが無ければ null */
function tierKind(cwd, id) {
  try {
    const cfg = parseYaml(fs.readFileSync(path.join(cwd, '.distillery', 'config.yaml'), 'utf8')) || {};
    const t = (cfg.tiers || []).find((x) => x && String(x.id) === String(id));
    return t && t.kind ? String(t.kind) : null;
  } catch { return null; }
}

function parseArgs(argv) {
  const o = { targets: [], known: [], knownNotes: [], recheck: [], cwd: process.cwd(), round: 1, deadline: 540, poll: 30 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => { if (argv[i + 1] == null) throw new Fail(`${a} に値が要る`); return argv[++i]; };
    if (a === '--point') o.point = v();
    else if (a === '--target') o.targets.push(v());
    else if (a === '--targets-file') o.targetsFile = v();
    else if (a === '--prefix') o.prefix = v();
    else if (a === '--tier') o.tier = v();
    else if (a === '--known') o.known.push(v());
    else if (a === '--known-note') o.knownNotes.push(v());
    else if (a === '--recheck') o.recheck.push(v());
    else if (a === '--run') o.runDir = v();
    else if (a === '--out') o.out = v();
    else if (a === '--cwd') o.cwd = path.resolve(v());
    else if (a === '--round') o.round = Number(v());
    else if (a === '--previous') o.previous = v();
    else if (a === '--runner') o.runner = v();
    else if (a === '--deadline') o.deadline = Number(v());
    else if (a === '--poll') o.poll = Number(v());
    else if (a === '--diff-base') o.diffBase = v();
    else throw new Fail(`不明な引数: ${a}`);
  }
  if (o.tier) {
    if (o.prefix) throw new Fail('--tier と --prefix は一緒に使えない');
    const t = (loadTiers(o.cwd) || []).find((x) => x.id === o.tier);
    o.prefix = `${t ? t.dir : `apps/${o.tier}`}/`;
    if (tierKind(o.cwd, o.tier) === 'frontend') o.alsoPrefixes = [`${require('../../d2-foundation/scripts/importUi').UI_DIR}/`];
  }
  if (o.prefix && !o.targetsFile) throw new Fail('--prefix (--tier) は --targets-file と一緒に使う');
  if (o.targetsFile) {
    const f = path.resolve(o.cwd, o.targetsFile);
    if (!fs.existsSync(f)) throw new Fail(`--targets-file が無い: ${o.targetsFile}`);
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    const end = lines.indexOf('');
    const listed = (end < 0 ? lines : lines.slice(0, end)).map((l) => l.trim()).filter(Boolean).filter((l) => !o.prefix || l.startsWith(o.prefix) || (o.alsoPrefixes || []).some((p) => l.startsWith(p)));
    if (!listed.length) throw new Fail(`--targets-file に対象が無い: ${o.targetsFile}${o.prefix ? ` (--prefix ${o.prefix})` : ''}`);
    for (const t of listed) if (!o.targets.includes(t)) o.targets.push(t);
  }
  if (o.diffBase) { o.changed = changedFiles(o.cwd, o.diffBase); o.hunks = changedHunks(o.cwd, o.diffBase, o.changed); }
  if (!o.point || !o.targets.length) throw new Fail('--point と --target (か --targets-file) が要る');
  if (!(Number.isFinite(o.deadline) && o.deadline > 0) || !(Number.isFinite(o.poll) && o.poll > 0)) throw new Fail(`--deadline と --poll は正の数 (秒): ${o.deadline} / ${o.poll}`);
  if (!(Number.isInteger(o.round) && o.round >= 1)) throw new Fail(`--round は 1 以上の整数: ${o.round}`);
  if (o.round > 1 && !o.previous) throw new Fail('2 ラウンド目には --previous が要る');
  return o;
}

// この直しの差分に数えない置き場 (進行の記録。レビューの対象にならない)
const NOT_DIFF = [/^\.distillery\/(?:reviews|handoff|logs|runs)\//, /^\.distillery\/decisions\.jsonl$/, /^docs\/feedback\//];

/**
 * この直しで変わったファイル: <rev> と今の HEAD の分かれ目から作業ツリーまで (commit 済み・未 commit) と、無視されていない未追跡。
 * 進行の記録 (レビューの結果・引き継ぎファイル・課題ファイル) は数えない
 */
function changedFiles(cwd, rev) {
  const git = (args) => spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8' });
  const mb = git(['merge-base', rev, 'HEAD']);
  if (mb.status !== 0 || !mb.stdout.trim()) throw new Fail(`--diff-base の commit が見つからない (git のリポでないか、今の HEAD と分かれ目が無い): ${rev}`);
  const diff = git(['diff', '--no-renames', '--name-only', mb.stdout.trim(), '--']);
  const untracked = git(['ls-files', '--others', '--exclude-standard']);
  const all = `${diff.stdout || ''}\n${untracked.stdout || ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  return [...new Set(all)].filter((p) => !NOT_DIFF.some((re) => re.test(p))).sort();
}

/**
 * この直しで変わった行: ファイル → 変わった後の側の行の範囲 [[始まり, 終わり], ...]。行で表せないファイル (未追跡・削除・バイナリ) は 'all'。
 * 範囲は git diff -U0 の hunk の見出し (@@ -a,b +c,d @@) から読む。行を消しただけの hunk (d が 0) は、消した位置の前後の行にする
 */
function changedHunks(cwd, rev, changed = changedFiles(cwd, rev)) {
  const git = (args) => spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const mb = git(['merge-base', rev, 'HEAD']).stdout.trim();
  const hunks = Object.fromEntries(changed.map((f) => [f, 'all']));
  let file = null;
  for (const line of String(git(['diff', '--no-renames', '--no-color', '-U0', mb, '--']).stdout || '').split('\n')) {
    if (line.startsWith('+++ ')) { file = line.startsWith('+++ b/') ? line.slice(6) : null; if (file && file in hunks) hunks[file] = []; else file = null; continue; }
    const m = file && /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    hunks[file].push(count ? [start, start + count - 1] : [start, start + 1]);
  }
  return hunks;
}

/** 直しのたびに書き換わるファイル (行を指さない指摘では、変わったファイルに数えない): 人に見せる要約と、distillery2 が作り直す生成物 */
const REVIEW_SUMMARY_RE = /(^|\/)_review-summary\.md$/;
const alwaysRewritten = (p) => REVIEW_SUMMARY_RE.test(p) || isOutput(p);

/** 変わった行の前後で、同じ箇所とみなす行数 (レビュアーの行番号のずれと、段落の中の隣の行を拾う) */
const HUNK_MARGIN = 3;

/** 対象の文字列の中で、ファイル f に付いた行の指定 (`f:12`・`f:12-15`・`f:12,30-32`・`f#L12`) を、範囲の一覧で返す。無ければ空 */
function lineRefs(target, f) {
  const out = [];
  for (let i = target.indexOf(f); i >= 0; i = target.indexOf(f, i + 1)) {
    const m = /^(?::|#L)(\d+(?:\s*[-–〜~]\s*L?\d+)?(?:\s*,\s*\d+(?:\s*[-–〜~]\s*L?\d+)?)*)/.exec(target.slice(i + f.length));
    if (!m) continue;
    for (const part of m[1].split(',')) {
      const [a, b] = part.split(/[-–〜~]/).map((x) => Number(String(x).replace(/\D/g, '')));
      if (a) out.push([a, b && b >= a ? b : a]);
    }
  }
  return out;
}

/**
 * 指摘の対象が、この直しで変わった箇所を指すか。
 * hunks (changedHunks) が無ければ、ファイルの単位で見る (対象が変わったファイルを指せば、指す)
 */
function touchesDiff(target, changed, hunks = null) {
  return changed.some((f) => {
    if (!target.includes(f)) return false;
    if (!hunks) return true;
    const refs = lineRefs(target, f);
    if (!refs.length) return !alwaysRewritten(f);
    const ranges = hunks[f];
    if (!Array.isArray(ranges)) return true;
    return refs.some(([a, b]) => ranges.some(([s, e]) => a <= e + HUNK_MARGIN && b >= s - HUNK_MARGIN));
  });
}

/** review-refute-loop の依頼文の形 (出力の形を変えると runner の結果の検査に落ちる) */
function buildPrompt(o, perspectives, fallbackResult = null) {
  const table = ['| # | 観点 | 何を見るか | 報告閾値 |', '|---|------|-----------|---------|', ...perspectives.map((p) => `| ${p.id} | ${p.name} | ${p.look} | medium 以上 |`)].join('\n');
  const recheck = [...new Set(o.recheck)];
  const priority = recheck.length ? `- この観点を優先して確かめる: ${recheck.join(', ')}\n` : '';
  const prev = o.round > 1
    ? `\n【前回の指摘】\n前回 (${o.round - 1} ラウンド目) の結果は ${o.previous}。担当が反証して直した。(a) 直しが足りず残っている指摘 (b) 直しで新たに生じた問題 だけを出してください。重複指摘は不要。観点と閾値は前回と同一。\n`
    : '';
  const known = (o.known || []).map((f) => {
    const file = path.resolve(o.cwd, f);
    const m = fs.existsSync(file) ? /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(file, 'utf8')) : null;
    const t = m ? ((m[1].match(/^title:\s*(.+)$/m) || [, ''])[1].replace(/^["']|["']$/g, '')) : '';
    return `- ${t || '(題名なし)'} (${f})`;
  });
  for (const n of o.knownNotes || []) if (String(n).trim()) known.push(`- ${String(n).replace(/\s*\n\s*/g, ' ').trim()}`);
  const DIFF_MAX = 200;
  const diffBlock = o.changed
    ? `\n【この直しの差分】\nこのレビューは、上流の直しの後に回している。この直しで変わったファイルは次のとおり (${o.changed.length} 件${o.changed.length > DIFF_MAX ? `。先頭 ${DIFF_MAX} 件` : ''}):\n${o.changed.slice(0, DIFF_MAX).map((f) => `- ${f}`).join('\n') || '- (なし)'}\n`
      + '対象の全体を見てよいが、指摘ごとに「この直しの差分に関わるか」を `diff_related` の欄に書いてください。\n'
      + '- yes: 指摘の対象が上の変わったファイル・節にある。または、この直しが作った食い違い (直した所と、直していない所が合わなくなった)\n'
      + '- no: 直していない所に、この直しの前からある問題 (この直しでは扱わず、後でまとめて直す)\n'
      + '指摘の「対象」には、ファイルと行を `<パス>:<行>` の形で書いてください (指した行が、この直しで変わった箇所に入るかを機械で見る。変わったファイルでも、変わっていない行への指摘は no)。\n'
    : '';
  const diffField = o.changed ? '\n- **diff_related**: yes | no (上の【この直しの差分】の基準)' : '';
  const knownBlock = known.length ? `\n【既知 (報告不要)】\n次は課題として記録済みで、別の手順で直す。同じ問題を指摘として出さないでください (観点の判定にも数えない):\n${known.join('\n')}\n` : '';
  const outputPermission = fallbackResult
    ? `- 書き込みは結果ファイル \`${fallbackResult}\` の新規作成だけを許可します。すでにあれば上書きせず止まってください。ほかのファイルの追記・編集・削除は禁止です。`
    : '- ただし **ファイルの追記・編集・削除は禁止**。指摘のみ。';
  const outputInstruction = fallbackResult
    ? `必ず【出力形式】どおりの Markdown 全文を結果ファイル \`${fallbackResult}\` に書き出してください。書き出したら、そのパスを報告して終了すること。`
    : '必ず【出力形式】で直接出力して終了すること。';
  return `あなたはシニアレビュアー。以下の対象を第三者視点でレビューしてください。

【対象】
リポジトリ ${o.cwd} の次のパス (distillery2 が作った「${o.point}」の成果物):
${o.targets.map((t) => `- ${t}`).join('\n')}
縦 = この成果物の入力 (前のステップの成果物) との整合、横 = 同じ成果物の中の整合を見る。入力はリポジトリの docs/ (要望の原文は docs/input/、要求・決定) と contracts/・features/ にある。
${prev}${diffBlock}${knownBlock}
【レビュー観点と閾値 (この表以外の軸で探さない)】
${table}

- 上の表の観点だけを見てください。観点は追加も変更もしないでください。
${priority}- 各観点の閾値**未満**の気づきは本体の指摘に混ぜず、末尾の「below-threshold」に 1 行で書いてください。
- 例外: **severity が critical のものは、表に無い観点でも報告してください**。その場合 perspective は \`OUT_OF_CONTRACT\` とします。

【あなたの権限】
- シェルあり。\`rg\` / \`git log\` / \`sed -n\` で一次情報まで確認してよい
${outputPermission}

【出力形式 (厳守)】
Markdown で、次の 3 ブロックをこの順に出力してください。

(1) 観点サマリ表 — 表の**全観点を必ず 1 行ずつ**埋めること。見ていない観点を PASS と書かないこと。

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | <観点名> | PASS / CONCERN / FAIL | 指摘 1, 3 | <何を確認してそう判定したか> |

- 観点 ID は \`P1\` \`P2\` … の形式で書くこと
- 時間切れで確認できなかった観点は判定を \`UNCHECKED\` とし、その旨を書く

(2) 指摘 — 各指摘を以下の構造で番号付きに。

### 指摘 N
- **perspective**: <観点 ID。契約外の critical は OUT_OF_CONTRACT>
- **対象**: <file:line, セクション名 など>
- **severity**: critical | high | medium | low | nit${diffField}
- **claim**: 何が問題か(1-2 文)
- **evidence**: なぜそう言えるか。**事実だけ**
- **why_raised**: なぜこれを閾値超えと判断したか。「どんな条件で / 誰に / どんな影響が出るか」
- **suggested_fix**: どう直すべきかの案(任意)

(3) below-threshold — 閾値未満の気づき。\`- <観点 ID> <severity> <一言>\` の形で 1 行ずつ。無ければ「なし」。

閾値以上の指摘が 1 件も無い場合も (1) と (3) は必ず出し、(2) には "No findings." と書くこと。

【重要な制約】
- あなた自身がレビューを完結させること。**サブエージェント・別セッション・スキル (review-refute-loop 等) によるクロスレビューの起動は禁止**。
- 調査は **7 分以内**で切り上げること。${outputInstruction}
`;
}

/** 構造を探す間だけフェンスを隠す。元の本文を切り出せるよう、改行と各行の長さは保つ。 */
function outsideFences(md) {
  let fence = null;
  return md.split('\n').map((line) => {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(line);
      if (close?.[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
    } else {
      const open = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/.exec(line);
      if (!open || (open[1][0] === '`' && open[2].includes('`'))) return line;
      fence = open[1];
    }
    return ' '.repeat(line.length);
  }).join('\n');
}

function findingBlocks(md, structure) {
  const end = structure.search(/^(?:#{1,2}[ \t]+(?:\(3\)[ \t]*)?below-threshold\b|\(3\)[ \t]+below-threshold\b)/mi);
  const top = end < 0 ? md.length : end;
  const headings = [...structure.slice(0, top).matchAll(/^ {0,3}### 指摘 /gm)];
  return headings.map((heading, i) => {
    const start = heading.index + heading[0].length;
    const end = headings[i + 1]?.index ?? top;
    return { body: md.slice(start, end), structure: structure.slice(start, end) };
  });
}

/** 欄の見出しから次の欄・指摘・節の手前までを値として読む。 */
function findingFields({ body, structure }) {
  const heading = structure.search(/^ {0,3}#{1,6}[ \t]+/m);
  const end = heading < 0 ? body.length : heading;
  const labels = [...structure.slice(0, end).matchAll(/^-[ \t]+\*\*([^*\r\n]+)\*\*:[ \t]*/gm)];
  return Object.fromEntries(labels.map((m, i) => [
    m[1], body.slice(m.index + m[0].length, labels[i + 1]?.index ?? end).trim(),
  ]));
}

const SEVERITY = /^(critical|high|medium|low|nit)$/;

/**
 * 結果の md から観点の判定・指摘の数・high / critical の指摘番号を読む。
 * changed (この直しで変わったファイル。--diff-base のとき) を渡すと、後回しにする指摘 (postponed) を決める:
 * レビュアーが diff_related: no と書き、対象が変わった箇所を指さず (touchesDiff。hunks を渡すと行で見る)、重さが medium / low / nit と読めた指摘。
 * 欄が無い指摘と、どちらか分からない指摘は、この直しの中で扱う側に倒す。has_fail は、後回しの指摘だけによる FAIL を数えない
 */
function summarize(md, diff = {}) {
  const structure = outsideFences(md);
  return summarizeResult(structure, findingBlocks(md, structure), diff);
}

function summarizeResult(structure, blocks, { changed, hunks }) {
  const perspectives = {};
  for (const [, id, verdict] of structure.matchAll(/^\|\s*(P\d+)\s*\|[^|]*\|\s*(PASS|CONCERN|FAIL|UNCHECKED)\s*\|/gm)) {
    // 観点の行が重複しても、後の行で未確認の判定を消さない。
    if (perspectives[id] !== 'UNCHECKED') perspectives[id] = verdict;
  }
  const highOrCritical = [];
  const postponed = [];
  const byPerspective = {};
  for (const b of blocks) {
    const n = b.body.match(/^(\d+)/);
    const fields = findingFields(b);
    const sev = fields.severity;
    const heavy = sev === 'high' || sev === 'critical';
    if (n && heavy) highOrCritical.push(`指摘 ${n[1]}`);
    const related = (fields.diff_related?.match(/^(yes|no)\b/) || [])[1];
    const target = fields['対象'] || '';
    const touches = Boolean(changed) && touchesDiff(target, changed, hunks);
    // 重さが読めない指摘は、後回しにしない (handoff.js の --postponed が拒むのと同じ線。集計が後回しと言った番号は、そのまま起票できる)
    const later = Boolean(changed) && Boolean(n) && related === 'no' && !touches && SEVERITY.test(sev) && !heavy;
    if (later) postponed.push(`指摘 ${n[1]}`);
    const p = (fields.perspective?.match(/^(P\d+)/) || [])[1];
    if (p) (byPerspective[p] = byPerspective[p] || []).push(later);
  }
  // FAIL の観点のうち、その観点の指摘がすべて後回しのものは数えない (指摘の無い FAIL は数える)
  const hasFail = Object.entries(perspectives).some(([id, v]) => v === 'FAIL' && !((byPerspective[id] || []).length && byPerspective[id].every(Boolean)));
  return { perspectives, findings: blocks.length, in_scope: blocks.length - postponed.length, postponed, high_or_critical: highOrCritical, has_fail: hasFail };
}

function validateResult(md, perspectives, diff) {
  const structure = outsideFences(md);
  const blocks = findingBlocks(md, structure);
  const sum = summarizeResult(structure, blocks, diff);
  const missing = perspectives.map((p) => p.id).filter((id) => !sum.perspectives[id]);
  const unchecked = perspectives.map((p) => p.id).filter((id) => sum.perspectives[id] === 'UNCHECKED');
  if (unchecked.length) return { status: 'failed', unchecked, reason: `確かめていない観点: ${unchecked.join(', ')}` };
  // 欄が途中で切れたり、値が空だったりする指摘を受理しない。
  const required = ['perspective', '対象', 'claim', 'evidence', 'why_raised'];
  const broken = blocks
    .filter((block) => {
      const fields = findingFields(block);
      return !/^\d+\b/.test(block.body) || !SEVERITY.test(fields.severity) || required.some((name) => !fields[name]);
    })
    .map((block) => `指摘 ${(block.body.match(/^(\d+)/) || [, '?'])[1]}`);
  if (broken.length) return { status: 'failed', reason: `指摘の欄が足りない: ${broken.join(', ')}` };
  const hasFindingsSection = sum.findings > 0 || /^[ \t]*No findings\.[ \t]*\r?$/m.test(structure);
  if (missing.length || !hasFindingsSection) {
    return { status: 'failed', reason: `結果の形が足りない (判定の無い観点: ${missing.join(', ') || 'なし'}、指摘の節: ${hasFindingsSection ? 'あり' : 'なし'})` };
  }
  return { status: 'reviewed', ...sum };
}

function versionKey(p) { return (p.match(/toolbox\/([^/]+)\//) || [, '0'])[1].split('.').map((x) => x.padStart(6, '0')).join('.'); }

function findRunner(o) {
  const explicit = o.runner || process.env.D2_REVIEW_RUNNER;
  if (explicit) return fs.existsSync(explicit) ? explicit : null;
  // ~/.agents/skills などに平置きしたスキルも見つける。リポの中 (<repo>/.agents/skills など) は探さない:
  // 見つけた runner はそのまま実行するので、リポに置かれたスクリプトを確認なしで実行しない (使うなら --runner か D2_REVIEW_RUNNER で明示する)
  const dir = require('./prereq').trustedSkillDir(o.cwd || process.cwd(), 'review-refute-loop');
  const flat = dir ? path.join(dir, 'scripts', 'codex-review-job.sh') : null;
  const cache = path.join(os.homedir(), '.claude', 'plugins', 'cache');
  if (!fs.existsSync(cache)) return flat && fs.existsSync(flat) ? flat : null;
  const found = [];
  for (const mk of fs.readdirSync(cache)) {
    const tb = path.join(cache, mk, 'toolbox');
    if (!fs.existsSync(tb)) continue;
    for (const ver of fs.readdirSync(tb)) {
      const f = path.join(tb, ver, 'skills', 'review-refute-loop', 'scripts', 'codex-review-job.sh');
      if (fs.existsSync(f)) found.push(f);
    }
  }
  return found.sort((a, b) => (versionKey(a) < versionKey(b) ? -1 : 1)).pop() || (flat && fs.existsSync(flat) ? flat : null);
}

// runner (codex-review-job.sh) が同じ workspace の別のジョブで起動を断るときの文言
const LOCK_RE = /another Codex review job|being launched in this workspace|workspace lock is initializing|awaiting result recovery/;

function sleep(sec) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, sec) * 1000); }

function call(runner, args, env) {
  return spawnSync(runner, args, { encoding: 'utf8', env: { ...process.env, ...env } });
}

function reviewBase(o) {
  if (o.tier != null && (o.point !== 'implementation' || !/^[^/\\\0\r\n]+$/.test(o.tier))) {
    throw new Fail(`--tier は実装のレビューのティア ID を指定する: ${o.tier}`);
  }
  let root = '.distillery';
  if (FEATURE_POINTS.has(o.point)) {
    root = o.runDir ? path.relative(o.cwd, path.resolve(o.cwd, o.runDir)) : '';
    if (!/^\.distillery\/runs\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(root)) throw new Fail('--run .distillery/runs/<slug> が要る (機能のレビュー)');
  } else if (o.runDir != null) {
    throw new Fail('--run は機能のレビューだけに指定する');
  }
  const relative = path.join(root, 'reviews', o.tier ? `${o.point}-${o.tier}` : o.point);
  const base = path.resolve(o.cwd, relative);
  if (o.out != null && path.resolve(o.cwd, o.out) !== base) throw new Fail(`--out を省くか、--out ${relative} を指定する: ${o.out}`);
  let dir = o.cwd;
  for (const part of relative.split(path.sep)) {
    dir = path.join(dir, part);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Fail(`レビューの置き場が通常のディレクトリでない: ${dir}`);
  }
  return base;
}

/** 置き場 <場所の置き場>/<n>/: 1 ラウンド目は新しい n、2 ラウンド目からは --previous と同じ n */
function roundDir(o) {
  const base = reviewBase(o);
  if (o.round > 1) {
    // 2 ラウンド目からは --previous の置き場 (別の 1 ラウンド目が後から入っても取り違えない)
    const prevDir = path.dirname(path.resolve(o.cwd, o.previous));
    if (path.dirname(prevDir) !== base || !/^\d+$/.test(path.basename(prevDir))) throw new Fail(`--previous は ${path.relative(o.cwd, base)}/<n>/round<k>.md (同じ場所の前のラウンドの結果): ${o.previous}`);
    if (!fs.lstatSync(prevDir, { throwIfNoEntry: false })?.isDirectory() || !fs.lstatSync(path.resolve(o.cwd, o.previous), { throwIfNoEntry: false })?.isFile()) throw new Fail(`--previous は通常のファイルを指定する: ${o.previous}`);
    if (path.basename(o.previous) !== `round${o.round - 1}.md`) throw new Fail(`--previous は前のラウンドの結果 round${o.round - 1}.md: ${o.previous}`);
    if (fs.lstatSync(path.join(prevDir, `round${o.round}.md`), { throwIfNoEntry: false })) throw new Fail(`${o.round} ラウンド目の結果が既にある (上書きしない): ${path.join(path.relative(o.cwd, prevDir), `round${o.round}.md`)}`);
    return prevDir;
  }
  // 同時に起動した 2 つが同じ <n> を取らないよう、ディレクトリを排他的に作って番号を確保する
  fs.mkdirSync(base, { recursive: true });
  const nums = fs.readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name)).map((entry) => Number(entry.name));
  const last = nums.length ? Math.max(...nums) : 0;
  for (let n = last + 1; ; n++) {
    const d = path.join(base, String(n));
    try { fs.mkdirSync(d); return d; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

function writePrompt(o, fallback = false) {
  const perspectives = perspectivesFor(o.point);
  // 引数の誤りは置き場を確保する前に返す。代替の依頼文だけが結果のパスを必要とする。
  const unknown = (o.recheck || []).filter((id) => !perspectives.some((p) => p.id === id));
  if (unknown.length) throw new Fail(`--recheck は ${o.point} の観点 ID を指定する: ${unknown.join(', ')}`);
  const out = roundDir(o);
  const prompt = path.join(out, `prompt-round${o.round}.md`);
  const resultFile = path.join(out, `round${o.round}.md`);
  // 既にある依頼文は上書きしない (同じラウンドを 2 度書かない)。
  // ただし 2 ラウンド目からは、結果が無いときだけ来る (結果があれば roundDir が拒む) = 失敗したラウンドの回し直しなので、書き直す
  // 再試行で依頼文を書き直す場合も、シンボリックリンクはたどらない。
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | (o.round > 1 ? fs.constants.O_TRUNC : fs.constants.O_EXCL);
  try { fs.writeFileSync(prompt, buildPrompt(o, perspectives, fallback ? resultFile : null), { flag: flags }); }
  catch (e) { if (e.code === 'EEXIST') throw new Fail(`依頼文が既にある (上書きしない): ${path.relative(o.cwd, prompt)}`); throw e; }
  return { out, prompt, resultFile };
}

/** 集計に任意のファイルを渡せるが、退避は正規の置き場にある通常の結果ファイルに限る。 */
function isReviewResult(o, file) {
  const relative = path.relative(o.cwd, file);
  const match = /^\.distillery\/(?:(runs\/[a-z0-9]+(?:-[a-z0-9]+)*)\/)?reviews\/([^/]+)\/(\d+)\/round[1-9]\d*\.md$/.exec(relative);
  if (!match) return false;
  const [, run, place] = match;
  const tier = o.point === 'implementation' && place.startsWith('implementation-') ? place.slice('implementation-'.length) : null;
  if (place !== o.point && !tier) return false;
  try {
    const base = reviewBase({ ...o, runDir: run && `.distillery/${run}`, tier });
    const dir = path.dirname(file);
    return path.dirname(dir) === base && fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()
      && fs.lstatSync(file, { throwIfNoEntry: false })?.isFile();
  } catch (e) {
    if (e instanceof Fail) return false;
    throw e;
  }
}

function isRegularFile(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile();
}

function moveWithoutOverwrite(from, to) {
  fs.linkSync(from, to);
  fs.unlinkSync(from);
}

function setAside(cwd, file, canonical = file) {
  const stem = canonical.slice(0, -'.md'.length);
  for (let n = 1; ; n++) {
    const failed = `${stem}.failed${n === 1 ? '' : `-${n}`}.md`;
    try { moveWithoutOverwrite(file, failed); return path.relative(cwd, failed); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

/** toolbox は形式不一致の場合だけ <出力>.invalid.md を残し、置き場を stderr に報告する。 */
function runnerInvalidResult(callResult, output) {
  const invalid = `${output}.invalid.md`;
  if (callResult.status !== 1 || !isRegularFile(invalid)) return null;
  // runner は出力先の親を pwd -P で正規化してから報告する (/var などを含むパスでも照合する)。
  const reported = path.join(fs.realpathSync(path.dirname(invalid)), path.basename(invalid));
  return (callResult.stderr || '').split(/\r?\n/).includes(`Invalid result preserved at: ${reported}`) ? invalid : null;
}

function run(o) {
  const { out, prompt, resultFile } = writePrompt(o);
  const base = { point: o.point, round: o.round, dir: path.relative(o.cwd, out), prompt: path.relative(o.cwd, prompt), result_path: path.relative(o.cwd, resultFile) };
  const runner = findRunner(o);
  if (!runner) return { ...base, status: 'unavailable', reason: 'review-refute-loop の runner (toolbox プラグイン) が見つからない' };
  // 締め切りは待ちとレビューを合わせて 1 つ (進行役の Bash の timeout より先に切り上げて cancel する)
  const started = Date.now();
  const left = () => o.deadline - (Date.now() - started) / 1000;
  let st;
  let waited = 0;
  let env = { CODEX_REVIEW_TIMEOUT_SECONDS: String(o.deadline) };
  // 同じ workspace の別のジョブのロックで起動できないときは、締め切りまで待って起動し直す (unavailable にしない)
  for (;;) {
    env = { CODEX_REVIEW_TIMEOUT_SECONDS: String(Math.max(1, Math.floor(left()))) };
    st = call(runner, ['start', prompt, o.cwd], env);
    const err = String(st.stderr || '');
    if (st.status === 0 || !LOCK_RE.test(err) || left() <= o.poll) break;
    waited++;
    sleep(o.poll);
  }
  const job = (st.stdout || '').trim().split('\n').pop();
  if (st.status !== 0 || !job) return { ...base, status: 'unavailable', ...(waited ? { waited_for_lock: waited } : {}), reason: `起動できない: ${(st.stderr || '').trim().split('\n').pop() || `exit ${st.status}`}` };
  let verdict = 'unknown';
  for (;;) {
    sleep(Math.max(0, Math.min(o.poll, left())));
    const s = call(runner, ['status', job, o.cwd], env);
    try { verdict = JSON.parse(s.stdout).verdict; } catch { verdict = 'unknown'; }
    // 締め切りを過ぎた完了は受理しない (進行役の Bash の timeout より先に切り上げる約束)
    if (verdict === 'done' && left() >= 0) break;
    const elapsed = (Date.now() - started) / 1000;
    if (['stuck', 'failed', 'timed_out', 'cancelled'].includes(verdict) || elapsed > o.deadline) {
      const c = call(runner, ['cancel', job, o.cwd], env);
      // cancel の exit 3 = 止める前にジョブが完了していた (runner は workspace のロックを持ったまま、result での回収を待つ)。
      // 回収しないとロックが残り、この workspace の以後のレビューがすべて起動できなくなる
      if (c.status === 3) {
        if (left() >= 0) break; // 締め切りの内なら、完了として下で回収する (終わり際の「stuck」の誤判定を含む)
        // 締め切りを過ぎた完了は受理しないが、ロックを外すために別名へ回収する
        const lateFile = path.join(out, `round${o.round}.late.md`);
        const late = call(runner, ['result', job, lateFile, o.cwd], env);
        const invalid = runnerInvalidResult(late, lateFile);
        if (invalid) {
          // 形式不一致なら runner はロックを解放済み。締め切り後の応答は形式によらず退ける。
          return { ...base, status: 'timed_out', job, result: setAside(o.cwd, invalid, resultFile), reason: '締め切り後の結果を退避した' };
        }
        if (late.status !== 0) return { ...base, status: 'timed_out', job, lock_may_remain: true, reason: `verdict ${verdict}、経過 ${Math.round(elapsed)} 秒。完了したジョブを回収できず、workspace のロックが残っているおそれがある: ${(late.stderr || late.stdout || '').trim().split('\n').pop()}` };
      }
      return { ...base, status: verdict === 'failed' ? 'failed' : 'timed_out', job, reason: `verdict ${verdict}、経過 ${Math.round(elapsed)} 秒` };
    }
  }
  const r = call(runner, ['result', job, resultFile, o.cwd], env);
  const invalid = runnerInvalidResult(r, resultFile);
  const recovered = invalid || (r.status === 0 && isRegularFile(resultFile) ? resultFile : null);
  // 回収が途中で失敗した場合にも、回し直しを妨げる未完成の結果を退ける。
  if (!recovered) return { ...base, status: 'failed', job, ...(isRegularFile(resultFile) ? { result: setAside(o.cwd, resultFile) } : {}), reason: `回収できない: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}` };
  const md = fs.readFileSync(recovered, 'utf8');
  // 形の崩れた結果は別名に退ける (同じラウンドを回し直せるように。round<k>.md が残ると、2 ラウンド目からは「結果が既にある」で回し直しを拒む)
  const sum = validateResult(md, perspectivesFor(o.point), { changed: o.changed, hunks: o.hunks });
  if (sum.status === 'failed') return { ...base, job, result: setAside(o.cwd, recovered, resultFile), ...sum };
  if (invalid) moveWithoutOverwrite(invalid, resultFile);
  return { ...base, job, result: path.relative(o.cwd, resultFile), ...(waited ? { waited_for_lock: waited } : {}), ...sum, ...(o.diffBase ? { diff_base: o.diffBase } : {}) };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'summarize') {
    // 代わりのレビューにも run と同じ検査・集計を使い、不完全な正規の結果は退ける。
    const s = { cwd: process.cwd() };
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      const v = () => {
        if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Fail(`${arg} に値が要る`);
        return rest[++i];
      };
      if (arg === '--cwd') s.cwd = path.resolve(v());
      else if (arg === '--diff-base') s.diffBase = v();
      else if (arg === '--point') s.point = v();
      else if (arg.startsWith('--') || s.file) throw new Fail(`不明な引数: ${arg}`);
      else s.file = arg;
    }
    if (!s.point || !s.file) throw new Fail('summarize には結果ファイルと --point が要る');
    const perspectives = perspectivesFor(s.point);
    const file = path.resolve(s.cwd, s.file);
    const result_path = path.relative(s.cwd, file);
    let md;
    try { md = fs.readFileSync(file, 'utf8'); }
    catch (err) { return { out: { status: 'failed', result_path, reason: `レビューの結果を読めない: ${result_path} (${err.code})` }, code: 4 }; }
    const changed = s.diffBase ? changedFiles(s.cwd, s.diffBase) : null;
    const hunks = s.diffBase ? changedHunks(s.cwd, s.diffBase, changed) : null;
    const sum = validateResult(md, perspectives, { changed, hunks });
    if (sum.status === 'failed') {
      const result = isReviewResult(s, file) ? setAside(s.cwd, file) : undefined;
      return { out: { ...sum, result_path, ...(result ? { result } : {}) }, code: 4 };
    }
    return { out: { ...sum, result_path, result: result_path, ...(s.diffBase ? { diff_base: s.diffBase } : {}) }, code: 0 };
  }
  const o = parseArgs(rest);
  if (cmd === 'prompt') {
    const { prompt, resultFile } = writePrompt(o, true);
    return { out: { prompt: path.relative(o.cwd, prompt), result_path: path.relative(o.cwd, resultFile) }, code: 0 };
  }
  if (cmd !== 'run') throw new Fail('reviewStep.js run|prompt|summarize ...');
  const res = run(o);
  return { out: res, code: res.status === 'reviewed' ? 0 : 4 };
}

if (require.main === module) {
  try { const { out, code } = main(process.argv.slice(2)); console.log(JSON.stringify(out)); process.exit(code); }
  catch (e) { console.log(JSON.stringify({ status: 'error', error: e.message })); process.exit(e.code || 2); }
}

module.exports = { loadPoints, buildPrompt, summarize, changedFiles, changedHunks, lineRefs, touchesDiff, alwaysRewritten, findRunner, run, main, roundDir, LOCK_RE };
