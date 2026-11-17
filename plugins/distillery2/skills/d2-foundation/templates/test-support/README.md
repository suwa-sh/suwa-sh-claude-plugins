# @repo/test-support

テスト基盤。d2-foundation が生成する。実装者 (d2-implement mode=integrate) が結線する部分をここに書く。

## 中身

| ファイル | 役割 |
|---|---|
| `src/in-process-fetch.ts` | 同じプロセスの中のアプリを fetch の形で呼ぶ `inProcessFetch` (api ドライバの `asFetch` が使う) |
| `src/pglite-harness.ts` | 埋め込み Postgres (pglite)。`PgHarness.fresh()` でシナリオごとに migration 済みの DB を作る。`withRollback` は単体・リポジトリのテスト用 |
| `src/clock.ts` | 時計。`Clock` (now() が Date を返す)、本番用の `systemClock`、テスト用の `FixedClock` (set / advance) |

## 実装者が結線するもの (d2-implement mode=integrate が読む)

1. **提供側 (backend) のテスト用 composition root** `apps/<backend>/src/test-app.ts` の `createTestApp(deps)`:
   - `deps` は api ドライバが渡す `{ db, clock }` を受け取る (`features/support/drivers/api.ts` の `TestAppDeps`)。
     `db` はシナリオごとの pglite (migration 済み。RDB が無ければ undefined)、`clock` は固定の時計。
     引数は省略できるようにする (契約テストは `createTestApp()` か `createTestApp({ fixture })` で呼ぶ)。省略された `db` と `clock` は
     テスト用の既定 (migration 済みの新しい pglite と `systemClock`) で埋める
   - **一時 DB の後始末**: 同じファイルから `closeTestApps(): Promise<void>` も export する。
     `closeTestApps()` は、`createTestApp` が自分で作ったもの (`db` を省略されたときの pglite) をすべて閉じる。
     渡された `db` は閉じない (渡した側が閉じる。api ドライバの DB は hooks.ts の After が閉じる)。
     生成された契約テストが、例の後 (`afterEach`) に呼ぶ。RDB が無いティアでも、何もしない関数として export する
   - **時計を固定するテスト用データ**: 契約の slice の `fixtures` の説明に現在時刻が書いてあるテスト用データでは、
     省略された `clock` を、その時刻の固定の時計で埋める (契約テストは時計を渡さないため)。
     呼び出し側が `clock` を渡したときは、渡された時計を使う
     usecase と repository には、この `db` と `clock` を渡す (本番の composition root は実際の DB と `systemClock` を渡す)。
     時計の型はティアが自分で置く (`now(): Date` を持つ口。本番のコードから `@repo/test-support` を import しない。`FixedClock` はこの形に合う)。
     現在時刻は必ず `clock.now()` から取る (`new Date()` を実装に直接書かない。受入基準の「現在が … のとき」を確かめられなくなる)
2. **消費側 (frontend) の画面ロジック**: step は API を直接叩かず、**画面の入口関数** (例: `submitLoanCheckout`) を呼ぶ。
   生成クライアントには `this.api.asFetch()` を `options.fetch` に渡す (同じプロセスの中の backend を呼ぶ)。
   frontend が無い UC (worker 起点・API 直呼びの UC) だけ、`this.driver.request()` を直接使う
3. **api ドライバ** (`features/support/drivers/api.ts`) は `createTestApp({ db, clock })` を supertest で叩き、契約の `x-test-headers`
   (`packages/contracts/<id>/test-headers.json`)・呼び出し元の headers の順に付ける (値を空文字にしたヘッダは送らない)
4. **DB** は hooks.ts の Before がシナリオごとに `PgHarness.fresh()` で用意し (migration のディレクトリがあるときだけ)、After で閉じる。
   `D2_DATASTORE_OWNER` で migration の所有ティアを指す。migration の初期データ (マスタ) は毎回入り、前のシナリオの書込は残らない
5. **前提のデータと現在時刻** は step から World の `this.db` (pglite に SQL で入れる) と `this.setNow('<ISO 8601>')` で決める。
   前提のデータを usecase や API を経由して作らない (その UC の振る舞いと前提が混ざる)。表の名前と列は `packages/contracts/<id>/tables.ts` の定数を使う

シナリオの実行は記録しない。入口からの呼び出しと読み書きは、main に取り込んだ後のコードを別の道具で分析して見る。

## 環境変数

| 変数 | 用途 |
|---|---|
| `D2_DATASTORE_OWNER` | migration を持つティア。未設定なら `.distillery/config.yaml` の `datastore_owner`、それも無ければ backend-api |
<!-- @d2:if command -->

## コマンドを起動するドライバ (`features/support/drivers/command.cjs`)

step 定義から `this.command` で使う。

| 呼び方 | 中身 |
|---|---|
| `await this.command.run(argv, { stdin, env, cwd, tier })` | コマンドを起動して `{ exit, stdout, stderr }` を返す。`tier` を渡すと、`argv[0]` の相対パスをそのティアのフォルダ (`.distillery/config.yaml` の `tiers[].dir`) から引く |
| `this.command.tierPath('<ティア>', '<相対パス>')` | ティアのフォルダからのパスを絶対パスにする |
| `this.command.sandbox` | シナリオごとの一時フォルダ。コマンドの作業フォルダの既定。シナリオの後に消える |
| `this.command.last` | 直前の `run` の結果 |

環境変数は、いまのプロセスのもの → `this.command.setEnv` で足したもの → `run` の `env` の順に重なる。
<!-- @d2:end -->
<!-- @d2:if db:postgres-temp -->

## テスト用の DB: 一時の PostgreSQL (`features/support/db/postgres-temp.cjs`)

- テストの実行ごとに `initdb` と `pg_ctl` で一時インスタンスを 1 つ起こし、終わったら止めて消す。待ち受けは UNIX ソケットだけである
- 移行ファイル (`<DB の移行ファイルを持つティアのフォルダ>/migrations/*.sql`) を名前の昇順で流す。フォルダが無ければ DB を起こさない
- シナリオごとに新しい DB を作る。移行ファイルの初期データは毎回入り、前のシナリオの書込は残らない
- 前提のデータは step から `this.db.psql('<SQL>')` で入れる。接続先は `this.db.env` (`PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER`)
- `initdb` / `pg_ctl` / `psql` が PATH に無い環境では、最初に DB が要るシナリオが誤りで落ちる (飛ばさない)
<!-- @d2:end -->
<!-- @d2:if command&db:postgres-temp -->
- コマンドを起動するドライバは、接続先の環境変数をコマンドに渡す
<!-- @d2:end -->
