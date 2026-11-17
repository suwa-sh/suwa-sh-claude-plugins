'use strict';
/**
 * checksFixture.js — テストの入力に使う、機械チェックの ADR の checks (0.5.0)
 *
 * 0.5.0 から、検査のコマンドは決定の記録に全部書く (言語ごとの既定は無い)。テストの ADR にも明示で書くので、
 * よく使う組み合わせをここに置く。TypeScript の分は、0.4.0 までの TypeScript の既定と同じコマンド。
 */

/** TypeScript のティアのコマンド (0.4.0 までの TypeScript の既定と同じ) */
const TS_TIER = {
  format: { cmd: 'npm run format:check -w {dir}' },
  lint: { cmd: 'npm run lint -w {dir}' },
  build: { cmd: 'npm run build -w {dir}' },
  test: { cmd: 'npm run test -w {dir} -- --run --reporter=json --outputFile={report}', report: 'vitest-json', files: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
  contract: { cmd: 'npm run test:contract -w {dir} -- --run --reporter=json --outputFile={report}', report: 'vitest-json', files: ['test/contract/**'] },
  security: [{ cmd: 'npm audit -w {dir} --audit-level=high --omit=dev' }, 'sast'],
};

/** bash のティアのコマンド (0.5.0 の途中まで同梱していた bash の既定と同じ) */
const BASH_TIER = {
  format: { cmd: 'shfmt -d {dir}' },
  lint: { cmd: "find {dir} -name '*.sh' -not -path '*/node_modules/*' -print0 | xargs -0 shellcheck -x" },
  build: { cmd: "find {dir} -name '*.sh' -not -path '*/node_modules/*' -print0 | xargs -0 -n1 bash -n" },
  test: { cmd: 'bats -r --formatter tap {dir}/test >{report}', report: 'tap', files: ['test/**/*.bats', 'test/**/*.bash'] },
  contract: { cmd: 'node --test --test-reporter=tap {dir}/test/contract/*.test.mjs >{report}', report: 'tap', files: ['test/contract/**'] },
  security: ['sast'],
};

/** リポ全体のコマンド (TypeScript のリポ。0.4.0 までの既定と同じ) */
const TS_REPO = {
  generate: 'none',
  format: { cmd: 'npx biome format .' },
  lint: 'qlty',
  security: ['secrets'],
  arch: 'dependency-cruiser',
  uc_bdd: 'cucumber-js',
  acceptance_api: 'cucumber-js',
  acceptance_browser: 'cucumber-js',
};

/** リポ全体のコマンド (言語を問わない最小の形。依存の向きは検査しない) */
const PLAIN_REPO = {
  generate: 'none',
  format: 'none',
  lint: 'qlty',
  security: ['secrets'],
  uc_bdd: 'cucumber-js',
  acceptance_api: 'cucumber-js',
};

const clone = (v) => JSON.parse(JSON.stringify(v));

/** checks を組み立てる。repo / tiers は上書きを重ねる (tiers は { '<id か *>': {...} })。test_db と ci は、書かなければ「使わない」 */
function checksOf({ repo = PLAIN_REPO, tiers = {}, test_db = 'none', ci = { setup: [] } } = {}) {
  return clone({ repo, tiers, test_db, ci });
}

/** TypeScript だけのリポの checks (全ティアが TS_TIER) */
function tsChecks(over = {}) {
  return checksOf({ repo: { ...TS_REPO, ...(over.repo || {}) }, tiers: { '*': TS_TIER, ...(over.tiers || {}) }, ...(over.test_db !== undefined ? { test_db: over.test_db } : {}), ...(over.ci ? { ci: over.ci } : {}) });
}

const LANG_TIER = { typescript: TS_TIER, ts: TS_TIER, bash: BASH_TIER, sh: BASH_TIER };

/**
 * ティア構成 ([{id, lang}]) に合わせた checks。TypeScript と bash のティアには上のコマンドを入れ、
 * リポ全体は、TypeScript のティアがあれば biome の整形と dependency-cruiser、bash のティアがあれば文字ベースの検査を入れる
 * (0.5.0 の途中まで生成器が既定で決めていた組み合わせ。いまは決定の記録に書く)。
 * over は上書き ({repo, tiers: {<id>: {<観点>: ...}}, test_db, ci})。ほかの言語のティアは over.tiers に全部の観点を書く
 */
function checksForTiers(tiers, over = {}) {
  const langOf = (t) => String(t.profile || t.lang || 'typescript').toLowerCase();
  const hasTs = tiers.some((t) => LANG_TIER[langOf(t)] === TS_TIER);
  const hasBash = tiers.some((t) => LANG_TIER[langOf(t)] === BASH_TIER);
  const arch = [...(hasTs ? ['dependency-cruiser'] : []), ...(hasBash ? ['text'] : [])];
  const repo = { ...PLAIN_REPO, ...(hasTs ? { format: TS_REPO.format, acceptance_browser: 'cucumber-js' } : {}), ...(arch.length ? { arch: arch.length === 1 ? arch[0] : arch } : {}), ...(over.repo || {}) };
  const byTier = {};
  for (const t of tiers) {
    const base = LANG_TIER[langOf(t)];
    const merged = { ...(base || {}), ...((over.tiers || {})['*'] || {}), ...((over.tiers || {})[t.id] || {}) };
    if (Object.keys(merged).length) byTier[t.id] = merged;
  }
  return checksOf({ repo, tiers: byTier, test_db: over.test_db === undefined ? 'none' : over.test_db, ci: over.ci || { setup: [] } });
}

/** ADR の front matter に書く 1 行 (JSON は YAML のフロー形式として読める) */
const checksLine = (checks) => `checks: ${JSON.stringify(checks)}`;

/** 機械チェックの ADR 1 本の本文 (front matter つき) */
function checksAdr(checks, { id = '0090', title = '機械チェック' } = {}) {
  return [
    '---', `id: "${id}"`, `title: ${title}`, 'status: accepted', 'date: 2026-11-17', 'basis: requirements@0000000', 'scope: [system]',
    checksLine(checks),
    'rules:', '  - scope: common', '    text: "検査のコマンドは決定の記録に書いたものを使う"',
    '---', '', `# ${title}`, '',
  ].join('\n');
}

module.exports = { TS_TIER, BASH_TIER, TS_REPO, PLAIN_REPO, checksOf, tsChecks, checksForTiers, checksLine, checksAdr, clone };
