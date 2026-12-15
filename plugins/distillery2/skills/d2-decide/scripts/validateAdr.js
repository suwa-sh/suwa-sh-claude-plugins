#!/usr/bin/env node
/**
 * validateAdr.js (distillery2)
 *
 * docs/adr/ 配下の ADR (NNNN-<slug>.md) 群を検証する。
 *
 * Usage:
 *   node validateAdr.js <adr-dir> [--json]
 *
 * 検証内容:
 *   1. front matter のスキーマ (schema-adr.json)
 *   2. id の一意性 (ディレクトリ横断)
 *   3. ファイル名の番号と front matter の id の一致
 *  14. 名前の決まり (NNNN-<slug>.md) に合わない .md で、front matter に id があるものは誤り
 *      (基盤の生成 d2-foundation/scripts/adr.js は、index.md 以外の .md を front matter の id で読む。検査の対象と、生成が読む対象をそろえる)
 *   4. supersedes / superseded_by の参照整合性 (双方向リンク)
 *   5. ステータス遷移 (superseded_by を持つなら status: superseded)
 *   6. rules[].scope の書式 (schema で検証)
 *   7. ティア構成の追加 front matter:
 *      - tiers[] を宣言する (非空) accepted ADR はちょうど 1 つ (0 件・2 件以上はエラー)
 *      - その ADR は scope に system を含む
 *      - その ADR は tiers[].id を指す datastore_owner を持つ (他の ADR には不要)
 *      - tiers[] に profile / packages / dev_packages は書けない (0.5.0 で外した。依存を入れるのは担当)
 *      - ティア構成 ADR 以外は tiers キーを持てない (空配列でもエラー。下流の取り違えを防ぐ)
 *      - capabilities は任意だが、あるなら { browser: boolean } (schema で検証)
 *   8. テスト方針の front matter (指摘4):
 *      - scope に testing を含む accepted ADR は capabilities: { browser: <bool> } を宣言する
 *      - capabilities を宣言する accepted ADR はちょうど 1 つまで、かつ scope に testing を含む
 *  11. step 定義の言語とシナリオの置き場 (0.5.0): testing を宣言する accepted ADR は 1 つまでで、scope に testing を含む。テスト方針の ADR があれば、必ず宣言する。
 *      欄は steps と scenarios だけ (drivers と db は外した)。step 定義の置き場 (steps か scenarios.steps) は必ず決める
 *      (d2-common/scripts/lib/scenarios.js の validateTesting)
 *  10. 機械チェックの ADR (0.3.0。0.5.0 で必須): checks を宣言する accepted ADR はちょうど 1 つで、scope に system を含み、
 *      ティアの 6 観点とリポ全体の観点・テスト用の DB (test_db)・CI の準備 (ci.setup) がすべて書いてある (言語ごとの既定は無い)。
 *      テストのコマンドは {report} にレポートを書く。tiers のキーは * かティア構成の ADR の tiers[].id (d2-foundation/scripts/checks.js)
 *      checks.repo.arch の text (文字ベースの検査) は外した (書いてあれば誤り)
 *  12. 取り込みの方式 (0.5.0): delivery (pr | local) を宣言する accepted ADR は 1 つまでで、scope に system を含む
 *  13. front matter に知らない欄があれば誤り (書いたつもりの決定が黙って無視されるのを防ぐ。schema-adr.json)
 *   9. rules[] のカバレッジ (下流の rules 文書 / アーキテスト生成の入力):
 *      - scope に system/app/data/testing/ui を含む accepted ADR は rules[] を最低 1 つ持つ (infra 専用は不要)
 *      - ティア構成 ADR は arch_test.level: tier を持つ rule を最低 1 つ持つ (ティア間依存方向)
 *      - accepted な app scope ADR があるなら、いずれかの accepted ADR が arch_test.level: layer を持つ rule を持つ
 *
 * 終了コード: 0 = PASS / 1 = エラー / 2 = 読み込み失敗
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseYaml } = require('../../d2-common/scripts/lib/yaml');
const { validateWithSchema } = require('../../d2-common/scripts/lib/schemaValidate');
const { globProblems, GLOB_SYNTAX } = require('../../d2-common/scripts/lib/glob');

const ADR_FILE_RE = /^([0-9]{4})-.+\.md$/;

/** 先頭の --- で挟まれた YAML front matter を取り出してパースする */
function parseFrontMatter(text) {
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  if (lines[i]?.trim() !== '---') return null;
  const start = i + 1;
  let end = -1;
  for (let j = start; j < lines.length; j++) {
    if (lines[j].trim() === '---') { end = j; break; }
  }
  if (end < 0) return null;
  return parseYaml(lines.slice(start, end).join('\n'));
}

/**
 * 名前の決まり (NNNN-<slug>.md) に合わないのに、生成側 (d2-foundation/scripts/adr.js の loadAdrs) が決定の記録として読むファイル。
 * 生成側が読むのは、index.md 以外の .md で、front matter に id があるもの。読み飛ばすもの (索引 index.md、
 * front matter の無い構成図 architecture.md やメモ、id の無いもの) は、ここでも数えない。
 * front matter が YAML として読めないものは、どちらか分からないので数える
 */
function misnamedAdrFiles(dir, names) {
  const out = [];
  for (const f of names) {
    if (!f.endsWith('.md') || f === 'index.md' || ADR_FILE_RE.test(f)) continue;
    let fm;
    try {
      if (!fs.statSync(path.join(dir, f)).isFile()) continue;
      fm = parseFrontMatter(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch { out.push(f); continue; }
    if (fm && typeof fm === 'object' && fm.id != null) out.push(f);
  }
  return out;
}

function loadAdrDir(dir) {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, 'schema-adr.json'), 'utf8'));
  const all = fs.readdirSync(dir).sort();
  const files = all.filter(f => ADR_FILE_RE.test(f));
  const adrs = [];
  const errors = [];
  for (const file of misnamedAdrFiles(dir, all)) {
    errors.push({ file, message: 'ファイル名が決まり (NNNN-<slug>.md。番号は 4 桁) に合わない。このままだと、この検査は読み飛ばすのに、基盤の生成 (実行設定・開発ルールなど) は決定の記録として読む。名前を直すか、決定の記録でなければ front matter の id を外す' });
  }
  for (const file of files) {
    const filePrefix = file.match(ADR_FILE_RE)[1];
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const fm = parseFrontMatter(text);
    if (!fm) { errors.push({ file, message: 'front matter (--- で挟む YAML) が見つからない' }); continue; }
    for (const e of validateWithSchema(fm, schema)) errors.push({ file, message: `${e.path}: ${e.message}` });
    if (fm.id && fm.id !== filePrefix) errors.push({ file, message: `ファイル名の番号 ${filePrefix} と front matter の id ${fm.id} が一致しない` });
    for (const m of titleErrors(fm)) errors.push({ file, message: m });
    adrs.push({ file, fm });
  }
  return { adrs, errors };
}

/** 題の長さの上限 (d2-common/references/writing.md の「題」)。題は開発ルールの要点の表と docs/README.md にそのまま出る */
const TITLE_MAX = 60;

/** 題の検査: 有効な ADR (proposed / accepted) の題は TITLE_MAX 字までで、別の ADR の番号から始めない */
function titleErrors(fm) {
  const out = [];
  if (!fm || typeof fm.title !== 'string' || !['proposed', 'accepted'].includes(fm.status)) return out;
  const len = [...fm.title].length;
  if (len > TITLE_MAX) out.push(`title が ${len} 字 (上限 ${TITLE_MAX} 字)。決めたこと 1 つを言い切り、細目は本文と rules に書く`);
  if (/^\s*ADR\s*\d{3,4}/.test(fm.title)) out.push('title を別の ADR の番号から始めない。新しい決定だけを題にし、引き継ぐ相手は supersedes に書く');
  return out;
}

/** スキーマでは表現できない ADR 群の整合性チェック */
function crossAdrErrors(adrs) {
  const errors = [];
  const byId = new Map();
  for (const { file, fm } of adrs) {
    if (!fm.id) continue;
    if (byId.has(fm.id)) errors.push({ file, message: `id ${fm.id} が重複している (${byId.get(fm.id).file} と衝突)` });
    else byId.set(fm.id, { file, fm });
  }
  for (const { file, fm } of adrs) {
    if (!fm.id) continue;
    const sb = fm.superseded_by;
    if (sb) {
      const target = byId.get(sb);
      if (!target) errors.push({ file, message: `superseded_by ${sb} の ADR が存在しない (dangling)` });
      else if (!(target.fm.supersedes || []).includes(fm.id)) errors.push({ file, message: `superseded_by ${sb} だが、${sb} の supersedes に ${fm.id} が無い (双方向リンク不整合)` });
      if (fm.status !== 'superseded') errors.push({ file, message: `superseded_by を持つ ADR は status: superseded であるべき (現在: ${fm.status})` });
    }
    if (fm.status === 'superseded' && !sb) errors.push({ file, message: 'status: superseded だが superseded_by が無い' });
    for (const s of fm.supersedes || []) {
      const target = byId.get(s);
      if (!target) errors.push({ file, message: `supersedes ${s} の ADR が存在しない (dangling)` });
      else if (target.fm.superseded_by !== fm.id) errors.push({ file, message: `supersedes ${s} だが、${s} の superseded_by が ${fm.id} でない (双方向リンク不整合)` });
    }
  }
  return errors;
}

const isAccepted = fm => String(fm.status).toLowerCase() === 'accepted';
const hasScope = (fm, s) => (Array.isArray(fm.scope) ? fm.scope.includes(s) : fm.scope === s);
const hasAnyScope = (fm, scopes) => scopes.some(s => hasScope(fm, s));
const declaresTiers = fm => Array.isArray(fm.tiers) && fm.tiers.length > 0;
const hasTiersKey = fm => fm.tiers !== undefined;
const rulesOf = fm => (Array.isArray(fm.rules) ? fm.rules : []);
/** rule の arch_test.level を返す (arch_test が無ければ undefined)。 */
const archTestLevel = r => (r && r.arch_test && typeof r.arch_test === 'object') ? r.arch_test.level : undefined;

// rules[] を最低 1 つ要求する scope。infra 専用の ADR は rules を持たなくてよい。
const SCOPES_REQUIRING_RULES = ['system', 'app', 'data', 'testing', 'ui'];

/**
 * ティア構成 ADR (tiers[] を非空で宣言する accepted ADR) の存在と整合を検証する。
 * - tiers[] を非空で宣言する accepted ADR はちょうど 1 つ (0 件・2 件以上はエラー)。
 * - その ADR は scope に system を含む (下流 collectTiers が system 前提で読むため)。
 * - その ADR だけが datastore_owner を持てばよく、値は自分の tiers[].id と一致する。
 * - ティア構成 ADR **以外**は tiers キーを持てない (空配列でもエラー)。
 *   検証を通った空 tiers[] が下流で先に読まれてティアが消える取り違えを防ぐ。
 * scope に system を含む一般の ADR には tiers[] を要求しない (決定領域ごとに ADR を分けられる)。
 */
/** 0.5.0 で外した tiers[] の欄 (書いてあれば誤りにして、外したことを伝える) */
const REMOVED_TIER_KEYS = {
  profile: '言語ごとの組は外した。検査のコマンドは、機械チェックの ADR の checks.tiers に書く',
  packages: '依存は基盤が入れない。担当が、ティアの定義のファイルに書いて入れる。使う枠組みやライブラリは、決定の本文と rules に書く',
  dev_packages: '依存は基盤が入れない。担当が、ティアの定義のファイルに書いて入れる。使う道具は、決定の本文と rules に書く',
};

function tierStructureErrors(adrs) {
  const errors = [];
  const declaring = adrs.filter(a => isAccepted(a.fm) && declaresTiers(a.fm));
  const declaringSet = new Set(declaring);
  // ティア構成 ADR 以外が tiers キーを持つのは禁止 (非 accepted / 空 tiers[] / 2 本目 いずれも)。
  for (const a of adrs) {
    if (declaringSet.has(a)) continue;
    // 置き換えられたティア構成 ADR は tiers を履歴として残してよい (d2-decide mode=feedback は旧 ADR の status と superseded_by だけを変える。0.3.0 の実地確認 3 起動目)。
    // 基盤 (collectTiers) は accepted だけを読むので取り違えない
    if (String(a.fm.status).toLowerCase() === 'superseded') continue;
    if (hasTiersKey(a.fm)) {
      errors.push({ file: a.file, message: 'tiers[] はティア構成 ADR (accepted かつ非空の tiers[] を持つ 1 本) だけが持てる (この ADR の tiers キーは許されない)' });
    }
  }
  if (declaring.length === 0) {
    errors.push({ file: '(なし)', message: 'ティア構成の ADR が無い (tiers[] を宣言する accepted ADR がちょうど 1 つ必要)' });
    return errors;
  }
  if (declaring.length > 1) {
    errors.push({ file: declaring.map(d => d.file).join(', '), message: `tiers[] を宣言する accepted ADR は 1 つだけにする (${declaring.length} 件が宣言している)` });
  }
  for (const { file, fm } of declaring) {
    if (!hasScope(fm, 'system')) {
      errors.push({ file, message: 'ティア構成 ADR (tiers[] を宣言する) は scope に system を含む必要がある (下流はティア構成を system ADR から読む)' });
    }
    const ids = new Set(fm.tiers.map(t => t && t.id).filter(Boolean));
    for (const t of fm.tiers) {
      for (const [key, why] of Object.entries(REMOVED_TIER_KEYS)) {
        if (t && t[key] !== undefined) errors.push({ file, message: `tiers[${t.id}].${key} は 0.5.0 で外した (${why})` });
      }
    }
    if (!fm.datastore_owner) {
      errors.push({ file, message: 'ティア構成 ADR (tiers[] を宣言する) は datastore_owner を持つ必要がある' });
    } else if (!ids.has(fm.datastore_owner)) {
      errors.push({ file, message: `datastore_owner "${fm.datastore_owner}" が tiers[].id のいずれにも一致しない` });
    }
  }
  return errors;
}

/**
 * テスト方針 ADR (scope に testing を含む) の capabilities 宣言を検証する (指摘4)。
 * - scope に testing を含む accepted ADR は capabilities: { browser: <bool> } を宣言する
 *   (下流 collectCapabilities → genConfig がブラウザ受入ジョブの有無を決めるため)。
 * - capabilities を宣言する accepted ADR はちょうど 1 つまで、かつ scope に testing を含む。
 */
function testingCapabilityErrors(adrs) {
  const errors = [];
  const accepted = adrs.filter(a => isAccepted(a.fm));
  for (const { file, fm } of accepted.filter(a => hasScope(a.fm, 'testing'))) {
    if (!fm.capabilities || typeof fm.capabilities.browser !== 'boolean') {
      errors.push({ file, message: 'scope に testing を含む accepted ADR は capabilities: { browser: <bool> } を宣言する必要がある' });
    }
  }
  const declaring = accepted.filter(a => a.fm.capabilities !== undefined);
  if (declaring.length > 1) {
    errors.push({ file: declaring.map(d => d.file).join(', '), message: `capabilities を宣言する accepted ADR は 1 つだけにする (${declaring.length} 件が宣言している)` });
  }
  for (const { file, fm } of declaring) {
    if (!hasScope(fm, 'testing')) {
      errors.push({ file, message: 'capabilities は scope に testing を含む ADR だけが宣言できる' });
    }
  }
  return errors;
}

/**
 * rules[] のカバレッジを検証する (下流 genRules / genArchTests の入力を担保する)。
 * - scope に system/app/data/testing/ui を含む accepted ADR は rules[] を最低 1 つ持つ (infra 専用は不要)。
 * - ティア構成 ADR (tiers[] を宣言) は arch_test.level: tier を持つ rule を最低 1 つ持つ (ティア間依存方向)。
 * - accepted な app scope ADR があるなら、いずれかの accepted ADR が arch_test.level: layer を持つ rule を持つ。
 */
function ruleCoverageErrors(adrs) {
  const errors = [];
  const accepted = adrs.filter(a => isAccepted(a.fm));
  for (const { file, fm } of accepted) {
    if (!hasAnyScope(fm, SCOPES_REQUIRING_RULES)) continue; // infra 専用など
    if (!Array.isArray(fm.rules) || fm.rules.length === 0) {
      errors.push({ file, message: 'scope に system/app/data/testing/ui を含む accepted ADR は rules[] を最低 1 つ持つ必要がある' });
    }
  }
  for (const { file, fm } of accepted.filter(a => declaresTiers(a.fm))) {
    if (!rulesOf(fm).some(r => archTestLevel(r) === 'tier')) {
      errors.push({ file, message: 'ティア構成 ADR は arch_test.level: tier を持つ rule を最低 1 つ持つ必要がある (ティア間依存方向の機械検証)' });
    }
  }
  // 依存の向きの規則の glob (arch_test の from / to) に、読めない書き方があれば誤り (読めない glob の規則は、どのファイルにも当たらず検査されない)
  for (const { file, fm } of accepted) {
    for (const r of rulesOf(fm)) {
      const at = r && r.arch_test && typeof r.arch_test === 'object' ? r.arch_test : null;
      if (!at) continue;
      for (const key of ['from', 'to']) {
        if (typeof at[key] !== 'string') continue;
        const problems = globProblems(at[key]);
        if (problems.length) errors.push({ file, message: `arch_test.${key} の glob に、読めない書き方がある: ${JSON.stringify(at[key])} (${problems.join('、')}。${GLOB_SYNTAX})` });
      }
    }
  }
  const appAdrs = accepted.filter(a => hasScope(a.fm, 'app'));
  if (appAdrs.length && !accepted.some(a => rulesOf(a.fm).some(r => archTestLevel(r) === 'layer'))) {
    errors.push({ file: appAdrs.map(a => a.file).join(', '), message: 'scope に app を含む accepted ADR があるなら、いずれかの accepted ADR が arch_test.level: layer を持つ rule (レイヤ依存規則) を最低 1 つ持つ必要がある' });
  }
  return errors;
}

/** 機械チェックの ADR の検査 (0.3.0) */
function checksErrors(adrs) {
  const { validateChecks } = require('../../d2-foundation/scripts/checks');
  const errors = [];
  const accepted = adrs.filter(a => a.fm && a.fm.status === 'accepted');
  const declaring = accepted.filter(a => a.fm.checks);
  if (declaring.length > 1) errors.push({ file: declaring.map(d => d.file).join(', '), message: `checks を宣言する accepted ADR は 1 つだけにする (${declaring.length} 件が宣言している)` });
  const tierAdr = accepted.find(a => Array.isArray(a.fm.tiers) && a.fm.tiers.length);
  // ティアのフォルダと provides (契約を提供するか) を引くので、id だけでなくティアの定義ごと渡す
  const tiers = tierAdr ? tierAdr.fm.tiers.filter(t => t && t.id) : null;
  const capAdr = accepted.find(a => hasScope(a.fm, 'testing') && a.fm.capabilities);
  const browser = capAdr ? Boolean(capAdr.fm.capabilities.browser) : undefined;
  for (const { file, fm } of declaring) {
    if (!hasScope(fm, 'system')) errors.push({ file, message: '機械チェックの ADR (checks を宣言する) は scope に system を含む必要がある' });
    for (const m of validateChecks(fm.checks, tiers, { browser })) errors.push({ file, message: m });
  }
  // 機械チェックの ADR が無ければ、検査のコマンドが 1 つも決まらない (言語ごとの既定は無い。0.5.0)
  if (!declaring.length && tiers) errors.push({ file: tierAdr.file, message: '機械チェックの ADR が無い (checks を宣言する accepted の ADR が 1 つ必要。ティアごとのコマンド・リポ全体のコマンド・テスト用の DB・CI の準備を書く。言語ごとの既定は無い)' });
  return errors;
}

/**
 * step 定義の言語とシナリオの置き場 (テスト方針の ADR の testing。0.5.0) の検査。
 * - testing を宣言する accepted ADR は 1 つまでで、scope に testing を含む。テスト方針の ADR (scope に testing を含む) があれば、必ず宣言する
 * - 欄は steps と scenarios だけ。step 定義の置き場 (steps か scenarios.steps) は必ず決める (ティアの言語から推し量らない)。
 *   欄の形は d2-common/scripts/lib/scenarios.js の validateTesting が見る
 */
function testingStackErrors(adrs) {
  const { validateTesting } = require('../../d2-common/scripts/lib/scenarios');
  const errors = [];
  const accepted = adrs.filter(a => a.fm && isAccepted(a.fm));
  const declaring = accepted.filter(a => a.fm.testing !== undefined);
  if (declaring.length > 1) errors.push({ file: declaring.map(d => d.file).join(', '), message: `testing を宣言する accepted ADR は 1 つだけにする (${declaring.length} 件が宣言している)` });
  for (const { file, fm } of declaring) {
    if (!hasScope(fm, 'testing')) errors.push({ file, message: 'testing (step 定義の言語とシナリオの置き場) は scope に testing を含む ADR だけが宣言できる' });
  }
  const tierAdr = accepted.find(a => declaresTiers(a.fm));
  if (!tierAdr) return errors; // ティア構成が無い誤りは tierStructureErrors が出す
  if (!declaring.length) {
    // テスト方針の ADR があるのに testing が無ければ、step 定義の置き場が決まらない
    // (テスト方針の ADR そのものが無い構成は、ここでは問わない。実行設定を作る genConfig.js が、決まっていないと止める)
    const testingAdr = accepted.find(a => hasScope(a.fm, 'testing'));
    if (testingAdr) for (const m of validateTesting(undefined)) errors.push({ file: testingAdr.file, message: m });
    return errors;
  }
  for (const m of validateTesting(declaring[0].fm.testing)) errors.push({ file: declaring[0].file, message: m });
  return errors;
}

/**
 * 取り込みの方式 (delivery。0.5.0) の検査。値 (pr | local) はスキーマが見る。
 * - delivery を宣言する accepted ADR は 1 つまでで、scope に system を含む (書かなければ pr)
 */
function deliveryErrors(adrs) {
  const errors = [];
  const declaring = adrs.filter(a => a.fm && isAccepted(a.fm) && a.fm.delivery !== undefined);
  if (declaring.length > 1) errors.push({ file: declaring.map(d => d.file).join(', '), message: `delivery (取り込みの方式) を宣言する accepted ADR は 1 つだけにする (${declaring.length} 件が宣言している)` });
  for (const { file, fm } of declaring) {
    if (!hasScope(fm, 'system')) errors.push({ file, message: 'delivery (取り込みの方式) は scope に system を含む ADR だけが宣言できる' });
  }
  return errors;
}

function validateAdrDir(dir) {
  const { adrs, errors } = loadAdrDir(dir);
  errors.push(...deliveryErrors(adrs));
  errors.push(...crossAdrErrors(adrs));
  errors.push(...tierStructureErrors(adrs));
  errors.push(...testingCapabilityErrors(adrs));
  errors.push(...testingStackErrors(adrs));
  errors.push(...ruleCoverageErrors(adrs));
  errors.push(...checksErrors(adrs));
  return { adrs, errors };
}

function main(argv) {
  const args = argv.filter(a => !a.startsWith('--'));
  const flags = new Set(argv.filter(a => a.startsWith('--')));
  if (!args.length) { console.error('Usage: node validateAdr.js <adr-dir> [--json]'); return 2; }
  const dir = path.resolve(args[0]);
  if (!fs.existsSync(dir)) { console.error(`Directory not found: ${dir}`); return 2; }
  const { adrs, errors } = validateAdrDir(dir);
  if (!errors.length) {
    console.log(`PASS: ${dir}`);
    console.log(`  ADRs: ${adrs.length}`);
    if (flags.has('--json')) console.log(JSON.stringify({ status: 'pass', count: adrs.length }, null, 2));
    return 0;
  }
  console.log(`FAIL: ${dir}`);
  console.log(`  ${errors.length} error(s):`);
  for (const e of errors) console.log(`  - ${e.file}: ${e.message}`);
  if (flags.has('--json')) console.log(JSON.stringify({ status: 'fail', errors }, null, 2));
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { ADR_FILE_RE, parseFrontMatter, loadAdrDir, misnamedAdrFiles, crossAdrErrors, tierStructureErrors, testingCapabilityErrors, testingStackErrors, ruleCoverageErrors, checksErrors, deliveryErrors, validateAdrDir };
