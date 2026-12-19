# 旧版の決定の組み直し

## 読むもの

復旧用参照の `arch/latest/arch-design.yaml`、設計・仕様・画面・品質の `latest/decisions/` にある決定、点検の `cross_cutting` と共通規約、写した要求・RDRA・非機能の表を読む。準備まで・実装ありでは、旧版の `docs/impl/latest/impl-config.yaml` と既存のテストコマンドも読む。受入シナリオがある場合は、その置き場を受け取る。

## 書くものと完了の条件

1. 通常の ADR の形に組み直す。旧版の判断の本文、選択理由、適用範囲を写す。設計書の横断方針・規則と、全体横断文書の共通の決まりは ADR の `rules` に置く。設計の決定として扱う規約は契約の担当に伝える。
2. 準備まで・実装ありでは、旧版のティア別・統合テストのコマンドを ADR に写す。元のテストを選ぶ条件を保ち、結果の出力先と distillery2 に必須のコマンドだけを足す。文書だけでは、通常の決定の手順でテスト方針を決める。受入のシナリオが一部でも先にある場合は `testing.scenarios.acceptance_first: true` と受入の置き場を書く。後の機能のシナリオの段が既存の本文を保ちながら不足分を足す。
3. `docs/nfr/nfr-grade.yaml` の不足を補う。元の項目の等級と理由を残す。
4. `docs/adr/adoption-map.json` に `{decisions: [{id, adr}], rules: [{id, adr, rule}]}` を書く。元の ID を種類ごとに 1 行ずつ書く。`adr` はリポ相対パス、`rule` は ADR の `rules` の先頭を 1 とする位置。設計書の `*_rules` と `*_policies`、共通文書の ID で始まる見出しを含める。ADR の `legacy_decision_ids` と各規則の `legacy_rule_ids` に、それぞれ対応表が指す元 ID を記録する。
5. ADR と非機能の検査、対応表の検査、通常の決定の外部レビューと人の承認に渡す。確認ページ 2 には、ID 対応と、`review.merged_rules` が列挙する 2 件以上の元の規則をまとめた箇所を載せる。

書き込みは `docs/adr/**` と `docs/nfr/**`。全体横断文書の行き先は契約の担当に渡す。[全体横断文書](adopt-contract.md#全体横断文書) の表に ADR の規則の ID を記録してもらう。
