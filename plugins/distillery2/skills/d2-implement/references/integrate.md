# mode=integrate: UC BDD と受入の結合 (固定指示)

pending だった step を実装し、テスト用の composition root に計装 (tracer) を結線し、UC BDD と受入ゲートを通す。
ティア実装は変更しない (integration writer)。

計装の目的は as-built の図 (シーケンス・データフロー) で、**UC が通る全ティア・全レイヤを 1 本のトレースで見せる**こと。
計装していない部品は図に出ない。

## 読むもの

- `features/<業務>/<slug>.feature`、`features/step_definitions/<slug>.steps.ts` (pending の骨格)、`features/support/**`
  (既定の置き場の表記。設定に `testing.scenarios` があればその置き場。読み替えは scenario.md の「置き場とタグの決まり」)
- `packages/test-support/README.md` (World / hooks / drivers / tracer の使い方と結線契約)
- `contracts/generated/slices/<slug>/contract-slice.json`
- 各ティアの `src/test-app.ts` (提供側の入口)、frontend ティアの画面の入口関数、`packages/contracts/<id>/` (消費側のクライアント・stub)
- `docs/requirements/use-cases.yaml` の該当行 (`tiers`: この UC が通るティア)
- `.distillery/config.yaml` (commands、capabilities.browser)

## 書くもの

- `features/step_definitions/<slug>.steps.ts` (pending を実装に置き換える)。受入のシナリオが先にある構成 (`testing.scenarios.acceptance_first: true`) では、
  この UC のタグを持つ受入のシナリオの未実装の step も、設定の `acceptance_steps` のファイルに実装する (シナリオの本文は変えない)
- `features/support/**` の追加 (World への UC 固有の補助、composition root の結線)。共通 helper の構造署名や tracer 本体は変更しない
- `capabilities.browser: true` かつ `@browser` シナリオがある場合: `features/support/drivers/browser.ts` の該当操作
- `<run>/reports/` と `<run>/traces/`: 完了条件の `runGates.js` と UC BDD が書くゲートの記録とトレース (自分では書かない)

## 規則

- **入口は UC の最前のティアから入る**。frontend が関与する UC では、`もし` の step は画面の入口関数
  (例: `submitLoanCheckout`) を呼び、その API 呼び出しに `this.api.asFetch({ tier, layer: 'api-client' })` を渡す
  (生成クライアントの `options.fetch`。ブラウザ無しで「画面 → API クライアント → backend」がトレースに乗る)。
  frontend が無い UC だけ `this.driver.request()` で API を直接叩く。実装の内部関数 (usecase やリポジトリ) を step から直接呼ばない
- **レイヤの境界オブジェクトを全部 `traced()` で包む**: 画面の入口 (`tracedFn`、layer `screen`)、backend の usecase / repository / gateway、
  DB クライアント (`tracePg`)、publisher (`tracePublisher`)。それぞれ `{ tier, layer }` を付ける (README の結線契約)。
  純粋関数だけの層 (domain) は包まなくてよい
- Then はシナリオの観測結果を確かめる。トレースの結線が正しく、`.distillery/runs/<slug>/traces/<sanitize した scenario_id>.jsonl` が
  シナリオごとに出ることを確認する (as-built がこれを読む)
- ティア実装 (`apps/*/src`) は変更しない。UC BDD が落ちたら「どのティアの何が要求と食い違うか」を分析して報告する
  (修正は d2-run が attempt++ で該当ティアに戻す)
- 契約に無い前提 (認証ヘッダ等) が結合に必要なら、World 内での注入を許容する。注入箇所に根拠 (issue のパスか AssumptionRecord の id) と
  「暫定注入・契約確定後に削除」のコメントを付ける。前提の新規抽出はしない (それは tier の責務)

## 完了条件

- `node <skills>/d2-common/scripts/runGates.js --uc <slug> --only static` が exit 0 (書いた step 定義と support も静的検査に掛かる。0.1.35 R13)。下の `--from uc-bdd` より先に回す (この順で、static から受入までの記録が揃う)
- `node <skills>/d2-common/scripts/runGates.js --uc <slug> --from uc-bdd` が exit 0 (uc-bdd → acceptance)
- 受入 (`@acceptance:`) のシナリオが UC の spec_ids の受入基準を全部覆っている (`node <skills>/d2-implement/scripts/checkScenario.js features/<業務>/<slug>.feature --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml --uc <slug>` で再確認。受入のシナリオの置き場は実行設定から引く。既定の `features/acceptance/` は UC をまたぐ受入基準があるときだけ scenario の段が作る。無ければ作らずに同じコマンドを回す: UC の feature だけで判定する)
- **計装の範囲**: 正常系のトレース 1 本に、`use-cases.yaml` の `tiers` の全ティアが `meta.tier` として現れ、
  各ティアで少なくとも 1 つの部品 (`call`) が現れる。確認コマンド:

  ```bash
  node <skills>/d2-asbuilt/scripts/extractAsBuilt.js --run .distillery/runs/<slug> --dry-run
  # --dry-run は何も書かない (docs/as-built を書くのは asbuilt 段だけ。ここで書くと write-set の外に出る)。
  # 標準出力に「計装なしのティア」(全トレースに現れない) も「正常系に部品 (call) が無いティア」も出なければよい (出たら結線を足す)
  ```

- 報告に「シナリオ数と結果 / トレース出力の有無と計装の範囲 (ティアとレイヤ) / 失敗時の分析 (ティアと食い違い)」を書く
- 共有の補助 (`features/support/**`・`features/step_definitions/**` の共通部分) を変えたら報告に書く。他 UC のシナリオは自分では回さない (他 UC の `<run>/traces/**` は write-set の外。回帰は d2-run が integrate の受理後に回す。0.1.32 O15)
