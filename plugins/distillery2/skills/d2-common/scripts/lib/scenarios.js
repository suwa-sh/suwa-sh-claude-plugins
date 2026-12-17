'use strict';
/**
 * scenarios.js — シナリオの置き場 (機能のシナリオ・受入のシナリオ・step 定義・support) を、実行設定から引く (0.5.0)
 *
 * 0.4.0 までは `features/<業務>/<slug>.feature`・`features/acceptance/`・`features/step_definitions/`・`features/support/` を
 * 各スクリプトと手順書が直書きしていた。置き場はテスト方針の ADR (scope に testing を含む) の front matter の
 * `testing` で決め、genConfig が設定 (.distillery/config.yaml) の `testing` に写す (scenarios は、既定と同じ欄は書かない)。
 * `testing` の欄は steps と scenarios の 2 つだけ (drivers と db は 0.5.0 で外した。テストの土台は担当が作り、どのスクリプトも読まない)。
 * step 定義の置き場は必ず決める: `testing.steps` (step 定義の言語。既定の置き場の拡張子が決まる) か `testing.scenarios.steps` (置き場のひな形) のどちらか。
 * ティアの言語から推し量らない (言語ごとの既定をプラグインに持たない)。
 *
 *   testing:
 *     steps: javascript                                        # step 定義の言語 (typescript / javascript)。既定の置き場の拡張子 (ts / js) が決まる
 *     scenarios:
 *       uc: features/uc/<slug>.feature                         # 機能のシナリオの置き場のひな形 (<業務> と <slug> を置き換える)
 *       acceptance: ["features/atdd/**\/*.feature"]            # 受入のシナリオの置き場 (glob の配列。機能のシナリオのファイルは常に含む)
 *       steps: features/uc/steps/<slug>.steps.js               # step 定義の置き場のひな形
 *       acceptance_steps: features/atdd/steps/<slug>.steps.js  # 受入のシナリオの step 定義の置き場のひな形 (既定は steps と同じ)
 *       support: ["features/support/**"]                       # World・hooks・ドライバなどの置き場 (glob の配列)
 *       acceptance_first: true                                 # 受入のシナリオが先にある (シナリオの段で不足分だけ足す)
 *
 * シナリオを読む・探す処理はここだけに置く。使う側: checkScenario (網羅の検査)、runState の scenario-approve (承認の指紋)、
 * feedbackBatch (完了済みの機能の変更の検出)、resumeAfterUpstream (パス → 段)、extractAsBuilt と genDocsReadme (機能 → シナリオのファイル)、
 * generators (文書の入口の入力)。
 * 機能に属するシナリオ = Feature・Scenario・Examples のタグで `@uc:<slug>` が効くシナリオ (複数の機能に属してよい)。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseYaml } = require('./yaml');
const { parseFeature, parseAcceptanceTag } = require('./gherkin');
const G = require('./glob');
const validScenarioSlug = (value) => typeof value === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);

/** ひな形の置き換え */
const PH_BUSINESS = '<業務>';
const PH_SLUG = '<slug>';
const KEYS = ['uc', 'acceptance', 'steps', 'acceptance_steps', 'support', 'acceptance_first'];
/** testing の欄 */
const TESTING_KEYS = ['steps', 'scenarios'];
/** 0.5.0 で外した testing の欄 (書いてあれば誤りにして、外したことを伝える) */
const REMOVED_TESTING_KEYS = ['drivers', 'db'];
/** step 定義の言語 (シナリオの道具 cucumber-js が読む形)。ext は step 定義の既定の置き場の拡張子 */
const STEP_LANGS = {
  typescript: { ext: 'ts' },
  javascript: { ext: 'js' },
};
/** 設定が無い・設定に step の言語が無いときの拡張子 (0.4.0 までと同じ。決定の記録を検査する側は、決まっていなければ誤りにする) */
const DEFAULT_STEP_EXT = 'ts';

/** 既定の置き場 (0.4.0 までの固定の置き場)。stepExt は step 定義の拡張子 (STEP_LANGS の ext) */
function defaultScenarios(stepExt = DEFAULT_STEP_EXT) {
  const steps = `features/step_definitions/${PH_SLUG}.steps.${stepExt}`;
  return {
    uc: `features/${PH_BUSINESS}/${PH_SLUG}.feature`,
    acceptance: ['features/acceptance/**/*.feature'],
    steps,
    acceptance_steps: steps,
    support: ['features/support/**'],
    acceptance_first: false,
  };
}

const posix = (p) => String(p).split(path.sep).join('/');
const norm = (p) => posix(p).replace(/^\.\//, '').replace(/\/+$/, '');
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** glob → リポ相対のパスに当てる正規表現。読み方は lib/glob.js の 1 か所 (`**`・`*`・`{a,b}`) */
function globToRe(glob) {
  return G.globToRe(norm(glob));
}

/** ひな形 → glob。<業務> は深さを問わない (`**`)、<slug> は渡せばその値、無ければ `*` */
function templateGlob(template, slug = null) {
  return norm(template).split(`${PH_BUSINESS}/`).join('**/').split(PH_BUSINESS).join('*').split(PH_SLUG).join(slug || '*');
}

/** ひな形 → パス。uc は use-cases.yaml の行 ({slug, business}) */
function fillTemplate(template, uc) {
  return norm(template).split(PH_BUSINESS).join(String((uc && uc.business) || '')).split(PH_SLUG).join(String((uc && uc.slug) || ''));
}

/** glob やひな形の、ワイルドカードや置き換えより前の固定のフォルダ (無ければ '')。例: features/uc/<slug>.feature → features/uc */
function staticRoot(pattern) {
  const segs = norm(pattern).split('/');
  const out = [];
  for (const s of segs.slice(0, -1)) {
    if (/[*<]/.test(s)) break;
    out.push(s);
  }
  return out.join('/');
}

/** 入れ子のフォルダを外側の 1 つにまとめる (features と features/acceptance → features) */
function outermost(dirs) {
  const uniq = [...new Set(dirs)].sort((a, b) => a.length - b.length);
  const out = [];
  for (const d of uniq) if (!out.some((o) => o === '' || d === o || d.startsWith(`${o}/`))) out.push(d);
  return out;
}

const isRelPattern = (s) => typeof s === 'string' && s.trim() !== '' && !s.startsWith('/') && !norm(s).split('/').includes('..');
const placeholders = (s) => String(s).match(/<[^>]*>/g) || [];

/**
 * 欄の検査 (テスト方針の ADR の testing.scenarios)。誤りの文の配列を返す (空なら通る)
 */
function validateScenarios(declared) {
  if (declared === undefined || declared === null) return [];
  if (typeof declared !== 'object' || Array.isArray(declared)) return [`testing.scenarios は {${KEYS.join(', ')}} の形にする`];
  const errors = [];
  for (const k of Object.keys(declared)) if (!KEYS.includes(k)) errors.push(`testing.scenarios に知らない欄: ${k} (使える欄: ${KEYS.join(' / ')})`);
  const template = (k, { business, suffix }) => {
    const v = declared[k];
    if (v === undefined) return;
    if (!isRelPattern(v)) { errors.push(`testing.scenarios.${k} はリポのルートからの相対パスのひな形にする (先頭の / と .. は使えない): ${JSON.stringify(v)}`); return; }
    if (v.includes('*')) errors.push(`testing.scenarios.${k} はひな形で、glob (*) は書けない: ${JSON.stringify(v)}`);
    if (!v.includes(PH_SLUG)) errors.push(`testing.scenarios.${k} には ${PH_SLUG} が要る (機能ごとのファイルを決める): ${JSON.stringify(v)}`);
    const allowed = business ? [PH_SLUG, PH_BUSINESS] : [PH_SLUG];
    for (const ph of placeholders(v)) if (!allowed.includes(ph)) errors.push(`testing.scenarios.${k} に知らない置き換え: ${ph} (使えるのは ${allowed.join(' / ')})`);
    if (suffix && !v.endsWith(suffix)) errors.push(`testing.scenarios.${k} は ${suffix} で終わる: ${JSON.stringify(v)}`);
  };
  const globs = (k, { suffix }) => {
    const v = declared[k];
    if (v === undefined) return;
    if (!Array.isArray(v)) { errors.push(`testing.scenarios.${k} は glob の配列にする`); return; }
    for (const g of v) {
      if (!isRelPattern(g)) errors.push(`testing.scenarios.${k} の glob はリポのルートからの相対パスにする (先頭の / と .. は使えない): ${JSON.stringify(g)}`);
      else if (placeholders(g).length) errors.push(`testing.scenarios.${k} は glob で、置き換え (${placeholders(g).join(' ')}) は書けない: ${JSON.stringify(g)}`);
      else if (suffix && !g.endsWith(suffix)) errors.push(`testing.scenarios.${k} の glob は ${suffix} で終わる: ${JSON.stringify(g)}`);
      else if (G.globProblems(g).length) errors.push(`testing.scenarios.${k} の glob に、読めない書き方がある: ${JSON.stringify(g)} (${G.globProblems(g).join('、')}。${G.GLOB_SYNTAX})`);
    }
  };
  template('uc', { business: true, suffix: '.feature' });
  globs('acceptance', { suffix: '.feature' });
  template('steps', { business: false });
  template('acceptance_steps', { business: false });
  globs('support', {});
  if (declared.acceptance_first !== undefined && typeof declared.acceptance_first !== 'boolean') errors.push('testing.scenarios.acceptance_first は true か false にする');
  if (declared.acceptance_first === true && Array.isArray(declared.acceptance) && declared.acceptance.length === 0) {
    errors.push('testing.scenarios.acceptance_first が true なのに、acceptance (受入のシナリオの置き場) が空');
  }
  return errors;
}

/**
 * 書いた欄 (declared。無ければ null) に既定を補った置き場。
 * custom は、既定と違う欄が 1 つでもあるか (承認の指紋の作り方がこれで変わる。scenarioFingerprints)
 */
function resolveScenarios(declared, stepExt = DEFAULT_STEP_EXT) {
  const d = declared && typeof declared === 'object' && !Array.isArray(declared) ? declared : {};
  const def = defaultScenarios(stepExt);
  const steps = typeof d.steps === 'string' ? norm(d.steps) : def.steps;
  const layout = {
    uc: typeof d.uc === 'string' ? norm(d.uc) : def.uc,
    acceptance: Array.isArray(d.acceptance) ? d.acceptance.map(norm) : def.acceptance,
    steps,
    // 受入の step 定義を書かなければ、機能の step 定義と同じ置き場
    acceptance_steps: typeof d.acceptance_steps === 'string' ? norm(d.acceptance_steps) : steps,
    support: Array.isArray(d.support) ? d.support.map(norm) : def.support,
    acceptance_first: d.acceptance_first === true,
  };
  layout.custom = Boolean(scenariosForConfig(layout, stepExt));
  return layout;
}

/** 設定に書く testing.scenarios (既定と違う欄だけ。全部が既定どおりなら null = 設定に書かない) */
function scenariosForConfig(declared, stepExt = DEFAULT_STEP_EXT) {
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) return null;
  const def = defaultScenarios(stepExt);
  const steps = typeof declared.steps === 'string' ? norm(declared.steps) : def.steps;
  const out = {};
  if (typeof declared.uc === 'string' && norm(declared.uc) !== def.uc) out.uc = norm(declared.uc);
  if (Array.isArray(declared.acceptance) && !sameList(declared.acceptance.map(norm), def.acceptance)) out.acceptance = declared.acceptance.map(norm);
  if (steps !== def.steps) out.steps = steps;
  if (typeof declared.acceptance_steps === 'string' && norm(declared.acceptance_steps) !== steps) out.acceptance_steps = norm(declared.acceptance_steps);
  if (Array.isArray(declared.support) && !sameList(declared.support.map(norm), def.support)) out.support = declared.support.map(norm);
  if (declared.acceptance_first === true) out.acceptance_first = true;
  return Object.keys(out).length ? out : null;
}

/** step 定義の言語 (testing.steps) から、既定の置き場の拡張子 */
function stepExtOf(testing) {
  const lang = testing && typeof testing === 'object' ? STEP_LANGS[testing.steps] : null;
  return lang ? lang.ext : DEFAULT_STEP_EXT;
}

/** 設定 (.distillery/config.yaml を読んだもの) の置き場。testing.scenarios が無ければ既定 */
function scenariosOf(config) {
  const testing = config && config.testing;
  return resolveScenarios(testing && testing.scenarios, stepExtOf(testing));
}

const STEPS_UNDECIDED = `step 定義の置き場が決まっていない。テスト方針の ADR の testing に、steps (step 定義の言語: ${Object.keys(STEP_LANGS).join(' / ')}) か scenarios.steps (置き場のひな形。例 "features/steps/<slug>.steps.py") を書く (ティアの言語からは決めない)`;

/**
 * テスト方針の ADR の testing の検査。誤りの文の配列を返す (空なら通る)。
 * declared が無い (null / undefined) ときも、step 定義の置き場が決まらないので誤り
 */
function validateTesting(declared) {
  if (declared === undefined || declared === null) return [`testing: ${STEPS_UNDECIDED}`];
  if (typeof declared !== 'object' || Array.isArray(declared)) return [`testing は {${TESTING_KEYS.join(', ')}} の形にする`];
  const errors = [];
  for (const k of Object.keys(declared)) {
    if (REMOVED_TESTING_KEYS.includes(k)) errors.push(`testing.${k} は 0.5.0 で外した (テストの土台は担当が作る。シナリオが対象を動かす口とテスト用の DB は、決定の本文・rules と、機械チェックの ADR の checks.test_db に書く)`);
    else if (!TESTING_KEYS.includes(k)) errors.push(`testing に知らない欄: ${k} (使える欄: ${TESTING_KEYS.join(' / ')})`);
  }
  if (declared.steps !== undefined && !STEP_LANGS[declared.steps]) errors.push(`testing.steps に知らない値: ${JSON.stringify(declared.steps)} (${Object.keys(STEP_LANGS).join(' / ')}。ほかの言語の step 定義は、testing.scenarios.steps に置き場のひな形を書く)`);
  errors.push(...validateScenarios(declared.scenarios));
  const scenarios = declared.scenarios && typeof declared.scenarios === 'object' ? declared.scenarios : {};
  if (declared.steps === undefined && scenarios.steps === undefined) errors.push(`testing: ${STEPS_UNDECIDED}`);
  return errors;
}

/**
 * 設定に書く testing ({steps?, scenarios?})。steps は書いたときだけ、scenarios は既定と違う欄だけ。
 * step 定義の置き場が決まっていなければ投げる (既定で補わない)
 */
function testingForConfig(declared) {
  const errors = validateTesting(declared);
  if (errors.length) throw new Error(errors.join('\n'));
  const scenarios = scenariosForConfig(declared.scenarios, stepExtOf(declared));
  return { ...(declared.steps !== undefined ? { steps: declared.steps } : {}), ...(scenarios ? { scenarios } : {}) };
}

/** リポの設定から置き場を引く。設定が無い・読めないときは既定 (0.4.0 までと同じ) */
function loadScenarios(root, configRel = '.distillery/config.yaml') {
  const p = path.resolve(root, configRel);
  let cfg = null;
  if (fs.existsSync(p)) { try { cfg = parseYaml(fs.readFileSync(p, 'utf8')); } catch { cfg = null; } }
  return scenariosOf(cfg);
}

const lay = (layout) => layout || resolveScenarios(null);

/** 機能のシナリオのファイル (リポ相対)。uc は use-cases.yaml の行 ({slug, business}) */
function ucFeaturePath(layout, uc) { return fillTemplate(lay(layout).uc, uc); }
/** 機能の step 定義のファイル (リポ相対) */
function stepFilePath(layout, slug) { return fillTemplate(lay(layout).steps, { slug }); }
/** 受入のシナリオの step 定義のファイル (リポ相対) */
function acceptanceStepFilePath(layout, slug) { return fillTemplate(lay(layout).acceptance_steps, { slug }); }

/** リポの下で条件に当たるファイル。生成する一括チェックでも同じ探索を使う。 */
function listScenarioFiles(root, dirs, matches) {
  const out = new Set();
  let realRoot;
  try { realRoot = fs.realpathSync(root); } catch { return []; }
  const inside = (abs, rel) => {
    const target = fs.realpathSync(abs);
    const fromRoot = path.relative(realRoot, target);
    if (fromRoot === '..' || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
      throw new Error(`シナリオの探索先がリポの外を指しています: ${rel}`);
    }
    return target;
  };
  const ancestors = new Set();
  const walk = (rel) => {
    const abs = path.join(realRoot, rel);
    let target;
    let entries;
    try {
      target = inside(abs, rel);
      if (ancestors.has(target)) throw new Error(`シナリオの探索先が循環しています: ${rel}`);
      entries = fs.readdirSync(target, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
      if (error.code === 'ELOOP') throw new Error(`シナリオの探索先が循環しています: ${rel}`, { cause: error });
      throw error;
    }
    ancestors.add(target);
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(r); continue; }
      const include = matches(r);
      if (e.isFile() && include) out.add(r);
      if (!e.isSymbolicLink()) continue;
      let stat;
      try { stat = fs.statSync(inside(path.join(realRoot, r), r)); }
      catch (error) {
        if (error.code === 'ENOENT' && !include) continue;
        if (error.code === 'ELOOP') throw new Error(`シナリオの探索先が循環しています: ${r}`, { cause: error });
        throw error;
      }
      if (stat.isDirectory()) walk(r);
      else if (stat.isFile() && include) out.add(r);
    }
    ancestors.delete(target);
  };
  for (const dir of dirs) walk(dir);
  return [...out].sort();
}

/** root の下で、glob のどれかに当たるファイル (リポ相対・昇順)。node_modules と .git は見ない */
function listByGlobs(root, globs) {
  const patterns = globs.map(globToRe);
  return listScenarioFiles(root, outermost(globs.map(staticRoot)), file => patterns.some(pattern => pattern.test(file)));
}

/** 受入のシナリオの置き場にあるファイル (リポ相対・昇順) */
function acceptanceFeatureFiles(root, layout) { return listByGlobs(root, lay(layout).acceptance); }

/**
 * 機能のシナリオのファイルを探す (リポ相対・昇順)。業務の名前が分からなくても探せるよう、<業務> は深さを問わずに当てる。
 * 受入のシナリオの置き場にあるファイルは除く。0 件・複数件の扱いは呼ぶ側が決める
 */
function findUcFeatures(root, layout, slug) {
  const l = lay(layout);
  const acc = l.acceptance.map(globToRe);
  return listByGlobs(root, [templateGlob(l.uc, slug)]).filter((p) => !acc.some((re) => re.test(p)));
}

/** シナリオのファイルを置くフォルダ (リポ相対。入れ子は外側にまとめる)。既定は ['features'] */
function scenarioRoots(layout) {
  const l = lay(layout);
  return outermost([staticRoot(l.uc), ...l.acceptance.map(staticRoot)]);
}

/** step 定義と support を置くフォルダ (リポ相対)。既定は ['features/step_definitions', 'features/support'] */
function stepRoots(layout) {
  const l = lay(layout);
  return outermost([staticRoot(l.steps), staticRoot(l.acceptance_steps), ...l.support.map(staticRoot)]);
}

/** シナリオと step を置く、リポ直下の名前 (commit や検査の対象にするパスの組み立てに使う)。既定は ['features'] */
function scenarioTopDirs(layout) {
  return [...new Set([...scenarioRoots(layout), ...stepRoots(layout)].map((d) => d.split('/')[0]).filter(Boolean))];
}

const under = (p, dirs) => dirs.some((d) => d === '' || p.startsWith(`${d}/`));
/** シナリオのファイルか (置き場のフォルダの下の *.feature) */
function isScenarioPath(layout, p) { const s = norm(p); return s.endsWith('.feature') && under(s, scenarioRoots(layout)); }
/** step 定義か support のファイルか (置き場のフォルダの下) */
function isStepPath(layout, p) { const s = norm(p); return !s.endsWith('.feature') && under(s, stepRoots(layout)); }

/** 所属と受入基準の対応を決める Feature と Scenario のタグ */
function effectiveTags(feature, scenario) {
  return [...feature.tags, ...(scenario.tags || [])];
}
/** シナリオが対応する受入基準 (同じタグは一度だけ数える) */
function criteriaTags(feature, scenario) {
  return [...new Set(effectiveTags(feature, scenario))].flatMap(tag => {
    const criterion = parseAcceptanceTag(tag);
    return criterion ? [{ tag, ...criterion, id: `${criterion.spec}-${criterion.n}` }] : [];
  });
}
/** シナリオが属する機能の slug (タグ `@uc:<slug>`。複数あってよい) */
function ucSlugsOf(feature, scenario) {
  return [...new Set(effectiveTags(feature, scenario).filter((t) => t.startsWith('@uc:')).map((t) => t.slice(4)))];
}
/** シナリオがその機能に属するか */
function belongsTo(feature, scenario, slug) { return effectiveTags(feature, scenario).includes(`@uc:${slug}`); }

/**
 * 機能に属するシナリオを、設定にあるすべての置き場から集める。
 * @param {string} root リポのルート
 * @param {object} layout 置き場 (scenariosOf / loadScenarios)
 * @param {string} slug 機能の slug
 * @param {{mainFile?: string}} [opts] mainFile: 機能のシナリオのファイル (リポ相対か絶対)。渡さなければ置き場から探す
 * @returns {{file: string, feature: object, scenario: object, tags: string[]}[]} file はリポ相対。ファイルの昇順 → ファイルの中の順
 */
function ucScenarios(root, layout, slug, opts = {}) {
  const mains = opts.mainFile ? [posix(path.relative(root, path.resolve(root, opts.mainFile)))] : findUcFeatures(root, layout, slug);
  const files = [...new Set([...mains, ...acceptanceFeatureFiles(root, layout)])];
  const out = [];
  for (const file of files) {
    const abs = path.resolve(root, file);
    if (!fs.existsSync(abs)) continue;
    const feature = parseFeature(fs.readFileSync(abs, 'utf8'));
    for (const scenario of feature.scenarios) if (belongsTo(feature, scenario, slug)) out.push({ file, feature, scenario, tags: effectiveTags(feature, scenario) });
  }
  return out;
}

const stepShape = (st) => ({ keyword: st.keyword, text: st.text, ...(st.docString !== undefined ? { docString: st.docString } : {}), ...(st.table ? { table: st.table } : {}) });

/**
 * 1 つのファイルの中の「その機能に属するシナリオ」の内容の指紋 (属するシナリオが無ければ null)。
 * 入れるもの: 背景の step、属するシナリオの名前・タグ・step・例の表。行番号とコメントは入れない (ほかのシナリオが増減しても変わらない)。
 * タグのうち、ほかの機能の `@uc:` は入れない (同じシナリオにほかの機能が足されても、この機能の承認は無効にならない)
 */
function ucScenarioFingerprint(feature, slug) {
  const mine = feature.scenarios.filter((s) => belongsTo(feature, s, slug));
  if (!mine.length) return null;
  const keepTag = (t) => !t.startsWith('@uc:') || t === `@uc:${slug}`;
  const shape = {
    background: feature.background ? feature.background.steps.map(stepShape) : [],
    scenarios: mine.map((s) => ({
      name: s.name,
      tags: [...new Set(effectiveTags(feature, s).filter(keepTag))].sort(),
      steps: s.steps.map(stepShape),
      examples: (s.examples || []).map((e) => ({ name: e.name, tags: (e.tags || []).filter(keepTag).sort(), rows: e.rows })),
    })),
  };
  return sha256(JSON.stringify(shape));
}

module.exports = {
  KEYS, TESTING_KEYS, STEP_LANGS, PH_BUSINESS, PH_SLUG, DEFAULT_STEP_EXT,
  validateTesting, testingForConfig, validScenarioSlug,
  defaultScenarios, validateScenarios, resolveScenarios, scenariosForConfig, scenariosOf, loadScenarios,
  globToRe, templateGlob, staticRoot, listByGlobs, listScenarioFiles,
  ucFeaturePath, stepFilePath, acceptanceStepFilePath, acceptanceFeatureFiles, findUcFeatures,
  scenarioRoots, stepRoots, scenarioTopDirs, isScenarioPath, isStepPath,
  effectiveTags, criteriaTags, ucSlugsOf, belongsTo, ucScenarios, ucScenarioFingerprint,
};
