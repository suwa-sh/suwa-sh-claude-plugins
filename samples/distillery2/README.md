# distillery2 サンプル

サンプルは 3 つある。いまの版の作り (ルールと検査を持ち、実装は担当に任せる) で作ったのは `equipment-loan/` だけである。

| サンプル | 題材 | 版 | 入口 |
|---|---|---|---|
| `equipment-loan/` | 備品の貸出の予約 (画面 TypeScript + API Go + PostgreSQL。UC 1 件が main マージ) | 0.5.0 (開発中の作業ブランチ) | [`equipment-loan/docs/README.md`](equipment-loan/docs/README.md) |
| `room-booking/` | 会議室の予約 (UC 2 件が main マージ) | 0.3.0 (開発中の作業ツリー) | [`room-booking/docs/README.md`](room-booking/docs/README.md) |
| `library-loan/` | 図書館の貸出・返却 (UC 2 件) | 0.1.13 / 0.1.16 | [`library-loan/docs/README.md`](library-loan/docs/README.md) |

## equipment-loan (備品の貸出の予約、0.5.0)

0.5.0 の開発中に、作業ブランチの写しを `claude -p --plugin-dir` で読んで実走した結果 (`mode=auto`、進行役・担当・検証のモデルは claude-opus-5-5、取り込みの方式は `local`)。要望は [`equipment-loan/docs/input/`](equipment-loan/docs/input/)。
言語が混ざる構成 (画面は TypeScript、API は Go) で、テストの土台・契約テスト・移行ファイルは、決定の記録に従って担当が書いている (プラグインは生成しない)。

| ディレクトリ | 内容 |
|---|---|
| `equipment-loan/docs/` | README、要求、非機能グレード表、ADR 14 件と C4 図、開発ルール、基盤の決めごと、画面一覧と画面の写真、as-built (1 UC と全体横断)、課題ファイル (`feedback/`) |
| `equipment-loan/contracts/` | 契約の正本 (OpenAPI / DB) と生成物 |
| `equipment-loan/features/` | 「備品の貸出を予約する」(14 シナリオ。例の展開で 18 本が回る。受入基準に結び付くものは 8 本)、基盤の見本のシナリオ、step 定義、support |
| `equipment-loan/apps/`, `packages/` | 実装 (`apps/web`・`apps/api`)、画面部品 |
| `equipment-loan/scripts/`, `.githooks/`, `.github/` | 機械チェックの一括実行、テスト用の DB、commit hook、CI の定義 |
| `equipment-loan/.distillery/` | 実行設定、UC の実行状態 (`runs/`)、決めたことの記録、レビュー、引き継ぎ |
| `equipment-loan/.agents/`, `AGENTS.md`, `.claude/`, `.codex/` | mid-harness (toolbox) が展開した構成。エージェントの記憶 `.agents/memory/` に、直さなくても進められた前の段への指摘 13 件 (`upstream-notes/`) が残る |

| 項目 | 値 |
|---|---|
| main に入った UC | 1 件 (備品の貸出を予約する)。2 つ目 (貸出開始の予約一覧を取得する) は未着手 |
| かかった時間 | 起動 8 回・約 6 時間 25 分 (要求 30 分・決定 42 分・基盤 91 分・機能 約 3 時間 40 分。上限で止めた 2 回の中断を含む) |
| 人に返した回数 | 確認ページ 5 回 (要求の承認、決定の事実 4 問、基盤の承認、実装のレビューの 2 問、人のレビュー) |
| 前の段 (決定・基盤) の直し | 0 回。前の段への課題は、どれも「直さなくても進める」扱いで記憶に置かれた |
| 機能の中の巻き戻し | 2 回 (契約のファイルの整形の落ち、実装のレビューから出た契約の課題) |
| 取り込みの後の検査 | main を別の場所へ clone して `node scripts/check.mjs --mode ci` が 24 pass / 0 fail |
| 残っている課題ファイル | `docs/feedback/` の 8 件 (要求への課題 1 件と、回避して続けたプラグインの課題 7 件。未対応のまま載せている) |

実走の途中で、プラグインの不具合 (一括チェックが、機能のシナリオのファイルに置いた受入を数えない) を直した版に取り替えている。機能の commit に、一括チェックを作り直した跡がある。

含めていないもの: `package-lock.json`、git の履歴、git 管理外の生成物 (`runs/*/reports`、`logs/`、テスト用の DB)。
`.gitignore` は `_gitignore` に名前を変え、パスは `<repo>`・`<harness>`・`~` に置き換えている。

## room-booking (会議室の予約、0.3.0)

0.3.0 の開発中に、作業ツリーを `claude -p --plugin-dir` で読んで直しながら実走した結果 (`mode=recommend`、モデルは claude-opus-5-5)。要望は [`room-booking/docs/input/`](room-booking/docs/input/)。
上流の不足を見つけて直し、止めた機能を写し直して続けた跡 (ADR の追加・決めたことの記録・レビュー・引き継ぎ) がそのまま残っている。

| ディレクトリ | 内容 |
|---|---|
| `room-booking/docs/` | README、要求、非機能グレード表、ADR 23 件 (最初の 12 件 + 後から決定の差分で足した 11 件) と C4 図、開発ルール、画面一覧、as-built (2 UC と全体横断)、課題ファイル (`feedback/`) |
| `room-booking/contracts/` | 契約の正本 (OpenAPI / DB) と生成物 |
| `room-booking/features/` | 「会議室の空き状況を照会する」(14 シナリオ) と「会議室を予約する」(28 シナリオ)、step 定義、Cucumber の support |
| `room-booking/apps/`, `packages/` | 実装 (backend-api、frontend)、契約の型、画面部品、テスト基盤 |
| `room-booking/scripts/check.mjs`, `.githooks/` | 機械チェックの一括実行と commit hook (0.3.0 で追加) |
| `room-booking/.distillery/` | 実行設定、UC の実行状態 (`runs/`)、決めたことの記録 (`decisions.jsonl`)、レビュー (`reviews/`)、引き継ぎ (`handoff/`) |

| 項目 | 値 |
|---|---|
| main に入った UC | 2 件 (空き状況の照会 → 予約)。3 つ目 (予約の取り消し) は未着手 |
| 1 つ目の UC | 写し直し 3 回。後で決定の追加にともない 2 回開き直して入り直した |
| 2 つ目の UC | 起動 4 回・写し直し 4 回・巻き戻し 1 回。写し直しの上限 (3 回) で 1 度人に返し、原因が別々だったので続けた |
| 残っている課題ファイル | `docs/feedback/` の 8 件 (プラグイン側の課題を含む。未対応のまま載せている) |

0.3.1 で読みやすさを直した後に、次のものを作り直した (実走はし直していない)。

- 開発ルール (`docs/rules/`)・RDRA の図解 (`docs/requirements/rdra/views/`)・入口の文書 (`docs/README.md`): 0.3.1 の生成器で作り直した
- ADR 8 本の題と、RDRA の条件 3 件・バリエーション 1 件の説明: 新しい書き方の決まりに合わせて手で書き直した (中身は変えていない)。実装中の記録 (`.distillery/`) には元の題が残る
- 画面の写真 (`docs/design/screenshots/`、77 枚): 入口の文書の「画面」の節から見られるように足した

含めていないもの: Storybook アプリ (`docs/design/storybook-app/`)、`package-lock.json`、写し直しの前の実行状態の退避 (`.distillery/archive/`)、git 管理外の生成物 (`runs/*/reports`・`traces`、`logs/`)。
`.gitignore` は `_gitignore` に名前を変え、パスは `<repo>` と `~` に置き換えている。git 履歴を含まないコピーである点は library-loan と同じ (末尾の「注意」)。

## library-loan (図書館の貸出・返却、0.1.13 / 0.1.16)

`distillery2` を、図書館蔵書管理システムの要望 (`samples/distillery/pipeline/input/初期要望.txt` と同じ) に対して
headless (`claude -p`) で実走した結果。要求 → 決定 → 基盤 → UC の縦切りまでは 0.1.13、2 つ目の UC (返却を登録する) の縦切りは 0.1.16。
入口は [`library-loan/docs/README.md`](library-loan/docs/README.md) (上流から下流まで辿れる)。

| ディレクトリ | 内容 |
|---|---|
| `library-loan/docs/` | README、要求 (USDM / RDRA / UC 一覧)、非機能グレード表、ADR 8 件と C4 図、開発ルール、画面一覧、as-built |
| `library-loan/contracts/` | 契約の正本 (OpenAPI / DB) と生成物 (bundle、UC slice) |
| `library-loan/features/` | 貸出 UC (6 件) と返却 UC (4 件) のシナリオ、step 定義、Cucumber の support (API ドライバ、tracer 結線) |
| `library-loan/apps/`, `packages/` | 実装 (backend-api、frontend) とテスト基盤。`packages/ui`、Storybook アプリ、スクリーンショット (156 枚) は容量の都合で除外 |
| `library-loan/.distillery/` | 実行設定と、UC の実行状態 (events、done、AssumptionRecord、findings、ゲート結果、トレース、課題)。`logs/` (ハーネス) は含めない |
| `library-loan/.qlty/qlty.toml` | qlty の設定 (qlty の提案 + distillery2 の上乗せ)。qlty の作業ディレクトリ (logs / out / results) は含めない |

## 実走の手順

段階ごとに `claude -p --model claude-opus-5-5` を 1 回ずつ起動した。プロンプトは各段階の d2-run 呼び出し
(`stage=requirements input=...` / `stage=decide` / `stage=foundation` / `uc=貸出を登録する`) に「人の承認は推奨どおり承認したものとして進める」「push・PR はしない」を添えたもの。
ハーネス (起動スクリプト・プロンプト・ログ・`--model` の記録) は対象リポの `.distillery/logs/` (git 管理外) に置く。

## どのモデルで実行したか

| 役割 | モデル | 出典 |
|---|---|---|
| オーケストレータ (d2-run) と各段階のサブエージェント | claude-opus-5-5 | ハーネスの `--model`、`models_resolved` イベント、transcript |
| 実装者 (tier / integrate / scaffold など) | claude-opus-5-5 (`models.implementer: null` = セッション既定) | `models_resolved` イベント |
| Verifier (d2-verify) | **claude-opus-5-5** (`models.verifier: opus` を Agent ツールに渡した結果。0.1.10 の実走では claude-opus-4-7 だった) | Verifier の報告 1 行目 `model:`、`models_resolved` イベント、transcript (`subagents/agent-*.jsonl`) |

実装者と Verifier が同じモデルに解決された。0.1.16 以降は止めずに進める (独立検証の条件は「別のサブエージェント + 実装役と同等以上のモデル」)。
as-built の付録「生成情報」に「モデル: 実装 … / 検証 … / オーケストレータ …」として転記される。

## 段階ごとの結果

| 段階 | 所要 | サブエージェント | 重み付きトークン | 結果 |
|---|---|---|---|---|
| ① 要求 | 14 分 | 6 | 1.3M | UC 27 件 (blocked 4 は要求に無い UC)。検証すべて exit 0 |
| ② 決定 | 10 分 | 1 | 0.8M | NFR (モデルシステム 1、97 項目)、ADR 8 件 (ティア 3: frontend / backend-api / worker)、C4 図 |
| ③ 基盤 | 40 分 | 3 | 1.9M | rules 6 / 依存規則 17 / test-support / 契約骨格 (API + DB) / config / CI / qlty / 画面 24 と部品。static ゲート exit 0 (1 回目) |
| ④ 縦切り (貸出を登録する) | 53 分 | 13 + Verifier 4 | 5.0M + 1.4M | シナリオ 6 → 契約 `POST /loans` → 足場 → 2 ティア並列実装 → 5 ゲート pass → 検証 blocker 2 で差し戻し → attempt 2 で blocker 0 → as-built → squash |
| ④ 縦切り (返却を登録する、0.1.16) | 42 分 | 7 + Verifier 2 | 4.5M (Verifier 込み) | シナリオ 4 → 契約 `POST /returns` (+ `x-test-headers`、401/403) → 足場 → 2 ティア並列実装 → 5 ゲート pass → 検証 blocker 0 (差し戻しなし) → as-built → squash |

貸出 UC までで 1 時間 57 分、重み付き 10.3M トークン (raw 72M、重み: input 1 / cache_creation 1.25 / cache_read 0.1 / output 0)。返却 UC は 42 分・4.5M (raw 33M)。
前回 (0.1.10、2026-09-25) は 1 時間 49 分・11.8M。時間は 7% 増 (検証の差し戻しで attempt 2)、トークンは 13% 減。

## 段階④の結果 (貸出を登録する)

| 項目 | 値 |
|---|---|
| ゲート | static (quality = qlty を含む) / unit / contract / uc-bdd / acceptance すべて pass (`all_recorded: true`)。contract は提供側 backend-api だけ (frontend は skipped: not a provider) |
| シナリオ | 6 件。受入基準 3 件をすべて網羅 |
| AssumptionRecord | 17 件 (backend-api 12 / frontend 5) + Verifier が見つけた記録漏れ 1 件。confirmed 7 / auto 11 / rejected 0 |
| findings (attempt 2) | blocker 0 / major 7 / minor 14。attempt 1 は両ティアに blocker 1 ずつ (拒否応答を冪等キーに保存しない / 画面見本の行を黙って削った) |
| 還流の課題 | 契約 3 + ルール 1 (分類のみ。headless のため PR は未起票) + 要求側 2 (登録前の日付表示、貸出期間の日数) |
| as-built | `docs/as-built/貸出業務/貸出を登録する/{index,sequence}.md` と `_system/`。`checkAsBuilt.js` ok。計装なしのティア / 正常系に部品なしのティアは無し |
| squash | `feat: 貸出を登録する` 1 commit。trailer に UC / Basis-* (base 側の sha) / Basis-Base / Basis-Changed / Gates / Assumptions / As-Built / Co-Authored-By |

## 段階④の結果 (返却を登録する、0.1.16)

| 項目 | 値 |
|---|---|
| ゲート | 5 段すべて pass。contract は backend-api だけ (frontend は skipped) |
| シナリオ | 4 件 |
| 契約 | `POST /returns` に `x-test-headers` (Authorization / Idempotency-Key `{uuid}`) と 401 / 403 の `x-headers`。生成テストがヘッダを送り、提供側のテスト用ヘッダ補完は削除 |
| findings (attempt 1) | blocker 0 / major 5 / minor 16。差し戻しなし |
| AssumptionRecord | 16 件 (backend-api 9 / frontend 7)。confirmed 5 / auto 11 |
| as-built | 2 UC 分が `_system/` にまとまる (追跡表・API 一覧・データフロー)。checkAsBuilt ok |
| qlty | integrate の `genQlty --refresh` で osv-scanner が追加 |

## 実走で見つかった課題

課題の一覧 (作業メモ) は git 管理外に置く。直したものは [CHANGELOG](../../plugins/distillery2/CHANGELOG.md) に、環境依存の回避策は各スキルの `references/troubleshooting.md` に残る。

## 注意

- `.distillery/runs/*/reports` と `traces` は対象リポでは gitignore されるが、サンプルとして残している
- as-built の `basis` / `code` / 付録の変更ファイルは対象リポの git から取る。このサンプルは git 履歴を含まないコピーなので、
  `extractAsBuilt.js --run` をこのコピーに当てても、それらの欄と図以外の一部は同じにならない (図・表・要約は再現する)
- パスは `<repo>` (対象リポの root) と `~` に置き換えている
