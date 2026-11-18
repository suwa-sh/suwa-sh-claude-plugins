# 決定候補カタログ: 機械チェック

実装に持たせる機械チェックを決める。ADR の `scope: [system]`。front matter に `checks` を書く (accepted でちょうど 1 本。validateAdr が検査する)。
段階③ (d2-foundation) が `checks` から `.distillery/config.yaml` のコマンドと、一括実行のスクリプト `scripts/check.mjs`・コミットのときの hook (`.githooks/commit-msg`) を作る。
言語ごとの既定は無い。検査のコマンドは、どの言語のティアでも、この ADR に全部書く (書き忘れは validateAdr が誤りにする)。

---

## 6 つの観点と決め方

| 観点 | 決め方 | リポ全体 (`repo`) | ティアごと (`tiers.<id>`) |
|---|---|---|---|
| generate (生成) | コマンドを書く | `repo.generate`: 契約からのコードなどを作り直すコマンド。無ければ `none` | — |
| format (整形) | qlty に固定 | `repo.format`: 整形器だけを回す qlty のコマンド | `none` (リポ全体の qlty が見る) |
| lint | qlty に固定 | `repo.lint`: `qlty` (+ 依存の向きの検査 `repo.arch`) | `none` (リポ全体の qlty が見る) |
| build (ビルド) | コマンドを書く | — | `tiers.<id>.build` (型の検査・構文の検査を含む) |
| test (テスト) | コマンドを書く | `repo.uc_bdd`・`repo.acceptance_api` (機能のシナリオと受入) | `tiers.<id>.test` (単体)・`tiers.<id>.contract` (契約テスト。提供するティア) |
| security (セキュリティ) | qlty に固定 | `repo.security`: `[secrets]` (秘密情報の検出。空にできない) | `none` (リポ全体の qlty が見る) |

- 一括チェックの generate は、ほかに distillery2 が作る生成物 (契約のまとめと切り出し・開発ルール・依存の向きの検査の設定・決定の索引・入口の文書・一括チェック自身) の鮮度も見る。こちらは ADR に書かない
- 契約テスト・移行ファイル・契約からのコードは、担当が書く (か、担当が組み込んだ生成のコマンドが作る)。distillery2 は作り直して比べない

## 2 つのモード

- **ci**: 全ティア・全観点。PR の CI と `npm run check` が回す
- **hook**: コミットするファイルに関わるものだけ (変えたティアのビルド・単体テスト、整形・lint、distillery2 の生成物の鮮度、秘密情報)。ティアのフォルダの外のファイル (共有のコード・ルートの設定など。文書のフォルダは除く) がコミットに入れば、全ティアを回す。git の `commit-msg` の hook が回す (git の標準の仕組み。追加の依存なし)。d2-run の commit は回さない (d2-run は記録付きのゲートを自分で回す)

## 整形・lint・セキュリティ (qlty)

qlty をリポ全体で 1 回回す。ティアごとに、言語の道具 (整形器や lint の道具) を qlty を通さずに別のコマンドで回さない。

決めること:

| 決めること | 書く場所 |
|---|---|
| 有効にする検査器 (lint・セキュリティ) と整形器 | `rules[]` (`scope: common`) に名前を書く。基盤の担当が `.qlty/qlty.toml` に設定する |
| 整形の検査のコマンド | `checks.repo.format` に、整形器を `--filter` で絞ったコマンド |
| 除外するフォルダ | `rules[]` に書く (依存のフォルダ、ビルドの出力など) |
| distillery2 の生成物を、整形と lint の対象から外す | 決まりである (選ばない)。`rules[]` (`scope: common`) に「`<skills>/d2-common/references/generated-files.md` の一覧のパスを、整形器と lint の検査器の対象から外す。秘密情報の検出からは外さない」と書く。一覧は書き写さない。`contracts/**` や `docs/**` を丸ごと外すと書かない |

- **整形器は `qlty init` では有効にならない。** `.qlty/qlty.toml` に `[[plugin]] name = "<整形器>"` を足すことを、`rules[]` に書く
- **整形の検査と lint の検査は、分けて書く** (落とす水準が違い、1 つのコマンドにまとめられない)

  | 検査 | コマンド |
  |---|---|
  | 整形 | `qlty check --no-fix --no-progress --no-upgrade-check --filter <整形器> --fail-level fmt {files}` (整形器が複数なら `--filter a,b`) |
  | lint | `qlty` (= `qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium`) |
  | 秘密情報 | `secrets` (= lint のコマンドに `--filter trufflehog`) |

- `{files}` は、hook ではコミットするファイル、ゲートと ci では全体を表す `.` に置き換わる
- **hook でコミットするファイルだけを検査したい整形・lint のコマンドには、`{files}` を書く。** `{files}` が無いコマンドに、一括チェックは引数を足さない (整形と lint は hook で飛ばし、ci とゲートが全体で回す。秘密情報の検出は hook でも全体で回す)。名前で書ける `qlty`・`secrets` だけは、hook が `--all` を外してファイルを渡す
- **`qlty check --fix` は使わない** (リポ全体を整形して壊す)。整形を直すのは `qlty fmt`
- `qlty init` の既定の除外には `**/db/**` と `**/config/**` が入る。除外は自分で決めて書き、`qlty init` の出力をそのまま使わない
- 依存の脆弱性だけで lint が落ちたときは、d2-run のゲートでは止めずに報告し (advisory)、CI (ci モード) で止める
- **既知の限界**: 整形器が構文を読めないファイルは、指摘なしで通る (再現の条件と回避は、`<skills>/d2-common/references/troubleshooting.md` の索引から辿る進行役の項目「qlty の整形の検査が、整形器の読めないファイルを指摘なしで通す」)

## コマンドの書き方

値は 3 通りである。

| 値 | 意味 |
|---|---|
| `{cmd: "<コマンド>"}` | そのコマンドを回す。ビルド・テスト・生成・整形は、この形で書く |
| どの言語でも使える道具の名前 | `qlty` (lint) / `secrets` (リポ全体の security) / `sast` (ティアの security。qlty をティアのフォルダに当てる) / `cucumber-js` (機能のシナリオと受入) / `dependency-cruiser` (依存の向き) |
| `none` | その観点を回さない。ゲートが必ず回す検査には書けない (下の「`none` にできない観点」) |

コマンドの中で置き換わる印:

| 印 | 入るもの | 使える所 |
|---|---|---|
| `{dir}` | ティアのフォルダ (リポのルートからの相対パス。ティア構成の ADR の `tiers[].dir`) | ティアのコマンド |
| `{name}` | ティアのフォルダの末尾の名前 | ティアのコマンド |
| `{tier_dirs}` | 全ティアのフォルダの先頭の名前を、重ねずに空白で並べたもの (例 ティアが `apps/api` と `apps/web` なら `apps`、`api` と `web` なら `api web`) | リポ全体のコマンド (`repo.arch` など) |
| `{report}` | レポートの出力先の**絶対パス** (ファイル 1 つ。フォルダは作ってある)。ゲートは機能の実行の記録の下、一括チェックは git 管理外の置き場を入れる | テストのコマンド (必須) |
| `{slug}` | 機能の slug。ゲートは、いまの機能の slug を入れる。一括チェック (ci) は、同じコマンドを機能ごとに回し、その機能の slug を入れる | 機能のシナリオと受入 |
| `{files}` | 検査するファイル (hook はコミットするファイル、ゲートと ci は `.`) | リポ全体の format・lint・security |

この表に無い印 (`{...}`) は置き換わらない。

コマンドが回る場所と、書き方の決まり:

| 決まり | 内容 |
|---|---|
| 作業フォルダは、どのコマンドもリポのルート | ゲート・一括チェック (ci と hook)・テスト用の DB のコマンドは、すべてリポのルートで回る。ティアのコマンドも同じである。`{dir}` は文字の置き換えで、作業フォルダは変えない |
| `cd {dir} && ...` と書かない (validateAdr が誤りにする) | `cd` でフォルダを移ってつなぐと、担当が手元で同じコマンドを回すときに、対話なしの実行の許可の検査で止まる。ティアのフォルダで回す道具は、下の「ティアのフォルダで回す道具」の形で書く |
| 環境変数をコマンドの前に置かない (`VAR=値 コマンド`。validateAdr が誤りにする) | 同じ理由で止まる。テスト用の DB の接続先は `checks.test_db.env` に書けば、ゲートと一括チェックが渡す。ほかの環境変数は、スクリプトの中で決める |
| 終了コードで合否を返す | 通れば 0、落ちれば 0 以外。`; echo exit=$?` のような後処理を付けない (validateAdr が誤りにする) |
| 1 つの観点に手順が複数ある | スクリプトにまとめ、コマンドにはスクリプトの呼び出しを 1 つ書く (スクリプトは基盤の担当が作る。置き場は `rules[]` に書く) |

ティアのフォルダで回す道具 (モジュールの定義がティアのフォルダにあり、リポのルートからは回せない道具など) は、次のどちらかで書く。

| 形 | 書き方 | 例 |
|---|---|---|
| 道具が持つ、作業フォルダの指定 | 道具の引数で `{dir}` を渡す | `{cmd: "go -C {dir} vet ./..."}`、`{cmd: "npm --prefix {dir} run build"}`、`{cmd: "make -C {dir} test"}` |
| スクリプト | ティアのフォルダへ移ってから道具を呼ぶスクリプトを書き、コマンドはスクリプトを呼ぶ | `{cmd: "bash scripts/check/unit.sh {dir} {report}"}` |

名前で書ける道具は、次の 5 つだけである (ほかの道具は `{cmd}` で書く)。

| 名前 | 書ける観点 | 回るコマンド |
|---|---|---|
| `qlty` | `repo.lint` | `qlty check --all --no-fix --no-progress --no-upgrade-check --no-formatters --fail-level medium` |
| `secrets` | `repo.security` | 上の lint のコマンドに `--filter trufflehog` |
| `sast` | `tiers.<id>.security` | qlty を、ティアのフォルダ (`{dir}`) に当てる |
| `cucumber-js` | `repo.uc_bdd`・`repo.acceptance_api`・`repo.acceptance_browser` | `npx cucumber-js --tags "<その観点のタグの式>" --format json:{report}` (レポートの形は `cucumber-json`。タグの式は `@uc:{slug}` と、受入なら `@acceptance`、画面を通すかどうかの `@browser`) |
| `dependency-cruiser` | `repo.arch` | `npx depcruise --config .dependency-cruiser.cjs --output-type err {tier_dirs}` |

`none` にできない観点 (ゲートが必ず回し、通ることを取り込みの条件にする検査。`none` と書くと validateAdr が誤りにする):

| 観点 | 理由 | 書くもの |
|---|---|---|
| `tiers.<id>.test` (単体テスト) | 単体テストのゲートは、どのティアでも回す。機能の段は、先に落ちる単体テストを書いてから実装する | `{cmd, report, files}` |
| `repo.uc_bdd` (機能のシナリオ) | 機能のシナリオのゲートが通ることが、機能を取り込む条件である | `{cmd, report}` か道具の名前 |
| `repo.acceptance_api` (受入) | 受入のゲートが通ることが、機能を取り込む条件である | `{cmd, report}` か道具の名前 |
| `tiers.<id>.contract` (契約を提供するティアだけ) | 契約のゲートは、提供するティアで回す。ティア構成の ADR の `provides` に無くても、契約のカタログで提供するティアなら同じ (実行設定を作るときに誤りにする) | `{cmd, report, files}` |
| `repo.security` | 秘密情報の検出を外さない | `[secrets]` か `{cmd}` |

`none` にできる観点は、ティアの `format`・`lint`・`build`・`security`、契約を提供しないティアの `contract`、リポ全体の `generate`・`format`・`lint`・`arch`・`acceptance_browser` (テスト方針の `capabilities.browser` が true なら書く) である。

決まり (validateAdr が検査する):

| 欄 | 決まり |
|---|---|
| ティアの 6 つの観点 | どのティアも、`"*"` (全ティア) かティアの id の欄で、6 つすべてを書く |
| リポ全体の観点 | `generate`・`format`・`lint`・`security`・`uc_bdd`・`acceptance_api` を書く。`arch` と `acceptance_browser` は、書かなければ回さない |
| 機能のシナリオと受入のコマンド (`uc_bdd`・`acceptance_*`) | `{slug}` で、その機能のシナリオだけを選ぶ形に書く (例: タグ `@uc:{slug}` で選ぶ)。一括チェック (ci) は、このコマンドを機能ごとに回す。道具の引数は読み替えないので、全部の機能を回す別のコマンドは書かない |
| テストのコマンド (`test`・`contract`・`uc_bdd`・`acceptance_*`) | コマンドに `{report}` を書き、`report` にレポートの形 (`vitest-json` / `cucumber-json` / `junit-xml` / `tap`) を書く。ゲートは、このレポートで件数・落ちたテスト・契約の要素ごとのテストを確かめる。道具の出力がこのどれでもなければ、その形で書き出せる道具を使う |
| `test` の `files` | 単体テストのファイルの glob の並び (ティアのフォルダからの相対。glob の書き方は [adr-format.md](../adr-format.md) の「glob の書き方」: `**`・`*`・`{a,b}` だけ)。必須。足場の段の受理が「単体テスト以外を変えていないか」を見分ける |
| `contract` の `files` | 契約テストのファイルの glob の並び (同じ)。契約テストを回すティアは必須 |
| `contract` | 契約を提供するティア (ティア構成の ADR の `provides` があるティアと、契約のカタログで提供するティア) は `none` にできない |
| `acceptance_browser` | テスト方針の `capabilities.browser` が true なら必須 |

- **依存の向きの検査 (`repo.arch`)**: `dependency-cruiser` (JS/TS の import を見る) / `{cmd: "<その言語の検査の道具>"}` / `none`。言語が混ざるリポは `[dependency-cruiser, {cmd: "..."}]` と並べる (下の「言語が混ざる構成の依存の向き」)。書かなければ回さない。文字ベースの検査 (`text`) は 0.5.0 で外した (書くと誤りになる)。名前の `dependency-cruiser` は、tsconfig の場所と、検査から外すフォルダ (ビルドの出力など) を渡さない。要る構成は `{cmd: "npx depcruise --config .dependency-cruiser.cjs --ts-config <tsconfig> --exclude \"(^|/)dist/\" --output-type err {tier_dirs}"}` と書く (設定の `.dependency-cruiser.cjs` は、コマンドがその名前を含めば基盤が作る)
- 例のコマンドは書き方を示すもので、道具の引数は公式の文書で確かめて書く

## 言語が混ざる構成の依存の向き

依存の向きの決まり (`rules[].arch_test`) は、どの言語のティアにも同じ形で書く。
検査する道具は、言語ごとに違う。`dependency-cruiser` は JS/TS の import だけを読むので、ほかの言語のティアの決まりは、書いてあっても検査されない。

| 決めること | 書き方 |
|---|---|
| 言語ごとの検査のコマンド | `checks.repo.arch` に、言語ごとに 1 つずつ並べる (例 `[dependency-cruiser, {cmd: "go -C apps/api run ./tools/archcheck"}]`。`repo.arch` はリポ全体のコマンドなので `{dir}` は置き換わらない。ティアのフォルダは、パスをそのまま書く)。並べたコマンドは全部回り、1 つでも落ちれば落ちる |
| どの決まりを、どのコマンドが受け持つか | 決まりの `from` があるティアの言語のコマンドが受け持つ。`rules[]` (`scope: common`) に、「<ティア> の依存の向きの決まりは、<コマンド> が検査する」をティアごとに 1 行書く |
| その言語に、決まりを読む既成の道具が無い | 検査器を基盤の担当に作らせる。決定の記録には、コマンドと、検査器が読む決まり (その ADR の `arch_test`) を書く。中身は担当に任せる |
| 検査しない言語がある | そのティアの決まりは、レビューで確かめる決まりになる。`rules[]` に「<ティア> の依存の向きは、機械で検査しない」と書く (書かないと、検査されていると読まれる) |

文字ベースの検査 (`text`) は、書けない (0.5.0 で外した。`checks.repo.arch` に `text` と書くと validateAdr が誤りにする)。

## テスト用の DB `checks.test_db`

DB を使う構成では、テスト用の DB のコマンドと接続先を書く。使わなければ `test_db: none` と書く (書かないと validateAdr が誤りにする)。

| 欄 | 書くこと |
|---|---|
| `prepare` | 空の DB を用意するコマンド (`{cmd}`)。何度呼んでも、終わったときは表が 1 つも無い空の DB になる |
| `migrate` | 移行を流すコマンド (`{cmd}`)。まだ流していない移行ファイルを順に流す |
| `stop` | 止めるコマンド (`{cmd}`)。要らなければ `none` か、書かない |
| `env` | 接続先を渡す環境変数の名前と値 (例 `{DATABASE_URL: "postgresql://127.0.0.1:54329/app_test"}`)。手元でも CI でも同じ値にする |
| `migrations` | 移行ファイルの glob の並び (リポのルートからの相対。例 `["tool/migrations/**"]`) |

- ゲート (契約・機能のシナリオ・受入) と一括チェック (ci) は、DB の契約に表があるとき、`prepare` → `migrate` → テスト → `stop` の順で回し、4 つに `env` の環境変数を渡す
- DB の契約に表があるのに `none` のままだと、実行設定の生成とゲートが誤りで止まる
- 用意のしかたの中身 (initdb の引数、データの置き場、ソケットか TCP か) は担当に任せる。決定の記録に書くのは、コマンドと接続先だけである
- `migrations` の glob に当たる既存のファイルは、機能の段で書き換えられない (足すだけ。[data.md](data.md))

## CI の準備の手順 `checks.ci.setup`

CI で、言語の実行環境・道具・テスト用の DB を入れる手順を、順に書く。1 つの手順は `{name, run}` か `{name, uses, with}` である (`name` と `with` は省ける)。
必ず書く (書かないと validateAdr が誤りにする)。準備が要らなければ、空の並び (`setup: []`) を書く。

- CI の定義は基盤の担当が作り、この手順をそのとおりの順で並べてから `node scripts/check.mjs --mode ci` を 1 回呼ぶ
- 実行環境の版は、決めていれば手順に書く。書いていなければ担当が選び、報告する
- 手元のゲートが通っても CI で落ちる差は、基盤の PR の CI で確かめる (基盤の PR が CI を通ることが、基盤の完了条件)

## front matter の例

bash のコマンドライン型 (ティア 1 つ) と PostgreSQL の構成。

```yaml
scope: [system]
checks:
  repo:
    generate: none
    format: {cmd: "qlty check --no-fix --no-progress --no-upgrade-check --filter shfmt --fail-level fmt {files}"}
    lint: qlty
    security: [secrets]
    arch: none
    uc_bdd: cucumber-js
    acceptance_api: cucumber-js
  tiers:
    tool:
      format: none
      lint: none
      build: {cmd: "find {dir} scripts -name '*.sh' -print0 | xargs -0 -n1 bash -n"}
      test:
        cmd: "bats -r --formatter tap {dir}/test/unit >{report}"
        report: tap
        files: ["test/unit/**/*.bats"]
      contract:
        cmd: "node --test --test-reporter=tap {dir}/test/contract/*.test.mjs >{report}"
        report: tap
        files: ["test/contract/**"]
      security: none
  test_db:
    prepare: {cmd: "bash scripts/db/test-db.sh prepare"}
    migrate: {cmd: "bash scripts/db/migrate.sh"}
    stop: {cmd: "bash scripts/db/test-db.sh stop"}
    env: {DATABASE_URL: "postgresql://127.0.0.1:54329/app_test"}
    migrations: ["tool/migrations/**"]
  ci:
    setup:
      - {name: "bash の道具を入れる", run: "sudo apt-get update -qq && sudo apt-get install -y -qq bats postgresql"}
rules:
  - scope: common
    text: "整形・lint・セキュリティは qlty で、リポ全体に対して回す。整形器や lint の道具を、qlty を通さずに別のコマンドで回さない"
  - scope: common
    text: "qlty の設定は .qlty/qlty.toml に置く。有効にするのは shellcheck (lint)・shfmt (整形)・trufflehog (秘密情報)。整形器 shfmt は qlty init では有効にならないので、[[plugin]] name = \"shfmt\" を必ず書く"
  - scope: common
    text: "コミットの前に node scripts/check.mjs --mode hook が通る状態にする (hook が自動で回す)。整形を直すときは qlty fmt を回し、qlty check --fix は使わない"
```

ほかの言語のティアの例 (Go)。観点は同じで、コマンドだけが変わる。

```yaml
checks:
  tiers:
    api:                             # lang: go のティア
      format: none
      lint: none
      build: {cmd: "go -C {dir} build ./..."}     # モジュールの定義がティアのフォルダにある。`cd {dir} && ...` とは書かない
      test:
        cmd: "bash scripts/check/unit.sh {dir} {report}"   # ティアのフォルダへ移って、レポートを書き出す道具を呼ぶスクリプト ({report} は絶対パスなので、移った先からもそのまま書ける)
        report: junit-xml
        files: ["**/*_test.go"]      # 単体テストのファイルの glob (ティアのフォルダからの相対)。必須
      contract: none                 # 契約を提供するなら、契約テストを回すコマンド
      security: none
```

生成のコマンドがある構成 (契約からコードを作る道具を組み込む) では、`repo.generate` にそのコマンドを書く。
ゲートと一括チェック (ci) は、コマンドを回した後に作業ツリーに差分が出たら落とす (コミットされている生成物が古い)。

```yaml
checks:
  repo:
    generate: {cmd: "npm run codegen"}
```
