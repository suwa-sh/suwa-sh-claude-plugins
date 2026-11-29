# 基盤の決めごと

決定の記録 (`docs/adr/`) と開発ルール (`docs/rules/`) に無い細部のうち、基盤で決めて作り、後の段が頼るものを記録する。

## F1 未実装の API の入口のふるまいと、入口の足し方

- 決めたこと: 契約にあって入口がまだ無い経路は、501 と `NOT_IMPLEMENTED` の Problem を返す
  - `internal/app` の `NewHandler` が、`/api/` の下の要求を受ける
  - 機能の入口は、契約のメソッドとパスの型で mux に足す (例 `mux.Handle("POST /api/reservations", ...)`)
  - より細かい型が先に当たるので、足した入口だけが 501 でなくなる
  - 契約に無い経路とメソッドの応答は、決まっていない (決定へ返した)。今は同じ 501 になるが、後の段はテストの期待に書かない
- 理由: エラーの決定は、まだ機能が無い入口に 501 と `NOT_IMPLEMENTED` を返すと決めている。入口の足し方は決めていない
- 頼る段: scaffold, tier, verify
- 根拠のファイル: `apps/api/internal/app/app.go`

## F2 trace_id と要求のログの包み

- 決めたこと: `handler.WithRequest` が要求ごとに trace_id を決め (`X-Request-Id` があればその値)、応答のヘッダに入れ、始まりと終わりを info で出す。要求の中のログは `handler.LoggerFrom(ctx)` が返す logger (trace_id と handler を付けたもの) で出す。エラーの本文は `handler.WriteProblem(w, r, status, code, title, detail)` で書く。handler の項目には、当たった経路の型 (例 `POST /api/reservations`) が入る
- 理由: エラーの決定とログの決定は、包みと項目を決めているが、関数の形を決めていない。機能ごとに作ると、trace_id の付け方が食い違う
- 頼る段: tier, verify
- 根拠のファイル: `apps/api/internal/handler/request.go`

## F3 operation の契約テストの書き方と、保留の外し方

- 決めたこと: operation の契約テストは、`apps/api/contracttest/` の `TestOperations` の中に、operation ごとに `t.Run("<operationId>", ...)` を 1 つ足して書く。部品は `support.go` にある
  - `openPool(t)`: DATABASE_URL の DB につなぐ (無ければ落とす)
  - `newServer(t, pool)`: `app.NewHandler` の API を httptest で起こす
  - `truncateAppTables(t, pool)`: 契約の表を全部空にする (例ごとに最初に呼ぶ)
  - `loadFixture(t, pool, name)`: fixture の名前のデータを入れる。名前ごとの関数は、同じファイルの `fixtures` の表に足す
  - `pending(t, "<理由>")`: 保留。t.Run の最初の行で呼び、実装の後でこの 1 行を消す
- 理由: テスト方針の決定は部品の名前を決めているが、置き場のファイルと、operation のテストのまとめ方を決めていない
- 頼る段: scaffold, tier, verify
- 根拠のファイル: `apps/api/contracttest/support.go`

## F4 表の契約テストが説明の文から読む値と、型の対応

- 決めたこと: 既定値・排他の制約・外部キーの名前は、テストに写さず、実行のたびに契約のまとめの説明の文から読む
  - 契約の担当は、次の言い方で書く。「指定が無い」と「指定はあるが読めない」を分け、読めないものは落とす
  - 列の説明: 「既定値は `<関数>()`。」か「既定値は持たず」。「既定値」の語があって、どちらにも当たらない列は落とす
  - 表の説明 (排他の制約): 「排他の制約: 名前は `<名前>` で、`<EXCLUDE の定義>` とする」。「排他」の語の数と読めた制約の数が違うと落ちる
  - 表の説明 (外部キー): 「外部キーの名前は `<名前>` と `<名前>` とする」
  - 外部キーの名前は `<表>_<列>_fkey` (PostgreSQL の既定の付け方) にする。テストは名前から列を決め、列ごとに DB の制約の名前と比べる
  - 列挙値の CHECK 制約は、移行で `CHECK (<列> IN (...))` と書く。テストは、定義が列そのものと列挙値を比べる形かを確かめる
  - さらに一時の表で試す。契約の列挙値が全部通り、契約に無い値 (大文字・前後の空白の表記違いを含む) が CHECK 違反になること。試した取引は戻す
  - 契約の型 `datetime` は、`date-time` と同じく `timestamp with time zone` に対応させる
- 理由: 表の契約の形に、既定値と排他の制約の欄が無い (記憶に置いた前の段への指摘の前提)。テスト方針の決定は、期待する値を書き写さず契約のまとめを読むと決めている。契約のまとめは記録した時刻の型を `datetime` と書く
- 頼る段: scaffold, tier, verify
- 根拠のファイル: `apps/api/contracttest/rdb_schema_test.go`

## F5 step から使う部品の細目

- 決めたこと: 部品は次のとおりに動く
  - `apiRequest(method, path, { body, query, headers })` は `{ status, body, headers }` を返す。`body` は JSON の応答だけを読み、ほかは `null` にする。`headers` は fetch の Headers
  - 直前の応答は、step が `this.response = await apiRequest(...)` で World に入れる
  - `insertRows(table, rows)` は入れた行 (既定値を含む) を返す。書かない列は DB の既定値になる
  - `queryRows` と `insertRows` は、date 型を `YYYY-MM-DD` の文字列で返す
  - `openPage(path)` の戻り値は World の `this.page` に入れる
  - 1 つの step と hook の制限時間は 60 秒 (`features/support/world.js`)
- 理由: テスト方針の決定は呼び方を決めているが、ヘッダの読み方・日付の形・応答の入れ方を決めていない
- 頼る段: scaffold, integrate
- 根拠のファイル: `features/support/api.js`

## F6 シナリオが起こす API と画面の結線

- 決めたこと: シナリオの hook が、API と画面を次のとおりにビルドして起こす
  - BeforeAll の hook が API をビルドする
  - 画面は、その実行で最初の `@browser` のシナリオの前に 1 回だけビルドする。API だけの受入 (`not @browser`) は画面のビルドに頼らない
  - Before の hook が、API (`apps/api/dist/api`) を port 18080 で起こす
  - `@browser` のシナリオでは、シナリオごとに `vite preview` を port 14173 で起こす
  - 画面の配信の道具の proxy の宛先は、`apps/web/vite.config.ts` が環境変数 `API_PROXY_TARGET` (無ければ `http://127.0.0.1:8080`) で受け取る。シナリオはこれを `http://127.0.0.1:18080` にする
- 理由: テスト方針の決定は、画面のビルドを `@browser` のシナリオの前に 1 回だけ回すと決めている。cucumber-js の BeforeAll は選ばれたシナリオのタグを知らないので、最初の `@browser` のシナリオの前で回す。proxy の宛先の渡し方は決定に無く、宛先を画面のコードに書かず、配信の道具の設定だけに置いた
- 頼る段: integrate
- 根拠のファイル: `features/support/hooks.js`

## F7 画面の足し方

- 決めたこと: 画面の機能は、`apps/web/src/routes.tsx` の `routes` に 1 行足す
  - キーは `docs/design/screens.yaml` の route、値は `pages/` の画面の部品にする
  - `docs/design/screens.yaml` にあって `routes` にまだ無い route は、`NotReadyPage` (準備中) を表示する
  - `docs/design/screens.yaml` に無い route の表示は、決まっていない (決定へ返した)。今は同じ準備中になるが、後の段はテストの期待に書かない
  - 共通の帯 (`AppHeader`) は `App` が描く
  - スタイルは、`apps/web/src/styles.css` が `@repo/ui/entry.css` を読む
- 理由: UI の決定は画面の切り替えの方式を決めていない。画面が 1 枚なので、ルーターのライブラリを入れずに表で選ぶ形にした
- 頼る段: tier, integrate
- 根拠のファイル: `apps/web/src/routes.tsx`

## F8 ブラウザの実体の置き場

- 決めたこと: ブラウザの置き場は、`PLAYWRIGHT_BROWSERS_PATH` が無いときだけ `0` (リポの node_modules の下) にする
  - `npm run setup:browsers` と `features/support/browser.js` が、同じ決まりで選ぶ
  - 外から渡したときは、その置き場を使う
  - 入れるときと動かすときは、同じ値で回す (どちらも渡さないか、同じ値を渡す)
  - 外から渡せることは、置き場をリポの中に固定する決定と食い違う (決定へ返した)
- 理由: Playwright は、入れるときと動かすときの両方で、同じ置き場の変数を読む。外の置き場を使う実行環境でも、同じ部品で動かせる
- 頼る段: integrate
- 根拠のファイル: `scripts/setup-browsers.mjs`

## F9 テスト用の DB の置き場と、使える接続先

- 決めたこと: テスト用の DB は `.tmp/test-db/` の下のクラスタだけを扱う
  - データとログは `.tmp/test-db/` に置く (git の管理外)
  - `test-db.sh` は、接続先が `postgresql://<user>@<127.0.0.1 か localhost>:<port>/<名前が _test で終わる DB>` の形のときだけ動く
  - unix socket は作らず、TCP の loopback だけで待ち受ける
  - `prepare` は、1 つの接続の中で、接続先の `data_directory` が `.tmp/test-db/data` と同じかを確かめる。同じときだけ、その接続のまま DB を作り直す。違えば、消さずに止める
- 理由: 本番の DB と、手元の別のクラスタの DB に触れない作りにするため。写し (break-check) でも、ソケットのパスの長さで落ちないようにした
- 頼る段: integrate, verify
- 根拠のファイル: `scripts/db/test-db.sh`
