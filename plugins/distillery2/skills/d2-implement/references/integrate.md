# mode=integrate: UC BDD と受入の結合 (固定指示)

pending だった step を実装し、実行の記録 (トレース) が取れるように計装を結線し、UC BDD と受入ゲートを通す。
ティア実装は変更しない (integration writer)。

計装の目的は as-built の図 (シーケンス・データフロー) で、**UC が通る全ティア・全レイヤを 1 本のトレースで見せる**こと。
計装していない部品は図に出ない。

パスの `<tier-dir>` (ティアのフォルダ)・`<ext>` (step 定義の拡張子)・`<組>` (言語の組) は、`<skills>/d2-common/SKILL.md` の「パスの書き方」の置き換えである。値は派遣文に添えてある。
**step から対象を動かす書き方と、計装のしかたは、言語の組で違う。** 組の手引きの「シナリオの step からの呼び出し方」と「計装」を正とする。

| 計装の方式 (組の `trace.mode`) | 結線ですること |
|---|---|
| プロセスの中 (`in-process`。typescript の組) | テスト用の入口と step の側で、レイヤの境界の部品を計装の部品で包む |
| 外付け (`external`。bash の組) | 何も足さない。テストの土台のドライバが、対象のコマンドを起動するときに計装を付ける。step は、ティアが分かる形でコマンドを起動する |
| 組が無い言語 | 計装の書き手が無い (計装は言語の組が持つ)。そのティアは記録に出ないので、下の「計装の範囲」を満たせない。自分で計装を作らず、引き継ぎファイルの `upstream_issues` に戻し先 `plugin` で書く |

## 読むもの

- `features/<業務>/<slug>.feature`、`features/step_definitions/<slug>.steps.<ext>` (pending の骨格)、`features/support/**`
  (既定の置き場の表記。設定に `testing.scenarios` があればその置き場。読み替えは scenario.md の「置き場とタグの決まり」)
- `packages/test-support/README.md` (World / hooks / ドライバ / 計装の使い方と結線の契約)
- `<skills>/d2-common/profiles/<組>/guide.md` (この機能が通る各ティアの組の手引き。組が無い言語のティアには無い)
- `contracts/generated/slices/<slug>/contract-slice.json`
- 各ティアの、シナリオが動かす口 (`<tier-dir>/**` のうち、テスト用の入口・画面の入口・コマンドの入口。場所は組の手引き)、`packages/contracts/<id>/` (契約からの生成物)
- `docs/requirements/use-cases.yaml` の該当行 (`tiers`: この UC が通るティア)
- `.distillery/config.yaml` (commands、`testing` の drivers と db、capabilities.browser)

## 書くもの

- `features/step_definitions/<slug>.steps.<ext>` (pending を実装に置き換える)。受入のシナリオが先にある構成 (`testing.scenarios.acceptance_first: true`) では、
  この UC のタグを持つ受入のシナリオの未実装の step も、設定の `acceptance_steps` のファイルに実装する (シナリオの本文は変えない)
- `features/support/**` の追加 (World への UC 固有の補助、計装の結線)。共通 helper の構造署名や計装の本体は変更しない
- `capabilities.browser: true` かつ `@browser` シナリオがある場合: `features/support/**` のブラウザのドライバの該当操作
- `<run>/reports/` と `<run>/traces/`: 完了条件の `runGates.js` と UC BDD が書くゲートの記録とトレース (自分では書かない)

## 規則

- **入口は UC の最前のティアから入る**。画面のティアが関与する UC では、`もし` の step は画面の入口を通す (画面 → API → backend が 1 本のトレースに乗る)。
  画面が無い UC は、テスト方針の決定が選んだドライバ (HTTP・コマンド) で、利用者と同じ口を動かす。実装の内部の部品 (ユースケースやリポジトリ) を step から直接呼ばない
- **前提のデータは step から直接入れる** (テスト用の DB・一時フォルダのファイル)。対象の機能を経由して作らない (その機能の振る舞いと前提が混ざる)
- **機能が通る全ティアの、レイヤの境界の部品を記録に出す**。純粋な計算だけの層 (domain) は出なくてよい。出し方は上の表と組の手引き
- Then はシナリオの観測結果を確かめる。トレースの結線が正しく、`.distillery/runs/<slug>/traces/<sanitize した scenario_id>.jsonl` が
  シナリオごとに出ることを確認する (as-built がこれを読む)
- ティア実装 (`<tier-dir>/**` のうち実装のファイル) は変更しない。UC BDD が落ちたら「どのティアの何が要求と食い違うか」を分析して報告する
  (修正は d2-run が attempt++ で該当ティアに戻す)。外付けの計装が外れる書き方 (組の手引きの「計装が外れる場合」) がティアの実装にあるときも、
  実装を変えずに、どのティアのどの書き方かを報告する
- 契約に無い前提 (認証ヘッダ・環境変数など) が結合に必要なら、World 内での注入を許容する。注入箇所に根拠 (issue のパスか AssumptionRecord の id) と
  「暫定注入・契約確定後に削除」のコメントを付ける。前提の新規抽出はしない (それは tier の責務)

## 完了条件

- `node <skills>/d2-common/scripts/runGates.js --uc <slug> --only static` が exit 0 (書いた step 定義と support も静的検査に掛かる)。下の `--from uc-bdd` より先に回す (この順で、static から受入までの記録が揃う)
- `node <skills>/d2-common/scripts/runGates.js --uc <slug> --from uc-bdd` が exit 0 (uc-bdd → acceptance)
- 受入 (`@acceptance:`) のシナリオが UC の spec_ids の受入基準を全部覆っている (`node <skills>/d2-implement/scripts/checkScenario.js features/<業務>/<slug>.feature --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml --uc <slug>` で再確認。受入のシナリオの置き場は実行設定から引く。既定の `features/acceptance/` は UC をまたぐ受入基準があるときだけ scenario の段が作る。無ければ作らずに同じコマンドを回す: UC の feature だけで判定する)
- **計装の範囲**: 正常系のトレース 1 本に、`use-cases.yaml` の `tiers` の全ティアが `meta.tier` として現れ、
  各ティアで少なくとも 1 つの部品 (`call`) が現れる。確認コマンド:

  ```bash
  node <skills>/d2-asbuilt/scripts/extractAsBuilt.js --run .distillery/runs/<slug> --dry-run
  # --dry-run は何も書かない (docs/as-built を書くのは asbuilt 段だけ。ここで書くと write-set の外に出る)。
  # 標準出力に「計装なしのティア」(全トレースに現れない) も「正常系に部品 (call) が無いティア」も出なければよい (出たら結線を足す。
  # 外付けの計装で出たときは、組の手引きの「計装が外れる場合」を上から確かめる)
  ```

- 報告に「シナリオ数と結果 / トレース出力の有無と計装の範囲 (ティアとレイヤ) / 失敗時の分析 (ティアと食い違い)」を書く
- 共有の補助 (`features/support/**`・`features/step_definitions/**` の共通部分) を変えたら報告に書く。他 UC のシナリオは自分では回さない (他 UC の `<run>/traces/**` は write-set の外。回帰は d2-run が integrate の受理後に回す)
