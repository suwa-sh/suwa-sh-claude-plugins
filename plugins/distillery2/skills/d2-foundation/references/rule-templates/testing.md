# テストルール (testing)

テストは 4 段。上 3 段は要求・契約からの転写であり、実装ハーネスが創作しない。第 4 段 (単体) だけが実装者の設計物。

| 段 | 名称 | 出典 | 配置 | ゲート |
|---|---|---|---|---|
| ① | 受入 | USDM の受入基準を実現する `.feature` の `@acceptance:<SPEC>-<n>` タグ付き Scenario | `features/**/*.feature`, `features/acceptance/*.feature` | acceptance |
| ② | UC BDD | UC 着手時に書いて人が承認した `.feature` (`@uc:<slug>`) | `features/<業務>/<slug>.feature` | uc-bdd |
<!-- profile:contract-row -->
| ③ | 契約 | 契約 (OpenAPI / AsyncAPI / RDB / コマンド) から **機械生成** | `<提供するティアのフォルダ>/test/contract/` | contract |
<!-- /profile -->
<!-- profile:unit-row -->
| ④ | 単体 | 出典なし (実装者が red → green → refactor で設計) | ティアの言語ごとの置き場 (機械チェックの決定の、単体テストのファイルの決まり) | unit |
<!-- /profile -->

## 転写 → タグ対応 (①②)

- 意訳・要約・補完を禁止する。受入基準は 1 criterion = 1 Scenario に展開し、原文の文言のまま書く。
- 受入基準と Scenario の対応は **タグで表す** (別ファイルへの転写ではない)。
  各受入 Scenario に `@acceptance:<SPEC>-<n>` を、UC のシナリオに `@uc:<slug>` を付ける。
- **`@acceptance:` タグを持つ Scenario には、素の目印タグ `@acceptance` も必ず併記する。**
  Cucumber のタグ式に前方一致はないため、受入だけを選ぶフィルタ (`@acceptance and not @browser` 等) はこの素の目印で行う。
  `@acceptance:<SPEC>-<n>` は個別の受入基準への対応を表し、フィルタ選択には使わない。
- UC の spec_ids が指す受入基準が、どこかの Scenario に `@acceptance:` タグで必ず現れること (網羅チェック)。

## 契約テスト (③) は契約から生成する

<!-- profile:contract-notes -->
- 提供側 (provider) の契約テストは契約のまとめ (`contracts/generated/`) から生成され、手で書かない。
- 機能が使う契約の要素 (OpenAPI の operation、コマンド) は examples 必須。無ければ d2-contract が停止する。
<!-- /profile -->

## 命名 (④ 単体)

<!-- profile:unit-naming -->
`テスト対象_XXXの場合_YYYであること`。
<!-- /profile -->

## AAA 構造 (④ 単体)

Arrange / Act / Assert を空行かコメントで 3 区画に分ける。Act は原則 1 呼び出し。複数必要ならテストを分割する。

## 実体 I/O テスト規約

- I/O 境界 (RDB・メッセージング・外部プロセス・ファイル) はモックでなく実体で検証する。
<!-- profile:temp-db -->
- 実 DB はテストが自前で起動・破棄する使い捨てインスタンスを使う (起こし方は、テスト方針の決定の `testing.db`)。
  常設サービスに接続しない。
<!-- /profile -->
- 環境不足は fail にする (暗黙 skip 禁止)。意図的に外すときだけ明示 skip の環境変数を使い、理由を出力に残す。
- テスト用 DDL は正本ではない。migration は `datastore_owner` ティアの `migrations/` が正本。

<!-- profiles-when-mixed:by-language -->
