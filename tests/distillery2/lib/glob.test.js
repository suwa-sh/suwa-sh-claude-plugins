'use strict';
// glob の読み手は 1 か所 (d2-common/scripts/lib/glob.js)。決定の検査が受け付ける書き方と、後の検査が読める書き方を同じにする
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const G = require(path.join(SKILLS, 'd2-common/scripts/lib/glob'));
const S = require(path.join(SKILLS, 'd2-common/scripts/lib/scenarios'));
const checks = require(path.join(SKILLS, 'd2-foundation/scripts/checks'));
const { contractPathsOf } = require(path.join(SKILLS, 'd2-common/scripts/lib/contractPaths'));
const scaffold = require(path.join(SKILLS, 'd2-common/scripts/checkScaffoldChanges'));
const arch = require(path.join(SKILLS, 'd2-foundation/scripts/genArchTests'));
const { checksOf, BASH_TIER, PLAIN_REPO } = require('../checksFixture');

test('glob の読み方: ** はフォルダをまたぐ、* は 1 つの名前の中、{a,b} は並びのどれか (入れ子・中の * も読む)', () => {
  const hit = (glob, p) => G.globToRe(glob).test(p);
  assert.ok(hit('src/**/*.{ts,tsx}', 'src/foo.test.ts'));
  assert.ok(hit('src/**/*.{ts,tsx}', 'src/a/b/foo.test.tsx'));
  assert.ok(!hit('src/**/*.{ts,tsx}', 'src/foo.test.js'));
  assert.ok(hit('test/**', 'test/a/b.bats'));
  assert.ok(!hit('test/*', 'test/a/b.bats'), '* は / をまたがない');
  assert.ok(hit('**/*_test.go', 'x_test.go'), '**/ はフォルダ 0 個にも当たる');
  assert.ok(!hit('src/**/a.ts', 'src/ba.ts'), '**/ の後ろは、名前の先頭から当てる');
  assert.ok(hit('a/{b,c/{d,e}}/x', 'a/c/e/x'));
  assert.ok(hit('{unit,spec/**}/*.py', 'spec/a/b/t.py'));
  assert.ok(hit('a.b/c+d', 'a.b/c+d') && !hit('a.b', 'aXb'), '記号は文字そのもの');
  assert.ok(hit('a/{only}/x', 'a/{only}/x'), '「,」の無い波括弧は文字');
  assert.equal(G.globToPrefixSource('facade/src/{repository,gateway}/**'), '^facade/src/(?:repository|gateway)/.*');
});

test('glob を読む所は、どこも同じ読み方をする (波括弧を、文字として読む所が無い)', () => {
  const glob = 'src/**/*.test.{ts,tsx}';
  // シナリオの置き場の読み手 (基盤の受理・足場の段の受理・一括チェックに埋め込む正規表現が使う)
  assert.ok(S.globToRe(glob).test('src/a/x.test.tsx'));
  assert.ok(S.globToRe('./features/atdd/**/*.feature').test('features/atdd/a/b.feature'), '先頭の ./ は外して読む');
  // 契約テストと移行ファイルの置き場
  const cp = contractPathsOf({ tiers: [{ id: 'api', dir: 'apps/api', contract_tests: ['test/{contract,pact}/**'] }], test_db: { migrations: ['db/{migrations,seeds}/*.sql'] } });
  assert.ok(cp.isContractTest('apps/api/test/pact/createBook.test.ts'));
  assert.ok(cp.isMigration('db/seeds/0001.sql'));
  // 足場の段の受理 (単体テストの glob)
  const config = { tiers: [{ id: 'api', dir: 'apps/api', unit_tests: [glob], commands: { unit: 'x {report}' } }] };
  assert.deepEqual(scaffold.check(['apps/api/src/a/x.test.tsx', 'apps/api/src/a/x.tsx'], config).violations, ['apps/api/src/a/x.tsx']);
  // 依存の向きの規則 (dependency-cruiser に渡す正規表現)
  assert.ok(new RegExp(arch.globToRe('apps/api/src/{domain,usecase}/**')).test('apps/api/src/usecase/a.ts'));
  // どのスクリプトも、自前の glob の読み手を持たない (lib/glob.js か、それを使う lib/scenarios.js の globToRe を通す)
  const own = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) own.push(p); } };
  walk(SKILLS);
  const offenders = own.filter((p) => !p.endsWith(path.join('lib', 'glob.js')) && /'\[\^\/\]\*'/.test(fs.readFileSync(p, 'utf8')))
    .map((p) => path.relative(SKILLS, p)).filter((p) => p !== path.join('d2-common', 'scripts', 'dataflow.js'));
  assert.deepEqual(offenders, [], 'glob の * を正規表現に自分で組み立てるスクリプト (dataflow.js は、手順書の表記の照合で、決定の記録の glob を読まない)');
});

test('読めない書き方 (?・[...]・先頭の !・\\) は、決定の検査で誤りにする', () => {
  assert.deepEqual(G.globProblems('src/**/*.{ts,tsx}'), []);
  for (const g of ['src/?.ts', 'src/[ab].ts', '!src/**', 'src/\\*.ts']) assert.equal(G.globProblems(g).length, 1, g);
  const tiers = [{ id: 'facade', dir: 'facade' }];
  const errs = (c) => checks.validateChecks(c, tiers).join('\n');
  const withFiles = (files) => checksOf({ tiers: { facade: { ...BASH_TIER, test: { cmd: 'bats {dir} >{report}', report: 'tap', files } } } });
  assert.equal(errs(withFiles(['test/**/*.{bats,bash}'])), '');
  assert.match(errs(withFiles(['test/unit/?.bats'])), /tiers\.facade\.test\.files: glob に、読めない書き方がある: "test\/unit\/\?\.bats" \(\? \(任意の 1 文字\) は使えない。使えるのは \*\* [^\n]*\{a,b\}/);
  assert.match(errs(withFiles(['test/[a-z]*.bats'])), /\[\.\.\.\] \(文字の集まり\) は使えない/);
  const db = { prepare: { cmd: 'p' }, migrate: { cmd: 'm' }, env: { DATABASE_URL: 'x' } };
  assert.match(errs(checksOf({ tiers: { facade: BASH_TIER }, test_db: { ...db, migrations: ['!db/tmp/**'] } })), /test_db\.migrations: glob に、読めない書き方がある[^\n]*先頭の ! \(除外\) は使えない/);
  assert.equal(errs(checksOf({ tiers: { facade: BASH_TIER }, test_db: { ...db, migrations: ['db/{migrations,seeds}/**'] } })), '');
  assert.equal(errs(checksOf({ repo: PLAIN_REPO, tiers: { facade: BASH_TIER } })), '');
  // シナリオの置き場の glob も同じ
  assert.match(S.validateScenarios({ acceptance: ['features/atdd/[ab]/*.feature'] }).join('\n'), /testing\.scenarios\.acceptance の glob に、読めない書き方がある/);
  assert.deepEqual(S.validateScenarios({ acceptance: ['features/{atdd,e2e}/**/*.feature'], support: ['features/support/**'] }), []);
});
