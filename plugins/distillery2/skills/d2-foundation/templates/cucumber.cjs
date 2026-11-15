/**
 * cucumber.cjs — Cucumber 設定 (d2-foundation テンプレート → リポルートに置く。step の言語が JavaScript のとき)
 *
 * step 定義と support は CommonJS の JavaScript で書き、変換なしで読む (tsx を使わない)。
 * リポルートの package.json が "type": "module" でも読めるように、この設定は拡張子 .cjs にし、
 * features/ には `"type": "commonjs"` の package.json を置く (features/ の下の .js を CommonJS として読ませる)。
 *
 * CommonJS の設定形 (cucumber-js 13.3.0 で確かめた): module.exports のキーがプロファイル名。`default` が既定プロファイル。
 * paths: features/**\/*.feature。
 * require: features/support/**\/*.js と features/step_definitions/**\/*.js (support の部品 *.cjs は world.js と hooks.js が読む)。
 * format は既定 summary。JSON レポートは CLI から `--format json:<path>` で足す
 * (runGates.js が uc_bdd / acceptance コマンドで付与する)。
 */
const profile = {
  paths: ['features/**/*.feature'],
  require: ['features/support/**/*.js', 'features/step_definitions/**/*.js'],
  format: ['summary'],
  formatOptions: { snippetInterface: 'async-await' },
};

module.exports = {
  default: profile,
  // dryrun プロファイル — `cucumber-js --dry-run -p dryrun` で step との結線だけを検査する。
  // この構成の support は対象のコードを読み込まないので、既定プロファイルと同じ設定でよい。
  dryrun: profile,
};
