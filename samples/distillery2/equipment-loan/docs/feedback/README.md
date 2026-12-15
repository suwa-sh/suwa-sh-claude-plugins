<!-- この一覧は distillery2 (genDocsReadme.js) が課題ファイルから生成する。手で書かない -->

# 未処理の課題

実装で見つかった上流 (要求・決定・契約) の穴。要求の課題は要求の段階が、ルール・契約の課題は還流が反映し、反映したら課題ファイルを削除する (中身は git の履歴に残る)。

| 種類 | 題名 | 出どころの UC | 止まった回数 |
|---|---|---|---|
| 要求 | [API 単体 92/92 も前の成功の再利用である](20261129T003026Z_asbuilt_reserve-equipment.md) | reserve-equipment | - |

## プラグインへ持ち帰る課題

還流で「直す場所は distillery2 (生成器・テンプレート・手順書) 側」と分かった課題。還流の対象ではなく、このリポジトリでは何もしない。プラグインを直したら人が課題ファイルを削除する。

| 種類 | 題名 | 出どころの UC | 元の種類 |
|---|---|---|---|
| プラグイン | [RDRA の空のマスの書き方が UC 一覧と食い違う](20261125_225338_requirements_requirements-20261125T224353Z_buc-quoted-empty-cell.md) | - | - |
| プラグイン | [外部システムが呼ぶ UC の矢印が逆向きに描かれる](20261125_230235_refute_refute-requirements-20261125T225650Z_rdra-inbound-event-arrow.md) | - | - |
| プラグイン | [撮影のスクリプトが部品一式の playwright を見つけない](20261126_000934_design_design-20261125T235806Z_capture-playwright-resolve.md) | - | - |
| プラグイン | [撮影の一覧の文書が整形の対象外の一覧に無い](20261126_004704_foundation_foundation-20261126T001016Z_screenshots-index-unlisted.md) | - | - |
| プラグイン | [全体の依存図が、載せた範囲と Go の検査を示さない](20261126_055025_refute_refute-asbuilt-20261126T054324Z_asbuilt-dependency-graph-scope.md) | reserve-equipment | - |
| プラグイン | [記憶に置いた指摘が、未決の課題に数えられない](20261126_055025_refute_refute-asbuilt-20261126T054324Z_asbuilt-open-notes-uncounted.md) | reserve-equipment | - |
| プラグイン | [Scenario Outline の例が、名前で 1 本にまとめられる](20261126_055025_refute_refute-asbuilt-20261126T054324Z_asbuilt-outline-examples-merged.md) | reserve-equipment | - |
