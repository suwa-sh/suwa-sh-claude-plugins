# 乗り換えで作り直す生成物

一括チェックの対象は [generators.js](../../d2-common/scripts/lib/generators.js) が正本。
履歴を記録する生成器には、入力を先にコミットしてから渡す。
手順 6〜9 の途中の確定では、指定の入力について HEAD と index・作業ツリーとの差分および未追跡ファイルを調べる。
入力に未 commit の差分があるときだけ、その入力と、この手順で既に書き出した生成物の差分をすべて名指しでステージし、`A update --step <最後に完了した手順>` を呼ぶ。ステージ済みと未ステージが混在するパスも作業ツリーの内容でステージし直す。
入力に差分がなければ、生成物だけに差分があっても途中の確定を省き、生成から続ける。古い生成物が途中の commit に入った場合も生成し直し、最後の commit で置き換える。
進行記録の手順番号は変わらない。確認ページの回答待ちを記録・解除する更新は、回答待ちの手順に従う。

| 正本の項目 | 生成物 | 入力 | 作り直す手順と時点 |
|---|---|---|---|
| `contracts` | `contracts/generated/**` | 契約の正本と機能対応 | 7 で正本を作った場合に、正本と同じ commit。9 の差し戻しで入力を直した場合も同じ |
| `rules` | `docs/rules/**` | ADR の規則、チェック設定と ADR の最終 commit | 7 で承認済みの ADR を commit してから。9 で承認済みの ADR を直した場合も同じ |
| `arch-tests` | `.dependency-cruiser.cjs` | ADR の依存方向の検査設定と ADR の最終 commit | 7 と 9 で開発ルールと同時。道具を使わない構成では生成器が消す |
| `adr-index` | `docs/adr/index.md` | ADR の内容と要求の最終 commit（機能一覧を除く） | 4 で ADR と同じ commit。6 で課題下書きを含む要求を commit した後。7 で ADR の転記を確定した後。9 で入力を直した場合は要求を commit した後 |
| `check-script` | `scripts/check.mjs`、`.githooks/commit-msg` | 実行設定と生成器。生成時は使ったプラグインの commit を `.distillery/distillery2.lock.json` に控える | 7 で実行設定と同じ commit。9 で実行設定を直した場合も同じ |
| `docs-readme` | `docs/README.md`、`docs/feedback/README.md` | 要求、決定、契約、シナリオ、実装記録、課題、実行設定 | 3〜8 で各手順の成果がそろった後（文書だけでは手順 7 を省く）。8 では基盤検査の前にも作る。9 で差し戻しを直した後と 10 で削除した後にも作る。いずれも入力と同じ commit でよい |

一括チェックの対象外にも、乗り換えで作る派生文書がある。

| 生成物 | 入力 | 作り直す手順と時点 |
|---|---|---|
| 非機能の表の Markdown と写しの派生文書 | 非機能の表の YAML と写した要求 | 3 で `copyDocuments.js` の指示に従い入力と同じ commit。4、7、9 で非機能の表を変更した後も更新する |
| `docs/adr/architecture.md` | ADR、RDRA、要求の最終 commit。正本があれば契約カタログと契約の最終 commit | 4 と 6 で要求の commit 後。7 と 9 で正本まで扱う場合は、変更がある契約の正本と生成物も commit してから |
| `.distillery/config.yaml` | 承認済みの ADR、契約カタログ、見本の slug。見つかる場合は ADR と契約の最終 commit を記録する | 7 の準備まで・実装ありで、変更した ADR と契約を commit した後。9 で入力を変更した場合も同じ |
