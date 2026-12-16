# 詳細仕様から残す決めごと

## 入力

復旧用参照の `specs/latest/` の機能別詳細仕様、写した要求・RDRA、ADR、予定と正本の契約、点検の未確定欄、機能一覧を読む。正本を移す前は予定の契約を照合に使う。

## 手順と完了

1. 機能の英語名と slug を最初に確定する。文書だけでは生成した全機能、旧版に一覧がある場合は点検で英語名が不足した機能が対象。点検に挙がった受入基準の割り当てを補い、基準が無い場合は `no_acceptance_reason` に理由を書く。旧版で確定した割り当て・順・完了は保持する。機能名を確定してから画面の担当に機能一覧を渡す。
2. 詳細仕様の数値、前提条件、条件分岐、画面での振る舞いを要求・契約・ADR と照らす。どこにも無い決めごとを 1 件ずつ課題の下書きにする。機能全体の詳細仕様は移さない。
3. `docs/requirements/adoption-issues.json` に `[{file, target_step, evidence, title, body, from_uc}]` を書く。`file` は登録先の `docs/feedback/<issue>.md`、`target_step` は `requirements` または `contract`、`evidence` は元の仕様のパスと節か行、`from_uc` は確定した機能 slug。対象なしの場合は空の配列を出す。
4. 進行役は下書きを通常の課題の形で登録する。先頭の YAML に同じ表題・根拠 (`evidence`)・機能 slug を書き、本文を転記する。担当の書き込みは `docs/requirements/**`。課題の一覧は人が確認する。
5. 課題ファイルの検査と `validateUseCases.js` のエラー 0 件を完了条件にする。
