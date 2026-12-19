# ゲート (5 段)

コマンドの正本は `.distillery/config.yaml` (`<skills>/d2-common/references/config-schema.md`)。実行は `<skills>/d2-common/scripts/runGates.js`。
「通過しなければ次に進めない」実行可能な検査で、安い順に並ぶ。落ちたゲートで止まる。

| # | ゲート | 実行するもの | 誰が回すか |
|---|---|---|---|
| 1 | static | 生成のコマンド (差分が出たら落とす) → 整形・lint・秘密情報 (リポ全体の qlty)、ティアごとの format_check / lint / build (設定にあるものだけ)、arch_test (依存方向。設定にあれば)。ティアごとの security と生成物の鮮度は advisory | tier 実装者 (自ティア限定・check-only)、d2-run |
| 2 | unit | 各ティアの単体テスト (ティア並列) | tier 実装者、d2-run |
| 3 | contract | 空の DB を用意する → 移行を流す → 契約を提供するティアの契約テスト (担当が書く。契約の例どおりに振る舞うことを確かめる)。機能が使う契約の要素ごとに、通った契約テストがあること (保留・飛ばしたテストは数えない) | d2-run。DB の移行ファイルを持つティアの実装者は、記録を残さない試し回し (`--only contract --trial`) で回す |
| 4 | uc-bdd | `@uc:<slug>` のシナリオを、テスト方針の決定が選んだ道具で実行 (テスト用の DB は、実行設定の `test_db` のコマンドで用意する)。タグに当たるシナリオが 0 本なら落ちる | integrate、d2-run |
| 5 | acceptance | `@uc:<slug> and @acceptance` のシナリオ (`@acceptance` は受入基準タグを持つシナリオに併記する印)。`@browser` は capabilities.browser のときだけブラウザドライバで | integrate、d2-run |

## 判定規則

- **exit code が正**。出力文字列の grep で pass 判定しない
- 機能のシナリオと受入は、`{report}` のレポートで通ったシナリオが 1 本以上あることを確かめる。pending / skipped のシナリオは pass に数えない (cucumber は strict で実行する)
- 定義の無いコマンドは原則 skipped だが、**必須ジョブ** (各ティアの unit、契約を提供するティアの contract) が skipped ならゲートは fail
  (`required job(s) skipped`)。uc-bdd / acceptance_api も未定義のまま UC を完了にしない
- `--tiers a,b` で UC に関与するティアだけに絞れる。未知のティア名は exit 2。空の範囲指定や範囲外の `--expect-red` も exit 2
- scaffold の red baseline は `--only unit --expect-red unit` で確認する。red と認めるのは「ジョブが実行され、`{report}` のレポートに
  失敗テストが 1 以上ある」ときだけ (レポートの形は実行設定の `reports`。書いていなければ道具の出力から見分ける)。skipped・レポート無し (起動失敗や設定ミス)・失敗 0 は fail
- 部分実行 (`--from` / `--upto` / `--only`) は、同じ機能の `reports/gates.json` から今回の対象外の段を引き継ぐ。
  引き継げる記録がない未実行の段は `missing`。Verifier と main マージは `runGates.js --uc <slug> --check-record` で全段の結果を確かめる。
  `acceptance_ids: []` と理由 `no_acceptance_reason` がある機能だけ、受入を実行せず `not_applicable` (対象なし) と理由を記録する。機能のシナリオ (uc-bdd) は必要

## check-only 規約 (ティア並列中)

- 検査とゲートは、ファイルを書き換えない。tier 実装者は、自ティアに限定した check-only のコマンドだけを実行する。検査のコマンドの書き換えのモード (`--write` / `--fix` / `-w` など) は使わない
- tier 実装者が回すのは、自ティアの `format_check` / `lint` / `build` / `unit` / `contract` (設定にあるものだけ) と、リポ全体の `commands.arch_test` (依存方向。読むだけ) である。`commands.format`・`commands.quality`・`commands.secrets`・生成物の鮮度は d2-run が static ゲートで回す
- 整形が必要なら、実装者が、自分が書いた・変えたファイルを名指しして、開発ルールの整形のコマンドで整える。ファイルを名指ししない整形 (リポ全体・フォルダ全体) はしない (並列ティアの write-set を侵す)
- テスト用の DB の要るテストは、DB の移行ファイルを持つティアの実装者だけが、`runGates.js --uc <slug> --tiers <tier> --only contract --trial` で回す (記録を残さない試し回し。レポートは `.distillery/logs/gate-trial-<slug>-<tier>/`)。環境変数をコマンドの前に置く書き方は使わない

## 失敗時

- 1〜2 の fail: 実装者が直す (static が実装者の書き込み範囲の外のファイルで落ちたときの戻り先は、d2-run の stage-uc.md「static の落ちの戻り先」)。同じ失敗が 3 回続いたら仕様疑義として引き継ぎファイルの `upstream_issues` に書き、状況を返す
- 3 の fail: 提供側ティアの attempt++ (契約側が間違っていると思うなら、引き継ぎファイルの `upstream_issues` に戻し先 `contract` で書く)
- 4〜5 の fail: integrate は直さず分析を返す。d2-run が該当ティアに戻す
- 環境起因 (依存欠落・ポート衝突・道具が PATH に無い) はゲート結果と区別して報告する
- 必須の契約テストが 0 件で落ちたとき (`required job(s) skipped` か、テストが 1 件も回らない) は、実装の誤りではなく、契約テストが書かれていないか、コマンドの glob に当たっていないことが多い。見方は `<skills>/d2-common/references/troubleshooting.md` の索引から辿る (報告に、落ちたティアと出力をそのまま書く)
