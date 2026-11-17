# `contracts/uc-index.yaml` の形

UC (ユースケース) が契約のどの要素を使うかを 1 か所にまとめた索引。
v1 は spec の summary から slice を導いたが、その情報源は v2 に無い。かわりに LLM (mode=uc) が
この索引を保守し、`compileContracts.js` / `compileRdbSchema.js` が索引から slice を切る。

## スキーマ

```yaml
schema_version: distillery2.uc-index/v1
ucs:
  - slug: loan-register              # 小文字ケバブ (^[a-z0-9]+(-[a-z0-9]+)*$)。UC の識別子
    operations:                      # この UC が使う OpenAPI operationId
      - createLoan
      - getBook
    messages:                        # この UC が使う AsyncAPI message 名 (components.messages のキー)
      - LoanCreated
    tables:                          # この UC が使う RDB テーブル名
      - loans
      - books
    commands:                        # この UC が使うコマンドの ID (コマンドの契約の id、無ければ name)
      - validate-config.sh
```

- `operations` / `messages` / `tables` / `commands` は省略時は空配列とみなす。
- slug は一意。`operations` の各値は openapi.bundle に、`messages` は asyncapi.bundle の
  `components.messages` に、`tables` は rdb-schema.bundle に、`commands` は cli-command.bundle に実在しなければならない
  (`validateUcIndex.js` が検査する)。
- キーは契約の種類ごとに 1 つある (種類の表は [`contract-registry.md`](contract-registry.md))。
- 機能の関与ティア (`runState.js uc-tiers`) は、この索引から決まる。
  `operations` / `messages` / `tables` は、その種類の契約の provider と consumers。`commands` は、コマンドの `tier` と `consumers`。

## 索引から作る slice

| 入力 | 出力 | 中身 |
|---|---|---|
| `operations` | `generated/slices/<slug>/contract-slice.json` の `openapi` | operation の path item と、$ref で到達する component を閉包した最小 OpenAPI |
| `operations` | 同 `fixtures` | operation の `x-test-requests` が参照するテスト用データの名前 → 意味 (`x-test-fixtures` から。無ければ `{}`) |
| `messages` | 同 `asyncapi` | message を扱う operation に解決し、channel・message・payload schema を閉包した最小 AsyncAPI |
| `tables` | `generated/slices/<slug>/rdb-slice.yaml` | UC のテーブル全文 + FK 参照先を read-only な external_tables (キー列だけ) として付す |
| `commands` | `generated/slices/<slug>/contract-slice.json` の `cli-command` | UC のコマンドの全文と、入口の `commands` 以外のキー (全コマンドに共通の規約)。コマンドの契約があるプロジェクトだけキーが出る |

## examples 必須ルール

UC が使う各 OpenAPI operation には、次の example が無ければ `validateUcIndex.js` が停止する:

- ドキュメント化された各 2xx / 4xx status (content を持つもの) に response example が 1 つ以上
- `requestBody` があるなら、各 response example と **同名の request example** があること
  (その status を起こす入力を契約が持つ、という意味)

### request と response の名前対応

契約テストは status ごとに「その status を起こす入力」を送る必要がある。そのため request と response の
example を **同じ名前** で対応づける:

| 要素 | 名前 |
|---|---|
| `responses.<status>.content.<mt>.examples.<name>` | この status を返すケースの名前 |
| `requestBody.content.<mt>.examples.<name>` | 同名の入力 (この status を起こす) |

- 例: 201 の response example `success` ↔ request example `success`、409 の `conflict` ↔ request `conflict`。
- request が単数形 `example` (名前なし) のときは、2xx にだけ対応づく。
- 同名の request example が無い status の契約テストは、保留にする
  (誤って共通の入力を送って必ず落ちる契約テストを作らない)。

### 区別できない例とテスト用データ

`validateUcIndex.js` は次も止める:

- 期待する結果が違う 2 つの例 (status が違うか、status が同じで応答の例の中身が違う) が同じ要求 (URL・ヘッダ・テスト用データ・本文) を送る。本文の無い GET の 200 / 401 / 404 や、
  本文が同じ 200 と 404、同じ要求で中身の違う 409 が 2 つ (状態が違う・版が違う) がこれにあたる。operation の `x-test-requests` で例ごとに URL の値 (`path` と `query`)・ヘッダ・`fixture` を変えて区別する
  (書き方は [`contract-tests.md`](../../d2-common/references/contract-tests.md) の「HTTP の operation のテスト用の例」)
- `x-test-requests` が参照する `fixture` が `x-test-fixtures` (文書直下か operation) に宣言されていない
- `x-test-requests` のキーがどの応答の例にも当たらない (応答の例の名前か、ボディ無しの応答の status。書き間違いで条件が黙って使われなくなるのを止める)

### コマンドの例

UC が使う各コマンドには、次が無ければ `validateUcIndex.js` が停止する:

- `x-test-command` (契約テストが起動するコマンド)
- `x-test-examples` の例が 1 つ以上
- `exit_codes` に宣言した整数の終了コードごとに、その終了コードを期待する例が 1 つ以上
  (`exit_codes` の側に `x-test-required: false` を書いた終了コードを除く。契約テストで起こせない内部の失敗に書く)

次も止める:

- 例の終了コードが `exit_codes` に無い (`exit_codes` に説明の文字列の `code` があるコマンドは、どの整数でも通す)
- 例に知らない項目がある、型が違う (書き間違いで条件が黙って使われなくなるのを止める)
- 2 つの例が同じ入力 (引数・環境変数・標準入力・事前に置くファイル) で、期待する結果が違う

書き方は [`contract-tests.md`](../../d2-common/references/contract-tests.md) の「コマンドのテスト用の例」。

example を書けないシナリオに行き当たったら、契約を推測で埋めず、引き継ぎファイルの `upstream_issues` に
戻し先付きで書いて止まる (mode=uc の停止条件)。AsyncAPI の message example は、検査では必須にしていない。
ただし、無いと契約テストが照合するものが無いので、機能が使う message には書く。
