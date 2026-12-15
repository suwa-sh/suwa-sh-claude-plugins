# トラブルシューティングの索引 (d2-common)

環境依存の症状と回避策は、踏んだスキルごとの `references/troubleshooting.md` にためる (手順そのものには書かない)。
他スキルの項目へはこの索引から辿る (スキル同士は互いに参照しない。d2-common の「参照の向き」。0.1.31)。

| スキル | 内容 |
|---|---|
| [d2-run](../../d2-run/references/troubleshooting.md) | headless の許可 (変数展開・`cd`・リダイレクト)、`.cjs`、イベント記録のパイプ、`shasum`、runGates の出力の保存先、契約テストが 0 件で落ちるときの見方、契約の要素の照合で落ちるとき、シナリオが 0 本で落ちるとき、qlty の整形の検査の穴 |
| [d2-foundation](../../d2-foundation/references/troubleshooting.md) | 基盤を作るときに道具で踏んだ問題: qlty (整形器の有効化、既定の除外)、テストの道具 (0 件のときの終了コード、保留の付け方)、依存の導入 (npm 10) |
| [d2-contract](../../d2-contract/references/troubleshooting.md) | 契約と契約テストで踏んだ問題 |
