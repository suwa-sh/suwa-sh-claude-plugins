'use strict';
/**
 * skeleton.js — TypeScript の組の骨格 (profile.json の skeleton.module。genSkeleton.js と genQlty.js が読む)
 *
 * 宣言 (profile.json の skeleton.tier / skeleton.repo) で書けない分をここに持つ:
 *   ティア: package.json / tsconfig.json / vitest の設定 2 つ / 空のエントリ / 画面の土台 (React の SPA・Tailwind)
 *   リポ直下: package.json に足す workspaces・スクリプト・devDependencies、biome.json
 *   --migrate: 前の版が作ったファイルの移行
 *   qlty: biome の版の固定
 * ひな形のファイルは templates/ にある。この組のフォルダの外は、画面のスタイルの 2 つの形 (d2-foundation/scripts/spaStyles.js) だけを読む。
 */
const fs = require('node:fs');
const path = require('node:path');

const TEMPLATES = path.join(__dirname, 'templates');
const template = (rel) => fs.readFileSync(path.join(TEMPLATES, rel), 'utf8');

/**
 * ルートの package.json に足す (TypeScript のティアがあるときだけ)。tiers は [{dir: ティアのフォルダ, name: スクリプトの名前に使う名前}]。
 * テストの方式で決まる依存 (pglite・supertest・tsx) は base (genSkeleton.js の TESTING_PACKAGES) にあるときだけ入れる (並びは 0.4.0 までと同じ)。
 * supertest は、生成される契約テスト (OpenAPI) も使うので、backend のティアがあれば http のドライバが無くても入れる
 */
function rootPackage(base, tiers, hasFrontend, hasBackend = true) {
  const fromBase = (name) => base.devDependencies[name];
  const scripts = {
    lint: 'echo "run per-workspace lint via -w"',
    typecheck: 'echo "run per-workspace typecheck via -w"',
    format: 'biome format --write .',
    'format:check': 'biome format .',
    ...base.scripts,
  };
  for (const { dir, name } of tiers) {
    scripts[`test:${name}`] = `npm run test -w ${dir}`;
    scripts[`lint:${name}`] = `npm run lint -w ${dir}`;
    scripts[`typecheck:${name}`] = `npm run typecheck -w ${dir}`;
    scripts[`test:contract:${name}`] = `npm run test:contract -w ${dir}`;
  }
  const devDependencies = {
    '@biomejs/biome': BIOME_VERSION, // exact (biome.json の $schema と qlty の版と揃える)
    '@cucumber/cucumber': fromBase('@cucumber/cucumber'),
    '@electric-sql/pglite': fromBase('@electric-sql/pglite'),
    '@redocly/cli': '^2.4.0',
    '@apidevtools/json-schema-ref-parser': '^15.1.0',
    'dependency-cruiser': '^18.4.0',
    vitest: '^4.1.11', // それ未満は CVE-2026-84373 (@vitest/mocker) が未修正 (OSV: fixed 4.1.11)
    supertest: fromBase('supertest') ?? (hasBackend ? '^7.3.0' : undefined),
    '@types/supertest': fromBase('@types/supertest') ?? (hasBackend ? '^7.2.1' : undefined),
    '@playwright/test': '^1.63.0',
    ajv: '^8.20.0',
    'ajv-formats': '^3.0.1',
    tsx: fromBase('tsx'),
    typescript: '^5.9.0',
    '@types/node': '^26.0.0', // app tsconfig の types: ['node']
  };
  if (hasFrontend) {
    devDependencies.react = '^19.2.0';
    devDependencies['react-dom'] = '^19.2.0';
    devDependencies['@types/react'] = '^19.2.0';
    devDependencies['@types/react-dom'] = '^19.2.0';
    // frontend の vitest.config.ts は environment: 'jsdom' を使うので jsdom を依存に加える (指摘 2)。
    devDependencies.jsdom = '^25.0.0';
  }
  for (const k of Object.keys(devDependencies)) if (devDependencies[k] === undefined) delete devDependencies[k];
  // 土台にあって上の並びに無い依存は、後ろに足す
  for (const [k, v] of Object.entries(base.devDependencies)) if (devDependencies[k] === undefined) devDependencies[k] = v;
  // apps/ の直下でないティアのフォルダは、workspaces に 1 つずつ足す
  const workspaces = ['apps/*', 'packages/*', ...tiers.map((t) => t.dir).filter((d) => !/^apps\/[^/]+$/.test(d))];
  const { scripts: _s, devDependencies: _d, ...rest } = base;
  return { ...rest, type: 'module', workspaces, scripts, devDependencies };
}

// biome の版は 1 か所で決める。npm の devDependency (exact)、biome.json の $schema、qlty の biome プラグイン (genQlty.js) を同じ版にする
// (版が違うと biome が「schema と CLI の版が一致しない」を medium で出し、qlty のゲートが落ちる)
const BIOME_VERSION = '2.2.5';

// 既存リポ (package.json が既にある) では、そのリポが使っている biome の版を qlty 側に使う (Codex 0.1.11 指摘 1)。
// lockfile の解決済み版 → package.json の devDependency (範囲指定の ^ ~ を落とす) → 既定 の順。
function readJsonSafe(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function existingBiomeVersion(cwd) {
  const lock = readJsonSafe(path.resolve(cwd, 'package-lock.json'));
  const locked = lock?.packages?.['node_modules/@biomejs/biome']?.version;
  if (locked && /^\d+\.\d+\.\d+$/.test(locked)) return locked;
  const pkg = readJsonSafe(path.resolve(cwd, 'package.json'));
  const dep = pkg?.devDependencies?.['@biomejs/biome'] ?? pkg?.dependencies?.['@biomejs/biome'];
  const m = dep && String(dep).match(/(\d+\.\d+\.\d+)/);
  if (m) return m[1];
  const schema = readJsonSafe(path.resolve(cwd, 'biome.json'))?.$schema;
  const s = schema && String(schema).match(/\/schemas\/(\d+\.\d+\.\d+)\//);
  return s ? s[1] : null;
}

// 生成物と文書類はルートの整形・lint から外す。リポ全体の format (`npx biome format .`。0.3.0) が対象にするのはルートの設定・features・packages のコード。
// - 契約の codegen / bundle、契約テスト: 生成 .ts 先頭の `biome-ignore-all format` は biome 2.2.5 では効かない (0.1.13 実走で実測。2.5.14 では効く)
// - scripts/check.mjs と .dependency-cruiser.cjs: 作り直して `--check` で鮮度を見る生成物なので、整形すると鮮度の検査で差分になる
// - docs: 文書類 (要求の JSON、d2-design の Storybook の元。packages/ui へは取り込むときに整形する)。md と yaml は qlty が見る
// フォルダは `!` で書く: `!!packages/contracts` は biome 2.2.5 でフォルダを外さない (0.3.0 の実地確認で実測。`!packages/contracts` は外し、明示したパスも無視する)。
// 末尾に `/**` を付けない: biome 2.2.0 以降の既定の規則 useBiomeIgnoreFolder が `!**/test/contract/**` を違反にし、
// qlty の quality ゲートで ③ のチェックポイントが落ちる (0.1.22 の試し運転で実測。https://biomejs.dev/linter/rules/use-biome-ignore-folder/)
// - .distillery: distillery2 のスクリプトと担当が書く記録 (run の印・引き継ぎの写し)。qlty も外している。整形の対象にすると、
//   スクリプトが書いた 1 行の JSON で static ゲートが止まる (0.3.0 の実地確認で 2 回。`!.distillery` で外れることは biome 2.2.5 で実測)
const BIOME_FILES_INCLUDES = ['**', '!packages/contracts', '!contracts/generated', '!docs', '!**/test/contract', '!scripts/check.mjs', '!.dependency-cruiser.cjs', '!.distillery'];
// 前の版が書いた除外。migrate で上の形に置き換える (0.1.15〜0.1.22 の `/**` 付き、0.1.23〜0.2.0 の `!!`)
const LEGACY_BIOME_INCLUDES = {
  '!**/test/contract/**': '!**/test/contract',
  '!!packages/contracts': '!packages/contracts',
  '!!contracts/generated': '!contracts/generated',
  '!!docs/design/storybook-app': '!docs',
};
// biome.json (リポルート): formatter / linter を有効化する。format:check = `biome format .`, lint = `biome lint .`。
/** 生成物 (リポのルートからの相対パス) を biome の対象から外す書き方 */
const biomeExcludes = (generated = []) => generated.map((f) => `!${f}`);
const biomeJson = (biomeVersion, generated = []) => JSON.stringify({
  $schema: `https://biomejs.dev/schemas/${biomeVersion}/schema.json`,
  vcs: { enabled: true, clientKind: 'git', useIgnoreFile: true },
  // 生成物 (契約の codegen / bundle / Storybook 出力) はルートの整形・lint から外す (ティアの biome format . には元から入らない)
  files: { ignoreUnknown: true, includes: [...BIOME_FILES_INCLUDES, ...biomeExcludes(generated)] },
  formatter: { enabled: true, indentStyle: 'space', indentWidth: 2, lineWidth: 100 },
  linter: { enabled: true, rules: { recommended: true } },
  javascript: { formatter: { quoteStyle: 'single' } },
}, null, 2) + '\n';

/** 各 app の scripts (実コマンド)。migrate は 0.1.0 の echo プレースホルダをこの値へ置き換える。 */
function appScripts() {
  return {
    'format:check': 'biome format .',
    lint: 'biome lint .',
    typecheck: 'tsc --noEmit -p .',
    // 機械チェックの build (0.3.0)。dist/ に出す (gitignore)。型の検査も含む
    build: 'tsc -p .',
    test: 'vitest run',
    'test:contract': 'vitest run -c vitest.contract.config.ts',
  };
}

// 0.1.0 が生成した app package.json の echo プレースホルダ。値が完全一致するときだけ migrate で
// 実コマンドへ差し替える (指摘 5)。手編集済みの script は触らない。
const LEGACY_APP_SCRIPTS = {
  'format:check': ['echo "format:check placeholder — d2 で本物に差し替える"'],
  lint: ['echo "lint placeholder"'],
  typecheck: ['echo "typecheck placeholder"'],
  test: ['echo "no unit tests yet"'],
  // 0.1.12 以前の 'vitest run test/contract' は単体の include と重なる (0.1.10 実走 ④-5)
  'test:contract': ['echo "no contract tests yet"', 'vitest run test/contract'],
};

/** 各 app の最小 package.json。scripts は実コマンド (vitest / tsc / biome)。実装で必要なら上書きされない。 */
function appPackageJson(name, spa = false) {
  const pkg = { name: `@app/${name}`, version: '0.0.0', private: true, type: 'module', scripts: appScripts() };
  // 画面の土台を置く frontend は vite でビルドする (0.3.0)
  if (spa) { Object.assign(pkg.scripts, SPA_SCRIPTS); pkg.devDependencies = { ...SPA_DEV_DEPENDENCIES }; }
  return JSON.stringify(pkg, null, 2) + '\n';
}

/**
 * 各 app の tsconfig.json。ルートの tsconfig.base.json を継承する。frontend は jsx を有効化する。
 * rootDir は付けない (指摘 1)。付けると include の `test` が rootDir 外になり、契約テスト生成後に
 * `tsc --noEmit -p .` が TS6059 で失敗する。rootDir 未指定なら tsc が入力から推定するので typecheck が通る。
 */
/**
 * biome の JSON 整形に合わせる: 文字列だけの短い配列は 1 行にする (JSON.stringify は常に複数行にするので
 * tsconfig の include が format_check で落ちた。0.1.10 実走 ③-1)。
 */
function stringifyLikeBiome(obj) {
  return JSON.stringify(obj, null, 2).replace(/\[\n\s+("[^"\n]*"(?:,\n\s+"[^"\n]*")*)\n\s*\]/g, (m, inner) => {
    const one = `[${inner.replace(/,\n\s+/g, ', ')}]`;
    return one.length <= 80 ? one : m;
  }) + '\n';
}

function appTsconfig(kind, base = '../../tsconfig.base.json') {
  // types: node は process / Buffer 等を使う実装と test-app のため (0.1.10 実走で実装者が手で足した)
  const compilerOptions = { outDir: 'dist', types: ['node'] };
  if (kind === 'frontend') compilerOptions.jsx = 'react-jsx';
  return stringifyLikeBiome({
    extends: base,
    compilerOptions,
    include: ['src', 'test'],
  });
}

// ---- 画面の土台 (0.3.0) ----------------------------------------------------
// ADR の ui が React の SPA・Tailwind のとき、frontend ティアに「ブラウザで開ける画面」の土台を置く。
// 置かないと最初の画面の機能の担当がそれぞれ土台を作り、作り方が食い違う (会議室の予約の実地確認 2 起動目)。
// 各画面の機能は src/routes.tsx の表に 1 行足すだけにする。ルータのライブラリは ADR が決めていないので使わない。
// 版は 2026-11-04 に npm view で確かめた最新 (d2-design の Storybook と同じ組)。
const SPA_DEV_DEPENDENCIES = {
  '@tailwindcss/vite': '^4.3.4',
  '@vitejs/plugin-react': '^6.2.1',
  tailwindcss: '^4.3.4',
  vite: '^8.3.5',
};
// rootPackageJson の frontend 用と同じ版
const SPA_REACT_DEPENDENCIES = { react: '^19.2.0', 'react-dom': '^19.2.0' };
const SPA_REACT_TYPES = { '@types/react': '^19.2.0', '@types/react-dom': '^19.2.0' };
const SPA_SCRIPTS = {
  dev: 'vite',
  // tsc は型の検査だけ (dist/ は vite が書く)
  build: 'tsc --noEmit -p . && vite build',
  preview: 'vite preview',
};
// 画面の styles.css は spaStyles.js の PLAIN を置く (画面部品を取り込んだら importUi.js が入口を読む形に替える)
const { STYLES_PLAIN } = require('../../../d2-foundation/scripts/spaStyles');

/** ADR の ui から画面の土台を作るか決める。作らないときは理由を返す。ui が無ければ d2-design と同じ既定 (React の SPA・Tailwind) */
function spaPlan(ui, tiers) {
  const fronts = tiers.filter((t) => t.kind === 'frontend');
  if (!fronts.length) return { make: false, reason: 'frontend ティアが無い' };
  ui = ui || {};
  const framework = ui.framework ?? 'react';
  const rendering = ui.rendering ?? 'spa';
  const styling = ui.styling ?? 'tailwind';
  if (framework !== 'react' || rendering !== 'spa' || styling !== 'tailwind') {
    return { make: false, reason: `土台を作るのは React の SPA・Tailwind だけ (ADR: ${framework} / ${rendering} / ${styling})。最初の画面の機能が ADR に従って作る` };
  }
  return { make: true, fronts, title: ui.brand?.name ? String(ui.brand.name) : null };
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SPA_TEMPLATES = ['index.html', 'vite.config.ts', 'src/vite-env.d.ts', 'src/styles.css', 'src/main.tsx', 'src/App.tsx', 'src/routes.tsx'];

/** 画面の土台のファイル ({相対パス: 中身})。ひな形は templates/spa/ (styles.css だけは spaStyles.js の PLAIN) */
function spaFiles(name, plan) {
  const title = escapeHtml(plan.title ?? name);
  const out = {};
  for (const rel of SPA_TEMPLATES) {
    if (rel === 'src/styles.css') out[rel] = STYLES_PLAIN;
    else if (rel === 'index.html') out[rel] = template(`spa/${rel}`).replace('{title}', () => title);
    else out[rel] = template(`spa/${rel}`);
  }
  return out;
}

/** ティアのフォルダから見たルートの tsconfig.base.json */
const tsconfigBaseOf = (dir) => `${path.posix.relative(dir, '.') || '.'}/tsconfig.base.json`;

/** 既にある frontend の package.json に、画面の土台のスクリプトと依存を足す (既定の build だけ置き換える。手で変えたものは触らない) */
function ensureSpaPackage(cwd, rel, created) {
  const p = path.resolve(cwd, rel);
  const pkg = readJsonSafe(p);
  if (!pkg) return;
  const scripts = pkg.scripts || {};
  const dev = pkg.devDependencies || {};
  const deps = pkg.dependencies || {};
  const added = [];
  for (const [k, v] of Object.entries(SPA_SCRIPTS)) {
    if (scripts[k] === v) continue;
    if (scripts[k] === undefined || (k === 'build' && scripts[k] === appScripts().build)) { scripts[k] = v; added.push(`scripts.${k}`); }
  }
  for (const [k, v] of Object.entries(SPA_DEV_DEPENDENCIES)) {
    if (!dev[k] && !deps[k]) { dev[k] = v; added.push(k); }
  }
  // React は新しい root の package.json が持つ (rootPackageJson)。既にある root に無ければ画面のティアに足す (無いと型検査と build が落ちる)
  const rootPkg = readJsonSafe(path.resolve(cwd, 'package.json'));
  if (rootPkg) {
    const has = (k) => [rootPkg.dependencies, rootPkg.devDependencies, deps, dev].some((m) => m && m[k]);
    for (const [k, v] of Object.entries(SPA_REACT_DEPENDENCIES)) if (!has(k)) { deps[k] = v; added.push(k); }
    for (const [k, v] of Object.entries(SPA_REACT_TYPES)) if (!has(k)) { dev[k] = v; added.push(k); }
  }
  if (!added.length) return;
  pkg.scripts = scripts;
  pkg.devDependencies = dev;
  if (Object.keys(deps).length) pkg.dependencies = deps;
  fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + '\n');
  created.push(`${rel} (画面の土台: ${added.join(', ')})`);
}

/**
 * 各 app の vitest 設定。単体 (vitest.config.ts) は src/ だけ、契約テスト (vitest.contract.config.ts) は test/contract/ だけを対象にする
 * (同じ include だと契約テストの失敗が unit ゲートにも出る。0.1.10 実走 ④-5)。frontend は jsdom + 自動 JSX 変換。
 */
function appVitestConfig(kind, scope = 'unit') {
  const isFrontend = kind === 'frontend';
  const env = isFrontend ? 'jsdom' : 'node';
  const esbuild = isFrontend ? "\n  esbuild: { jsx: 'automatic' }," : '';
  const include = scope === 'contract' ? "['test/contract/**/*.{test,spec}.{ts,tsx}']" : "['src/**/*.{test,spec}.{ts,tsx}']";
  const note = scope === 'contract' ? '// 契約テスト専用 (test:contract)。単体は vitest.config.ts\n' : '// 単体テスト専用 (test)。契約テストは vitest.contract.config.ts\n';
  return `${note}import { defineConfig } from 'vitest/config';\n\nexport default defineConfig({\n  test: {\n    environment: '${env}',\n    include: ${include},\n  },${esbuild}\n});\n`;
}

/** app package.json の 0.1.0 echo プレースホルダを実コマンドへ差し替える。変更したら記録する。 */
function migrateAppScripts(cwd, rel, changes) {
  const p = path.resolve(cwd, rel);
  if (!fs.existsSync(p)) return;
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return; }
  if (!pkg || !pkg.scripts) return;
  const real = appScripts();
  const replaced = [];
  for (const [name, legacy] of Object.entries(LEGACY_APP_SCRIPTS)) {
    if (legacy.includes(pkg.scripts[name])) { pkg.scripts[name] = real[name]; replaced.push(name); }
  }
  if (!replaced.length) return;
  fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + '\n');
  changes.push(`${rel}: echo プレースホルダを実コマンド化 (${replaced.join(', ')})`);
}

/** 既存 biome.json の $schema の版が決定した版と違うとき、$schema だけ書き換える (Codex 0.1.11 ラウンド 3)。 */
function migrateBiomeSchema(cwd, biomeVersion, changes) {
  const p = path.resolve(cwd, 'biome.json');
  const cfg = readJsonSafe(p);
  const cur = cfg?.$schema && String(cfg.$schema).match(/\/schemas\/(\d+\.\d+\.\d+)\//);
  if (!cur || cur[1] === biomeVersion) return;
  cfg.$schema = `https://biomejs.dev/schemas/${biomeVersion}/schema.json`;
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
  changes.push(`biome.json: $schema を ${cur[1]} → ${biomeVersion} (lockfile / package.json の biome と揃える)`);
}

/** 既存 biome.json の $schema が決定した版と違えば警告 (migrate でないときは書き換えない)。 */
function warnBiomeSchema(cwd, biomeVersion) {
  const cur = readJsonSafe(path.resolve(cwd, 'biome.json'))?.$schema;
  const m = cur && String(cur).match(/\/schemas\/(\d+\.\d+\.\d+)\//);
  if (m && m[1] !== biomeVersion) console.error(`warn: biome.json の $schema (${m[1]}) と biome の版 (${biomeVersion}) が違う。--migrate で揃えるか手で直す`);
}

/**
 * 0.1.0 で生成したプロジェクトを 0.1.1 相当へ移行する。呼び出し元 (run) が先に writeIfAbsent で
 * 不足ファイル (app tsconfig / vitest.config / biome.json 等) を作り、その後でこの関数が
 * 既存ファイル (writeIfAbsent が skip するもの) を書き換える。
 */
/** 0.1.12 以前の app vitest.config.ts (単体と契約テストを同じ include で回す)。これと完全一致するときだけ差し替える。 */
function legacyVitestConfig(kind) {
  const isFrontend = kind === 'frontend';
  const env = isFrontend ? 'jsdom' : 'node';
  const esbuild = isFrontend ? "\n  esbuild: { jsx: 'automatic' }," : '';
  return `import { defineConfig } from 'vitest/config';\n\nexport default defineConfig({\n  test: {\n    environment: '${env}',\n    include: ['src/**/*.{test,spec}.{ts,tsx}', 'test/**/*.{test,spec}.{ts,tsx}'],\n  },${esbuild}\n});\n`;
}

/** 旧 vitest.config.ts を単体専用に差し替える (Codex 0.1.13 ラウンド 2 指摘 2)。手編集されていれば触らず報告する。 */
function migrateVitestConfig(cwd, rel, kind, changes) {
  const p = path.resolve(cwd, rel);
  if (!fs.existsSync(p)) return;
  const cur = fs.readFileSync(p, 'utf8');
  if (cur === appVitestConfig(kind)) return;
  if (cur === legacyVitestConfig(kind)) {
    fs.writeFileSync(p, appVitestConfig(kind));
    changes.push(`${rel}: 単体専用 (src/ だけ) に差し替え。契約テストは vitest.contract.config.ts`);
  } else if (cur.includes("'test/**/*.{test,spec}.{ts,tsx}'")) {
    changes.push(`${rel}: 手編集済みのため据え置き (include に test/** が残っている。契約テストが unit ゲートにも出る。vitest.contract.config.ts に寄せて test/** を外すこと)`);
  }
}

/** 0.1.12 以前の app tsconfig (JSON.stringify の複数行配列、types 無し)。これと完全一致するときだけ差し替える。 */
function legacyAppTsconfig(kind, base = '../../tsconfig.base.json') {
  const compilerOptions = { outDir: 'dist' };
  if (kind === 'frontend') compilerOptions.jsx = 'react-jsx';
  return JSON.stringify({ extends: base, compilerOptions, include: ['src', 'test'] }, null, 2) + '\n';
}

/** 旧 app tsconfig を新しい形 (配列 1 行、types: node) に差し替える (Codex 0.1.13 ラウンド 3 指摘 1)。手編集なら報告だけ。 */
function migrateAppTsconfig(cwd, rel, kind, changes) {
  const p = path.resolve(cwd, rel);
  if (!fs.existsSync(p)) return;
  const cur = fs.readFileSync(p, 'utf8');
  const base = tsconfigBaseOf(path.dirname(rel));
  if (cur === appTsconfig(kind, base)) return;
  if (cur === legacyAppTsconfig(kind, base)) {
    fs.writeFileSync(p, appTsconfig(kind, base));
    changes.push(`${rel}: 配列を 1 行 (biome と一致) にし types: ["node"] を追加`);
    return;
  }
  const cfg = readJsonSafe(p);
  const notes = [];
  if (/\[\n\s+"/.test(cur)) notes.push('配列が複数行 (biome format と不一致)');
  if (!cfg?.compilerOptions?.types?.includes('node')) notes.push('types に node が無い');
  if (notes.length) changes.push(`${rel}: 手編集済みのため据え置き (${notes.join('、')}。手で直すこと)`);
}

/** root package.json に @types/node が無ければ足す (app tsconfig の types: node のため)。 */
function migrateRootTypesNode(cwd, changes) {
  const p = path.resolve(cwd, 'package.json');
  const pkg = readJsonSafe(p);
  if (!pkg || !pkg.devDependencies || pkg.devDependencies['@types/node'] || pkg.dependencies?.['@types/node']) return;
  pkg.devDependencies['@types/node'] = '^26.0.0';
  fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + '\n');
  changes.push('package.json: devDependencies に @types/node を追加 (npm install が必要)');
}

/** 旧 biome.json に生成物除外 (files.includes) が無ければ足す (Codex 0.1.13 ラウンド 3 指摘 2)。 */
function migrateBiomeIncludes(cwd, changes, generated = []) {
  const p = path.resolve(cwd, 'biome.json');
  const cfg = readJsonSafe(p);
  if (!cfg) return;
  const orig = Array.isArray(cfg.files?.includes) ? cfg.files.includes : null;
  // 旧版の除外 (末尾 `/**`) は同じ位置で新しい形に置き換える (useBiomeIgnoreFolder の違反を消す)
  const replaced = orig ? orig.filter((x) => LEGACY_BIOME_INCLUDES[x]) : [];
  const cur = orig ? [...new Set(orig.map((x) => LEGACY_BIOME_INCLUDES[x] || x))] : null;
  const want = [...BIOME_FILES_INCLUDES, ...biomeExcludes(generated)];
  const missing = want.filter((x) => !cur || !cur.includes(x));
  if (!missing.length && !replaced.length) return;
  cfg.files = { ...(cfg.files || {}), includes: cur ? [...cur, ...missing] : want };
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
  if (replaced.length) changes.push(`biome.json: files.includes の旧い除外を置き換え (${replaced.map((x) => `${x} → ${LEGACY_BIOME_INCLUDES[x]}`).join(', ')})`);
  if (missing.length) changes.push(`biome.json: files.includes に生成物の除外を追加 (${missing.join(', ')})`);
}

/**
 * 既にある biome.json に、この構成で作る生成物 (文字ベースの依存の検査器など) の除外が無ければ足す。
 * 生成物は作り直して鮮度を見るので、整形すると差分になる。足すものが無ければ何も書かない
 */
function ensureBiomeExcludes(cwd, generated, created) {
  const want = biomeExcludes(generated);
  if (!want.length || created.includes('biome.json')) return;
  const p = path.resolve(cwd, 'biome.json');
  const cfg = readJsonSafe(p);
  if (!cfg) return;
  const cur = Array.isArray(cfg.files?.includes) ? cfg.files.includes : null;
  const missing = want.filter((x) => !cur || !cur.includes(x));
  if (!missing.length) return;
  // includes が無い設定は全部が対象なので、'**' から始める
  cfg.files = { ...(cfg.files || {}), includes: [...(cur || ['**']), ...missing] };
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
  created.push(`biome.json (生成物の除外: ${missing.join(', ')})`);
}

function migrate(cwd, biomeVersion, tiers, tierDir, changes, generated = []) {
  migrateBiomeSchema(cwd, biomeVersion, changes);
  migrateBiomeIncludes(cwd, changes, generated);
  migrateRootTypesNode(cwd, changes);
  // apps/ の下のフォルダすべて (前の版が作ったもの) と、apps/ の外に置いた TypeScript のティア
  const appsDir = path.resolve(cwd, 'apps');
  const entries = fs.existsSync(appsDir) ? fs.readdirSync(appsDir, { withFileTypes: true }) : [];
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => `apps/${e.name}`);
  const kindOf = new Map(tiers.map((t) => [tierDir(t), t.kind]));
  for (const d of kindOf.keys()) if (!dirs.includes(d)) dirs.push(d);
  for (const dir of dirs) {
    migrateAppScripts(cwd, `${dir}/package.json`, changes);
    migrateVitestConfig(cwd, `${dir}/vitest.config.ts`, kindOf.get(dir) || 'backend', changes);
    migrateAppTsconfig(cwd, `${dir}/tsconfig.json`, kindOf.get(dir) || 'backend', changes);
  }
}

/**
 * 骨格の組み立て (genSkeleton.js が、TypeScript のティアが 1 つでもあるときに呼ぶ)。
 * ctx: {cwd, adrs, tiers (この組のティア), tierDir, collectUi, generated (この構成で作る生成物のうち、整形と lint から外すもの), io: {created, skipped, ensureDir, writeIfAbsent}}
 */
function createSkeleton(ctx) {
  const { cwd, tiers, tierDir, io } = ctx;
  const generated = ctx.generated || [];
  const spa = spaPlan(ctx.collectUi(ctx.adrs), tiers);
  // スクリプトとパッケージの名前。apps/ の下はその下の名前 (0.4.0 までと同じ)、ほかはフォルダの末尾の名前
  const nameOf = (t) => tierDir(t).replace(/^apps\//, '');
  let biomeVersion = BIOME_VERSION;
  return {
    tier(t) {
      const dir = tierDir(t);
      const shell = spa.make && t.kind === 'frontend';
      io.writeIfAbsent(`${dir}/package.json`, appPackageJson(path.posix.basename(dir), shell));
      io.writeIfAbsent(`${dir}/tsconfig.json`, appTsconfig(t.kind, tsconfigBaseOf(dir)));
      io.writeIfAbsent(`${dir}/vitest.config.ts`, appVitestConfig(t.kind));
      io.writeIfAbsent(`${dir}/vitest.contract.config.ts`, appVitestConfig(t.kind, 'contract'));
      if (shell) {
        // 画面の土台。入口は src/main.tsx なので空のエントリ (src/index.ts) は置かない
        ensureSpaPackage(cwd, `${dir}/package.json`, io.created);
        for (const [rel, content] of Object.entries(spaFiles(path.posix.basename(dir), spa))) io.writeIfAbsent(`${dir}/${rel}`, content);
      } else {
        // 空の src/ では tsc が対象ファイルを見つけられず型検査が落ちる。実装が置き換える
        io.writeIfAbsent(`${dir}/src/index.ts`, template('tier/src/index.ts'));
      }
    },
    rootPackage(base) {
      return rootPackage(base, tiers.map((t) => ({ dir: tierDir(t), name: nameOf(t) })), tiers.some((t) => t.kind === 'frontend'), tiers.some((t) => (t.kind || 'backend') === 'backend'));
    },
    repo() {
      // package.json を今回作ったなら BIOME_VERSION、既存なら既存の版 (lockfile → package.json → biome.json)。
      // biome.json の $schema と qlty のプラグイン (qltyPins) を同じ版にする
      biomeVersion = (io.created.includes('package.json') ? null : existingBiomeVersion(cwd)) ?? BIOME_VERSION;
      io.writeIfAbsent('biome.json', biomeJson(biomeVersion, generated));
      ensureBiomeExcludes(cwd, generated, io.created);
    },
    migrate(changes) { migrate(cwd, biomeVersion, tiers, tierDir, changes, generated); },
    check() { warnBiomeSchema(cwd, biomeVersion); },
    result() { return { spa: spa.make ? { status: 'made', tiers: spa.fronts.map((t) => t.id) } : { status: 'skipped', reason: spa.reason } }; },
    lines(r) { return [r.spa.status === 'made' ? `  画面の土台: ${r.spa.tiers.join(', ')}` : `  画面の土台: 作らない (${r.spa.reason})`]; },
  };
}

/** qlty の検査器の版の固定 (genQlty.js が読む)。add は、提案に無くても足すか (package.json に biome があるとき) */
function qltyPins(cwd) {
  const pkg = readJsonSafe(path.join(cwd, 'package.json'));
  const hasDep = Boolean(pkg?.devDependencies?.['@biomejs/biome'] || pkg?.dependencies?.['@biomejs/biome']);
  return [{ plugin: 'biome', version: existingBiomeVersion(cwd) ?? BIOME_VERSION, add: hasDep }];
}

module.exports = { createSkeleton, qltyPins, rootPackage, BIOME_VERSION, existingBiomeVersion, spaPlan };
