# mode=scaffold: テストの足場 (固定指示)

承認済みシナリオと契約 slice から、UC BDD の step 骨格と、ティアごとの最初の失敗する単体テストを作る。
v1 の 4 段 red baseline を「上位段は静的確認、実行して落とすのは単体だけ」に変えたもの。

パスの `<tier-dir>` (ティアのフォルダ)・`<unit-tests>` (単体テストのファイルの glob)・`<ext>` (step 定義の拡張子)・`<組>` (言語の組) は、
`<skills>/d2-common/SKILL.md` の「パスの書き方」の置き換えである。値は派遣文に添えてある。
単体テストと step 定義の、言語ごとの書き方 (置き場・ファイル名・失敗のさせ方・入口のスタブの形) は、組の手引きにある。

## 読むもの

- `features/<業務>/<slug>.feature` (と関係する `features/acceptance/*.feature`)
- 既存の `features/step_definitions/**` と `features/support/**`、`packages/test-support/README.md`
- `.distillery/config.yaml` の `testing.scenarios` (シナリオと step 定義の置き場。この手順書のシナリオと step 定義のパスは既定の置き場の表記で、読み替えは scenario.md の「置き場とタグの決まり」)
- `contracts/generated/slices/<slug>/contract-slice.json`、`rdb-slice.yaml`
- `docs/rules/testing.md`、`.distillery/config.yaml` (tiers と commands)
- `<skills>/d2-common/profiles/<組>/guide.md` (この機能が通る各ティアの組の手引き。組が無い言語のティアには無い。そのティアは `docs/rules/` と、実行設定のコマンドに従う)

## 書くもの

| 対象 | 内容 |
|---|---|
| `features/step_definitions/<slug>.steps.<ext>` | シナリオの全 step に対応する定義。**本体は `return 'pending'`** (cucumber の pending)。既存の step と同文のものは再定義しない。置き場は設定の `testing.scenarios.steps` (機能のシナリオの step) と `acceptance_steps` (受入のシナリオの置き場にあるシナリオの step)。既にある step 定義 (取り込んだプロジェクトの実装済みの step) は pending に戻さない |
| `<tier-dir>/<unit-tests>` | ティアごとに、UC の中心となる振る舞い 1 つに対する**失敗する単体テスト 1 本以上**。まだ無いファイルや関数を読み込んで落ちるのではなく、実装が無いことを理由に、振る舞いの確認 (assert) が落ちる形にする |
| `<run>/reports/` | 完了条件の `runGates.js --expect-red unit` が書くゲートの記録 (自分では書かない) |
| `<tier-dir>/**` の入口のスタブ | テストが読み込む入口 (画面の入口関数、ユースケース、コマンドの部品) がまだ無ければ、**新規ファイルとして**最小のスタブを置く。スタブは中立の値 (空の結果、何もせずに返る、失敗を表す結果) を返し、テストの確認で落ちるようにする (例外や異常終了で落とさない。確認の前に落ちるので red の理由にならない)。tier 段階で実装に置き換わる前提。置き場とスタブの形は組の手引き |

## 完了条件 (静的確認 + 単体の red)

1. 静的確認: `node <skills>/d2-implement/scripts/checkScenario.js features/<業務>/<slug>.feature --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml --uc <slug>` が exit 0 (feature が parse でき、受入基準を網羅する。受入のシナリオの置き場は実行設定から引く) で、
   `npx cucumber-js -p dryrun --dry-run --tags "@uc:<slug>"` で undefined / ambiguous step が 0 (pending は可)。
   `-p dryrun` は、基盤が置いた Cucumber の設定の dryrun プロファイルである (step との結線だけを見る。対象のコードを読み込まない)
2. `node <skills>/d2-common/scripts/runGates.js --uc <slug> --only unit --expect-red unit` が exit 0
   (単体ゲートが「テストの確認で落ちること」を確かめる。各ティアの unit コマンドは `{report}` にレポートを書く設定で、
   runGates はレポートの失敗テスト数が 1 以上のときだけ red と認める。レポートが無い・skipped・失敗 0 は設定ミスとして fail になる)
3. 契約テスト (`<tier-dir>/test/contract/`) は生成物なので触らない。todo / red のままでよい

## 規則

- step 文はシナリオからそのまま取る。意訳しない
- 単体テストの命名は `テスト対象_XXXの場合_YYYであること`、構造は Arrange / Act / Assert (`docs/rules/testing.md`)
- ティアの実装コードは書かない (足場だけ)。書き込みは step 定義、各ティアの単体テストのファイル、新規の入口スタブに限定する
- 既にあるティアのファイル (単体テスト以外) は変更・削除しない (d2-run が受理時に `checkScaffoldChanges.js` で確かめる)
- 入口が無いことを、実行時に読み込み先を組み立てるなどの書き方で回避しない。スタブを置く
- 報告に「step 数 / pending 数 / ティアごとの red テスト名 / red を書いたティア / 置いた入口スタブの一覧 / dry-run と expect-red の結果」を書く。
  step 数は、この UC の feature (と `@uc:<slug>` を持つ受入の feature) の step の延べ数である。pending 数は、そのうち実行すると pending になる step の数で、他の UC の step 定義を使い回して既に実装がある step は数えない
- テストを緑にしない。この段が確かめるのは red だけである。契約やシナリオの変更で既存の実装やテストが合わなくなった分 (ビルドが通らない・既存のテストが落ちる) は、直さずに報告に書く (tier の段が直す。他のティアの書き込み範囲に手を出さない)
- 実装が既にあるとき (派遣文に「実装が既にある。この段より前で変わったファイル」が添えてある。巻き戻しや写し直しで、実装を終えた後に scenario か contract へ戻った): 既存の step 定義のファイルの定義と既存のテストは残す。足りない step だけ pending で足す。
  red は、変わったファイルが求める新しい振る舞いを実装するティアにだけ書き、完了条件 2 は `--tiers <そのティア>` を付けて回す。報告の「red を書いたティア」にそのティアを書く。
  新しい振る舞いが無い (説明文だけの変更など、どのティアにも確認で落ちるテストを書けない) なら、テストを足さず、完了条件 2 を回さずに「red を書いたティア: なし」と理由を報告する (進行役が既存のテストが緑のままであることを確かめる)
- やり直し (派遣文に網羅されていない受入基準が添えてある): 既存の step 定義のファイルの定義は残し、足りない step だけ pending で足す。red は新しい受入基準を実装するティアにだけ書き、完了条件 2 は `--tiers <そのティア>` を付けて回す。報告にそのティアを書く (他のティアの既存の単体テストは緑のまま)
