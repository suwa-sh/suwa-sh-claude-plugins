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
  - { id: backend-api, dir: apps/backend-api, kind: backend, lang: typescript, provides: [], consumes: [] }
  - { id: facade, dir: facade, kind: cli, lang: bash, provides: [], consumes: [] }   # リポ直下のフォルダでもよい
datastore_owner: backend-api
```

- **フォルダ (`dir`)**: リポのルートからの相対パスで、自由に決める。書かなければ `apps/<id>` になる
- **選択肢**: 要求と運用する環境に合う言語 (TypeScript・Go・Python・Rust・bash など)。言語ごとに既定の道具は付かない
- **向く条件**: 運用する環境・既存の資産・性能の要求・チームの経験がその言語を求める
- **向かない**: 言語を決めずに `lang` を空にする (`lang` は必須で、validateAdr が誤りにする)。未定なら、その旨を ADR に書いて人の確認の項目にする

どの言語のティアでも、決定の記録に書くこと (書かないと validateAdr が誤りにするか、機能の途中で止まる):

| 書く場所 | 書くこと | 書かないと |
|---|---|---|
| 機械チェックの ADR の `checks.tiers.<id>` | 6 つの観点 (format / lint / build / test / contract / security) のすべてを、`{cmd: "<コマンド>"}` か `none` で。整形・lint・セキュリティは qlty をリポ全体で回すので `none` | validateAdr が誤りにする |
| 同じ `test` の `report` と `files` | 単体テストのレポートの形 (`junit-xml` / `tap` など) と、単体テストのファイルの glob (ティアのフォルダからの相対。例 `["**/*_test.go"]`)。契約テスト (`contract`) も同じ | validateAdr が誤りにする |
| 機械チェックの ADR の `checks.ci.setup` | CI で言語の実行環境と道具を入れる手順 (要らなければ `[]`) | validateAdr が誤りにする |
| 機械チェックの ADR の `checks.repo.arch` | 依存の向きの検査。JS/TS は `dependency-cruiser`、ほかの言語は `{cmd: "<その言語の検査の道具>"}`。検査しないなら `none` | 書かなければ回さない (`none` と同じ) |
| テスト方針の ADR の `testing` | step の言語 (`steps`) か step 定義の置き場 (`scenarios.steps`) と、シナリオの置き場 ([testing-stack.md](testing-stack.md)) | step 定義の置き場が決まらず、validateAdr と genConfig が誤りにする (シナリオの置き場は、書かなければ `features/`) |
| ティア構成・レイヤ構成・テスト方針の ADR の `rules[]` | 実装の置き場 (レイヤのフォルダ)、単体テストの置き場と名前、読み込みの書き方、その言語に固有の決まりを、開発ルールになる文で書く (`scope: tier:<kind>` と `testing`) | 担当が置き場を推測する |

骨格・テストの土台・CI・契約テスト・契約からのコード・ティアの依存の導入は、決定の記録と開発ルールに従って担当が作る。
使う枠組み・ライブラリは、決定の本文と `rules[]` に書く (`tiers[]` の `packages` / `dev_packages` / `profile` は 0.5.0 で外した。書くと validateAdr が誤りにする)。担当が、その言語の道具で入れる。

- **派生するルール例**:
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
