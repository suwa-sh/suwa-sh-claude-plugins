## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | 要望との縦の整合 | CONCERN | 指摘 2 | 社員による予約と通知システムによる照会は要求・UC・RDRAにある。一方、原文が例示した備品3種類をRDRAが予約対象の制限にしている。 |
| P2 | UC の抜け | PASS | — | 予約を成立させるUCと、成立した予約を開始日で探すUCがある。拒否時は予約が作られず、一覧取得でも状態は変わらない。 |
| P3 | USDM と RDRA の横の整合 | FAIL | 指摘 3、4 | 通知システムがAPIを呼ぶという仕様に対し、RDRAの図では照会の矢印と、取得して社員に知らせる業務の順序が逆に読める。 |
| P4 | 受入基準の確かめやすさ | FAIL | 指摘 1、5、6、7 | 全15件を確認した。同時予約の成否、正常系の事前条件、単一UCで検証できる範囲、想定規模での合否に問題がある。 |
| P5 | 決定との食い違い | PASS | — | `docs/adr/` と `docs/rules/` は説明用READMEのみで、`docs/foundation/conventions.md` もない。全15件について照合先となる既存の決定はない。 |

## (2) 指摘

### 指摘 1

- **perspective**: P4
- **対象**: [requirements.yaml:16](<repo>/docs/requirements/requirements.yaml:16)（SPEC-001-01）
- **severity**: high
- **claim**: 空いている同じ備品を2人が同時に予約したとき、成立してよい件数が受入基準にない。
- **evidence**: 16行目は予約がない備品への1件の申込み、17行目は先の予約が既にある場合の拒否を扱う。5件の受入基準に、2件の申込みが重なって処理される条件はない。
- **why_raised**: 2人がどちらも空きと判定され、両方に成立と表示される実装でも、記載の5件には合格できる。その場合、要望の発端である当日の取り合いが残る。
- **suggested_fix**: 予約のない同一備品・同一期間へ2人が同時に申し込む例を加え、成立は1件、もう1人には重複を表示し、記録される予約も1件と定める。

### 指摘 2

- **perspective**: P1
- **対象**: [情報.tsv:3](<repo>/docs/requirements/rdra/情報.tsv:3)、[_review-summary.md:49](<repo>/docs/requirements/_review-summary.md:49)
- **severity**: medium
- **claim**: 原文にある備品の例が、RDRAでは選択可能な種類の全件として定義されている。
- **evidence**: 原文は「プロジェクター、検証用の端末、カメラ**など**」とする。情報モデルは3種類の「いずれかを持つ」、確認資料も「3つです」と明記する。[要望の原文:3](<repo>/docs/input/要望-20261126.md:3)
- **why_raised**: あらかじめ用意された備品に別の種類が含まれる場合、その備品を正しい種類で表現できず、社員の予約対象から外れる。
- **suggested_fix**: 3種類を例示として扱い、事前登録された備品には種類を問わず同じ予約規則を適用すると記す。

### 指摘 3

- **perspective**: P3
- **対象**: [04_UC複合図.md:54](<repo>/docs/requirements/rdra/views/04_UC複合図.md:54)、[01_システムコンテキスト.md:17](<repo>/docs/requirements/rdra/views/01_システムコンテキスト.md:17)
- **severity**: medium
- **claim**: 「日付指定の貸出開始予約照会」の矢印が通知システムに向いており、仕様と逆の側が照会を始めるように読める。
- **evidence**: SPEC-002-01では部署チャット通知が日付を指定してAPIを呼ぶ。UC複合図の54–55行は「一覧取得UC → 日付指定の貸出開始予約照会 → 部署チャット通知」と描く。同図62行の説明は通知側を呼び出し元としている。[requirements.yaml:53](<repo>/docs/requirements/requirements.yaml:53)
- **why_raised**: 連携担当者が図を基に呼び出し元を決めると、予約システムから通知側へ送信する設計になり、既存の通知システムが必要な日に一覧を取りに行けない。
- **suggested_fix**: 照会の矢印を「部署チャット通知 → 日付指定の照会 → 一覧取得UC」とし、応答も描く場合は「予約一覧」とラベルを付ける。

### 指摘 4

- **perspective**: P3
- **対象**: [BUC.tsv:8](<repo>/docs/requirements/rdra/BUC.tsv:8)、[03_業務フロー.md:35](<repo>/docs/requirements/rdra/views/03_業務フロー.md:35)
- **severity**: medium
- **claim**: 業務フローでは、社員がチャットで予約を知った後に、通知システムがその予約を取得する順序になっている。
- **evidence**: REQ-002の取得目的は、貸出開始の予約をチャットで知らせること。BUCの8–9行は「チャットで知る」「予約を取得する」の順で、`先`・`次` は空欄。生成図の38行はこの行順で前者から後者に矢印を引いている。[requirements.yaml:49](<repo>/docs/requirements/requirements.yaml:49)
- **why_raised**: 通知担当者がこの業務フローを使うと、社員に知らせるための予約一覧が、どの時点で手に入っているべきかを逆に読み取る。
- **suggested_fix**: BUCに「指定日の予約を取得する → 社員がチャットで知る」の前後関係を明記し、生成図でも同じ順序を確認する。

### 指摘 5

- **perspective**: P4
- **対象**: [requirements.yaml:18](<repo>/docs/requirements/requirements.yaml:18)（SPEC-001-01の第3・第4基準）
- **severity**: medium
- **claim**: 予約の成立を期待する2件で、対象の備品・期間が空いていることを事前条件から確定できない。
- **evidence**: 19行目のGivenはプロジェクターAの予約だけを指定し、Whenで予約するカメラBの空き状況を指定していない。18行目も、12月1–3日の予約があることだけを指定し、同じ備品の12月4–5日に別の予約がある場合を除いていない。
- **why_raised**: たとえばカメラBにも同期間の予約があれば、Givenは成立するが、正しい結果は拒否になる。受入担当者が使う既存データによって合否が逆転する。
- **suggested_fix**: 両例のGivenを「登録済みの貸出予約は、プロジェクターAの12月1–3日の1件だけ」とすれば、備品の違いと期間の違いをそれぞれ単独で検証できる。

### 指摘 6

- **perspective**: P4
- **対象**: [requirements.yaml:80](<repo>/docs/requirements/requirements.yaml:80)（SPEC-003-01・02・03・06）
- **severity**: medium
- **claim**: 構成や開発手順の確認が業務の受入基準に含まれ、1つのUCを実行しても合否を確定できない。
- **evidence**: 80・96・120行目の確認対象は、それぞれ画面ティア数、PostgreSQLへの格納、ローカルでのmain取り込み。88行目はGoのAPIティア数に加え、予約画面と通知システムの両方が同一APIを呼ぶことを、1件のThenで求める。[requirements.yaml:88](<repo>/docs/requirements/requirements.yaml:88)
- **why_raised**: 予約画面を検証する担当者は、予約に成功しても通知側の接続先やmainへの取り込み方式を観測できず、そのUCの受入を完了できない。
- **suggested_fix**: ティア数・言語・保存先・取り込み方式は構成や手順の確認項目に残す。共通APIの利用は、画面予約と通知側の照会で各々の呼び出しを確かめ、両者の接続先が同一かを構成確認で照合する。

### 指摘 7

- **perspective**: P4
- **対象**: [requirements.yaml:128](<repo>/docs/requirements/requirements.yaml:128)（SPEC-003-07）
- **severity**: medium
- **claim**: 社員30人・備品50点という条件は具体的だが、「性能と容量の水準が選ばれる」には受入の合否を決める結果がない。
- **evidence**: Whenは「非機能の要求を決める」、Thenは「水準が選ばれる」であり、この規模で実行する操作も、その操作に期待する結果も指定していない。原文が示しているのは想定人数と備品数である。[要望の原文:9](<repo>/docs/input/要望-20261126.md:9)
- **why_raised**: 受入担当者は30人・50点のデータを用意しても、何を実行し、どの結果なら合格とするかを判断できない。
- **suggested_fix**: 30人・50点は利用規模の前提として保持する。その規模での動作を受入対象にするなら、たとえば「事前登録した30人・50点から対象を選び、空いている期間の予約が成立する」と、予約UCで観測できる結果を書く。

## (3) below-threshold

- P1 low [use-cases.yaml:26](<repo>/docs/requirements/use-cases.yaml:26) の一覧取得UCには外部の呼び出し元が直接記載されず、部署チャット通知が利用することはリンク先の仕様と確認用UC表で分かる。
- P3 low [アクター.tsv:2](<repo>/docs/requirements/rdra/アクター.tsv:2) の「自分を選んで」は、USDMの「予約する社員を選ぶ」より意味が狭く、本人限定の業務ルールにも読める。
- P4 low [requirements.yaml:56](<repo>/docs/requirements/requirements.yaml:56) の「開始日が11/30から12/2まで」は開始日の範囲にも読めるため、「開始日が11/30、終了日が12/2」と書くとテストデータが一意になる。

Codex session ID: 01a214ea-39f1-7812-b18c-dd8797dcd84d
Resume in Codex: codex resume 01a214ea-39f1-7812-b18c-dd8797dcd84d
