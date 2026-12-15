# 縦・横レビューの場所と観点

成果物ごとに 7 か所で、別系統のモデル (Codex) に縦・横の整合を見させる。**縦** = その場所の入力 (前のステップの成果物) と合っているか、**横** = 同じ成果物の中で食い違いや抜けが無いか。
進行役が `node <skills>/d2-common/scripts/reviewStep.js run` で回す (依頼文はこのファイルの下の定義から組む。観点は 1 か所 5 つ以内、報告の閾値は medium 以上)。

| 場所 | 回す時点 | 対象 (target) | 反証して直す担当 |
|---|---|---|---|
| 要求 (`requirements`) | ① と要求の差分の担当の受理の後、確認ページの前 | `docs/requirements/` | d2-requirements |
| 決定 (`decide`) | ② の受理の後、確認ページの前 | `docs/nfr/`・`docs/adr/` | d2-decide |
| 基盤 (`foundation`) | ③ の基盤の受理の検査の後、確認ページの前 | `docs/rules/`・`docs/foundation/`・`contracts/`・`docs/design/`・`.distillery/config.yaml` | 直す場所の担当 (下の「反証して直す派遣の引数」) |
| シナリオ (`scenario`) | ④ scenario の受理の後、確認ページの前 | その UC の feature と受入シナリオ | d2-implement mode=scenario |
| 契約 (`contract`) | ④ contract の受理の後 | その UC の契約の差分 (`git diff <base_head> -- contracts/`) | d2-contract mode=uc |
| 実装 (`implementation`) | ④ verify の最初 (検証役の派遣の前。レビューの直しを終えてから検証役が検証する)。ティアごとに 1 依頼を**順に**回す (同じ workspace では runner が 1 つずつしか動かない。スクリプトはロックで断られたら待って起動し直す) | そのティアの変更ファイル (verify の一覧と同じ。`--targets-file <一覧> --tier <tier>`。ティアのフォルダは実行設定から引く。画面のティアでは、一覧のうち共通の画面部品の置き場 `packages/ui/` の下 (機能が足した部品) も対象に入る) | d2-implement mode=tier |
| as-built (`asbuilt`) | ④ asbuilt の受理の後 | `docs/as-built/<業務>/<UC>/` と `docs/as-built/_system/` | d2-asbuilt |

## 回し方

1. `reviewStep.js run --point <場所> (--target <パス> ... | --targets-file <一覧> [--tier <ティアの id> | --prefix <前方一致>]) --out <場所の置き場> [--known <課題ファイル> ...]` (Bash の timeout は 600000 ms。スクリプトは 540 秒で切り上げる)。場所の置き場は機能の中なら `<run>/reviews/<場所>[-<tier>]/`、上流なら `.distillery/reviews/<場所>/` (どちらも追跡する)。
   スクリプトが `<場所の置き場>/<n>/round<k>.md` に書く (1 ラウンド目は新しい `<n>`、2 ラウンド目は同じ `<n>`。結果の `dir`)。同じ場所を同じ起動で 2 回回しても前の結果を上書きしない。
   課題にした指摘 (この場所の成果物への課題ファイル) は `--known` で渡す (依頼文の「既知 (報告不要)」に載り、次のラウンドで出直さない)。
   課題ファイルの無い既知のこと (上流で止めている機能が持つ、まだ main に載っていない契約の変更) は `--known-note "<1 行の文>"` で渡す (基盤の差分のレビューでの選び方は、d2-run の routing.md「基盤の差分」)。
   `--known` に渡すのは課題ファイル (`docs/feedback/*.md`・`<run>/issues/*.md`) と、記憶に置いた指摘 (`.agents/memory/upstream-notes/*.md` のうち、戻し先がこの場所の段のもの) だけである。前のレビューの結果 (`round<k>.md`) は渡さない (同じ回の 2 ラウンド目は `--previous` で渡す。巻き戻しや写し直しの後のレビューは新しい回として回し、前の回の指摘のうち課題にしたものだけを `--known` で渡す)
   上流の直し (要求・決定・基盤の差分) のレビューでは `--diff-base main` を付ける。依頼文に、この直しで変わったファイルと、指摘ごとの `diff_related` (yes / no) の欄が載る。
   結果の `postponed` (レビュアーが差分に関わらないと書き、対象がこの直しで変わった箇所を指さず、重さが high / critical でない指摘) は、その branch では扱わずに記憶に置く (d2-run の routing.md「記憶に置く指摘」)。
   最初の段のレビューと、機能の中のレビュー (シナリオ・契約・実装・as-built) には付けない (全体を扱う)
2. 結果の JSON の `status`:
   - `reviewed`: 指摘が 1 件以上なら、その場所の担当を「反証して直す」で派遣し直す (write-set はその場所と同じ。引き継ぎファイルの `refutations` に全件)。0 件なら次へ。
     `--diff-base` を付けたときは、記憶に置いた指摘を除いた件数 (`in_scope`) で見る (`refutations` も、記憶に置いた指摘を除く全件)
   - `unavailable` / `timed_out` / `failed`: **未レビュー**。`timed_out` と `failed` は、先に同じコマンドを 1 回だけ回し直す (routing.md「縦・横レビュー」の 4)。それでも未レビューのときと `unavailable` は、自律モードは人に返し、「同じモデルで代わりにレビューする / このまま進む / 止める」を聞く。推奨案で進めるモードは、同じ依頼文 (`prompt` のファイル) を新しいサブエージェント (Agent ツール、同じモデル) に渡して、そのラウンドの結果 (`round<k>.md`) を書かせ、`fallback: same-model` を決めたことの記録に残す
3. **2 ラウンド目**は 1 回だけ、1 ラウンド目に `FAIL` の観点があるか、反証で `accepted` になった指摘に high / critical があるときに回す (`--round 2 --previous <round1.md>`)。それ以外は直したまま進め、「外部の再レビューなし」を決めたことの記録に残す
4. 反証で `needs_info` が残ったら、自律モードは人に返し、推奨案で進めるモードは進行役が推奨を作って仮置きする (d2-run の routing.md「人に返すとき」)

## 反証して直す派遣の引数

元の派遣の引数をそのまま使わない場所がある (骨格の生成を回し直すと、既存の UC の契約を消すおそれがある)。

| 場所 | 指摘の対象 | 派遣 |
|---|---|---|
| 要求 / 決定 / シナリオ / as-built | — | 元の派遣と同じ (`d2-requirements` / `d2-decide` / `d2-implement mode=scenario uc=<slug>` / `d2-asbuilt uc=<slug>`) |
| 決定 (決定の差分の中) | — | `d2-decide mode=feedback issue=<指摘された決定の記録を足した課題ファイル。どれでもなければ 1 件目の課題> result=<その課題の結果ファイル>` (元の段の全生成は回さない。派遣文に、この直しで足した決定の記録の全件を添える) |
| 基盤 | 開発ルール・実行設定・一括チェック (distillery2 のスクリプトが作るもの) | 派遣しない。指摘が正しければ、入力 (決定の記録・契約) の課題にするか、進行役がスクリプトを回し直す |
| 基盤 | 骨格・テストの土台・qlty の設定・CI の定義・契約テスト・基盤の決めごとの文書 (担当が作るもの) | `d2-foundation` (直す内容を派遣文に添える) |
| 基盤 | 契約 (UC がまだ無い) | `d2-contract mode=skeleton` |
| 基盤 | 契約 (`contracts/uc-index.yaml` に UC がある) | **`d2-contract mode=uc uc=<その operation を持つ UC>`** (skeleton は使わない)。UC に属さない共通の部分 (共通コンポーネント・エラー型) だけなら `mode=skeleton` に「既存の UC の operation と分割ファイルは変えない・消さない」を添え、受理で `validateUcIndex.js contracts --keep-from HEAD` が exit 0 (派遣の前の commit から、UC のエントリと operation の定義が変わっていない)。直している課題が求めた共通の要素の変更で exit 1 になるときは、routing.md「基盤の差分」の 3 の表で決める |
| 基盤 | 画面部品 | `d2-design mode=feedback items=<直すファイルと内容>` |
| 契約 | — | `d2-contract mode=uc uc=<slug>` |
| 実装 | — | `d2-implement mode=tier uc=<slug> tier=<tier> attempt=<今の n>` |

## 観点の定義

```yaml
requirements:
  - {id: P1, name: 要望との縦の整合, look: 要望に書かれた業務・利用者・操作・状態の変化が、要求・UC 一覧・RDRA に漏れなく表れているか}
  - {id: P2, name: UC の抜け, look: 状態の移り変わり (例 差し戻し → 出し直し) と、利用者がその状態の対象を探して開く操作 (一覧・検索) が UC として揃っているか}
  - {id: P3, name: USDM と RDRA の横の整合, look: 要求・仕様・受入基準と、RDRA の業務・情報・状態・条件の名前と中身が食い違っていないか}
  - {id: P4, name: 受入基準の確かめやすさ, look: 受入基準が 1 つの UC で確かめられる単位になっていて、条件と結果が具体的か}
  - {id: P5, name: 決定との食い違い, look: 決定の記録 (docs/adr の rules)・開発ルール (docs/rules)・基盤の決めごと (docs/foundation/conventions.md) が既にあるとき、受入基準 1 つずつがそれらと食い違っていないか (受入基準どおりに作ると rules を破る組・rules どおりに作ると受入基準を満たせない組が無いか)。どれもまだ無い最初の要求では、確認する相手が無いので PASS とする}
decide:
  - {id: P1, name: 要求との縦の整合, look: 非機能グレードと ADR が、要求の規模・利用者・業務の重さと合っているか。ADR の rules が、受入基準 1 つずつと食い違っていないか (受入基準どおりに作ると rules を破る組・rules どおりに作ると受入基準を満たせない組が無いか)}
  - {id: P2, name: ADR どうしの横の整合, look: ティア構成・認証・データ・テストの方針の ADR が互いに矛盾せず、ルール (rules) が決定を表しているか}
  - {id: P3, name: 決めずに残した点, look: 確信の低い決定や仮置きが、問いとして返されているか (黙って既定にしていないか)。基盤の決めごと (docs/foundation/conventions.md) があれば、そこで決まっている細部は決定の不足として指摘しない}
foundation:
  - {id: P1, name: ADR との縦の整合, look: 開発ルール・依存方向の検査・実行設定・CI が ADR の決定どおりか}
  - {id: P2, name: 契約の骨格と画面部品, look: 契約の骨格 (エラー型・認証・共通部品) と画面部品が、RDRA・UC 一覧・ADR と合っているか}
  - {id: P3, name: 基盤の中の横の整合, look: 実行設定のティア・契約・コマンドと、担当が作った骨格・テストの土台・契約テスト・CI の定義が食い違っていないか}
  - {id: P4, name: 基盤の決めごと, look: 基盤の決めごと (docs/foundation/conventions.md) が、根拠のファイルの実際の作り・ADR・開発ルール・契約と食い違っていないか。利用者に見えるふるまい・認可や秘密情報やデータの持ち方・費用のかかる道具・後から変えると既存の機能の作り直しになることを、決定に返さずに決めていないか。この文書で決まっている細部は「ADR に無い」ことを理由に指摘しない}
scenario:
  - {id: P1, name: 受入基準との縦の整合, look: UC の受入基準がすべてシナリオで確かめられ、シナリオが受入基準に無い振る舞いを決めていないか}
  - {id: P2, name: RDRA の状態と条件, look: 状態の移り変わりと条件 (正常・境界・異常) が、RDRA の状態モデル・条件と合っているか}
  - {id: P3, name: シナリオの横の整合, look: シナリオどうし、main マージ済みの UC のシナリオと食い違っていないか。前提のデータの作り方が成り立つか}
contract:
  - {id: P1, name: シナリオ・決定との縦の整合, look: シナリオの操作・結果が、契約の操作・応答・エラーで表せているか。契約が、決定の記録 (docs/adr の rules)・開発ルール (docs/rules)・基盤の決めごと (docs/foundation/conventions.md) と食い違っていないか (誤りの種類と範囲・終了コードや状態コード・文言の決まり・項目や引数の読み方について、rules が決めたことを契約が別の値で書いている組・rules が決めた場合分けを契約が落としている組が無いか)。シナリオの境界と異常の値 (日付・数値・長さの上限と下限、あり得ない値) を、契約の項目の制約 (型・形式・範囲) とエラーの応答が受け止めているか (実装の後で見つかると、契約から作り直しになる)}
  - {id: P2, name: 例どうしの横の整合, look: 応答ごとの例が、URL の値・ヘッダ・テスト用データ (x-test-requests) で区別でき、同じ要求で別の結果を期待していないか (同じ status の例どうしも)}
  - {id: P3, name: 他の UC の契約, look: 共有する操作・型・エラーの変更が、main マージ済みの UC の契約と食い違っていないか}
  - {id: P4, name: RDRA の情報との整合, look: 契約の項目と DB の表が、RDRA の情報の名前と中身に合っているか}
  - {id: P5, name: 画面部品との整合, look: 受入基準とシナリオが言い分ける結果 (エラーの理由・文言の違い) が契約の応答の例で区別でき、この UC の画面 (docs/design/screens.yaml の該当画面と packages/ui の部品) がその応答をそのまま表示できるか}
implementation:
  - {id: P1, name: シナリオと契約との縦の整合, look: 実装がシナリオの振る舞いと契約の応答・エラーをそのとおりに満たしているか}
  - {id: P2, name: ルールと ADR, look: 開発ルール・依存の向き・ADR の決定 (認証・データ・ログ) に沿っているか。画面のティアが共通の画面部品の置き場 (packages/ui) に新しいファイルとして足した部品は「自作」として指摘しない。足した部品が既にある部品と役割が重なるときと、部品をティアのフォルダの中に自作しているときは指摘する}
  - {id: P3, name: ティアどうしの横の整合, look: 画面と API・API と DB の間で、項目・エラー・状態の扱いが食い違っていないか}
  - {id: P4, name: 補った前提, look: 実装者が補った前提が互いに矛盾せず、仕様の穴を黙って埋めていないか}
asbuilt:
  - {id: P1, name: 実装との縦の整合, look: as-built の記述が、コード・ゲートの記録・前提・検証役の指摘と合っているか}
  - {id: P2, name: 要求との整合, look: 決めたこと・課題が要求と食い違っていないか。課題が漏れなく課題として残っているか}
  - {id: P3, name: システム全体との横の整合, look: UC の記録とシステム全体の記録 (依存図など) が食い違っていないか}
```
