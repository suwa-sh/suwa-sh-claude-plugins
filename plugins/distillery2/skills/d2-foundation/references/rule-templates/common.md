# 共通ルール (common)

全ティア共通のコーディング規約。実装時は `common.md` + 自ティアの `tier-<kind>.md` + `testing.md` の 3 つだけ読む。

## 必須 (Verifier が reject する違反)

1. **契約型の直接編集禁止**: 契約から作るコード (決定の記録の生成のコマンドの出力。例: `packages/contracts/` 配下) を手で書き換えない。
   契約に不足があれば、前のステップの課題 (戻し先 contract) にして契約の変更を求める。作り直しは、生成のコマンド (`.distillery/config.yaml` の `commands.generate`) で行う。
<!-- profiles:ui-parts -->
3. **仕様を実装側で曲げない**: 契約・ルールと実装が矛盾したら、実装を合わせるか、前のステップの課題として引き継ぎファイルに書く (課題のファイルを直接書かない)。
   「動くように契約と違うことをする」を禁止する。
<!-- profile:checks -->
4. **formatter / linter / SAST を通過する**: コマンドは `.distillery/config.yaml` の `commands` が正。手元の速い検査は自ティアの
   `format_check` / `lint`、リポ全体のゲートは `commands.quality` (qlty: lint + SAST、medium 以上で fail)。
   整形は、自ティアの `format_check` の道具の書き換えのモードで、自分が変えたファイルにだけ行う。**`qlty check --fix` は使わない**。指摘を消す目的で `[[exclude]]` にルールを書かない
   (無視は `[[ignore]]` / `[[triage]]`)。
<!-- /profile -->
5. **Conventional Commits**: コミットは d2-run のみが行い、scope に UC slug を刻む。

## 取り込みと配備 (どの構成でも同じ方針)

- **ブランチは GitHub flow**: 機能ごとに作業ブランチを切り、PR を作り、CI (一括チェック `node scripts/check.mjs --mode ci`) が通ってから main に取り込む。main へ直接 push しない。
  取り込みの方式は `.distillery/config.yaml` の `delivery` が正 (`pr` が既定。`local` は GitHub に置かない題材で、手元で main を早送りする)。
- **配備 (CD) はこのリポの範囲外**: 配備の定義と実行は別のリポが持つ。このリポの責任は、成果物 (ビルドの出力) と移行ファイル、移行を流すコマンドを出すところまで。本番の環境にいつ流すかを、このリポで決めない。

## 推奨 (Verifier が指摘する品質基準)

- 関数・クラスは要求の用語 (RDRA の情報・状態・条件の名前) をそのまま使う。訳語・別名を発明しない。
- エラーは「利用者が直せる言葉」で返す。
- マジックナンバー・重複ロジックは、根拠となる契約・ルールへの参照コメントを付けて定数化する。
- 複数ティアが共有する算出規則 (hash 正規化・時刻精度・識別子形式) は、契約に定義されるまで実装で確定しない。
  仮置きが避けられない場合は 1 箇所に集約し、AssumptionRecord に記録する。
