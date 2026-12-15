# 決定候補カタログ: テスト方針

4 段テスト (受入 / UC BDD / 契約 / 単体) の方針と決まりを決める。ADR の `scope: [testing]`。
4 段の位置づけはどの言語でも同じである。テストの土台 (step から使う部品・テスト用の DB の道具・契約テスト) は、この決定に従って基盤の担当が作る。

---

## 4 段テストの位置づけ

| 段 | 目的 | 実装 |
|---|---|---|
| 単体 | ティア内のロジック | 各ティアの単体テスト (道具・置き場・ファイル名を決める) |
| 契約 | 契約 (OpenAPI / AsyncAPI / DB スキーマ / コマンド) と実装の一致 | 契約の要素ごとの契約テスト (担当が書く。下の「契約テストの決まり」) |
| UC BDD | UC 1 本の振る舞い | `features/` の Gherkin を、対象を動かす部品 (HTTP・コマンドの起動など) で実行 |
| 受入 | 受入基準の充足 | `@acceptance:` タグ付き Scenario。ブラウザ確認は `@browser` タグで opt-in |

- ティア別 BDD は作らない。契約は、契約テストで検証する。
- 受入シナリオはブラウザで確かめるものも含めてすべて Gherkin (`features/`) に置く。別ディレクトリの e2e spec は作らない。
- テストを回すコマンド・レポートの形・テストのファイルの glob・テスト用の DB のコマンドは、機械チェックの ADR ([machine-checks.md](machine-checks.md)) の `checks` に書く。

## 決定の記録に書くことと、担当に任せること

決定の記録に書くのは、機能の担当や後の検査が頼る約束である。道具の中身は担当に任せる (全部を決めようとしない)。

| 決定の記録に書く | 担当に任せる |
|---|---|
| シナリオの道具・タグ・置き場、step から使う部品の呼び方 (機能の担当がそのまま使う) | support のファイルの分け方、制限時間 |
| レポートの形 (`checks` の `report`) と、単体テストの見分け方 (`checks` の `test.files`) | — |
| テスト用の DB の用意・移行・停止のコマンドと、接続先の変数 (`checks.test_db`) | initdb の引数、データの置き場、ソケットか TCP か |
| 契約テストの道具、テスト名に要素の ID を入れること、何を照合するか | DB を読む手段、照合のコードの書き方 |
| 未実装の入口のふるまい (終了コードや状態コードと、出力) | — |

担当が自分で決めたことは、引き継ぎに書かせる。後の段が頼るものは、前のステップの課題として決定の記録か開発ルールへ戻す。

## シナリオの道具

シナリオ (UC BDD と受入) は、どの構成でも cucumber-js (`@cucumber/cucumber`) で回す。対象の言語と、step の言語は別に決める。

決めること (`rules[]` に `scope: testing` で書く):

| 決めること | 例 |
|---|---|
| タグ | Feature に `@uc:<機能の slug>`。受入基準のシナリオに `@acceptance` と `@acceptance:<受入基準の ID>`。ブラウザで確かめるものに `@browser` |
| 置き場 | 既定は `features/<業務>/<slug>.feature`。変えるなら `testing.scenarios` (下) |
| step と support の言語 | TypeScript か JavaScript なら `testing.steps`。ほかの言語なら `testing.scenarios.steps` に置き場を書く。シナリオの道具の設定ファイルの名前と置き場も書く |
| step から使う部品の呼び方 | 対象を動かす部品 (API を呼ぶ・コマンドを起動する・画面を操作する) を、step がどう呼ぶか。機能の担当がそのまま使えるように、関数の名前と引数まで書く |
| 前提のデータの入れ方 | 対象の機能を経由せず、step から DB に直接入れる (読み書きの手段も書く) |
| テスト用の DB の作り直し | シナリオ 1 本ごとに、`checks.test_db` の用意と移行のコマンドを順に呼ぶ (作り直しの処理を support に別に書かない)。接続先の変数が無ければ、飛ばさずに落とす |

- ゲートは、機能のシナリオと受入のシナリオを、タグ (`@uc:<slug>` と `@acceptance`) で選んで回す。各ゲートはレポートで通ったシナリオが 1 本以上必要。機能の一覧に `acceptance_ids: []` と空白以外を含む理由 `no_acceptance_reason` があれば、受入は理由付きの `not_applicable` とする。機能のシナリオは実行する。

## 契約テストの決まり

契約テストは担当が書く。次の決まりを `rules[]` に `scope: testing` で書く。

| 決まり | 理由 |
|---|---|
| 道具と置き場 (機械チェックの ADR の `checks.tiers.<id>.contract` のコマンド・`report`・`files` と合わせる) | ゲートが回し、レポートを読む |
| **テスト名に契約の要素の ID を入れる** (operation の ID・メッセージの名前・表の名前・コマンドの名前)。要素ごとにまとまりを 1 つ作り、名前を要素の ID にする | ゲートが、要素ごとに通った契約テストがあるかを、テスト名で照合する |
| 期待する値をテストに書き写さず、実行のたびに契約のまとめ (`contracts/generated/`) を読んで照合する | 契約を変えたとき、テストが古い値で通り続けない |
| **照合するもの (DB)**: 表ごとの列の名前・型・NULL 可否・主キー・列挙値・既定値・契約に書いた制約 (UNIQUE・索引・外部キー) | 契約に書けるものは、すべて照合する |
| **照合するもの (API・コマンド)**: 契約の例ごとに、入力・状態コードか終了コード・出力 | 例が契約の具体的な約束である |
| DB の契約テストは、渡された接続先 (`checks.test_db.env`) の DB を契約と照合するだけにする。自分で DB を起こさない・移行を流さない | ゲートが、空の DB を用意する → 移行を流す → 契約テスト の順で回す。移行ファイルと契約の一致を、同じ DB で確かめる |
| 基盤の時点で、まだ実装が無い要素 (operation・コマンド) の契約テストは、中身を全部書いて「保留」にする。保留は、要素のまとまり (外側) に付ける。機能の担当が、実装の後で外す | 中のテストにだけ保留を付けると、外し忘れが見えにくい。機能の受理は「通った」テストだけを数えるので、保留のままなら落ちる |

## 未実装の入口のふるまい

基盤の時点の入口 (まだ機能が無い) が、何を返すかを決める (`rules[]`)。例: コマンドは終了コード 1 と標準エラーの `not implemented`、API は 501。
機能の担当と、保留にした契約テストが、このふるまいを前提にする。

## テストの土台の欄 `testing`

ADR の front matter の `testing` に、step の言語とシナリオの置き場を書く。
step 定義の置き場は必ず決める (`steps` か `scenarios.steps` のどちらか)。ティアの言語からは決まらない: 書かなければ、validateAdr と genConfig が誤りにする。

```yaml
capabilities: { browser: false }
testing:
  steps: javascript        # step 定義と support の言語 (typescript | javascript)
  scenarios:               # シナリオと step 定義の置き場 (既定と違うときだけ)
    uc: features/uc/<slug>.feature
```

| 欄 | 選択肢 | 向く条件 |
|---|---|---|
| `steps` | `typescript` | TypeScript のティアがあり、step からアプリの型や部品を直接使う |
| `steps` | `javascript` | TypeScript のティアが無い。変換の道具を入れずに済ませる |
| `steps` | 書かない (`scenarios.steps` に置き場を書く) | step 定義を、TypeScript・JavaScript 以外の言語で書く |
| `capabilities.browser` | `true` / `false` | 画面を通した受入をブラウザで確かめるか (`@browser` のシナリオ)。true なら、機械チェックの ADR に `acceptance_browser` のコマンドを書く |

`drivers` と `db` の欄は 0.5.0 で外した (書くと誤りになる)。テストの土台は担当が作る。
シナリオが対象を動かす口は上の「step から使う部品の呼び方」に、テスト用の DB は機械チェックの ADR の `checks.test_db` に書く。

### シナリオの置き場 `scenarios`

機能のシナリオ・受入のシナリオ・step 定義・support の置き場を決める。書かなければ既定の置き場になる。

```yaml
testing:
  scenarios:
    uc: features/uc/<slug>.feature
    acceptance: ["features/atdd/**/*.feature"]
    steps: features/uc/steps/<slug>.steps.js
    acceptance_steps: features/atdd/steps/<slug>.steps.js
    acceptance_first: true
```

| 選択肢 | 向く条件 |
|---|---|
| 書かない (既定: `features/<業務>/<slug>.feature`・`features/acceptance/`・`features/step_definitions/`・`features/support/`) | 新しく作るプロジェクト |
| 置き場を書く | 旧版や別の道具で作ったシナリオが既にあり、ファイルも step 定義も cucumber の設定も動かさずに取り込む |
| `acceptance_first: true` | 受入基準 1 件 = シナリオ 1 件の受入のシナリオが先に全部ある。シナリオの段は新しく書かず、既存のシナリオに UC のタグが付いていることと、割り当てた受入基準がそろっていることを確かめる |

欄の形と既定は `<skills>/d2-common/references/config-schema.md` の「シナリオの置き場」にある。
cucumber の設定 (読み込む step 定義と support) は、決めた置き場に合わせて担当が書く。

- **派生するルール例**:
  ```yaml
  - scope: testing
    text: "UC のシナリオは features/ の Gherkin として書き、cucumber-js で回す。Feature に @uc:<機能の slug> を付け、受入基準のシナリオには @acceptance と @acceptance:<受入基準の ID> を付ける"
  - scope: testing
    text: "契約テストのテスト名には、契約の要素の ID を必ず含める。要素ごとにまとまりを 1 つ作って名前を要素の ID にし、保留はまとまりに付ける"
  - scope: testing
    text: "契約テストは、期待する値をテストに書き写さず、実行のたびに契約のまとめ (contracts/generated/) を読んで照合する"
  - scope: testing
    text: "DB の契約テストは、渡された接続先の DB を契約と照合するだけにする。自分で DB を起こさない・移行を流さない。確かめるのは表ごとの列の名前・型・NULL 可否・主キー・列挙値・既定値・契約に書いた制約"
  - scope: testing
    text: "シナリオの前提のデータは step から DB に直接入れ、対象の機能を経由して作らない"
  - scope: testing
    text: "テストのための分岐・環境変数・入口を、本番で動くコードに入れない。テストは、本番と同じ入口を、接続先の変数だけ変えて動かす"
  ```

## 道具の例

| 構成 | 単体 | 契約 | シナリオ |
|---|---|---|---|
| TypeScript のモノレポ (backend・frontend) | vitest | vitest | cucumber-js (step は TypeScript)。ブラウザは Playwright をライブラリとして使う |
| bash のコマンドライン型 | bats | node:test (コマンドを子プロセスで起動して照合する) | cucumber-js (step は JavaScript) がコマンドを起動する |
| Go の backend | go test | go test | cucumber-js (step は JavaScript) が、起動したサーバの API を呼ぶ |

道具の引数と落とし穴は、公式の文書と手元の実行で確かめて書く (例: bats 1.14 はテストが 0 件だと exit 1、Node 22 の `node --test` はフォルダを渡すと失敗するので glob で渡す)。

## 実行の記録

- シナリオの実行は記録しない (計装を決めない)。テストの土台に、記録を取る部品を入れない。
- 入口からの呼び出しと読み書きは、main に取り込んだ後のコードを別の道具 (as-built-atlas) で分析して見る。
