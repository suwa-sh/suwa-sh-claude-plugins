# 整形と lint の対象から外すファイル (distillery2 の生成物)

distillery2 のスクリプトが作るファイルは、対象リポが選んだ整形器と lint の検査器に通る形では出ない。
基盤の担当も機能の担当も、これらのファイルを書き換えられない (受理の検査が、変更を誤りにする)。
そのため、**下の一覧のパスを、整形と lint の対象から外す**。これは決まりである (決定の記録で選ばない)。

| 誰が | すること |
|---|---|
| 決定の担当 | 機械チェックの決定の `rules[]` に、「下の一覧のパスを、整形器と lint の検査器の対象から外す」を 1 行書く。一覧は書き写さず、この文書の名前で指す |
| 基盤の担当 | 検査器の設定 (qlty なら `.qlty/qlty.toml`) に、下の一覧のパスを外す行を書く |

## 外すパス

| パス | 中身 |
|---|---|
| `.distillery/**` | 実行設定、実行の記録、引き継ぎファイル、レビューの結果 |
| `scripts/check.mjs` | 一括チェック |
| `.dependency-cruiser.cjs` | 依存の向きの検査の設定 |
| `.githooks/**` | commit のときの hook |
| `contracts/contracts.json` | 契約のカタログ |
| `contracts/generated/**` | 契約のまとめと、機能ごとの切り出し |
| `docs/README.md`、`docs/feedback/README.md` | 入口の文書と、課題の一覧 |
| `docs/rules/**` | 開発ルール |
| `docs/adr/index.md`、`docs/adr/architecture.md` | 決定の索引と構成図 |
| `docs/nfr/nfr-grade.md` | 非機能グレード表 (表示用) |
| `docs/requirements/requirements.md`、`docs/requirements/rdra/**` | 要求の表示用の文書と、RDRA のモデル |
| `docs/as-built/**` | 実装の記録 |
| `packages/ui/**` | 画面部品の取り込み先 (`importUi.js` が `docs/design/storybook-app/` から写す。画面部品を持つリポだけに在る)。直すのは取り込み元で、取り込み先は取り込み直しで上書きされる。機能の担当が足した部品 (取り込みの一覧に無いファイル) も同じ置き場にあり、同じく対象から外れる |

## 外し方の決まり

| 決まり | 内容 |
|---|---|
| 外すのは整形と lint だけ | 秘密情報の検出からは外さない。生成物に秘密の値が混ざることは、検査で止める |
| フォルダを丸ごと外さない | `contracts/**` と `docs/**` を丸ごと外さない。契約の正本 (`contracts/openapi/**` など) と、人や担当が書く文書 (`docs/adr/NNNN-*.md` など) は、検査の対象に残す |
| 検査器ごとに外す | qlty では、`[[exclude]]` に `plugins` (整形器と lint の検査器の名前) と `file_patterns` (上のパス) を書く。`exclude_patterns` (全部の検査器から外す) には書かない |
| 一覧に無いファイルが落ちたとき | distillery2 が作ったファイルなら、プラグインへの課題 (戻し先 `plugin`) にして、設定で外して続ける (回避の仕方を `workaround` に書く)。担当が書いたファイルなら、書いた担当が直す |
