# 決定候補カタログ: ティア構成

プロダクトの形から、どのティア (frontend / backend-api / worker / cli / API Gateway / IdP) を置くかを決める。
ティアごとの言語とフォルダも、この ADR の `tiers[]` で決める (下の「言語と道具」)。
ベンダーニュートラルに書く (FaaS / CaaS / RDB のような汎用語)。ADR の `scope: [system]`。
ティア構成と各ティアの依存方向を決める ADR には**ティア間**の `arch_test` を最低 1 つ付ける (`level: tier`。validateAdr が検査する)。
ティア間規則の例 (frontend はバックエンドの内部実装へ直接依存せず、契約経由で呼ぶ):

```yaml
- scope: common
  text: "frontend は backend-api の内部実装へ直接依存してはならない (契約経由で呼ぶ)"
  arch_test:
    from: "apps/frontend/**"
    to: "apps/backend-api/src/**"
    effect: forbid
    level: tier
```

ティアをリポの直下に置く構成 (コマンドライン型など) では、`from` / `to` を `tiers[].dir` のフォルダで書く。

```yaml
- scope: common
  text: "ops は facade の内部実装を直接読み込まない (facade のコマンドを起動して使う)"
  arch_test:
    from: "ops/**"
    to: "facade/src/**"
    effect: forbid
    level: tier
```

レイヤ内の依存規則 (`level: layer`) は [app-layers.md](app-layers.md) 側で付ける。

---

## 言語と道具 (ティアごと)

ティアごとに、フォルダ (`dir`)・種類 (`kind`)・言語 (`lang`) を `tiers[]` に書く。
言語と道具は、プロダクトの要求と運用する環境から決める (特定の言語を既定にしない)。

```yaml
tiers:
  - { id: backend-api, dir: apps/backend-api, kind: backend, lang: typescript, provides: [], consumes: [], packages: [express, pg] }
  - { id: facade, dir: facade, kind: cli, lang: bash, provides: [], consumes: [], packages: [] }   # リポ直下のフォルダでもよい
datastore_owner: backend-api
```

- **フォルダ (`dir`)**: リポのルートからの相対パスで、自由に決める。書かなければ `apps/<id>` になる
- **言語の組**: `lang` と同じ名前の「言語の組」が同梱されていれば、その言語の道具・骨格・CI の準備・担当の手引きが既定で付く。
  同梱の組は `typescript` (別の書き方: `ts` / `javascript` / `node`) と `bash` (`sh` / `shell`) である。`lang` と違う組を使うときだけ `profile: <組の名前>` を書く
- **選択肢**: 同梱の組がある言語 / 同梱の組が無い言語 (Go・Python・Rust など)
- **向く条件 (同梱の組がある言語)**: 要求がその言語で満たせる。ほかの ADR に書くことが最も少ない
- **向く条件 (同梱の組が無い言語)**: 運用する環境・既存の資産・性能の要求がその言語を求める。下の表の分を、決定の記録に書く
- **向かない**: 言語を決めずに `lang` を空にする (`lang` は必須で、validateAdr が誤りにする)。未定なら、その旨を ADR に書いて人の確認の項目にする

同梱の組が無い言語のティアがあるときに、決定の記録に書くこと (書かないと validateAdr が誤りにするか、機能の途中で止まる):

| 書く場所 | 書くこと | 書かないと |
|---|---|---|
| 機械チェックの ADR の `checks.tiers.<id>` | 6 つの観点 (format / lint / build / test / contract / security) のすべてを、`{cmd: "<コマンド>"}` か `none` で | validateAdr が誤りにする |
| 同じ `test` の `report` と `files` | 単体テストのレポートの形 (`junit-xml` / `tap` など) と、単体テストのファイルの glob (ティアのフォルダからの相対。例 `["**/*_test.go"]`) | レポートが読めず単体のゲートが落ちる。glob が無ければ validateAdr が誤りにする |
| 機械チェックの ADR の `checks.ci.setup` | CI で言語の実行環境と道具を入れる手順 (要らなければ `[]`) | validateAdr が誤りにする |
| 機械チェックの ADR の `checks.repo.arch` | 依存の向きの検査。文字ベースの検査 (`text`) は、組に読み方の設定がある言語だけで使える。無い言語は `{cmd: "<その言語の検査の道具>"}` か `none` | `text` を選ぶと validateAdr が誤りにする |
| テスト方針の ADR の `testing` | step の言語・ドライバ・テスト用の DB ([testing-stack.md](testing-stack.md))。既定で決まる組み合わせにひな形が無いときは必ず書く | validateAdr が誤りにする |
| ティア構成・レイヤ構成・テスト方針の ADR の `rules[]` | 担当の手引きが無いので、実装の置き場 (レイヤのフォルダ)、単体テストの置き場と名前、読み込みの書き方、整形のしかたを、開発ルールになる文で書く (`scope: tier:<kind>` と `testing`) | 担当が置き場を推測する |

同梱の組が無い言語で、決定の記録に書いても用意されないもの (ADR の「影響」に書く):

| 無いもの | 影響 |
|---|---|
| 契約テストと契約からのコードの一部 | コマンドの契約と DB の契約の契約テストは、どの言語のティアでも作られる。OpenAPI と AsyncAPI の契約テストと、契約からのコード (型・クライアント・定数) は、作り方のある組だけ (無ければ生成の結果の `unsupported` に出る) |
| 実行の記録 (計装) | 計装は言語の組が持つ。組が無い言語のティアは実行の記録が取れず、as-built の図に出ない。結合の段は「機能が通る全ティアが記録に出ること」を完了の条件にするので、その言語の組に計装を足すまで、そのティアを通る機能は結合で止まる |
| ティアの依存の導入 | `tiers[].packages` は npm を使う組 (typescript) のティアだけに書ける。ほかのティアは `packages: []` にし、依存の導入は CI の準備とその言語の道具で行う |

- **派生するルール例** (同梱の組が無い言語):
  ```yaml
  - scope: tier:backend
    text: "実装は services/api/internal/<レイヤ>/ に置き、単体テストは同じフォルダの *_test.go に書く"
  - scope: testing
    text: "単体テストは go test で回し、テーブル駆動で書く。テスト名は Test<対象>_<条件>_<期待> にする"
  ```

## backend-api (常に必要)

- **選択肢**: モジュラモノリス API / ドメイン別分割 API
- **向く条件 (モノリス)**: BUC 5 業務以下・単一ドメイン・同時アクセス小 (NFR B.1.1 Lv2 以下)。
- **向く条件 (分割)**: BUC 6 業務以上で独立した境界づけられたコンテキストがある。可用性 A>=Lv3 で個別スケールが要る。
- **向かない (分割)**: 1 館規模・小トラフィックでの早すぎる分割は運用コスト過多。
- **派生するルール例**:
  ```yaml
  - scope: common
    text: "backend-api は単一デプロイ単位のモジュラモノリスとし、業務モジュール境界を跨ぐ直接 import を禁じる"
  ```

## frontend

- **選択肢**: あり (SPA / SSR) / なし (API のみ)。ある場合の**既定は単一 frontend ティア 1 つ**。
- **向く条件**: アクター.tsv に社外アクター、または画面操作を伴う UC がある。
- **既定 = 単一 frontend**: 利用者向け・管理者向けの両方があっても、まずは **1 つの frontend ティア**に集約し、画面 (ルート) とロール制御で出し分ける。ティアを増やすと UC ごとの実装コストが各ティアに掛かる (実走で 2 ティアにしてコスト増)。初回はコストの低い単一 frontend を推奨する。
- **分割する条件 (例外)**: RDRA のアクターが**別アプリを要求する**とき、すなわち利用者向けと管理者向けで**認証経路を分ける** (NFR E.5.3 のアクセス経路分離) / 配信境界やデプロイ単位を分ける必要があるときに限り、frontend を複数ティアに分ける。単に画面種別が違うだけでは分けない。
- **tech の目安**: モバイル / SEO 要件があれば SSR/SSG、なければ SPA。ui カタログ ([ui.md](ui.md)) で framework と SPA/SSR を決め、ADR の `ui:` ヒントに残す (d2-design が読む)。
- **向かない**: バッチ専用・システム間連携のみのプロダクトには置かない。
- **派生するルール例** (分割したときだけ):
  ```yaml
  - scope: tier:frontend
    text: "利用者向けと管理者向けの UI を別アプリに分離した場合は、認証経路を共有しない"
  ```

## worker (非同期 / 定期)

- **選択肢**: あり (定期バッチ / メッセージ駆動) / なし
- **向く条件**: BUC に「タイマー / 自動 / 定期 / バッチ / 一括」を含む、または状態遷移にタイマー起動がある (→ 採用の確信度 high)。「通知 / メール送信」は非同期 worker (medium)。
- **形態**: 定期のみ = スケジューラ + worker、非同期メッセージ = MQ + worker、両方 = 併用。
- **向かない**: すべて同期 request/reply で完結し遅延許容が無い場合。
- **派生するルール例**:
  ```yaml
  - scope: tier:worker
    text: "worker は冪等に実装し、同一ジョブ ID の二重実行で副作用が重複しないようにする"
  ```

## API Gateway

- **選択肢**: あり / なし (backend-api で直処理)
- **向く条件**: 外部アクター 2 種以上 + OAuth2/OIDC、フロント 2 種以上、IP 制限 (NFR E.5.3)、WAF (NFR E.10) のいずれか。
- **向かない**: 社内のみ・単一フロントで該当なし → 置かず backend-api が直接受ける。

## IdP (認証基盤)

- **選択肢**: マネージド IdP / セルフホスト / 簡易認証 (置かない)
- **向く条件**: 外部アクター + OAuth2/OIDC が必要 (high)。詳細は [認証/認可カタログ](auth.md)。
- **向かない**: 社内のみで既存ディレクトリ認証を使う場合。

---

## イベント駆動の扱い

イベント駆動は独立ティアにせず、worker + MQ で表現する。判断は [メッセージングカタログ](messaging.md) を参照。
