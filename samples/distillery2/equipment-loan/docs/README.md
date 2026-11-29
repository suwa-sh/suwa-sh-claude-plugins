# docs

人とコーディングエージェントが共有する knowledge の索引です。ここから各カテゴリの README を経由して、すべての共有文書へ辿れる状態を保ちます。

| カテゴリ | 内容 |
|---|---|
| [architecture/](architecture/README.md) | システム構成、リポジトリ構成、期待状態 |
| [rules/](rules/README.md) | コーディング規約、品質ゲート、レビュー規約 |
| [adr/](adr/README.md) | アーキテクチャ決定記録 |
| [troubleshooting/](troubleshooting/README.md) | 障害対応、診断、復旧、再発防止 |

エージェント専用の knowledge (`.agents/memory/`) はこの索引に含めません (一方向参照)。

<!-- distillery2:begin -->
<!-- この間は distillery2 (genDocsReadme.js) が生成する。手で書くものはこのブロックの外に置く -->

# 備品貸出予約システム

> 部署の社員が備品の貸出を期間を指定して予約するシステム。社員は画面で社員・備品・開始日・終了日を選んで貸出を予約する。同じ備品で期間が重なる予約は受け付けず、期間は開始日と終了日の両方を含む日単位で比べる。部署チャット通知の仕組みは、このシステムの API を呼び、指定した日に貸出が始まる予約の一覧を受け取る。例外: 終了日が開始日より前の指定は受け付けない。備品と社員の登録とログインは対象外で、社内の閉じたネットワークで部署の社員 30 人ほど・備品 50 点ほどが使う。

## どこに何があるか

| 段階 | 決めること | 人が読む | 機械が読む (正本) |
|---|---|---|---|
| 入力 | 初期要望 | [要望-20261126.md](input/%E8%A6%81%E6%9C%9B-20261126.md) | - |
| ① 要求 | 要求・仕様・受入基準、業務と UC | [要求仕様書 (USDM)](requirements/requirements.md)<br>[RDRA の図解](requirements/rdra/views/README.md)<br>[確認材料](requirements/_review-summary.md) | [requirements.yaml](requirements/requirements.yaml)<br>[use-cases.yaml](requirements/use-cases.yaml)<br>[rdra/](requirements/rdra) |
| ② 決定 | 非機能グレード、ADR、C4 図 | [非機能グレード表](nfr/nfr-grade.md)<br>[ADR 一覧](adr/index.md)<br>[C4 図](adr/architecture.md)<br>[確認材料](adr/_review-summary.md) | [nfr-grade.yaml](nfr/nfr-grade.yaml)<br>[adr/*.md の front matter](adr) |
| ③ 基盤 | 開発ルール、契約、テスト基盤、画面部品 | [開発ルール](rules/index.md)<br>[基盤の決めごと](foundation/conventions.md)<br>[画面設計 (流れ・状態・部品の役割)](design/_review-summary.md) | [contracts/](../contracts/contracts.json)<br>[.distillery/config.yaml](../.distillery/config.yaml)<br>[screens.yaml](design/screens.yaml) |
| ④ UC | シナリオ、契約差分、実装、as-built | [as-built 一覧](as-built/_system/index.md) | [features/uc/](../features/uc)<br>[追跡表](as-built/_system/traceability-index.json) |

## 業務と UC (上流から下流へ)

UC 2 件 (main マージ済み 1、main マージ待ち 0、要求待ち 0)。1 行で要求 → シナリオ → 契約 → 画面 → 実装の記録まで辿れる。
要求の列の SPEC は [要求仕様書](requirements/requirements.md) の行。

| 業務 | UC | 状態 | 要求 | シナリオ | 契約 | 画面 | 実装の記録 |
|---|---|---|---|---|---|---|---|
| 備品貸出管理 | 備品の貸出を予約する | main マージ済み | SPEC-001-01 | [reserve-equipment.feature](../features/uc/reserve-equipment.feature) (14 本) | [createReservation, listEmployees, listEquipment / テーブル 3](../contracts/generated/slices/reserve-equipment/contract-slice.json) | [EquipmentReservation](#画面) | [index.md](as-built/%E5%82%99%E5%93%81%E8%B2%B8%E5%87%BA%E7%AE%A1%E7%90%86/%E5%82%99%E5%93%81%E3%81%AE%E8%B2%B8%E5%87%BA%E3%82%92%E4%BA%88%E7%B4%84%E3%81%99%E3%82%8B/index.md) |
|  | 貸出開始の予約一覧を取得する | 未着手 | SPEC-002-01 | - | - | - | - |

## 画面

画面 1 枚。画面の流れ・状態ごとの見本・部品の役割は [画面設計](design/_review-summary.md)。

| 画面 | 道筋 | UC | 状態の見本 | 写真 |
|---|---|---|---|---|
| EquipmentReservation | `/` | 備品の貸出を予約する | 10 | [通常の状態](design/screenshots/screens-equipmentreservation--default.png) |

部品の階層 (上の段が下の段を使う。下の段ほど汎用):

| 段 | 置き場 | 部品 |
|---|---|---|
| 画面の見本 (1) | [packages/ui/stories/](../packages/ui/stories) | EquipmentReservation |
| 業務の部品 (3) | [packages/ui/components/domain/](../packages/ui/components/domain) | ReservationForm / ReservationResult / ReservationStatusBadge |
| 土台の部品 (7) | [packages/ui/components/ui/](../packages/ui/components/ui) | Alert / AppHeader / Badge / Button / Card / Input / Select |

- [写真の一覧 (部品と画面の状態ごと)](design/screenshots/index.md)
- [画面・UC・部品の対応表 (screens.yaml)](design/screens.yaml)

## 未処理の課題

8 件 (要求 1 / プラグイン 7)。一覧: [feedback/README.md](feedback/README.md)

## 決めたこと

| ADR | 決定 | 状態 |
|---|---|---|
| [0001](adr/0001-tier-structure.md) | 画面のティアと API のティアを 1 つずつ置く | accepted |
| [0002](adr/0002-languages-and-frameworks.md) | API は Go の標準ライブラリ、画面は React と Vite で作る | accepted |
| [0003](adr/0003-layers.md) | API は 4 層、画面は 3 つのフォルダに分け、依存を内向きにする | accepted |
| [0004](adr/0004-datastore-and-migrations.md) | データは PostgreSQL に持ち、移行は素の SQL を psql で流す | accepted |
| [0005](adr/0005-immutable-reservations.md) | 貸出予約は追記だけにし、備品と社員はこのシステムで変えない | accepted |
| [0006](adr/0006-testing-strategy.md) | 4 段のテストを Go のテストと cucumber-js で回し、画面の受入はブラウザで確かめる | accepted |
| [0007](adr/0007-ui-components.md) | 画面は React の SPA にし、共通の部品を packages/ui に持つ | accepted |
| [0008](adr/0008-no-authentication.md) | 認証と認可は置かず、予約する社員は要求の本文で受け取る | accepted |
| [0009](adr/0009-no-messaging.md) | 非同期のメッセージは使わず、すべて同期の HTTP で応える | accepted |
| [0010](adr/0010-ddd-tactical-light.md) | DDD は軽量に使い、期間を値オブジェクトにする | accepted |
| [0011](adr/0011-error-handling.md) | エラーはコード付きの Problem の JSON で返し、DB の違反を業務のエラーに変える | accepted |
| [0012](adr/0012-logging.md) | ログは JSON の 1 行で出し、氏名と要求の本文を出さない | accepted |
| [0013](adr/0013-machine-checks.md) | 整形と lint と秘密情報は qlty で、ビルドとテストは言語の道具で回す | accepted |
| [0014](adr/0014-idempotency-and-retry.md) | 同じ社員の同じ内容の送り直しは、成立済みの予約を返す | accepted |

- 非機能: [非機能グレード表](nfr/nfr-grade.md) (モデルシステム model1、重要項目 44 / 97)。性能テストの閾値の出典
- 構成: [C4 図](adr/architecture.md) (決めたもの)。実態は [依存グラフ](as-built/_system/dependency-graph.md)
- 開発ルール: [目次](rules/index.md)。実装時は common + 自ティア + testing だけ読む (生成物。直したい変更は ADR へ)
- 基盤の決めごと: [conventions.md](foundation/conventions.md)。基盤の担当が、決定の記録に無い細部を決めて作ったことの記録 (機能の担当が頼る。手で書く文書)

## 契約

| 契約 | 種類 | 提供 | 利用 | 正本 |
|---|---|---|---|---|
| api-http | openapi | api | web | [openapi/openapi.yaml](../contracts/openapi/openapi.yaml) |
| api-rdb | rdb-schema | api | - | [db/rdb-schema.yaml](../contracts/db/rdb-schema.yaml) |

生成物 (bundle、UC ごとの slice、契約テスト) は [contracts/generated/](../contracts/generated)。API の一覧は [api-inventory.md](as-built/_system/api-inventory.md)。

## 横断して見る

- [as-built 一覧](as-built/_system/index.md)
- [API インベントリ](as-built/_system/api-inventory.md)
- [依存グラフ (実態)](as-built/_system/dependency-graph.md)
- [追跡表 (機械向け)](as-built/_system/traceability-index.json)

## distillery2 以外の文書

distillery2 が生成しない文書。ここには名前だけを載せる (内容は要約しない。消さない)。

| 場所 | 入口 | ファイル数 |
|---|---|---|
| architecture/ | [README.md](architecture/README.md) | 1 |
| troubleshooting/ | [README.md](troubleshooting/README.md) | 1 |

distillery2 のディレクトリにある、上で参照していない文書:

- [adr/README.md](adr/README.md)
- [rules/README.md](rules/README.md)
- [design/storybook-app/src/assets/icons/index.md](design/storybook-app/src/assets/icons/index.md)

<!-- distillery2:end -->
