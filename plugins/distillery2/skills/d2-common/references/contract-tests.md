# 契約テストの決まりと、テスト用の例の書き方

契約テストは、提供するティアが契約の例どおりに振る舞うことを確かめるテストである。
**契約テストは担当が書く。** distillery2 は生成しない。distillery2 が作るのは、契約のまとめ (`contracts/generated/*.bundle.yaml`)、機能ごとの切り出し (`contracts/generated/slices/<slug>/`)、機能との対応表の検査までである。

この文書は 2 つのことを決める。契約の担当 (d2-contract) が契約に書く「テスト用の例」の形と、契約テストを書く担当がその例をどう読むかである。
道具・置き場・何を照合するかは、対象リポのテスト方針の決定が決める。

## 正本を検査する時期

通常のコンパイルと機能の対応表の検査は、正本を作る段で回す。カタログと正本の `uc-index.yaml` がそろったら、`compileContracts.js` → `compileRdbSchema.js` → `validateUcIndex.js` の順に回す。DB のコンパイルは、カタログに RDB 契約の宣言があるときに DB の入口を読む。宣言が無いときの `--check` は、古い DB の生成物が残っていないことを確かめる。

## 誰が、いつ書くか

| 契約テスト | 書く人 | 時点 |
|---|---|---|
| 基盤の時点で契約にある要素の分 | 基盤の担当 (d2-foundation) | ③ 基盤。表は通す。コマンド・operation・メッセージは、中身を全部書いて保留にする |
| 機能が足した・変えた要素の分 | 機能の担当 (d2-implement mode=scaffold) | ④ scaffold。中身を全部書いて保留にする。契約が変わった既存の要素のテストは、契約に合わせて直す |
| 保留を外して通す | 機能の担当 (d2-implement mode=tier。提供するティア) | ④ tier。機能が使う要素の保留を外し、実装して通す |

契約の担当は、契約テストを書かない・直さない。契約を変えたら、何が変わったかを報告に書く (機能の担当が、契約テストを直す)。

## どの契約テストにも共通の決まり

| 決まり | 内容 |
|---|---|
| 要素ごと | 契約の要素 (operation・メッセージ・表・コマンド) ごとに、テストのまとまりを 1 つ持つ |
| 名前に要素の ID | テストの名前に、要素の ID (operationId、メッセージの名前、表の名前、コマンドの ID) を入れる。ID の前後は、英数字・`_`・`-` 以外で区切る |
| ゲートの照合 | 契約のゲートは、要素ごとに、ID を名前に持つ契約テストがあるかをレポートで照合する。機能の受理は「通ったテストが 1 件以上」(保留・飛ばしたテストは数えない)。基盤の受理は「保留でもテストが 1 件以上」 |
| 契約を読む | 期待する値は、実行のたびに契約のまとめか切り出しを読んで作る。契約の値をテストに書き写さない |
| 保留 | 実装がまだ無い要素は、中身を全部書いて保留にする。保留は、要素のまとまり (外側) に付ける。「実行せずに飛ばす」印は使わない |
| 例が無い要素 | 例の無い要素のテストは、保留の 1 件にする (実装ではなく、契約に例を足すべき合図) |
| 知らない書き方 | 契約の例に、知らない項目や照合の種類があれば、黙って通さずに落とす |
| レポート | 決定の記録が決めた形のレポートを、実行設定のコマンドの `{report}` に書く |

## HTTP の operation のテスト用の例 (OpenAPI)

契約の担当は、operation ごとに、要求の例と応答の例を書く。契約テストは、応答の例ごとに 1 つの要求を送り、status と応答を照合する。

| 決まり | 内容 |
|---|---|
| 要求と応答の対 | status ごとに、その status を起こす**同名の request example** を送る (201 の response example `success` には request example `success`)。同名の request example が無い status は、保留にする |
| 照合 | status が例のとおりであること。応答の本文が response schema に合うこと。4xx / 5xx の例の本文に `code` (文字列) があれば、応答の `code` も例の値と照合する |
| schema の検証 | OpenAPI 3.1 のスキーマは JSON Schema 2020-12 である。`nullable` は使わず `type: [string, 'null']` で表す。`$ref` は、まとめの `components` を同梱して解決する |

本文だけで応答が決まらないときは、次の拡張で入力を表す。

- **要求ヘッダ**: 認証や冪等キーのように本文で決まらない入力は、契約側でテスト用の値を宣言する。
  文書直下または operation の `x-test-headers` (既定。例: `Authorization: Bearer test-librarian`、`Idempotency-Key: '{uuid}'`) と、
  request example の `x-headers` (その example だけの上書き。値 `null` はそのヘッダを送らない) を重ねて送る。ヘッダ名の大文字小文字は区別しない (`authorization: null` で `Authorization` を取り消せる)。
  `'{uuid}'` は毎回新しい UUID。401 は `x-headers: { Authorization: null }`、403 は別ロールのトークンを持つ request example で表す。
  テスト用のトークンの値を受け付けるのは、テストが起こす入口だけにする (本番の入口は受け付けない)。テスト用のヘッダの補完を、実装の側に書かない。
- **例ごとの要求**: operation の `x-test-requests` に、response example 名ごとの要求を書く。requestBody の有無に関係なく使える。

  ```yaml
  x-test-fixtures:                 # operation に書く。テスト用データの名前 → 意味
    returned-expense: 申請者本人の差し戻しの申請 (版番号 2) がある
  x-test-requests:
    not_found:
      path: { expenseId: no-such-expense }   # 指定の無い引数は test-<引数名>。値は URL エンコードする
    out_of_range:
      query: { from: '2026-11-10T10:00:00+09:00', tag: [a, b] }   # ?from=2026-11-10T10%3A00%3A00%2B09%3A00&tag=a&tag=b
    unauthorized:
      headers: { Authorization: null }       # x-headers の後に重ねる (null で送らない)
    success:
      fixture: returned-expense              # このテスト用データを用意した状態で始める
  ```

  - `query` は、引数名 → 値で書く。値は文字列・数値・真偽値か、その配列にする。
    引数名と値は URL エンコードして、URL の後ろに付ける。配列は同じ引数名を値の数だけ並べる。
    付ける順は引数名の順である (書いた順ではない)。送らない引数は書かない (`null` は書けない)。
  - `query` の引数名は、契約の query の引数 (operation か path item の `parameters` の `in: query`) の名前にする。
    契約に無い名前は `validateUcIndex.js` が止める (誤記した名前だけが違う 2 つの例を、区別できると判定しないため)。
    schema が object の引数と、`style: deepObject` の引数は、`<名前>[<項目>]` の形で書く (例 `filter[name]: a`)。
    その schema が `properties` を持ち `additionalProperties` を許していなければ、`<項目>` も `properties` の名前と照合する。
  - ヘッダは 文書直下 → operation の `x-test-headers` → request example の `x-headers` → `x-test-requests` の順に重ねる。
  - 本文の無い応答 (例名が無い) は status の文字列 (`'503'` 等) をキーにする。
  - `fixture` を参照するなら `x-test-fixtures` に宣言する。UC の slice の `fixtures` に、その UC が参照する名前と意味が入る。
- **テスト用データの宣言の置き場**: テスト用データは、それを使う operation の `x-test-fixtures` に宣言する。
  2 つ以上の operation が同じテスト用データを使うときだけ、文書直下の `x-test-fixtures` に宣言する。
  文書直下の `x-test-fixtures` と `x-test-headers` は、全 UC の slice の `openapi` にそのまま入る (その UC が使っていなくても入る)。
  slice の `fixtures` に入るのは、その UC が参照する名前だけである。
  そのため、文書直下を変えると全 UC の slice が変わる。`classifyContractChanges.js` は、これを他 UC の変更 (`other_uc`) として人レビューに載せる。
- **テスト用データの用意**: 契約テストは、例の `fixture` の名前を、提供するティアのテスト用の入口に渡す。提供するティアは、その名前のデータを用意できるようにする (意味は `x-test-fixtures` の説明文のとおり)。渡し方は、テスト方針の決定と、基盤が置いた部品に従う。
- **現在時刻で決まる例**: 現在時刻で応答が決まる例 (開始時刻ちょうどの境界など) は、テスト用データで時計を固定する。
  `x-test-fixtures` の説明に、固定する現在時刻を書く (例 `現在は 2026-11-10T10:00:00+09:00。会議室 A に 10:00 開始の予約がある`)。
  提供するティアは、説明に現在時刻のあるテスト用データのときに、その時刻の固定の時計を使う。
  説明に現在時刻の無いテスト用データは、実行時の時計で動く。そのデータの日時は、実行する日で結果が変わらない値にする (遠い過去か遠い未来)。
- **5xx**: response example を持つ 5xx は、`x-test-requests` の `fixture` があるときだけテストにする。無ければ保留にする (失敗を起こすテスト用データを、契約に指定すべき合図)。
  本文の無い 5xx は `fixture` が無ければ扱わない。
- **区別できない例**: 1 つの operation で、期待する結果が違う 2 つの例 (status が違うか、status が同じで応答の例の中身が違う) が同じ要求 (URL・ヘッダ・fixture・本文) を送ると
  `validateUcIndex.js` が両方の例を名指しして止める (同じ要求に違う結果は返せないので、片方のテストが必ず落ちるか、違いを確かめられない)。
  URL は、経路の値と `query` を合わせたものである。
  `x-test-requests` のキーがどの応答の例にも当たらないときと、値に知らない項目 (`path` / `query` / `headers` / `fixture` / `expect` 以外) や型の誤りがあるときも止める。
- **同じ status の返し分け**: 同じ status で中身の違う例が 2 つ以上あるときは、違いを確かめる手段が要る。
  手段は 2 つある。エラー応答 (4xx / 5xx) の `code` の違いと、`x-test-requests.<例>.expect` (確かめる応答の項目名。例 `expect: [title]`) である。
  - 検査は例の組ごとに見る。中身の違う相手のうち、`code` で見分けられない相手が 1 つでもある例に、`expect` を書く。
  - `code` で見分けられない組は、`code` が同じ組、どちらかに `code` (文字列) が無い組、2xx の組である。
  - 例: 409 の例が 3 つあり、2 つが同じ `code` で題だけが違い、1 つが別の `code` を持つ。`expect` を書くのは、同じ `code` の 2 つである。
  - 契約テストは、`expect` の項目を、応答の例の値と照合する。書かなければ `validateUcIndex.js` が止める。

  検査が使う計算 (どの例にどの要求を送るか) は `contractGraph.js` の `contractTestCases` にある。

## メッセージのテスト用の例 (AsyncAPI)

契約テストは、message の example を、payload schema で検証する。メッセージの名前を、テストの名前に入れる。

## コマンドのテスト用の例 (cli-command)

契約の担当は、コマンドごとに、起動するコマンド (`x-test-command`) と例 (`x-test-examples`) を書く。
契約テストは、例ごとにコマンドを子プロセスで起動し、終了コード、標準出力、標準エラーを照合する。コマンドを書いた言語を問わない。

```yaml
commands:
  - name: validate-config.sh
    tier: facade
    exit_codes:
      - code: 0
      - code: 2
    x-test-command: ["bash", "{root}/facade/bin/validate-config.sh"]
    x-test-examples:
      valid:
        args: ["--job-map", "{workdir}/job-map.csv"]
        env: { RELAY_GATE_CONFIG_DIR: "{workdir}", NO_COLOR: null }
        files:
          job-map.csv: "JOB001,/opt/jobs/job001.sh\n"
          bin/runner.sh: { content: "#!/usr/bin/env bash\nexit 0\n", mode: "755" }
        expect:
          exit_code: 0
          stdout: "valid\n"
          stderr: ""
      unknown_option:
        args: ["--foo"]
        expect:
          exit_code: 2
          stderr:
            contains_lines: ["error: unknown option option=--foo"]
      from_stdin:
        stdin: "JOB001\n"
        expect:
          exit_code: 0
          stdout:
            matches: "^checked [0-9]+ lines$"
```

- **起動するコマンド**: `x-test-command` に、文字列か、文字列の配列で書く。配列の先頭が実行するもので、残りは例の `args` の前に付く引数である。
  先頭が `/` を含めば、リポのルートからのパスとして解決する (`facade/bin/x.sh` と `{root}/facade/bin/x.sh` は同じ)。含まなければ `PATH` から探す。
- **置き換え**: `{root}` はリポのルート、`{workdir}` は例ごとの一時フォルダに置き換える。
  置き換える場所は、`x-test-command`、`args`、`env` の値、`stdin`、`files` の中身、期待する標準出力と標準エラーである。
- **作業フォルダ**: コマンドは、例ごとに新しく作る一時フォルダ (`{workdir}`) を作業フォルダにして起動する。例の後に、一時フォルダを消す。
- **入力**:

  | 項目 | 書き方 |
  |---|---|
  | `args` | 引数の配列 (文字列・数値・真偽値) |
  | `env` | 変数名 → 値。テストを回すプロセスの環境変数に重ねる。値 `null` はその変数を消す |
  | `stdin` | 標準入力に渡す文字列。書かなければ空の入力を渡す |
  | `files` | 一時フォルダからの相対パス → 中身の文字列。実行できるファイルは `{ content, mode: "755" }` で書く |
  | `timeout_seconds` | 打ち切る秒数。書かなければ 60 秒 |

- **期待する結果**: `expect.exit_code` (0〜255 の整数) を必ず書く。`expect.stdout` と `expect.stderr` は、確かめるものだけを書く。

  | 書き方 | 照合 |
  |---|---|
  | 文字列、または `equals: <文字列>` | 出力の全体と完全に一致する |
  | `contains_lines: [<行>, ...]` | 出力を改行で分けた行の中に、それぞれの行と完全に同じ行がある |
  | `matches: <正規表現>` | 正規表現 (複数行のフラグ付き) に、出力のどこかが合う |

- **例の必須と検査**: 機能が使うコマンドの決まりは [uc-index.md](../../d2-contract/references/uc-index.md) の「コマンドの例」にある。
- **提供するティア**: コマンドを提供するティアは、どれも実行設定の `provides` にコマンドの契約の id が入る (`genConfig.js` が、コマンドごとの `tier` から決める)。契約テストのコマンドは、機械チェックの決定に書く。

## 表の契約テスト (rdb-schema)

| 決まり | 内容 |
|---|---|
| 照合する相手 | 渡された接続先 (実行設定の `test_db.env` の環境変数) の DB。契約のゲートが、空の DB を用意する → 移行を流す → 契約テスト、の順で回す |
| DB を用意しない | 契約テストは、DB を起こさない・作り直さない・移行を流さない。接続先が無ければ、飛ばさずに落とす |
| 照合する項目 | テスト方針の決定が決める。目安は、列の名前・型・NULL 可否・主キー・列挙値・既定値・契約に書いた制約 (一意制約・外部キー)。DB に契約に無い列があれば落とす |
| 型の対応 | 契約の型から DB の型への対応は、データストアの決定が決める。テストの中に持ってよい写しは、この対応だけである |
| 一意制約 | 制約そのものの存在を、一意制約ごとにカタログで確かめる (種類・列の並び・名前)。2 件目の行が弾かれることだけを見ると、列が重なる制約 (UNIQUE(a) と UNIQUE(a, b)) の片方の欠けを見つけられない |
| 条件付きの一意索引 | 契約の `indexes` の `unique: true` と `where` (書き方は [contract-registry.md](../../d2-contract/references/contract-registry.md) の「表の書き方」)。制約ではなく索引なので、索引のカタログで確かめる (名前・列の並び・一意・条件)。条件に当たる 2 件目の行が弾かれることも確かめる |
| 移行ファイル | 契約から作り直さない。担当が、移行ファイルを足す (足すだけで、main に入ったものは書き換えない) |
- 列の `default` は、DB が返す既定値の式と照合する。CHECK は、制約の名前と `expression` を照合する。決定の記録が選んだ DB のメタデータ取得方法を使い、外側の括弧や暗黙の型変換など、DB が付ける表記の差のうち意味が同じものだけをそろえる。
- 列を省略して登録すると契約の既定値が入ること、CHECK を満たす値は登録でき、違反する値は弾かれることも確かめる。入口の `metadata` は記録用で、これらの照合項目から外す。

## スクリプトの挙動

### classifyContractChanges.js

変わった DB 契約の正本・契約のまとめ・切り出し・契約テスト・移行ファイルを `git status` から拾い、次の 3 つに分ける。
契約テストと移行ファイルの置き場は、実行設定から引く (契約テストは `tiers[].contract_tests`、移行ファイルは `test_db.migrations`)。実行設定に無い種類は、そのファイルが無いものとして扱う。
契約テストがどの operation・コマンドのものかは、ファイル名に入っている要素の ID で決める。

| 分類 | 中身 |
|---|---|
| own | この UC の operation とコマンドの契約テスト、この UC の切り出し。同じ operation・コマンドを使う他 UC を併記する |
| other_uc | 他 UC の operation とコマンドの契約テスト、他 UC の切り出し |
| shared | UC で分けられないもの (ファイル名に operation・コマンドの ID が無い契約テスト、移行ファイル、まとめ、DB 契約の正本) |

d2-run が contract 段の受理時に使い、他の UC にも効く変更を人レビューに載せる。

### 生成器は持たない

契約テスト・契約から作るコード・移行ファイルの生成器は、0.5.0 で外した。担当が決定の記録に従って書く。
