## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | ADR との縦の整合 | CONCERN | 指摘 4, 5, 6 | ADR のルール122件は開発ルールに転記されていた。一方、Go の依存検査、ESLint、コミット時の検査は、文書が示す範囲を一部検査しない。 |
| P2 | 契約の骨格と画面部品 | CONCERN | 指摘 7, 8 | 認証なし、予約画面1枚、通知はAPIのみ、という構成は一致する。エラーのコードとHTTP statusの対応、および社員・備品を選び直す必要がある場合の表示にずれがある。 |
| P3 | 基盤の中の横の整合 | FAIL | 指摘 1, 2, 9, 10 | DB再作成後に契約テストの成功結果が再利用された実行記録がある。取り込み済みUCの受入シナリオを探す場所も、実行設定と異なる。 |
| P4 | 基盤の決めごと | FAIL | 指摘 3, 11, 12, 13 | F9の接続先制限では、初期化するDBが基盤自身のクラスタに属することを保証できない。F1・F7の公開動作、F4の契約値の写し、F8の配置先にも決定との差がある。 |

## (2) 指摘

### 指摘 1

- **perspective**: P3
- **対象**: [.distillery/config.yaml:32](<repo>/.distillery/config.yaml:32)
- **severity**: high
- **claim**: DBを作り直しても、契約テストが以前の成功結果を再利用する。今回作ったDBと契約を照合した保証がない。
- **evidence**: 契約テストのコマンドは `./contracttest/...` を指定し、テストキャッシュを無効にしていない。既存の一括チェック記録には、空のDBの作成、`0001_create_tables.sql` の適用、`contracttest (cached)` がこの順に残っている。[実行記録:327](<repo>/.distillery/logs/checkFoundation-2.json:327)
- **why_raised**: 開発者がGoコードを変えずに移行SQLだけを変更すると、排他制約などに退行があっても、取り込み前の契約テストが成功を返しうる。
- **suggested_fix**: ADR 0013の契約テストコマンドに `-- -count=1 ./contracttest/...` を指定し、設定と一括チェックを再生成する。

### 指摘 2

- **perspective**: P3
- **対象**: [.distillery/config.yaml:98](<repo>/.distillery/config.yaml:98)、[scripts/check.mjs:467](<repo>/scripts/check.mjs:467)
- **severity**: high
- **claim**: ADRどおりに受入シナリオを置いたUCが、取り込み済みになると「受入のシナリオが無い」と判定される。
- **evidence**: ADRは予約の受入シナリオを `features/uc/reserve-equipment.feature` に置く。Cucumberも `features/uc/*.feature` を実行する。一方、一括チェックが取り込み済みUCの受入の有無を調べる場所は `features/acceptance/**/*.feature` だけである。[ADR 0006:46](<repo>/docs/adr/0006-testing-strategy.md:46)、[cucumber.js:3](<repo>/cucumber.js:3)、[探索先:70](<repo>/scripts/check.mjs:70)
- **why_raised**: 最初のUCに `deliver.done.yaml` ができた後は、正しい場所にある受入テストが成功しても、以後の一括チェックが失敗する。基盤の見本だけではこの分岐を通らない。
- **suggested_fix**: 受入の有無もCucumberと同じファイルから調べ、UCのタグを継承したシナリオに `@acceptance` があることを確認する。

### 指摘 3

- **perspective**: P4
- **対象**: [conventions.md:74「F9 テスト用のDB」](<repo>/docs/foundation/conventions.md:74)、[test-db.sh:70](<repo>/scripts/db/test-db.sh:70)
- **severity**: high
- **claim**: `prepare` は、自分の管理下にあると確認したクラスタと、削除先のクラスタが同じかを確かめていない。
- **evidence**: `running` は `.tmp/test-db/data` を指定して稼働を確認する。その結果が真なら起動を省略し、`DROP DATABASE` は今回の `DATABASE_URL` のホスト・ポート・ユーザーで実行する。F9はloopback上の複数のポートを許す。[稼働判定:60](<repo>/scripts/db/test-db.sh:60)、[削除先:76](<repo>/scripts/db/test-db.sh:76)
- **why_raised**: 管理下のクラスタが起動済みの状態で、別ポートのローカルDBを指して再実行すると、接続ユーザーに権限がある場合、その別クラスタの同名の `*_test` DBをデータごと削除する。
- **suggested_fix**: 削除に使う接続で `data_directory` を取得し、管理下のデータディレクトリと一致した場合だけ初期化する。

### 指摘 4

- **perspective**: P1
- **対象**: [tier-backend.md:18](<repo>/docs/rules/tier-backend.md:18)、[archcheck/main.go:96](<repo>/apps/api/tools/archcheck/main.go:96)
- **severity**: medium
- **claim**: 「domain は標準ライブラリだけを使う」と静的ゲートの表にあるが、外部Goモジュールの読み込みは検査を通過する。
- **evidence**: ADR 0003は標準ライブラリ限定を明記している。`archcheck` は自モジュール外のimportをすべて比較対象から外し、残ったものを禁止先と照合する。[ADR 0003:15](<repo>/docs/adr/0003-layers.md:15)、[パスの変換:76](<repo>/apps/api/tools/archcheck/main.go:76)
- **why_raised**: 予約の業務型がDBドライバなどに直接依存しても、実装者は静的ゲートの成功から層の違反に気づけない。
- **suggested_fix**: `domain` の外部importについても、Goが標準パッケージと判定するかを検査する。

### 指摘 5

- **perspective**: P1
- **対象**: [common.md:17](<repo>/docs/rules/common.md:17)、[.qlty/qlty.toml:29](<repo>/.qlty/qlty.toml:29)
- **severity**: medium
- **claim**: リポジトリ全体に適用するはずのJavaScriptのlintが、受入テストのstepとsupportに適用されない。
- **evidence**: ADR 0013はリポジトリ全体のlintをqltyで回すと定める。ESLintの `prefix` は `apps/web` で、実行記録の対象も同ディレクトリ内の7ファイルだった。`features/support/` と `features/step_definitions/` はその外にある。[ADR 0013:71](<repo>/docs/adr/0013-machine-checks.md:71)、[ESLint実行対象:8](<repo>/.qlty/out/invoke-0hnfLD.yaml:8)
- **why_raised**: 各UCが追加する受入テストに未定義名などの誤りがあっても、その分岐を実行するまで検出できない。
- **suggested_fix**: qlty経由のESLint対象に `features/` を含め、Node.js用の設定を適用する。

### 指摘 6

- **perspective**: P1
- **対象**: [.githooks/commit-msg:5](<repo>/.githooks/commit-msg:5)
- **severity**: medium
- **claim**: コミット件名の接頭辞だけで、自動チェックが成功扱いになる。
- **evidence**: ADR 0013はコミット前にhookがチェックを自動実行すると定める。`commit-msg` は `foundation:` などの件名に対し、別途ゲートを通った記録やステージ内容を確認せず `exit 0` する。[ADR 0013:83](<repo>/docs/adr/0013-machine-checks.md:83)、[hookの分岐:7](<repo>/.githooks/commit-msg:7)
- **why_raised**: 開発者が手元で同じ形式の件名を使うと、自動処理を経ていない変更も、整形・依存検査・単体テストを省略してコミットできる。
- **suggested_fix**: 重複実行を省くなら、同じステージ内容に対するゲートの成功記録を確認する。

### 指摘 7

- **perspective**: P2
- **対象**: [openapi.yaml:97「Conflict」](<repo>/contracts/openapi/openapi.yaml:97)
- **severity**: medium
- **claim**: 共通エラー応答のスキーマが、ADRで決めたHTTP statusと業務コードの組み合わせを制約していない。
- **evidence**: `Conflict` の説明は `RESERVATION_OVERLAP` を指定するが、本文は全コード共通の `Problem` を参照する。この応答のスキーマに、必須6項目を持つ `status: 409`、`code: INTERNAL_ERROR` の本文を照合すると成功した。ADRでは `INTERNAL_ERROR` は500である。[Problem定義:30](<repo>/contracts/openapi/openapi.yaml:30)、[ADR 0011:48](<repo>/docs/adr/0011-error-handling.md:48)
- **why_raised**: APIが予約の重なりに誤ったコードを返すと、応答スキーマの検証は通る一方、画面は重なりを社員に知らせられない。
- **suggested_fix**: 共通の `Problem` を再利用し、応答ごとに本文の `status` と許容する `code` を `const` または `enum` で絞る。

### 指摘 8

- **perspective**: P2
- **対象**: [reservationMessages.ts:28](<repo>/docs/design/storybook-app/src/components/domain/reservationMessages.ts:28)
- **severity**: medium
- **claim**: 選んだ備品や社員が存在しない場合も、画面は理由を表示せず、同じ入力で再送するよう案内する。
- **evidence**: ADR 0011は `UNKNOWN_EQUIPMENT` と `UNKNOWN_EMPLOYEE` を定義し、画面にはコードに応じた理由を出すと定める。画面部品の分岐は重なりと期間誤りの2種類で、それ以外は「時間をおいて、もう一度『予約する』を押してください。」になる。[ADR 0011:21](<repo>/docs/adr/0011-error-handling.md:21)、[画面の表示規則:29](<repo>/docs/adr/0011-error-handling.md:29)
- **why_raised**: 一覧を開いた後で選択肢が無効になった社員は、どの欄を選び直せばよいか分からず、案内どおり再送しても同じ理由で失敗する。
- **suggested_fix**: 両コードに、対象の欄と一覧の再読み込み・選び直しを示す文言を割り当てる。

### 指摘 9

- **perspective**: P3
- **対象**: [rdb_schema_test.go:247](<repo>/apps/api/contracttest/rdb_schema_test.go:247)
- **severity**: medium
- **claim**: 予約状態の契約テストは、CHECK制約が `reserved` を許可するかを判別できない。
- **evidence**: テストは制約式から引用符内の文字列だけを取り出して列挙値と比較する。現行の `CHECK (status IN ('reserved'))` と、意味が逆の `CHECK (status <> 'reserved')` から取り出す値はどちらも `reserved` になる。[契約の列挙値:29](<repo>/contracts/db/domains/reservation.yaml:29)、[現行の移行SQL:30](<repo>/apps/api/migrations/0001_create_tables.sql:30)
- **why_raised**: 移行で条件を逆にしても契約テストが成功し、実際の予約をすべてDBが拒否する状態を見逃す。
- **suggested_fix**: 許容値を登録でき、契約外の値はCHECK違反になることを、ロールバックする取引内で確認する。

### 指摘 10

- **perspective**: P3
- **対象**: [.distillery/config.yaml:59](<repo>/.distillery/config.yaml:59)、[features/support/hooks.js:71](<repo>/features/support/hooks.js:71)
- **severity**: medium
- **claim**: API専用の受入テストも、画面のビルド成功を前提にしている。
- **evidence**: `acceptance_api` は `not @browser` で絞るが、共通の `BeforeAll` は選択されたシナリオにかかわらず `npm run build -w apps/web` を実行する。通知の一覧取得UCの対象ティアはbackendだけである。[UC一覧:18](<repo>/docs/requirements/use-cases.yaml:18)
- **why_raised**: 画面に型エラーがあると、部署チャット通知向けAPIの受入判定も、APIへ一度も要求を送らずに失敗する。
- **suggested_fix**: 画面は、その実行で最初の `@browser` シナリオを開始するときに一度だけビルドする。

### 指摘 11

- **perspective**: P4
- **対象**: [conventions.md:7「F1」](<repo>/docs/foundation/conventions.md:7)、[同:60「F7」](<repo>/docs/foundation/conventions.md:60)
- **severity**: medium
- **claim**: 未実装機能に対する仮応答を、契約に存在しないURLや未対応のHTTPメソッドにも適用すると基盤側で決めている。
- **evidence**: ADR 0006が501・「準備中」の対象にしているのは、まだ機能がない入口・ページである。API骨格はメソッドを限定せず `/api/` 配下全体を登録し、画面骨格もルート表にないパスを一律に `NotReadyPage` へ渡す。[ADR 0006:64](<repo>/docs/adr/0006-testing-strategy.md:64)、[APIの登録:28](<repo>/apps/api/internal/app/app.go:28)、[画面の選択:12](<repo>/apps/web/src/App.tsx:12)
- **why_raised**: 通知側がURLやメソッドを誤った場合も「未実装」と返る。社員が無効なリンクを開いた場合も「準備中」と表示される。どちらも呼び手が対処を決めるための公開動作である。
- **suggested_fix**: 契約済みで未実装の経路と未知の経路を区別し、後者に返すHTTP応答と画面表示を決定の段へ戻す。

### 指摘 12

- **perspective**: P4
- **対象**: [conventions.md:33「F4」](<repo>/docs/foundation/conventions.md:33)
- **severity**: medium
- **claim**: 契約値を手で写す暫定方式はADRの転記禁止と食い違い、契約側にだけ追加された既定値を見逃す。
- **evidence**: ADR 0006と開発ルールは、期待値を実行のたびにbundleから読むと定める。F4のテストは `copied` にある値が契約説明に含まれることを調べるが、説明から既定値を列挙して逆向きに照合する処理はない。この例外は決定の段への未解決事項として記録されている。[開発ルール:78](<repo>/docs/rules/testing.md:78)、[照合処理:99](<repo>/apps/api/contracttest/rdb_schema_test.go:99)、[上流への記録:19](<repo>/.agents/memory/upstream-notes/20261126_000637_contract-skeleton_9f9db09b-contract-skeleton-20261125T235806Z_rdb-contract-default-exclusion.md:19)
- **why_raised**: 既存列の契約説明に既定値を追加し、移行SQLと `copied` の両方で対応を忘れると、DBにその既定値がなくてもテストは成功する。
- **suggested_fix**: 既定値を契約から列挙してDBと照合する。転記を暫定的に続ける場合も、契約から写しへの照合を加える。

### 指摘 13

- **perspective**: P4
- **対象**: [conventions.md:67「F8」](<repo>/docs/foundation/conventions.md:67)
- **severity**: medium
- **claim**: F8はブラウザの配置先を外部の環境変数で変更できると定めており、リポジトリ内に配置するADRと食い違う。
- **evidence**: ADR 0006・0013はChromiumをリポジトリの `node_modules` 下に入れると指定する。セットアップとテストはどちらも既存の `PLAYWRIGHT_BROWSERS_PATH` を優先する。[ADR 0013:91](<repo>/docs/adr/0013-machine-checks.md:91)、[セットアップ:10](<repo>/scripts/setup-browsers.mjs:10)、[テスト:7](<repo>/features/support/browser.js:7)
- **why_raised**: 共有の配置先を設定したシェルでセットアップし、通常のシェルで受入テストを実行すると、両者が異なる場所を参照し、インストール済みのChromiumを起動できない。
- **suggested_fix**: ADRどおり配置先を固定するか、共有配置を使える条件と実行時に同じ配置先を引き継ぐ方法をADRで決める。

## (3) below-threshold

- P2 low `SubmitError` の画面見本が契約外の `INTERNAL` を渡す。現状は `INTERNAL_ERROR` と同じ汎用表示になる。[画面Story:105](<repo>/docs/design/storybook-app/src/stories/EquipmentReservation.stories.tsx:105)
- P2 low 画面見本の社員・備品IDは `E001`・`P001` で、API契約のUUID形式と異なる。表示だけの見本には影響しない。[見本データ:17](<repo>/docs/design/storybook-app/src/stories/sampleData.ts:17)
- P4 low `created_at` の契約型名は `datetime`、ADR 0004では `date-time`。F4のテストは両方を同じPostgreSQL型に対応させている。[型対応:15](<repo>/apps/api/contracttest/rdb_schema_test.go:15)

Codex session ID: 01a21552-4913-7771-8a7a-75b2371c4dc5
Resume in Codex: codex resume 01a21552-4913-7771-8a7a-75b2371c4dc5
