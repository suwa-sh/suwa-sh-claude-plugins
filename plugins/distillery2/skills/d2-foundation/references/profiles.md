# 言語ごとの組

骨格、CI、一括チェック、qlty の予備の検査器、依存の導入は、ティアの言語ごとの組に従って作る。
組の定義は `<skills>/d2-common/profiles/<名前>/profile.json` にある。同梱の組は typescript と bash である。
ティアの組は、ティア構成の ADR の `tiers[].profile` で決まる。無ければ、`tiers[].lang` と同じ名前の組になる。
同じ名前の組が無い言語のティアは「組が無い」扱いになる。

| 作るもの | 組から取るもの | 組が無い言語のティア |
|---|---|---|
| 開発ルール (genRules) | ひな形の、言語ごとに違う所を埋める断片 (組のフォルダの `rules.md`) | 断片が無いので、ひな形の言語を問わない既定の文が出る |
| ティアの骨格 (genSkeleton) | 作るフォルダ、置くひな形 (`skeleton.tier` と組のモジュール) | ティアのフォルダだけを作る |
| リポ直下の骨格 (genSkeleton) | 使っている組が足すフォルダ、ファイル、`.gitignore` の行 (`skeleton.repo` と組のモジュール) | 何も足さない |
| CI の準備 (genCi) | 言語の実行環境と道具の導入 (`ci.setup`) | 機械チェックの ADR の `checks.ci.setup` から取る。無ければ genCi が誤りで止まる |
| 一括チェック (genCheck) | 変えたら全ティアを回すファイル (`check.all_tiers_on`)、テストが 0 件のティアを通す足し方 (`ci.no_tests_ok`) | 足さない |
| qlty の予備の検査器 (genQlty) | 検査器の名前 (`qlty.plugins`)、版の固定 (組のモジュール) | どの言語でも入れる検査器だけ |
| 依存の導入 (installTierPackages) | `package_manager` が npm の組のティアだけを対象にする | `tiers[].packages` を書くと誤りで止まる |

ティアのフォルダは、ADR の `dir` をそのまま使う (無ければ `apps/<id>`)。
本体 (SKILL.md) の phase の表の `<tier-dir>/` は、このティアのフォルダを指す (書き方の定義は `<skills>/d2-common/SKILL.md` の「パスの書き方」)。
`package.json` は、どの構成でも作る。シナリオの道具 (cucumber-js) と一括チェックのスクリプトが使うためである。
`tsconfig.base.json`、`biome.json`、`packages/*/`、npm の workspaces は、TypeScript のティアがあるときだけ作る。
bash の組は、ティアのフォルダに `src/` と `test/` だけを作る。
TypeScript と bash のティアが混ざるリポでは、ティアごとに自分の組の骨格を作り、リポ直下は使っている組を合わせる。

組ごとの配置は [repo-layout.md](repo-layout.md)、CI の準備は [ci.md](ci.md) にある。
qlty の予備の検査器と依存の導入の細目は [phases.md](phases.md) にある。

## 組を足すとき

`<skills>/d2-common/profiles/<名前>/profile.json` を 1 つ足す。生成器には手を入れない。
同じフォルダに、開発ルールの断片 `rules.md` (印の形は `genRules.js` の「組ごとの出し分け」) と、担当が読む手引き `guide.md` (書くことは既にある組の手引きに合わせる) も置く。
単体テストのファイルの glob を `tier.unit_tests` に書く (足場の段の受理が使う)。
欄の意味は `<skills>/d2-common/scripts/lib/profiles.js` の先頭に書いてある。
宣言で書けないもの (設定ファイルの中身を計算する、前の版から移行する) だけ、組のフォルダにモジュール (`skeleton.module`) を置く。
