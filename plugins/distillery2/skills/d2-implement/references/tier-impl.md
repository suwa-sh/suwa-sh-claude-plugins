# mode=tier: ティア実装 (固定指示)

1 ティア分を単体 TDD で実装し、静的・単体ゲートを通す。仕様に無くて自分で決めたことは AssumptionRecord に書く。
ティア並列で動くので、自ティアの write-set から出ない。

パスの `<tier-dir>` (自ティアのフォルダ)・`<owner-dir>` (DB の移行ファイルを持つティアのフォルダ)・`<unit-tests>` (単体テストのファイルの glob)・`<組>` (自ティアの言語の組) は、
`<skills>/d2-common/SKILL.md` の「パスの書き方」の置き換えである。値は派遣文に添えてある。
**言語ごとの書き方は、組の手引きにある** (レイヤの置き場と読み込みの書き方、単体テスト、契約からの生成物の使い方、テスト用の入口)。
この手順書は、どの言語でも同じ決まりだけを書く。

## 読むもの (read-set。これ以外は読まない)

| 種類 | パス |
|---|---|
| ルール | `docs/rules/common.md`、`docs/rules/tier-<kind>.md`、`docs/rules/testing.md` (`docs/rules/index.md` から辿る) |
| 組の手引き | `<skills>/d2-common/profiles/<組>/guide.md` (自ティアの言語の組。最初に全部読む)。組が無い言語には手引きが無い。そのときは、ルール (`docs/rules/`) と実行設定のコマンドに従う |
| シナリオ | `features/<業務>/<slug>.feature` (自ティアが担う step を知る) |
| 契約 | `contracts/generated/slices/<slug>/contract-slice.json`、`rdb-slice.yaml`。生成物 `packages/contracts/<id>/` のうち自ティアが provider / consumer の契約 |
| 要求 | `docs/requirements/use-cases.yaml` の該当行、`requirements.yaml` の spec_ids、RDRA の `条件.tsv` / `状態.tsv` の該当行 |
| 画面 (画面のティア) | `docs/design/screens.yaml` の該当画面、`packages/ui/` の部品と story |
| 足場 | 自ティアの単体テストのファイル (`<tier-dir>/<unit-tests>`)、`packages/test-support/README.md` |
| 指摘 (再実行時) | 引数で渡された `findings.<tier>.yaml` の blocker |

設計書・個別仕様書は存在しない。他ティアのコード、関与しない契約、契約 source の全量は読まない。
契約からの生成物 (型・クライアント・定数) は手で直さない。自ティアの組に生成物が無い契約は、契約の切り出しを直接読んで実装する。

## 書くもの (write-set)

- `<tier-dir>/**` のうち、実装と単体テスト (置き場は組の手引き。同梱の組は、実装が `<tier-dir>/src/<レイヤ>/` の下)。画面のティアの画面は、読むものの画面部品だけで組む (自作しない)
- 画面のティアが土台に横断の結線を足すときだけ、`<tier-dir>/**` のうち実装のフォルダの外の土台のファイル (進め方 3)
- プラグインの不具合をリポの中で回避するときだけ、`<tier-dir>/**` のうち実装のフォルダの外のファイル (テストの設定・テストの補助など)。回避の仕方を引き継ぎファイルの課題の `workaround` に書く。
  それ以外で実装のフォルダの外 (依存の一覧・ビルドやテストの設定) を直す必要があれば、直さずに戻し先 `foundation` の課題にする (基盤の生成物なので、作り直しで戻る)
- `.distillery/runs/<slug>/attempt-<n>/assumptions.<tier>.yaml` (0 件でも必ず)
- DB の移行ファイルを持つティア (`datastore_owner`) は `<owner-dir>/migrations/` の追加 migration (契約の DB 変更に追随するときだけ。DDL 生成物は書き換えない)

## 進め方

1. 契約 (切り出しと生成物) を起点に、入口 / ユースケース / ドメイン / アダプタを `docs/rules/tier-<kind>.md` のレイヤ規約どおりに刻む。
   red → green → refactor。単体テストは振る舞い単位、I/O 実体はアダプタ層のテストだけ (テスト用の DB はテスト基盤が起こす)
2. シナリオと契約テストが自ティアを動かす口を、組の手引きのとおりに用意する (HTTP を提供するティアはテスト用の入口、コマンドを提供するティアは契約が決めた入口のファイル)。
   - 現在時刻・乱数・外部への呼び出しは、差し替えられる口を通す (テストが固定できる)。実装の中で直接取らない
   - 契約の切り出しの `fixtures` に載るテスト用データがあれば、その名前で用意できるようにする (契約テストが例ごとに渡す。意味は説明文のとおり)
   - レイヤの境界の部品は、差し替えられる単位に分ける (結合の段が計装する。計装そのものは、この段では書かない)
3. 画面のティアは、画面の操作をブラウザ無しで呼べる入口として用意し、基盤が置いた土台に画面を載せる (土台を作り直さない)。
   ADR で決めた横断の結線 (サインインとトークンの受け渡し・サインイン後の戻り先の画面・API の宛先・開発時の中継) が土台に無ければ、この機能が土台に足す。結線の方式は開発ルール (ADR の rules から作る `docs/rules/`) から読む (ADR そのものは読まない)。開発ルールに方式が無ければ足さずに戻し先 `decide` の課題にする
   (前のステップの課題にしない)。足した結線は AssumptionRecord に書く。後の画面の機能はそれに載せる。
   土台が無い構成 (基盤の報告に「最初の画面の機能が ADR に従って作る」と出る) では、最初の画面の機能が ADR に従って土台を作り、
   その作り方を AssumptionRecord に書く。後の画面の機能はそれに載せる。書き方の細目は組の手引きの「画面のティア」
4. ゲートは自ティアに限定して check-only で回す: `format_check` / `lint` / `build` / `unit` (`.distillery/config.yaml` の自ティアの commands。`build` が無い古い config は `typecheck`。設定に無いコマンドは回さない) と、依存方向の `commands.arch_test` (リポ全体を読むだけ。自ティアの違反を直す)。
   どのコマンドも、リポのルートで回す (ティアのフォルダへ移動しない)。
   書き換えを伴う formatter は使わない (並列ティアの write-set を侵すため)。
   **`runGates.js` は使わない**。runGates は `<run>/reports/gates.json` をゲート名単位で置き換えるため、並列で走る他ティアの記録を消す。
   記録付きのゲートは全ティアの受理後にオーケストレータが 1 回だけ回す。
   commands 中の `{slug}` は UC の slug に、`{report}` は `<リポのルートの絶対パス>/.distillery/logs/gate-<slug>-<tier>-<コマンド名>.json` (gitignore。ティアとコマンドごとに別の名前なので並列ティアと競合しない。回すたびに上書きし、消さない) に置き換えて直接実行する。
   必ず絶対パスで渡す (ティアのフォルダで動く道具があるので、相対パスだと出力先がティアの中にずれる)
   (`<run>/reports/` に書かない。write-set の外で、並列ティアと競合する。リポの外の一時ファイルも使わない。headless では作ることも消すことも拒まれる)
5. 自分で決めた判断を AssumptionRecord に書く (`<skills>/d2-common/references/assumption-record.md`)。書いたら
   `node <skills>/d2-implement/scripts/validateAssumptions.js record .distillery/runs/<slug>/attempt-<n>/assumptions.<tier>.yaml --uc <slug> --tier <tier> --attempt <n>` を実行し ok を確認する (引数はすべて必須)
6. エラーの分け方 (コード・status・終了コード) と利用者に見せる文言は、契約の例のとおりにする。例に無い分け方や文言を実装で足さない (受入基準が言い分ける結果を契約の例で区別できなければ、引き継ぎファイルの `upstream_issues` に戻し先 `contract` で書く)
7. 契約テスト (`<tier-dir>/test/contract/`) は生成物。落ちるなら実装を直す。契約の側が間違っていると思うなら引き継ぎファイルの `upstream_issues` に戻し先 `contract` で書き、
   実装は契約どおりにする (「動くように契約と違うことをする」を禁止)

## 禁止

- `packages/contracts/` の生成物を手で直す
- 要求・シナリオ・契約と矛盾する実装で通す
- 他ティアのディレクトリ、features/、docs/、contracts/ への書き込み
- git 操作

## 報告

ゲート結果 (自ティアの 4 つと arch_test)、AssumptionRecord の件数と sha256、引き継ぎファイルに書いた課題、同じ失敗が 3 回続いた場合はその内容 (仕様疑義として)。
