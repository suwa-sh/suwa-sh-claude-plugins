---
id: "0006"
title: "4 段のテストを Go のテストと cucumber-js で回し、画面の受入はブラウザで確かめる"
status: accepted
date: "2026-11-26"
supersedes: []
superseded_by: null
basis: "requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2"
nfr_refs: ["B.4.1.1", "C.4.1.1", "F.1.1.2"]
scope: [testing]
confidence: low
capabilities:
  browser: true
testing:
  steps: javascript
  scenarios:
    uc: "features/uc/<slug>.feature"
rules:
  - scope: testing
    text: "UC のシナリオは features/uc/<slug>.feature に Gherkin で書き、cucumber-js で回す。Feature に @uc:<UC の slug> を付ける。受入基準のシナリオには @acceptance と @acceptance:<受入基準の ID> を付ける"
  - scope: testing
    text: "画面に表示されることを確かめる受入のシナリオには @browser を付け、ブラウザで画面を操作して確かめる。API だけで確かめる受入のシナリオ (貸出開始の予約一覧など) には @browser を付けない"
  - scope: testing
    text: "step 定義は features/step_definitions/<slug>.steps.js、World と hooks と部品は features/support/ に、ES モジュールの JavaScript で書く。cucumber-js の設定はリポのルートの cucumber.js に置く"
  - scope: testing
    text: "step から API を呼ぶときは features/support/api.js の apiRequest(method, path, { body, query }) を使う。戻り値は { status, body } (body は JSON を読んだもの)。直前の応答は World の this.response に入れる"
  - scope: testing
    text: "step から DB を読み書きするときは features/support/db.js の insertRows(table, rows) と queryRows(sql, params) を使う。接続先は DATABASE_URL で、無ければ飛ばさずに落とす"
  - scope: testing
    text: "step から画面を操作するときは features/support/browser.js の openPage(path) を使う。戻り値は Playwright の Page で、画面の要素は役割と見える文字 (getByRole・getByLabel・getByText) で探す"
  - scope: testing
    text: "シナリオの前提のデータ (備品・社員・登録済みの貸出予約) は insertRows で DB に直接入れ、対象の UC を経由して作らない"
  - scope: testing
    text: "シナリオはテスト用の DB (機械チェックの決定の checks.test_db) を使う。シナリオ 1 本ごとに、Before の hook が test_db の prepare と migrate のコマンドを順に回し、その後に API を起こす。After の hook が API を止める"
  - scope: testing
    text: "シナリオの API は、BeforeAll で go -C apps/api build -o dist/api ./cmd/api を回して apps/api/dist/api を作り、Before の hook がその実行ファイルを PORT=18080 と DATABASE_URL を渡して起こす。@browser のシナリオは、BeforeAll で画面をビルドし、Before で vite preview を port 14173 で起こし、/api を 127.0.0.1:18080 へ渡す"
  - scope: testing
    text: "ブラウザの道具は Playwright をライブラリとして使い (リポの devDependencies)、chromium を headless で動かす。ブラウザの実体はリポの node_modules の下に入れ (npm run setup:browsers)、利用者のフォルダ全体に入れない"
  - scope: testing
    text: "API は今日の日付を読まない (開始日が今日より前でも制限しないため)。時計を固定する仕組みは作らない。SPEC-001-01 の受入基準「今日は 2026-12-02 … 開始日が今日より前の日でも予約が成立する」は、開始日を実行日の前日・終了日を実行日の翌日に置き換えて確かめる (日付の並びは受入基準と同じ)"
  - scope: tier:backend
    text: "apps/api/internal/domain と apps/api/internal/usecase は、今日の日付や時刻を読まない (time.Now・time.Since を呼ばない)。golangci-lint の forbidigo で、この 2 つのフォルダの time.Now と time.Since を禁止する (設定は apps/api/.golangci.yml。*_test.go は対象外)。store の SQL も、予約の判定に CURRENT_DATE を使わない。記録した時刻 (created_at) は DB の既定値 now() で付ける"
  - scope: testing
    text: "予約の usecase の単体テストに、開始日をテストの実行日の前日 (テストの中で time.Now から計算する) にした予約が成立するテストを 1 本置く。実行日がいつでも、開始日が今日より前の場面を確かめる"
  - scope: testing
    text: "上の受入基準のシナリオは、features/uc/reserve-equipment.feature に @browser と @acceptance と @acceptance:<その受入基準の ID> を付けて 1 本だけ置く。step が開始日を実行日の前日、終了日を実行日の翌日として計算し、画面から予約して成立することを確かめる。2026-12-01 などの固定の日付では書かない。画面・handler・usecase のどこで今日の日付で断っても落ちる"
  - scope: testing
    text: "API の単体テストは、対象と同じフォルダの *_test.go に go test のテーブル駆動で書く。テスト名は Test<対象>_<条件> にする。単体テストは DB を使わない (DB の読み書きは契約テストとシナリオで確かめる)"
  - scope: testing
    text: "画面の単体テストは、対象と同じフォルダの *.test.ts か *.test.tsx に vitest で書く。部品は jsdom と Testing Library で描き、API は vitest のモックに差し替える"
  - scope: testing
    text: "契約テストは apps/api/contracttest/ に go test で書く。契約の要素ごとに t.Run を 1 つ作り、名前を要素の ID (operationId と表の名前) にする。契約テストの部品 (loadFixture・pending・契約のまとめの読み込み) も同じフォルダに置き、アプリのコードに置かない"
  - scope: testing
    text: "契約テストは、期待する値をテストに書き写さず、実行のたびに契約のまとめ (contracts/generated/ の bundle) を読んで照合する"
  - scope: testing
    text: "API の契約テストは、internal/app の NewHandler(app.Deps{DB, Logger}) が返す http.Handler を httptest.NewServer で起こし、契約の例ごとに要求を送って status と本文を照合する。本番と同じ組み立ての関数を使い、テスト用の入口を本番のコードに作らない"
  - scope: testing
    text: "契約の例の fixture の名前は、contracttest の loadFixture(t, pool, name) に渡し、名前ごとのデータを DB に直接入れる。知らない名前は落とす。例ごとに、アプリの表を TRUNCATE してから始める"
  - scope: testing
    text: "DB の契約テストは、DATABASE_URL の DB を契約と照合するだけにする。DB を起こさない・移行を流さない。表ごとの列の名前・型・NULL 可否・主キー・列挙値 (CHECK)・既定値・外部キー・排他の制約を、PostgreSQL のカタログで確かめる"
  - scope: testing
    text: "Go のテストには「実行して保留」の印が無い。代わりに、まだ実装が無い要素の t.Run の最初の行で pending(t, \"<理由>\") (中で t.Skip を呼ぶ) を呼び、その下にテストの中身を全部書く。保留は要素の t.Run (外側) に付け、中のテストには付けない。機能の担当は、実装の後でこの 1 行を消す"
  - scope: testing
    text: "まだ機能が無い API の入口は、501 と、エラーの型の本文 (code は NOT_IMPLEMENTED) を返す。画面のまだ無いページは「準備中」と表示する"
  - scope: testing
    text: "テストのための分岐・環境変数・入口を、本番で動くコードに入れない。テストは、本番と同じ入口を、接続先の変数だけ変えて動かす"
---

# 背景

受入基準の多くは、予約の結果が「画面に表示される」ことを確かめる (SPEC-001-01)。
貸出開始の予約一覧は、画面を使わずに API で返す (SPEC-002-01)。
同時の申込みで 1 件だけが成立することは、DB を通して確かめるしかない。
API は Go、画面は TypeScript で、テストの道具も言語ごとに要る。

# 決定

4 段のテストを、次の道具で回す。

| 段 | 道具 | 置き場 | DB |
|---|---|---|---|
| 単体 (api) | go test (gotestsum で JUnit の XML を書く) | `apps/api/internal/**/*_test.go` | 使わない |
| 単体 (web) | vitest (jsdom と Testing Library) | `apps/web/src/**/*.test.{ts,tsx}` | 使わない |
| 契約 | go test | `apps/api/contracttest/**` (テストの部品も含む) | テスト用の DB |
| UC のシナリオと受入 | cucumber-js (step は JavaScript) | `features/uc/<slug>.feature` | テスト用の DB |

- 画面に表示されることを確かめる受入は、`@browser` を付けて Playwright の chromium で確かめる (`capabilities.browser: true`)
- API の受入は、`apiRequest` で API を直接呼んで確かめる
- シナリオ 1 本ごとに、テスト用の DB を空にして移行を流し、API を起こし直す
- 契約テストは、本番と同じ組み立ての関数 `app.NewHandler` を使う
- まだ実装が無い要素の契約テストは、外側の `t.Run` の最初で `pending(t, ...)` を呼んで保留にする
- まだ機能が無い入口は 501 と `NOT_IMPLEMENTED` を返す
- API は今日の日付を読まないので、時計を固定する仕組みを作らない
- 今日の日付を読まないことは、lint (forbidigo) で domain と usecase の `time.Now` を禁止して守る
- 開始日が今日より前でも成立することは、実行日の前日を開始日にしたテストで、実行日によらず確かめる
  - usecase の単体テスト 1 本
  - 画面から予約する受入のシナリオ 1 本 (`@browser`・`@acceptance`。SPEC-001-01 の「開始日が今日より前の日でも予約が成立する」受入基準に結びつける)
- その受入基準の「今日は 2026-12-02」は、開始日を実行日の前日・終了日を実行日の翌日に置き換えて確かめる。固定の日付のままでは、実行日によって開始日が未来の日になり、断る誤りを見逃すため
- シナリオの API は、`go -C apps/api build -o dist/api ./cmd/api` で作った `apps/api/dist/api` を起こす

step から使う部品は、次の 3 つである。

| 部品 | 呼び方 | 戻り値 |
|---|---|---|
| `features/support/api.js` | `apiRequest(method, path, { body, query })` | `{ status, body }` |
| `features/support/db.js` | `insertRows(table, rows)` / `queryRows(sql, params)` | 入れた行 / 読んだ行 |
| `features/support/browser.js` | `openPage(path)` | Playwright の Page |

# 却下した案

- 画面の受入をブラウザで確かめない (`browser: false`): 「画面に表示される」受入基準を、API の応答と画面の単体テストに分けて確かめることになり、つながった姿を一度も確かめない。
- 契約テストを JavaScript で書き、起こした API を外から呼ぶ: 例ごとのデータの用意が API の外からしかできず、Go の型も使えない。
- シナリオで DB を作り直さず、表を空にするだけにする: テスト方針の決まり (シナリオごとに用意と移行を回す) から外れる。
- 保留を t.Skip だけで済ませ、中身を書かない: 機能の担当が保留を外すときに、何を確かめるかが分からない。
- テストのときだけ API の時計を固定する: API に時計の口と、テストのための設定が要る。今日の日付を読まない決まりの方が単純である。

# 影響

- 手元でも CI でも、chromium の実体をリポの中に入れる手順 (`npm run setup:browsers`) が要る。数百 MB の取り込みになる
- シナリオごとに DB の用意と API の起動を回すので、シナリオの数に比例して時間がかかる (UC 2 つでは数十秒の見込み)
- 単体テストが DB を使わないので、SQL の誤りは契約テストとシナリオで見つかる
