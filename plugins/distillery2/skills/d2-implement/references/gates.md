# ゲート (5 段)

コマンドの正本は `.distillery/config.yaml` (`<skills>/d2-common/references/config-schema.md`)。実行は `<skills>/d2-common/scripts/runGates.js`。
「通過しなければ次に進めない」実行可能な検査で、安い順に並ぶ。落ちたゲートで止まる。

| # | ゲート | 実行するもの | 誰が回すか |
|---|---|---|---|
| 1 | static | format_check / lint / build (ティア並列) + arch_test (依存方向)。security と生成物の鮮度は advisory | tier 実装者 (自ティア限定・check-only)、d2-run |
| 2 | unit | 各ティアの単体テスト (ティア並列) | tier 実装者、d2-run |
| 3 | contract | 契約を提供するティアの契約テスト (契約から生成。契約の例どおりに振る舞うことを確かめる) | d2-run |
| 4 | uc-bdd | `@uc:<slug>` のシナリオを、テスト方針の決定が選んだドライバ (HTTP・コマンド) で実行 (テスト用の DB の起こし方も決定が選ぶ) | integrate、d2-run |
| 5 | acceptance | `@uc:<slug> and @acceptance` のシナリオ (`@acceptance` は受入基準タグを持つシナリオに併記する印)。`@browser` は capabilities.browser のときだけブラウザドライバで | integrate、d2-run |

## 判定規則

- **exit code が正**。出力文字列の grep で pass 判定しない
- pending / skipped のシナリオは pass に数えない (cucumber は strict で実行する)
- 定義の無いコマンドは原則 skipped だが、**必須ジョブ** (各ティアの unit、契約を提供するティアの contract) が skipped ならゲートは fail
  (`required job(s) skipped`)。uc-bdd / acceptance_api も未定義のまま UC を完了にしない
- `--tiers a,b` で UC に関与するティアだけに絞れる。未知のティア名は exit 2。空の範囲指定や範囲外の `--expect-red` も exit 2
- scaffold の red baseline は `--only unit --expect-red unit` で確認する。red と認めるのは「ジョブが実行され、`{report}` のレポートに
  失敗テストが 1 以上ある」ときだけ (レポートの形は実行設定の `reports`。書いていなければ道具の出力から見分ける)。skipped・レポート無し (起動失敗や設定ミス)・失敗 0 は fail
- 部分実行 (`--from` / `--upto` / `--only`) は `reports/gates.json` の実行した段だけを置き換え、他段の結果を残す。
  未実行の段は `missing`。Verifier と main マージは `all_recorded: true` かつ全段 pass を前提にする

## check-only 規約 (ティア並列中)

- tier 実装者は自ティアに限定した check-only コマンドだけ実行する。書き換えを伴う formatter (道具の書き換えのモード。`--write` / `--fix` / `-w` など) は禁止
- tier 実装者が回すのは、自ティアの `format_check` / `lint` / `build` / `unit` と、リポ全体の `commands.arch_test` (依存方向。読むだけ) である。`commands.quality`・`commands.secrets`・生成物の鮮度は d2-run が static ゲートで回す
- 整形が必要なら実装者が自分のコードを直す。リポ全体の整形は d2-run が barrier 後に単一 writer として行う

## 失敗時

- 1〜2 の fail: 実装者が直す。同じ失敗が 3 回続いたら仕様疑義として引き継ぎファイルの `upstream_issues` に書き、状況を返す
- 3 の fail: 提供側ティアの attempt++ (契約側が間違っていると思うなら、引き継ぎファイルの `upstream_issues` に戻し先 `contract` で書く)
- 4〜5 の fail: integrate は直さず分析を返す。d2-run が該当ティアに戻す
- 環境起因 (依存欠落・ポート衝突・道具が PATH に無い) はゲート結果と区別して報告する
- 必須の契約テストが 0 件で落ちたとき (`required job(s) skipped` か、テストが 1 件も回らない) は、実装の誤りではなく、契約テストが生成されていないことが多い。見方は `<skills>/d2-common/references/troubleshooting.md` の索引から辿る (報告に、落ちたティアと出力をそのまま書く)
