# mode=scenario: UC のシナリオを書く (固定指示)

UC 着手の最初に、その UC の Gherkin を `features/<業務>/<slug>.feature` に書く。これは**要求の一部** (living documentation) であり、
人が承認してから先に進む。v1 の「個別仕様の E2E 完了条件 → 転写」を、シナリオを直接書く形に置き換えたもの。

## 置き場とタグの決まり (実行設定から引く)

シナリオと step 定義の置き場は、`.distillery/config.yaml` の `testing.scenarios` で決まる
(テスト方針の ADR の `testing.scenarios` の写し。欄と既定は `<skills>/d2-common/references/config-schema.md` の「シナリオの置き場」)。
この手順書とほかの手順書に出てくる次の表記は**既定の置き場の表記**である。設定に `testing.scenarios` があれば、その欄の値に読み替える。

| 手順書の表記 (既定の置き場) | 設定の欄 | 意味 |
|---|---|---|
| `features/<業務>/<slug>.feature` | `uc` | 機能のシナリオのファイル (ひな形。`<業務>` と `<slug>` を置き換える) |
| `features/acceptance/**` | `acceptance` | 受入のシナリオの置き場 (glob の配列)。機能のシナリオのファイルも受入のシナリオを持てる |
| `features/step_definitions/<slug>.steps.<ext>` | `steps` | 機能のシナリオの step 定義のファイル (ひな形。`<ext>` は step の言語の拡張子で、実行設定の `testing.steps` が typescript なら `ts`、javascript なら `js`) |
| (同じ) | `acceptance_steps` | 受入のシナリオの step 定義のファイル (ひな形。書いていなければ `steps` と同じ) |
| `features/support/**` | `support` | World・hooks・ドライバの置き場 (glob の配列) |
| (なし) | `acceptance_first` | 受入のシナリオが先にある (下の「受入のシナリオが先にあるとき」) |

タグの決まりは、置き場が違っても同じである。

- 機能に属するシナリオ = Feature か Scenario のタグに `@uc:<slug>` を持つシナリオ。1 つのシナリオに複数の `@uc:` を付けてよい (複数の機能に属する)
- 所属と受入基準への対応は Feature と Scenario (Scenario Outline) のタグだけで決めるため、旧版の `@atdd_...` が `Examples` に付いている場合は、乗り換え前に Scenario の行に移す。
- 受入のシナリオ = `@acceptance` と `@acceptance:<受入基準の ID>` を持つシナリオ
- `acceptance_ids` の欄がある UC の受入シナリオには、その UC に割り当てた ID のタグを付ける。複数の `@uc:` を持つ受入シナリオは、この UC に割り当てた ID を 1 つ以上持っていれば、
  残りの ID は同じシナリオに付いたほかの UC に割り当てたものでよい。この UC に割り当てた ID を 1 つも持たない受入シナリオに `@uc:<slug>` を付けない (checkScenario がエラーにする)
- 機能のシナリオには、受入基準のタグが無くても `@uc:<slug>` を付ける

`checkScenario.js` と `runState.js scenario-approve` は、置き場を実行設定から引く (引数で渡さない)。
`checkScenario.js` の結果の `files` にこの UC のシナリオがあるファイル、`layout` にこの UC の step 定義のファイル (`steps`・`acceptance_steps`) と `acceptance_first` が出る。

## 受入のシナリオが先にあるとき (`acceptance_first: true`)

旧版から取り込んだプロジェクトなど、受入のシナリオの一部または全部が受入の置き場に先にあるときの手順である。
下の「書くもの」「規則」のうち、受入基準のシナリオを書く部分をこの手順に置き換える。

1. 置き場に既にある受入基準の分は既存のシナリオを使う。既存の受入のシナリオの本文 (名前・step・例) はそのまま残す
2. 受入のシナリオの置き場から、UC に割り当てた受入基準ごとに、タグ `@acceptance:<受入基準の ID>` を持つ既存のシナリオを探す
3. そのシナリオに `@uc:<slug>` が付いていなければ、タグの行に `@uc:<slug>` だけを足す (ほかの UC の `@uc:` は消さない)。`@acceptance` の印が無ければ同じ行に足す
4. 機能のシナリオのファイル (設定の `uc`) は「書くもの」のとおりに書く。既にあれば残し、Feature に `@uc:<slug>` が付いていることを確かめる。
   比較元の時点で機能のシナリオのファイルにある受入基準は引き続き数える。新しく付ける `@acceptance:` タグは、設定の `acceptance` の置き場のシナリオに付ける
5. 先に完了条件の `checkScenario.js` で対応漏れ (`missing`) と割り当て外のタグ (`unassigned_tags`) を調べる
6. 置き場に無い受入基準の分だけ、機能のシナリオの担当が設定の `acceptance` の置き場に新しいシナリオを書く。タグの行と既存のタグ規約 (旧版のタグを使う場合はその形も) を既存ファイルに合わせ、`@uc:<slug>`、`@acceptance`、`@acceptance:<受入基準の ID>` を付ける。再検査で `missing` と `unassigned_tags` が空であることを確かめ、新しいシナリオも通常のシナリオのレビューと人の承認に含める
7. 受入のシナリオの step 定義が未実装でも、この段では実装しない。結合の段 (integrate.md) が、設定の `acceptance_steps` のファイルに実装する

## 読むもの

- `docs/requirements/use-cases.yaml` の該当行 (業務 / BUC / UC / slug / spec_ids / acceptance_ids / no_acceptance_reason / actors)
- `docs/requirements/requirements.yaml` の `spec_ids` に対応する要求・仕様と、この UC に割り当てた受入基準（下の「規則」）
- `docs/requirements/rdra/` の該当行: `条件.tsv` (業務条件)、`状態.tsv` (状態遷移)、`情報.tsv` (扱う情報)、`BUC.tsv` (フロー内の前後 UC)
- `docs/rules/testing.md` (Gherkin の書き方・タグ規約)
- 既存の `features/**/*.feature` (用語と step 文言を揃えるため。同じ意味の step は同じ文にする)
- `.distillery/config.yaml` の `testing.scenarios` (シナリオの置き場。上の「置き場とタグの決まり」)

## 書くもの

- `features/<業務>/<slug>.feature` 1 ファイル (この UC のシナリオ)。先頭にコメントで basis を書く (`# basis: requirements@<sha>`。値は、d2-common の scripts/lib/basis.js を stamp requirements=docs/requirements で回した出力をそのまま使う)。
  やり直し (派遣文に網羅されていない受入基準が添えてある。0.1.35) では既存の feature を残し、その受入基準のシナリオを足す (文面が変わった受入基準は既存のシナリオを直す)
- UC をまたぐ受入基準があるときだけ、`features/acceptance/<SPEC-ID>.feature` を作るか既存に追記する
  (そのシナリオにも `@uc:<slug>` を付ける。付いていないシナリオはこの UC の充足に数えない)。それ以外のファイルは書かない

`acceptance_first: true` の受入の書き込みは、上の「受入のシナリオが先にあるとき」の 3 と 6 に従う。

```gherkin
# basis: requirements@abc123...
# language: ja
@uc:register-loan
機能: 貸出を登録する
  司書が利用者に書籍を貸し出し、返却期限を自動で設定する

  背景:
    前提 利用者 "m1" が登録されている

  @acceptance @acceptance:SPEC-002-1
  シナリオ: 在庫のある書籍を貸し出す
    前提 書籍 "b1" は在庫ありである
    もし 司書が "b1" を "m1" に貸し出す
    ならば 貸出が記録され、返却期限は 14 日後である
    かつ "b1" の状態は貸出中になる

  @acceptance @acceptance:SPEC-002-3 @browser
  シナリオ: 貸出画面から貸し出す
    ...
```

## 規則

1. **受入基準との対応**: UC の `acceptance_ids` がある場合はその ID、無い場合は `spec_ids` の全受入基準を、それぞれ少なくとも 1 つのシナリオに
   `@acceptance:<SPEC-ID>-<連番>` タグで対応させる (受入基準の文言を意訳せず、シナリオの Then に反映する)。
   `acceptance_ids: []` と `no_acceptance_reason` がある UC には、機能のシナリオだけを書く。
   受入基準のタグを付けたシナリオには印として **`@acceptance` も併記する** (Cucumber のタグ式にワイルドカードは無いので、受入ゲートは
   `@uc:<slug> and @acceptance` で選ぶ。`@acceptance:` だけで `@acceptance` が無い、またはその逆は checkScenario がエラーにする)。
   UC をまたぐ受入基準 (この UC だけでは確かめられないもの) は `features/acceptance/<SPEC-ID>.feature` に書くか、
   既にあればそのシナリオに `@uc:<slug>` を追加する (`@uc:<slug>` が無いシナリオは対応として数えない)
2. **業務条件と状態遷移を網羅する**: `条件.tsv` の該当条件ごとに、成立する場合と成立しない場合のシナリオを書く。
   `状態.tsv` の該当遷移は Then で状態を確かめる
3. **観測できる結果だけを Then に書く**: 内部実装 (テーブル名・関数名) を書かない。API の応答、コマンドの終了コードと出力、状態、発行されるイベント、画面表示
4. **ブラウザで確かめるものは `@browser`**: 画面の操作で業務が決まるシナリオだけ。API やコマンドで確かめられるものには付けない
5. **ドライバに依存しない文**: 対象を動かす口 (HTTP・コマンド・ブラウザ) が変わっても同じシナリオを実行できる文にする
   (「司書が〜を貸し出す」であって「POST /loans を送る」「`--job-map` を付けて起動する」「ボタンを押す」ではない)
6. 値は具体的に書く (境界値・失敗時に変わらない状態)。契約の型・制約を満たす値にする (正常系が入力検証で落ちる例にしない)
7. 要求に無い業務ルールを発明しない。要求が曖昧で書けない箇所は引き継ぎファイルの `upstream_issues` に戻し先 `requirements` で書き、
   シナリオ側には `# TODO(issue: <課題の id>)` を残す。
   受入基準が**他 UC の振る舞い** (登録 UC の仕様に編集・削除が混ざる など) を含み、この UC のシナリオで対応づけられないときも同じく引き継ぎファイルに戻し先 `requirements` の課題を書く
   (対応づかない受入基準、どの UC の振る舞いか、決定の案は「受入基準の割り当てを見直す」。`acceptance_ids` の欄が無い場合は「仕様を UC 単位に分ける」)。報告に「他 UC の振る舞い」と明記する。この UC で覆わない。
   プラグインや検査の仕組みを変える提案は書かない。受入基準の割り当てや仕様を直すのは要求の差分の仕事である (0.1.32 J1・実走 P9)

## 完了条件

- リポのルートで `node <skills>/d2-implement/scripts/checkScenario.js <feature> --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml --uc <slug>`
  が ok (parse できる、`@uc:` タグがある、UC の受入基準がすべてタグで対応済み、未対応があれば列挙)。`<feature>` は機能のシナリオのファイル。受入のシナリオの置き場は実行設定から引く
- 報告に「シナリオ数 / 受入基準の対応 / @browser の数 / 起票した issue」を書く。人の承認は d2-run が取る (このモードでは聞かない)
