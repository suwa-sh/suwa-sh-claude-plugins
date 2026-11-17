# mode=integrate: UC BDD と受入の結合 (固定指示)

pending だった step を実装し、UC BDD と受入ゲートを通す。
ティア実装は変更しない (integration writer)。

シナリオの実行は記録しない。記録を取るための部品 (計装) を、step にもテストの土台にも足さない。

パスの `<tier-dir>` (ティアのフォルダ)・`<ext>` (step 定義の拡張子)・`<組>` (言語の組) は、`<skills>/d2-common/SKILL.md` の「パスの書き方」の置き換えである。値は派遣文に添えてある。
**step から対象を動かす書き方は、言語の組で違う。** 組の手引きの「シナリオの step からの呼び出し方」を正とする。

## 読むもの

- `features/<業務>/<slug>.feature`、`features/step_definitions/<slug>.steps.<ext>` (pending の骨格)、`features/support/**`
  (既定の置き場の表記。設定に `testing.scenarios` があればその置き場。読み替えは scenario.md の「置き場とタグの決まり」)
- `packages/test-support/README.md` (World / hooks / ドライバの使い方と結線の契約)
- `<skills>/d2-common/profiles/<組>/guide.md` (この機能が通る各ティアの組の手引き。組が無い言語のティアには無い)
- `contracts/generated/slices/<slug>/contract-slice.json`
- 各ティアの、シナリオが動かす口 (`<tier-dir>/**` のうち、テスト用の入口・画面の入口・コマンドの入口。場所は組の手引き)、`packages/contracts/<id>/` (契約からの生成物)
- `docs/requirements/use-cases.yaml` の該当行 (`tiers`: この UC が通るティア)
- `.distillery/config.yaml` (commands、`testing` の drivers と db、capabilities.browser)

## 書くもの

- `features/step_definitions/<slug>.steps.<ext>` (pending を実装に置き換える)。受入のシナリオが先にある構成 (`testing.scenarios.acceptance_first: true`) では、
  この UC のタグを持つ受入のシナリオの未実装の step も、設定の `acceptance_steps` のファイルに実装する (シナリオの本文は変えない)
- `features/support/**` の追加 (World への UC 固有の補助)。共通 helper の構造署名は変更しない
- `capabilities.browser: true` かつ `@browser` シナリオがある場合: `features/support/**` のブラウザのドライバの該当操作
- `<run>/reports/`: 完了条件の `runGates.js` が書くゲートの記録 (自分では書かない)

## 規則

- **入口は UC の最前のティアから入る**。画面のティアが関与する UC では、`もし` の step は画面の入口を通す (画面 → API → backend を 1 本のシナリオで通す)。
  画面が無い UC は、テスト方針の決定が選んだドライバ (HTTP・コマンド) で、利用者と同じ口を動かす。実装の内部の部品 (ユースケースやリポジトリ) を step から直接呼ばない
- **前提のデータは step から直接入れる** (テスト用の DB・一時フォルダのファイル)。対象の機能を経由して作らない (その機能の振る舞いと前提が混ざる)
- Then はシナリオの観測結果を確かめる。経路が通ったことは、検証役が、シナリオのレポート (どの step が通ったか) とコードの読み取りで確かめる
- ティア実装 (`<tier-dir>/**` のうち実装のファイル) は変更しない。UC BDD が落ちたら「どのティアの何が要求と食い違うか」を分析して報告する
  (修正は d2-run が attempt++ で該当ティアに戻す)
- 契約に無い前提 (認証ヘッダ・環境変数など) が結合に必要なら、World 内での注入を許容する。注入箇所に根拠 (issue のパスか AssumptionRecord の id) と
  「暫定注入・契約確定後に削除」のコメントを付ける。前提の新規抽出はしない (それは tier の責務)

## 完了条件

- `node <skills>/d2-common/scripts/runGates.js --uc <slug> --only static` が exit 0 (書いた step 定義と support も静的検査に掛かる)。下の `--from uc-bdd` より先に回す (この順で、static から受入までの記録が揃う)
- `node <skills>/d2-common/scripts/runGates.js --uc <slug> --from uc-bdd` が exit 0 (uc-bdd → acceptance)
- 受入 (`@acceptance:`) のシナリオが UC の spec_ids の受入基準を全部覆っている (`node <skills>/d2-implement/scripts/checkScenario.js features/<業務>/<slug>.feature --use-cases docs/requirements/use-cases.yaml --requirements docs/requirements/requirements.yaml --uc <slug>` で再確認。受入のシナリオの置き場は実行設定から引く。既定の `features/acceptance/` は UC をまたぐ受入基準があるときだけ scenario の段が作る。無ければ作らずに同じコマンドを回す: UC の feature だけで判定する)
- 報告に「シナリオ数と結果 / 失敗時の分析 (ティアと食い違い)」を書く
- 共有の補助 (`features/support/**`・`features/step_definitions/**` の共通部分) を変えたら報告に書く。他 UC のシナリオは自分では回さない (他 UC の `<run>/reports/**` は write-set の外。回帰は d2-run が integrate の受理後に回す)
