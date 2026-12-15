## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | ADR との縦の整合 | CONCERN | 指摘 7, 8 | `domain` の外部依存検査は追加された。ESLint の対象範囲と、件名によるコミット時の検査省略は ADR 0013 と食い違う。 |
| P2 | 契約の骨格と画面部品 | PASS | — | OpenAPI の原本・bundle それぞれで、5応答に対する status・code の175通りが ADR 0011 と一致した。社員・備品の選び直しも別々に案内され、予約画面・通知APIの分担はUC一覧と一致する。 |
| P3 | 基盤の中の横の整合 | FAIL | 指摘 1, 5, 6 | 修正後もDB再作成直後の契約テストがキャッシュで成功している。予約状態の制約検査と、API専用の受入コマンドにも不整合が残る。 |
| P4 | 基盤の決めごと | CONCERN | 指摘 2, 3, 4, 9 | F9のクラスタ確認と削除は別接続で行われる。F4の契約読み取りでは制約の対応や欠落を見逃し、F8の配置先は現行ADRと異なる。 |

## (2) 指摘

### 指摘 1

- **perspective**: P3
- **対象**: [.distillery/config.yaml:32](<repo>/.distillery/config.yaml:32)、[contracttest/support.go:79](<repo>/apps/api/contracttest/support.go:79)
- **severity**: high
- **claim**: 移行ファイルを読む修正後も、契約だけを変更した場合や、同じ接続先にDBを作り直した場合に、以前の成功結果を再利用できる。
- **evidence**: 修正後の実行記録に、空のDB作成、移行適用、`contracttest (cached)` がこの順で残る。Go 1.26.4 はモジュール外で開いたファイルをテストキャッシュの照合対象から外す。`contracts/generated/` は `apps/api/go.mod` の外にある。[修正後の実行記録](<repo>/.distillery/logs/checkFoundation-3.json:327)、[Go のキャッシュ判定](/opt/homebrew/Cellar/go/1.26.4/libexec/src/cmd/go/internal/test/test.go:2050)
- **why_raised**: 契約に列や制約を追加して移行SQLを追加し忘れても、開発者は現在のDBとの不一致を検出しないまま、成功した契約テストの報告を受け取る。
- **suggested_fix**: ADR 0013 の契約テストコマンドに `-count=1` を加え、実行設定と一括チェックに反映する。

### 指摘 2

- **perspective**: P4
- **対象**: [conventions.md の F9](<repo>/docs/foundation/conventions.md:97)、[test-db.sh:79](<repo>/scripts/db/test-db.sh:79)
- **severity**: medium
- **claim**: F9で確認したクラスタと、実際にDBを削除するクラスタが同一である保証が、再接続の箇所で途切れる。
- **evidence**: `SHOW data_directory` を実行した `psql` はパス比較の前に終了する。比較通過後に別の `psql` を起動し、その接続で `DROP DATABASE` を実行する。修正記録にある「同じ接続」とは異なる。[削除側の接続](<repo>/scripts/db/test-db.sh:86)、[修正記録](<repo>/.distillery/handoff/refute-foundation-20261126T005416Z.yaml:54)
- **why_raised**: 並行作業で確認直後にクラスタが停止し、別の作業コピーが同じポートで起動すると、後者に同じユーザーとDB名がある場合、そのコピーのテストデータを削除しうる。
- **suggested_fix**: `postgres` DBへの一つのセッション内でクラスタを照合し、一致した場合だけ、そのセッションでDBを作り直す。

### 指摘 3

- **perspective**: P4
- **対象**: [conventions.md の F4](<repo>/docs/foundation/conventions.md:41)、[rdb_schema_test.go:270](<repo>/apps/api/contracttest/rdb_schema_test.go:270)
- **severity**: medium
- **claim**: F4の転記を廃止した際、外部キーの列と制約名の対応まで失われた。社員と備品の制約名を入れ替えても契約テストが通る。
- **evidence**: 修正前は列ごとに期待する制約名と比較していた。現在は列・参照先を確認した後、制約名が表全体の名前集合に含まれるかだけを調べる。現在の契約にある2つの名前は、入れ替えても双方がこの条件を満たす。[修正前の比較](<repo>/.distillery/logs/break-check/brk/apps/api/contracttest/rdb_schema_test.go:272)、[外部キーの契約](<repo>/contracts/db/domains/reservation.yaml:4)
- **why_raised**: ADR 0011 は外部キー違反を制約名で業務エラーに変換する。名前を取り違えた移行を通すと、備品が存在しないときに社員を選び直すよう案内しうる。[ADR 0011](<repo>/docs/adr/0011-error-handling.md:23)
- **suggested_fix**: 契約から列・参照先・制約名の組を読み、その組単位でDBと照合する。

### 指摘 4

- **perspective**: P4
- **対象**: [conventions.md の F4](<repo>/docs/foundation/conventions.md:38)、[rdb_schema_test.go:53](<repo>/apps/api/contracttest/rdb_schema_test.go:53)
- **severity**: medium
- **claim**: F4の説明文を読み取れないとき、一部の既定値や排他制約を「指定なし」として扱う。契約に書いた要件が検査から消える。
- **evidence**: 既定値の読み取りエラーになるのは説明に `既定値は` がある場合に限られ、`既定値: now()` はエラーにならない。排他制約も正規表現に一致した件数だけを登録する。現行の予約契約で `排他の制約:` のコロンを全角に替えると抽出件数は1件から0件になり、DB側に必要な制約の確認対象も0件になる。[抽出処理](<repo>/apps/api/contracttest/rdb_schema_test.go:60)、[欠落の判定](<repo>/apps/api/contracttest/rdb_schema_test.go:298)
- **why_raised**: 契約担当が説明の表記を変え、移行担当がその制約を入れ忘れた場合、両方の欠落が相殺される。予約の排他制約なら、同時申込みから二重予約を防ぐDB側の保証が失われる。[ADR 0004](<repo>/docs/adr/0004-datastore-and-migrations.md:28)
- **suggested_fix**: 契約の検証時に「指定なし」と「指定はあるが解析不能」を区別し、後者を失敗にする。

### 指摘 5

- **perspective**: P3
- **対象**: [rdb_schema_test.go:249](<repo>/apps/api/contracttest/rdb_schema_test.go:249)、[同・契約外の値の検査](<repo>/apps/api/contracttest/rdb_schema_test.go:341)
- **severity**: medium
- **claim**: 予約状態のCHECK検査は条件の反転を検出するようになったが、契約外の表記を受理する制約を依然として通す。
- **evidence**: 予約状態の契約値は `reserved` だけである。検査は式中の文字列、許容値の挿入、契約外の1値 `__not_in_contract__` の拒否を確認する。`CHECK (lower(status) = 'reserved')` はこの3条件をすべて満たし、同時に `RESERVED` も許す。[予約状態の契約](<repo>/contracts/db/domains/reservation.yaml:29)
- **why_raised**: 移行で大文字小文字を区別しない条件に変えても、DBがAPI契約で表現できない状態を保持することを、取り込み前に検出できない。
- **suggested_fix**: 列自体と契約の列挙値を比較する制約式を検証し、少なくとも現行の文字列型では大文字化などの表記違いも拒否されることを確かめる。

### 指摘 6

- **perspective**: P3
- **対象**: [.distillery/config.yaml:59](<repo>/.distillery/config.yaml:59)、[features/support/hooks.js:71](<repo>/features/support/hooks.js:71)
- **severity**: medium
- **claim**: API専用の受入コマンドでも、画面のビルド成功が実行の前提になっている。
- **evidence**: `acceptance_api` は `not @browser` を指定するが、共通の `BeforeAll` は無条件に `npm run build -w apps/web` を実行する。ADR 0006 が `BeforeAll` での画面ビルドを指定するのは `@browser` のシナリオで、通知用の一覧取得UCの対象は backend のみである。[ADR 0006](<repo>/docs/adr/0006-testing-strategy.md:36)、[UC一覧](<repo>/docs/requirements/use-cases.yaml:27)
- **why_raised**: 画面に型エラーがあると、通知APIの担当者はAPIに一度も要求を送れず、担当UCの受入結果を得られない。
- **suggested_fix**: API専用実行であることをコマンドからhookに渡す。ブラウザを使う実行では、ADRどおり `BeforeAll` で画面をビルドできる。

### 指摘 7

- **perspective**: P1
- **対象**: [docs/rules/common.md:150](<repo>/docs/rules/common.md:150)、[.qlty/qlty.toml:29](<repo>/.qlty/qlty.toml:29)
- **severity**: medium
- **claim**: リポジトリ全体にlintを適用する決定に対し、受入テストのstepとsupportは今もESLintの対象外である。
- **evidence**: qlty のESLint設定は `prefix = "apps/web"` で、実行記録の7ファイルもすべてその配下にある。`features/step_definitions/` と `features/support/` はこの範囲に入らない。[ESLintの実行対象](<repo>/.qlty/out/invoke-0hnfLD.yaml:8)、[ADR 0013](<repo>/docs/adr/0013-machine-checks.md:71)
- **why_raised**: UC担当者が追加したstepに未定義名があっても、lintは成功する。その分岐を実行するまで誤りが表面化しない。
- **suggested_fix**: qlty 経由のESLintで、ブラウザ用設定に加えて `features/` のNode.js用設定も適用する。

### 指摘 8

- **perspective**: P1
- **対象**: [docs/rules/common.md:156](<repo>/docs/rules/common.md:156)、[.githooks/commit-msg:7](<repo>/.githooks/commit-msg:7)
- **severity**: medium
- **claim**: 自動処理と同じ件名を使った手動コミットでは、ADRが定めるコミット時の自動チェックが省略される。
- **evidence**: `foundation: 手動の変更` を標準入力から現行hookに渡すと、件名の分岐で `exit 0` した。ステージ内容に対する先行チェックの成功記録は確認せず、末尾の `node scripts/check.mjs --mode hook` にも到達しなかった。[hookの実行箇所](<repo>/.githooks/commit-msg:17)、[ADR 0013](<repo>/docs/adr/0013-machine-checks.md:83)
- **why_raised**: 開発者が通常のコミット操作で基盤を修正するとき、件名の選択だけで整形・依存・単体テストの結果を得ずにコミットできる。取り込み前のCIでは、この時点のフィードバックを補えない。
- **suggested_fix**: 重複実行を省く条件を、同じステージ内容に対するチェックの成功記録に結び付ける。

### 指摘 9

- **perspective**: P4
- **対象**: [conventions.md の F8](<repo>/docs/foundation/conventions.md:82)
- **severity**: medium
- **claim**: F8に外部配置時の運用手順は追記されたが、Chromiumをリポジトリ内に配置する現行ADRとの不一致は残る。
- **evidence**: ADR 0013 は `node_modules` 下への配置を指定する。セットアップは既存の `PLAYWRIGHT_BROWSERS_PATH` を優先し、起動側もその時点の環境変数を個別に読む。[ADR 0013](<repo>/docs/adr/0013-machine-checks.md:91)、[セットアップ](<repo>/scripts/setup-browsers.mjs:10)、[起動側](<repo>/features/support/browser.js:7)
- **why_raised**: 外部配置を設定したシェルでセットアップし、環境変数のないシェルで受入を実行すると、後者は別の場所を探す。そこにChromiumがなければ、セットアップ済みでも予約画面の受入を開始できない。
- **suggested_fix**: 配置先を現行ADRに合わせるか、外部配置とその引き継ぎ方法をADRで承認し、F8と実行設定をそろえる。

## (3) below-threshold

- P2 low `SubmitError` の見本は契約外の `INTERNAL` を渡す。現状の表示は `INTERNAL_ERROR` と同じ。[画面の見本](<repo>/docs/design/storybook-app/src/stories/EquipmentReservation.stories.tsx:111)
- P2 low 画面の見本データの社員・備品IDは `E001`・`P001` で、契約のUUID形式と異なる。[見本データ](<repo>/docs/design/storybook-app/src/stories/sampleData.ts:17)
- P4 low `created_at` の契約型名は `datetime`、ADR 0004の型名は `date-time`。F4では両方を同じDB型に対応させている。[予約テーブルの契約](<repo>/contracts/db/domains/reservation.yaml:33)、[F4の型対応](<repo>/docs/foundation/conventions.md:43)

Codex session ID: 01a21568-f877-7831-b916-7bfeb087d8c9
Resume in Codex: codex resume 01a21568-f877-7831-b916-7bfeb087d8c9
