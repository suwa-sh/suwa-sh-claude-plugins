# typescript の組の手引き

言語の組が typescript のティア (実行設定の `tiers[].profile`、無ければ `tiers[].lang` が `typescript` / `ts` / `javascript` など) を実装・検証する担当が読む。
手順書の本文は言語を問わない書き方なので、TypeScript での書き方はここを正とする。
道具の定義は同じフォルダの `profile.json` である。プロジェクトが決定の記録で道具を変えていれば、実行設定のコマンドと開発ルール (`docs/rules/`) が優先する。

`<tier-dir>` は、そのティアのフォルダ (実行設定の `tiers[].dir`。既定は `apps/<ティアの id>`) を指す。

## フォルダとレイヤ

| 置くもの | 置き場 |
|---|---|
| 実装 | `<tier-dir>/src/<レイヤ>/`。レイヤの名前と数は決定の記録が決める |
| 単体テスト | 実装と同じフォルダの `<tier-dir>/src/**/*.test.ts` (画面の部品は `*.test.tsx`) |
| テスト用の入口 (提供側) | `<tier-dir>/src/test-app.ts` |
| 契約テスト (生成物) | `<tier-dir>/test/contract/*.test.ts`。手で直さない |
| DB の移行ファイル | DB の移行ファイルを持つティア (`datastore_owner`) の `migrations/` |
| 契約からの生成物 | `packages/contracts/<id>/`。手で直さない |
| 画面部品 | `packages/ui/`。自作しない |
| テスト基盤 | `packages/test-support/` (使い方は、その `README.md`) |

依存の向きは dependency-cruiser (`.dependency-cruiser.cjs`。実行設定の `commands.arch_test`) が、`import` を読んで確かめる。
レイヤをまたぐ `import` は、開発ルールの「依存の向き」の表のとおりにする。

## 検査のコマンド

回すコマンドは、実行設定の自ティアの `commands` が正である。組の既定は次のとおりである。

| 観点 | 道具 | 補足 |
|---|---|---|
| `format_check` / `lint` | biome | 書き換えを伴う整形 (`--write` / `--fix`) は、ティアの並列の実装の間は使わない |
| `build` | tsc | 型の検査を含む |
| `unit` | vitest | `--reporter=json --outputFile={report}` で JSON のレポートを書く |
| `contract` | vitest (`vitest.contract.config.ts`) | 契約を提供するティアだけ |

- どのコマンドも、リポのルートで回す。実行設定のコマンドは `-w <tier-dir>` でティアを指すので、ティアのフォルダへ移動しない
- `{report}` は、必ず絶対パスに置き換える (`npm run -w <tier-dir>` はティアのフォルダで動くので、相対パスだと出力先がティアの中にずれる)

## 単体テスト (vitest)

- 名前は `テスト対象_XXXの場合_YYYであること`。`describe('貸出登録', () => it('在庫が0の場合、貸出不可エラーを返すこと', …))` の 2 分割でもよい
- Arrange / Act / Assert を空行かコメントで分ける
- 実 DB を使うのは、アダプタ層 (repository など) のテストだけにする。DB は、テスト基盤の pglite のハーネスが起こす
- 足場の段の「失敗する単体テスト」は、未実装のモジュールを `import` して落とさない。テストが `import` する入口 (画面の入口関数、ユースケース) がまだ無ければ、新しいファイルに最小のスタブを置く
  - スタブが export する関数は、型に合う中立の値 (空の配列、`undefined`、失敗を表す結果) を返す。`throw` しない (例外は確認の前に落ちるので、落ちた理由にならない)
  - 入口が無いことを、動的な `import` (`import(/* @vite-ignore */ ...)` など) で回避しない

## 契約からの生成物

| ティアの立場 | 使うもの | 使い方 |
|---|---|---|
| 使う側 (frontend など) | `packages/contracts/<id>/client.ts` | operationId ごとの、型の付いた fetch の関数を `import` して API を呼ぶ。URL と型を手で書かない |
| 提供側 (backend) | `packages/contracts/<id>/types.ts`、`server.ts` | 要求と応答の型と、operationId と method・path の対応の表を `import` して、経路と型を突き合わせる |
| DB を読み書きするティア | `packages/contracts/<id>/tables.ts` | row の型と、表と列の名前の定数 |
| メッセージを扱うティア | `packages/contracts/<id>/validators.ts` | message の検証 |

契約テストは、契約の例ごとに要求を送り、status と応答の本文を確かめる (vitest と supertest と ajv)。DB の契約テストは pglite に移行ファイルを当てて確かめる。

## テスト用の入口 (提供側のティア)

提供側のティアは、`<tier-dir>/src/test-app.ts` に `createTestApp(deps)` を置く。契約テストと、シナリオの HTTP のドライバが、同じ入口を使う。

| 決まり | 内容 |
|---|---|
| 引数 | 省略できる `{ db, clock, fixture }`。HTTP のドライバは `{ db, clock }` を渡し、契約テストは `{ fixture }` か引数なしで呼ぶ |
| `fixture` | `contracts/generated/slices/<slug>/contract-slice.json` の `fixtures` に載る名前。その名前のテスト用データ (意味は説明の文のとおり) を用意してから app を返す |
| 時計 | 現在時刻は、ティアが自分で置く時計の口 (`now(): Date` を持つ型) から取る。`new Date()` を usecase や domain に直接書かない。本番のコードから `@repo/test-support` を `import` しない (テストの `FixedClock` は、この形に合う) |
| 時計を固定するテスト用データ | 説明に現在時刻が書いてあるテスト用データでは、省略された `clock` を、その時刻の固定の時計で埋める |
| 後始末 | 同じファイルから `closeTestApps(): Promise<void>` も export する。`createTestApp` が自分で作ったもの (`db` を省略されたときの一時の DB) をすべて閉じ、渡された `db` は閉じない。RDB が無いティアでも、何もしない関数として export する |
| 差し替え | usecase / repository / gateway は、注入で差し替えられるオブジェクトにする (結合の段が、計装の部品で包む) |

結線の契約の全文は、`packages/test-support/README.md` の「実装者が結線するもの」にある。

## 画面のティア (frontend)

- 画面の操作 (送信・確定など) は、ブラウザ無しで呼べる入口関数 (例: `submitLoanCheckout(api, input)`) として export する
- API の呼び出しは、生成されたクライアントの `options.fetch` で差し替えられる形にする (シナリオが、プロセスの中で画面から API までを通す)
- 画面は、基盤が置いた土台 (`src/App.tsx`・`src/routes.tsx`) に載せる。自分の画面を `src/routes.tsx` の表に 1 行足す (path は `docs/design/screens.yaml` の route)。
  ビルドの設定、入口、スタイルの入口を作り直さない
- ADR で決めた横断の結線 (サインインとトークンの受け渡し、サインインの後の戻り先の画面、API の宛先、開発時の中継) が土台に無ければ、それを最初に要る画面の機能が土台に足す
  (`src/App.tsx` への差し込み、`vite.config.ts` の中継の設定など)。方式は開発ルールから読む。開発ルールに方式が無ければ、足さずに戻し先 `decide` の課題にする。足した結線は AssumptionRecord に書く
- 土台が無い構成 (ADR の ui が React の SPA・Tailwind 以外。基盤の報告に「最初の画面の機能が ADR に従って作る」と出る) では、最初の画面の機能が ADR に従って土台を作り、作り方を AssumptionRecord に書く

## シナリオの step からの呼び出し方

step 定義は TypeScript で書く (`features/step_definitions/<slug>.steps.ts`。置き場は実行設定の `testing.scenarios`)。

| 対象 | step からの呼び方 |
|---|---|
| 画面が関わる機能 | `もし` の step は、画面の入口関数を呼ぶ。その API の呼び出しに `this.api.asFetch({ tier, layer: 'api-client' })` を、生成されたクライアントの `options.fetch` として渡す |
| 画面が無い機能 | `this.driver.request(method, path, body, headers)` で API を直接呼ぶ |
| コマンドを提供するティア | `await this.command.run(argv, { tier })` (テスト方針の決定の `testing.drivers` に `command` があるとき) |
| `@browser` のシナリオ | `features/support/drivers/browser.ts` の該当の操作 (`capabilities.browser` が true のとき) |

- 実装の内部の関数 (usecase や repository) を、step から直接呼ばない
- 前提のデータは、step から `this.db` に SQL で入れる。現在時刻は `this.setNow('<ISO 8601>')` で決める
- 足場の段の静的な確認は、`npx cucumber-js -p dryrun --dry-run --tags "@uc:<slug>"` で回す。`-p dryrun` は `cucumber.js` の dryrun プロファイルで、アプリを `import` しない
  (既定のプロファイルは `world.ts` を通して提供側の `src/test-app` を読むので、実装の前は解決に失敗する)

## テスト用の DB

テスト方針の決定の `testing.db` が `pglite` のとき、プロセスの中の埋め込みの PostgreSQL (pglite) を使う。docker は要らない。

- シナリオごとに、移行ファイルを流した新しい DB ができる (`PgHarness.fresh()`)。初期データは毎回入り、前のシナリオの書込は残らない
- 単体テストと repository のテストで速さが要るときだけ、トランザクションの rollback (`withRollback`) を使う

## 計装 (実行の記録)

TypeScript の計装は、対象のプロセスの中で、テスト基盤の部品 (`packages/test-support` の tracer) が書く。
**結合の段が、テスト用の入口と step の側で、部品を計装の関数で包む。** ティアの実装そのものには計装を書かない。

| 包むもの | 関数 | 付ける情報 |
|---|---|---|
| 画面の入口 | `tracedFn` | `{ tier, layer: 'screen' }` |
| backend の usecase / repository / gateway | `traced` | `{ tier, layer }` |
| DB のクライアント | `tracePg` | `{ tier, layer }` |
| メッセージの発行 | `tracePublisher` | `{ tier, layer }` |
| HTTP の入口 | `expressScenarioMiddleware` | `{ tier, layer: 'presentation' }` と、operationId の解決 |

- 純粋関数だけの層 (domain) は包まなくてよい
- `{ tier, layer }` は部品ごとに付ける。計装していない部品は、as-built の図に出ない
- 包み方の全文は、`packages/test-support/README.md` の「実装者が結線するもの」にある
