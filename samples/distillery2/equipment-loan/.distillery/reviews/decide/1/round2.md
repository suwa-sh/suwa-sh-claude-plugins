## (1) 観点サマリ表

| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | 要求との縦の整合 | FAIL | 指摘 1〜4 | 受入基準20件、RDRA、決定記録を照合した。再送時の表示と過去日の受入にずれが残り、一覧再取得と時間外監視の修正にも条件の食い違いがある。 |
| P2 | ADR どうしの横の整合 | CONCERN | 指摘 5 | API のビルド先、認証と業務判定の区別、同時再送の判定順は整合した。システムエラーのログに残す項目だけは、2つの rules で範囲が異なる。 |
| P3 | 決めずに残した点 | CONCERN | 指摘 6 | 通知時刻、許容停止時間、災害対策、既存予約の再入力担当は個別に問われている。再入力と新規受付のどちらを先に行うかは確認事項にない。 |

`contracts/`、`features/`、`docs/foundation/conventions.md` は現時点で存在しないため、受入の照合には `docs/requirements/` の基準と ADR のテスト方針を用いた。

## (2) 指摘

### 指摘 1

- **perspective**: P1
- **対象**: [ADR 0014 の受入例](<repo>/docs/adr/0014-idempotency-and-retry.md:59)、[RDRA の予約期間の重なり判定](<repo>/docs/requirements/rdra/条件.tsv:2)
- **severity**: medium
- **claim**: 同じ社員が同じ備品・期間を再送した場合、要求と ADR は今も別の画面表示を求めている。前回指摘 2 は要求側への反映が残る。
- **evidence**: ADR に追加した例は、成立済みの予約を `201` で返し、画面に成立を表示する。RDRA は登録済み予約と重なれば重複を表示すると定め、4項目が一致する場合の例外を持たない。要求側への反映は既に `open` で記録されている。[上流への既存指摘](<repo>/.agents/memory/upstream-notes/20261125_233152_decide_4beb9a86-decide-20261125T231409Z_resend-acceptance.md:9)
- **why_raised**: 最初の応答が届かず社員が再送したとき、受入担当と実装担当で正解とする表示が分かれる。保存件数はどちらも1件なので、DB の照合では差を検出できない。
- **suggested_fix**: 既存の上流指摘で、4項目が一致する場合の例外を RDRA と SPEC-001-01 の受入基準に反映する。

### 指摘 2

- **perspective**: P1
- **対象**: [ADR 0006 の過去日テスト](<repo>/docs/adr/0006-testing-strategy.md:40)、[SPEC-001-01 の過去日の受入基準](<repo>/docs/requirements/requirements.yaml:22)
- **severity**: medium
- **claim**: 追加のブラウザテストは実際の過去日を試せるが、そのテストに `@acceptance` を付けない決まりのため、過去日の受入基準単独では前回指摘 3 が残る。
- **evidence**: 受入基準は「今日は 2026-12-02」として12月1日開始の予約を送る。ADR はこの Given を説明として扱い、実行日の前日を送るシナリオを受入基準に結び付けない。[追加シナリオの rule](<repo>/docs/adr/0006-testing-strategy.md:46)
- **why_raised**: たとえば11月26日に受入タグだけで実行すると、12月1日は未来日になる。過去日を拒否する画面でも、その受入基準には合格できる。
- **suggested_fix**: 要求側で Given を「開始日は実行日の前日」にそろえ、追加したブラウザシナリオに当該受入基準の ID を付ける。

### 指摘 3

- **perspective**: P1
- **対象**: [ADR 0014 の一覧再取得 rule](<repo>/docs/adr/0014-idempotency-and-retry.md:27)、[SPEC-002-01 の受入基準](<repo>/docs/requirements/requirements.yaml:58)
- **severity**: medium
- **claim**: 再取得時の例に「新しい予約の開始日が照会日と一致する」という条件が抜けている。「間に予約が成立すれば、同じ日付でも次の応答に入る」は、別の日に始まる予約にも当てはまる書き方になっている。
- **evidence**: SPEC-002-01 は、12月1日開始が2件、12月2日開始が1件あれば、12月1日の照会には2件だけを返すと定める。修正後の rule が挙げる追加条件は、照会の間に予約が成立したことだけである。
- **why_raised**: 12月1日の一覧を取得した後で12月2日開始の予約が成立した場合、通知担当が修正後の例を文字どおり契約テストにすると、12月1日の再照会に翌日分を含めることが合格条件になる。
- **suggested_fix**: 「毎回、照会時点で成立済みで、かつ開始日が指定日と一致する予約だけを返す」と明記する。

### 指摘 4

- **perspective**: P1
- **対象**: [NFR A.1.1.1 運用時間](<repo>/docs/nfr/nfr-grade.yaml:22)、[NFR C.1.1.1 運用監視時間](<repo>/docs/nfr/nfr-grade.yaml:384)
- **severity**: medium
- **claim**: 通知が始業前に来る場合、引き継ぎでは API の稼働時間だけを延ばすが、NFR に従うと監視時間も延びる。
- **evidence**: A.1.1.1 は始業前の照会があれば運用時間を「9時〜翌8:55」以上にするとし、C.1.1.1 は監視時間を A.1.1.1 と同じにすると定める。同じ選択肢の引き継ぎには「夜の監視はしない」とある。[通知時刻の選択肢](<repo>/.distillery/handoff/refute-decide-20261125T233637Z.yaml:43)
- **why_raised**: 通知担当が始業前の照会を回答した時点で、配備担当が夜間監視を用意すべきかどうかが、参照した文書で変わる。
- **suggested_fix**: 時間外通知に対応する場合も監視は9〜17時とする決定なら、C.1.1.1 にその条件を明記する。

### 指摘 5

- **perspective**: P2
- **対象**: [ADR 0011 のシステムエラー rule](<repo>/docs/adr/0011-error-handling.md:25)、[ADR 0012 の必須ログ項目](<repo>/docs/adr/0012-logging.md:14)
- **severity**: medium
- **claim**: 元のエラー文を除く修正で、ADR 0011 はログに `op`・`err_kind`・`sqlstate`「だけを残す」とした。この限定は ADR 0012 が全ログに求める共通項目と両立しない。
- **evidence**: ADR 0012 は `time`・`level`・`msg`・`trace_id`・`handler` を必須とし、`op` などは「失敗の中身」を示す項目としている。ADR 0011 自体も、応答とログに同じ `trace_id` を入れるよう求めている。[ADR 0011 の追跡 ID rule](<repo>/docs/adr/0011-error-handling.md:27)
- **why_raised**: DB 障害時に「だけ」をログ全体へ適用すると、社員に返した `trace_id` から担当者が該当エラーを検索できない。
- **suggested_fix**: ADR 0011 の限定を「共通ログ項目に加えて記録するエラー詳細」に掛ける。`sqlstate` は PostgreSQL がその値を返した場合だけとする。

### 指摘 6

- **perspective**: P3
- **対象**: [NFR D.2.1.1 切替方式](<repo>/docs/nfr/nfr-grade.yaml:640)、[切替時の確認事項](<repo>/docs/adr/_review-summary.md:97)
- **severity**: medium
- **claim**: 既存予約を社員が再入力する案で、再入力が終わるまで新規予約の受付を待つかが未確認である。再入力担当を決めても、共有表で先に約束した枠を守れるかは決まらない。
- **evidence**: 確認事項は、残る予約を社員が画面で入れ直す案と、配備側が一括登録する案を挙げている。新規受付を開く条件はなく、NFR の移行判定基準も「規定なし」である。予約表の排他制約が照合するのは DB に記録済みの予約である。[移行判定基準](<repo>/docs/nfr/nfr-grade.yaml:716)・[ADR 0004 の排他制約](<repo>/docs/adr/0004-datastore-and-migrations.md:58)
- **why_raised**: 社員 A が共有表の予約を入れ直す前に、社員 B が同じ備品・期間を新規予約すると、B の予約が成立し、先に約束していた A が重複として断られる。
- **suggested_fix**: 手入力案を選ぶ場合は「共有表の既存予約をすべて照合してから新規受付を開くか」を、切替担当への問いに加える。

## (3) below-threshold

- P1 low [NFR B.2.2.1](<repo>/docs/nfr/nfr-grade.yaml:291) は、対象バッチがないと明記しつつ、処理期限に「翌営業日開始まで」を残している。

Codex session ID: 01a2151a-0c98-7ec0-91e3-d697a14b9784
Resume in Codex: codex resume 01a2151a-0c98-7ec0-91e3-d697a14b9784
