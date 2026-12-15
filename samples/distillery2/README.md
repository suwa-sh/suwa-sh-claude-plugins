# distillery2 サンプル

サンプルは 1 つある。0.5.0 の作り (ルールと検査を持ち、実装は担当に任せる) で作った題材である。
0.4.0 までの版で作った見本 (会議室の予約 `room-booking/`、図書館の貸出・返却 `library-loan/`) は、今の版が作らない生成物と記録を含むので外した (git の履歴には残っている)。

| サンプル | 題材 | 版 | 入口 |
|---|---|---|---|
| `equipment-loan/` | 備品の貸出の予約 (画面 TypeScript + API Go + PostgreSQL。UC 1 件が main マージ) | 0.5.0 (開発中の作業ブランチ) | [`equipment-loan/docs/README.md`](equipment-loan/docs/README.md) |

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

## 注意

git の履歴を含まないコピーである。そのため、対象リポで `node scripts/check.mjs` を回すには、`git init` と依存の導入 (`npm install`、Go のモジュールの取得、Playwright のブラウザ) が要る。
