# mode=precheck (機能の最初の点検)

機能の作業 (シナリオ・契約・実装) を始める前に、この UC を最後まで作るのに要る上流の決めごと (要求・決定・基盤) が揃っているかを、**読むだけ**で確かめる。
足りないものを引き継ぎファイルにまとめて書く。機能の途中で 1 件ずつ見つかって、そのたびに機能を止めて上流を直す往復を減らすため。

ティアごとに 1 つの派遣 (並列)。自ティアの目で見る。

## 読むもの (read-set)

- `.distillery/config.yaml` (ティアと能力)
- `docs/requirements/use-cases.yaml` の UC の行 (`spec_ids`・`tiers`・`tiers_hint`。点検するティアは派遣文の `tier=` が正である。`tiers_hint` は要求の段の推定で、ティアの種類 (frontend / backend など) を書く。`tiers` は契約から決めたティアの id で、開き直した UC などに付く)、`docs/requirements/requirements.yaml` の該当する仕様と受入基準、`docs/requirements/rdra/**` (情報・状態・条件)
- `docs/adr/*.md` (決定と front matter の rules)、`docs/rules/**` (開発ルール)、`docs/foundation/conventions.md` (基盤の決めごと。基盤の担当が、決定の記録に無い細部を決めて作ったことの記録)
- `contracts/**` (骨格: 共通のコンポーネント・エラーの型・既にある operation)
- 手順書: `<skills>/d2-common/references/handoff.md` (引き継ぎファイルの書き方と「前のステップの課題にする線」)
- 画面を持つティアなら `docs/design/screens.yaml` と `packages/ui/**`

## 書くもの (write-set)

- なし (読むだけ。書くのは引き継ぎファイル `{handoff}` だけ。追跡しているファイルを書かない)

## 進め方

1. UC の受入基準を 1 つずつ見て、自ティアで実装するのに要る決めごとを挙げる: データの持ち方・認可・同時の更新 (二重の登録など)・状態の遷移・エラーの返し方・期限や上限の値・画面の部品・外部とのやり取り
2. それぞれが要求 (受入基準・業務ルール)・決定 (ADR の rules)・開発ルール・基盤の決めごと・契約の骨格・画面部品のどこかで決まっているかを確かめる。
   基盤の決めごとの文書で決まっていることは、決まっているものとして扱う (ADR に無いことを理由に課題にしない)。
   あわせて、この UC が使う**すでにある画面部品と契約の骨格が、受入基準どおりに振る舞うか**を読んで確かめる (部品の props と描くもの、骨格のエラーの型。押せてはいけないボタンが押せる・文言が受入基準と違う、など)
3. 決まっていない・食い違うもののうち、`<skills>/d2-common/references/handoff.md` の「前のステップの課題にする線」に当たるものを引き継ぎファイルの `upstream_issues` に書く。戻し先は `requirements` / `decide` / `foundation` と、distillery2 の側の不具合の `plugin` (8) だけ
   (機能の中 (`scenario` / `contract` / `implementation`) の課題は書かない。まだ作っていないので、その段の担当が決める)
4. **1 件見つけたら、残りもすべて洗い出して同じファイルに書く** (1 件ずつ返すと、上流の直しと機能の往復が件数だけ増える)
5. 推奨の直し方 (`recommended_fix`) は、この UC だけでなく後の UC でも使える形で書く
6. 線に当たらない仕様の空白 (機能の中で決めて前提の記録 (AssumptionRecord) に残せるもの) は課題にしない。線は handoff.md の 1 か所だけを正本にする (ここに写さない)
7. 機能の中で先に足してよいものは課題にしない: 画面の土台に無い横断の結線 (ADR で決めたサインイン・戻り先・API の宛先・開発時の中継。`docs/rules/tier-frontend.md`) は、最初に要る画面の機能が足す。
   ADR がその結線の方式を決めていないときだけ、戻し先 `decide` の課題にする。
   **足りない画面部品** (この UC の画面を組むのに要る部品・variant が `packages/ui/**` に無い) も課題にしない。画面のティアの担当が、機能の中で新しいファイルとして足す。
   課題 (戻し先 `foundation`) にするのは、**既にある部品**のふるまい・見た目・引数が受入基準と食い違い、その部品を変えないと解けないときだけである (進め方 2)
8. 戻し先が `plugin` (distillery2 の側の不具合) でも、リポの中で回避できるなら回避の仕方を `workaround` に書く (点検は読むだけなので回避はしない。機能の中で、その下書きを渡された段の担当が回避する) (回避できる課題では機能を止めない。routing.md「プラグインの不具合」)

## 完了条件

- `node <skills>/d2-common/scripts/handoff.js validate {handoff}` が exit 0 (課題が 0 件でも空の配列で書く。`step` は `precheck`。置き場が `.json` なので JSON で書く)

## 禁止

- 追跡しているファイルを書くこと (main の上で回るので、書くと main が汚れる)
- git 操作、`docs/feedback/` や `.distillery/runs/` に直接書くこと
