<!-- 開発ルールのひな形 (d2-foundation/references/rule-templates/) に差し込む、bash の組の断片。
     genRules.js が、対象のティアの組がこの組だけのときに、ひな形の既定の文と置き換える (印の形は genRules.js の「組ごとの出し分け」)。
     断片が無い所は、ひな形の既定の文 (言語を問わない書き方) がそのまま出る。 -->

<!-- fragment:common.checks -->
4. **formatter / linter / SAST を通過する**: コマンドは `.distillery/config.yaml` の `commands` が正。手元の速い検査は自ティアの
   `format_check` (shfmt) / `lint` (shellcheck) / `build` (`bash -n` の構文の検査)、リポ全体のゲートは `commands.quality` (qlty: lint + SAST、medium 以上で fail)。
   整形は、自分が変えたファイルにだけ `shfmt -w <ファイル>` で行う。**`qlty check --fix` は使わない**。指摘を消す目的で `[[exclude]]` にルールを書かない
   (無視は `[[ignore]]` / `[[triage]]`)。shellcheck の指摘を止めるときは、その行のすぐ上に `# shellcheck disable=<番号>` と理由を書く。

<!-- fragment:testing.unit-row -->
| ④ | 単体 | 出典なし (実装者が red → green → refactor で設計) | `<ティアのフォルダ>/test/<レイヤ>/*.bats` (bats。実装 `src/` とは別のフォルダ) | unit |

<!-- fragment:testing.unit-naming -->
`テスト対象_XXXの場合_YYYであること`。bats では `@test "貸出登録_在庫が0の場合_貸出不可エラーを返すこと" { … }` と書く。

<!-- fragment:testing.by-language -->
## bash のティアの単体テスト

- 置き場: 実装 (`src/`) とは別の `<ティアのフォルダ>/test/<レイヤ>/*.bats`。テストの間で使い回す補助は `test/` の下の `*.bash` に置く。
- 道具: bats。`@test "貸出登録_在庫が0の場合_貸出不可エラーを返すこと" { … }` と書く。

<!-- fragment:tier-backend.arch -->
- 層の数・名前と依存方向は ADR (アプリケーションの層の決定) が決め、アーキテストが強制する。このファイルの下の「依存の向き」「決定ごとのルール」とアーキテスト (文字ベースの検査 `scripts/arch-text-check.mjs`) が正 (層を固定で書かない)。

<!-- fragment:tier-cli.arch -->
- 層の数・名前と依存方向は ADR (アプリケーションの層の決定) が決め、アーキテストが強制する。このファイルの下の「依存の向き」「決定ごとのルール」とアーキテスト (文字ベースの検査 `scripts/arch-text-check.mjs`) が正 (層を固定で書かない)。
