---
name: d2-adopt
description: 旧版の distillery と distillery-impl から distillery2 へ乗り換える際の点検、成果物の転記、一致検査を扱う。
---

# d2-adopt

旧版から distillery2 への乗り換えに使うスキルです。

乗り換えの手順は未記載です。

旧版の YAML を読むには `yaml` または `js-yaml` が必要です。導入方法は[スクリプトの入出力](references/scripts.md)にあります。

パスの定義は [../d2-common/SKILL.md](../d2-common/SKILL.md) の「パスの書き方」にあります。
各段の入出力の正本は [dataflow.yaml](../d2-common/references/dataflow.yaml) です。

## 細目の文書

| 文書 | 読むとき | 内容 |
|---|---|---|
| [スクリプトの入出力](references/scripts.md) | 呼び出し側を実装するとき | 引数と出力の形式 |
| [旧版の記録の点検範囲](references/legacy-evidence.md) | 点検結果を確認するとき | 点検で確かめる項目と旧版の検査に委ねる項目 |
