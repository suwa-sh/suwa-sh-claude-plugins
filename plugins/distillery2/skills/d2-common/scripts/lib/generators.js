'use strict';
/**
 * generators.js — 作り直せる生成物の表 (正本。0.3.0)
 *
 * 正本 (入力) から決定論で作り直せる生成物と、その作り直しのコマンド・鮮度の検査 (--check) を 1 か所に持つ。
 * 使う側:
 *   - resumeAfterUpstream.js (写し直し): 統合で衝突した生成物は main の側を採り、機能が変えていた生成物を作り直す (outputs と gen)
 *   - genCheck.js が作る一括チェック scripts/check.mjs の generate: 鮮度を確かめる (check)。hook モードは入力 (inputs) か出力がコミットに入る項目だけ
 * 契約の分割ファイル (contracts/openapi/** など) は正本なので outputs に入れない。
 *
 * 表に入れるのは、distillery2 が作るものだけ (0.5.0): 契約のまとめと機能ごとの切り出し、開発ルール、依存の向きの検査の設定、決定の索引、
 * 一括チェック自身、入口の文書。契約テスト・移行ファイル・契約からのコードは、担当が書くファイルなので入れない
 * (入れると、一括チェックが担当の書いたファイルを「古い生成物」として落とし、写し直しが main の側で置き換えて担当の作業が消える)。
 * 契約からのコードの鮮度は、決定の記録の生成のコマンド (実行設定の commands.generate) を回して差分が出ないことで確かめる (一括チェックとゲート)。
 * コマンドの '<skills>' はスキル群のディレクトリに置き換える。cwd はリポのルート。順に回す (README は最後)
 *
 * ティアのフォルダは実行設定で決まるので (0.5.0)、表は generatorsFor(tiers) で作る (tiers は lib/tierPaths.js の loadTiers / tiersOf)。
 * シナリオの置き場も実行設定で決まるので、2 つ目の引数に置き場 (lib/scenarios.js の scenariosOf / loadScenarios) を渡す (null なら features/)。
 * GENERATORS は設定が無いときの表 (ティアのフォルダは apps/<名前>/)
 */
const { scenarioRoots } = require('./scenarios');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** シナリオの置き場のフォルダに当たる正規表現 (既定は /^features\//) */
const scenarioInputs = (layout) => scenarioRoots(layout).map((d) => new RegExp(`^${escapeRe(d).replace(/\//g, '\\/')}\\/`));

/**
 * シナリオの置き場 (layout。null なら既定) に合わせた生成物の表。
 * 1 つ目の引数 (ティア) は使わない (0.4.0 までは、ティアのフォルダの下の契約テストと移行ファイルを生成物として数えていた。呼び出しの形は残す)
 */
function generatorsFor(_tiers = null, layout = null) {
  return [
  {
    id: 'contracts',
    // 契約のまとめ (generated/*.bundle.yaml) と、機能ごとの切り出し (generated/slices/)。入力は契約の正本だけ
    outputs: [/^contracts\/generated\//],
    inputs: [/^contracts\/(?!generated\/)/],
    needs: 'contracts/contracts.json',
    gen: [
      ['<skills>/d2-contract/scripts/compileContracts.js', 'contracts'],
      ['<skills>/d2-contract/scripts/compileRdbSchema.js', 'contracts'],
    ],
    check: [
      ['<skills>/d2-contract/scripts/compileContracts.js', 'contracts', '--check'],
      ['<skills>/d2-contract/scripts/compileRdbSchema.js', 'contracts', '--check'],
    ],
  },
  {
    id: 'rules',
    outputs: [/^docs\/rules\//],
    inputs: [/^docs\/adr\/\d[^/]*\.md$/],
    needs: 'docs/adr',
    gen: [['<skills>/d2-foundation/scripts/genRules.js', '--adr', 'docs/adr', '--out', 'docs/rules', '--cwd', '.']],
    check: [['<skills>/d2-foundation/scripts/genRules.js', '--adr', 'docs/adr', '--out', 'docs/rules', '--cwd', '.', '--check']],
  },
  {
    id: 'arch-tests',
    // どちらを作るかは機械チェックの ADR の checks.repo.arch で決まる (dependency-cruiser / text。genArchTests.js が選ばなかった方を消す)
    outputs: [/^\.dependency-cruiser\.cjs$/, /^scripts\/arch-text-check\.mjs$/],
    inputs: [/^docs\/adr\/\d[^/]*\.md$/],
    needs: 'docs/adr',
    gen: [['<skills>/d2-foundation/scripts/genArchTests.js', '--adr', 'docs/adr', '--out', '.dependency-cruiser.cjs', '--cwd', '.']],
    check: [['<skills>/d2-foundation/scripts/genArchTests.js', '--adr', 'docs/adr', '--out', '.dependency-cruiser.cjs', '--cwd', '.', '--check']],
  },
  {
    id: 'adr-index',
    outputs: [/^docs\/adr\/index\.md$/],
    inputs: [/^docs\/adr\/\d[^/]*\.md$/],
    needs: 'docs/adr',
    gen: [['<skills>/d2-decide/scripts/genAdrIndex.js', 'docs/adr', 'docs/adr/index.md', 'requirements=docs/requirements']],
    check: [['<skills>/d2-decide/scripts/genAdrIndex.js', 'docs/adr', 'docs/adr/index.md', 'requirements=docs/requirements', '--check']],
  },
  {
    id: 'check-script',
    required: true, // config が無ければ一括チェックの鮮度を確かめられない (飛ばさずに落とす)
    outputs: [/^scripts\/check\.mjs$/, /^\.githooks\/commit-msg$/],
    inputs: [/^\.distillery\/config\.yaml$/],
    needs: '.distillery/config.yaml',
    gen: [['<skills>/d2-foundation/scripts/genCheck.js', '--cwd', '.']],
    check: [['<skills>/d2-foundation/scripts/genCheck.js', '--cwd', '.', '--check']],
  },
  {
    id: 'docs-readme',
    outputs: [/^docs\/README\.md$/, /^docs\/feedback\/README\.md$/],
    // 入口の README は要求・決定・契約・シナリオ・as-built・課題の一覧から作る
    inputs: [/^docs\//, ...scenarioInputs(layout), /^contracts\/(contracts\.json|uc-index\.yaml)$/, /^\.distillery\/config\.yaml$/],
    needs: 'docs',
    gen: [['<skills>/d2-common/scripts/genDocsReadme.js', '--cwd', '.']],
    check: [['<skills>/d2-common/scripts/genDocsReadme.js', '--cwd', '.', '--check']],
  },
  ];
}

const GENERATORS = generatorsFor(null);

const matches = (res, p) => res.some((re) => re.test(p));
const isOutput = (p, table = GENERATORS) => table.some((e) => matches(e.outputs, p));
/** パスの一覧のどれかが入力か出力に当たる項目 (hook モードの範囲・写し直しの作り直しの範囲) */
function touched(paths, table = GENERATORS) {
  return table.filter((e) => paths.some((p) => matches(e.outputs, p) || matches(e.inputs, p)));
}
const resolveCmd = (cmd, skillsRoot) => cmd.map((a) => a.replace('<skills>', skillsRoot));

module.exports = { GENERATORS, generatorsFor, isOutput, touched, resolveCmd, matches };
