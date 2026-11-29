---
basis: requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2 adr@587d8f68abf3a48c9951a843cb82195baf6ea8ff contracts@d8266a6873c9583198fe13c3dc23d7637d981f8c
generated_at: 2026-11-26T05:34:32.069Z
code: cbd57576d4301491b9d83dc1ce4467490d3fa725
uc: 備品の貸出を予約する
slug: reserve-equipment
attempt: 2
---

# 備品貸出管理 / 備品の貸出を予約する

<!-- 要約: 表 1 つ (| 項目 | 内容 | 根拠 |)。行は 誰が / 何をする / 完了の条件。内容は 40 字以内、根拠はコード位置 path:line -->
<!-- 要約:begin 概要 -->
| 項目 | 内容 | 根拠 |
|---|---|---|
| 誰が | 社員 | apps/web/src/pages/EquipmentReservationPage.tsx:90 |
| 何をする | 社員・備品・開始日・終了日を選び、備品の貸出を予約する | apps/web/src/pages/EquipmentReservationPage.tsx:99<br>apps/api/internal/handler/reservations.go:55 |
| 完了の条件 | 予約済みの貸出予約が 1 件記録される<br>API が 201 と予約の本文を返す<br>画面が成立した予約を出し、欄を空にする | apps/api/internal/store/store.go:88<br>apps/api/internal/handler/reservations.go:69<br>apps/web/src/pages/EquipmentReservationPage.tsx:73 |
<!-- 要約:end -->

## 結果 (抽出)

| 項目 | 結果 |
|---|---|
| ゲート | 5 段すべて pass |
| 受入基準 | 8 / 8 をシナリオが覆う |
| シナリオ | 14 本中 14 本 pass (受入 8、ブラウザ 6) |
| 実装者が決めた前提 | 19 件 (人が承認 2、自動承認 17) |
| 未決の課題 | 4 件 (plugin 3、要求 1) |

## 入口 (抽出)

| 種類 | 名前 |
|---|---|
| API | createReservation (POST /api/reservations)、listEmployees (GET /api/employees)、listEquipment (GET /api/equipment) |
| コマンド | なし |
| 画面 | EquipmentReservation |
| メッセージ | なし |
| 購読イベント | なし |
| 要求 | SPEC-001-01 ([要求仕様書](../../../requirements/requirements.md)) |
| シナリオ | [reserve-equipment.feature](../../../../features/uc/reserve-equipment.feature) |
| 契約 | [contract-slice.json](../../../../contracts/generated/slices/reserve-equipment/contract-slice.json) |

API・コマンド・メッセージは、契約と機能の対応表 (`contracts/uc-index.yaml`) が宣言したものである。実行して観測したものではない。

## どう動くか (案内)

入口からの呼び出しと読み書きは、この記録に載せない。
main に取り込んだ後のコードを as-built-atlas で分析して見る (distillery2 の流れには入らない)。

## 何を守るか (要約)

<!-- 要約: 表 1 つ (| 守ること | 手段 | 根拠 |)。守ること = 原子性 / 競合 / 冪等 / 障害と副作用。手段は 1 行 1 つ (<br> 区切り、各 40 字以内)、根拠はコード位置 -->
<!-- 要約:begin 整合性 -->
| 守ること | 手段 | 根拠 |
|---|---|---|
| 原子性 | 確かめと記録を 1 つの取引にまとめない<br>記録は INSERT の 1 文で行う<br>いない備品と社員は外部キーの違反で止める | apps/api/internal/usecase/reserve_equipment.go:81<br>apps/api/internal/store/store.go:88<br>apps/api/internal/store/store.go:203 |
| 競合 | 記録の前に、重なる予約を読んで判定する<br>重複の最後の砦は DB の排他の制約である<br>デッドロックの記録は 3 回まで出し直す<br>排他の違反の後は、重なる予約を読み直す | apps/api/internal/usecase/reserve_equipment.go:75<br>apps/api/internal/store/store.go:201<br>apps/api/internal/store/store.go:104<br>apps/api/internal/usecase/reserve_equipment.go:84 |
| 冪等 | 同じ社員・備品・開始日・終了日の予約を返す<br>送り直しも 201 と予約の本文を返す<br>画面は送っている間に押されても送らない | apps/api/internal/domain/reservation.go:33<br>apps/api/internal/handler/reservations.go:54<br>apps/web/src/pages/EquipmentReservationPage.tsx:64 |
| 障害と副作用 | DB の待ちは要求ごとに 5 秒で打ち切る<br>業務のエラー以外は INTERNAL_ERROR の 500 にする<br>元のエラーの文はログに出さない<br>画面は API に 1 回だけ送り、自動で送り直さない | apps/api/internal/handler/reservations.go:62<br>apps/api/internal/handler/errors.go:46<br>apps/api/internal/handler/errors.go:44<br>apps/web/src/pages/reserveEquipment.ts:27 |
<!-- 要約:end -->

## 決めたこと (転記)

仕様に書かれておらず、実装者が決めた前提。検証は Verifier の判定、処遇は人レビューの段の結果。

### 人が承認した前提 (2)

| ティア | 分類 | 何を決めたか | 検証 | 場所 |
|---|---|---|---|---|
| api | 永続化 | 確かめと記録を 1 つの取引にしない | **仕様に無い (major)** | reserve_equipment.go:81 |
| api | セキュリティ | 契約テストはテスト用の DB の時だけ書く | **仕様に無い (major)** | support.go:124 |

<details>
<summary>前提の全文</summary>

- **確かめと記録を 1 つの取引にしない** (api): 備品と社員の確かめ・重なりの事前の確認・記録を、1 つの取引にまとめず別々の文で行う。重複は排他の制約、いない備品と社員は外部キーが最後に止め、違反は業務のエラーに変える
- **契約テストはテスト用の DB の時だけ書く** (api): 契約テストは、DB の接続のプールが新しくつなぐたびに (AfterConnect)、接続先を確かめる。DB の名前が _test で終わり、接続先が 127.0.0.1 か ::1 で、DB の置き場がリポの .tmp/test-db/data のクラスタの接続だけをプールに入れる。どれかが違えば、その接続を使わず、書き込まずにテストを落とす

</details>

### 自動承認した前提 (17)

| ティア | 分類 | 何を決めたか | 検証 | 場所 |
|---|---|---|---|---|
| api | データ形式 | 記録した時刻は DB の桁のまま UTC で返す | 仕様に無い (minor) | reservations.go:171 |
| api | 入力検証 | UUID は大文字も受け、小文字にそろえる | 仕様に無い (minor) | reservations.go:124 |
| api | エラー処理 | INTERNAL_ERROR の文言 | 仕様に無い (minor) | errors.go:25 |
| api | エラー処理 | 備品と社員は備品から先に確かめる | 仕様に無い (minor) | reserve_equipment.go:64 |
| api | performance | 重なりの確認で読む予約を SQL で絞る | 仕様に無い (minor) | store.go:60 |
| api | エラー処理 | DB の待ちの 5 秒はハンドラで付ける | 仕様に無い (minor) | reservations.go:20 |
| api | データ形式 | 予約の型に記録した時刻を持たせる | 仕様に無い (minor) | reservation.go:28 |
| api | エラー処理 | デッドロックの記録は 3 回まで出し直す | 仕様に無い (minor) | store.go:108 |
| api | 入力検証 | 読めない Content-Type は受けない | 仕様に無い (minor) | reservations.go:138 |
| web | エラー処理 | code の無い失敗は想定外の失敗として出す | 仕様に無い (minor) | reserveEquipment.ts:23 |
| web | データ形式 | 一覧に無い ID の予約は ID をそのまま出す | 仕様に無い (minor) | reserveEquipment.ts:122 |
| web | エラー処理 | 一覧を読めなければ予約の欄を押せなくする | 仕様に無い (minor) | reserveEquipment.ts:100 |
| web | エラー処理 | 送るたびに前の結果を消し、成立したら欄を空にする | 仕様に無い (minor) | EquipmentReservationPage.tsx:67 |
| web | エラー処理 | 201 の本文を読めなくても成立として出す | 仕様に無い (minor) | reservations.ts:114 |
| web | データ形式 | 名前が重なる社員と備品は名前に ID を添える | 仕様に無い (minor) | reserveEquipment.ts:61 |
| web | エラー処理 | code が読めなければ status で決める | 仕様に無い (minor) | reservations.ts:53 |
| web | エラー処理 | 予期しない失敗は trace_id を添えて出す | 仕様に無い (minor) | reservations.ts:169 |

<details>
<summary>前提の全文</summary>

- **記録した時刻は DB の桁のまま UTC で返す** (api): 応答の created_at は、UTC にした RFC 3339 (末尾 Z) で返す。秒より細かい桁は、DB が持つ桁 (マイクロ秒まで) のまま返し、末尾の 0 は付けない。秒より細かい桁が 0 なら秒までになる (例 2026-11-20T00:00:00Z)。形はハンドラの formatCreatedAt の 1 か所で決める
- **UUID は大文字も受け、小文字にそろえる** (api): 要求の equipment_id と employee_id は、16 進の大文字と小文字のどちらも UUID の形として受け、小文字にそろえて usecase に渡す。送り直しの判定は小文字どうしで比べる
- **INTERNAL_ERROR の文言** (api): INTERNAL_ERROR の title は「システムの中で失敗した」、detail は「要求を処理できなかった。時間をおいてやり直す」にする
- **備品と社員は備品から先に確かめる** (api): 備品と社員がどちらもいないときは UNKNOWN_EQUIPMENT を返す。備品がいるかを先に、社員がいるかを後に確かめる
- **重なりの確認で読む予約を SQL で絞る** (api): 重なりの事前の確認では、同じ備品で start_date <= 終了日 かつ end_date >= 開始日 の予約だけを読み、重なりの判定そのものは usecase が Period.Overlaps で行う
- **DB の待ちの 5 秒はハンドラで付ける** (api): DB の待ちの 5 秒の打ち切りは、3 つの入口のハンドラが要求の context に付け、usecase と store はその context を使う。打ち切りは db_timeout、接続の失敗は db_unavailable、ほかの DB の失敗は db_error のシステムのエラーにする。DB が SQLSTATE を返して接続を断ったとき (パスワードの不一致など) も db_unavailable にし、SQLSTATE も残す (store の wrap)
- **予約の型に記録した時刻を持たせる** (api): domain の Reservation は、決定が挙げる 5 つの項目に加えて、記録した時刻 (CreatedAt) を持つ。送り直しの応答で、成立済みの予約の時刻を返すため
- **デッドロックの記録は 3 回まで出し直す** (api): 予約の記録が DB のデッドロックの検出 (SQLSTATE 40P01) で打ち切られたら、最初の 1 回を含めて 3 回まで同じ記録を出し直す。出し直しで排他の制約の違反 (23P01) になれば、重なる予約を読み直して送り直しなら 201、別の予約との重なりなら RESERVATION_OVERLAP の 409 にする。3 回とも打ち切られたか、DB の待ちの 5 秒を過ぎたら INTERNAL_ERROR の 500 にする
- **読めない Content-Type は受けない** (api): Content-Type のヘッダが、メディアタイプとして読めない形 (引数の書き方が崩れているなど) なら、メディアタイプが application/json で始まっていても VALIDATION_ERROR の 400 にする。読めるかは Go の mime.ParseMediaType で決める
- **code の無い失敗は想定外の失敗として出す** (web): 予約の API が届かなかったときと、201 以外のエラーの本文から code を読めず status でも決まらなかったときは、理由のコードを INTERNAL_ERROR にする。画面には「予約できませんでした」と、もう一度「予約する」を押す案内を出す。自動では送り直さない。欄の値は残すので、同じ内容でそのまま送り直せる。status で code が決まる場合は前提 A-007 による
- **一覧に無い ID の予約は ID をそのまま出す** (web): 成立した予約の ID が、画面を開いたときに読んだ社員と備品の一覧に無ければ、備品名と氏名の代わりに ID の文字をそのまま出す。備品の種類は出さない。一覧に有るときは、契約の説明のとおり一覧の name を出す
- **一覧を読めなければ予約の欄を押せなくする** (web): 社員と備品の一覧のどちらかが 200 の配列で返らなければ、読み込めなかったことを出し、予約の欄とボタンを押せなくする。読み直しのボタンは置かず、画面を開き直してもらう。自動では読み直さない
- **送るたびに前の結果を消し、成立したら欄を空にする** (web): 「予約する」を押したら、応答を待つ前に、前の成立の表示と理由の表示を消す。成立したら、成立した予約を出して欄を空にする。成立しなかったら、理由を出して欄の値を残す
- **201 の本文を読めなくても成立として出す** (web): 予約の API が 201 を返したのに本文を予約として読めなかったときは、不成立にせず成立として出す。読めないとは、JSON でないときと、JSON でも契約の Reservation の必須の項目 (id・equipment_id・employee_id・created_at が文字列、start_date・end_date が契約の日付の形 YYYY-MM-DD (年は 0001〜9999) で暦に実在する日、status が reserved) がそろわないときである。成立した予約の表示は、送った社員・備品・開始日・終了日から作る。名前は、契約の説明のとおり一覧の name と照合する
- **名前が重なる社員と備品は名前に ID を添える** (web): 同じ氏名に見える社員と、同じ種類で同じ名前に見える備品は、選ぶ欄と成立した予約の表示で、名前の後ろに「(ID <社員ID か備品ID>)」を添える。同じに見えるかは、前後の空白を落とし、続く空白 (半角の空白・タブ・改行) を 1 つにまとめて比べる。全角の空白はまとめない。名前が重ならない項目と、並び順はそのままにする。選んだ値は ID のままにする
- **code が読めなければ status で決める** (web): 予約の API のエラーの本文から code を読めたら、それを使う。code が空の文字のときは、読めなかったものとして扱う。読めなかったときだけ、契約がその status に code を 1 つだけ決めているもの (409 は RESERVATION_OVERLAP、400 は VALIDATION_ERROR) をその code にする。422 は code が 3 つあるので status だけでは決めず、前提 A-001 のとおり INTERNAL_ERROR にする
- **予期しない失敗は trace_id を添えて出す** (web): 予約の API の失敗のうち、届かなかったもの、status が 400・409・422 以外のもの、エラーの本文の code を読めなかったもの、201 の本文を予約として読めなかったものを、予期しない失敗として console.error に 1 行出す。出すのは操作 (POST /api/reservations)・status・trace_id・固定の理由だけで、本文の detail・title・氏名は出さない。trace_id は応答のヘッダ X-Request-Id を先に使い、無ければ本文の trace_id、どちらも無ければ「不明」と出す。届かなかったときは応答が無いので、いつも「不明」と出す

</details>

### Verifier が見つけた未申告の判断 (2)

| ティア | 判断 | 場所 |
|---|---|---|
| api | 同じ内容の送り直しで成立済みの予約を返すときは、ログを出さない | reserve_equipment.go:132 |
| web | 社員と備品の一覧は、200 の応答の本文が配列なら、各件の id・name・kind の形を確かめずに、そのまま選ぶための一覧にする | masterData.ts:60 |

## 課題 (抽出 + 要約)

| 種類 | 課題 |
|---|---|
| plugin | 全体の依存図が、載せた範囲と Go の検査を示さない |
| plugin | 記憶に置いた指摘が、未決の課題に数えられない |
| plugin | Scenario Outline の例が、名前で 1 本にまとめられる |
| 要求 | API 単体 92/92 も前の成功の再利用である |

<!-- 要約: 表 1 つ (| 課題 | 背景 | 今の実装 | 対処 | 根拠 |)。課題 1 つ 1 行、セルは 40 字以内、根拠はコード位置 -->
<!-- 要約:begin 課題 -->
| 課題 | 背景 | 今の実装 | 対処 | 根拠 |
|---|---|---|---|---|
| 確かめと記録を 1 つの取引にしない | 検証役が major とした<br>取引の境界が仕様に無い | 確かめ・事前の確認・記録を別々の文で行う<br>重複は排他の制約で止める<br>いない備品と社員は外部キーで止める | 人が承認した前提のまま保つ | apps/api/internal/usecase/reserve_equipment.go:81<br>apps/api/internal/store/store.go:197 |
| 契約テストはテスト用の DB の時だけ書く | 検証役が major とした<br>接続先の守りが仕様に無い | 新しい接続ごとに接続先を確かめる<br>DB の名前が `_test` で終わる接続だけ使う<br>接続先が loopback の接続だけ使う<br>置き場が `.tmp/test-db/data` の接続だけ使う | 人が承認した前提のまま保つ | apps/api/contracttest/support.go:124<br>apps/api/contracttest/support.go:160<br>apps/api/contracttest/support.go:162<br>apps/api/contracttest/support.go:164 |
| 結果が分からない失敗も「予約できませんでした」と出す | 届かなかった失敗は、予約が成立したか分からない<br>入力の誤りの 400 も同じ文になる<br>結果の表の未決の課題は、記憶の指摘を数えない | 届かなかった失敗は INTERNAL_ERROR にする<br>400 は VALIDATION_ERROR にする<br>どちらも、もう一度押す案内の既定の文を出す<br>欄の値を残すので、同じ内容で送り直せる<br>400 は、入力の形の誤りで予約の処理を呼ばない<br>送り直しは成立済みの予約を返す | 基盤で文を足すのを待つ (記憶の指摘)<br>それまで 400 は、入力を直して送り直す<br>届かなかったときは、同じ内容で送り直す<br>初回が成立済みなら、その予約が返る<br>初回が届かず空いていれば、送り直しで成立する | apps/web/src/api/reservations.ts:156<br>apps/web/src/api/reservations.ts:54<br>apps/web/src/pages/reserveEquipment.ts:23<br>apps/web/src/pages/reserveEquipment.ts:49<br>apps/api/internal/usecase/reserve_equipment.go:111<br>apps/api/internal/handler/reservations.go:57<br>apps/api/internal/usecase/reserve_equipment.go:81<br>.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md:13 |
| 予約の画面にかかわる受入基準 4 件が、どの UC にも無い | 受入基準 8 / 8 は SPEC-001-01 の 8 件だけの数<br>未割当: 画面の予約が通知の一覧に含まれる<br>未割当: 登録の操作をせずに選べる<br>未割当: ログインを求められずに予約できる<br>未割当: 社員 30 人と備品 50 点を選べる | この UC のシナリオは、4 件を覆わない<br>4 件に受入のタグを付けていない | 要求で、4 件を UC に割り当てる (記憶の指摘)<br>通知の一覧の 1 件は 2 つの UC に割り当てる | docs/requirements/use-cases.yaml:9<br>.distillery/runs/reserve-equipment/handoff/scenario-20261126T013439Z.yaml:8<br>.distillery/runs/reserve-equipment/handoff/scenario-20261126T013439Z.yaml:12<br>.agents/memory/upstream-notes/20261126_013901_scenario_10fdd40e-scenario-20261126T013439Z_structure-criteria-unassigned.md:13 |
| 同じ内容の送り直しを成立とする例外が、要求に無い | 要求は、期間が重なる予約を受け付けない<br>要求と受入基準に、送り直しの例外が無い<br>シナリオは送り直しを書かずに保留した | 同じ内容の予約が成立済みなら、それを返す<br>送り直しは 201 を返し、予約は増えない | 要求に例外と受入基準を足す (記憶の指摘)<br>それまで、送り直しの期待結果は 201 とする | apps/api/internal/domain/reservation.go:33<br>apps/api/internal/usecase/reserve_equipment.go:111<br>.distillery/runs/reserve-equipment/handoff/scenario-20261126T013439Z.yaml:30 |
| 同じ名前の社員と備品を見分ける項目が、要求に無い | 社員と備品に、照らし合わせる番号が無い<br>利用者は、添えた ID と実物を照らせない | 名前が同じに見えるときだけ、名前に ID を添える | 社員番号と管理番号を持つかを要求で決める (記憶の指摘)<br>それまで ID を添える表示を保つ | apps/web/src/pages/reserveEquipment.ts:75<br>.agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_same-name-identifier.md:13 |
| 契約テスト 22/22 は、前の成功の再利用である | 最終ゲートの契約テストは (cached) だった<br>契約のまとめだけの変更では、再実行されない | 移行ファイルを読むので、その変更では再実行する | 決定でコマンドに `-count=1` を足す (記憶の指摘)<br>人は、次の機能の入口で直すと決めた | apps/api/contracttest/support.go:185<br>.agents/memory/upstream-notes/20261126_042458_refute_a6d9fdab-refute-implementation-api-20261126T041249Z_contract-bundle-cache.md:13<br>.distillery/runs/reserve-equipment/decisions.jsonl:65 |
| API 単体 92/92 も、前の成功の再利用である | 最終ゲートの 4 つのパッケージは (cached) だった<br>証跡の 92/92 は、再利用を示さない | 単体のコマンドに `-count=1` が無い<br>前日と翌日の単体テストは、実行日で日付を決める<br>キャッシュは、実行日の違いでは再実行しない | 決定で単体のコマンドに `-count=1` を足す<br>それまで 92/92 を最終ゲートの日の確かめにしない | .distillery/config.yaml:31<br>apps/api/internal/usecase/reserve_equipment_test.go:100<br>.distillery/runs/reserve-equipment/reports/gates.json:139 |
| シナリオ 14 本は、名前でまとめた数である | 結果と付録は、例を名前ごとに 1 本にまとめる<br>例ごとの成否を、付録から照らせない | 定義は 14 本で、例に展開すると 18 件になる<br>重なる期間の境界は 4 例ある<br>重ならない期間は 2 例ある<br>UC のゲートは 18 件すべて pass だった | 抽出を直す (道具への課題) | features/uc/reserve-equipment.feature:77<br>features/uc/reserve-equipment.feature:83<br>features/uc/reserve-equipment.feature:96<br>features/uc/reserve-equipment.feature:103 |
| 全体の依存図は、Web の import だけを載せる | 依存図に apps/api の依存が無い<br>図の説明に、載せた範囲が無い | api の app は internal の 3 つのパッケージを読む<br>Go の依存の向きは archcheck が検査する<br>最終ゲートの archcheck は違反なしだった | 抽出を直す (道具への課題) | apps/api/internal/app/app.go:10<br>docs/as-built/_system/dependency-graph.md:5 |
<!-- 要約:end -->

## 証跡 (抽出)

ゲート: static pass / unit pass / contract pass / uc-bdd pass / acceptance pass

| ティア | 単体 (pass/total) | 契約 (pass/total) |
|---|---|---|
| web | 58/58 | - |
| api | 92/92 | 22/22 |

受入基準の対応:

| 基準 | 内容 | シナリオ (結果) |
|---|---|---|
| SPEC-001-01-1 | Given 備品「プロジェクターA」に予約が無い<br>When 社員が社員・プロジェクターA・開始日 2026-12-01・終了日 2026-12-03 を指定して予約する<br>Then 予約が成立し、成立した予約の備品・社員・開始日・終了日が画面に表示される | 予約が無い備品を予約すると、成立した予約が画面に表示される (passed) |
| SPEC-001-01-2 | Given 登録済みの貸出予約は、プロジェクターAの 2026-12-01 から 2026-12-03 の 1 件だけである<br>When 別の社員がプロジェクターAを 2026-12-03 から 2026-12-05 で予約する<br>Then 期間が重なるため予約は受け付けられず、重なる予約があることが画面に表示される | 登録済みの予約の終了日に始まる予約は、期間が重なるため受け付けない (passed) |
| SPEC-001-01-3 | Given 登録済みの貸出予約は、プロジェクターAの 2026-12-01 から 2026-12-03 の 1 件だけである<br>When 社員がプロジェクターAを 2026-12-04 から 2026-12-05 で予約する<br>Then 期間が重ならないため予約が成立する | 登録済みの予約の終了日の翌日に始まる予約は、期間が重ならないため成立する (passed) |
| SPEC-001-01-4 | Given 登録済みの貸出予約は、プロジェクターAの 2026-12-01 から 2026-12-03 の 1 件だけである<br>When 社員がカメラBを 2026-12-01 から 2026-12-03 で予約する<br>Then 備品が異なるため予約が成立する | 備品が異なれば、同じ期間でも予約が成立する (passed) |
| SPEC-001-01-5 | Given 登録済みの貸出予約が 1 件も無い<br>When 2 人の社員が同時にプロジェクターAを 2026-12-01 から 2026-12-03 で予約する<br>Then 予約は 1 件だけ成立し、もう 1 人には重なる予約があることが画面に表示され、記録される予約は 1 件だけである | 予約が無い備品に同時に届いた、期間の重なる 2 件の申込みは、1 件だけ成立する (passed) |
| SPEC-001-01-6 | Given 登録済みの貸出予約は、プロジェクターAの 2026-12-01 から 2026-12-03 の 1 件だけである<br>When 別の 2 人の社員が同時にプロジェクターAを 2026-12-01 から 2026-12-03 で予約する<br>Then どちらの予約も成立せず、2 人とも重なる予約があることが画面に表示され、記録される予約は元の 1 件だけである | 登録済みの予約と重なる、同時に届いた 2 件の申込みは、どちらも成立しない (passed) |
| SPEC-001-01-7 | Given 今日は 2026-12-02 で、登録済みの貸出予約が 1 件も無い<br>When 社員がプロジェクターAを 2026-12-01 から 2026-12-03 で予約する<br>Then 開始日が今日より前の日でも予約が成立する | 開始日が今日より前の日でも、予約が成立する (passed) |
| SPEC-001-01-8 | Given 予約画面を開いている<br>When 社員が終了日を開始日より前の日にして予約する<br>Then 予約は受け付けられず、期間の指定が誤っていることが画面に表示される | 終了日が開始日より前の日の予約は、期間の指定の誤りとして受け付けない (passed) |

## 付録 (抽出)

<details>
<summary>変更ファイル (124)</summary>

- api (25)
  - apps/api/contracttest/createReservation_test.go
  - apps/api/contracttest/fixtures.go
  - apps/api/contracttest/jsonschema_test.go
  - apps/api/contracttest/listEmployees_test.go
  - apps/api/contracttest/listEquipment_test.go
  - apps/api/contracttest/openapi_test.go
  - apps/api/contracttest/operation_examples_test.go
  - apps/api/contracttest/support.go
  - apps/api/internal/app/app.go
  - apps/api/internal/domain/error.go
  - apps/api/internal/domain/period.go
  - apps/api/internal/domain/period_test.go
  - apps/api/internal/domain/reservation.go
  - apps/api/internal/domain/reservation_test.go
  - apps/api/internal/handler/choices.go
  - apps/api/internal/handler/choices_test.go
  - apps/api/internal/handler/errors.go
  - apps/api/internal/handler/reservations.go
  - apps/api/internal/handler/reservations_media_test.go
  - apps/api/internal/handler/reservations_test.go
  - apps/api/internal/store/store.go
  - apps/api/internal/store/store_test.go
  - apps/api/internal/usecase/list_choices.go
  - apps/api/internal/usecase/reserve_equipment.go
  - apps/api/internal/usecase/reserve_equipment_test.go
- web (9)
  - apps/web/src/api/masterData.test.ts
  - apps/web/src/api/masterData.ts
  - apps/web/src/api/reservations.test.ts
  - apps/web/src/api/reservations.ts
  - apps/web/src/pages/EquipmentReservationPage.test.tsx
  - apps/web/src/pages/EquipmentReservationPage.tsx
  - apps/web/src/pages/reserveEquipment.test.ts
  - apps/web/src/pages/reserveEquipment.ts
  - apps/web/src/routes.tsx
- その他 (90)
  - .agents/memory/upstream-notes/20261126_013901_scenario_10fdd40e-scenario-20261126T013439Z_structure-criteria-unassigned.md
  - .agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_reservation-messages-validation.md
  - .agents/memory/upstream-notes/20261126_042130_refute_175f39a1-refute-implementation-web-20261126T041249Z_same-name-identifier.md
  - .agents/memory/upstream-notes/20261126_042458_refute_a6d9fdab-refute-implementation-api-20261126T041249Z_contract-bundle-cache.md
  - .distillery/distillery2.lock.json
  - .distillery/runs/reserve-equipment/attempt-1/assumptions.api.yaml
  - .distillery/runs/reserve-equipment/attempt-1/assumptions.web.yaml
  - .distillery/runs/reserve-equipment/attempt-2/assumptions.api.yaml
  - .distillery/runs/reserve-equipment/attempt-2/assumptions.web.yaml
  - .distillery/runs/reserve-equipment/attempt-2/attempt.json
  - .distillery/runs/reserve-equipment/attempt-2/findings.api.yaml
  - .distillery/runs/reserve-equipment/attempt-2/findings.web.yaml
  - .distillery/runs/reserve-equipment/decisions.jsonl
  - .distillery/runs/reserve-equipment/events.jsonl
  - .distillery/runs/reserve-equipment/handoff/contract-20261126T014349Z.yaml
  - .distillery/runs/reserve-equipment/handoff/contract-20261126T022251Z.yaml
  - .distillery/runs/reserve-equipment/handoff/contract-20261126T042943Z.yaml
  - .distillery/runs/reserve-equipment/handoff/integrate-20261126T035622Z.yaml
  - .distillery/runs/reserve-equipment/handoff/integrate-20261126T045103Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-contract-20261126T015256Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-contract-20261126T022742Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-contract-20261126T043818Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-implementation-api-20261126T041249Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-implementation-api-20261126T050336Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-implementation-web-20261126T041249Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-implementation-web-20261126T050336Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-implementation-web-20261126T052002Z.yaml
  - .distillery/runs/reserve-equipment/handoff/refute-scenario-20261126T014113Z.yaml
  - .distillery/runs/reserve-equipment/handoff/scaffold-20261126T015819Z.yaml
  - .distillery/runs/reserve-equipment/handoff/scaffold-20261126T023140Z.yaml
  - .distillery/runs/reserve-equipment/handoff/scaffold-20261126T044210Z.yaml
  - .distillery/runs/reserve-equipment/handoff/scenario-20261126T013439Z.yaml
  - .distillery/runs/reserve-equipment/handoff/tier-api-20261126T021058Z.yaml
  - .distillery/runs/reserve-equipment/handoff/tier-api-20261126T023426Z.yaml
  - .distillery/runs/reserve-equipment/handoff/tier-api-20261126T044552Z.yaml
  - .distillery/runs/reserve-equipment/handoff/tier-web-20261126T021058Z.yaml
  - .distillery/runs/reserve-equipment/handoff/tier-web-20261126T023426Z.yaml
  - .distillery/runs/reserve-equipment/handoff/tier-web-20261126T044552Z.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_022224_contract.done.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_022224_scaffold.done.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_042505_contract-gate.done.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_042505_contract.done.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_042505_integrate.done.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_042505_scaffold.done.yaml
  - .distillery/runs/reserve-equipment/invalidated/20261126_042505_tier.done.yaml
  - .distillery/runs/reserve-equipment/issues/consumed/20261126_022214_contract-gate-format_reserve-equipment.md
  - .distillery/runs/reserve-equipment/issues/consumed/20261126_042458_refute_refute-implementation-api-20261126T041249Z_date-year-zero.md
  - .distillery/runs/reserve-equipment/issues/consumed/20261126_042458_refute_refute-implementation-api-20261126T041249Z_request-body-limits.md
  - .distillery/runs/reserve-equipment/reviews/contract/1/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/contract/1/prompt-round2.md
  - .distillery/runs/reserve-equipment/reviews/contract/1/round1.md
  - .distillery/runs/reserve-equipment/reviews/contract/1/round2.md
  - .distillery/runs/reserve-equipment/reviews/contract/2/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/contract/2/round1.md
  - .distillery/runs/reserve-equipment/reviews/contract/3/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/contract/3/round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-api/1/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-api/1/round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-api/2/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-api/2/prompt-round2.md
  - .distillery/runs/reserve-equipment/reviews/implementation-api/2/round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-api/2/round2.md
  - .distillery/runs/reserve-equipment/reviews/implementation-web/1/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-web/1/round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-web/2/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-web/2/prompt-round2.md
  - .distillery/runs/reserve-equipment/reviews/implementation-web/2/round1.md
  - .distillery/runs/reserve-equipment/reviews/implementation-web/2/round2.md
  - .distillery/runs/reserve-equipment/reviews/scenario/1/prompt-round1.md
  - .distillery/runs/reserve-equipment/reviews/scenario/1/round1.md
  - .distillery/runs/reserve-equipment/stages/contract-gate.done.yaml
  - .distillery/runs/reserve-equipment/stages/contract.done.yaml
  - .distillery/runs/reserve-equipment/stages/integrate.done.yaml
  - .distillery/runs/reserve-equipment/stages/review.done.yaml
  - .distillery/runs/reserve-equipment/stages/scaffold.done.yaml
  - .distillery/runs/reserve-equipment/stages/scenario.done.yaml
  - .distillery/runs/reserve-equipment/stages/tier.done.yaml
  - .distillery/runs/reserve-equipment/stages/verify.done.yaml
  - contracts/generated/openapi.bundle.yaml
  - contracts/generated/slices/reserve-equipment/contract-slice.json
  - contracts/generated/slices/reserve-equipment/rdb-slice.yaml
  - contracts/openapi/openapi.yaml
  - contracts/uc-index.yaml
  - docs/README.md
  - docs/feedback/20261126_011059_refute_refute-foundation-20261126T005416Z_acceptance-places-uc-features.md
  - docs/feedback/README.md
  - docs/requirements/use-cases.yaml
  - features/step_definitions/reserve-equipment.steps.js
  - features/uc/reserve-equipment.feature
  - scripts/check.mjs

</details>

<details>
<summary>シナリオの実行結果 (14)</summary>

| シナリオ | 種別 | 結果 | 時間 (ms) |
|---|---|---|---|
| 予約が無い備品に同時に届いた、期間の重なる 2 件の申込みは、1 件だけ成立する | 受入・ブラウザ | passed | 1178 |
| 予約が無い備品を予約すると、成立した予約が画面に表示される | 受入・ブラウザ | passed | 2883 |
| 備品が異なれば、同じ期間でも予約が成立する | 受入 | passed | 655 |
| 同じ種類の別の備品なら、同じ期間でも予約が成立する | UC | passed | 656 |
| 同時に届いた 2 件のうち、登録済みの予約と重なる申込みだけを受け付けない | UC | passed | 676 |
| 期間の指定の誤りは、重なりより先に確かめる | UC | passed | 635 |
| 登録済みの予約と 1 日でも重なる期間は、受け付けない | UC | passed | 652 |
| 登録済みの予約と 1 日も重ならない期間は、同じ備品でも予約が成立する | UC | passed | 667 |
| 登録済みの予約と重なる、同時に届いた 2 件の申込みは、どちらも成立しない | 受入・ブラウザ | passed | 1149 |
| 登録済みの予約の終了日に始まる予約は、期間が重なるため受け付けない | 受入・ブラウザ | passed | 1046 |
| 登録済みの予約の終了日の翌日に始まる予約は、期間が重ならないため成立する | 受入 | passed | 605 |
| 終了日が開始日より前の日の予約は、期間の指定の誤りとして受け付けない | 受入・ブラウザ | passed | 983 |
| 開始日が今日より前の日でも、予約が成立する | 受入・ブラウザ | passed | 967 |
| 開始日と終了日が同じ日の予約は、1 日の期間として成立する | UC | passed | 670 |

</details>

<details>
<summary>生成情報</summary>

- 上流: requirements@1922bda adr@587d8f6 contracts@d8266a6
- コード: cbd5757
- 生成日時: 2026-11-26T05:34:32.069Z / 実行試行: 2
- モデル: 実装 claude-opus-5-5 / 検証 claude-opus-5-5 / オーケストレータ claude-opus-5-5
- 凡例: (抽出) はスクリプトが生成、(要約) は LLM がコード位置を根拠に書く、(転記) は実行記録からの写し、(案内) は別の道具で見るものの案内

</details>
