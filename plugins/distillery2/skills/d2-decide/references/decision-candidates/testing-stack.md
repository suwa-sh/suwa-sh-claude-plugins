# 決定候補カタログ: テスト方針

4 段テスト (受入 / UC BDD / 契約 / 単体) の構成とスタックを決める。ADR の `scope: [testing]`。
4 段の位置づけはどの言語でも同じである。スタックは、ティアの言語と種類に合わせて選ぶ。

---

## 4 段テストの位置づけ

| 段 | 目的 | 実装 |
|---|---|---|
| 単体 | ティア内のロジック | 各ティアの単体テスト (置き場とファイル名は言語で決まる。同梱の組は、typescript が実装と同じフォルダ、bash が `test/` の下) |
| 契約 | 契約 (OpenAPI/AsyncAPI/DB スキーマ) と実装の一致 | 契約から機械生成する契約テスト |
| UC BDD | UC 1 本の振る舞い | `features/` の Gherkin を、ドライバ (HTTP・コマンド) で実行 |
| 受入 | 受入基準の充足 | `@acceptance:` タグ付き Scenario。ブラウザ確認は `@browser` タグで opt-in |

- ティア別 BDD は作らない。契約は「別ファイルへの転写」ではなく、契約から生成した契約テストで検証する。
- 受入シナリオはブラウザで確かめるものも含めてすべて Gherkin (`features/`) に置く。別ディレクトリの e2e spec は作らない。
- 単体と契約のテストの道具は、機械チェックの ADR ([machine-checks.md](machine-checks.md)) がティアの言語ごとに決める。

## テストの土台の方式

シナリオ (UC BDD と受入) を回す土台を、3 つの欄 (`steps`・`drivers`・`db`) と、シナリオの置き場 (`scenarios`) で決める。ADR の front matter の `testing` に書く。

```yaml
capabilities: { browser: false }
testing:
  steps: javascript        # step 定義と support の言語
  drivers: [command]       # シナリオが対象を動かす口
  db: postgres-temp        # テスト用の DB の起こし方
```

書かなかった欄は、ティア構成の ADR から既定が決まる。既定で足りるなら `testing` を書かない。
同梱の組が無い言語のティアだけの構成では、既定で決まる組み合わせにひな形が無いことがある (例: `backend` だけの構成は `javascript` と `http` になり、ひな形が無い)。
そのときは、ひな形のある組み合わせ (下の各表の「ひな形は…だけ」の注記) を選んで `testing` に書く。合うものが無ければ、ADR にその旨を書いて課題にする。

### step の言語 `steps`

シナリオは、どの構成でも cucumber-js が回す。対象の言語と、step の言語は別に決める。

| 選択肢 | 向く条件 | 既定になる条件 |
|---|---|---|
| `typescript` | TypeScript のティアがあり、step からアプリの型や部品を直接使う | TypeScript のティアが 1 つでもある |
| `javascript` | TypeScript のティアが無い (bash のコマンドなど)。変換の道具 (tsx) を入れずに済ませる | TypeScript のティアが無い |

### ドライバ `drivers`

| 選択肢 | 向く条件 | 既定になる条件 |
|---|---|---|
| `http` | backend の API を、テスト用の composition root 越しにプロセスの中で叩く。ひな形は `steps: typescript` だけ | `backend` のティアがある |
| `command` | コマンドライン型の対象を起動し、終了コード・標準出力・標準エラーを確かめる。作業フォルダはシナリオごとの一時フォルダ | `cli` のティアがある |
| `browser` | 画面を通した受入をブラウザで確かめる (`@browser` のシナリオ)。ひな形は `steps: typescript` だけ | `capabilities.browser` が true |

複数を書ける (例: `[http, command]`)。`browser` の有無は `capabilities.browser` と合わせる。

### テスト用の DB `db`

| 選択肢 | 向く条件 | 既定になる条件 |
|---|---|---|
| `pglite` | DB が PostgreSQL 互換で、アプリがプロセスの中の DB を受け取れる (TypeScript)。docker も PostgreSQL の導入も要らない。ひな形は `steps: typescript` だけ | DB の契約があり、DB の移行ファイルを持つティアが TypeScript |
| `postgres-temp` | 対象が接続先を環境変数 (`PGHOST` など) で受け取る (bash の `psql` など)。`initdb` と `pg_ctl` で一時インスタンスを起こす。開発機と CI に PostgreSQL の導入が要る | DB の契約があり、DB の移行ファイルを持つティアが TypeScript 以外 |
| `none` | DB を持たない | DB の契約が無い |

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
| 書かない (既定: `features/<業務>/<slug>.feature`・`features/acceptance/`・`features/step_definitions/`・`features/support/`) | 新しく作るプロジェクト。基盤のひな形の cucumber の設定がこの置き場を読む |
| 置き場を書く | 旧版や別の道具で作ったシナリオが既にあり、ファイルも step 定義も cucumber の設定も動かさずに取り込む |
| `acceptance_first: true` | 受入基準 1 件 = シナリオ 1 件の受入のシナリオが先に全部ある。シナリオの段は新しく書かず、既存のシナリオに UC のタグが付いていることと、割り当てた受入基準がそろっていることを確かめる |

欄の形と既定は `<skills>/d2-common/references/config-schema.md` の「シナリオの置き場」にある。
置き場を変えたときは、cucumber の設定 (読み込む step 定義と support) をプロジェクトの側で合わせる (基盤のひな形は既定の置き場を読む)。

- **向かない / 逸脱**: 上の表に無い方式 (別の DB・起動済みのサーバを叩く HTTP のドライバなど) が要るときは、ひな形が無い。
  ADR にその旨を書き、課題にする (種類を足す手順は d2-foundation の `references/test-infra.md` の「種類を足すとき」)。
- **派生するルール例**:
  ```yaml
  - scope: testing
    text: "UC のシナリオは features/ の Gherkin として書き、同じ Scenario をドライバ越しに実行する"
  - scope: testing
    text: "契約テストは契約から生成し、手で編集しない"
  - scope: testing
    text: "シナリオの前提のデータは step から DB に直接入れ、対象の機能を経由して作らない"
  ```

## スタックの例

| 構成 | 単体・契約 | シナリオ | `testing` |
|---|---|---|---|
| TypeScript のモノレポ (backend・frontend) | vitest | cucumber-js + supertest、ブラウザは Playwright をライブラリとして使う | 書かない (既定が `typescript` / `[http]` / `pglite`) |
| bash のコマンドライン型 | bats | cucumber-js (step は JavaScript) がコマンドを起動する | 書かない (既定が `javascript` / `[command]` / DB の契約があれば `postgres-temp`) |
| TypeScript の backend と bash の運用コマンド | vitest と bats | cucumber-js (step は TypeScript) | 既定が `typescript` / `[http, command]` / `pglite` |

## トレース

- cucumber の Before で scenario_id を組み立て、シナリオごとに実行の記録を残す。
- 記録の方式は、ティアの言語の組が決める。TypeScript はプロセスの中の tracer、bash は起動されたコマンドの外付けの計装である (本番のコードは変えない)。
- **派生するルール例**:
  ```yaml
  - scope: testing
    text: "シナリオごとの実行トレースを残す。プロセスの中の計装はテスト用 composition root で結線し、外付けの計装はドライバが渡す環境変数で有効にする"
  ```
