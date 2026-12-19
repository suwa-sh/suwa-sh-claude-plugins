# 決定のスクリプトが検査するもの・描くもの

## validateAdr.js が検査するもの

| 検査 | 内容 |
|---|---|
| スキーマ | front matter の形 |
| id | 一意である |
| ファイル名 | `NNNN-<slug>.md` (番号は 4 桁) である。決まりに合わない `.md` で、front matter に `id` があるものは誤りにする (基盤の生成は、`index.md` 以外の `.md` を front matter の `id` で読むので、検査の対象とそろえる)。索引 (`index.md`) と、front matter の無い文書 (構成図など) は数えない |
| 参照整合性 | supersedes / superseded_by が双方向である |
| status | 遷移が正しい |
| `rules[].scope` | 書式が正しい |
| ティア構成の ADR | ちょうど 1 本ある (system scope)。tiers キーは、他の ADR に持たせない |
| テスト方針の ADR | accepted な testing ADR の `capabilities.browser` の宣言は 1 本までである |
| `rules[]` のカバレッジ | 該当 scope の rules が必須である。ティア間は `level: tier`、レイヤは `level: layer` の `arch_test` を持つ |
| 題 | 60 字までである。別の ADR の番号から始まらない |

## genArchitectureDoc.js が描くもの

「決めたもの」の C4 図 (`docs/adr/architecture.md`) を、決定論的に描く。

入力:

- accepted な ADR (ティア構成 ADR の `tiers[]` / `datastore_owner` / 任意の `contexts[]`)
- `contracts/contracts.json`
- RDRA の `アクター.tsv` / `外部システム.tsv` / `BUC.tsv`

システムコンテキスト図のアクターのうち、`BUC.tsv` で UC のある行に出てこないアクター (システムを操作しない) には、矢印を描かずに「システムを操作しない」と添える。
`BUC.tsv` が無ければ、全員に矢印を描く。

出力する図:

| 図 | 条件 |
|---|---|
| システムコンテキスト図 | いつも出す |
| コンテナ図 | いつも出す |
| コンテキストマップ (flowchart) | `contexts[]` があるとき |

システムコンテキスト図とコンテナ図は、どちらも Mermaid の `graph` で描く。
C4Context / C4Container 記法は、レンダラで崩れて読みづらいため使わない。

契約と RDRA は任意である。
無ければ、その図を省くか、ティアのみ描く。

実態の依存図は、段階④の `docs/as-built/_system/dependency-graph.md` が別に描く。

## 手元の道具の版 (localTools.js)

道具 (言語の処理系・DB のクライアント・テストや検査の道具) の版を決める前に、手元の機械の版を集める。
手元のゲートは手元の版で回る。決定の版が手元と違うと、決定の版で動くことは CI でしか確かめられない。

```bash
node <skills>/d2-decide/scripts/localTools.js --tool <名前>[@<決める版>[+]] --tool <名前>...
```

| 書き方 | 意味 |
|---|---|
| `--tool <名前>` | 手元の版を集めるだけ (版を決める前) |
| `--tool <名前>@<版>` | 決める版と比べる。同じ系列 (`@24` は、手元が 24 か 24.x) なら合う |
| `--tool <名前>@<版>+` | その版以上なら合う (`@3.2+`) |

- 名前は、決定で版を書く道具の実行ファイルの名前を、担当が渡す (スクリプトは道具の一覧を持たない)。英数字と `.` `_` `+` `-` だけ (`g++` など。パスは渡せない)
- 出力は JSON 1 つ: `tools` (`name`・`found`・`path`・`version`・`output`) と `differs` (決める版を渡した道具のうち、手元に無い `not_found`・版を読めない `unknown_version`・版が合わない `mismatch`)
- 終了コードは 0 (違いは `differs` で返す)。引数の誤りは 2

進め方:

1. 版を決める道具を並べて、`--tool <名前>` で手元の版を集める
2. 版を決める。手元の版で要求と非機能グレードを満たせるなら、手元の版を含む範囲 (`<版>+`) で決める
3. 決めた版を `--tool <名前>@<版>` で渡して、もう一度回す。`differs` が空になるまで決め直すか、違う版にする理由を書く
4. `differs` に残った道具は、その道具を決めた ADR の「影響」に、手元の版・決めた版・違う版にした理由・「手元のゲートでは、決めた版で動くことを確かめられない (CI で確かめる)」を書く。
   `_review-summary.md` の「確認してほしいこと」にも、道具ごとに 1 行で同じことを載せる。完了報告に `differs` を載せる

決定の差分 (`mode=feedback`) で道具の版を足す・変えるときも、同じに行う。

## genAdrIndex.js が生成するもの

`basis.js stamp` と `genAdrIndex.js` は、対象リポのルートで回す。作業フォルダを変えずに回すときは `--cwd <対象リポのルートの絶対パス>` を渡す。相対パスの入力・出力と Git 履歴は、その場所を基準にする。指定した入力の履歴が無ければ、理由を出して exit 2 で止まる。

id 昇順で、決定論的に `index.md` を生成する。
`architecture.md` があれば、その C4 図へのリンクを載せる。
