# 派遣の成果の受け取り

[派遣表](../../d2-run/references/subagent-template.md) の 6 種類すべてに適用する。
進行役は派遣前に書き込み範囲のパスと条件を確定し、担当と同じ一覧を使う。
ティア、テストの置き場、業務と機能、引き継ぎとレポートの置き場は、実行設定と今回の派遣の値で展開してから渡す。
条件に合う新規ファイルの種類は、派遣前に実際のパスまたは置き場の glob として指定する。
新規ファイルの置き場を確定できない場合は、派遣前に停止する。

1. 派遣前に `S capture --kind dispatch --receipt <派遣ごとの控え> --path <個別のパス> ... --glob <glob> ...`。引き継ぎとレポートも実際のパスを `--path` に渡す。控えには `.distillery/logs/adoption/` 配下で今回の派遣に専用の JSON パスを使う。
2. 受け取り時に `S compare --receipt <派遣ごとの控え>`。前後の HEAD と index、各変更パスの存在、種類、実行属性と内容を照合する。前から差分があるファイルをさらに変えた場合も `changed` に返す。範囲外の変更や通常ファイル以外の変更があれば差し戻す。
3. 新規限定の範囲は、`changed` のうち復旧用タグに無い通常ファイルを返す `new_files` を使う。今回の無視対象外の未追跡ファイルは `untracked` に返る。差し戻したら、同じタグと担当の範囲を使って次の派遣の控えを取り直す。保護対象の全体検査は手順 8〜10 で通す。
4. 今回の変更のうち上の範囲に入らないもの、シンボリックリンクなど通常ファイル以外、既存の保護対象の変更は差し戻す。既存設定を変更する例外は承認済みの `settings_files` との共通部分に限る。許可された成果は該当する受け取りの検査後に、進行役が `git --literal-pathspecs add -A -- <該当ファイル…>` でステージする。引き継ぎ、レポート、承認済みの依存導入が作る無視対象のフォルダは管理外に置く。

| 担当 | 範囲を確定するときの条件 | 課題の下書きと登録 |
|---|---|---|
| 決定 | ADR と非機能の表。手順 7 の再派遣には ADR へ転記する行を指定する | 引き継ぎの `upstream_issues`。手順 4・7 の受け取りで `handoff.js file-drafts --root` |
| 要求 | 要求、機能一覧、課題下書き。派遣時にどの成果を受け取るかを指定する | 引き継ぎの `upstream_issues` と `docs/requirements/adoption-issues.json`。手順 6 で引き継ぎを処理し、`X copyIssues --drafts requirements` で詳細仕様の下書きを登録 |
| 契約 | 契約の置き場。手順 7 で正本に移す契約のまとめの道具が足りない場合は、ページ 1 で示した依存一覧と lockfile を足す | 引き継ぎの `upstream_issues` と全体横断文書の行き先の表で扱う下書き。手順 5 の分は手順 6、手順 7 の分はその受け取りで `X copyIssues --drafts cross-cutting` |
| 画面 | 画面の一覧と Storybook の置き場 | 引き継ぎの `upstream_issues`。手順 5 の受け取りで `handoff.js file-drafts --root` |
| 基盤 | 派遣表の配置とページ 1 の承認済み設定。見本の step 定義は準備までの構成で、復旧用タグに無いファイルに限る。旧版のテスト、step 定義、本番コード、移行ファイルは保護する | 引き継ぎの `upstream_issues`。手順 8 の基盤の受け取りで `handoff.js file-drafts --root` |
| 実装の記録 | 派遣した機能とシステム全体の記録の置き場。レポートは派遣表の管理外の置き場 | 引き継ぎの `upstream_issues` は手順 8 の受け取りで `handoff.js file-drafts --root`。担当が直接作る `<run>/issues/<ts>_asbuilt_<slug>.md` は `feedbackBatch.js file-issues <run>` で登録し、下書きもステージする |
