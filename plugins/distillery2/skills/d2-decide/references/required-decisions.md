# 必須の決定領域 (ADR カバレッジ)

d2-decide は最低限、次の 14 領域 (1〜8・10〜15) を ADR で覆う。該当しない領域は「不要」と 1 本の ADR で明記する
(黙って省かない)。各領域には対応する [決定候補カタログ](decision-candidates/) がある。

| # | 決定領域 | scope | 該当カタログ | 補足 |
|---|---|---|---|---|
| 1 | ティア構成 | system | [tiers.md](decision-candidates/tiers.md) | frontend / backend-api / worker / cli の分割と、ティアのフォルダ (`dir`)。**arch_test 必須** |
| 2 | 各ティアのレイヤ構成と依存方向 | app | [app-layers.md](decision-candidates/app-layers.md) | 5/3/2 層と依存方向。**arch_test 必須** |
| 3 | 言語 / フレームワーク | system, app | [tiers.md](decision-candidates/tiers.md) | ティアごとの言語 (`tiers[].lang`) と枠組み。言語ごとの既定の道具は無い。検査のコマンドは、どの言語のティアも機械チェックの ADR に書く (カタログの「言語と道具」)。未定ならその旨を ADR に明記 |
| 4 | データストアと移行 | data | [data.md](decision-candidates/data.md) | エンティティ分類・ストレージ種別・移行の道具 (言語 × DB)。移行は追記だけで、適用済みは書き換えない |
| 5 | テスト方針 | testing | [testing-stack.md](decision-candidates/testing-stack.md) | 4 段 = 受入 / UC BDD / 契約 / 単体。シナリオの道具・契約テストの決まり・step から使う部品の呼び方・未実装の入口のふるまい。ティア BDD は無い |
| 6 | メッセージング | app, system | [messaging.md](decision-candidates/messaging.md) | AsyncAPI が要るときのみ (同期完結なら「不要」ADR) |
| 7 | 認証 / 認可 | system, app | [auth.md](decision-candidates/auth.md) | authn 方式と authz モデル |
| 8 | UI 部品の方針 | ui | [ui.md](decision-candidates/ui.md) | presentation ティアがあるときのみ |
| 9 | コンテキストの境界 (任意) | system | (カタログなし) | 業務ドメインが複数に分かれるときのみ。決めたら ADR front matter に `contexts[]` を書く |
| 10 | DDD の戦術設計 | app | [ddd-tactical.md](decision-candidates/ddd-tactical.md) | 集約・値オブジェクト・ドメインイベント。使わないならその旨 |
| 11 | イミュータブルデータモデル | data | [immutable-data.md](decision-candidates/immutable-data.md) | 事実を足す形か上書きか。リソースとイベントの分け方 |
| 12 | エラーハンドリング | app | [error-handling.md](decision-candidates/error-handling.md) | エラーの種類・表し方・層ごとの扱い・契約のエラー型との対応 |
| 13 | ログのルール | app | [logging.md](decision-candidates/logging.md) | 形・必ず持つ項目・レベル・層ごとの出す場所・出さないもの |
| 14 | 機械チェック | system | [machine-checks.md](decision-candidates/machine-checks.md) | 6 観点 (generate / format / lint / build / test / security)。整形・lint・セキュリティは qlty、ビルド・テスト・生成はコマンドを書く。テスト用の DB と CI の準備も。front matter に `checks` (ちょうど 1 本。validateAdr が検査) |
| 15 | 冪等性と再試行 | app | [idempotency-retry.md](decision-candidates/idempotency-retry.md) | 同じ要求の送り直しの見分け方と返し方・判定の順番・再試行する範囲・時間切れ。更新する UC があれば必ず決める (エラーハンドリングとメッセージングの ADR に分けて書かない) |

**9 コンテキストの境界 (任意)**: 業務ドメインを複数の境界づけられたコンテキストに分けるかを決める。分ける
なら、いずれかの accepted ADR (通常はティア構成 ADR) の front matter に `contexts: [{id, name, owner_tier?,
relations: [{to, kind}]}]` を書く。`kind` は境界間の関係 (例 OHS / ACL / Conformist)。`genArchitectureDoc.js`
がこれを読んで `docs/adr/architecture.md` にコンテキストマップ図を描く。単一ドメインの小さなプロダクトでは
不要 (書かなければマップ図は出ない)。

## 後の段が頼る細目 (決定の記録に先に書く)

基盤・契約・機能の担当は、決定の記録に無い細目を自分で決めて報告する。
そのうち、後の段の担当や検査が頼る約束は、決定の記録に無いと、基盤から決定への課題になり、決定の直しと基盤の直しが連なる。
次の細目は、該当する領域の ADR の `rules[]` に、最初から書く。該当しない構成の行は書かない。

| 領域 | 先に書く細目 (後の段が頼る約束) | 担当に任せる (道具の中身。書かない) |
|---|---|---|
| 言語 / フレームワーク | 言語の動かし方 (コンパイルするか、実行環境がそのまま読むか。読み込みの道具)、読み込み文の書き方 (拡張子を書くか)、言語と主な道具の版 (道具どうしの相性で上限があれば、その理由) | 設定ファイルの細目 |
| データストアと移行 | テスト用の DB の用意・移行・停止のコマンドと接続先の変数 (機械チェックの `checks.test_db`)、移行ファイルの置き場と名前の形、足すだけで書き換えない、流した記録の置き場 (アプリの表と分けるか)、ID の列の型、状態を表す値の名前の付け方、条件付きの一意の制約を使うか | DB の起こし方の引数、データの置き場、接続の方式、道具の終了コードと出力の文 |
| テスト方針 | 契約テストの道具、テスト名に要素の ID を入れる、何を照合するか、保留の付け方 (道具に「実行して保留」の印が無いときの代わり。要素のまとまりの外側に付ける)、シナリオの道具・タグ・置き場、シナリオが使う DB (テスト用の DB か、プロセスの中の DB か。ゲートがテスト用の DB を用意することとの関係)、テストが対象を組み立てる入口の名前と返すもの、step から使う部品の呼び方、未実装の入口のふるまい (終了コードと出力) | DB を読む手段、照合のコードの書き方、support のファイルの分け方、制限時間 |
| エラーハンドリング | エラーの応答が必ず持つ項目 (追跡用の ID など)、「見つからない」などの業務のエラーをどの層で作るか、DB の制約の違反をどのエラーに対応させるか (一意の違反のうち、どれを重複のエラーにするか) | 文言の細目 (契約の例が決める) |
| 機械チェック | qlty で有効にする検査器と整形器、distillery2 の生成物を整形と lint から外す決まり (`<skills>/d2-common/references/generated-files.md`)、依存の一覧を道具が書き換えた後の整形 (導入のコマンドの後に整形を回すか)、hook を clone した人に入れる手順、CI の準備の手順と順、CI の実行環境 (OS の版) と権限 | 設定ファイルの細目、決定に無い版 (担当が選んで報告する) |
| ティア構成 / 契約 | HTTP を提供するティアの、作成の成功の status と入口のパスの付け方 (契約の担当がそろえる) | 個々の operation の形 (契約の担当が決める) |

書いても決めきれない細目は残る。担当が自分で決めたことは、報告の「決めたこと」と引き継ぎファイルに残り、後の段が頼るものだけを、進行役が決定の差分で決定の記録へ戻す。

## 決めない領域 (固定の方針)

次の 2 つは選択肢を出さない。ADR で決め直さず、開発ルール (`docs/rules/common.md`) にこの方針が出る。

| 領域 | 固定の方針 |
|---|---|
| ブランチ戦略 | **GitHub flow**。機能ごとに作業ブランチを切り、PR を作り、CI が通ってから main に取り込む。main へ直接 push しない |
| 配備 (CD) | **対象外** (別のリポが持つ)。アプリのリポの責任は、成果物 (ビルドの出力) と移行ファイル、移行を流すコマンドを出すところまで |

取り込みの方式だけは、ADR の front matter の `delivery` で選べる (scope に system を含む accepted の ADR の 1 本だけ。validateAdr が検査)。

| `delivery` | 取り込み方 | 向く条件 |
|---|---|---|
| `pr` (既定。書かなければこれ) | 機能ごとに PR を作り、CI を待って取り込む | GitHub に置くリポ |
| `local` | 手元で main を早送りする (PR を作らない) | GitHub に置かない題材での試行と、自動テスト |

## ルール付与の要件 (validateAdr が検査)

- `scope` に `system` / `app` / `data` / `testing` / `ui` を含む accepted ADR は `rules[]` を最低 1 つ持つ
  (`infra` 専用の ADR は持たなくてよい)。
- **1 (ティア構成)** の ADR は `arch_test` を持つ `rule` を最低 1 つ持つ (ティア依存方向の機械検証)。
- **2 (レイヤ構成)** のように `scope` に `app` を含む accepted ADR があるなら、そのうち最低 1 つが
  `arch_test` (レイヤ依存規則) を持つ。
- `rules[]` が段階③ の rules 文書とアーキテストの唯一の入力になる。人が rules 文書を手で直さない。

## ティア構成 ADR の要件 (validateAdr が検査)

- `tiers[]` を宣言する accepted ADR は**ちょうど 1 つ** (0 件・2 件以上はエラー)。この 1 本だけが `datastore_owner` を持つ。
- 決定領域 1・3・6・7 のように複数の accepted ADR が `scope: system` を持ってよい。`tiers[]` は分割せず 1 本に集約する。

## auto-adopt 方針

各領域で推奨案を採用して完走する。推論の確信度が低い決定は front matter に `confidence: low` を付け、
`docs/adr/_review-summary.md` に「人が確認する項目」として平易な言葉で列挙する。
