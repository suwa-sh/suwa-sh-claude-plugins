---
basis: requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2
---

# アーキテクチャ決定記録 (ADR) 一覧

決定から描いた C4 図: [architecture.md](architecture.md)

| 番号 | タイトル | ステータス | supersedes | superseded_by |
|------|---------|-----------|-----------|---------------|
| [0001](0001-tier-structure.md) | 画面のティアと API のティアを 1 つずつ置く | accepted | - | - |
| [0002](0002-languages-and-frameworks.md) | API は Go の標準ライブラリ、画面は React と Vite で作る | accepted | - | - |
| [0003](0003-layers.md) | API は 4 層、画面は 3 つのフォルダに分け、依存を内向きにする | accepted | - | - |
| [0004](0004-datastore-and-migrations.md) | データは PostgreSQL に持ち、移行は素の SQL を psql で流す | accepted | - | - |
| [0005](0005-immutable-reservations.md) | 貸出予約は追記だけにし、備品と社員はこのシステムで変えない | accepted | - | - |
| [0006](0006-testing-strategy.md) | 4 段のテストを Go のテストと cucumber-js で回し、画面の受入はブラウザで確かめる | accepted | - | - |
| [0007](0007-ui-components.md) | 画面は React の SPA にし、共通の部品を packages/ui に持つ | accepted | - | - |
| [0008](0008-no-authentication.md) | 認証と認可は置かず、予約する社員は要求の本文で受け取る | accepted | - | - |
| [0009](0009-no-messaging.md) | 非同期のメッセージは使わず、すべて同期の HTTP で応える | accepted | - | - |
| [0010](0010-ddd-tactical-light.md) | DDD は軽量に使い、期間を値オブジェクトにする | accepted | - | - |
| [0011](0011-error-handling.md) | エラーはコード付きの Problem の JSON で返し、DB の違反を業務のエラーに変える | accepted | - | - |
| [0012](0012-logging.md) | ログは JSON の 1 行で出し、氏名と要求の本文を出さない | accepted | - | - |
| [0013](0013-machine-checks.md) | 整形と lint と秘密情報は qlty で、ビルドとテストは言語の道具で回す | accepted | - | - |
| [0014](0014-idempotency-and-retry.md) | 同じ社員の同じ内容の送り直しは、成立済みの予約を返す | accepted | - | - |
