# bash の組の手引き

言語の組が bash のティア (実行設定の `tiers[].profile`、無ければ `tiers[].lang` が `bash` / `sh` / `shell`) を実装・検証する担当が読む。
手順書の本文は言語を問わない書き方なので、bash での書き方はここを正とする。
道具の定義は同じフォルダの `profile.json` である。プロジェクトが決定の記録で道具を変えていれば、実行設定のコマンドと開発ルール (`docs/rules/`) が優先する。

`<tier-dir>` は、そのティアのフォルダ (実行設定の `tiers[].dir`。例: リポ直下の `facade`) を指す。

## フォルダとレイヤ

| 置くもの | 置き場 |
|---|---|
| 実装 | `<tier-dir>/src/<レイヤ>/*.sh`。レイヤの名前と数は決定の記録が決める (例: `presentation` / `usecase` / `domain` / `repository` / `gateway`) |
| 利用者が起動する入口 | 契約のコマンドが決めた置き場 (例: `<tier-dir>/bin/<コマンド>`)。入口は `src/` の本体を起動するだけにする |
| 単体テスト | `<tier-dir>/test/<レイヤ>/*.bats` (実装とは別のフォルダ)。テストの間で使い回す補助は `<tier-dir>/test/` の下の `*.bash` |
| 契約テスト (生成物) | `<tier-dir>/test/contract/*.test.mjs`。手で直さない |
| DB の移行ファイル | DB の移行ファイルを持つティア (`datastore_owner`) の `migrations/*.sql` |

- 1 つのファイルは、関数の定義だけを持つ。読み込まれただけで処理を始めない (単体テストが `source` して関数を 1 つずつ呼ぶ)
- 処理を始めるのは、入口から起動される presentation のスクリプトだけにする
- 関数の名前は、ティアの中で重ねない (依存の向きの検査は、関数の定義と、ほかのファイルでの同じ名前の参照も辺に数える)

## 読み込みの書き方 (依存の向きの検査が読める形)

依存の向きは、文字ベースの検査 `scripts/arch-text-check.mjs` (実行設定の `commands.arch_test`) が確かめる。
検査は、読み込み文 (`source` と `.`) の読み込み先を解決して辺にする。**解決できない読み込み文は、検査が落とす。**

| 書き方 | 検査の扱い |
|---|---|
| `source "$(dirname "${BASH_SOURCE[0]}")/../domain/job_map.sh"` | 自分のフォルダからの相対パスとして解決する |
| `source "${BASH_SOURCE[0]%/*}/../domain/job_map.sh"` | 同じ |
| `source "$SRC_DIR/domain/job_map.sh"` (変数入り) | 固定の末尾 (`/domain/job_map.sh`) を、ファイルのパスの末尾と突き合わせる。当たるファイルが 1 つなら解決する |
| `source "$file"` (固定の末尾が無い) | 解決できないので落ちる |

- 「自分のフォルダ」として読める書き方の一覧は、`profile.json` の `arch.text.self_dir` にある
- 検査できない読み込み文 (利用者の設定ファイルを読む、など) は、同じ行か、すぐ上のコメント行に `arch-text-ignore` と理由を書く
- 検査の対象は `**/*.sh` と `**/*.bash` である。`test/` と `tests/` の下は対象にしない

## 検査のコマンド

回すコマンドは、実行設定の自ティアの `commands` が正である。組の既定は次のとおりである。

| 観点 | 道具 | 補足 |
|---|---|---|
| `format_check` | `shfmt -d` | 整形するときは、自分が変えたファイルにだけ `shfmt -w <ファイル>` |
| `lint` | `shellcheck -x` | 指摘を止めるときは、その行のすぐ上に `# shellcheck disable=<番号>` と理由を書く |
| `build` | `bash -n` | 構文の検査 |
| `unit` | `bats -r --formatter tap <tier-dir>/test >{report}` | レポートの形は TAP |
| `contract` | `node --test --test-reporter=tap <tier-dir>/test/contract/*.test.mjs >{report}` | 契約を提供するティアだけ |

`{report}` は、手順書が決めた出力先の絶対パスに置き換えて回す。

## 単体テスト (bats)

```bash
#!/usr/bin/env bats

setup() {
  source "$BATS_TEST_DIRNAME/../../src/domain/job_map.sh"
}

@test "validate_job_map_header_契約の9列の場合_出力なしで0を返すこと" {
  # Arrange / Act
  run validate_job_map_header map.csv job_id host user

  # Assert
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}
```

- 名前は `テスト対象_XXXの場合_YYYであること`。Arrange / Act / Assert を空行かコメントで分ける
- テスト対象は、`setup` で `source` する。入口のスクリプトを起動して部品を確かめない (入口のテストは、引数の解釈と終了コードだけを見る)
- 足場の段の「失敗する単体テスト」は、まだ無いファイルや関数で落とさない。先に、新しいファイルに関数の最小の形 (何も出さず 0 を返す、など) を置き、`[ "$status" -eq 2 ]` のような確認で落とす
  (ファイルが無いと `setup` の `source` で落ち、関数が無いと `run` が 127 (command not found) を返す。どちらも、振る舞いの確認で落ちたことにならない)
- 一時ファイルは `$BATS_TEST_TMPDIR` に置く。利用者の本物の設定ファイルとホームのフォルダを使わない
- 外部コマンド (ssh など) を呼ぶ gateway のテストは、テスト用のコマンドを置いたフォルダを `PATH` の先頭に足して差し替える

## 契約からの生成物

| 契約の種類 | 生成物 | 使い方 |
|---|---|---|
| DB (`rdb-schema`) | `packages/contracts/<id>/<id>.sh` (定数)、`schema.json`、`README.md` | `<id>.sh` を `source` して、表と列の名前を定数で書く (`P_TABLE_<表>`・`P_COL_<表>_<列>` など。名前の決まりは同じフォルダの `README.md`)。SQL に表と列の名前を直書きしない |
| コマンド (`cli-command`) | 契約からのコードは無い | 引数・終了コード・出力の形は、契約の切り出し `contracts/generated/slices/<slug>/contract-slice.json` の `cli-command` を読んで実装する |

契約テストは、コマンドを子プロセスで起動し、契約の例 (`x-test-examples`) の終了コード・標準出力・標準エラーと照合する。
DB の契約テスト (`db-schema.test.mjs`) は、一時の PostgreSQL に移行ファイルを流して、表の定義を契約と突き合わせる。
OpenAPI と AsyncAPI の契約テストは、bash の組の版が無い (生成のスクリプトの結果の `unsupported` に出る)。

## シナリオの step からの呼び出し方

step 定義は、テスト方針の決定が選んだ言語で書く (bash のティアだけの構成の既定は、CommonJS の JavaScript)。
対象は、コマンドのドライバで子プロセスとして起動する。対象の関数を step から直接呼ばない。

```js
const { When, Then } = require('@cucumber/cucumber');
const assert = require('node:assert/strict');

When('運用者がジョブマップを検証する', async function () {
  await this.command.run(['bin/validate-config.sh', '--job-map', 'job-map.csv'], { tier: 'facade' });
});

Then('終了コードは {int} である', function (code) {
  assert.equal(this.command.last.exit, code);
});
```

| 呼び方 | 中身 |
|---|---|
| `await this.command.run(argv, { stdin, env, cwd, tier })` | コマンドを起動して `{ exit, stdout, stderr }` を返す。`tier` を渡すと、`argv[0]` の相対パスをそのティアのフォルダから引く |
| `this.command.tierPath('<ティア>', '<相対パス>')` | ティアのフォルダからのパスを絶対パスにする |
| `this.command.sandbox` | シナリオごとの一時フォルダ。コマンドの作業フォルダの既定で、シナリオの後に消える。前提のファイルはここに step から置く |
| `this.command.last` | 直前の `run` の結果 |
| `this.command.setEnv({ ... })` | このシナリオで起動するコマンドすべてに足す環境変数 |

- 必ず `tier` を渡すか、`tierPath` で作った絶対パスを `argv` に入れる (ティアが分からないコマンドには、計装が付かない)
- 前提のデータは、step から `this.db.psql('<SQL>')` で入れる。対象のコマンドを経由して作らない
- 使い方の全体は、対象のリポの `packages/test-support/README.md` にある

## テスト用の DB

テスト方針の決定の `testing.db` が `postgres-temp` のとき、テストの土台が一時の PostgreSQL を起こす (`initdb` と `pg_ctl`。待ち受けは UNIX ソケットだけ)。

- シナリオごとに、移行ファイルを流した新しい DB ができる。接続先は環境変数 `PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER` でコマンドに渡る
- 実装は、接続先をこの環境変数 (か、決定の記録が決めた設定) から読む。接続先をコードに直書きしない
- `initdb` / `pg_ctl` / `psql` が PATH に無い環境では、最初に DB が要るシナリオが誤りで落ちる (飛ばさない)

## 計装 (実行の記録)

bash の計装は外付けである。**対象のコードには何も足さない。** 結合の段で、計装のためにティアの実装を変えない。
コマンドのドライバが、起動するコマンドの環境変数に `BASH_ENV` (計装のファイル) と記録の出力先を足す。bash は、スクリプトを起動するたびに計装のファイルを先に読む。

| 記録されるもの | 形 |
|---|---|
| ティアのフォルダの下のファイルで定義された関数 | 部品の呼び出し。部品の名前はファイル名 (拡張子なし)、レイヤは `src` の直下のフォルダ名 |
| 起動されたスクリプト自身 | 入口の呼び出し |
| `psql -c <SQL>` と `psql -f <ファイル>` | DB への文 |

計装が外れる場合と、そのときにすること:

| 場合 | 起きること | すること |
|---|---|---|
| bash が 5 未満 (macOS の `/bin/bash` は 3.2) | 記録が 0 行になり、抽出が「計装なしのティア」と報告する | スクリプトの 1 行目を `#!/usr/bin/env bash` にし、PATH の先頭の bash を 5 以上にする |
| `sh` で起動した、bash 以外の言語の子プロセス | そのプロセスは記録されない | bash のスクリプトとして起動する |
| 入口が本体を `source` し、読み込みの中で main を呼ぶ作り | 読み込みの最中の関数は、既定で記録されない | その起動に `env: { D2_TRACE_LOAD: '1' }` を渡す (シナリオ全体なら `this.command.setEnv`) |
| `command psql` や絶対パスで psql を呼ぶ、SQL を標準入力やヒアドキュメントで渡す | DB への文が記録されない (as-built のデータの流れに出ない) | `psql -c` か `psql -f` を、名前だけで呼ぶ |
| 対象が自分で `DEBUG` / `RETURN` の trap を張る | それ以降の関数が記録されない | 対象でこの 2 つの trap を使わない |
| `exit` で終わった関数、`set -e` で途中終了した関数 | 完了が記録されず、図では `exit` で閉じる | そのままでよい |
| 時間の上限を確かめるシナリオ | 計装の分だけ遅くなる (bash の中だけで回る処理は数倍) | その起動だけ `env: { BASH_ENV: undefined }` を渡して計装を外す |

対象から見える違いは、`$-` の `T`、`trap -p` に出る `DEBUG` と `RETURN`、`__d2_` で始まる変数と関数、`psql` という名前の関数である。
標準出力・標準エラー・終了コードは変わらない。
細目の正本は、対象のリポに写した計装のファイル `packages/test-support/profiles/bash/trace/d2-trace.bash` の冒頭にある。

計装の範囲の確かめ方は、結合の手順書の完了条件にある (正常系の記録に、機能が通る全ティアが現れること)。
