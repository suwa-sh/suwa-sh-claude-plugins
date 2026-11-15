# テスト基盤 (step の言語が JavaScript の構成)

d2-foundation が生成する。シナリオ (`features/**/*.feature`) は cucumber-js で回す。
step 定義と support は CommonJS の JavaScript で書き、変換なしで読む。

## 中身

| ファイル | 役割 |
|---|---|
| `cucumber.cjs` | Cucumber の設定。`features/support/**/*.js` と `features/step_definitions/**/*.js` を読む |
| `features/package.json` | `features/` の下の `.js` を CommonJS として読ませる (リポルートが `"type": "module"` でも動く) |
| `features/support/world.js` | World。step 定義から `this` で使う |
| `features/support/hooks.js` | Before / After。シナリオの名前・実行の記録の置き場・DB・ドライバを用意し、後片付けする |
| `features/support/lib/runtime.cjs` | 共通の部品。実行設定のティアの読み取り、シナリオの名前、記録用の環境変数 |
<!-- @d2:if command -->
| `features/support/drivers/command.cjs` | コマンドを起動するドライバ |
<!-- @d2:end -->
<!-- @d2:if db:postgres-temp -->
| `features/support/db/postgres-temp.cjs` | テスト用の DB (一時の PostgreSQL) |
<!-- @d2:end -->
| `packages/test-support/profiles/` | 外付けの計装 (言語の組が持つときだけ)。`trace.json` が環境変数の定義、`<組>/trace/` が計装の本体 |

step 定義は `features/step_definitions/` に置く。
<!-- @d2:if command -->

## コマンドを起動するドライバ

step 定義から `this.command` で使う。

```js
const { When, Then } = require('@cucumber/cucumber');
const assert = require('node:assert/strict');

When('利用者が {string} を実行する', async function (args) {
  await this.command.run(['bin/<コマンド>', ...args.split(' ')], { tier: '<ティア id>' });
});

Then('終了コードは {int} である', function (code) {
  assert.equal(this.command.last.exit, code);
});
```

| 呼び方 | 中身 |
|---|---|
| `await this.command.run(argv, { stdin, env, cwd, tier })` | コマンドを起動して `{ exit, stdout, stderr }` を返す。`tier` を渡すと、`argv[0]` の相対パスをそのティアのフォルダ (`.distillery/config.yaml` の `tiers[].dir`) から引く |
| `this.command.tierPath('<ティア>', '<相対パス>')` | ティアのフォルダからのパスを絶対パスにする |
| `this.command.sandbox` | シナリオごとの一時フォルダ。コマンドの作業フォルダの既定。シナリオの後に消える |
| `this.command.last` | 直前の `run` の結果 |

前提のファイルは `this.command.sandbox` の下に step から置く。
<!-- @d2:end -->
<!-- @d2:if db:postgres-temp -->

## テスト用の DB: 一時の PostgreSQL

- テストの実行ごとに `initdb` と `pg_ctl` で一時インスタンスを 1 つ起こし、終わったら止めて消す。待ち受けは UNIX ソケットだけである
- 移行ファイル (`<DB の移行ファイルを持つティアのフォルダ>/migrations/*.sql`) を名前の昇順で流す。フォルダが無ければ DB を起こさない
- シナリオごとに新しい DB を作る。移行ファイルの初期データは毎回入り、前のシナリオの書込は残らない
- 前提のデータは step から `this.db.psql('<SQL>')` で入れる。対象のコマンドを経由して作らない (その機能の振る舞いと前提が混ざる)
- 接続先は `this.db.env` (`PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER`) である
- `initdb` / `pg_ctl` / `psql` が PATH に無い環境では、最初に DB が要るシナリオが誤りで落ちる (飛ばさない)
<!-- @d2:end -->
<!-- @d2:if command&db:postgres-temp -->
- コマンドを起動するドライバは、接続先の環境変数をコマンドに渡す
<!-- @d2:end -->

## 実行の記録 (トレース)

この構成では、step のプロセスの中では記録しない。起動するコマンドの側の、外付けの計装が記録する。
<!-- @d2:if command -->
コマンドを起動するドライバが、シナリオの中で起動するコマンドに次の環境変数を付ける (パスはすべて絶対パス)。

| 変数 | 中身 |
|---|---|
| `D2_TRACE_FILE` | 記録の出力先。`${D2_TRACE_DIR}/<シナリオの名前をファイル名にしたもの>.jsonl` |
| `D2_TRACE_SCENARIO` | `<uc_slug>#<シナリオ名>` |
| `D2_TRACE_TIERS` | `<ティア id>=<ティアのフォルダ>` をカンマ区切り |
| 計装のファイル (例: `BASH_ENV`) | 起動するティアの言語の組が外付けの計装を持つときだけ。定義は `packages/test-support/profiles/trace.json` |

計装が付くのは、ティアが分かるコマンドだけである。`tier` を渡すか、`tierPath` で作った絶対パスを `argv` に入れる。
<!-- @d2:end -->

## 環境変数

| 変数 | 用途 |
|---|---|
| `D2_TRACE_DIR` | 実行の記録の出力先。未設定なら `.distillery/runs/<slug>/traces/`。d2-run がここを指す |
<!-- @d2:if db:postgres-temp -->
| `D2_DATASTORE_OWNER` | DB の移行ファイルを持つティア。未設定なら `.distillery/config.yaml` の `datastore_owner` |
<!-- @d2:end -->
